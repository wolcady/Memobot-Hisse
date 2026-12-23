/** Research-only calibration comparison. This module is deliberately disconnected from runtime and order paths. */
export type CalibrationEngine = 'BIST' | 'US' | 'OPT'
export type CalibrationMethod = 'raw' | 'logistic' | 'isotonic' | 'bayesian'
export type CalibrationSample = {
  sampleId: string
  independentOutcomeId: string
  engine: CalibrationEngine
  labelDefinitionId: string
  rawProbability: number
  outcome: 0 | 1
  decisionAt: number
  labelKnownAt: number
  weight?: number
}
export type CalibrationInput = {
  engine: CalibrationEngine
  labelDefinitionId: string
  fitAsOf: number
  holdoutStart: number
  evaluationAsOf: number
  fit: readonly CalibrationSample[]
  holdout: readonly CalibrationSample[]
  minimumEffectiveN?: number
  reliabilityBins?: number
  bayesianPriorStrength?: number
}
type ReliabilityBin = { count: number; weight: number; meanPrediction: number; observedRate: number }
type Metrics = { brier: number; logLoss: number; ece: number; bins: ReliabilityBin[] }
type IsotonicBlock = { maxScore: number; probability: number }
type MethodModel =
  | { method: 'raw' }
  | { method: 'logistic'; intercept: number; slope: number }
  | { method: 'isotonic'; blocks: IsotonicBlock[] }
  | { method: 'bayesian'; baseRate: number; priorStrength: number; bins: number; rates: number[] }
