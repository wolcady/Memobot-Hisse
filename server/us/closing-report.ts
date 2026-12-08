import type { UsScanReport, UsForwardView, UsPaperOrder, UsUniverseRankingView } from '../../shared/us-market.ts'

import type { OptionClosingReport } from './option-closing-report.ts'
import type { UsModelState } from './model-portfolio.ts'

export function buildUsClosingReport(day: string, ranking: UsUniverseRankingView, scans: UsScanReport[],
  forward: UsForwardView, orders: UsPaperOrder[], modelPortfolio: UsModelState | null, generatedAt: string, options?:OptionClosingReport) {
  const signals = scans.flatMap(scan => scan.results.flatMap(row => row.decision?.episode && row.decision.plan ?
    [{ symbol: row.symbol, episode: row.decision.episode.id, at: scan.publishedAt ?? scan.at,
      direction: row.decision.direction, strategy: row.decision.plan.strategy, plan: row.decision.plan,
      score: row.decision.score, disclosures: row.decision.disclosures ?? null }] : []))
  const unique = [...new Map(signals.map(row => [row.episode, row])).values()]
  const latest = scans.at(-1)
  return { day, generatedAt, currency: 'USD', ranking, scans, signals: unique,
    market: { pulse: latest?.marketPulse ?? null, benchmarks: latest?.benchmarks ?? [],
      marketBarEnd: latest?.marketBarEnd ?? null,
      breadth: { population: 'fundamental_pass_ranked_only', above50: ranking.top.filter(row => row.above50).length,
        above200: ranking.top.filter(row => row.above200).length, denominator: ranking.top.length } },
    summary: { scans: scans.length, uniqueSignals: unique.length, buys: unique.filter(row => row.direction === 'AL').length,
      sells: unique.filter(row => row.direction === 'SAT').length,
      missingRows: scans.reduce((sum, scan) => sum + scan.results.filter(row => row.reason).length, 0) },
    forward, orders, modelPortfolio, options,
    quality: { rankingCoverage: ranking.rankedCount / Math.max(1, ranking.eligible),
      scanStatus: scans.length ? 'OBSERVED' : 'MISSING',
      paperScope: 'latest 50 local orders; gross USD, not net account PnL',
      breadthScope: 'Top 100 only; not exchange-wide' } }
}
export type UsClosingReport = ReturnType<typeof buildUsClosingReport>
