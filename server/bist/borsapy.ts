import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { bist100PilotDate, bist100PilotSymbols } from '../../shared/bist100.ts'
import { borsapyPath } from '../../shared/borsapy.ts'
import type { IntradayBatch, IntradayRequestRow } from '../../shared/intraday-pilot.ts'
import type { BorsapyCatalog, BorsapyFinancials, BorsapyHistory, BorsapyStatus } from '../../shared/borsapy.ts'
import { isMarketCandleFrame } from '../../shared/market-candles.ts'
import type { MarketCandle, MarketCandleFrame, MarketCandleReport } from '../../shared/market-candles.ts'
import { uiRequest } from '../ui-request.ts'
import { iso, localDay, opportunityCloseDay } from './calendar.ts'
import { summarize } from './market-candles.ts'
import type { MeasuredPeriod } from './opportunities.ts'
import type { OpportunityPeriod } from '../../shared/opportunities.ts'
import { validSymbol } from './provider.ts'
import type { AlphaV2BatchInput, AlphaV2Summary } from '../strategy/alpha-trend-v2.ts'
import type { EmaV2BatchInput, EmaV2Summary } from '../strategy/ema-v2.ts'
import type { SupertrendBatchInput, SupertrendSummary } from '../strategy/supertrend.ts'
import type { FundamentalSnapshot, ScanQuote } from '../monitor/source.ts'
import { scanUniverse, type UniverseScanResult } from './universe-scan.ts'

type Environment = Record<string, string | undefined>
type Input = { view: 'catalog' | 'monitor-catalog' } | { view: 'scan'; symbols: string[]; frame: MarketCandleFrame } |
  { view: 'opportunities'; symbols: string[] } |
  { view: 'history'; symbol: string; frame: MarketCandleFrame } | { view: 'financials'; symbol: string; group: 'XI_29' | 'UFRS' } |
  { view: 'monitor-daily'; symbols: string[]; through: string; limit: number } |
  { view: 'monitor-financials'; symbols: string[]; regulated: string[] } |
  { view: 'monitor-quotes'; symbols: string[] } |
  { view: 'monitor-index' | 'monitor-fx'; through: string; limit: number } |
  { view: 'archive-history'; symbol: string; since: string; adjust?: boolean } |
  { view: 'archive-actions'; symbol: string; since: string } |
  { view: 'archive-intraday'; requests: IntradayRequestRow[] } | SupertrendBatchInput | EmaV2BatchInput | AlphaV2BatchInput
interface Output extends BorsapyFinancials {
  bars?: unknown[]
  actions?: unknown[]
  adjustment?: string
  members?: string[]
  names?: Record<string, string>
  all?: string[]
  bist30?: string[]
  bist100?: string[]
  indexMembers?: Record<string,string[]>
  sectorIndexes?: Record<string, string[]>
  sectors?: Record<string, string>
  banks?: string[]
  insurers?: string[]
  rows?: MarketCandle[]
  fxCloses?: {date: string; close: number}[]
  checked?: number
  sampledAt?: string
  supertrend?: Record<string, SupertrendSummary>
  emaV2?: Record<string, EmaV2Summary>
  alphaV2?: Record<string, AlphaV2Summary>
  periods?: Record<OpportunityPeriod, MeasuredPeriod>
  series?: Record<string, MarketCandle[]>
  snapshots?: Record<string, FundamentalSnapshot>
  quotes?: ScanQuote[]
}
export type BorsapyWorker = (input: Input, signal?: AbortSignal) => Promise<Output>
const minute = 60_000

