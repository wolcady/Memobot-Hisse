/**
 * V6-RSK-005 — Bounded fractional Kelly position sizing (research-only contract).
 *
 * Pure, deterministic, in-memory. No provider, account, order or runtime call.
 * Output is a research size proposal with `recommendation: 'NONE'`; it never
 * authorizes an order and never raises an approved limit.
 *
 * Pipeline:
 *  1. Validate engine mode, evidence freshness, costs, lots and outcome samples (fail closed).
 *  2. Shift the net-return sample so its mean equals a one-sided lower confidence bound
 *     (estimation uncertainty). Edge <= 0 after the shift => no new risk.
 *  3. Empirical Kelly on the shifted sample: maximize mean(log(1 + f r_i)), long-only, no leverage.
 *  4. Apply the approved Kelly fraction (hard maximum 0.5). A higher requested fraction is clamped,
 *     never adopted automatically.
 *  5. Cap the total position by V5 per-position notional/risk ceilings and the owner-approved cap;
 *     cap any increase by the RSK-001 engine budget, cash reserve and per-rebalance turnover limit.
 *  6. Round down to whole lots; require the expected edge on an increase to exceed round-trip fixed
 *     order costs; apply a no-trade band. Risk-reducing changes are never blocked by cost or turnover.
 */
import type { RiskBudgetSnapshot } from './risk-budget.ts'

export type KellyEngine = 'BIST' | 'US_EQUITY' | 'US_OPTIONS'
export type KellyCurrency = 'TRY' | 'USD'

export const KELLY_HARD_MAX_FRACTION = 0.5
export const KELLY_MIN_OUTCOMES = 30
export const KELLY_MAX_OUTCOMES = 100_000
export const OPTION_CONTRACT_MULTIPLIER = 100

export interface KellyBudgetEvidence {
  /** Engine budget this decision may add, from a READY RSK-001 snapshot (minor units). */
  capitalMinor: number
  riskMinor: number
  source: 'RSK-001'
}

export interface BoundedKellyInput {
  engine: KellyEngine
  currency: KellyCurrency
  mode: 'RECOMMENDATION_ONLY' | 'PAPER'
  instrumentId: string
  now: number
  maxEvidenceAgeMs: number
  account: { equityMinor: number; cashMinor: number; source: string; observedAt: string }
  budget: KellyBudgetEvidence | null
  outcomes: {
    /** Net per-trade returns on committed notional, after proportional costs; independent, mature, PIT. */
    netReturns: readonly number[]
    source: string
    asOf: string
  }
  /** One-sided z for the lower confidence bound of the mean net return (e.g. 1.645). */
  confidenceZ: number
  instrument: {
    unitPriceMinor: number
    /** Shares per lot (BIST/US >= 1) or contract multiplier (US options must be 100). */
    lotUnits: number
    /** Maximum loss per unit at the planned stop or premium; 0 < loss <= unit price (long only). */
    maxLossPerUnitMinor: number
    currentLots: number
  }
  costs: { fixedPerOrderMinor: number }
  kelly: { requestedFraction: number; approvedFraction: number }
  limits: {
    v5MaxPositionNotionalMinor: number
    v5MaxPositionRiskMinor: number
    /** Owner-approved total notional cap for this instrument; never exceeded or raised here. */
    approvedMaxNotionalMinor: number
    /** Cash that must remain after an increase, as a fraction of equity (0 < x < 1). */
    cashReserveFraction: number
    /** Maximum increase notional per rebalance, as a fraction of equity (0 < x <= 1). */
    maxTurnoverFraction: number
    /** Changes smaller than this fraction of equity are not traded (0 <= x < 1). */
    noTradeBandFraction: number
  }
}

export type KellyBinding =
  | 'KELLY' | 'V5_NOTIONAL' | 'V5_RISK' | 'APPROVED_CAP' | 'ENGINE_BUDGET_CAPITAL' | 'ENGINE_BUDGET_RISK'
  | 'CASH_RESERVE' | 'TURNOVER' | 'LOT_ROUNDING' | 'FIXED_COST' | 'NO_TRADE_BAND' | 'NONE'

