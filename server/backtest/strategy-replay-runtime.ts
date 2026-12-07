import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { strategyReplayPath } from '../../shared/strategy-replay.ts'
import type { ReplayModelChoice, StrategyReplayConfig, StrategyReplayResult, StrategyReplayView } from '../../shared/strategy-replay.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { usDecisionSignals } from '../../shared/us-market.ts'
import type { UsExchange, UsScanReport, UsStockFeed } from '../../shared/us-market.ts'
import { localDay } from '../bist/calendar.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import { combinedScore } from '../monitor/scoring.ts'
import type { DecisionModelObservation } from '../monitor/statistics-v2.ts'
import { technicalV2, technicalV2Version } from '../monitor/technical-v2.ts'
import type { CandleSource, ReportCandle } from '../report/evidence.ts'
import { compareV2Thresholds } from '../report/v2-calibration.ts'
import type { V2CalibrationCandidate } from '../report/v2-calibration.ts'
import { compareFrozenModel } from '../report/v2-model-study.ts'
import type { FrozenModelStudy, V2EvidenceCandidate } from '../report/v2-model-study.ts'
import type { MarketRegime } from '../../shared/monitor.ts'
import { uiRequest } from '../ui-request.ts'
import { sessionBounds } from './replay-bars.ts'
import { replayPlan, replaySummary, validReplayLevels } from './strategy-replay.ts'
import type { ReplayBar, ReplayPlan } from './strategy-replay.ts'
import { checkPyBroker } from './strategy-replay-python.ts'

type Picked = Omit<ReplayPlan, 'regular' | 'bars' | 'benchmark'> & { exchange?: UsExchange; candidate?: SignalJournalRow['candidate'] }
interface Sources {
  bistSignals(through: string): SignalJournalRow[]
  bistCandles: CandleSource
  us: {
    reports(from: string, through: string): UsScanReport[]
    day(at: string): string
    regular(exchange: UsExchange, day: string): ReplayPlan['regular']
    bars(symbol: string, day: string, feed: UsStockFeed): ReplayBar[]
  }
  python?: string
  file?: string
  clock?: () => number
}

class ReplayInputError extends Error {}
const dayMs = 86_400_000
interface StoredFrozenModel { id: string; title: string; from: string; through: string; study: FrozenModelStudy }
const maxResults = 240
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const validDate = (value: unknown): value is string => typeof value === 'string' && datePattern.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString().slice(0, 10) === value

export function parseStrategyReplayConfig(value: unknown, today: string): StrategyReplayConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ReplayInputError('Replay ayarları geçersiz.')
  const input = value as Partial<StrategyReplayConfig>
  const { market, from, through, holdoutFrom, symbol, strategy, version, usFeed, maxHoldBars, commissionBps, slippageBps,
    compareParameters, checkPyBroker, frozenModelId } = input
  if ((market !== 'BIST' && market !== 'US') || !validDate(from) || !validDate(through) || from > through ||
    through > today || Date.parse(through) - Date.parse(from) > 89 * dayMs) {
    throw new ReplayInputError('Tek bir piyasa için en fazla 90 günlük geçerli bir dönem seç.')
  }
  if (holdoutFrom !== null && (!validDate(holdoutFrom) || holdoutFrom <= from || holdoutFrom > through)) {
    throw new ReplayInputError('Ayrı değerlendirme dönemi, başlangıçtan sonra ve bitişten önce başlamalı.')
  }
  if (compareParameters && !holdoutFrom) throw new ReplayInputError('Parametre kıyaslaması için ayrı bir değerlendirme başlangıcı seç.')
  if (symbol !== null && (typeof symbol !== 'string' || !/^[A-Z0-9][A-Z0-9./-]{0,19}$/.test(symbol)) ||
    [strategy, version].some(item => item !== null && (typeof item !== 'string' || !item.trim() || item.length > 96)) ||
    (frozenModelId != null && (market !== 'BIST' || typeof frozenModelId !== 'string' || !/^[0-9a-f-]{36}$/.test(frozenModelId)))) {
    throw new ReplayInputError('Sembol, strateji veya sürüm filtresi geçersiz.')
  }
  const bounded = (number: unknown, min: number, max: number): number is number =>
    typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max
  if ((usFeed !== 'iex' && usFeed !== 'sip') || !bounded(maxHoldBars, 1, 40) || !bounded(commissionBps, 0, 300) ||
    !bounded(slippageBps, 0, 300) || typeof compareParameters !== 'boolean' || typeof checkPyBroker !== 'boolean') {
    throw new ReplayInputError('Fiyat akışı, mum sayısı ve maliyetleri kontrol et.')
  }
  return { market, from, through, holdoutFrom, symbol, strategy: strategy?.trim() ?? null, version: version?.trim() ?? null,
    usFeed, maxHoldBars, commissionBps, slippageBps, compareParameters, checkPyBroker, frozenModelId: frozenModelId ?? null }
}

