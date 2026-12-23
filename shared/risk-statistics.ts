/** Pure, deterministic risk statistics. Inputs are caller-supplied simple returns;
 * this module does not fetch data, infer missing observations, or activate a gate.
 */
export type RiskCovariance = number[][]

export interface ReturnPanel {
  assetIds: readonly string[]
  timestamps: readonly string[]
  returns: readonly (readonly number[])[]
  asOf: string
}

export interface LedoitWolfEstimate {
  covariance: RiskCovariance
  shrinkage: number
  observations: number
  targetVariance: number
}

export interface HistoricalTailEstimate {
  confidence: number
  observations: number
  varLoss: number
  cvarLoss: number
  expectedShortfall: number
}

export interface DrawdownEstimate {
  maxDrawdown: number
  peakIndex: number
  troughIndex: number
}

export interface StressScenario {
  id: string
  /** Ordered daily simple returns, with one column per weight/asset. */
  returns: readonly (readonly number[])[]
}

export interface StressResult {
  id: string
  portfolioReturn: number
  pnl: number
  loss: number
}

const finite = (value: number): boolean => Number.isFinite(value)
const EPSILON = 1e-14

function validateReturns(returns: readonly (readonly number[])[], minimum = 2): number {
  if (!Array.isArray(returns) || returns.length < minimum) throw new Error('INSUFFICIENT_RETURN_OBSERVATIONS')
  const columns = returns[0]?.length ?? 0
  if (columns < 1 || returns.some(row => !Array.isArray(row) || row.length !== columns)) throw new Error('RETURN_MATRIX_SHAPE_INVALID')
  if (returns.some(row => row.some((value: number) => !finite(value) || value < -1))) throw new Error('RETURN_VALUE_INVALID')
  return columns
}

/** Rejects missing, duplicated, unsorted, future, ragged and non-finite PIT rows. */
export function validateReturnPanel(panel: ReturnPanel): { observations: number; assets: number; asOf: number } {
  const assets = validateReturns(panel.returns)
  if (panel.assetIds.length !== assets || new Set(panel.assetIds).size !== assets || panel.assetIds.some(id => !id.trim())) {
    throw new Error('ASSET_ROSTER_INVALID')
  }
  if (panel.timestamps.length !== panel.returns.length) throw new Error('TIMESTAMP_ALIGNMENT_INVALID')
  const asOf = Date.parse(panel.asOf)
  if (!finite(asOf)) throw new Error('AS_OF_INVALID')
  let previous = -Infinity
  for (const timestamp of panel.timestamps) {
    const current = Date.parse(timestamp)
    if (!finite(current) || current <= previous || current > asOf) throw new Error('TIMESTAMP_ORDER_OR_AS_OF_INVALID')
    previous = current
  }
  return { observations: panel.returns.length, assets, asOf }
}

function means(returns: readonly (readonly number[])[]): number[] {
  const columns = returns[0].length
  return Array.from({ length: columns }, (_, j) => returns.reduce((sum, row) => sum + row[j], 0) / returns.length)
}

function covarianceAround(returns: readonly (readonly number[])[], center: readonly number[], denominator: number): RiskCovariance {
  const columns = center.length
  const covariance = Array.from({ length: columns }, () => Array<number>(columns).fill(0))
  for (const row of returns) {
    for (let i = 0; i < columns; i++) {
      const left = row[i] - center[i]
      for (let j = i; j < columns; j++) covariance[i][j] += left * (row[j] - center[j])
    }
  }
  for (let i = 0; i < columns; i++) {
    for (let j = i; j < columns; j++) {
      covariance[i][j] /= denominator
      covariance[j][i] = covariance[i][j]
    }
  }
  return covariance
}

/** Unbiased sample covariance (n - 1 denominator), with exact cross-series alignment. */
export function sampleCovariance(returns: readonly (readonly number[])[]): RiskCovariance {
  validateReturns(returns)
  return covarianceAround(returns, means(returns), returns.length - 1)
}

/**
 * Ledoit-Wolf linear shrinkage toward the scaled-identity target.
 * S is the centered maximum-likelihood covariance (1/n); beta estimates the
 * Frobenius variance of S and alpha = min(1, beta / ||S - mu I||²).
 */