export interface BoundedKellyResult {
  engine: KellyEngine
  currency: KellyCurrency
  mode: BoundedKellyInput['mode']
  instrumentId: string
  status: 'SIZED' | 'HOLD' | 'REDUCE' | 'ABSTAIN' | 'BLOCKED'
  reasons: string[]
  kelly: null | {
    sampleSize: number
    meanNetReturn: number
    stdNetReturn: number
    lowerBoundMean: number
    fullFraction: number
    appliedFraction: number
    logGrowthFull: number
    logGrowthApplied: number
    solver: 'zero-edge' | 'interior' | 'boundary'
  }
  sizing: null | {
    currentLots: number
    kellyLots: number
    maxTotalLots: number
    maxIncreaseLots: number
    targetLots: number
    deltaLots: number
    targetQuantity: number
    targetNotionalMinor: number
    targetMaxLossMinor: number
    binding: KellyBinding
    expectedIncrementalEdgeMinor: number
    roundTripFixedCostMinor: number
  }
  researchOnly: true
  recommendation: 'NONE'
}

const finite = (v: number) => typeof v === 'number' && Number.isFinite(v)
const nonneg = (v: number) => finite(v) && v >= 0
const safeInt = (v: number) => Number.isSafeInteger(v) && v >= 0

/** Builds sizing budget evidence from an RSK-001 snapshot; null unless READY with the engine present. */
export function kellyBudgetFromSnapshot(snapshot: RiskBudgetSnapshot, engine: KellyEngine, minorPerMajor: number): KellyBudgetEvidence | null {
  if (snapshot.status !== 'READY' || !finite(minorPerMajor) || minorPerMajor <= 0) return null
  const row = snapshot.engines.find(e => e.engine === engine)
  if (!row || row.capitalAllocation === null || row.riskBudget === null || !nonneg(row.capitalAllocation) || !nonneg(row.riskBudget)) return null
  return { capitalMinor: Math.floor(row.capitalAllocation * minorPerMajor), riskMinor: Math.floor(row.riskBudget * minorPerMajor), source: 'RSK-001' }
}

/** Mean of log(1 + f r) over the sample; -Infinity if any wealth factor is non-positive. */
export function kellyLogGrowth(returns: readonly number[], f: number): number {
  let sum = 0
  for (const r of returns) {
    const w = 1 + f * r
    if (!(w > 0)) return -Infinity
    sum += Math.log(w)
  }
  return sum / returns.length
}

/**
 * Empirical Kelly fraction in [0, 1] (long only, no leverage) maximizing mean log(1 + f r_i).
 * The objective is concave, so the root of g'(f) = mean(r_i / (1 + f r_i)) is found by bisection.
 */
export function empiricalKellyFraction(returns: readonly number[]): { fraction: number; solver: 'zero-edge' | 'interior' | 'boundary' } {
  if (returns.length === 0 || returns.some(r => !finite(r) || r < -1)) throw new Error('KELLY_RETURNS_INVALID')
  const derivative = (f: number) => {
    let s = 0
    for (const r of returns) s += r / (1 + f * r)
    return s / returns.length
  }
  if (!(derivative(0) > 0)) return { fraction: 0, solver: 'zero-edge' }
  const worst = Math.min(...returns)
  // Wealth must stay positive: f < -1/worst for negative worst outcomes.
  const ruin = worst < 0 ? -1 / worst : Infinity
  const upper = Math.min(1, ruin * (1 - 1e-12))
  if (derivative(upper) >= 0) return { fraction: upper, solver: 'boundary' }
  let lo = 0, hi = upper
  for (let i = 0; i < 200 && hi - lo > 1e-15; i++) {
    const mid = (lo + hi) / 2
    if (derivative(mid) > 0) lo = mid; else hi = mid
  }
  return { fraction: (lo + hi) / 2, solver: 'interior' }
}

