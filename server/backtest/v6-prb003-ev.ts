/** Point-in-time, research-only expected-net-value calculation. Not connected to a decision/order path. */
export type EVEngine = 'BIST' | 'US' | 'OPT'
type CostBreakdownMinor = {
  commission: number
  exchangeFee: number
  tax: number
  spread: number
  slippage: number
  funding: number
}
type OutcomeBase = {
  independentOutcomeId: string
  outcomeAt: number
  knownAt: number
  costsKnownAt: number
  costsMinor: CostBreakdownMinor
}
export type EquityOutcome = OutcomeBase & { kind: 'EQUITY'; grossPnlMinor: number }
export type OptionContractOutcome = OutcomeBase & {
  kind: 'OPTION_CONTRACT'
  contractId: string
  entryPremiumMinor: number
  exitPremiumMinor: number
  entryPremiumAt: number
  entryPremiumKnownAt: number
  exitPremiumAt: number
  exitPremiumKnownAt: number
}
export type EVOutcome = EquityOutcome | OptionContractOutcome
export type EVScenario = {
  scenarioId: string
  probability: number
  probabilityKnownAt: number
  outcomes: readonly EVOutcome[]
}
type EVBase = {
  currency: 'TRY' | 'USD'
  decisionAt: number
  scenarios: readonly EVScenario[]
  seed: number
  bootstrapReplicates?: number
}
export type EquityEVInput = EVBase & { engine: 'BIST' | 'US' }
export type OptionEVInput = EVBase & {
  engine: 'OPT'
  contractId: string
  side: 'LONG' | 'SHORT'
  multiplier: number
  contracts: number
}
export type EVInput = EquityEVInput | OptionEVInput
type ScenarioSummary = { scenarioId: string; probability: number; count: number; meanGrossMinor: number; meanCostMinor: CostBreakdownMinor; meanNetMinor: number; expectedContributionMinor: number }
export type EVResult = {
  engine: EVEngine
  currency: 'TRY' | 'USD'
  status: 'READY' | 'ABSTAIN_INSUFFICIENT_OUTCOMES'
  expectedNetMinor: number | null
  confidenceInterval95: { low: number; high: number; method: 'stratified-percentile-bootstrap-conditional-on-fixed-probabilities' } | null
  expectedGrossMinor: number | null
  expectedCostsMinor: CostBreakdownMinor | null
  totalIndependentOutcomes: number
  scenarioSummaries: ScenarioSummary[]
  recommendation: 'NONE'
}
const MIN_OUTCOMES_PER_SCENARIO = 30
const MAX_SCENARIOS = 64
const MAX_OUTCOMES = 100_000
const DEFAULT_REPLICATES = 1_000
const MAX_BOOTSTRAP_WORK = 10_000_000
const COST_KEYS: Array<keyof CostBreakdownMinor> = ['commission', 'exchangeFee', 'tax', 'spread', 'slippage', 'funding']
function need(ok: unknown, reason: string): asserts ok { if (!ok) throw new Error(`PRB003: ${reason}`) }
const time = (n: number) => Number.isSafeInteger(n) && n >= 0
const minor = (n: number) => Number.isSafeInteger(n)
function netOfCosts(outcome: EVOutcome, input: EVInput): { gross: number; costs: CostBreakdownMinor; net: number } {
  let gross: number
  if (input.engine === 'OPT') {
    need(outcome.kind === 'OPTION_CONTRACT', 'OPT requires observed option-contract premium outcomes')
    need(outcome.contractId === input.contractId, 'option contract identity mismatch')
    need(minor(outcome.entryPremiumMinor) && outcome.entryPremiumMinor > 0 && minor(outcome.exitPremiumMinor) && outcome.exitPremiumMinor >= 0, 'invalid option premium')
    const direction = input.side === 'LONG' ? 1 : -1
    gross = direction * (outcome.exitPremiumMinor - outcome.entryPremiumMinor) * input.multiplier * input.contracts
  } else {
    need(outcome.kind === 'EQUITY', 'BIST/US requires equity PnL outcomes')
    need(minor(outcome.grossPnlMinor), 'equity gross PnL must be integer minor currency units')
    gross = outcome.grossPnlMinor
  }
  need(minor(gross), 'gross outcome exceeds safe integer range')
  let total = 0
  for (const key of COST_KEYS) {
    const value = outcome.costsMinor[key]
    need(minor(value) && value >= 0, `invalid ${key} cost`)
    total += value
  }
  need(minor(total), 'total costs exceed safe integer range')
  return { gross, costs: outcome.costsMinor, net: gross - total }
}
function quantile(values: readonly number[], probability: number) {
  const sorted = [...values].sort((a, b) => a - b), position = (sorted.length - 1) * probability
  const low = Math.floor(position), high = Math.ceil(position)
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low)
}
function prng(seed: number) {
  let state = seed >>> 0
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5
    return (state >>> 0) / 0x1_0000_0000
  }
}
/**
 * Scenario probabilities are fixed, explicit inputs known at decision time. Outcome observations
 * are historical, mature and independent within each scenario. The interval is conditional on
 * those probabilities and does not estimate probability-model uncertainty.
 */
