import type { IncomingMessage, ServerResponse } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { backtestHorizons, backtestLabels, backtestPath, backtestScopes } from '../../shared/backtest.ts'
import type { BacktestConfig, BacktestLabel, BacktestPageData } from '../../shared/backtest.ts'
import { strategyCatalog } from '../../shared/strategy.ts'
import { iso, localDay, shiftDay } from '../bist/calendar.ts'
import { object, validSymbol } from '../bist/provider.ts'
import type { AgentRuntime } from '../bist/runtime.ts'
import { bistPriceArchiveSchema } from '../bist/price-archive.ts'
import { bistArchiveHistory } from './archive-history.ts'
import { finalizeBacktest, prepareBacktest, selectedSymbols } from './engine.ts'
import { bistHistory, calendarDate, localHistory } from './history.ts'
import { backtestStore, observationPageSize } from './store.ts'
import type { ArchiveInputs } from './store.ts'

const maxRequestBytes = 16_000
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const knownFrames = ['15m', '30m', '1h', '4h', '1d', '1w']
const technicalIds = new Set<string>(strategyCatalog.map(({ id }) => id))
const emptyArchive: ArchiveInputs = { combined: [], technical: [], fundamental: [], news: [], truncated: false }

class RequestFailure extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function numeric(value: unknown, maximum: number, optional = false): value is number | null {
  return optional && value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum
}

export function readBacktestConfig(value: unknown, now = Date.now()): BacktestConfig {
  const raw = object(value)
  const { from, through, universe = 'selected', symbols = [], scope, frame = '1d', horizons = [...backtestHorizons],
    benchmark = 'both', commissionBps = 0, slippageBps = 0, strategy = null, sector = null, label = null,
    minScore = null, maxScore = null } = raw
  if (!calendarDate(from) || !calendarDate(through) || from > through || through > localDay(now) ||
    Date.parse(through) - Date.parse(from) > 1827 * 86_400_000) throw new Error('Tarih aralığı geçersiz. Üst sınır beş yıldır.')
  if ((universe !== 'selected' && universe !== 'historical') || !Array.isArray(symbols) || symbols.length > 80 ||
    !symbols.every(validSymbol) || (universe === 'selected' && !symbols.length)) throw new Error('Bir ile 80 arasında geçerli BIST sembolü veya tarihsel evren seçin.')
  if (typeof scope !== 'string' || !Object.hasOwn(backtestScopes, scope)) throw new Error('Analiz kapsamı geçersiz.')
  const selectedScope = scope as BacktestConfig['scope']
  if (typeof frame !== 'string' || !knownFrames.includes(frame) || (selectedScope === 'combined' && !['1d', '1w'].includes(frame)) ||
    ((selectedScope === 'fundamental' || selectedScope === 'news') && frame !== '1d')) throw new Error('Bu kapsam için seans aralığı geçersiz.')
  if (!Array.isArray(horizons) || !horizons.length || horizons.length > 3 || horizons.some((item) => !backtestHorizons.includes(item)) ||
    (benchmark !== 'both' && benchmark !== 'bist100' && benchmark !== 'sector') ||
    !numeric(commissionBps, 1000) || commissionBps === null || !numeric(slippageBps, 1000) || slippageBps === null) {
    throw new Error('Ufuk, karşılaştırma endeksi veya maliyet varsayımı geçersiz.')
  }
  if ((strategy !== null && (typeof strategy !== 'string' || !technicalIds.has(strategy) ||
    (selectedScope !== 'combined' && selectedScope !== 'technical'))) ||
    (label !== null && (typeof label !== 'string' || !backtestLabels[selectedScope].includes(label as BacktestLabel))) ||
    (sector !== null && (typeof sector !== 'string' || !sector.trim() || sector.length > 100)) ||
    !numeric(minScore, 100, true) || !numeric(maxScore, 100, true) ||
    (minScore !== null && maxScore !== null && minScore > maxScore)) throw new Error('Strateji, sektör, etiket veya puan filtresi geçersiz.')
  return {
    from, through, universe, symbols: universe === 'historical' ? [] : [...new Set(symbols)].sort(),
    scope: selectedScope, frame: frame as BacktestConfig['frame'],
    horizons: [...new Set(horizons)].sort((a, b) => a - b), benchmark, commissionBps, slippageBps,
    label: label as BacktestLabel | null, strategy: strategy as BacktestConfig['strategy'], sector: sector?.trim() ?? null, minScore, maxScore,
  }
}

function readArchiveMarket(path: string, source: string, config: BacktestConfig, cutoff: string) {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=15000;')
    db.exec(bistPriceArchiveSchema)
    return bistArchiveHistory(db, config.symbols, config.from, shiftDay(config.through, 80), cutoff, { source })
  } finally {
    db.close()
  }
}