function blocked(input: BoundedKellyInput, reasons: string[]): BoundedKellyResult {
  return { engine: input.engine, currency: input.currency, mode: input.mode, instrumentId: input.instrumentId, status: 'BLOCKED',
    reasons: [...new Set(reasons)], kelly: null, sizing: null, researchOnly: true, recommendation: 'NONE' }
}

export function boundedKellySize(input: BoundedKellyInput): BoundedKellyResult {
  const reasons: string[] = []
  const { account, instrument: ins, limits, kelly: k, costs, outcomes } = input

  // Engine / currency / mode separation (mirrors RSK-001).
  if (input.engine === 'BIST' && (input.currency !== 'TRY' || input.mode !== 'RECOMMENDATION_ONLY')) reasons.push('BIST_MUST_BE_TRY_RECOMMENDATION_ONLY')
  if (input.engine !== 'BIST' && (input.currency !== 'USD' || input.mode !== 'PAPER')) reasons.push('US_ENGINES_MUST_BE_USD_PAPER')
  if (!input.instrumentId?.trim()) reasons.push('INSTRUMENT_ID_MISSING')
  if (!finite(input.now) || !nonneg(input.maxEvidenceAgeMs)) reasons.push('INVALID_EVALUATION_TIME')

  const fresh = (stamp: string, source: string) => {
    const at = Date.parse(stamp)
    return !!source?.trim() && Number.isFinite(at) && at <= input.now && input.now - at <= input.maxEvidenceAgeMs
  }
  if (!safeInt(account.equityMinor) || account.equityMinor <= 0 || !safeInt(account.cashMinor) || account.cashMinor > account.equityMinor) reasons.push('ACCOUNT_AMOUNTS_INVALID')
  if (!fresh(account.observedAt, account.source)) reasons.push('ACCOUNT_EVIDENCE_UNKNOWN_OR_STALE')
  if (!input.budget || input.budget.source !== 'RSK-001' || !safeInt(input.budget.capitalMinor) || !safeInt(input.budget.riskMinor)) reasons.push('ENGINE_BUDGET_UNKNOWN')
  const outcomeAt = Date.parse(outcomes.asOf)
  if (!outcomes.source?.trim() || !Number.isFinite(outcomeAt) || outcomeAt > input.now) reasons.push('OUTCOME_EVIDENCE_NOT_POINT_IN_TIME')
  if (!Array.isArray(outcomes.netReturns) || outcomes.netReturns.length > KELLY_MAX_OUTCOMES || outcomes.netReturns.some(r => !finite(r) || r < -1)) reasons.push('OUTCOME_RETURNS_INVALID')
  if (!finite(input.confidenceZ) || input.confidenceZ < 0 || input.confidenceZ > 5) reasons.push('CONFIDENCE_Z_INVALID')

  if (!safeInt(ins.unitPriceMinor) || ins.unitPriceMinor <= 0) reasons.push('UNIT_PRICE_INVALID')
  if (!Number.isSafeInteger(ins.lotUnits) || ins.lotUnits < 1) reasons.push('LOT_UNITS_INVALID')
  if (input.engine === 'US_OPTIONS' && ins.lotUnits !== OPTION_CONTRACT_MULTIPLIER) reasons.push('OPTION_MULTIPLIER_MUST_BE_100')
  if (!finite(ins.maxLossPerUnitMinor) || ins.maxLossPerUnitMinor <= 0 || ins.maxLossPerUnitMinor > ins.unitPriceMinor) reasons.push('MAX_LOSS_PER_UNIT_INVALID_LONG_ONLY')
  if (!safeInt(ins.currentLots)) reasons.push('CURRENT_LOTS_INVALID')
  if (!safeInt(costs.fixedPerOrderMinor)) reasons.push('FIXED_COST_INVALID')

  if (!finite(k.approvedFraction) || k.approvedFraction <= 0 || k.approvedFraction > KELLY_HARD_MAX_FRACTION) reasons.push('APPROVED_FRACTION_OUT_OF_BOUNDS')
  if (!finite(k.requestedFraction) || k.requestedFraction <= 0) reasons.push('REQUESTED_FRACTION_INVALID')
  for (const [name, v] of Object.entries({ v5MaxPositionNotionalMinor: limits.v5MaxPositionNotionalMinor, v5MaxPositionRiskMinor: limits.v5MaxPositionRiskMinor,
    approvedMaxNotionalMinor: limits.approvedMaxNotionalMinor })) if (!safeInt(v)) reasons.push('LIMIT_INVALID:' + name)
  if (!finite(limits.cashReserveFraction) || limits.cashReserveFraction <= 0 || limits.cashReserveFraction >= 1) reasons.push('CASH_RESERVE_INVALID')
  if (!finite(limits.maxTurnoverFraction) || limits.maxTurnoverFraction <= 0 || limits.maxTurnoverFraction > 1) reasons.push('TURNOVER_LIMIT_INVALID')
  if (!finite(limits.noTradeBandFraction) || limits.noTradeBandFraction < 0 || limits.noTradeBandFraction >= 1) reasons.push('NO_TRADE_BAND_INVALID')
  if (reasons.length) return blocked(input, reasons)

  const lotNotional = ins.unitPriceMinor * ins.lotUnits
  const lotMaxLoss = ins.maxLossPerUnitMinor * ins.lotUnits
  const equity = account.equityMinor
  const lotsOf = (amount: number, per: number) => Math.max(0, Math.floor(amount / per + 1e-9))
  const maxTotalByV5N = lotsOf(limits.v5MaxPositionNotionalMinor, lotNotional)
  const maxTotalByV5R = lotsOf(limits.v5MaxPositionRiskMinor, lotMaxLoss)
  const maxTotalByApproved = lotsOf(limits.approvedMaxNotionalMinor, lotNotional)
  const maxTotalLots = Math.min(maxTotalByV5N, maxTotalByV5R, maxTotalByApproved)
  const current = ins.currentLots
  const fixedRoundTrip = 2 * costs.fixedPerOrderMinor
  const pack = (status: BoundedKellyResult['status'], extra: string[], kellyBlock: BoundedKellyResult['kelly'], target: number, kellyLots: number,
    maxIncrease: number, binding: KellyBinding, edgeMinor: number): BoundedKellyResult => ({
    engine: input.engine, currency: input.currency, mode: input.mode, instrumentId: input.instrumentId, status, reasons: [...new Set(extra)], kelly: kellyBlock,
    sizing: { currentLots: current, kellyLots, maxTotalLots, maxIncreaseLots: maxIncrease, targetLots: target, deltaLots: target - current,
      targetQuantity: target * ins.lotUnits, targetNotionalMinor: target * lotNotional, targetMaxLossMinor: target * lotMaxLoss, binding,
      expectedIncrementalEdgeMinor: edgeMinor, roundTripFixedCostMinor: fixedRoundTrip },
    researchOnly: true, recommendation: 'NONE' })

  // Insufficient evidence: no new risk; only mandatory reduction to the hard total cap.
  const n = outcomes.netReturns.length
  if (n < KELLY_MIN_OUTCOMES) {
    const target = Math.min(current, maxTotalLots)
    return pack(target < current ? 'REDUCE' : 'ABSTAIN', ['ABSTAIN_INSUFFICIENT_OUTCOMES', ...(target < current ? ['CURRENT_EXCEEDS_HARD_CAP'] : [])],
      null, target, 0, 0, target < current ? 'V5_NOTIONAL' : 'NONE', 0)
  }

  const mean = outcomes.netReturns.reduce((s, r) => s + r, 0) / n
  const variance = outcomes.netReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)
  const std = Math.sqrt(variance)
  const lowerBound = mean - input.confidenceZ * std / Math.sqrt(n)
  const shift = mean - lowerBound
  const pessimistic = outcomes.netReturns.map(r => Math.max(-1, r - shift))
  const solved = empiricalKellyFraction(pessimistic)
  const extra: string[] = []
  let fractionMultiplier = k.requestedFraction
  if (k.requestedFraction > k.approvedFraction) { fractionMultiplier = k.approvedFraction; extra.push('FRACTION_INCREASE_REQUIRES_APPROVAL') }
  const applied = solved.fraction * fractionMultiplier
  const kellyBlock = { sampleSize: n, meanNetReturn: mean, stdNetReturn: std, lowerBoundMean: lowerBound, fullFraction: solved.fraction,
    appliedFraction: applied, logGrowthFull: kellyLogGrowth(pessimistic, solved.fraction), logGrowthApplied: kellyLogGrowth(pessimistic, applied), solver: solved.solver }
  if (!(lowerBound > 0)) extra.push('EDGE_NOT_POSITIVE_AFTER_UNCERTAINTY')

  const kellyLots = lowerBound > 0 ? lotsOf(applied * equity, lotNotional) : 0
  const desired = Math.min(kellyLots, maxTotalLots)
  const totalBinding: KellyBinding = desired === kellyLots ? 'KELLY'
    : maxTotalLots === maxTotalByApproved && maxTotalByApproved < Math.min(maxTotalByV5N, maxTotalByV5R) ? 'APPROVED_CAP'
    : maxTotalLots === maxTotalByV5R && maxTotalByV5R < maxTotalByV5N ? 'V5_RISK' : 'V5_NOTIONAL'
  if (desired < kellyLots) extra.push('TOTAL_CAPPED_' + totalBinding)
  if (totalBinding === 'APPROVED_CAP') extra.push('APPROVED_CAP_NOT_RAISED')

  const budget = input.budget!
  const reserveCash = Math.ceil(limits.cashReserveFraction * equity)
  const incByCapital = lotsOf(budget.capitalMinor, lotNotional)
  const incByRisk = lotsOf(budget.riskMinor, lotMaxLoss)
  const incByCash = lotsOf(account.cashMinor - reserveCash - costs.fixedPerOrderMinor, lotNotional)
  const incByTurnover = lotsOf(limits.maxTurnoverFraction * equity, lotNotional)
  const maxIncrease = Math.min(incByCapital, incByRisk, incByCash, incByTurnover)
  const band = limits.noTradeBandFraction * equity

  if (desired > current) {
    let inc = Math.min(desired - current, maxIncrease)
    let binding: KellyBinding = totalBinding
    if (inc < desired - current) {
      binding = inc === incByCash ? 'CASH_RESERVE' : inc === incByRisk ? 'ENGINE_BUDGET_RISK' : inc === incByCapital ? 'ENGINE_BUDGET_CAPITAL' : 'TURNOVER'
      extra.push('INCREASE_CAPPED_' + binding)
    }
    const edge = lowerBound * inc * lotNotional
    if (inc > 0 && edge <= fixedRoundTrip) { extra.push('LOT_COST_EXCEEDS_EDGE'); inc = 0; binding = 'FIXED_COST' }
    if (inc > 0 && inc * lotNotional < band) { extra.push('INSIDE_NO_TRADE_BAND'); inc = 0; binding = 'NO_TRADE_BAND' }
    if (inc === 0 && binding !== 'FIXED_COST' && binding !== 'NO_TRADE_BAND') binding = binding === totalBinding ? 'LOT_ROUNDING' : binding
    return pack(inc > 0 ? 'SIZED' : 'HOLD', extra, kellyBlock, current + inc, kellyLots, maxIncrease, binding, edge)
  }
  if (desired < current) {
    const mustReduce = current > maxTotalLots
    if (!mustReduce && (current - desired) * lotNotional < band) {
      extra.push('INSIDE_NO_TRADE_BAND')
      return pack('HOLD', extra, kellyBlock, current, kellyLots, maxIncrease, 'NO_TRADE_BAND', 0)
    }
    if (mustReduce) extra.push('CURRENT_EXCEEDS_HARD_CAP')
    return pack('REDUCE', extra, kellyBlock, desired, kellyLots, maxIncrease, totalBinding, 0)
  }
  return pack('HOLD', extra, kellyBlock, current, kellyLots, maxIncrease, totalBinding, 0)
}
