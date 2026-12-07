import { createHash } from 'node:crypto'
import { usDecisionSignals } from '../../shared/us-market.ts'
import type {
  UsOptionContract, UsOptionDecision, UsOptionFeed, UsOptionModel, UsOptionRecommendation, UsOptionSettings, UsScanReport, UsTechnicalSignal,
} from '../../shared/us-market.ts'

const dayMs = 86_400_000
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const strategyVersion = 'option-cohort-v1'
type Side = UsOptionContract['side']
type Record = UsOptionRecommendation
type Quote = { at: string; bid: number; ask: number }
type ScanRow = UsScanReport['results'][number]
type Direction = { side: Side; signal: UsTechnicalSignal; price: number; invalidation: number }

export class UsOptionInputError extends Error {}

export function parseUsOptionSettings(input: unknown): UsOptionSettings {
  const value = input as Partial<UsOptionSettings> | null
  const ranges = [
    ['minDays', 3, 60], ['maxDays', 3, 90], ['maxSpreadPercent', 1, 30],
    ['stopPercent', 5, 80], ['targetPercent', 10, 200],
  ] as const
  if (!value || typeof value.automatic !== 'boolean' || (value.feed !== 'indicative' && value.feed !== 'opra')) {
    throw new UsOptionInputError('Geçerli opsiyon akışı ve çalışma biçimi seç.')
  }
  for (const [key, min, max] of ranges) {
    const number = value[key]
    if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
      throw new UsOptionInputError('Vade, spread veya sanal risk ayarı desteklenen aralığın dışında.')
    }
  }
  const { minDays, maxDays, maxSpreadPercent, stopPercent, targetPercent } = value as UsOptionSettings
  if (minDays > maxDays || targetPercent < stopPercent || stopPercent <= maxSpreadPercent) {
    throw new UsOptionInputError('Vade aralığını ve prim planını kontrol et. Stop yüzdesi spread sınırını aşmalı ve hedef stop kadar büyük olmalı.')
  }
  return { minDays, maxDays, maxSpreadPercent, stopPercent, targetPercent, automatic: value.automatic, feed: value.feed }
}

export const optionWait = (reason: string): UsOptionDecision => ({ action: 'BEKLE', reason, recommendation: null })

export function optionDirection(row: ScanRow | undefined, scan: UsScanReport | undefined, now: number):
  { choice: Direction; reason?: never } | { choice?: never; reason: string } {
  const stamp = Date.parse(row?.barEnd ?? '')
  const chart = row?.chart
  if (!row || !scan || !chart?.length || row.reason || row.barEnd !== scan.marketBarEnd ||
    !Number.isFinite(stamp) || now - stamp > 18 * 60_000 || now < stamp || marketDate.format(stamp) !== marketDate.format(now)) {
    return { reason: 'Güncel ve doğrulanmış dayanak kapanışı yok.' }
  }
  if (row.regime === 'VERİ_EKSİK') return { reason: 'Dayanak piyasa rejimi doğrulanamadı.' }
  if (row.decision?.direction === 'BEKLE') return { reason: row.decision.reason }
  const active = usDecisionSignals(row).filter(value => value.direction !== 'BEKLE')
  if (!active.length || new Set(active.map(value => value.direction)).size !== 1) {
    return { reason: 'Dayanakta yön teyidi eksik veya stratejiler çelişkili.' }
  }
  const signal = [...active].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0]
  const side = signal.direction === 'AL' ? 'CALL' : 'PUT'
  if (side === 'CALL' && row.regime === 'RİSKLİ') return { reason: 'Piyasa rejimi yeni CALL önerisini veto ediyor.' }
  const latest = chart.at(-1)
  if (!latest || Date.parse(latest.end) !== stamp) return { reason: 'Dayanak grafiği son doğrulanmış kapanışla eşleşmiyor.' }
  const price = latest.close
  const invalidation = signal.stop ?? (side === 'CALL' ? row.support : row.resistance)
  if (!Number.isFinite(price) || !(price > 0) || invalidation === null || !Number.isFinite(invalidation) ||
    !(side === 'CALL' ? invalidation > 0 && invalidation < price : invalidation > price)) {
    return { reason: 'Dayanakta geçerli bir bozulma seviyesi bulunamadı.' }
  }
  return { choice: { side, signal, price, invalidation } }
}

