import {createHash} from 'node:crypto'

export type USObservation = {
  date: string
  symbol: string
  feed: 'US_DAILY'
  currency: 'USD'
  interval: '1d'
  benchmark: 'SPY'
  priceBasis: string
  universeHash: string
  features: readonly number[]
  v5Score: number | null
  adv20Usd: number
  label: number | null
  labelHorizonSessions: 1 | 5 | 20
  labelStart: string
  labelEnd: string
  knownAt: string
  sourceHash: string
}
export type USConfig = {
  asOf: string
  featureCount: number
  horizonSessions: 1 | 5 | 20
  trainWindow: number
  validationWindow: number
  topK: number
  minAdv20Usd: number
  costBps: number
  ridgeLambda: number
  elasticL1: number
  elasticL2: number
}
export type USModel = 'ridge' | 'elasticNet' | 'equalEnsemble' | 'v5Baseline'
type Score = {date: string; ic: number | null; turnover: number | null; gross: number | null; net: number | null; coverage: number; eligible: number; meanAdv20Usd: number | null}
const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const finite = Number.isFinite
function req(x: unknown, message: string): asserts x { if (!x) throw Error('UQT003: ' + message) }
function isDate(x: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) return false; const d = new Date(x + 'T00:00:00Z'); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === x }
function mean(xs: readonly number[]) { req(xs.length > 0, 'empty mean'); return xs.reduce((s, x) => s + x, 0) / xs.length }

function validate(data: readonly USObservation[], c: USConfig) {
  req(data.length >= 12 && data.length <= 5000, 'sample size')
  req(isDate(c.asOf) && Number.isSafeInteger(c.featureCount) && c.featureCount > 0 && c.featureCount <= 32, 'config')
  req(c.trainWindow >= 6 && c.validationWindow >= 2 && c.trainWindow + c.validationWindow <= 1000 && c.topK > 0 && c.topK <= 100, 'fold config')
  req([c.minAdv20Usd, c.costBps, c.ridgeLambda, c.elasticL1, c.elasticL2].every(finite) && c.minAdv20Usd > 0 && c.costBps >= 0 && c.costBps <= 10000 && c.ridgeLambda > 0 && c.elasticL1 >= 0 && c.elasticL2 > 0, 'regularization, liquidity or cost')
  const keys = new Set<string>()
  const first = data[0]!
  for (const r of data) {
    req(isDate(r.date) && isDate(r.labelStart) && isDate(r.labelEnd) && isDate(r.knownAt), 'ISO dates')
    req(r.date <= c.asOf && r.labelStart > r.date && r.labelEnd >= r.labelStart && r.knownAt >= r.labelEnd && (r.knownAt <= c.asOf || r.label === null), 'PIT cutoff or label maturity')
    req(r.feed === 'US_DAILY' && r.currency === 'USD' && r.interval === '1d' && r.benchmark === 'SPY' && r.priceBasis === first.priceBasis && r.universeHash === first.universeHash, 'mixed US cohort')
    req(/^[a-f0-9]{64}$/.test(r.sourceHash) && r.features.length === c.featureCount && r.features.every(finite), 'feature/source identity')
    req(r.labelHorizonSessions === c.horizonSessions, 'label horizon mismatch')
    req(finite(r.adv20Usd) && r.adv20Usd >= 0, 'invalid liquidity')
    req(r.label === null || finite(r.label) && r.label >= -1, 'label')
    req(r.v5Score === null || finite(r.v5Score), 'V5 score')
    const key = r.date + '|' + r.symbol
    req(!!r.symbol && !keys.has(key), 'duplicate US symbol/date')
    keys.add(key)
  }
  const dates = [...new Set(data.map(r => r.date))]
  req(dates.length >= c.trainWindow + c.validationWindow, 'insufficient date groups')
  return [...data].sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))
}
function fit(x: readonly (readonly number[])[], y: readonly number[], l1: number, l2: number) {
  req(x.length === y.length && x.length >= 6 && x[0]!.length > 0, 'training cohort')
  const p = x[0]!.length, n = x.length
  req(x.every(r => r.length === p && r.every(finite)) && y.every(finite), 'ragged or non-finite training data')
  const mu = Array.from({length: p}, (_, j) => mean(x.map(r => r[j]!))), ym = mean(y)
  const z = x.map(r => r.map((v, j) => v - mu[j]!)), residual = y.map(v => v - ym), weights = Array(p).fill(0) as number[]
  let converged = false
  for (let iteration = 0; iteration < 2000; iteration++) {
    let maxDelta = 0
    for (let j = 0; j < p; j++) {
      let rho = 0, ss = 0
      for (let i = 0; i < n; i++) { const v = z[i]![j]!; rho += v * (residual[i]! + v * weights[j]!); ss += v * v }
      rho /= n; ss /= n
      const next = Math.sign(rho) * Math.max(0, Math.abs(rho) - l1) / (ss / n + l2), delta = next - weights[j]!
      for (let i = 0; i < n; i++) residual[i] = residual[i]! - z[i]![j]! * delta
      weights[j] = next; maxDelta = Math.max(maxDelta, Math.abs(delta))
    }
    if (maxDelta < 1e-9) { converged = true; break }
  }
  req(converged && weights.every(finite), 'coordinate descent did not converge')
  return {weights, intercept: ym - weights.reduce((s, v, j) => s + v * mu[j]!, 0)}
}
function spearman(a: readonly number[], b: readonly number[]) {
  if (a.length !== b.length || a.length < 3) return null
  const ranks = (v: readonly number[]) => {
    const sorted = v.map((value, index) => ({value, index})).sort((x, y) => x.value - y.value)
    const out = Array(v.length).fill(0) as number[]
    for (let i = 0; i < sorted.length;) { let j = i + 1; while (j < sorted.length && sorted[j]!.value === sorted[i]!.value) j++; for (let k = i; k < j; k++) out[sorted[k]!.index] = (i + j - 1) / 2; i = j }
    return out
  }
  const x = ranks(a), y = ranks(b), xm = mean(x), ym = mean(y)
  const numerator = x.reduce((s, v, i) => s + (v - xm) * (y[i]! - ym), 0)
  const dx = x.reduce((s, v) => s + (v - xm) ** 2, 0), dy = y.reduce((s, v) => s + (v - ym) ** 2, 0)
  return dx * dy ? numerator / Math.sqrt(dx * dy) : null
}
function predict(x: readonly number[], model: {weights: readonly number[]; intercept: number}) {
  return x.reduce((s, v, i) => s + v * model.weights[i]!, model.intercept)
}

