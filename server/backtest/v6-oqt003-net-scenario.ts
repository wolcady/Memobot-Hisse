/** OQT-003: synthetic-only long-option scenario PnL arithmetic; never an order path. */
import { evaluateOqt001, type Oqt001Input } from './v6-oqt001-independent.ts'

export type Oqt003Scenario = {
  id: string
  weight: number
  underlyingPrice: number
  impliedVolatility: number
  remainingTimeYears: number
  atExpiry: boolean
  exitSpreadBps: number
  exitSlippageBps: number
}
export type Oqt003Economics = {
  version: string
  quantity: number
  contractMultiplier: number
  deliverable: '100_SHARES'
  exerciseStyle: 'EUROPEAN' | 'AMERICAN'
  feePerContractUsdPerSide: number
  exerciseFeePerContractUsd: number
  entrySlippageBps: number
  annualRiskFreeRate: number
  annualDividendYield: number
}
export type Oqt003Selection = { status: 'SELECTED_FOR_FURTHER_RESEARCH' | string; selectedContractId: string | null; selectedSnapshotHash: string | null; profileVersion: string | null }
export type Oqt003Input = { gate: Oqt001Input; selection: Oqt003Selection; economics: Oqt003Economics; scenarios: readonly Oqt003Scenario[] }
export type Oqt003Reason =
  | 'INVALID_INPUT' | 'NON_SYNTHETIC_COHORT' | 'OQT001_VETO' | 'OQT002_NOT_SELECTED' | 'ECONOMICS_INVALID'
  | 'UNSUPPORTED_DELIVERABLE' | 'UNSUPPORTED_EARLY_EXERCISE_MODEL' | 'SCENARIOS_INVALID' | 'SCENARIO_WEIGHTS_INVALID'
  | 'SCENARIO_INVALID' | 'SCENARIO_DUPLICATE_ID' | 'SCENARIO_TIME_INVALID'
  | 'SCENARIO_SPREAD_OR_SLIPPAGE_INVALID' | 'SCENARIO_PRICE_INVALID'
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const normalCdf = (x: number): number => {
  const z = Math.abs(x) / Math.sqrt(2)
  const t = 1 / (1 + 0.3275911 * z)
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-z * z)
  return 0.5 * (1 + (x < 0 ? -erf : erf))
}
function theoreticalEuropean(side: 'CALL' | 'PUT', spot: number, strike: number, years: number, iv: number, rate: number, dividend: number): number {
  if (years === 0) return side === 'CALL' ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0)
  const root = Math.sqrt(years)
  const d1 = (Math.log(spot / strike) + (rate - dividend + 0.5 * iv * iv) * years) / (iv * root)
  const d2 = d1 - iv * root
  if (side === 'CALL') return Math.max(0, spot * Math.exp(-dividend * years) * normalCdf(d1) - strike * Math.exp(-rate * years) * normalCdf(d2))
  return Math.max(0, strike * Math.exp(-rate * years) * normalCdf(-d2) - spot * Math.exp(-dividend * years) * normalCdf(-d1))
}
const clampZero = (x: number) => Math.max(0, x)
const day = 86400000
function calendarYears(expiryDate: string, asOf: string): number {
  return (Date.parse(expiryDate + 'T00:00:00.000Z') - Date.parse(asOf.slice(0, 10) + 'T00:00:00.000Z')) / day / 365
}
function validEconomics(x: unknown): x is Oqt003Economics {
  if (!object(x)) return false
  return id(x.version) && Number.isSafeInteger(x.quantity) && Number(x.quantity) > 0 &&
    Number.isSafeInteger(x.contractMultiplier) && Number(x.contractMultiplier) === 100 &&
    x.deliverable === '100_SHARES' && (x.exerciseStyle === 'EUROPEAN' || x.exerciseStyle === 'AMERICAN') && finite(x.feePerContractUsdPerSide) && x.feePerContractUsdPerSide >= 0 &&
    finite(x.exerciseFeePerContractUsd) && x.exerciseFeePerContractUsd >= 0 &&
    finite(x.entrySlippageBps) && x.entrySlippageBps >= 0 && x.entrySlippageBps <= 1000 &&
    finite(x.annualRiskFreeRate) && x.annualRiskFreeRate >= -0.5 && x.annualRiskFreeRate <= 1 &&
    finite(x.annualDividendYield) && x.annualDividendYield >= 0 && x.annualDividendYield <= 1
}
/**
 * Evaluates one OQT-001-gated contract against a caller-supplied synthetic scenario set.
 * Scenario weights are assumptions, not probabilities; the weighted mean is not a calibrated EV.
 */
