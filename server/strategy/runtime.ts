import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  bistSwingProfile, bistSwingStrategies, initialBistSwingSelection, initialStrategySelection, strategyCatalog,
  strategyParameters, strategyPath, supertrendId,
} from '../../shared/strategy.ts'
import type {
  StrategyVersion, VersionedStrategyId, AnalysisFrame, StrategyId, StrategyPageData, StrategyParameters, StrategySelection, TechnicalRun, TechnicalScope,
} from '../../shared/strategy.ts'
import { initialBistStatus } from '../../shared/bist.ts'
import type { BistAgentStatus, BistInstrument, DecisionFrame } from '../../shared/bist.ts'
import { resolveUniverse } from '../bist/agent.ts'
import type { startBorsapy } from '../bist/borsapy.ts'
import { iso } from '../bist/calendar.ts'
import { marketSnapshots } from '../bist/decision-market.ts'
import { validSymbol } from '../bist/provider.ts'
import type { AgentRuntime } from '../bist/runtime.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import { borsapyQuality, latestClosedDaily, previewFrames } from './borsapy.ts'
import { prepareFrames, sourceFailure } from './data.ts'
import { bistSwingRuleVersion, effectiveFrame, evaluateStrategies, ruleVersion } from './engine.ts'
import { evaluateSupertrendBatch } from './supertrend.ts'
import { pythonWorker } from '../bist/borsapy.ts'
import { evaluateAlphaV2Batch } from './alpha-trend-v2.ts'
import { emaV2History, evaluateEmaV2Batch } from './ema-v2.ts'
import type { Frames } from './data.ts'
import { technicalStore } from './store.ts'

const ids = new Set(strategyCatalog.map(({ id }) => id))
const enabledIds = new Set(strategyCatalog.filter(({ unavailable }) => !unavailable).map(({ id }) => id))
const periodIds = new Set(strategyCatalog.filter(({ eod }) => eod).map(({ id }) => id))
const swingPeriodIds = new Set(bistSwingStrategies.filter(({ eod }) => eod).map(({ id }) => id))
const universeNames = new Set(['bist30', 'bist100', 'all', 'watchlist'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function recordOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Geçersiz istek.')
  return value as Record<string, unknown>
}

function scopeOf(universe: unknown, watchlist: unknown): TechnicalScope {
  if (typeof universe !== 'string' || !universeNames.has(universe) || !Array.isArray(watchlist) ||
    watchlist.length > 600 || watchlist.some((item) => !validSymbol(item))) throw new Error('Geçersiz evren veya izleme listesi.')
  return { universe: universe as TechnicalScope['universe'], watchlist: universe === 'watchlist' ? [...new Set(watchlist as string[])].sort() : [] }
}

export function readSelection(input: unknown, preview = false): StrategySelection {
  const { enabled, eodFrames, parameters, holding } = recordOf(input)
  if (!Array.isArray(enabled) || enabled.length > ids.size || !enabled.every((item) => typeof item === 'string' && enabledIds.has(item)) ||
    typeof holding !== 'boolean') throw new Error('Geçersiz strateji seçimi.')
  const frames = recordOf(eodFrames)
  for (const [id, frame] of Object.entries(frames)) {
    if (!(preview ? swingPeriodIds : periodIds).has(id) || (frame !== '1d' && frame !== '1w')) {
      throw new Error('Bu strateji belirtilen aralığı desteklemiyor.')
    }
  }
  const overrides = recordOf(parameters)
  const params = (preview ? initialBistSwingSelection() : initialStrategySelection()).parameters
  for (const [key, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(strategyParameters, key)) throw new Error('Bilinmeyen strateji parametresi.')
    const name = key as keyof StrategyParameters
    const spec = strategyParameters[name]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max ||
      ('integer' in spec && !Number.isSafeInteger(value))) throw new Error(`${spec.label} değeri izin verilen aralıkta olmalı.`)
    params[name] = value
  }
  return { enabled: [...new Set(enabled as StrategyId[])], eodFrames: frames as StrategySelection['eodFrames'], parameters: params, holding }
}

const scopeKey = (scope: TechnicalScope) => createHash('sha256').update(JSON.stringify(scope)).digest('hex')