/** Synthetic technical comparator. The locked OOS is never accepted as input to this function. */
export function compareUSModels(input: readonly USObservation[], c: USConfig) {
  const data = validate(input, c), dates = [...new Set(data.map(r => r.date))]
  const models: USModel[] = ['ridge', 'elasticNet', 'equalEnsemble', 'v5Baseline']
  const folds: {trainDates: string[]; validationDates: string[]}[] = []
  const results = models.map(model => ({model, scores: [] as Score[]}))
  const previous = new Map<USModel, string[]>()
  for (let start = c.trainWindow; start + c.validationWindow <= dates.length; start += c.validationWindow) {
    const trainDates = dates.slice(start - c.trainWindow, start), validationDates = dates.slice(start, start + c.validationWindow)
    folds.push({trainDates, validationDates})
    for (const date of validationDates) {
      // Label maturity is evaluated at each validation decision date; no later-known training outcome enters fit.
      const train = data.filter(r => trainDates.includes(r.date) && r.label !== null && r.knownAt < date && r.adv20Usd >= c.minAdv20Usd)
      const current = data.filter(r => r.date === date)
      req(train.length >= 6, 'insufficient mature, liquid training rows')
      const ridge = fit(train.map(r => r.features), train.map(r => r.label!), 0, c.ridgeLambda)
      const elastic = fit(train.map(r => r.features), train.map(r => r.label!), c.elasticL1, c.elasticL2)
      for (const result of results) {
        const eligible = current.filter(r => r.adv20Usd >= c.minAdv20Usd && (result.model !== 'v5Baseline' || r.v5Score !== null))
        const score = (r: USObservation) => result.model === 'v5Baseline' ? r.v5Score! : result.model === 'ridge' ? predict(r.features, ridge) : result.model === 'elasticNet' ? predict(r.features, elastic) : (predict(r.features, ridge) + predict(r.features, elastic)) / 2
        const observed = eligible.filter(r => r.label !== null)
        const ic = spearman(observed.map(score), observed.map(r => r.label!))
        const ranked = [...eligible].sort((a, b) => score(b) - score(a) || a.symbol.localeCompare(b.symbol))
        const top = ranked.slice(0, c.topK), ids = top.map(r => r.symbol), old = previous.get(result.model) ?? []
        const turnover = ids.length === c.topK ? old.length ? 1 - ids.filter(id => old.includes(id)).length / c.topK : 1 : null
        const gross = ids.length === c.topK && top.every(r => r.label !== null) ? mean(top.map(r => r.label!)) : null
        const net = gross === null || turnover === null ? null : gross - 2 * turnover * c.costBps / 10000
        result.scores.push({date, ic, turnover, gross, net, coverage: eligible.length / Math.max(1, current.length), eligible: eligible.length, meanAdv20Usd: eligible.length ? mean(eligible.map(r => r.adv20Usd)) : null})
        previous.set(result.model, ids)
      }
    }
  }
  req(folds.length > 0, 'no chronological validation folds')
  const summaries = results.map(result => {
    const ic = result.scores.flatMap(s => s.ic === null ? [] : [s.ic]), gross = result.scores.flatMap(s => s.gross === null ? [] : [s.gross]), net = result.scores.flatMap(s => s.net === null ? [] : [s.net]), turnover = result.scores.flatMap(s => s.turnover === null ? [] : [s.turnover])
    const avg = (xs: number[]) => xs.length ? mean(xs) : null
    const sd = ic.length > 1 ? Math.sqrt(mean(ic.map(v => (v - mean(ic)) ** 2))) : 0
    return {model: result.model, dates: result.scores.length, meanIc: avg(ic), icir: sd > 0 ? mean(ic) / sd : null, meanGross: avg(gross), meanNet: avg(net), meanTurnover: avg(turnover), meanCoverage: mean(result.scores.map(s => s.coverage))}
  })
  return {hash: sha({data, config: c}), horizonSessions: c.horizonSessions, folds, results: results.map(r => ({...r, summary: summaries.find(s => s.model === r.model)!})), methodology: {liquidity: 'ADV20 USD minimum filter; coverage reported', cost: 'fixed synthetic one-way bps proxy; 2x turnover; not a fill simulation'}, lockedOos: 'NOT_READ_NOT_CONSUMED' as const, lightgbm: 'NOT_RUN_REJECTED_CVE-2026-92786' as const, xgboost: 'NOT_RUN_UNCLEARED_CANDIDATE' as const, activated: false}
}
