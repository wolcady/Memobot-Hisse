import { monitorRules, priceZoneLabels, regimeLabels, tradeStatusLabels } from '../../shared/monitor.ts'
import type {
  MonitorCandidate, MonitorOutcome, PerformanceBreakdown, PerformanceStats, PerformanceView, TradeRecord,
} from '../../shared/monitor.ts'
import { strategyCatalog } from '../../shared/strategy.ts'
import type { DailyBar } from './source.ts'

/**
 * Performans defteri: her öneri hedef, zarar kes ya da zaman aşımı olana kadar günlerce izlenir.
 *
 * Açılıştan sonra aynı günlük mumda görülen stop ve hedefin sırası bilinmiyorsa sonuç belirsizdir.
 * İlk günün uçları yalnızca tetik sonrası gözlemlerden alınır.
 */

const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits

function close(trade: TradeRecord, status: TradeRecord['status'], price: number, date: string, indexClose: number | null) {
  trade.status = status
  trade.exitPrice = round(price)
  trade.exitDate = date
  trade.indexExit = indexClose
  if (trade.entry !== null) {
    trade.rMultiple = round((price - trade.entry) / trade.risk, 3)
    trade.returnPercent = round((price / trade.entry - 1) * 100, 3)
  }
  return trade
}

function extremes(trade: TradeRecord, bar: Pick<DailyBar, 'high' | 'low'>) {
  if (trade.entry === null) return
  const up = round((bar.high - trade.entry) / trade.risk, 3)
  const down = round((bar.low - trade.entry) / trade.risk, 3)
  trade.mfeR = trade.mfeR === null ? up : Math.max(trade.mfeR, up)
  trade.maeR = trade.maeR === null ? down : Math.min(trade.maeR, down)
}

/** Yayın gününün kapanış sonucundan deftere kayıt açar. */
export function openTrade(candidate: MonitorCandidate, outcome: MonitorOutcome, sessionDate: string,
  _bar: Pick<DailyBar, 'high' | 'low' | 'close'> | undefined, indexClose: number | null): TradeRecord | null {
  if (outcome.status === 'PENDING' || (outcome.status === 'DATA_MISSING' &&
    (outcome.modelEntry === null || !outcome.activatedAt || !outcome.entryObservedAt))) return null
  const entry = outcome.modelEntry
  const risk = (entry ?? candidate.entry) - candidate.stop
  if (!(risk > 0)) return null
  const trade: TradeRecord = {
    id: sessionDate + '/' + candidate.symbol, symbol: candidate.symbol, name: candidate.name, sessionDate,
    decision_id: candidate.decision_id, entryObservedAt: outcome.entryObservedAt,
    signal_id: candidate.signal_id ?? sessionDate + '/' + candidate.symbol,
    primaryStrategy: candidate.primaryStrategy, supportingStrategies: candidate.supportingStrategies,
    activatedAt: outcome.activatedAt, openCloseReturnPercent: outcome.status === 'AT_CLOSE' ? outcome.returnPercent : null,
    publishedAt: candidate.publishedAt, sector: candidate.sector, entry, plannedEntry: candidate.entry, stop: candidate.stop, target: candidate.target,
    risk: round(risk), status: 'OPEN', sessions: 1, lastDate: sessionDate, exitPrice: null, exitDate: null,
    rMultiple: null, returnPercent: null, mfeR: null, maeR: null, indexEntry: indexClose, indexExit: null,
    signals: candidate.signals ?? [], fundamentalScore: candidate.fundamentalScore, technicalScore: candidate.technicalScore,
    legacyTechnicalScore: candidate.legacyTechnicalScore ?? null, combinedScore: candidate.combinedScore,
    bulletin: candidate.bulletin?.opinion ?? null, context: candidate.context ?? null,
  }
  if (outcome.status === 'NO_TRIGGER' || outcome.status === 'CANCELLED' || entry === null) {
    trade.status = outcome.status === 'CANCELLED' ? 'CANCELLED' : 'NO_TRIGGER'
    trade.exitDate = sessionDate
    return trade
  }
  if (outcome.observedHigh !== undefined && outcome.observedLow !== undefined) {
    extremes(trade, { high: outcome.observedHigh, low: outcome.observedLow })
  }
  if (outcome.status === 'STOP_SEEN') return close(trade, 'STOP', candidate.stop, sessionDate, indexClose)
  if (outcome.status === 'TARGET_SEEN') return close(trade, 'TARGET', candidate.target, sessionDate, indexClose)
  if (monitorRules.timeoutSessions <= 1 && outcome.close !== null) return close(trade, 'TIMEOUT', outcome.close, sessionDate, indexClose)
  return trade
}