export function evaluateOqt003(input: unknown) {
  const base = {
    version: 'oqt003.net-scenario.v1' as const, status: 'VETOED' as 'VETOED' | 'SCENARIO_ONLY',
    action: 'NO_ORDER' as const, paperAllowed: false as const,
    decisionId: null as string | null, asOf: null as string | null,
    contractId: null as string | null, feed: null as string | null, policyVersion: null as string | null,
    selectionProfileVersion: null as string | null,
    economicsVersion: null as string | null, sourceHash: null as string | null, snapshotHash: null as string | null, entryTheoreticalValue: null as number | null,
    scenarioIds: [] as string[], results: [] as Array<Record<string, unknown>>,
    scenarioWeightedMeanNetPnlUsd: null as number | null,
    interpretation: 'SCENARIO_WEIGHTED_NOT_CALIBRATED_EV' as const,
    vetoReasons: [] as Oqt003Reason[],
  }
  if (!object(input) || !object(input.gate) || !object(input.selection)) return { ...base, vetoReasons: ['INVALID_INPUT'] as Oqt003Reason[] }
  const v = input as Partial<Oqt003Input>, gate = v.gate!
  if (!object(gate.option) || !object(gate.equity) || !object(gate.policy) ||
      typeof gate.decisionId !== 'string' || typeof gate.asOf !== 'string' || !Array.isArray(v.scenarios)) {
    return { ...base, decisionId: typeof gate.decisionId === 'string' ? gate.decisionId : null,
      asOf: typeof gate.asOf === 'string' ? gate.asOf : null, vetoReasons: ['INVALID_INPUT'] as Oqt003Reason[] }
  }
  const checked = evaluateOqt001(gate as Oqt001Input)
  const contract = gate.option as Oqt001Input['option']
  const economics = v.economics
  const selection = v.selection as Oqt003Selection
  const reasons = new Set<Oqt003Reason>()
  if (checked.status !== 'ELIGIBLE_FOR_FURTHER_EVALUATION') reasons.add('OQT001_VETO')
  if (selection.status !== 'SELECTED_FOR_FURTHER_RESEARCH' || selection.selectedContractId !== contract.contractId ||
      selection.selectedSnapshotHash !== contract.snapshotHash || !id(selection.profileVersion)) reasons.add('OQT002_NOT_SELECTED')
  if (contract.feed !== 'SYNTHETIC' || gate.equity.feed !== 'SYNTHETIC') reasons.add('NON_SYNTHETIC_COHORT')
  if (validEconomics(economics) && economics.exerciseStyle === 'AMERICAN' && v.scenarios.some(s => object(s) && s.atExpiry === false)) reasons.add('UNSUPPORTED_EARLY_EXERCISE_MODEL')
  if (!validEconomics(economics)) reasons.add('ECONOMICS_INVALID')
  else if (economics.contractMultiplier !== 100 || economics.deliverable !== '100_SHARES') reasons.add('UNSUPPORTED_DELIVERABLE')
  const maxScenarios = 256
  if (v.scenarios.length < 1 || v.scenarios.length > maxScenarios) reasons.add('SCENARIOS_INVALID')
  const ids = new Set<string>()
  let weightSum = 0
  for (const s of v.scenarios) {
    if (!object(s) || !id(s.id)) { reasons.add('SCENARIO_INVALID'); continue }
    if (ids.has(s.id)) reasons.add('SCENARIO_DUPLICATE_ID')
    ids.add(s.id)
    if (!finite(s.weight) || s.weight < 0 || !finite(s.underlyingPrice) || s.underlyingPrice <= 0 ||
        !finite(s.impliedVolatility) || s.impliedVolatility <= 0 || !finite(s.remainingTimeYears) ||
        typeof s.atExpiry !== 'boolean') reasons.add('SCENARIO_INVALID')
    else weightSum += s.weight
    if (!finite(s.exitSpreadBps) || s.exitSpreadBps < 0 || s.exitSpreadBps > 5000 ||
        !finite(s.exitSlippageBps) || s.exitSlippageBps < 0 || s.exitSlippageBps > 1000 ||
        (s.atExpiry && (s.exitSpreadBps !== 0 || s.exitSlippageBps !== 0))) reasons.add('SCENARIO_SPREAD_OR_SLIPPAGE_INVALID')
  }
  if (!finite(weightSum) || Math.abs(weightSum - 1) > 1e-9) reasons.add('SCENARIO_WEIGHTS_INVALID')
  if (validEconomics(economics) && object(gate.option) && typeof gate.asOf === 'string' &&
      typeof contract.expiryDate === 'string' && finite(contract.strike) && finite(contract.underlyingPrice) &&
      finite(contract.impliedVolatility)) {
    const entryYears = calendarYears(contract.expiryDate, gate.asOf)
    if (!finite(entryYears) || entryYears <= 0) reasons.add('SCENARIO_TIME_INVALID')
    for (const s of v.scenarios) {
      if (!object(s) || !finite(s.remainingTimeYears) || typeof s.atExpiry !== 'boolean') continue
      if ((s.atExpiry && s.remainingTimeYears !== 0) || (!s.atExpiry && (s.remainingTimeYears <= 0 || s.remainingTimeYears >= entryYears))) reasons.add('SCENARIO_TIME_INVALID')
    }
  } else reasons.add('SCENARIO_TIME_INVALID')
  if (reasons.size) return {
    ...base, decisionId: typeof gate.decisionId === 'string' ? gate.decisionId : null,
    asOf: typeof gate.asOf === 'string' ? gate.asOf : null,
    contractId: typeof contract.contractId === 'string' ? contract.contractId : null,
    feed: typeof contract.feed === 'string' ? contract.feed : null,
    policyVersion: typeof gate.policy.version === 'string' ? gate.policy.version : null,
    economicsVersion: economics && typeof economics.version === 'string' ? economics.version : null,
    sourceHash: typeof gate.equity.sourceHash === 'string' ? gate.equity.sourceHash : null,
    snapshotHash: typeof contract.snapshotHash === 'string' ? contract.snapshotHash : null,
    scenarioIds: [...ids], vetoReasons: [...reasons].sort(),
  }
  const economicsOk = economics as Oqt003Economics
  const side = contract.side, spot0 = contract.underlyingPrice, strike = contract.strike
  const entryYears = calendarYears(contract.expiryDate, gate.asOf)
  const entryMid = (contract.bid + contract.ask) / 2
  const entryModel = economicsOk.exerciseStyle === 'EUROPEAN' ? theoreticalEuropean(side, spot0, strike, entryYears, contract.impliedVolatility,
    economicsOk.annualRiskFreeRate, economicsOk.annualDividendYield) : null
  const entryPrice = contract.ask * (1 + economicsOk.entrySlippageBps / 10000)
  const results: Array<Record<string, unknown>> = []
  let weighted = 0
  for (const raw of v.scenarios) {
    const s = raw as Oqt003Scenario
    const intrinsic = side === 'CALL' ? Math.max(s.underlyingPrice - strike, 0) : Math.max(strike - s.underlyingPrice, 0)
    const fairExit = s.atExpiry ? intrinsic : theoreticalEuropean(side, s.underlyingPrice, strike, s.remainingTimeYears,
      s.impliedVolatility, economicsOk.annualRiskFreeRate, economicsOk.annualDividendYield)
    const exitBid = clampZero(fairExit * (1 - s.exitSpreadBps / 20000))
    const exitPrice = clampZero(exitBid * (1 - s.exitSlippageBps / 10000))
    const fees = economicsOk.feePerContractUsdPerSide * economicsOk.quantity * (s.atExpiry ? 1 : 2)
    const exerciseFees = s.atExpiry && intrinsic > 0 ? economicsOk.exerciseFeePerContractUsd * economicsOk.quantity : 0
    const multiplier = economicsOk.contractMultiplier * economicsOk.quantity
    const grossPnlUsd = (fairExit - entryMid) * multiplier
    const entrySpreadCostUsd = (contract.ask - entryMid) * multiplier
    const entrySlippageCostUsd = (entryPrice - contract.ask) * multiplier
    const exitSpreadCostUsd = (fairExit - exitBid) * multiplier
    const exitSlippageCostUsd = (exitBid - exitPrice) * multiplier
    const totalCostsUsd = entrySpreadCostUsd + entrySlippageCostUsd + exitSpreadCostUsd + exitSlippageCostUsd + fees + exerciseFees
    const netPnlUsd = grossPnlUsd - totalCostsUsd
    const thetaOnlyChange = entryModel === null ? null : s.atExpiry ? (side === 'CALL' ? Math.max(spot0 - strike, 0) : Math.max(strike - spot0, 0)) - entryModel : theoreticalEuropean(side, spot0, strike,
      s.remainingTimeYears, contract.impliedVolatility, economicsOk.annualRiskFreeRate, economicsOk.annualDividendYield) - entryModel
    const ivShockOnlyChange = entryModel === null ? null : s.atExpiry ? 0 : theoreticalEuropean(side, s.underlyingPrice, strike, s.remainingTimeYears,
      s.impliedVolatility, economicsOk.annualRiskFreeRate, economicsOk.annualDividendYield) -
      theoreticalEuropean(side, s.underlyingPrice, strike, s.remainingTimeYears, contract.impliedVolatility,
        economicsOk.annualRiskFreeRate, economicsOk.annualDividendYield)
    const premiumPaidUsd = entryPrice * economicsOk.contractMultiplier * economicsOk.quantity
    weighted += s.weight * netPnlUsd
    results.push({
      scenarioId: s.id, weight: s.weight, atExpiry: s.atExpiry, remainingTimeYears: s.remainingTimeYears,
      underlyingPrice: s.underlyingPrice, impliedVolatility: s.impliedVolatility,
      entryAsk: contract.ask, entryMid, entryExecutionPrice: entryPrice,
      entrySpreadCostUsd, entrySlippageCostUsd,
      fairExitValue: fairExit, syntheticExitBid: exitBid, exitPriceAfterSlippage: exitPrice,
      exitSpreadCostUsd, exitSlippageCostUsd, grossPnlUsd, feesUsd: fees, exerciseFeesUsd: exerciseFees, totalCostsUsd, netPnlUsd,
      thetaOnlyChangePerShare: thetaOnlyChange, ivShockOnlyChangePerShare: ivShockOnlyChange,
      netReturnOnPremium: premiumPaidUsd > 0 ? netPnlUsd / premiumPaidUsd : null,
    })
  }
  return {
    ...base, status: 'SCENARIO_ONLY' as const, decisionId: gate.decisionId, asOf: gate.asOf,
    contractId: contract.contractId, feed: contract.feed, policyVersion: gate.policy.version,
    selectionProfileVersion: selection.profileVersion, economicsVersion: economicsOk.version, sourceHash: gate.equity.sourceHash, snapshotHash: contract.snapshotHash,
    entryTheoreticalValue: entryModel, scenarioIds: results.map(x => String(x.scenarioId)), results,
    scenarioWeightedMeanNetPnlUsd: weighted, vetoReasons: [],
  }
}