export function ledoitWolfCovariance(returns: readonly (readonly number[])[]): LedoitWolfEstimate {
  const columns = validateReturns(returns)
  const center = means(returns)
  const n = returns.length
  const raw = covarianceAround(returns, center, n)
  const targetVariance = raw.reduce((sum, row, i) => sum + row[i], 0) / columns
  let delta = 0
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < columns; j++) {
      const difference = raw[i][j] - (i === j ? targetVariance : 0)
      delta += difference * difference
    }
  }
  let beta = 0
  for (const row of returns) {
    const centered = row.map((value, i) => value - center[i])
    for (let i = 0; i < columns; i++) {
      for (let j = 0; j < columns; j++) {
        const difference = centered[i] * centered[j] - raw[i][j]
        beta += difference * difference
      }
    }
  }
  beta /= n * n
  const shrinkage = delta <= EPSILON || beta <= EPSILON ? 0 : Math.min(1, Math.max(0, beta / delta))
  const covariance = raw.map((row, i) => row.map((value, j) =>
    (1 - shrinkage) * value + (i === j ? shrinkage * targetVariance : 0)))
  return { covariance, shrinkage, observations: n, targetVariance }
}

/**
 * Finite-window, normalized EWMA covariance. Newest observation has the largest
 * weight; weighted means are removed before the covariance outer products.
 */
export function ewmaCovariance(returns: readonly (readonly number[])[], decay: number): RiskCovariance {
  const columns = validateReturns(returns)
  if (!finite(decay) || decay <= 0 || decay >= 1) throw new Error('EWMA_DECAY_INVALID')
  const unnormalized = returns.map((_, i) => (1 - decay) * decay ** (returns.length - 1 - i))
  const totalWeight = unnormalized.reduce((sum, value) => sum + value, 0)
  const weights = unnormalized.map(value => value / totalWeight)
  const center = Array<number>(columns).fill(0)
  returns.forEach((row, i) => row.forEach((value, j) => { center[j] += weights[i] * value }))
  const covariance = Array.from({ length: columns }, () => Array<number>(columns).fill(0))
  returns.forEach((row, k) => {
    for (let i = 0; i < columns; i++) {
      for (let j = i; j < columns; j++) covariance[i][j] += weights[k] * (row[i] - center[i]) * (row[j] - center[j])
    }
  })
  for (let i = 0; i < columns; i++) for (let j = i; j < columns; j++) covariance[j][i] = covariance[i][j]
  return covariance
}

/** Converts a finite covariance matrix to a symmetric correlation matrix. */
export function correlationMatrix(covariance: RiskCovariance): RiskCovariance {
  const n = covariance.length
  if (!n || covariance.some(row => row.length !== n || row.some(value => !finite(value)))) throw new Error('COVARIANCE_MATRIX_INVALID')
  for (let i = 0; i < n; i++) {
    if (covariance[i][i] < 0) throw new Error('COVARIANCE_VARIANCE_NEGATIVE')
    for (let j = 0; j < n; j++) if (Math.abs(covariance[i][j] - covariance[j][i]) > 1e-10) throw new Error('COVARIANCE_NOT_SYMMETRIC')
  }
  return covariance.map((row, i) => row.map((value, j) => {
    if (i === j) return covariance[i][i] > EPSILON ? 1 : 0
    const denominator = Math.sqrt(covariance[i][i] * covariance[j][j])
    return denominator > EPSILON ? Math.max(-1, Math.min(1, value / denominator)) : 0
  }))
}

/** Deterministic connected components of pairs whose positive correlation meets threshold. */
export function correlationClusters(assetIds: readonly string[], correlations: RiskCovariance, threshold: number): string[][] {
  const n = assetIds.length
  if (!n || new Set(assetIds).size !== n || correlations.length !== n || correlations.some(row => row.length !== n || row.some(v => !finite(v)))) {
    throw new Error('CORRELATION_CLUSTER_INPUT_INVALID')
  }
  if (!finite(threshold) || threshold <= 0 || threshold > 1) throw new Error('CORRELATION_THRESHOLD_INVALID')
  const parent = assetIds.map((_, i) => i)
  const root = (start: number): number => {
    let i = start
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] }
    return i
  }
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (correlations[i][j] >= threshold) parent[root(j)] = root(i)
  }
  const groups = new Map<number, string[]>()
  assetIds.forEach((asset, i) => {
    const key = root(i); const group = groups.get(key) ?? []
    group.push(asset); groups.set(key, group)
  })
  return [...groups.values()].filter(group => group.length > 1).sort((a, b) => a[0].localeCompare(b[0]))
}

/** Groups assets by explicit caller-supplied sector labels; missing labels stay separate. */
export function sectorClusters(assetIds: readonly string[], sectors: Readonly<Record<string, string | null | undefined>>): string[][] {
  if (new Set(assetIds).size !== assetIds.length || assetIds.some(id => !id.trim())) throw new Error('ASSET_ROSTER_INVALID')
  const groups = new Map<string, string[]>()
  for (const asset of assetIds) {
    const sector = sectors[asset]?.trim()
    if (!sector) continue
    const group = groups.get(sector) ?? []
    group.push(asset); groups.set(sector, group)
  }
  return [...groups.values()].filter(group => group.length > 1).sort((a, b) => a[0].localeCompare(b[0]))
}

