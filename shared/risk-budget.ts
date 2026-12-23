export const riskBudgetEngines = ['BIST', 'US_EQUITY', 'US_OPTIONS'] as const
export type RiskBudgetEngine = typeof riskBudgetEngines[number]
export type RiskBudgetCurrency = 'TRY' | 'USD'

export interface RiskBudgetMoney {
  amount: number | null
  currency: RiskBudgetCurrency
  source: string | null
  observedAt: string | null
}

export interface RiskBudgetPool {
  id: string
  currency: RiskBudgetCurrency
  maxAgeMs: number
  capital: RiskBudgetMoney
  riskCapacity: RiskBudgetMoney
}

export interface EngineRiskBudgetRequest {
  engine: RiskBudgetEngine
  poolId: string
  currency: RiskBudgetCurrency
  mode: 'RECOMMENDATION_ONLY' | 'PAPER'
  capitalAllocation: number
  riskBudget: number
  reservedCapital: number
  reservedRisk: number
  v5CapitalCeiling: number
  v5RiskCeiling: number
}

export interface FxBudgetObservation {
  base: RiskBudgetCurrency
  quote: RiskBudgetCurrency
  rate: number
  source: string
  observedAt: string
}

export interface RiskBudgetSnapshot {
  status: 'READY' | 'BLOCKED'
  reasons: string[]
  pools: { id: string; currency: RiskBudgetCurrency; availableCapital: number | null; availableRisk: number | null }[]
  engines: { engine: RiskBudgetEngine; poolId: string; currency: RiskBudgetCurrency; mode: EngineRiskBudgetRequest['mode'];
    capitalAllocation: number | null; riskBudget: number | null; availableCapital: number | null; availableRisk: number | null }[]
}

const finiteNonnegative = (value: number) => Number.isFinite(value) && value >= 0
const instant = (value: string | null) => value === null ? NaN : Date.parse(value)

/** Converts only with a finite, sourced, non-future, fresh FX observation. */
export function convertRiskBudgetCurrency(amount: number, from: RiskBudgetCurrency, to: RiskBudgetCurrency,
  fx: FxBudgetObservation | null, now: number, maxAgeMs: number): number | null {
  if (!finiteNonnegative(amount) || !Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) return null
  if (from === to) return amount
  if (!fx || fx.base !== from || fx.quote !== to || !Number.isFinite(fx.rate) || fx.rate <= 0 || !fx.source.trim()) return null
  const at = Date.parse(fx.observedAt)
  if (!Number.isFinite(at) || at > now || now - at > maxAgeMs) return null
  const converted = amount * fx.rate
  return Number.isFinite(converted) ? converted : null
}

/**
 * Evaluates separate engine allocations against one capital/risk pool per account.
 * US equity and options intentionally share one pool and are summed before admission.
 * Missing account evidence or an over-ceiling request blocks the complete snapshot.
 */