export type CalibrationResult = {
  engine: CalibrationEngine
  status: 'ELIGIBLE_FOR_RESEARCH_COMPARISON' | 'ABSTAIN_INSUFFICIENT_EFFECTIVE_SAMPLE' | 'ABSTAIN_SINGLE_CLASS'
  fitEffectiveN: number
  holdoutEffectiveN: number
  fitBaseRate: number
  holdoutBaseRate: number
  methods: Array<{ method: CalibrationMethod; metrics: Metrics; model: MethodModel }>
  recommendation: 'NONE'
}
const clamp = (p: number) => Math.min(1 - 1e-12, Math.max(1e-12, p))
const logit = (p: number) => Math.log(clamp(p) / (1 - clamp(p)))
const sigmoid = (x: number) => x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x))
function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message) }
function weightOf(s: CalibrationSample) { return s.weight ?? 1 }
function validateSamples(samples: readonly CalibrationSample[], engine: CalibrationEngine, labelDefinitionId: string, knownBy: number, decisionFrom?: number) {
  const ids = new Set<string>(), outcomes = new Set<string>()
  for (const s of samples) {
    assert(s.engine === engine, 'cross-engine calibration is prohibited')
    assert(s.labelDefinitionId === labelDefinitionId, 'mixed label definitions are prohibited')
    assert(s.sampleId.length > 0 && s.independentOutcomeId.length > 0, 'sample and independent outcome IDs are required')
    assert(!ids.has(s.sampleId), 'duplicate sampleId')
    assert(!outcomes.has(s.independentOutcomeId), 'duplicate independentOutcomeId')
    ids.add(s.sampleId); outcomes.add(s.independentOutcomeId)
    assert(Number.isFinite(s.rawProbability) && s.rawProbability >= 0 && s.rawProbability <= 1, 'raw probability must be in [0,1]')
    assert(s.outcome === 0 || s.outcome === 1, 'outcome must be binary')
    assert(Number.isSafeInteger(s.decisionAt) && Number.isSafeInteger(s.labelKnownAt) && s.labelKnownAt >= s.decisionAt, 'invalid point-in-time timestamps')
    assert(s.labelKnownAt <= knownBy, 'label was unavailable at fit/evaluation cutoff')
    if (decisionFrom !== undefined) assert(s.decisionAt >= decisionFrom, 'holdout decision precedes holdout start')
    assert(Number.isFinite(weightOf(s)) && weightOf(s) > 0, 'weight must be finite and positive')
  }
}
function effectiveN(samples: readonly CalibrationSample[]) {
  const sum = samples.reduce((v, s) => v + weightOf(s), 0)
  const squares = samples.reduce((v, s) => v + weightOf(s) ** 2, 0)
  return squares === 0 ? 0 : sum * sum / squares
}
function baseRate(samples: readonly CalibrationSample[]) {
  const total = samples.reduce((v, s) => v + weightOf(s), 0)
  return total === 0 ? 0 : samples.reduce((v, s) => v + weightOf(s) * s.outcome, 0) / total
}
function fitLogistic(samples: readonly CalibrationSample[]): MethodModel {
  const rate = baseRate(samples)
  if (rate === 0 || rate === 1) return { method: 'logistic', intercept: logit(rate), slope: 0 }
  let a = 0, b = 1
  const xs = samples.map(s => logit(s.rawProbability))
  const ridge = 1e-6
  for (let iter = 0; iter < 100; iter++) {
    let g0 = 0, g1 = 0, h00 = ridge, h01 = 0, h11 = ridge
    samples.forEach((s, i) => {
      const w = weightOf(s), p = sigmoid(a + b * xs[i]), d = (p - s.outcome) * w, v = p * (1 - p) * w
      g0 += d; g1 += d * xs[i]; h00 += v; h01 += v * xs[i]; h11 += v * xs[i] * xs[i]
    })
    const det = h00 * h11 - h01 * h01
    if (Math.abs(det) < 1e-18) break
    const da = (h11 * g0 - h01 * g1) / det, db = (-h01 * g0 + h00 * g1) / det
    a -= da; b -= db
    if (Math.max(Math.abs(da), Math.abs(db)) < 1e-8) break
  }
  return { method: 'logistic', intercept: a, slope: b }
}
function fitIsotonic(samples: readonly CalibrationSample[]): MethodModel {
  const sorted = [...samples].sort((a, b) => a.rawProbability - b.rawProbability || a.sampleId.localeCompare(b.sampleId))
  const blocks: Array<{ min: number; max: number; weight: number; positive: number }> = []
  for (const s of sorted) {
    const w = weightOf(s), last = blocks[blocks.length - 1]
    if (last && last.min === s.rawProbability && last.max === s.rawProbability) {
      last.weight += w; last.positive += w * s.outcome
    } else blocks.push({ min: s.rawProbability, max: s.rawProbability, weight: w, positive: w * s.outcome })
  }
  for (let i = 0; i < blocks.length; i++) {
    while (i > 0 && blocks[i - 1].positive / blocks[i - 1].weight > blocks[i].positive / blocks[i].weight) {
      const right = blocks[i], left = blocks[i - 1]
      blocks.splice(i - 1, 2, { min: left.min, max: right.max, weight: left.weight + right.weight, positive: left.positive + right.positive })
      i--
    }
  }
  return { method: 'isotonic', blocks: blocks.map(b => ({ maxScore: b.max, probability: b.positive / b.weight })) }
}
function fitBayesian(samples: readonly CalibrationSample[], binCount: number, priorStrength: number, rate: number): MethodModel {
  const pos = Array(binCount).fill(0), total = Array(binCount).fill(0)
  for (const s of samples) {
    const i = Math.min(binCount - 1, Math.floor(s.rawProbability * binCount)), w = weightOf(s)
    total[i] += w; pos[i] += w * s.outcome
  }
  return { method: 'bayesian', baseRate: rate, priorStrength, bins: binCount,
    rates: pos.map((v, i) => (v + priorStrength * rate) / (total[i] + priorStrength)) }
}
function predict(model: MethodModel, raw: number): number {
  if (model.method === 'raw') return raw
  if (model.method === 'logistic') return sigmoid(model.intercept + model.slope * logit(raw))
  if (model.method === 'isotonic') return model.blocks.find(b => raw <= b.maxScore)?.probability ?? model.blocks.at(-1)!.probability
  return model.rates[Math.min(model.bins - 1, Math.floor(raw * model.bins))]
}
function evaluate(samples: readonly CalibrationSample[], model: MethodModel, binCount: number): Metrics {
  const sums = Array.from({ length: binCount }, () => ({ count: 0, weight: 0, p: 0, y: 0 }))
  let totalW = 0, brier = 0, logLoss = 0
  for (const s of samples) {
    const p = predict(model, s.rawProbability), w = weightOf(s), bin = Math.min(binCount - 1, Math.floor(p * binCount)), q = clamp(p)
    totalW += w; brier += w * (p - s.outcome) ** 2
    logLoss -= w * (s.outcome * Math.log(q) + (1 - s.outcome) * Math.log(1 - q))
    const x = sums[bin]; x.count++; x.weight += w; x.p += w * p; x.y += w * s.outcome
  }
  const bins = sums.filter(x => x.weight > 0).map(x => ({ count: x.count, weight: x.weight, meanPrediction: x.p / x.weight, observedRate: x.y / x.weight }))
  const ece = bins.reduce((v, x) => v + x.weight / totalW * Math.abs(x.meanPrediction - x.observedRate), 0)
  return { brier: brier / totalW, logLoss: logLoss / totalW, ece, bins }
}
/** Compare raw, Platt logistic, PAV isotonic and beta-binomial prior-shrunk reliability mapping. */
export function compareCalibration(input: CalibrationInput): CalibrationResult {
  const minN = input.minimumEffectiveN ?? 300, bins = input.reliabilityBins ?? 10, prior = input.bayesianPriorStrength ?? 10
  assert(['BIST', 'US', 'OPT'].includes(input.engine), 'invalid engine')
  assert([input.fitAsOf, input.holdoutStart, input.evaluationAsOf].every(t => Number.isSafeInteger(t) && t >= 0), 'invalid cutoff timestamp')
  assert(input.fitAsOf < input.holdoutStart && input.holdoutStart <= input.evaluationAsOf, 'invalid chronological cutoffs')
  assert(Number.isFinite(minN) && minN > 0 && Number.isInteger(bins) && bins >= 2 && bins <= 100 && prior > 0, 'invalid comparison settings')
  assert(input.fit.length > 0 && input.holdout.length > 0, 'fit and holdout samples are required')
  assert(input.labelDefinitionId.trim().length > 0, 'labelDefinitionId is required')
  validateSamples(input.fit, input.engine, input.labelDefinitionId, input.fitAsOf)
  validateSamples(input.holdout, input.engine, input.labelDefinitionId, input.evaluationAsOf, input.holdoutStart)
  const fitIds = new Set(input.fit.map(s => s.sampleId))
  const fitOutcomeIds = new Set(input.fit.map(s => s.independentOutcomeId))
  assert(input.holdout.every(s => !fitIds.has(s.sampleId)), 'fit and holdout sample IDs overlap')
  assert(input.holdout.every(s => !fitOutcomeIds.has(s.independentOutcomeId)), 'fit and holdout independent outcome IDs overlap')
  const fitN = effectiveN(input.fit), testN = effectiveN(input.holdout), rate = baseRate(input.fit)
  const eligible = fitN >= minN && testN >= minN
  const singleClass = rate === 0 || rate === 1
  const models: MethodModel[] = [
    { method: 'raw' }, fitLogistic(input.fit), fitIsotonic(input.fit), fitBayesian(input.fit, bins, prior, rate),
  ]
  return {
    engine: input.engine,
    status: singleClass ? 'ABSTAIN_SINGLE_CLASS' : eligible ? 'ELIGIBLE_FOR_RESEARCH_COMPARISON' : 'ABSTAIN_INSUFFICIENT_EFFECTIVE_SAMPLE',
    fitEffectiveN: fitN, holdoutEffectiveN: testN, fitBaseRate: rate, holdoutBaseRate: baseRate(input.holdout),
    methods: models.map(model => ({ method: model.method, metrics: evaluate(input.holdout, model, bins), model })),
    recommendation: 'NONE',
  }
}
