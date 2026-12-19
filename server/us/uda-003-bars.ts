import { nyParts } from './uda-002-universe.ts'
import type { Exchange, UsPitUniverse } from './uda-002-universe.ts'

type Feed = 'iex' | 'sip'
type Basis = 'RAW' | 'SPLIT_ADJUSTED' | 'DIVIDEND_ADJUSTED' | 'ALL_ADJUSTED'
type Knowledge = { availableAt: string; observedAt: string }
export type Bar = Knowledge & {
  instrumentId: string; feed: Feed; basis: Basis; timeframe: 'INTRADAY' | 'DAILY';
  label: 'START' | 'END' | 'NY_DATE'; nativeAt: string; start: string; end: string;
  open: number; high: number; low: number; close: number; volume: number;
}
export type Action = Knowledge & { id: string; instrumentId: string; revision: number; effectiveAt: string; cancelled: boolean } & (
  { kind: 'SPLIT'; sharesAfterPerBefore: number } |
  { kind: 'CASH_DIVIDEND'; usdPerShare: number; shareBasis: 'AT_EFFECTIVE_TIME' }
)
export type ActionCoverage = Knowledge & {
  instrumentId: string; fromExclusive: string; throughInclusive: string;
  state: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN'; evidenceId: string;
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('UDA003:' + reason)
}
function time(value: string) {
  const ms = Date.parse(value)
  check(Number.isFinite(ms) && new Date(ms).toISOString() === value, 'UTC')
  return ms
}
function known(value: Knowledge, cutoff: string) {
  check(time(value.availableAt) <= time(value.observedAt), 'KNOWLEDGE_ORDER')
  return time(value.observedAt) <= time(cutoff)
}
const positive = (n: number) => Number.isFinite(n) && n > 0
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0

export function validateBar(bar: Bar, exchange: Exchange, calendar: Pick<UsPitUniverse, 'calendar'>, cutoff: string) {
  const start = time(bar.start), end = time(bar.end), native = time(bar.nativeAt)
  check(bar.instrumentId.trim() && ['iex', 'sip'].includes(bar.feed) &&
    ['RAW', 'SPLIT_ADJUSTED', 'DIVIDEND_ADJUSTED', 'ALL_ADJUSTED'].includes(bar.basis), 'SERIES')
  check(start < end && end <= time(bar.availableAt) && known(bar, cutoff), 'BAR_NOT_CLOSED_OR_KNOWN')
  check([bar.open, bar.high, bar.low, bar.close].every(positive) && bar.low <= Math.min(bar.open, bar.close) &&
    bar.high >= Math.max(bar.open, bar.close) && Number.isSafeInteger(bar.volume) && bar.volume >= 0, 'OHLCV')
  const date = nyParts(bar.start).date
  const session = calendar.calendar(exchange, date, bar.start)
  check(session.openUtc && session.closeUtc && start >= time(session.openUtc) && end <= time(session.closeUtc), 'CORE_SESSION')
  if (bar.timeframe === 'DAILY') {
    const local = nyParts(bar.nativeAt)
    check(bar.label === 'NY_DATE' && local.date === date && local.time === '00:00:00' && native % 1000 === 0 &&
      bar.start === session.openUtc && bar.end === session.closeUtc, 'DAILY_BOUNDS')
  } else {
    check(bar.timeframe === 'INTRADAY' && ((bar.label === 'START' && native === start) ||
      (bar.label === 'END' && native === end)), 'INTRADAY_LABEL')
  }
  return { ...bar }
}

export function rawCloseReturns(
  previous: Bar, current: Bar, exchange: Exchange, calendar: Pick<UsPitUniverse, 'calendar'>,
  actions: readonly Action[], coverage: ActionCoverage | null, cutoff: string,
) {
  validateBar(previous, exchange, calendar, cutoff)
  validateBar(current, exchange, calendar, cutoff)
  check(previous.instrumentId === current.instrumentId && previous.feed === current.feed &&
    previous.basis === 'RAW' && current.basis === 'RAW' &&
    previous.timeframe === 'DAILY' && current.timeframe === 'DAILY' && previous.end < current.start, 'RAW_DAILY_PAIR')
  const unknown = { status: 'UNKNOWN_COVERAGE', rawPriceReturn: null, splitAdjustedPriceReturn: null, totalReturn: null } as const
  if (!coverage || coverage.state !== 'COMPLETE' || !coverage.evidenceId.trim() ||
    coverage.instrumentId !== current.instrumentId || !known(coverage, cutoff) ||
    time(coverage.fromExclusive) > time(previous.end) || time(coverage.throughInclusive) < time(current.end) ||
    time(coverage.throughInclusive) > time(coverage.availableAt)) return unknown
  const groups = new Map<string, Action[]>()
  for (const action of actions) {
    if (action.instrumentId !== current.instrumentId || !known(action, cutoff)) continue
    time(action.effectiveAt)
    check(action.id.trim() && typeof action.cancelled === 'boolean' && Number.isSafeInteger(action.revision) && action.revision > 0, 'ACTION_ID')
    check((action.kind === 'SPLIT' && positive(action.sharesAfterPerBefore)) ||
      (action.kind === 'CASH_DIVIDEND' && action.shareBasis === 'AT_EFFECTIVE_TIME' && nonnegative(action.usdPerShare)), 'ACTION_VALUE')
    const revisions = groups.get(action.id) ?? []
    revisions.push(action)
    groups.set(action.id, revisions)
  }
  const resolved = [...groups.values()].flatMap(revisions => {
    revisions.sort((a, b) => a.revision - b.revision)
    check(revisions.every((a, i) => a.revision === i + 1 &&
      (!i || (a.observedAt >= revisions[i - 1].observedAt && a.kind === revisions[i - 1].kind))), 'ACTION_REVISION')
    const latest = revisions[revisions.length - 1]
    return !latest.cancelled && latest.effectiveAt > previous.end && latest.effectiveAt <= current.end ? [latest] : []
  }).sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt))
  if (resolved.some((a, i) => i > 0 && a.effectiveAt === resolved[i - 1].effectiveAt))
    return { ...unknown, status: 'AMBIGUOUS_ACTION_ORDER' } as const
  let shares = 1
  let cash = 0
  for (const action of resolved) {
    if (action.kind === 'SPLIT') shares *= action.sharesAfterPerBefore
    else cash += shares * action.usdPerShare
  }
  const rawPriceReturn = current.close / previous.close - 1
  const splitAdjustedPriceReturn = shares * current.close / previous.close - 1
  const totalReturn = (shares * current.close + cash) / previous.close - 1
  check([rawPriceReturn, splitAdjustedPriceReturn, totalReturn].every(Number.isFinite), 'RETURN_OVERFLOW')
  return { status: 'READY', rawPriceReturn, splitAdjustedPriceReturn, totalReturn } as const
}