function toReplayBar(record: ReportCandle): ReplayBar {
  const { start, closedAt: end, observedAt, open, high, low, close, volume } = record
  return { start, end, observedAt, open, high, low, close, volume }
}

function selectSignals(config: StrategyReplayConfig, sources: Sources) {
  const picked: Picked[] = []
  let skippedUnversioned = 0
  if (config.market === 'BIST') {
    for (const row of sources.bistSignals(config.through)) {
      const { candidate, primaryStrategy } = row
      if (row.day < config.from || row.day > config.through || (config.symbol && config.symbol !== candidate.symbol)) continue
      if (config.strategy && config.strategy !== primaryStrategy?.strategy_id && config.strategy !== primaryStrategy?.strategyKey) continue
      if (config.version && config.version !== primaryStrategy?.strategy_version) continue
      const published = Date.parse(candidate.publishedAt)
      const source = Date.parse(primaryStrategy?.candleClosedAt ?? '')
      if (!candidate.decision_id || !primaryStrategy?.strategy_version || !Number.isFinite(published) || !Number.isFinite(source) ||
        source > published || (candidate.decidedAt && Date.parse(candidate.decidedAt) > published) ||
        (primaryStrategy.side && primaryStrategy.side !== 'AL') || !validReplayLevels(candidate.entry, candidate.stop, candidate.target)) {
        skippedUnversioned++
        continue
      }
      picked.push({ id: row.signal_id, symbol: candidate.symbol, session: row.day, at: new Date(published).toISOString(),
        strategy: primaryStrategy.strategyKey ?? primaryStrategy.strategy_id, version: primaryStrategy.strategy_version, entry: candidate.entry,
        stop: candidate.stop, target: candidate.target, order: 'BREAKOUT', candidate })
    }
  } else {
    const seen = new Set<string>()
    for (const report of sources.us.reports(config.from, config.through)) {
      if (report.settings.feed !== config.usFeed) continue
      const published = Date.parse(report.publishedAt ?? '')
      for (const row of report.results) {
        if ((config.symbol && config.symbol !== row.symbol) || row.reason) continue
        if (row.decision && !row.decision.episode) continue
        for (const signal of usDecisionSignals(row)) {
          const { entry, stop, target, strategy, version } = signal
          if (signal.direction !== 'AL' || (config.strategy && config.strategy !== strategy) ||
            (config.version && config.version !== version && config.version !== report.decisionVersion)) continue
          const source = Date.parse(row.barEnd ?? '')
          if (!Number.isFinite(source) || !Number.isFinite(published) || source > published || !version ||
            entry === null || stop === null || target === null || !validReplayLevels(entry, stop, target)) {
            skippedUnversioned++
            continue
          }
          const day = sources.us.day(row.barEnd!)
          if (day < config.from || day > config.through) continue
          const id = row.decision?.episode?.id ?? [row.symbol, row.barEnd, strategy, version].join('/')
          if (seen.has(id)) continue
          seen.add(id)
          picked.push({ id, symbol: row.symbol, exchange: row.exchange, session: day, at: new Date(published).toISOString(),
            strategy, version, order: 'LIMIT', entry, stop, target })
        }
      }
    }
  }
  picked.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  return { picked: picked.slice(0, maxResults), omittedByLimit: Math.max(0, picked.length - maxResults), skippedUnversioned }
}

