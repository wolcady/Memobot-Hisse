/** Deterministic, caller-supplied portfolio weight research helpers.
 * No data access, account access, or execution authorization is performed here.
 */
import type { RiskCovariance } from './risk-statistics.ts'

export type PortfolioWeightMethod = 'equal-weight' | 'inverse-volatility' | 'minimum-variance' | 'risk-parity' | 'hrp' | 'cvar'

export interface OptimizationInput {
  assetIds: readonly string[]
  covariance: RiskCovariance
  /** Ordered simple-return scenarios, one column per asset; required for CVaR. */
  scenarios?: readonly (readonly number[])[]
  maximumWeight?: number
  cvarConfidence?: number
  iterations?: number
  tolerance?: number
}

export interface PortfolioWeights {
  method: PortfolioWeightMethod
  assetIds: string[]
  weights: number[]
  iterations: number
  converged: boolean
  objective: number
}

const EPSILON = 1e-12
const finite = Number.isFinite

function validate(input: OptimizationInput): { n: number; cap: number } {
  const n = input.assetIds.length
  if (!n || input.assetIds.some(id => !id.trim()) || new Set(input.assetIds).size !== n) throw new Error('OPT_ASSET_ROSTER_INVALID')
  if (input.covariance.length !== n || input.covariance.some(row => row.length !== n || row.some(v => !finite(v)))) throw new Error('OPT_COVARIANCE_SHAPE_INVALID')
  for (let i = 0; i < n; i++) {
    if (input.covariance[i][i] <= 0) throw new Error('OPT_VARIANCE_NONPOSITIVE')
    for (let j = 0; j < n; j++) if (Math.abs(input.covariance[i][j] - input.covariance[j][i]) > 1e-10) throw new Error('OPT_COVARIANCE_NOT_SYMMETRIC')
  }
  // Positive-definite covariance is required by the current optimizers. Reject
  // singular/indefinite matrices rather than hiding them with a ridge term.
  const lower = Array.from({ length: n }, () => Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let value = input.covariance[i][j]
    for (let k = 0; k < j; k++) value -= lower[i][k] * lower[j][k]
    if (i === j) {
      if (!finite(value) || value <= EPSILON) throw new Error('OPT_COVARIANCE_NOT_POSITIVE_DEFINITE')
      lower[i][j] = Math.sqrt(value)
    } else lower[i][j] = value / lower[j][j]
  }
  const cap = input.maximumWeight ?? 1
  if (!finite(cap) || cap <= 0 || cap > 1 || n * cap < 1 - EPSILON) throw new Error('OPT_WEIGHT_CAP_INFEASIBLE')
  if (input.iterations !== undefined && (!Number.isInteger(input.iterations) || input.iterations < 1 || input.iterations > 100_000)) throw new Error('OPT_ITERATIONS_INVALID')
  if (input.tolerance !== undefined && (!finite(input.tolerance) || input.tolerance <= 0 || input.tolerance > 1e-2)) throw new Error('OPT_TOLERANCE_INVALID')
  return { n, cap }
}

/** Euclidean projection onto {w: sum(w)=1, 0<=w<=cap}, by monotone bisection. */
function projectCappedSimplex(values: readonly number[], cap: number): number[] {
  let low = Math.min(...values) - cap
  let high = Math.max(...values)
  for (let k = 0; k < 80; k++) {
    const mid = (low + high) / 2
    const sum = values.reduce((total, v) => total + Math.max(0, Math.min(cap, v - mid)), 0)
    if (sum > 1) low = mid
    else high = mid
  }
  const projected = values.map(v => Math.max(0, Math.min(cap, v - (low + high) / 2)))
  const sum = projected.reduce((a, b) => a + b, 0)
  if (!finite(sum) || Math.abs(sum - 1) > 1e-9) throw new Error('OPT_SIMPLEX_PROJECTION_FAILED')
  return projected.map(v => v / sum)
}

