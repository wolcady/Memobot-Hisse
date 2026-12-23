/** Deterministic, caller-supplied portfolio weight research helpers.
 * No data access, account access, or execution authorization is performed here.
 *
 * Every result carries explicit diagnostics. `converged` means the method's
 * documented optimality/residual test passed, not merely that iterates stopped
 * moving. Invalid inputs and numerically unbracketable problems fail closed.
 */
import type { RiskCovariance } from './risk-statistics.ts'

export type PortfolioWeightMethod = 'equal-weight' | 'inverse-volatility' | 'minimum-variance' | 'risk-parity' | 'hrp' | 'cvar'
export type HrpSplit = 'canonical-bisection' | 'tree'

export interface OptimizationInput {
  assetIds: readonly string[]
  covariance: RiskCovariance
  /** Ordered simple-return scenarios, one column per asset; required for CVaR. */
  scenarios?: readonly (readonly number[])[]
  maximumWeight?: number
  cvarConfidence?: number
  iterations?: number
  tolerance?: number
  /** HRP split rule. Default: López de Prado quasi-diagonal order bisected by halves. */
  hrpSplit?: HrpSplit
}

export interface OptimizationDiagnostics {
  /** Why iteration ended. `closed-form` methods do not iterate. */
  stopping: 'closed-form' | 'tolerance' | 'max-iterations'
  maxWeight: number
  weightSumError: number
  /** Largest positive violation of 0 <= w <= cap (0 when feasible). */
  constraintViolation: number
  /** Minimum variance only: projected-gradient KKT residual. */
  kktResidual?: number
  /** Risk parity only: max |RC_i/total - target| over uncapped assets. */
  riskContributionResidual?: number
  /** Risk parity only: assets held at the weight cap. */
  cappedAssets?: string[]
  /** HRP only: leaf order used for bisection. */
  leafOrder?: string[]
}