function replayInputs(config: StrategyReplayConfig, sources: Sources) {
  const { picked, ...counts } = selectSignals(config, sources)
  const bist = new Map<string, Map<string, ReplayBar[]>>()
  const prices = new Map<string, ReplayBar[]>()
  for (const day of new Set(picked.filter(item => !item.exchange).map(item => item.session))) {
    const names = [...new Set(picked.filter(item => item.session === day).map(item => item.symbol))]
    const series = sources.bistCandles([...names, 'XU100'], day)
    bist.set(day, new Map(Object.entries(series).map(([symbol, rows]) => [symbol, rows.map(toReplayBar)])))
  }
  function usBars(symbol: string, day: string) {
    const key = symbol + '/' + day
    const cached = prices.get(key)
    if (cached) return cached
    const rows = sources.us.bars(symbol, day, config.usFeed)
    prices.set(key, rows)
    return rows
  }
  const plans: ReplayPlan[] = picked.map(item => {
    if (item.exchange) return { ...item, regular: sources.us.regular(item.exchange, item.session),
      bars: usBars(item.symbol, item.session), benchmark: usBars('SPY', item.session) }
    const bounds = sessionBounds(item.session)
    return { ...item, regular: bounds && { open: bounds.open, close: bounds.end },
      bars: bist.get(item.session)?.get(item.symbol) ?? [], benchmark: bist.get(item.session)?.get('XU100') ?? [] }
  })
  return { plans, picked, ...counts }
}

function modelEvidence(picked: Picked[], outcomes: StrategyReplayResult['rows']) {
  const measured = new Map(outcomes.map(row => [row.id, row]))
  const series: V2EvidenceCandidate[] = []
  for (const plan of picked) {
    const candidate = plan.candidate
    const v2 = candidate?.comparisonV2
    if (!candidate || !v2?.auditPlan || v2.score.version !== technicalV2Version || v2.score.total == null ||
      v2.combinedScore == null || !Number.isFinite(v2.combinedScore) || !Number.isFinite(Date.parse(v2.auditPlan.capturedAt)) ||
      Date.parse(v2.auditPlan.capturedAt) > Date.parse(plan.at) ||
      v2.auditPlan.entry !== plan.entry || v2.auditPlan.stop !== plan.stop || v2.auditPlan.target !== plan.target) continue
    const row = measured.get(plan.id)
    const outcome = row && row.netR !== null && row.outcomeObservedAt ? {
      observedAt: row.outcomeObservedAt, netR: row.netR, target: row.status === 'TARGET',
      status: row.status === 'STOP' ? 'STOP' as const : row.status === 'TARGET' ? 'TARGET' as const : 'TIMEOUT' as const,
    } : undefined
    series.push({
      session: plan.session, id: plan.id, symbol: plan.symbol, decisionAt: plan.at, baselineScore: v2.combinedScore,
      baselineEligible: true, v2Eligible: true, technicalScore: v2.score.total, combinedScore: v2.combinedScore,
      memoryAdjustment: 0, outcome, regime: v2.regime ?? 'UNKNOWN', score: v2.score,
      fundamentalScore: candidate.fundamentalScore, opinion: candidate.bulletin?.opinion, observations: v2.modelObservations ?? [],
    })
  }
  return series
}