/** Proportional allocation with iterative cap redistribution, for heuristic methods. */
function proportionalCapped(values: readonly number[], cap: number): number[] {
  if (values.some(v => !finite(v) || v < 0) || values.every(v => v <= 0)) throw new Error('OPT_RAW_WEIGHTS_INVALID')
  const output = Array(values.length).fill(0)
  let open = values.map((_, i) => i)
  let remaining = 1
  while (open.length) {
    const total = open.reduce((sum, i) => sum + values[i], 0)
    if (total <= EPSILON) throw new Error('OPT_RAW_WEIGHTS_INVALID')
    const capped = open.filter(i => values[i] / total * remaining > cap + EPSILON)
    if (!capped.length) {
      for (const i of open) output[i] = values[i] / total * remaining
      break
    }
    for (const i of capped) output[i] = cap
    remaining -= cap * capped.length
    open = open.filter(i => !capped.includes(i))
  }
  return output
}

function variance(weights: readonly number[], covariance: RiskCovariance): number {
  let result = 0
  for (let i = 0; i < weights.length; i++) for (let j = 0; j < weights.length; j++) result += weights[i] * covariance[i][j] * weights[j]
  return result
}

function result(method: PortfolioWeightMethod, assetIds: readonly string[], weights: number[], iterations: number, objective: number, converged = true): PortfolioWeights {
  if (weights.some(v => !finite(v) || v < -1e-10) || Math.abs(weights.reduce((a, b) => a + b, 0) - 1) > 1e-8) throw new Error('OPT_OUTPUT_INVALID')
  return { method, assetIds: [...assetIds], weights, iterations, converged, objective }
}

export function equalWeight(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const weights = projectCappedSimplex(Array(n).fill(1), cap)
  return result('equal-weight', input.assetIds, weights, 0, variance(weights, input.covariance))
}

export function inverseVolatility(input: OptimizationInput): PortfolioWeights {
  const { cap } = validate(input)
  const inverse = input.covariance.map((row, i) => 1 / Math.sqrt(row[i]))
  const weights = proportionalCapped(inverse, cap)
  return result('inverse-volatility', input.assetIds, weights, 0, variance(weights, input.covariance))
}

/** Long-only minimum variance via projected gradient on the convex simplex objective. */
export function minimumVariance(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-10
  let weights = Array(n).fill(1 / n)
  const maxRowSum = Math.max(...input.covariance.map(row => row.reduce((a, b) => a + Math.abs(b), 0)))
  if (!finite(maxRowSum) || maxRowSum <= EPSILON) throw new Error('OPT_COVARIANCE_SCALE_INVALID')
  const step = 0.45 / maxRowSum
  let used = 0
  let converged = false
  for (; used < iterations; used++) {
    const gradient = input.covariance.map(row => 2 * row.reduce((sum, value, j) => sum + value * weights[j], 0))
    const next = projectCappedSimplex(weights.map((w, i) => w - step * gradient[i]), cap)
    const change = Math.max(...next.map((value, i) => Math.abs(value - weights[i])))
    weights = next
    if (change <= tolerance) { used++; converged = true; break }
  }
  return result('minimum-variance', input.assetIds, weights, used, variance(weights, input.covariance), converged)
}

/** Cyclic coordinate risk-budget equalization; cap projection is explicit. */
export function equalRiskContribution(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-9
  let weights = Array(n).fill(1 / n)
  let used = 0
  let converged = false
  for (; used < iterations; used++) {
    const marginal = input.covariance.map(row => row.reduce((sum, value, j) => sum + value * weights[j], 0))
    const contributions = weights.map((w, i) => w * marginal[i])
    const total = contributions.reduce((a, b) => a + b, 0)
    if (!finite(total) || total <= EPSILON) throw new Error('OPT_RISK_PARITY_TOTAL_RISK_INVALID')
    const target = total / n
    const raw = weights.map((w, i) => w * Math.sqrt(target / Math.max(EPSILON, contributions[i])))
    const next = projectCappedSimplex(raw, cap)
    const change = Math.max(...next.map((value, i) => Math.abs(value - weights[i])))
    weights = next
    if (change <= tolerance) { used++; converged = true; break }
  }
  return result('risk-parity', input.assetIds, weights, used, variance(weights, input.covariance), converged)
}

