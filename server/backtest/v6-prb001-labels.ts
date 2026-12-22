/** Deterministic outcome-label contract for isolated PRB research. Not a live signal or order path. */
export type PrbEngine = 'BIST' | 'US' | 'OPT'
export type BarrierBar = {
  sequence: number
  at: number
  availableAt: number
  open: number
  high: number
  low: number
  close: number
}
export type BarrierPlan = {
  takeProfitPct: number
  stopLossPct: number
  maxBars: number
  knownAt: number
}
export type LabelInput = {
  engine: PrbEngine
  sampleId: string
  instrumentId: string
  feedId: string
  decisionAt: number
  entryAt: number
  entryPrice: number
  plan: BarrierPlan
  bars: readonly BarrierBar[]
}
export type LabelClass = -1 | 0 | 1
export type LabelState = 'CLOSED' | 'OPEN' | 'CENSORED' | 'AMBIGUOUS'
export type OutcomeLabel = {
  engine: PrbEngine
  namespace: 'PRB_LABEL_V1/BIST' | 'PRB_LABEL_V1/US' | 'PRB_LABEL_V1/OPT'
  sampleId: string
  instrumentId: string
  feedId: string
  state: LabelState
  label: LabelClass | null
  reason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'TIME_EXIT' | 'HORIZON_OPEN' | 'SEQUENCE_GAP' | 'INTRABAR_BOTH_BARRIERS'
  decisionAt: number
  entryAt: number
  labelEndAt: number | null
  labelKnownAt: number | null
  entryPrice: number
  exitPrice: number | null
  grossReturn: number | null
}
const finiteTime = (value: number) => Number.isSafeInteger(value) && value >= 0
const finitePositive = (value: number) => Number.isFinite(value) && value > 0
function requireValid(ok: unknown, reason: string): asserts ok { if (!ok) throw new Error(reason) }
const namespace = (engine: PrbEngine): OutcomeLabel['namespace'] => `PRB_LABEL_V1/${engine}`

function result(input: LabelInput, state: LabelState, label: LabelClass | null,
  reason: OutcomeLabel['reason'], bar?: BarrierBar, exitPrice?: number): OutcomeLabel {
  const price = exitPrice ?? null
  return {
    engine: input.engine, namespace: namespace(input.engine), sampleId: input.sampleId,
    instrumentId: input.instrumentId, feedId: input.feedId, state, label, reason,
    decisionAt: input.decisionAt, entryAt: input.entryAt, labelEndAt: bar?.at ?? null,
    labelKnownAt: bar?.availableAt ?? null, entryPrice: input.entryPrice,
    exitPrice: price, grossReturn: price === null ? null : price / input.entryPrice - 1,
  }
}

/**
 * Label one decision using only its own instrument/feed series. `plan` is frozen no later than
 * decisionAt; `entryAt` is a later, supplied entry observation. Bar sequence numbers start at 1.
 * A missing sequence censors the path: later bars cannot prove which barrier was touched first.
 */
export function labelOutcome(input: LabelInput): OutcomeLabel {
  requireValid(['BIST', 'US', 'OPT'].includes(input.engine), 'engine')
  requireValid(typeof input.sampleId === 'string' && input.sampleId.trim().length > 0 && input.sampleId.length <= 128, 'sample id')
  requireValid(typeof input.instrumentId === 'string' && input.instrumentId.trim().length > 0 && input.instrumentId.length <= 128, 'instrument id')
  requireValid(typeof input.feedId === 'string' && input.feedId.trim().length > 0 && input.feedId.length <= 128, 'feed id')
  requireValid(finiteTime(input.decisionAt) && finiteTime(input.entryAt) && input.entryAt > input.decisionAt, 'decision/entry time')
  requireValid(finitePositive(input.entryPrice), 'entry price')
  requireValid(finiteTime(input.plan.knownAt) && input.plan.knownAt <= input.decisionAt, 'plan must be known at decision')
  requireValid(Number.isFinite(input.plan.takeProfitPct) && input.plan.takeProfitPct > 0 && input.plan.takeProfitPct <= 10, 'take-profit bounds')
  requireValid(Number.isFinite(input.plan.stopLossPct) && input.plan.stopLossPct > 0 && input.plan.stopLossPct <= 1, 'stop-loss bounds')
  requireValid(Number.isSafeInteger(input.plan.maxBars) && input.plan.maxBars >= 1 && input.plan.maxBars <= 10000, 'horizon bounds')
  requireValid(input.bars.length <= 10000, 'bar count')

  let priorAt = input.entryAt
  let priorAvailableAt = input.plan.knownAt
  const take = input.entryPrice * (1 + input.plan.takeProfitPct)
  const stop = input.entryPrice * (1 - input.plan.stopLossPct)
  requireValid(finitePositive(take) && finitePositive(stop) && stop < input.entryPrice && take > input.entryPrice, 'barrier levels')

  for (let index = 0; index < Math.min(input.bars.length, input.plan.maxBars); index++) {
    const bar = input.bars[index]!
    requireValid(Number.isSafeInteger(bar.sequence) && bar.sequence >= 1 && finiteTime(bar.at) && finiteTime(bar.availableAt), 'bar identity/time')
    requireValid(bar.at > priorAt && bar.availableAt >= bar.at && bar.availableAt >= priorAvailableAt, 'bar point-in-time order')
    requireValid([bar.open, bar.high, bar.low, bar.close].every(finitePositive) &&
      bar.high >= Math.max(bar.open, bar.close, bar.low) && bar.low <= Math.min(bar.open, bar.close, bar.high), 'ohlc bounds')
    priorAt = bar.at
    priorAvailableAt = bar.availableAt

    if (bar.sequence !== index + 1) return result(input, 'CENSORED', null, 'SEQUENCE_GAP')
    const takeTouched = bar.open >= take || bar.high >= take
    const stopTouched = bar.open <= stop || bar.low <= stop
    if (takeTouched && stopTouched) return result(input, 'AMBIGUOUS', null, 'INTRABAR_BOTH_BARRIERS', bar)
    if (takeTouched) return result(input, 'CLOSED', 1, 'TAKE_PROFIT', bar, bar.open >= take ? bar.open : take)
    if (stopTouched) return result(input, 'CLOSED', -1, 'STOP_LOSS', bar, bar.open <= stop ? bar.open : stop)
    if (index === input.plan.maxBars - 1) {
      const label: LabelClass = bar.close > input.entryPrice ? 1 : bar.close < input.entryPrice ? -1 : 0
      return result(input, 'CLOSED', label, 'TIME_EXIT', bar, bar.close)
    }
  }
  return result(input, 'OPEN', null, 'HORIZON_OPEN')
}