/** Açık bir kaydı bir sonraki günlük mumla ilerletir. */
export function advanceTrade(trade: TradeRecord, bar: DailyBar, indexClose: number | null): TradeRecord {
  if (trade.status !== 'OPEN' || bar.date <= trade.lastDate) return trade
  const next = structuredClone(trade)
  next.sessions++
  next.lastDate = bar.date
  if (bar.open <= next.stop) return close(next, 'STOP', bar.open, bar.date, indexClose)
  if (bar.open >= next.target) return close(next, 'TARGET', bar.open, bar.date, indexClose)
  if (bar.low <= next.stop && bar.high >= next.target) {
    next.status = 'AMBIGUOUS'
    next.exitDate = bar.date
    return next
  }
  if (bar.low <= next.stop) return close(next, 'STOP', next.stop, bar.date, indexClose)
  if (bar.high >= next.target) return close(next, 'TARGET', next.target, bar.date, indexClose)
  extremes(next, bar)
  if (next.sessions >= monitorRules.timeoutSessions) return close(next, 'TIMEOUT', bar.close, bar.date, indexClose)
  return next
}

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

/** %95 Wilson aralığı. */
export function wilson(wins: number, total: number, z = 1.96) {
  if (!total) return [null, null] as const
  const p = wins / total
  const denominator = 1 + z * z / total
  const centre = (p + z * z / (2 * total)) / denominator
  const margin = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denominator
  return [centre - margin, centre + margin] as const
}

export const minimumSample = 30

export function performanceStats(trades: TradeRecord[]): PerformanceStats {
  const closed = trades.filter(trade => trade.rMultiple !== null && ['TARGET', 'STOP', 'TIMEOUT'].includes(trade.status))
  const results = closed.map(trade => trade.rMultiple!)
  const wins = results.filter(value => value > 0)
  const losses = results.filter(value => value <= 0)
  const [low, high] = wilson(wins.length, closed.length)
  const grossWin = wins.reduce((sum, value) => sum + value, 0)
  const grossLoss = -losses.reduce((sum, value) => sum + value, 0)
  let streak = 0
  let maxStreak = 0
  for (const trade of [...closed].sort((a, b) => (a.exitDate ?? '').localeCompare(b.exitDate ?? '') || a.id.localeCompare(b.id))) {
    streak = trade.rMultiple! <= 0 ? streak + 1 : 0
    maxStreak = Math.max(maxStreak, streak)
  }
  const excess = closed.filter(trade => trade.indexEntry && trade.indexExit && trade.returnPercent !== null)
    .map(trade => trade.returnPercent! - (trade.indexExit! / trade.indexEntry! - 1) * 100)
  const r = (value: number | null, digits = 3) => value === null ? null : round(value, digits)
  return {
    trades: closed.length, wins: wins.length,
    winRate: closed.length ? r(wins.length / closed.length) : null, winRateLow: r(low), winRateHigh: r(high),
    averageWinR: r(average(wins)), averageLossR: r(average(losses)), expectancyR: r(average(results)),
    profitFactor: grossLoss > 0 ? r(grossWin / grossLoss) : null,
    averageReturn: r(average(closed.flatMap(trade => trade.returnPercent === null ? [] : [trade.returnPercent]))), averageExcess: r(average(excess)),
    averageSessions: r(average(closed.map(trade => trade.sessions)), 2),
    averageMfeR: r(average(closed.flatMap(trade => trade.mfeR === null ? [] : [trade.mfeR]))),
    averageMaeR: r(average(closed.flatMap(trade => trade.maeR === null ? [] : [trade.maeR]))),
    maxLosingStreak: maxStreak, insufficient: closed.length < minimumSample,
  }
}

type Grouping = { id: string; label: string; keys: (trade: TradeRecord) => [key: string, label: string][] }

const strategyNames = new Map(strategyCatalog.map(item => [item.id as string, item.name]))
const bucket = (value: number | null | undefined, edges: number[], labels: string[]) => {
  if (value === null || value === undefined) return ['?', 'Bilinmiyor'] as [string, string]
  const index = edges.findIndex(edge => value < edge)
  const position = index < 0 ? labels.length - 1 : index
  return [String(position), labels[position]] as [string, string]
}