class RequestFailure extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type PreviewSource = Pick<ReturnType<typeof startBorsapy>, 'catalog' | 'closedHistory' | 'history'>

export function startStrategyRuntime(env: Record<string, string | undefined>, data: AgentRuntime, borsapy?: PreviewSource,
  selectedVersion: (id: VersionedStrategyId) => StrategyVersion = () => 'V1') {
  const database = env.DATABASE_URL && /^postgres(?:ql)?:\/\//.test(env.DATABASE_URL) ? env.DATABASE_URL : undefined
  const store = database ? technicalStore(database) : undefined
  const running = new Set<string>()
  const previews = new Map<string, Promise<TechnicalRun>>()
  const worker = pythonWorker(env)

  async function scoreEmaV2(symbol: string, frames: Frames, at: string, frame: AnalysisFrame, selection: StrategySelection) {
    const report = selection.enabled.includes('S02')
      ? (await evaluateEmaV2Batch(worker, new Map([[symbol, frames]]), at, frame, selection.holding)).get(symbol) : undefined
    return { frames, report }
  }

  async function scoreAlphaV2(symbol: string, frames: Frames, at: string, frame: AnalysisFrame, selection: StrategySelection) {
    const report = selection.enabled.includes('S01')
      ? (await evaluateAlphaV2Batch(worker, new Map([[symbol, frames]]), at, frame)).get(symbol) : undefined
    return { frames, report }
  }

  function symbolsFor(scope: TechnicalScope) {
    const catalog = data.analysisContext().catalog
    if (scope.universe === 'watchlist') return scope.watchlist.map((symbol) =>
      catalog?.instruments.find((item) => item.symbol === symbol) ?? { symbol, companyName: symbol, indices: [] })
    return catalog ? resolveUniverse(catalog, scope.universe, []).instruments : []
  }

  function availableFrames(snapshot: BistAgentStatus) {
    const { catalog, schedule } = data.analysisContext()
    if (!catalog || !schedule || sourceFailure(snapshot)) return []
    const frames = new Set<AnalysisFrame>(catalog.intervals)
    if (frames.has('15m')) for (const frame of ['30m', '1h', '4h', '1d', '1w'] as const) frames.add(frame)
    return [...frames]
  }

  async function previewUniverse(scope: TechnicalScope) {
    if (!borsapy) throw new RequestFailure(503, 'Bu uygulamada borsapy bağlantısı hazır değil.')
    const catalog = await borsapy.catalog()
    const bist30 = new Set(catalog.bist30 ?? [])
    const bist100 = new Set(catalog.members)
    const members = scope.universe === 'watchlist' ? scope.watchlist : scope.universe === 'bist30' ? [...bist30] :
      scope.universe === 'bist100' ? catalog.members : catalog.all
    const symbols = members.map((symbol): BistInstrument => ({
      symbol, companyName: catalog.names?.[symbol] || symbol,
      indices: [...(bist30.has(symbol) ? ['BIST30'] as const : []), ...(bist100.has(symbol) ? ['BIST100'] as const : [])],
    }))
    const data: BistAgentStatus = {
      ...initialBistStatus(borsapyQuality(catalog.status), scope.universe),
      provider: 'borsapy', mode: 'DELAYED_15M',
    }
    return { symbols, data, availableFrames: ['1d', '1w', '15m'] satisfies AnalysisFrame[] }
  }

  return {
    async findAsOf(symbol: string, cutoff: string, id?: string, frame?: DecisionFrame) {
      return await store?.findAsOf(symbol, cutoff, id, frame) ?? null
    },
    async get(scope: TechnicalScope, symbol?: string, runId?: string, preview = false): Promise<StrategyPageData> {
      const status = data.status()
      const source = preview ? await previewUniverse(scope) : {
        symbols: symbolsFor(scope), data: status, availableFrames: availableFrames(status),
      }
      const result: StrategyPageData = {
        ...source, selection: preview ? initialBistSwingSelection() : initialStrategySelection(),
        run: null, history: [], canRecord: Boolean(store),
      }
      if (!store) return result
      try {
        await store.ready()
        if (symbol) {
          const key = scopeKey(scope)
          const [run, history] = await Promise.all([store.read(key, symbol, runId), store.history(key, symbol)])
          return { ...result, run, history }
        }
      } catch {
        return { ...result, canRecord: false }
      }
      return result
    },

    async preview(scope: TechnicalScope, symbol: string, selection: StrategySelection): Promise<TechnicalRun> {
      if (!borsapy) throw new RequestFailure(503, 'Bu uygulamada borsapy bağlantısı hazır değil.')
      if (!(await previewUniverse(scope)).symbols.some((item) => item.symbol === symbol)) {
        throw new RequestFailure(400, 'Sembol seçili BIST evreninde veya izleme listesinde bulunmalı.')
      }
      const alphaVersion = selectedVersion('S01')
      const emaVersion = selectedVersion('S02')
      const requestKey = JSON.stringify([scope, symbol, selection, alphaVersion, emaVersion])
      const existing = previews.get(requestKey)
      if (existing) return await existing
      if (previews.size >= 4) throw new RequestFailure(409, 'Başka bir teknik değerlendirme tamamlanıyor.')
      const run = (async (): Promise<TechnicalRun> => {
        const startedAt = Date.now()
        const completed = latestClosedDaily(startedAt)
        const wantsIntraday = bistSwingStrategies.some(item => selection.enabled.includes(item.id as StrategyId) &&
          (effectiveFrame(item, selection) === '15m' || item.higher === '15m'))
        const [daily, intraday] = await Promise.all([
          completed ? borsapy.closedHistory(symbol, completed.date, emaVersion === 'V2' && selection.enabled.includes('S02') ? emaV2History : undefined) : { status: 'NO_DATA' as const, rows: [] },
          completed && wantsIntraday ? borsapy.history(symbol, '15m') : null,
        ])
        const decidedAt = iso(Date.now())
        const { frames, status } = previewFrames(symbol, scope.universe, startedAt, daily, intraday)
        const supertrend = selection.enabled.includes(supertrendId)
          ? (await evaluateSupertrendBatch(worker, new Map([[symbol, frames]]), decidedAt, '1d', '1w')).get(symbol) : undefined
        const [S01, S02] = await Promise.all([
          alphaVersion === 'V2' ? scoreAlphaV2(symbol, frames, decidedAt, selection.eodFrames.S01 ?? '1d', selection) : undefined,
          emaVersion === 'V2' ? scoreEmaV2(symbol,
            previewFrames(symbol, scope.universe, startedAt, daily, intraday, emaV2History).frames, decidedAt,
            selection.eodFrames.S02 ?? '1d', selection) : undefined,
        ])
        const { decisions } = evaluateStrategies({
          symbol, decisionAt: decidedAt, source: status, frames, selection, profile: bistSwingProfile, supertrend, versionsV2: { S01, S02 },
        })
        return { id: randomUUID(), symbol, scope, selection, decidedAt, decisions, ruleVersion: bistSwingRuleVersion }
      })().finally(() => previews.delete(requestKey))
      previews.set(requestKey, run)
      return await run
    },

    async run(scope: TechnicalScope, symbol: string, selection: StrategySelection): Promise<TechnicalRun> {
      if (!store) throw new RequestFailure(503, 'Değerlendirme kaydı için PostgreSQL bağlantısı gerekli.')
      if (!symbolsFor(scope).some((item) => item.symbol === symbol)) {
        throw new RequestFailure(400, 'Sembol Veri Ajanının seçili evreninde veya açıkça seçilmiş izleme listesinde bulunmalı.')
      }
      const key = scopeKey(scope)
      const requestKey = `${key}:${symbol}`
      if (running.has(requestKey) || running.size >= 4) throw new RequestFailure(409, 'Başka bir teknik değerlendirme tamamlanıyor.')
      running.add(requestKey)
      try {
        await store.ready()
        const status = data.status()
        const { schedule, catalog } = data.analysisContext()
        const rows = schedule && !sourceFailure(status) ? await data.recent(symbol) : []
        const decidedAt = iso(Date.now())
        const frames = prepareFrames({
          status, rows, schedule, symbol, asOf: decidedAt, documentedDelaySeconds: catalog?.documentedDelaySeconds ?? 0,
          nativeIntervals: catalog?.intervals,
        })
        const supertrend = selection.enabled.includes(supertrendId)
          ? (await evaluateSupertrendBatch(worker, new Map([[symbol, frames]]), decidedAt, '15m', '1h')).get(symbol) : undefined
        const [S01, S02] = await Promise.all([
          selectedVersion('S01') === 'V2' ? scoreAlphaV2(symbol, frames, decidedAt, selection.eodFrames.S01 ?? '1h', selection) : undefined,
          selectedVersion('S02') === 'V2' ? scoreEmaV2(symbol, frames, decidedAt, selection.eodFrames.S02 ?? '15m', selection) : undefined,
        ])
        const { decisions, used } = evaluateStrategies({
          symbol, decisionAt: decidedAt, source: status, frames, selection, supertrend, versionsV2: { S01, S02 },
        })
        const run = { id: randomUUID(), symbol, scope, selection, decidedAt, decisions, ruleVersion,
          market_snapshots: marketSnapshots(symbol, decidedAt, status, { schedule, catalog }, rows), recordedAt: iso(Date.now()) }
        await store.append(key, run, used)
        return run
      } finally {
        running.delete(requestKey)
      }
    },

    async stop() { await store?.close() },
  }
}

