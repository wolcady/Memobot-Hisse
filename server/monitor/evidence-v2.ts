import type { MarketAnalysis, MarketFeature } from '../../shared/daily-analysis.ts'
import type { MarketRegime, MonitorCandidate } from '../../shared/monitor.ts'
import type { TechnicalBaseline, TechnicalScore } from './scoring.ts'
import type { TechnicalV2Evidence } from './technical-v2.ts'
import { qualifiedStatisticalEvidence } from './statistics-v2.ts'

export interface EvidenceMarket {
  analysis: MarketAnalysis
  feature?: MarketFeature
  sector?: string
  sourceAt: string
}

type PricePlan = Pick<MonitorCandidate, 'entry' | 'stop' | 'target'>

export function comparisonEvidence(base: TechnicalBaseline, t: TechnicalScore, regime: MarketRegime | undefined,
  now: string, previousCloseAt: string, plan?: PricePlan, market?: EvidenceMarket) {
  const rows: TechnicalV2Evidence[] = []
  const cutoff = Date.parse(now)
  const captured = Date.parse(base.receivedAt ?? now)
  const closeAt = Date.parse(previousCloseAt)
  if (![cutoff, captured, closeAt].every(Number.isFinite) || captured > cutoff || closeAt > captured ||
    base.bar.date !== previousCloseAt.slice(0, 10)) return rows
  const add = (component: TechnicalV2Evidence['component'], family: string, id: string, points: number,
    sourceAt = previousCloseAt, observedAt = now) => rows.push({ id, family, component, points, approved: true, sourceAt, observedAt })
  const ready = base.signals.filter(signal => t.signals.includes(signal.id) && (!signal.evidence?.candleClosedAt ||
    Date.parse(signal.evidence.candleClosedAt) <= Date.parse(previousCloseAt)))
  if (!ready.length) add('setup', 'RULE_SETUP', 'Geçerli AL teyidi yok', 0)
  for (const signal of ready) {
    const conditions = signal.evidence?.conditions ?? []
    const passed = conditions.filter(condition => condition.passed).length
    const verified = conditions.length ? 10 * passed / conditions.length : 0
    const age = Date.parse(previousCloseAt) - Date.parse(signal.evidence?.candleClosedAt ?? '')
    add('setup', 'RULE_SETUP', signal.label, 10 + verified + (age === 0 ? 5 : 0))
  }
  const features = base.features
  if (features) {
    const entry = plan?.entry ?? t.price
    const stop = plan?.stop ?? features.swingLow20
    const risk = entry - stop
    const resistance = [features.swingHigh20, features.high52].filter(level => level > entry).sort((a, b) => a - b)[0]
    const available = resistance ?? plan?.target ?? entry
    const room = risk > 0 ? (available - entry) / risk : 0
    const supports = stop > 0 && risk > 0 && risk / base.atr14 <= 3
    add('levels', 'SUPPORT_REFERENCE', 'Kapanmış fiyat desteği', features.swingLow20 < entry ? 8 : 0)
    add('levels', 'BREAKOUT_STRUCTURE', 'Kapanışla kırılım ve kapanış kalitesi',
      features.breakoutRecent ? 6 : features.closeLocation >= 0.6 ? 3 : 0)
    add('levels', 'STRUCTURAL_STOP', 'Yapısal stop ve ATR mesafesi', supports ? 5 : 0, t.priceAt)
    add('levels', 'RESISTANCE_ROOM', 'İlk dirence kadar alan (R): ' + room.toFixed(2),
      room >= 2 ? 6 : room >= 1.5 ? 4 : room >= 1 ? 2 : 0, t.priceAt)
  }
  if (regime && regime !== 'UNKNOWN') add('market', 'BIST_TREND', 'BIST TL rejimi: ' + regime,
    regime === 'STRONG' ? 5 : regime === 'NEUTRAL' ? 2.5 : 0)
  if (market) {
    const { analysis, feature, sourceAt } = market
    const covered = analysis.rising + analysis.falling + analysis.flat
    if (covered > 0 && covered / analysis.total >= 0.7) add('market', 'BIST_BREADTH', 'BIST piyasa genişliği',
      5 * analysis.rising / covered, sourceAt, analysis.observedAt)
    const sector = analysis.sectors.find(row => row.sector === market.sector && row.covered >= 3 && row.covered >= row.total * 0.6)
    const relative = (value: number) => value > 0 ? 5 : value < 0 ? 0 : 2.5
    if (sector?.relativeWeek != null) add('market', 'SECTOR_STRENGTH', 'Sektör / BIST 5 seans',
      relative(sector.relativeWeek), sourceAt, analysis.observedAt)
    if (sector?.week != null && feature?.week != null) add('market', 'STOCK_SECTOR_STRENGTH', 'Hisse / sektör 5 seans',
      relative(feature.week - sector.week), sourceAt, analysis.observedAt)
  }
  const rvol = base.relativeDailyVolume ?? base.features?.volumeRatio
  if (rvol != null && Number.isFinite(rvol)) {
    const strategyUsedVolume = ready.some(signal => signal.evidence?.conditions?.some(condition => /hacim|rvol/i.test(condition.label)))
    add('liquidity', 'VOLUME_CONFIRMATION', strategyUsedVolume ? 'Hacim strateji teyidinde kullanıldı' : 'Kapanmış günlük göreli hacim',
      strategyUsedVolume ? 0 : Math.min(8, Math.max(0, (rvol - 0.7) * 8)))
  }
  const volume = base.features?.volumeAverage
  if (volume != null && volume > 0) {
    add('liquidity', 'TURNOVER', 'Ortalama hacim × kapanış (TL)', base.bar.close * volume >= 5_000_000 ? 7 : 0)
  }
  return [...rows, ...qualifiedStatisticalEvidence(base, t, previousCloseAt, now)]
}