export function evaluateExpectedNetValue(input: EVInput): EVResult {
  need(input.engine === 'BIST' || input.engine === 'US' || input.engine === 'OPT', 'invalid engine')
  need((input.engine === 'BIST' && input.currency === 'TRY') || ((input.engine === 'US' || input.engine === 'OPT') && input.currency === 'USD'), 'engine/currency mismatch')
  need(time(input.decisionAt), 'invalid decision time')
  need(Array.isArray(input.scenarios) && input.scenarios.length >= 1 && input.scenarios.length <= MAX_SCENARIOS, 'scenario bounds')
  need(Number.isSafeInteger(input.seed) && input.seed > 0 && input.seed <= 0xffff_ffff, 'seed must be an unsigned nonzero 32-bit integer')
  const replicates = input.bootstrapReplicates ?? DEFAULT_REPLICATES
  need(Number.isSafeInteger(replicates) && replicates >= 1_000 && replicates <= 20_000, 'bootstrap repetitions must be in [1000,20000]')
  if (input.engine === 'OPT') need(typeof input.contractId === 'string' && input.contractId.trim().length > 0 && (input.side === 'LONG' || input.side === 'SHORT') && Number.isSafeInteger(input.multiplier) && input.multiplier > 0 && Number.isSafeInteger(input.contracts) && input.contracts > 0, 'invalid option contract terms')
  const scenarioIds = new Set<string>(), outcomeIds = new Set<string>()
  let probabilityTotal = 0, totalOutcomes = 0
  for (const scenario of input.scenarios) {
    need(scenario.scenarioId.length > 0 && !scenarioIds.has(scenario.scenarioId), 'scenario IDs must be unique and nonempty')
    scenarioIds.add(scenario.scenarioId)
    need(Number.isFinite(scenario.probability) && scenario.probability > 0 && scenario.probability <= 1, 'scenario probability must be in (0,1]')
    need(time(scenario.probabilityKnownAt) && scenario.probabilityKnownAt <= input.decisionAt, 'scenario probability was not known at decision time')
    need(Array.isArray(scenario.outcomes) && scenario.outcomes.length > 0, 'scenario outcomes are required')
    probabilityTotal += scenario.probability; totalOutcomes += scenario.outcomes.length
    for (const outcome of scenario.outcomes) {
      need(outcome.independentOutcomeId.length > 0 && !outcomeIds.has(outcome.independentOutcomeId), 'independent outcome IDs must be unique and nonempty')
      outcomeIds.add(outcome.independentOutcomeId)
      need(time(outcome.outcomeAt) && time(outcome.knownAt) && time(outcome.costsKnownAt) && outcome.outcomeAt <= outcome.knownAt && outcome.knownAt <= input.decisionAt && outcome.costsKnownAt <= input.decisionAt, 'outcome/cost data are not mature and point-in-time')
      if (input.engine === 'OPT') {
        need(outcome.kind === 'OPTION_CONTRACT', 'OPT distribution requires contract premium observations')
        need(outcome.contractId === input.contractId, 'option contract identity mismatch')
        need(time(outcome.entryPremiumAt) && time(outcome.entryPremiumKnownAt) && time(outcome.exitPremiumAt) && time(outcome.exitPremiumKnownAt), 'invalid premium timestamps')
        need(outcome.entryPremiumAt < outcome.exitPremiumAt && outcome.exitPremiumAt <= outcome.outcomeAt && outcome.entryPremiumKnownAt >= outcome.entryPremiumAt && outcome.exitPremiumKnownAt >= outcome.exitPremiumAt && outcome.entryPremiumKnownAt <= input.decisionAt && outcome.exitPremiumKnownAt <= input.decisionAt, 'option premium chronology/PIT mismatch')
      } else need(outcome.kind === 'EQUITY', 'stock distribution requires equity outcomes')
      netOfCosts(outcome, input)
    }
  }
  need(totalOutcomes <= MAX_OUTCOMES, 'outcome count exceeds bounded research limit')
  need(replicates * totalOutcomes <= MAX_BOOTSTRAP_WORK, 'bootstrap work exceeds bounded research limit')
  need(Math.abs(probabilityTotal - 1) <= 1e-9, 'scenario probabilities must sum to one')
  const scenarioData = input.scenarios.map((scenario: EVScenario) => {
    const values: Array<{ gross: number; costs: CostBreakdownMinor; net: number }> = scenario.outcomes.map((outcome: EVOutcome) => netOfCosts(outcome, input))
    const mean = (xs: number[]) => xs.reduce((sum, value) => sum + value, 0) / xs.length
    const meanGrossMinor = mean(values.map(x => x.gross)), meanNetMinor = mean(values.map(x => x.net))
    const meanCostMinor = Object.fromEntries(COST_KEYS.map(k => [k, mean(values.map(x => x.costs[k]))])) as CostBreakdownMinor
    return { summary: { scenarioId: scenario.scenarioId, probability: scenario.probability, count: values.length,
      meanGrossMinor, meanCostMinor, meanNetMinor, expectedContributionMinor: scenario.probability * meanNetMinor },
      netValues: values.map(x => x.net) }
  })
  const summaries = scenarioData.map(x => x.summary)
  const sufficient = input.scenarios.every(s => s.outcomes.length >= MIN_OUTCOMES_PER_SCENARIO)
  if (!sufficient) return { engine: input.engine, currency: input.currency, status: 'ABSTAIN_INSUFFICIENT_OUTCOMES',
    expectedNetMinor: null, confidenceInterval95: null, expectedGrossMinor: null, expectedCostsMinor: null,
    totalIndependentOutcomes: totalOutcomes, scenarioSummaries: summaries, recommendation: 'NONE' }
  const expectedNetMinor = summaries.reduce((sum, s) => sum + s.expectedContributionMinor, 0)
  const expectedGrossMinor = summaries.reduce((sum, s) => sum + s.probability * s.meanGrossMinor, 0)
  const expectedCostsMinor = Object.fromEntries(COST_KEYS.map(k => [k, summaries.reduce((sum, s) => sum + s.probability * s.meanCostMinor[k], 0)])) as CostBreakdownMinor
  const random = prng(input.seed), bootstrap = new Array<number>(replicates)
  for (let b = 0; b < replicates; b++) {
    let value = 0
    for (const scenario of scenarioData) {
      let sum = 0
      for (let i = 0; i < scenario.netValues.length; i++) {
        const index = Math.floor(random() * scenario.netValues.length)
        sum += scenario.netValues[index]!
      }
      value += scenario.summary.probability * sum / scenario.netValues.length
    }
    bootstrap[b] = value
  }
  return { engine: input.engine, currency: input.currency, status: 'READY', expectedNetMinor,
    confidenceInterval95: { low: quantile(bootstrap, 0.025), high: quantile(bootstrap, 0.975), method: 'stratified-percentile-bootstrap-conditional-on-fixed-probabilities' },
    expectedGrossMinor, expectedCostsMinor, totalIndependentOutcomes: totalOutcomes, scenarioSummaries: summaries, recommendation: 'NONE' }
}