/** Beta = sample covariance(asset, benchmark) / sample variance(benchmark). */
export function estimateBeta(assetReturns: readonly number[], benchmarkReturns: readonly number[]): number | null {
  if (assetReturns.length !== benchmarkReturns.length || assetReturns.length < 2 ||
      assetReturns.some(v => !finite(v) || v < -1) || benchmarkReturns.some(v => !finite(v) || v < -1)) {
    throw new Error('BETA_INPUT_INVALID')
  }
  const n = assetReturns.length
  const assetMean = assetReturns.reduce((sum, v) => sum + v, 0) / n
  const benchmarkMean = benchmarkReturns.reduce((sum, v) => sum + v, 0) / n
  let covariance = 0, variance = 0
  for (let i = 0; i < n; i++) {
    const benchmarkMove = benchmarkReturns[i] - benchmarkMean
    covariance += (assetReturns[i] - assetMean) * benchmarkMove
    variance += benchmarkMove * benchmarkMove
  }
  return variance <= EPSILON ? null : covariance / variance
}

/** Equal-tail-weight historical VaR and CVaR/ES in loss units, without a normality assumption. */
export function historicalTailRisk(portfolioReturns: readonly number[], confidence: number): HistoricalTailEstimate {
  if (portfolioReturns.length < 2 || portfolioReturns.some(value => !finite(value) || value < -1)) throw new Error('TAIL_RETURN_INPUT_INVALID')
  if (!finite(confidence) || confidence <= 0 || confidence >= 1) throw new Error('TAIL_CONFIDENCE_INVALID')
  const losses = portfolioReturns.map(value => -value).sort((a, b) => a - b)
  const varIndex = Math.max(0, Math.min(losses.length - 1, Math.ceil(confidence * losses.length) - 1))
  const tailCount = (1 - confidence) * losses.length
  let remaining = tailCount, tailSum = 0
  for (let i = losses.length - 1; i >= 0 && remaining > 0; i--) {
    const weight = Math.min(1, remaining)
    tailSum += losses[i] * weight
    remaining -= weight
  }
  const expectedShortfall = tailSum / tailCount
  return { confidence, observations: losses.length, varLoss: losses[varIndex], cvarLoss: expectedShortfall, expectedShortfall }
}

/** Maximum peak-to-trough simple-return drawdown; output is a nonnegative loss fraction. */
export function maximumDrawdown(returns: readonly number[]): DrawdownEstimate {
  if (!returns.length || returns.some(value => !finite(value) || value < -1)) throw new Error('DRAWDOWN_INPUT_INVALID')
  let wealth = 1, peak = 1, peakIndex = -1, maxDrawdown = 0, maxPeak = -1, troughIndex = -1
  for (let i = 0; i < returns.length; i++) {
    wealth *= 1 + returns[i]
    if (wealth > peak) { peak = wealth; peakIndex = i }
    const drawdown = peak > 0 ? 1 - wealth / peak : 0
    if (drawdown > maxDrawdown) { maxDrawdown = drawdown; maxPeak = peakIndex; troughIndex = i }
  }
  return { maxDrawdown, peakIndex: maxPeak, troughIndex }
}

/** Buy-and-hold stress: each asset compounds through the scenario; weights refer to start capital. */
export function applyStressScenarios(weights: readonly number[], capital: number, scenarios: readonly StressScenario[]): StressResult[] {
  if (!weights.length || weights.some(value => !finite(value)) || !finite(capital) || capital < 0) throw new Error('STRESS_PORTFOLIO_INPUT_INVALID')
  if (new Set(scenarios.map(x => x.id)).size !== scenarios.length || scenarios.some(x => !x.id.trim())) throw new Error('STRESS_SCENARIO_ID_INVALID')
  return scenarios.map(scenario => {
    validateReturns(scenario.returns, 1)
    if (scenario.returns[0].length !== weights.length) throw new Error('STRESS_ASSET_ALIGNMENT_INVALID:' + scenario.id)
    const compounded = weights.map((_, asset) => scenario.returns.reduce((gross, row) => gross * (1 + row[asset]), 1) - 1)
    const portfolioReturn = compounded.reduce((sum, value, i) => sum + weights[i] * value, 0)
    const pnl = capital * portfolioReturn
    return { id: scenario.id, portfolioReturn, pnl, loss: Math.max(0, -pnl) }
  })
}