export function startBacktestRuntime(env: Record<string, string | undefined>, data: AgentRuntime, clock = Date.now) {
  const database = env.DATABASE_URL && /^postgres(?:ql)?:\/\//.test(env.DATABASE_URL) ? env.DATABASE_URL : undefined
  const store = database ? backtestStore(database) : undefined
  const filename = env.BIST_BACKTEST_HISTORY_FILE?.trim()
  // Canli bot ayni dosyaya (varsayilan runtime/monitor.sqlite) kendi tarama dongusunde yaziyor
  // olabilir; bu yuzden kalici bir baglanti tutmuyoruz, her istek icin kisa omurlu acip kapatiyoruz
  // (scripts/backfill-bist-prices.ts'teki ayni busy_timeout gerekcesi).
  const archiveDbPath = env.BIST_BACKTEST_ARCHIVE_DB?.trim()
  const archiveSource = env.BIST_BACKTEST_ARCHIVE_SOURCE?.trim() || 'borsapy'
  let active = 0

  async function prepared(input: unknown) {
    const now = clock()
    let config: BacktestConfig
    try { config = readBacktestConfig(input, now) }
    catch (error) { throw new RequestFailure(400, error instanceof Error ? error.message : 'Geçersiz yapılandırma.') }
    if (active >= 2) throw new RequestFailure(409, 'Başka bir tarihsel değerlendirme tamamlanıyor.')
    active++
    try {
      const cutoff = iso(now)
      const prices = store ? store.prices : async () => []
      const market = filename ? await localHistory(filename, cutoff) :
        archiveDbPath ? readArchiveMarket(archiveDbPath, archiveSource, config, cutoff) :
        await bistHistory(env, data, prices, config.symbols, config.from, shiftDay(config.through, 80), cutoff)
      const symbols = selectedSymbols(config, market)
      const archive = store && symbols.length ? await store.inputs(config, symbols, cutoff) : emptyArchive
      const result = prepareBacktest(config, symbols, market, archive, cutoff)
      if (!store) result.readiness.warnings.unshift('Tarihsel karar arşivini okumak ve çalışmayı kaydetmek için PostgreSQL gerekli.')
      return { config, result }
    } finally {
      active--
    }
  }

  return {
    async get(id: string | undefined, offset: number): Promise<BacktestPageData> {
      const empty = { canRecord: false, history: [], run: null, totalObservations: 0 }
      if (!store) return empty
      try {
        const [history, selected] = await Promise.all([store.list(), id ? store.read(id, offset) : empty])
        if (id && !selected.run) throw new RequestFailure(404, 'Tarihsel çalışma bulunamadı.')
        return { ...selected, canRecord: true, history }
      } catch (error) {
        if (error instanceof RequestFailure) throw error
        if (id) throw new RequestFailure(503, 'Tarihsel çalışma arşivi okunamadı.')
        return empty
      }
    },
    async evidence(id: string, key: string) {
      const value = await store?.evidence(id, key)
      if (!value) throw new RequestFailure(404, 'Bu çalışmada gözlem kaydı bulunamadı.')
      return value
    },
    async prepare(input: unknown) {
      return (await prepared(input)).result.readiness
    },
    async run(input: unknown) {
      if (!store) throw new RequestFailure(503, 'Çalışmayı kaydetmek için PostgreSQL bağlantısı gerekli.')
      const { config, result } = await prepared(input)
      const run = finalizeBacktest(config, result, iso(clock()))
      await store.append(run)
      return { run: { ...run, observations: run.observations.slice(0, observationPageSize) }, totalObservations: run.observations.length }
    },
    async stop() { await store?.close() },
  }
}

async function readBody(request: IncomingMessage) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestFailure(415, 'İstek JSON biçiminde olmalı.')
  }
  if (Number(request.headers['content-length']) > maxRequestBytes) {
    request.resume()
    throw new RequestFailure(413, 'İstek çok büyük.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(part) ? part : Buffer.from(part)
    size += data.length
    if (size > maxRequestBytes) {
      request.resume()
      throw new RequestFailure(413, 'İstek çok büyük.')
    }
    chunks.push(data)
  }
  try { return object(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
  catch { throw new RequestFailure(400, 'İstek gövdesi geçersiz.') }
}

function reply(response: ServerResponse, status: number, body?: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(body === undefined ? undefined : JSON.stringify(body))
}

export async function serveBacktests(request: IncomingMessage, response: ServerResponse,
  runtime: ReturnType<typeof startBacktestRuntime>) {
  if (request.url?.split('?')[0] !== backtestPath) return false
  try {
    if (request.method === 'POST') {
      const body = await readBody(request)
      if (body.action === 'prepare') reply(response, 200, await runtime.prepare(body.config))
      else if (body.action === 'run') reply(response, 201, await runtime.run(body.config))
      else throw new RequestFailure(400, 'İşlem türü geçersiz.')
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url, 'http://localhost').searchParams
      const id = query.get('run') ?? undefined
      const key = query.get('observation')
      const offset = Number(query.get('offset') ?? 0)
      if ((id !== undefined && !uuid.test(id)) || !Number.isSafeInteger(offset) || offset < 0 || offset > 3000 ||
        (key !== null && (!id || !key || key.length > 500))) throw new RequestFailure(400, 'Kayıt veya gözlem kimliği geçersiz.')
      const result = id && key ? await runtime.evidence(id, key) : await runtime.get(id, offset)
      reply(response, 200, request.method === 'HEAD' ? undefined : result)
    } else {
      response.setHeader('Allow', 'GET, HEAD, POST')
      reply(response, 405)
    }
  } catch (error) {
    if (error instanceof RequestFailure) reply(response, error.status, { error: error.message })
    else reply(response, 503, { error: 'Tarihsel veri okunamadı veya çalışma kaydedilemedi.' })
  }
  return true
}