type Cohort = { feed: UsOptionFeed; side: Side; version: string; days: number; delta: number; stop: number; target: number }
function cohort(record: Record): Cohort {
  return { feed: record.optionFeed, side: record.contract.side, version: record.strategyVersion,
    days: record.days, delta: Math.abs(record.contract.delta ?? 0), stop: record.settings.stopPercent, target: record.settings.targetPercent }
}
const sameBase = (left: Cohort, right: Cohort) => left.feed === right.feed && left.side === right.side && left.stop === right.stop && left.target === right.target
const sameCohort = (left: Cohort, right: Cohort) => sameBase(left, right) && left.version === right.version &&
  (left.days <= 28) === (right.days <= 28) && (left.delta < 0.5) === (right.delta < 0.5)

function rate(rows: readonly Record[], features: Cohort) {
  const base = rows.filter(row => sameBase(cohort(row), features))
  const group = base.filter(row => sameCohort(cohort(row), features))
  const baseline = (base.filter(row => row.status === 'TARGET').length + 2) / (base.length + 4)
  const model = (group.filter(row => row.status === 'TARGET').length + 8 * baseline) / (group.length + 8)
  const returns = group.flatMap(row => row.returnPercent === null ? [] : [row.returnPercent])
  return { baseline, model, sample: group.length,
    win: returns.length ? returns.filter(value => value > 0).length / returns.length * 100 : null,
    mean: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null }
}

export function optionModel(records: readonly Record[], cutoff: string) {
  const counts = new Map<string, number>()
  for (const row of records) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  const completed = records.filter(row => counts.get(row.id) === 1 && Number.isFinite(Date.parse(row.at)) &&
    Number.isFinite(Date.parse(row.closedAt ?? '')) && Number.isFinite(Date.parse(cutoff)) && (row.status === 'TARGET' || row.status === 'STOP' || row.status === 'INVALIDATED') && row.closedAt &&
    Date.parse(row.at) < Date.parse(row.closedAt) && Date.parse(row.closedAt) < Date.parse(cutoff)).sort((a, b) => a.closedAt!.localeCompare(b.closedAt!))
  let evaluated = 0
  let baseline = 0
  let score = 0
  for (const example of completed.slice(-Math.max(12, Math.floor(completed.length / 4)))) {
    const train = completed.filter(row => Date.parse(row.closedAt!) < Date.parse(example.at))
    const prediction = rate(train, cohort(example))
    if (train.length < 25 || prediction.sample < 8) continue
    const hit = Number(example.status === 'TARGET')
    baseline += (hit - prediction.baseline) ** 2
    score += (hit - prediction.model) ** 2
    evaluated++
  }
  const baselineBrier = evaluated ? baseline / evaluated : null
  const modelBrier = evaluated ? score / evaluated : null
  const active = evaluated >= 12 && baselineBrier !== null && modelBrier !== null && modelBrier + 0.005 < baselineBrier
  const model: UsOptionModel = {
    version: strategyVersion + '-' + createHash('sha256').update(JSON.stringify(completed.map(row => [row.id, row.status, row.closedAt]))).digest('hex').slice(0, 12),
    completed: completed.length, holdout: evaluated, baselineBrier, modelBrier, active,
  }
  return { model, predict: (features: Cohort) => rate(completed, features) }
}

export function optionQuoteAge(feed: UsOptionFeed) { return feed === 'opra' ? 90_000 : 20 * 60_000 }
export function optionDay(now: number, offset = 0) {
  return new Date(Date.parse(marketDate.format(now)) + offset * dayMs).toISOString().slice(0, 10)
}