function modelComparison(input: readonly V2EvidenceCandidate[], assessed: string): StrategyReplayResult['modelComparison'] {
  const series: V2CalibrationCandidate[] = []
  let withStatistics = 0
  for (const row of input) {
    const sameScope = row.score.accepted.filter(item => item.component !== 'statistics')
    const technical = technicalV2(sameScope, row.decisionAt).total
    if (technical === null) continue
    if (sameScope.length < row.score.accepted.length) withStatistics++
    series.push({ ...row, technicalScore: technical,
      combinedScore: combinedScore(row.fundamentalScore, technical, row.opinion).value })
  }
  if (!series.length || !withStatistics) return {
    usable: series.length, withStatistics, pairedSessions: 0, baselineR: null, withoutStatisticsR: null, baselineClosed: 0, withoutStatisticsClosed: 0,
  }
  const [paired] = compareV2Thresholds(series, [{ technical: 0, combined: 0 }], 5, assessed)
  return {
    usable: series.length, withStatistics, pairedSessions: paired.pairedSessions,
    baselineR: paired.baseline.meanNetR, withoutStatisticsR: paired.technicalV2.meanNetR,
    baselineClosed: paired.baseline.resolved, withoutStatisticsClosed: paired.technicalV2.resolved,
  }
}

function modelChoices(rows: SignalJournalRow[], now: number) {
  const grouped = new Map<string, { link: FrozenModelStudy['link']; regime: MarketRegime; values: number[] }>()
  const seen = new Set<string>()
  for (const row of rows) {
    const record = row.candidate
    const observedAt = Date.parse(record.publishedAt)
    if (!record.decision_id || !Number.isFinite(observedAt) || observedAt > now) continue
    const regime = record.comparisonV2?.regime
    if (!regime || regime === 'UNKNOWN') continue
    for (const observation of record.comparisonV2?.modelObservations ?? []) {
      const { sourceAt, observedAt: captured, value, overlapsScore, sample, strategyKey, strategyVersion, timeframe, model, modelVersion, metric } = observation
      if (overlapsScore || !Number.isFinite(value) || !Number.isSafeInteger(sample) || sample <= 0 ||
        !(Date.parse(sourceAt) <= Date.parse(captured) && Date.parse(captured) <= observedAt)) continue
      const link: Pick<DecisionModelObservation, keyof FrozenModelStudy['link']> = { strategyKey, strategyVersion, timeframe, model, modelVersion, metric }
      const id = JSON.stringify([regime, link])
      const source = [id, record.symbol, sourceAt].join('/')
      if (seen.has(source)) continue
      seen.add(source)
      const group = grouped.get(id) ?? { link, regime, values: [] }
      group.values.push(value)
      grouped.set(id, group)
    }
  }
  return [...grouped].flatMap(([id, group]) => {
    const samples = group.values.length
    if (samples < 8) return []
    const center = group.values.reduce((total, value) => total + value, 0) / samples
    const scale = Math.sqrt(group.values.reduce((total, value) => total + (value - center) ** 2, 0) / samples)
    if (!(scale > 0)) return []
    const { link } = group
    return [{ id, title: [link.strategyKey, link.strategyVersion, link.timeframe, link.model, link.metric, group.regime].join(' · '),
      samples, center, scale, link, regime: group.regime }]
  }).sort((a, b) => b.samples - a.samples || a.title.localeCompare(b.title))
}