export interface PortfolioWeights {
  method: PortfolioWeightMethod
  assetIds: string[]
  weights: number[]
  iterations: number
  converged: boolean
  objective: number
  diagnostics: OptimizationDiagnostics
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
  // singular/indefinite matrices rather than hiding them with a ridge term. The
  // pivot test is scale-relative so near-singular inputs fail closed.
  const lower = Array.from({ length: n }, () => Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let value = input.covariance[i][j]
    for (let k = 0; k < j; k++) value -= lower[i][k] * lower[j][k]
    if (i === j) {
      if (!finite(value) || value <= Math.max(EPSILON, 1e-10 * input.covariance[i][i])) throw new Error('OPT_COVARIANCE_NOT_POSITIVE_DEFINITE')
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
  for (let k = 0; k < 200 && high - low > 1e-16 * Math.max(1, Math.abs(high)); k++) {
    const mid = (low + high) / 2
    const sum = values.reduce((total, v) => total + Math.max(0, Math.min(cap, v - mid)), 0)
    if (sum > 1) low = mid
    else high = mid
  }
  const projected = values.map(v => Math.max(0, Math.min(cap, v - (low + high) / 2)))
  const sum = projected.reduce((a, b) => a + b, 0)
  if (!finite(sum) || Math.abs(sum - 1) > 1e-9) throw new Error('OPT_SIMPLEX_PROJECTION_FAILED')
  return projected.map(v => Math.min(cap, v / sum))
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

function multiply(covariance: RiskCovariance, weights: readonly number[]): number[] {
  return covariance.map(row => row.reduce((sum, value, j) => sum + value * weights[j], 0))
}

function variance(weights: readonly number[], covariance: RiskCovariance): number {
  const m = multiply(covariance, weights)
  return weights.reduce((sum, w, i) => sum + w * m[i], 0)
}

function result(method: PortfolioWeightMethod, assetIds: readonly string[], weights: number[], iterations: number, objective: number,
  cap: number, converged: boolean, extra: Partial<OptimizationDiagnostics> & { stopping: OptimizationDiagnostics['stopping'] }): PortfolioWeights {
  if (weights.length !== assetIds.length || weights.some(v => !finite(v))) throw new Error('OPT_OUTPUT_INVALID')
  const sum = weights.reduce((a, b) => a + b, 0)
  const constraintViolation = Math.max(0, ...weights.map(v => Math.max(-v, v - cap)))
  if (constraintViolation > 1e-9 || Math.abs(sum - 1) > 1e-8) throw new Error('OPT_OUTPUT_INVALID')
  if (!finite(objective)) throw new Error('OPT_OBJECTIVE_NONFINITE')
  const diagnostics: OptimizationDiagnostics = { maxWeight: Math.max(...weights), weightSumError: Math.abs(sum - 1), constraintViolation, ...extra }
  return { method, assetIds: [...assetIds], weights, iterations, converged, objective, diagnostics }
}

export function equalWeight(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const weights = projectCappedSimplex(Array(n).fill(1), cap)
  return result('equal-weight', input.assetIds, weights, 0, variance(weights, input.covariance), cap, true, { stopping: 'closed-form' })
}

export function inverseVolatility(input: OptimizationInput): PortfolioWeights {
  const { cap } = validate(input)
  const inverse = input.covariance.map((row, i) => 1 / Math.sqrt(row[i]))
  const weights = proportionalCapped(inverse, cap)
  return result('inverse-volatility', input.assetIds, weights, 0, variance(weights, input.covariance), cap, true, { stopping: 'closed-form' })
}

/** KKT residual for min f over the capped simplex: compare gradient with the best multiplier. */
function cappedSimplexKkt(weights: readonly number[], gradient: readonly number[], cap: number): number {
  // For free coordinates the gradient equals the multiplier; at 0 it is >= it; at cap <= it.
  const tol = 1e-9
  const free = weights.map((w, i) => (w > tol && w < cap - tol ? gradient[i] : NaN)).filter(v => !Number.isNaN(v))
  const scale = Math.max(1e-12, ...gradient.map(Math.abs))
  let multiplier: number
  if (free.length) multiplier = free.reduce((a, b) => a + b, 0) / free.length
  else {
    const lowerBound = Math.max(-Infinity, ...weights.map((w, i) => (w >= cap - tol ? gradient[i] : -Infinity)))
    const upperBound = Math.min(Infinity, ...weights.map((w, i) => (w <= tol ? gradient[i] : Infinity)))
    multiplier = finite(lowerBound) && finite(upperBound) ? (lowerBound + upperBound) / 2 : finite(lowerBound) ? lowerBound : upperBound
  }
  let worst = 0
  weights.forEach((w, i) => {
    const g = gradient[i] - multiplier
    if (w <= tol) worst = Math.max(worst, -g)
    else if (w >= cap - tol) worst = Math.max(worst, g)
    else worst = Math.max(worst, Math.abs(g))
  })
  return worst / scale
}

/** Long-only minimum variance via projected gradient; convergence requires a KKT certificate. */
export function minimumVariance(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-10
  let weights = projectCappedSimplex(Array(n).fill(1 / n), cap)
  // Lipschitz bound of the gradient 2*Sigma: the maximum absolute row sum.
  const maxRowSum = Math.max(...input.covariance.map(row => row.reduce((a, b) => a + Math.abs(b), 0)))
  if (!finite(maxRowSum) || maxRowSum <= EPSILON) throw new Error('OPT_COVARIANCE_SCALE_INVALID')
  const step = 0.45 / maxRowSum
  let used = 0
  let stopping: OptimizationDiagnostics['stopping'] = 'max-iterations'
  for (; used < iterations; used++) {
    const gradient = multiply(input.covariance, weights).map(v => 2 * v)
    const next = projectCappedSimplex(weights.map((w, i) => w - step * gradient[i]), cap)
    const change = Math.max(...next.map((value, i) => Math.abs(value - weights[i])))
    weights = next
    if (change <= tolerance) { used++; stopping = 'tolerance'; break }
  }
  const kktResidual = cappedSimplexKkt(weights, multiply(input.covariance, weights).map(v => 2 * v), cap)
  return result('minimum-variance', input.assetIds, weights, used, variance(weights, input.covariance), cap,
    stopping === 'tolerance' && kktResidual <= 1e-6, { stopping, kktResidual })
}

/**
 * Solve w_i (Sigma w)_i = lambda for free i with fixed weights elsewhere, by cyclic
 * coordinate minimization of 0.5 w'Sigma w - lambda * sum_free log w_i (convex;
 * each coordinate step is the positive quadratic root, valid for negative covariance).
 */
function riskBudgetCoordinateSolve(covariance: RiskCovariance, weights: number[], free: readonly number[], lambda: number, tolerance: number, maxSweeps: number): { weights: number[]; sweeps: number; ok: boolean } {
  const w = [...weights]
  for (let sweep = 1; sweep <= maxSweeps; sweep++) {
    let change = 0
    for (const i of free) {
      let a = 0
      for (let j = 0; j < w.length; j++) if (j !== i) a += covariance[i][j] * w[j]
      const s = covariance[i][i]
      const next = (-a + Math.sqrt(a * a + 4 * s * lambda)) / (2 * s)
      if (!finite(next) || next <= 0) return { weights: w, sweeps: sweep, ok: false }
      change = Math.max(change, Math.abs(next - w[i]) / Math.max(next, EPSILON))
      w[i] = next
    }
    if (change <= tolerance) return { weights: w, sweeps: sweep, ok: true }
  }
  return { weights: w, sweeps: maxSweeps, ok: false }
}

/**
 * Equal risk contribution (Spinu / Griveau-Billion coordinate form). With a cap,
 * returns the capped risk-budget point: capped assets sit at the cap with
 * RC <= lambda, uncapped assets share an equal RC = lambda. Convergence requires
 * the residual test, not only small weight changes.
 */
export function equalRiskContribution(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-9
  const sigma = input.covariance
  let capped = new Set<number>()
  let weights = Array(n).fill(1 / n)
  let lambda = 0
  let totalSweeps = 0
  let solved = false
  for (let activeRound = 0; activeRound <= n; activeRound++) {
    const free = Array.from({ length: n }, (_, i) => i).filter(i => !capped.has(i))
    const budget = 1 - capped.size * cap
    if (!free.length || budget <= EPSILON) throw new Error('OPT_RISK_PARITY_CAP_INFEASIBLE')
    const base = weights.map((w, i) => (capped.has(i) ? cap : w))
    const solveAt = (l: number) => {
      const out = riskBudgetCoordinateSolve(sigma, base, free, l, tolerance * 1e-2, Math.max(50, iterations))
      totalSweeps += out.sweeps
      if (!out.ok) throw new Error('OPT_RISK_PARITY_NOT_CONVERGED')
      return { w: out.weights, sum: free.reduce((s, i) => s + out.weights[i], 0) }
    }
    if (!capped.size) {
      // Homogeneous case: solve at lambda = 1 and rescale exactly (w scales with sqrt(lambda)).
      const { w, sum } = solveAt(1)
      weights = w.map(v => v / sum)
      lambda = 1 / (sum * sum)
    } else {
      // Bisection on lambda for the free budget; the bracket must be verified.
      // Start from the current free RC level and expand geometrically each way.
      const m0 = multiply(sigma, base)
      const start = Math.max(EPSILON, free.reduce((s, i) => s + base[i] * m0[i], 0) / free.length)
      let low = start, high = start
      let atLow = solveAt(low)
      for (let k = 0; atLow.sum > budget && k < 120; k++) { high = low; low /= 4; atLow = solveAt(low) }
      let atHigh = atLow.sum > budget ? atLow : solveAt(high)
      for (let k = 0; atHigh.sum < budget && k < 120; k++) { low = high; high *= 4; atHigh = solveAt(high) }
      atLow = solveAt(low)
      if (!(atLow.sum <= budget && atHigh.sum >= budget)) throw new Error('OPT_RISK_PARITY_CAP_BRACKET_FAILED')
      let best = atHigh
      for (let k = 0; k < 300 && high - low > 1e-15 * high; k++) {
        const mid = Math.sqrt(low * high) > low && Math.sqrt(low * high) < high ? Math.sqrt(low * high) : (low + high) / 2
        const at = solveAt(mid)
        if (at.sum < budget) low = mid
        else { high = mid; best = at }
        if (Math.abs(at.sum - budget) <= 1e-13) { best = at; high = mid; break }
      }
      const freeSum = free.reduce((s, i) => s + best.w[i], 0)
      if (Math.abs(freeSum - budget) > 1e-9) throw new Error('OPT_RISK_PARITY_CAP_BRACKET_FAILED')
      weights = best.w.map((v, i) => (capped.has(i) ? cap : v * budget / freeSum))
      lambda = high
    }
    const rcs = weights.map((w, i) => w * multiply(sigma, weights)[i])
    const freeRc = free.map(i => rcs[i])
    const level = freeRc.reduce((a, b) => a + b, 0) / freeRc.length
    const violators = free.filter(i => weights[i] > cap + 1e-12)
    const releasable = [...capped].filter(i => rcs[i] > level * (1 + 1e-9))
    if (!violators.length && !releasable.length) { solved = true; break }
    if (violators.length) {
      // Fix the most overweight asset first; deterministic by index on ties.
      const worst = violators.reduce((a, b) => (weights[b] > weights[a] + EPSILON ? b : a))
      capped = new Set([...capped, worst])
    } else capped = new Set([...capped].filter(i => i !== releasable[0]))
    weights = weights.map(w => Math.min(w, cap))
    void lambda
  }
  if (!solved) throw new Error('OPT_RISK_PARITY_ACTIVE_SET_FAILED')
  weights = weights.map(v => Math.min(cap, Math.max(0, v)))
  const norm = weights.reduce((a, b) => a + b, 0)
  weights = weights.map(v => v / norm)
  const marginal = multiply(sigma, weights)
  const contributions = weights.map((w, i) => w * marginal[i])
  const total = contributions.reduce((a, b) => a + b, 0)
  if (!finite(total) || total <= EPSILON) throw new Error('OPT_RISK_PARITY_TOTAL_RISK_INVALID')
  const freeIdx = weights.map((_, i) => i).filter(i => weights[i] < cap - 1e-12)
  const freeShares = freeIdx.map(i => contributions[i] / total)
  const target = freeShares.length ? freeShares.reduce((a, b) => a + b, 0) / freeShares.length : 0
  const residual = freeShares.length ? Math.max(...freeShares.map(v => Math.abs(v - target))) : 0
  const capOk = weights.every((w, i) => w < cap - 1e-12 || contributions[i] / total <= target + 1e-9)
  const cappedAssets = weights.map((w, i) => (w >= cap - 1e-12 ? input.assetIds[i] : '')).filter(Boolean)
  return result('risk-parity', input.assetIds, weights, totalSweeps, variance(weights, sigma), cap,
    residual <= Math.max(1e-7, tolerance * 100) && capOk, { stopping: 'tolerance', riskContributionResidual: residual, cappedAssets })
}

/**
 * Exact fractional empirical expected shortfall at level `confidence`:
 * ES = (sum of the k_floor largest losses + (k - k_floor) * next loss) / k, k = (1-confidence) T.
 * Ties are broken deterministically by scenario index. Returns the per-scenario
 * tail weights, which form a valid subgradient support.
 */
export function fractionalExpectedShortfall(losses: readonly number[], confidence: number): { value: number; tailWeights: number[] } {
  const t = losses.length
  const k = (1 - confidence) * t
  if (!(k > 0) || !finite(k)) throw new Error('OPT_CVAR_CONFIDENCE_INVALID')
  // Round away floating noise like (1-0.95)*100 = 4.999999999999999.
  const kr = Math.abs(k - Math.round(k)) < 1e-9 ? Math.round(k) : k
  const order = losses.map((_, i) => i).sort((a, b) => losses[b] - losses[a] || a - b)
  const tailWeights = Array(t).fill(0)
  let remaining = kr
  let value = 0
  for (const i of order) {
    if (remaining <= 0) break
    const take = Math.min(1, remaining)
    tailWeights[i] = take
    value += take * losses[i]
    remaining -= take
  }
  return { value: value / kr, tailWeights: tailWeights.map(v => v / kr) }
}

/**
 * Historical CVaR (fractional expected shortfall) minimization over the capped simplex by
 * normalized projected subgradient with diminishing steps and best-iterate tracking.
 * Subgradient methods have no cheap optimality certificate here: `converged` reports
 * that the best objective stalled over the final window; parity against an LP oracle
 * is verified externally in the RSK-004 benchmark.
 */
export function historicalCvar(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const scenarios = input.scenarios
  const confidence = input.cvarConfidence ?? 0.95
  if (!scenarios || scenarios.length < 20 || scenarios.some(row => row.length !== n || row.some(v => !finite(v) || v < -1))) throw new Error('OPT_CVAR_SCENARIOS_INVALID')
  if (!finite(confidence) || confidence < 0.5 || confidence >= 1) throw new Error('OPT_CVAR_CONFIDENCE_INVALID')
  const iterations = input.iterations ?? 20_000
  const tolerance = input.tolerance ?? 1e-10
  const evaluate = (w: readonly number[]) => {
    const losses = scenarios.map(row => -row.reduce((sum, value, i) => sum + value * w[i], 0))
    return fractionalExpectedShortfall(losses, confidence)
  }
  let weights = projectCappedSimplex(Array(n).fill(1 / n), cap)
  let best = { weights, value: evaluate(weights).value }
  const scale = Math.max(1e-12, ...scenarios.flat().map(Math.abs))
  const window = Math.max(200, Math.floor(iterations / 10))
  let lastImprovement = 0
  let used = 0
  let stopping: OptimizationDiagnostics['stopping'] = 'max-iterations'
  for (; used < iterations; used++) {
    const { tailWeights } = evaluate(weights)
    const gradient = Array.from({ length: n }, (_, i) => -scenarios.reduce((sum, row, t) => sum + tailWeights[t] * row[i], 0))
    const norm = Math.sqrt(gradient.reduce((s, g) => s + g * g, 0))
    if (norm <= EPSILON * scale) { stopping = 'tolerance'; used++; break }
    const step = 1 / (Math.sqrt(used + 1) * norm) * (1 / Math.sqrt(n))
    weights = projectCappedSimplex(weights.map((w, i) => w - step * gradient[i]), cap)
    const value = evaluate(weights).value
    if (value < best.value - tolerance * scale) { best = { weights, value }; lastImprovement = used }
    else if (value < best.value) best = { weights, value }
    if (used - lastImprovement >= window && used > 2 * window) { stopping = 'tolerance'; used++; break }
  }
  return result('cvar', input.assetIds, best.weights, used, best.value, cap, stopping === 'tolerance', { stopping })
}

function correlationDistance(covariance: RiskCovariance, a: number, b: number): number {
  const rho = covariance[a][b] / Math.sqrt(covariance[a][a] * covariance[b][b])
  return Math.sqrt(Math.min(1, Math.max(0, (1 - rho) / 2)))
}

/**
 * Single-linkage agglomeration in SciPy convention: leaves 0..n-1, merged cluster
 * n+k for merge k, each merge stores (min id, max id). Ties: smallest (i, j) pair.
 */
function singleLinkage(covariance: RiskCovariance, n: number): Array<[number, number]> {
  const members = new Map<number, number[]>()
  for (let i = 0; i < n; i++) members.set(i, [i])
  const merges: Array<[number, number]> = []
  for (let next = n; members.size > 1; next++) {
    const ids = [...members.keys()].sort((a, b) => a - b)
    let best: [number, number] = [ids[0], ids[1]]
    let bestDistance = Infinity
    for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) {
      const d = Math.min(...members.get(ids[x])!.flatMap(a => members.get(ids[y])!.map(b => correlationDistance(covariance, a, b))))
      if (d < bestDistance - 1e-15) { bestDistance = d; best = [ids[x], ids[y]] }
    }
    merges.push([Math.min(...best), Math.max(...best)])
    members.set(next, [...members.get(best[0])!, ...members.get(best[1])!])
    members.delete(best[0]); members.delete(best[1])
  }
  return merges
}

/**
 * Hierarchical risk parity. Default `canonical-bisection`: López de Prado (2016)
 * single linkage, quasi-diagonal leaf order, recursive bisection of the ordered list
 * into halves with inverse-variance cluster variance. `tree` splits along the
 * dendrogram's own children instead (a documented variant, not the canonical method).
 */
export function hierarchicalRiskParity(input: OptimizationInput): PortfolioWeights {
  const { n, cap } = validate(input)
  const split: HrpSplit = input.hrpSplit ?? 'canonical-bisection'
  if (split !== 'canonical-bisection' && split !== 'tree') throw new Error('OPT_HRP_SPLIT_INVALID')
  const merges = n > 1 ? singleLinkage(input.covariance, n) : []
  const leaves = (id: number): number[] => (id < n ? [id] : [...leaves(merges[id - n][0]), ...leaves(merges[id - n][1])])
  const order = n > 1 ? leaves(2 * n - 2) : [0]
  const clusterVariance = (ids: readonly number[]) => {
    const inv = ids.map(i => 1 / input.covariance[i][i]); const sum = inv.reduce((a, b) => a + b, 0)
    return variance(inv.map(v => v / sum), ids.map(i => ids.map(j => input.covariance[i][j])))
  }
  let weights = Array(n).fill(1)
  const allocate = (left: number[], right: number[]) => {
    const lv = clusterVariance(left), rv = clusterVariance(right)
    const alpha = 1 - lv / (lv + rv)
    for (const i of left) weights[i] *= alpha
    for (const i of right) weights[i] *= 1 - alpha
  }
  if (split === 'canonical-bisection') {
    let active = [order]
    while (active.length) {
      const next: number[][] = []
      for (const cluster of active) {
        if (cluster.length < 2) continue
        const half = Math.floor(cluster.length / 2)
        const left = cluster.slice(0, half), right = cluster.slice(half)
        allocate(left, right)
        next.push(left, right)
      }
      active = next
    }
  } else {
    const walk = (id: number) => {
      if (id < n) return
      const [a, b] = merges[id - n]
      allocate(leaves(a), leaves(b)); walk(a); walk(b)
    }
    if (n > 1) walk(2 * n - 2)
  }
  weights = proportionalCapped(weights, cap)
  return result('hrp', input.assetIds, weights, merges.length, variance(weights, input.covariance), cap, true,
    { stopping: 'closed-form', leafOrder: order.map(i => input.assetIds[i]) })
}