export function selectOption(contracts: readonly UsOptionContract[], row: ScanRow, direction: Direction, scan: UsScanReport,
  settings: UsOptionSettings, history: readonly Record[], now: number): Record | null {
  const pickedAt = new Date(now).toISOString()
  const today = optionDay(now)
  const fitted = optionModel(history, pickedAt)
  const eligible = contracts.flatMap(contract => {
    const { bid, ask, delta, quoteAt } = contract
    const time = Date.parse(quoteAt ?? '')
    const days = (Date.parse(contract.expiration) - Date.parse(today)) / dayMs
    if (contract.side !== direction.side || !Number.isFinite(days) || days < settings.minDays || days > settings.maxDays ||
      bid === null || ask === null || !Number.isFinite(bid) || !Number.isFinite(ask) || !(bid > 0 && ask >= bid) || !Number.isFinite(time) || time > now || time < Date.parse(row.barEnd ?? '') ||
      now - time > optionQuoteAge(settings.feed) || optionDay(time) !== today || delta === null || !Number.isFinite(delta) ||
      !Number.isFinite(contract.strike) || contract.strike <= 0 ||
      (contract.side === 'CALL' ? delta <= 0 : delta >= 0) || Math.abs(delta) < 0.25 || Math.abs(delta) > 0.75) return []
    const spread = (ask - bid) / ((ask + bid) / 2) * 100
    const stop = Number((ask * (1 - settings.stopPercent / 100)).toFixed(4))
    const target = Number((ask * (1 + settings.targetPercent / 100)).toFixed(4))
    if (spread > settings.maxSpreadPercent || !(stop > 0 && stop < bid && target > ask)) return []
    const statistics = fitted.predict({ feed: settings.feed, side: contract.side, days, version: direction.signal.version,
      delta: Math.abs(delta), stop: settings.stopPercent, target: settings.targetPercent })
    const adjustment = fitted.model.active && statistics.sample >= 8 ? (statistics.model - statistics.baseline) * 0.4 : 0
    const quality = -(spread / 100) - Math.abs(Math.abs(delta) - 0.5) * 0.7 + adjustment
    return [{ contract, days, spread, stop, target, entry: ask, statistics, quality }]
  }).sort((a, b) => b.quality - a.quality || a.days - b.days || a.contract.symbol.localeCompare(b.contract.symbol))
  const top = eligible[0]
  if (!top || !row.barEnd) return null
  return {
    id: 'uso-' + createHash('sha256').update([row.symbol, row.barEnd, direction.side, settings.feed].join('|')).digest('hex').slice(0, 32),
    symbol: row.symbol, exchange: row.exchange, scanId: scan.id, strategy: direction.signal.strategy,
    strategyVersion: direction.signal.version, at: pickedAt, signalAt: row.barEnd, stockFeed: scan.settings.feed,
    optionFeed: settings.feed, contract: top.contract, days: top.days, underlyingPrice: direction.price, invalidation: direction.invalidation,
    support: row.support, resistance: row.resistance, high52: null, low52: null, entry: top.entry, stop: top.stop, target: top.target,
    spreadPercent: top.spread, reason: direction.signal.reason, model: fitted.model, cohortSample: top.statistics.sample,
    targetFrequency: top.statistics.sample >= 8 ? top.statistics.model : null, settings, status: 'OPEN', closedAt: null,
    observedWinPercent: top.statistics.sample >= 8 ? top.statistics.win : null,
    observedMeanReturn: top.statistics.sample >= 8 ? top.statistics.mean : null,
    exitBid: null, returnPercent: null, underlyingExit: null, directionCorrect: null, history: [], chart: row.chart ?? [],
  }
}

export function observeOption(record: Record, quote: Quote | undefined, now: number, underlying?: Quote): Record {
  if (record.status !== 'OPEN') return record
  const seenAt = new Date(now).toISOString()
  if (optionDay(now) > record.contract.expiration) return { ...record, status: 'EXPIRED_UNMEASURED', closedAt: seenAt }
  const time = Date.parse(quote?.at ?? '')
  const last = Date.parse(record.history.at(-1)?.at ?? record.at)
  if (!quote || !Number.isFinite(time) || time <= last || time > now || now - time > optionQuoteAge(record.optionFeed) ||
    !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.bid < 0 || quote.ask <= 0 || quote.ask < quote.bid) return record
  const history = [...record.history.slice(-149), quote]
  const stockAt = Date.parse(underlying?.at ?? '')
  const aligned = underlying && Number.isFinite(underlying.bid) && Number.isFinite(underlying.ask) &&
    underlying.bid > 0 && underlying.ask >= underlying.bid && Number.isFinite(stockAt) && stockAt > Date.parse(record.at) && stockAt <= now &&
    Math.abs(stockAt - time) <= 120_000
  const stock = aligned ? (underlying.ask + underlying.bid) / 2 : null
  const invalidated = stock !== null && (record.contract.side === 'CALL' ? stock <= record.invalidation : stock >= record.invalidation)
  const outcome = quote.bid <= record.stop ? 'STOP' : invalidated ? 'INVALIDATED' : quote.bid >= record.target ? 'TARGET' : 'OPEN'
  return outcome === 'OPEN' ? { ...record, history } : {
    ...record, history, status: outcome, closedAt: seenAt, exitBid: quote.bid, returnPercent: (quote.bid / record.entry - 1) * 100,
    underlyingExit: stock, directionCorrect: stock === null ? null : record.contract.side === 'CALL'
      ? stock > record.underlyingPrice : stock < record.underlyingPrice,
  }
}