const groupings: Grouping[] = [
  { id: 'signal', label: 'Strateji', keys: trade => trade.signals.map(id => [id, id.split('_')[0] + ' · ' + (strategyNames.get(id) ?? id)]) },
  { id: 'zone', label: '52 hafta konumu', keys: trade => trade.context ? [[trade.context.zone, priceZoneLabels[trade.context.zone]]] : [['?', 'Bilinmiyor']] },
  { id: 'veto', label: 'Gölge uyarı', keys: trade => !trade.context ? [['?', 'Bilinmiyor']] :
    trade.context.vetoes.length ? [['yes', 'Uyarı vardı (kural uygulansa engellenirdi)']] : [['no', 'Uyarı yoktu']] },
  { id: 'extension', label: 'EMA20’den uzaklık', keys: trade => [bucket(trade.context?.extensionAtr, [1, 2, 2.5], ['< 1 ATR', '1–2 ATR', '2–2,5 ATR', '> 2,5 ATR'])] },
  { id: 'technical', label: 'Teknik puan', keys: trade => [bucket(trade.technicalScore, [70, 80, 90], ['65–69', '70–79', '80–89', '90+'])] },
  { id: 'combined', label: 'Birleşik puan', keys: trade => [bucket(trade.combinedScore, [75, 80, 85], ['70–74', '75–79', '80–84', '85+'])] },
  { id: 'regime', label: 'Piyasa rejimi', keys: trade => [[trade.context?.regime ?? 'UNKNOWN', regimeLabels[trade.context?.regime ?? 'UNKNOWN']]] },
  { id: 'impulse', label: 'Elder impulse', keys: trade => [[trade.context?.impulse ?? '?', { GREEN: 'Yeşil', BLUE: 'Mavi', RED: 'Kırmızı', '?': 'Bilinmiyor' }[trade.context?.impulse ?? '?']]] },
  { id: 'bulletin', label: 'Osmanlı bülteni', keys: trade => [trade.bulletin ? ['yes', 'Bülten etkisi var'] : ['no', 'Bülten etkisi yok']] },
]

export function performanceView(trades: TradeRecord[], recent = 50): PerformanceView {
  const sorted = [...trades].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.symbol.localeCompare(b.symbol))
  const noTrigger = trades.filter(trade => trade.status === 'NO_TRIGGER').length
  const breakdowns: PerformanceBreakdown[] = groupings.map(group => {
    const map = new Map<string, { label: string; trades: TradeRecord[] }>()
    for (const trade of trades) {
      for (const [key, label] of group.keys(trade)) {
        const row = map.get(key) ?? { label, trades: [] }
        row.trades.push(trade)
        map.set(key, row)
      }
    }
    return { id: group.id, label: group.label, rows: [...map].map(([key, row]) => ({ key, label: row.label, ...performanceStats(row.trades) }))
      .filter(row => row.trades > 0).sort((a, b) => b.trades - a.trades || a.label.localeCompare(b.label)) }
  })
  return {
    since: trades.length ? trades.map(trade => trade.sessionDate).sort()[0] : null,
    open: trades.filter(trade => trade.status === 'OPEN').length,
    noTrigger, noTriggerRate: trades.length ? round(noTrigger / trades.length, 3) : null,
    overall: performanceStats(trades), breakdowns, recent: sorted.slice(0, recent),
  }
}

const percent = new Intl.NumberFormat('tr-TR', { style: 'percent', maximumFractionDigits: 0 })
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })

export function performanceText(stats: PerformanceStats) {
  if (!stats.trades) return 'Performans: henüz kapanmış öneri yok.'
  return 'Performans (kapanan ' + stats.trades + ' öneri): kazanma ' + percent.format(stats.winRate ?? 0) +
    (stats.winRateLow !== null ? ' (%95 aralık ' + percent.format(stats.winRateLow) + '–' + percent.format(stats.winRateHigh ?? 0) + ')' : '') +
    ' · beklenti ' + number.format(stats.expectancyR ?? 0) + 'R' +
    (stats.profitFactor !== null ? ' · kâr faktörü ' + number.format(stats.profitFactor) : '') +
    (stats.averageExcess !== null ? ' · XU100’e göre ort. ' + number.format(stats.averageExcess) + ' puan' : '') +
    (stats.insufficient ? ' · örneklem 30’un altında, yorum için erken' : '')
}

export { tradeStatusLabels }
