import { randomUUID } from 'node:crypto'
import type { BistAgentStatus, BistCandle, BistMarketSnapshot, DecisionFrame, QualityStatus, ReasonCode } from '../../shared/bist.ts'
import { localDay, iso } from './calendar.ts'
import { malformedCandleReasons, validateStoredCandle } from './candles.ts'
import type { AgentRuntime } from './runtime.ts'

type MarketContext = ReturnType<AgentRuntime['analysisContext']>
const checkedSlots: Record<DecisionFrame, number> = { '1d': 5, '1w': 4 }
const usable = new Set<QualityStatus>(['READY', 'DELAYED_15M', 'EOD_ONLY'])

export function marketQualityReady(quality: QualityStatus) { return usable.has(quality) }

export function marketSnapshots(
  symbol: string, observedAt: string, status: BistAgentStatus, context: MarketContext, rows: BistCandle[],
): Record<DecisionFrame, BistMarketSnapshot> {
  return {
    '1d': marketSnapshot(symbol, '1d', observedAt, status, context, rows),
    '1w': marketSnapshot(symbol, '1w', observedAt, status, context, rows),
  }
}

export function marketSnapshot(
  symbol: string, frame: DecisionFrame, observedAt: string, status: BistAgentStatus, { schedule, catalog }: MarketContext,
  rows: BistCandle[],
): BistMarketSnapshot {
  const reasons = new Set<ReasonCode>(status.reasons)
  const base: BistMarketSnapshot = {
    id: randomUUID(), version: 'bist-market-decision-1', symbol, frame, observedAt, status,
    quality: status.quality, reasons: [], candle: null, calendarThrough: null,
    expectedCloseAt: null, nextDueAt: null, missingCandles: null, invalidCandles: null,
  }
  function result(quality: QualityStatus, extra?: ReasonCode): BistMarketSnapshot {
    if (extra) reasons.add(extra)
    return { ...base, quality, reasons: [...reasons] }
  }
  if (!status.provider || !status.lastRunAt) return result(marketQualityReady(status.quality) ? 'SOURCE_UNAVAILABLE' : status.quality)
  if (status.lastRunAt > observedAt || (status.receivedAt && status.receivedAt > observedAt)) return result('PARTIAL', 'FUTURE_TIMESTAMP')
  const day = localDay(Date.parse(observedAt))
  if (!schedule || !catalog || day < schedule.from || day > schedule.through) {
    return result(marketQualityReady(status.quality) ? 'CALENDAR_UNVERIFIED' : status.quality, 'CALENDAR_UNVERIFIED')
  }
  base.calendarThrough = schedule.through
  if (!catalog.instruments.some((item) => item.symbol === symbol)) return result('SOURCE_UNAVAILABLE', 'UNCOVERED_SYMBOL')
  if (!catalog.intervals.includes(frame) && !catalog.intervals.includes('15m')) {
    return result('INSUFFICIENT_GRANULARITY', 'INSUFFICIENT_GRANULARITY')
  }
  const delay = catalog.intervals.includes(frame) ? 0 : catalog.documentedDelaySeconds * 1000
  const dueAt = (end: string) => Date.parse(end) + delay
  const cutoff = Date.parse(observedAt)
  const slots = schedule[frame]
  const expected = slots.filter((slot) => dueAt(slot.end) <= cutoff).slice(-checkedSlots[frame])
  const next = slots.find((slot) => dueAt(slot.end) > cutoff)
  base.expectedCloseAt = expected.at(-1)?.end ?? null
  base.nextDueAt = next ? iso(dueAt(next.end)) : null
  if (!expected.length) return result('INSUFFICIENT_HISTORY', 'INSUFFICIENT_HISTORY')

  const expectedByStart = new Map(expected.map((slot) => [slot.start, slot.end]))
  const ready = new Map<string, BistCandle>()
  let invalid = 0
  for (const row of rows) {
    if (row.timeframe !== frame || !expectedByStart.has(row.start)) continue
    if (row.receivedAt > observedAt) continue
    if (row.end !== expectedByStart.get(row.start) || !validateStoredCandle(row, status.provider, symbol, observedAt) ||
      !marketQualityReady(row.quality) || !row.corporateActionsVerified || row.adjustment === 'UNKNOWN' || ready.has(row.start)) {
      invalid++
      continue
    }
    ready.set(row.start, row)
  }
  base.invalidCandles = invalid
  base.missingCandles = expected.length - ready.size
  base.candle = [...ready.values()].sort((a, b) => b.end.localeCompare(a.end))[0] ?? null
  if (!marketQualityReady(status.quality)) return result(status.quality)
  if (invalid || status.invalidCandles || status.reasons.some((reason) => malformedCandleReasons.includes(reason))) {
    return result('SCHEMA_ERROR', 'INVALID_CANDLE')
  }
  if (base.candle?.end !== base.expectedCloseAt) return result('STALE', 'STALE')
  if (base.missingCandles || status.missingCandles) return result('PARTIAL', 'PARTIAL')
  return result(base.candle.quality)
}

export async function captureMarketSnapshot(data: AgentRuntime, symbol: string, frame: DecisionFrame, observedAt: string) {
  const status = data.status()
  const context = data.analysisContext()
  try {
    const rows = status.provider && context.schedule ? await data.recent(symbol) : []
    return marketSnapshot(symbol, frame, observedAt, status, context, rows)
  } catch {
    return marketSnapshot(symbol, frame, observedAt, { ...status, quality: 'STORAGE_UNAVAILABLE',
      reasons: [...new Set<ReasonCode>([...status.reasons, 'STORAGE_UNAVAILABLE'])] }, {}, [])
  }
}

export function marketCoversCutoff(snapshot: BistMarketSnapshot, cutoff: string) {
  return snapshot.observedAt <= cutoff &&
    Boolean(snapshot.calendarThrough && localDay(Date.parse(cutoff)) <= snapshot.calendarThrough) &&
    (!snapshot.nextDueAt || cutoff < snapshot.nextDueAt)
}
