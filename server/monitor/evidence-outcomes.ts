import type { TradeRecord } from '../../shared/monitor.ts'

// Same one-way cost assumption as the V2 threshold comparison.
export const v2ComparisonCostPerSide = 0.002
const closedStatuses = new Set(['TARGET', 'STOP', 'TIMEOUT'])

export function evidenceKnownBefore(trade: TradeRecord, cutoff: number) {
  const published = Date.parse(trade.publishedAt)
  const observed = Date.parse(trade.exitObservedAt ?? '')
  return closedStatuses.has(trade.status) && Number.isFinite(published) &&
    Number.isFinite(observed) && published < observed && observed <= cutoff
}

export function closedNetR(trade: Pick<TradeRecord, 'status' | 'entry' | 'exitPrice' | 'risk'>) {
  const { entry, exitPrice, risk } = trade
  if (!closedStatuses.has(trade.status) || entry === null || exitPrice === null ||
    ![entry, exitPrice, risk].every(value => Number.isFinite(value) && value > 0)) return null
  const net = (exitPrice * (1 - v2ComparisonCostPerSide) - entry * (1 + v2ComparisonCostPerSide)) / risk
  return Number.isFinite(net) ? net : null
}

export function uniqueClosedEvidence(trades: readonly TradeRecord[], cutoff: number) {
  const known = trades.filter(trade => evidenceKnownBefore(trade, cutoff))
    .sort((a, b) => Date.parse(a.exitObservedAt!) - Date.parse(b.exitObservedAt!) || a.id.localeCompare(b.id))
  const byOpportunity = new Map<string, TradeRecord>()
  const ambiguous = new Set<string>()
  for (const trade of known) {
    const key = trade.signal_id ?? trade.decision_id ?? trade.id
    const old = byOpportunity.get(key)
    if (!old) byOpportunity.set(key, trade)
    else if (old.symbol !== trade.symbol || old.publishedAt !== trade.publishedAt || old.status !== trade.status ||
      old.entry !== trade.entry || old.exitPrice !== trade.exitPrice || old.risk !== trade.risk) ambiguous.add(key)
  }
  return [...byOpportunity].filter(([key]) => !ambiguous.has(key)).map(([, trade]) => trade)
}