/** Historical CVaR minimization with deterministic projected subgradient steps. */
export function historicalCvar(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const scenarios = input.scenarios
  const confidence = input.cvarConfidence ?? 0.95
  if (!scenarios || scenarios.length < 20 || scenarios.some(row => row.length !== n || row.some(v => !finite(v) || v < -1))) throw new Error('OPT_CVAR_SCENARIOS_INVALID')
  if (!finite(confidence) || confidence < 0.5 || confidence >= 1) throw new Error('OPT_CVAR_CONFIDENCE_INVALID')
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-8
  let weights = Array(n).fill(1 / n)
  let used = 0
  let converged = false
  for (; used < iterations; used++) {
    const losses = scenarios.map(row => -row.reduce((sum, value, i) => sum + value * weights[i], 0)).sort((a, b) => b - a)
    const count = Math.max(1, Math.ceil((1 - confidence) * losses.length))
    const tail = losses.slice(0, count)
    const cutoff = tail[tail.length - 1]
    const worst = scenarios.filter(row => -row.reduce((sum, value, i) => sum + value * weights[i], 0) >= cutoff - EPSILON)
    const gradient = Array.from({ length: n }, (_, i) => -worst.reduce((sum, row) => sum + row[i], 0) / worst.length)
    // Fractional returns are typically small; a scale-one diminishing step
    // avoids false stagnation while retaining a bounded, deterministic update.
    const step = 0.5 / Math.sqrt(used + 1)
    const next = projectCappedSimplex(weights.map((w, i) => w - step * gradient[i]), cap)
    const change = Math.max(...next.map((value, i) => Math.abs(value - weights[i])))
    weights = next
    if (change <= tolerance && used > 20) { used++; converged = true; break }
  }
  const finalLosses = scenarios.map(row => -row.reduce((sum, value, i) => sum + value * weights[i], 0)).sort((a, b) => b - a)
  const tailCount = Math.max(1, Math.ceil((1 - confidence) * finalLosses.length))
  const cvar = finalLosses.slice(0, tailCount).reduce((a, b) => a + b, 0) / tailCount
  return result('cvar', input.assetIds, weights, used, cvar, converged)
}

/** Deterministic single-linkage HRP with recursive inverse-variance bisection. */
export function hierarchicalRiskParity(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const correlation = input.covariance.map((row, i) => row.map((v, j) => i === j ? 1 : v / Math.sqrt(input.covariance[i][i] * input.covariance[j][j])))
  const clusters: number[][] = Array.from({ length: n }, (_, i) => [i])
  const tree: Array<[number[], number[]]> = []
  while (clusters.length > 1) {
    let bestI = 0, bestJ = 1, bestDistance = Infinity
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
      const distance = Math.min(...clusters[i].flatMap(a => clusters[j].map(b => Math.sqrt(Math.max(0, (1 - correlation[a][b]) / 2)))))
      if (distance < bestDistance - EPSILON) { bestI = i; bestJ = j; bestDistance = distance }
    }
    const left = clusters[bestI], right = clusters[bestJ]
    tree.push([left, right])
    const merged = [...left, ...right]
    clusters.splice(bestJ, 1); clusters.splice(bestI, 1); clusters.push(merged)
  }
  let weights = Array(n).fill(1)
  let active = [Array.from({ length: n }, (_, i) => i)]
  while (active.length) {
    const next: number[][] = []
    for (const cluster of active) {
      if (cluster.length < 2) continue
      let split: [number[], number[]] | undefined
      // Recreate the deterministic agglomeration split matching this cluster.
      for (let k = tree.length - 1; k >= 0; k--) {
        const [left, right] = tree[k]
        if (left.length + right.length === cluster.length && [...left, ...right].every(i => cluster.includes(i))) { split = [left, right]; break }
      }
      if (!split) throw new Error('OPT_HRP_TREE_INVALID')
      const [left, right] = split
      const clusterVariance = (ids: number[]) => {
        const inv = ids.map(i => 1 / input.covariance[i][i]); const sum = inv.reduce((a, b) => a + b, 0)
        const local = inv.map(v => v / sum)
        return variance(local, ids.map(i => ids.map(j => input.covariance[i][j])))
      }
      const leftVariance = clusterVariance(left), rightVariance = clusterVariance(right)
      const leftAllocation = rightVariance / (leftVariance + rightVariance)
      for (const i of left) weights[i] *= leftAllocation
      for (const i of right) weights[i] *= 1 - leftAllocation
      next.push(left, right)
    }
    active = next
  }
  weights = proportionalCapped(weights, cap)
  return result('hrp', input.assetIds, weights, tree.length, variance(weights, input.covariance))
}