async function readJson(request: IncomingMessage) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestFailure(415, 'İstek JSON biçiminde olmalı.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.byteLength
    if (size > 20_000) throw new RequestFailure(413, 'İstek çok büyük.')
    chunks.push(bytes)
  }
  return recordOf(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown)
}

function reply(response: ServerResponse, code: number, data?: unknown) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(data === undefined ? undefined : JSON.stringify(data))
}

function verifyPreviewRequest(request: IncomingMessage) {
  if (!localBulletinRequest(request) || (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) ||
    request.headers['sec-fetch-site'] === 'cross-site') throw new RequestFailure(403, 'Yerel uygulama bağlantısı gerekli.')
}

export async function serveStrategies(request: IncomingMessage, response: ServerResponse,
  runtime: ReturnType<typeof startStrategyRuntime>) {
  if (request.url?.split('?')[0] !== strategyPath) return false
  if (!['GET', 'HEAD', 'POST'].includes(request.method ?? '')) {
    response.setHeader('Allow', 'GET, HEAD, POST')
    reply(response, 405)
    return true
  }
  try {
    if (request.method === 'POST') {
      let input: { symbol: string; scope: TechnicalScope; selection: StrategySelection; preview: boolean }
      try {
        const body = await readJson(request)
        const scope = recordOf(body.scope)
        if (!validSymbol(body.symbol)) throw new Error('Geçersiz sembol.')
        const preview = body.preview === true
        if (preview) verifyPreviewRequest(request)
        input = { symbol: body.symbol, scope: scopeOf(scope.universe, scope.watchlist), selection: readSelection(body.selection, preview), preview }
      } catch (error) {
        if (error instanceof RequestFailure) throw error
        throw new RequestFailure(400, error instanceof SyntaxError ? 'Geçersiz JSON.' :
          error instanceof Error ? error.message : 'Geçersiz değerlendirme girdisi.')
      }
      if (input.preview) reply(response, 200, await runtime.preview(input.scope, input.symbol, input.selection))
      else reply(response, 201, await runtime.run(input.scope, input.symbol, input.selection))
    } else {
      const url = new URL(request.url, 'http://localhost')
      const watchlist = (url.searchParams.get('watchlist') ?? '').split(',').filter(Boolean)
      const symbol = url.searchParams.get('symbol') ?? undefined
      const runId = url.searchParams.get('run') ?? undefined
      const preview = url.searchParams.get('preview') === '1'
      if (preview) verifyPreviewRequest(request)
      let scope: TechnicalScope
      try {
        scope = scopeOf(url.searchParams.get('universe') ?? 'bist100', watchlist)
        if ((symbol !== undefined && !validSymbol(symbol)) || (runId && !uuid.test(runId))) throw new Error('Geçersiz kayıt seçimi.')
      } catch {
        throw new RequestFailure(400, 'Geçersiz evren, sembol veya kayıt kimliği.')
      }
      reply(response, 200, request.method === 'HEAD' ? undefined : await runtime.get(scope, symbol, runId, preview))
    }
  } catch (error) {
    if (error instanceof RequestFailure) reply(response, error.status, { error: error.message })
    else reply(response, 503, { error: 'Teknik değerlendirme alınamadı veya kayıt tamamlanamadı.' })
  }
  return true
}