export function evaluateRiskBudgets(input: {
  pools: readonly RiskBudgetPool[]
  requests: readonly EngineRiskBudgetRequest[]
  now: number
}): RiskBudgetSnapshot {
  const blocked: string[] = []
  const poolRows = new Map(input.pools.map(pool => [pool.id, pool]))
  const requests = new Map(input.requests.map(request => [request.engine, request]))
  if (!Number.isFinite(input.now)) blocked.push('INVALID_EVALUATION_TIME')
  if (poolRows.size !== input.pools.length || input.pools.some(pool => !pool.id.trim())) blocked.push('DUPLICATE_OR_INVALID_POOL')
  if (requests.size !== input.requests.length || riskBudgetEngines.some(engine => !requests.has(engine))) blocked.push('ENGINE_SET_INCOMPLETE_OR_DUPLICATE')
  const bist = requests.get('BIST'), equity = requests.get('US_EQUITY'), options = requests.get('US_OPTIONS')
  if (bist && bist.currency !== 'TRY') blocked.push('BIST_CURRENCY_MUST_BE_TRY')
  if (bist && bist.mode !== 'RECOMMENDATION_ONLY') blocked.push('BIST_ORDERS_NOT_ALLOWED')
  if (equity && (equity.currency !== 'USD' || equity.mode !== 'PAPER')) blocked.push('US_EQUITY_MUST_REMAIN_USD_PAPER')
  if (options && (options.currency !== 'USD' || options.mode !== 'PAPER')) blocked.push('US_OPTIONS_MUST_REMAIN_USD_PAPER')
  if (equity && options && equity.poolId !== options.poolId) blocked.push('US_ACCOUNT_POOL_MUST_BE_SHARED')
  if (bist && equity && bist.poolId === equity.poolId) blocked.push('BIST_POOL_MUST_BE_INDEPENDENT')

  const poolUsage = new Map<string, { capital: number; risk: number }>()
  for (const request of input.requests) {
    const pool = poolRows.get(request.poolId)
    if (!pool) { blocked.push('POOL_EVIDENCE_MISSING:' + request.engine); continue }
    if (request.currency !== pool.currency || pool.capital.currency !== pool.currency || pool.riskCapacity.currency !== pool.currency) {
      blocked.push('CURRENCY_MISMATCH:' + request.engine); continue
    }
    for (const [name, value] of Object.entries({ capitalAllocation: request.capitalAllocation, riskBudget: request.riskBudget,
      reservedCapital: request.reservedCapital, reservedRisk: request.reservedRisk, v5CapitalCeiling: request.v5CapitalCeiling,
      v5RiskCeiling: request.v5RiskCeiling })) {
      if (!finiteNonnegative(value)) blocked.push('INVALID_AMOUNT:' + request.engine + ':' + name)
    }
    if (request.capitalAllocation > request.v5CapitalCeiling || request.riskBudget > request.v5RiskCeiling) {
      blocked.push('V5_HARD_CEILING_EXCEEDED:' + request.engine)
    }
    const usage = poolUsage.get(pool.id) ?? { capital: 0, risk: 0 }
    usage.capital += request.capitalAllocation + request.reservedCapital
    usage.risk += request.riskBudget + request.reservedRisk
    poolUsage.set(pool.id, usage)
  }

  const available = input.pools.map(pool => {
    const usage = poolUsage.get(pool.id) ?? { capital: 0, risk: 0 }
    const capitalAt = instant(pool.capital.observedAt), riskAt = instant(pool.riskCapacity.observedAt)
    const validAge = Number.isFinite(pool.maxAgeMs) && pool.maxAgeMs >= 0
    const validCapital = validAge && pool.capital.amount !== null && finiteNonnegative(pool.capital.amount) && !!pool.capital.source?.trim() &&
      Number.isFinite(capitalAt) && capitalAt <= input.now && input.now - capitalAt <= pool.maxAgeMs
    const validRisk = validAge && pool.riskCapacity.amount !== null && finiteNonnegative(pool.riskCapacity.amount) && !!pool.riskCapacity.source?.trim() &&
      Number.isFinite(riskAt) && riskAt <= input.now && input.now - riskAt <= pool.maxAgeMs
    if (!validCapital) blocked.push('CAPITAL_EVIDENCE_UNKNOWN_OR_INVALID:' + pool.id)
    if (!validRisk) blocked.push('RISK_CAPACITY_UNKNOWN_OR_INVALID:' + pool.id)
    const capital = validCapital ? pool.capital.amount! - usage.capital : null
    const risk = validRisk ? pool.riskCapacity.amount! - usage.risk : null
    if (capital !== null && capital < 0) blocked.push('SHARED_CAPITAL_POOL_EXCEEDED:' + pool.id)
    if (risk !== null && risk < 0) blocked.push('SHARED_RISK_POOL_EXCEEDED:' + pool.id)
    return { id: pool.id, currency: pool.currency, availableCapital: capital, availableRisk: risk }
  })
  const reasonList = [...new Set(blocked)]
  const allowed = reasonList.length === 0
  return {
    status: allowed ? 'READY' : 'BLOCKED',
    reasons: reasonList,
    pools: available,
    engines: riskBudgetEngines.flatMap(engine => {
      const request = requests.get(engine)
      if (!request) return []
      const pool = available.find(row => row.id === request.poolId)
      return { engine: request.engine, poolId: request.poolId, currency: request.currency, mode: request.mode,
        capitalAllocation: allowed ? request.capitalAllocation : null, riskBudget: allowed ? request.riskBudget : null,
        availableCapital: allowed ? pool?.availableCapital ?? null : null, availableRisk: allowed ? pool?.availableRisk ?? null : null }
    }),
  }
}