export function startStrategyReplay(sources: Sources) {
  const { file = resolve('runtime', 'strategy-replay.sqlite'), clock = Date.now } = sources
  let db: DatabaseSync | undefined
  let active: Promise<StrategyReplayResult> | undefined
  function database() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const next = new DatabaseSync(file)
    next.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS strategy_replay_reports (id TEXT PRIMARY KEY, market TEXT NOT NULL, at TEXT NOT NULL, resolved INTEGER NOT NULL, value TEXT NOT NULL); ' +
      'CREATE TABLE IF NOT EXISTS strategy_frozen_models (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, value TEXT NOT NULL)')
    return db = next
  }
  function view(id?: string): StrategyReplayView {
    const sql = database()
    const reports = sql.prepare('SELECT id, market, at, resolved FROM strategy_replay_reports ORDER BY at DESC, id DESC LIMIT 30').all()
      .map(row => ({ id: String(row.id), market: row.market === 'US' ? 'US' as const : 'BIST' as const, at: String(row.at), resolved: Number(row.resolved) }))
    const selected = id && sql.prepare('SELECT value FROM strategy_replay_reports WHERE id = ?').get(id)
    const frozenModels = sql.prepare('SELECT value FROM strategy_frozen_models ORDER BY created_at DESC LIMIT 20').all()
      .map(row => JSON.parse(String(row.value)) as StoredFrozenModel)
      .map(({ id, title, from, through }) => ({ id, title, from, through }))
    return { reports, frozenModels, report: selected ? JSON.parse(String(selected.value)) as StrategyReplayResult : null }
  }
  const choices = (now: number) => modelChoices(sources.bistSignals(localDay(now)), now)
  function freeze(raw: unknown) {
    const now = clock()
    const { choiceId, from, through, direction, maximumPoints } = raw as {
      choiceId?: unknown; from?: unknown; through?: unknown; direction?: unknown; maximumPoints?: unknown
    }
    if (typeof choiceId !== 'string' || !validDate(from) || !validDate(through) || from <= localDay(now) || through < from ||
      Date.parse(through) - Date.parse(from) > 59 * dayMs || (direction !== 1 && direction !== -1) ||
      typeof maximumPoints !== 'number' || !Number.isFinite(maximumPoints) || maximumPoints <= 0 || maximumPoints > 15) {
      throw new ReplayInputError('Sabit model için gelecekteki dönem, yön ve 0–15 arası katkı sınırı seç.')
    }
    const choice = choices(now).find(item => item.id === choiceId)
    if (!choice) throw new ReplayInputError('Seçili model için yeterli zaman damgalı örnek bulunamadı.')
    const study: FrozenModelStudy = {
      link: choice.link, regime: choice.regime, scoreVersion: technicalV2Version, frozenAt: new Date(now).toISOString(),
      holdoutFrom: new Date(from + 'T00:00:00+03:00').toISOString(), holdoutThrough: new Date(through + 'T23:59:59.999+03:00').toISOString(),
      threshold: { technical: 0, combined: 0 }, center: choice.center, scale: choice.scale, direction, maximumPoints,
    }
    const stored = { id: randomUUID(), title: choice.title, from, through, study } satisfies StoredFrozenModel
    database().prepare('INSERT INTO strategy_frozen_models VALUES (?, ?, ?)').run(stored.id, study.frozenAt, JSON.stringify(stored))
  }
  function frozenModel(id: string, config: StrategyReplayConfig, evidence: readonly V2EvidenceCandidate[], now: string) {
    const row = database().prepare('SELECT value FROM strategy_frozen_models WHERE id = ?').get(id)
    if (!row) throw new ReplayInputError('Sabit model arşiv kaydı bulunamadı.')
    const stored = JSON.parse(String(row.value)) as StoredFrozenModel
    if (config.from > stored.from || config.through < stored.through) throw new ReplayInputError('Rapor dönemi sabit modelin ileri dönemini kapsamalı.')
    const result = compareFrozenModel(evidence, stored.study, 5, now)
    return { id, status: result.status, blockers: result.blockers, modelObservations: result.modelObservations,
      knownOutcomes: 'knownModelOutcomes' in result ? result.knownModelOutcomes ?? 0 : 0,
      meanNetRGain: 'netRGain' in result ? result.netRGain ?? null : null }
  }
  async function run(config: StrategyReplayConfig): Promise<StrategyReplayResult> {
    const now = clock()
    const { plans, picked, skippedUnversioned, omittedByLimit } = replayInputs(config, sources)
    const rows = plans.map(plan => replayPlan(plan, config, now))
    const assessed = new Date(now).toISOString()
    const split = config.holdoutFrom
    const holdout = (data: typeof rows) => split ? replaySummary(data.filter(row => row.session >= split)) : null
    const train = (data: typeof rows) => data.filter(row => split && row.session < split &&
      (row.outcomeObservedAt === null || (config.market === 'US' ? sources.us.day(row.outcomeObservedAt) :
        localDay(Date.parse(row.outcomeObservedAt))) < split))
    const variants = config.compareParameters && split ? [0.75, 1, 1.25].flatMap(stopFactor => [0.75, 1, 1.25].map(targetFactor => {
      const results = plans.map(plan => replayPlan(plan, config, now, { stop: stopFactor, target: targetFactor }))
      return { stopFactor, targetFactor, training: replaySummary(train(results)), holdout: holdout(results) }
    })) : []
    const selected = variants.filter(item => item.training.resolved >= 5 && item.training.meanNetR !== null)
      .sort((left, right) => right.training.meanNetR! - left.training.meanNetR! ||
        Math.abs(left.stopFactor - 1) + Math.abs(left.targetFactor - 1) - Math.abs(right.stopFactor - 1) - Math.abs(right.targetFactor - 1))[0]
    const evidence = config.market === 'BIST' ? modelEvidence(picked, rows) : null
    const result: StrategyReplayResult = {
      id: randomUUID(), at: assessed, config, currency: config.market === 'BIST' ? 'TRY' : 'USD',
      benchmark: config.market === 'BIST' ? 'XU100' : 'SPY', skippedUnversioned, omittedByLimit,
      overall: replaySummary(rows), holdout: holdout(rows), variants, rows,
      selectedVariant: selected ? { stopFactor: selected.stopFactor, targetFactor: selected.targetFactor } : null,
      modelComparison: evidence ? modelComparison(evidence, assessed) : null,
      frozenModelComparison: evidence && config.frozenModelId ? frozenModel(config.frozenModelId, config, evidence, assessed) : undefined,
      python: await checkPyBroker(rows, config, sources.python),
    }
    database().prepare('INSERT INTO strategy_replay_reports VALUES (?, ?, ?, ?, ?)')
      .run(result.id, config.market, result.at, result.overall.resolved, JSON.stringify(result))
    return result
  }
  return {
    async serve(request: IncomingMessage, response: ServerResponse) {
      if (request.url?.split('?')[0] !== strategyReplayPath) return false
      const reply = (status: number, body: unknown) => response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      }).end(JSON.stringify(body))
      if (!localBulletinRequest(request) || !uiRequest(request)) { reply(403, { error: 'Strateji replay’i yerel uygulamada aç.' }); return true }
      try {
        if (request.method === 'GET') {
          const query = new URL(request.url!, 'http://localhost').searchParams
          if (query.get('models') === '1') {
            const items: ReplayModelChoice[] = choices(clock()).map(({ id, title, samples, center, scale }) => ({ id, title, samples, center, scale }))
            reply(200, { items })
            return true
          }
          const id = query.get('id') ?? undefined
          if (id && !/^[0-9a-f-]{36}$/.test(id)) throw new ReplayInputError('Replay kayıt kimliği geçersiz.')
          reply(200, view(id))
        } else if (request.method === 'POST' && request.headers['content-type']?.startsWith('application/json')) {
          if (active) { reply(409, { error: 'Bir strateji replay çalışması sürüyor.' }); return true }
          request.setEncoding('utf8')
          let body = ''
          for await (const chunk of request) {
            body += chunk
            if (Buffer.byteLength(body) > 4096) throw new ReplayInputError('Replay isteği çok büyük.')
          }
          let raw: unknown
          try { raw = JSON.parse(body) } catch { throw new ReplayInputError('Replay isteği okunamadı.') }
          if (raw && typeof raw === 'object' && 'action' in raw && raw.action === 'freeze') {
            freeze(raw)
            reply(200, view())
            return true
          }
          const config = parseStrategyReplayConfig(raw, localDay(clock()))
          if (active) { reply(409, { error: 'Bir strateji replay çalışması sürüyor.' }); return true }
          active = run(config)
          try {
            const report = await active
            reply(200, { ...view(), report } satisfies StrategyReplayView)
          } finally { active = undefined }
        } else {
          response.setHeader('Allow', 'GET, POST')
          reply(request.method === 'POST' ? 415 : 405, { error: 'Geçerli bir JSON replay isteği gönder.' })
        }
      } catch (error) {
        reply(error instanceof ReplayInputError ? 400 : 500, { error: error instanceof ReplayInputError ? error.message : 'Replay arşivi okunamadı veya kaydedilemedi.' })
      }
      return true
    },
    async close() {
      await active?.catch(() => {})
      db?.close()
      db = undefined
    },
  }
}