export function pythonWorker(env: Environment): BorsapyWorker {
  const windows = process.platform === 'win32'
  const bundled = resolve('runtime/borsapy-venv', windows ? 'Scripts/python.exe' : 'bin/python')
  const python = env.BORSAPY_PYTHON?.trim() || (existsSync(bundled) ? bundled : windows ? 'python' : 'python3')
  const script = resolve('server/bist/borsapy_reader.py')
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|userprofile|home|localappdata|appdata|temp|tmp|tmpdir|lang|https?_proxy|all_proxy|no_proxy|ssl_cert_file|ssl_cert_dir|systemdrive)$/i.test(key)))
  return (input, signal) => new Promise(settle => {
    const batch = input.view === 'scan' || input.view === 'opportunities' ||
      input.view === 'monitor-daily' || input.view === 'monitor-financials' || input.view === 'archive-intraday'
    const technical = input.view === 'supertrend' || input.view === 'ema-v2' || input.view === 'alpha-v2'
    const engineScript = input.view === 'ema-v2' ? 'ema_v2.py' : input.view === 'alpha-v2' ? 'alpha_trend_v2.py' : undefined
    const command = engineScript ? [
      '-c', 'import runpy, sys; sys.path.insert(0, sys.argv[1]); runpy.run_path(sys.argv[2], run_name="__main__")',
      resolve('server/strategy'), resolve('server/strategy', engineScript),
    ] : input.view === 'supertrend' ? [resolve('server/strategy/supertrend.py'), '--batch'] : [script]
    const child = execFile(python, ['-I', '-B', '-X', 'utf8', ...command], {
      windowsHide: true, timeout: technical ? 120_000 : batch ? 240_000 : 42_000, signal,
      maxBuffer: (input.view === 'monitor-daily' || input.view === 'archive-intraday' ? 8 : 2) * 1024 * 1024, encoding: 'utf8', env: childEnv,
    }, (error, stdout, stderr) => {
      if (error) {
        const missing = error.code === 'ENOENT' || error.code === 9009 || /ModuleNotFoundError:|No Python at|Python was not found/i.test(stderr)
        settle({ status: missing ? 'RUNTIME_MISSING' : 'SOURCE_UNAVAILABLE' })
        return
      }
      try {
        const value: Output = JSON.parse(stdout)
        if (!value || typeof value.status !== 'string') throw new Error()
        settle(value)
      } catch {
        settle({ status: 'SCHEMA_ERROR' })
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  })
}

function stale(start: string, frame: MarketCandleFrame, now: number) {
  return now - Date.parse(start) > (frame === '1w' ? 14 : 7) * 86_400_000
}

export function startBorsapy(env: Environment, run = pythonWorker(env), clock = Date.now) {
  const cache = new Map<string, { result: Output; until: number }>()
  const pending = new Map<string, Promise<Output>>()
  const limitedUntil = new Map<string, number>()

  async function query(key: string, input: Input, ttl: number): Promise<Output> {
    const entry = cache.get(key)
    if (entry && entry.until > clock()) return entry.result
    const existing = pending.get(key)
    if (existing) return existing
    const bulk = input.view === 'scan' || input.view === 'opportunities'
    const source = input.view === 'history' || input.view === 'monitor-daily' || input.view === 'archive-intraday' || bulk ? 'prices' : input.view
    if ((limitedUntil.get(source) ?? 0) > clock()) return { status: 'RATE_LIMITED' }
    if (pending.size >= 3 || (bulk && [...pending.keys()].some(k => k.startsWith('scan/')))) {
      return { status: 'BUSY' }
    }
    const task = run(input).catch((): Output => ({ status: 'SOURCE_UNAVAILABLE' })).then(result => {
      cache.delete(key)
      if (cache.size >= 256) cache.delete(cache.keys().next().value!)
      const duration = result.status === 'READY' ? ttl : result.status === 'RATE_LIMITED' ? 5 * minute : minute
      if (result.status === 'RATE_LIMITED') limitedUntil.set(source, clock() + duration)
      cache.set(key, { result, until: clock() + duration })
      return result
    }).finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }

  const universe = () => query('catalog', { view: 'catalog' }, 6 * 60 * minute)
  function publicCatalog(raw: Output): BorsapyCatalog {
    const members = raw.members
    if (raw.status === 'READY' && Array.isArray(members) && members.length === 100 &&
      new Set(members).size === 100 && members.every(validSymbol)) {
      return { status: 'READY', members, all: Array.isArray(raw.all) ? raw.all.filter(validSymbol) : [],
        bist30: Array.isArray(raw.bist30) && raw.bist30.length === 30 &&
          new Set(raw.bist30).size === 30 && raw.bist30.every(validSymbol) ? raw.bist30 : undefined,
        names: raw.names,
        listSource: 'borsapy', referenceDate: localDay(Date.parse(raw.fetchedAt ?? iso(clock()))) }
    }
    return { status: raw.status === 'READY' ? 'SCHEMA_ERROR' : raw.status, members: bist100PilotSymbols, all: [],
      referenceDate: bist100PilotDate, listSource: 'snapshot' }
  }

  return {
    catalog: async () => publicCatalog(await universe()),
    async opportunityData() {
      const list = publicCatalog(await universe())
      const raw = list.status === 'RUNTIME_MISSING' ? { status: list.status } :
        await query('scan/opportunities/' + opportunityCloseDay(clock()) + '/' + list.members.join(','),
          { view: 'opportunities', symbols: list.members }, 5 * minute)
      return { list, raw }
    },
    /**
     * Tüm evrenin parçalı taraması (V6-BDA-002). `members` yerine katalogun `all` alanını kullanır;
     * BIST-100 fırsat raporuna dokunmaz. Parçalama ölçümden zorunludur — bkz. universe-scan.ts.
     */
    async universeScan(): Promise<{ status: BorsapyStatus; referenceDate: string; result: UniverseScanResult | null }> {
      const list = publicCatalog(await universe())
      if (list.status !== 'READY' || !list.all.length) {
        return { status: list.status === 'READY' ? 'NO_DATA' : list.status, referenceDate: list.referenceDate, result: null }
      }
      const day = opportunityCloseDay(clock())
      const result = await scanUniverse({
        universe: list.all,
        clock,
        run: (symbols) => query('scan/universe/' + day + '/' + symbols.join(','),
          { view: 'opportunities', symbols }, 5 * minute),
      })
      return { status: 'READY', referenceDate: list.referenceDate, result }
    },
    async scan(frame: MarketCandleFrame): Promise<MarketCandleReport> {
      const list = publicCatalog(await universe())
      const key = 'scan/' + frame + '/' + list.members.join(',')
      const raw = list.status === 'RUNTIME_MISSING' ? { status: list.status } :
        await query(key, { view: 'scan', frame, symbols: list.members }, frame === '1w' ? 60 * minute : 5 * minute)
      const result = summarize(raw.rows ?? [], list.members)
      let status: BorsapyStatus = raw.status
      if (status === 'READY') {
        if (!result.start) status = 'NO_DATA'
        else if (stale(result.start, frame, clock())) status = 'STALE'
        else if (result.missing.length) status = 'PARTIAL'
      }
      return { source: 'borsapy', status, total: list.members.length, checked: raw.checked ?? 0,
        referenceDate: list.referenceDate, listSource: list.listSource, fetchedAt: raw.fetchedAt ?? null, frames: { [frame]: result } }
    },
    async history(symbol: string, frame: MarketCandleFrame): Promise<BorsapyHistory> {
      const raw = await query('history/' + symbol + '/' + frame, { view: 'history', symbol, frame }, 5 * minute)
      const rows = raw.rows ?? []
      const status = raw.status === 'READY' && rows[0] && stale(rows[0].start, frame, clock()) ? 'STALE' : raw.status
      return { status, fetchedAt: raw.fetchedAt, rows }
    },
    async intradayBatch(requests: IntradayRequestRow[]): Promise<IntradayBatch> {
      const key = 'archive-intraday/' + requests.map(row => row.symbol + ':' + (row.since ?? '')).join(',')
      const raw = await query(key, { view: 'archive-intraday', requests }, 60_000)
      return { status: raw.status, series: raw.series ?? {} }
    },
    async closedHistory(symbol: string, through: string, limit = 240): Promise<BorsapyHistory> {
      const raw = await query('closed-history/' + symbol + '/' + through + '/' + limit,
        { view: 'monitor-daily', symbols: [symbol], through, limit }, 5 * minute)
      return { status: raw.status, fetchedAt: raw.fetchedAt, rows: raw.series?.[symbol] ?? [] }
    },
    async financials(symbol: string): Promise<BorsapyFinancials> {
      const list = await universe()
      if (list.status === 'RUNTIME_MISSING') return { status: list.status }
      const group = list.banks?.includes(symbol) || list.insurers?.includes(symbol) ? 'UFRS' : 'XI_29'
      return query('financials/' + symbol, { view: 'financials', symbol, group }, 4 * 60 * minute)
    },
  }
}

export async function serveBorsapy(req: IncomingMessage, res: ServerResponse, runtime: ReturnType<typeof startBorsapy>) {
  if (req.url?.split('?')[0] !== borsapyPath) return false
  res.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(req)) {
    res.writeHead(403).end()
    return true
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return true
  }
  const params = new URL(req.url!, 'http://localhost').searchParams
  const view = params.get('view'), symbol = params.get('symbol'), frame = params.get('frame')
  let read: () => Promise<unknown>
  if (view === 'catalog') read = runtime.catalog
  else if (view === 'universe') read = runtime.universeScan
  else if (view === 'scan' && isMarketCandleFrame(frame)) read = () => runtime.scan(frame)
  else if (view === 'history' && validSymbol(symbol) && isMarketCandleFrame(frame)) read = () => runtime.history(symbol, frame)
  else if (view === 'financials' && validSymbol(symbol)) read = () => runtime.financials(symbol)
  else { res.writeHead(400).end(); return true }
  const body = req.method === 'HEAD' ? undefined : JSON.stringify(await read())
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
  return true
}
