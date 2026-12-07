import type { UsScanReport, UsUniverseRankingView } from '../../shared/us-market.ts'

/** Dashboard-only calculation: never changes signal or order eligibility. */
export function overviewScanMetrics(report: UsScanReport | null, ranking: UsUniverseRankingView | null | undefined, policyVersion: string | null | undefined, passed: ReadonlySet<string>) {
  type Row = UsScanReport['results'][number]
  const empty = { evaluatedRows: [] as Row[], candidates: [] as Row[], technical: null }
  if (!report || !ranking || !report.marketBarEnd || report.policyVersion !== policyVersion ||
    report.policyVersion !== ranking.policyVersion || report.settings.feed !== ranking.feed) return empty
  // A new opening/closing ranking must not display signals generated for the superseded list.
  const published = Date.parse(report.publishedAt ?? report.at)
  const rankedAt = Date.parse(ranking.observedAt)
  if (!Number.isFinite(published) || !Number.isFinite(rankedAt) || Date.parse(report.at) < rankedAt) return empty
  const top = new Set(ranking.top.map(row => row.symbol))
  const available = (signal: Row['signals'][number]) => signal.available !== false &&
    signal.applicability !== 'NOT_APPLICABLE' && signal.applicability !== 'SOURCE_UNAVAILABLE'
  const seen = new Set<string>()
  const evaluatedRows = report.results.filter(row => {
    if (seen.has(row.symbol) || !top.has(row.symbol) || !passed.has(row.symbol) || row.reason ||
      row.barEnd !== report.marketBarEnd || !row.signals.some(available)) return false
    seen.add(row.symbol)
    return true
  })
  const candidates = evaluatedRows.filter(row => {
    const decision = row.decision
    const plan = decision?.plan
    return decision?.direction === 'AL' && !!decision.episode && !!plan && plan.direction === 'AL' &&
      plan.entry !== null && plan.stop !== null && plan.target !== null &&
      [plan.entry, plan.stop, plan.target, plan.rewardRisk].every(Number.isFinite) &&
      plan.stop > 0 && plan.stop < plan.entry && plan.entry < plan.target && plan.rewardRisk >= 1.5
  })
  return { evaluatedRows, candidates, technical: { evaluated: evaluatedRows.length,
    passed: evaluatedRows.filter(row => row.signals.some(signal => available(signal) && signal.direction === 'AL')).length,
    total: top.size } }
}
