/**
 * V6-ORC-002 — Ensemble weighting experiment contract (Phase 19, V6-ORC).
 *
 * Master Plan V1.1 p.38 (task-register acceptance text): "Mevcut V5 baseline vs equal/IC/rejim/
 * performans ağırlığı, korelasyon düzeltilmiş ensemble, EV/meta-labeling; net OOS fayda." (Existing
 * V5 baseline vs equal/IC/regime/performance weighting, correlation-adjusted ensemble, EV/
 * meta-labeling; net OOS benefit.)
 *
 * Scope: combining several *strategies within one engine* into one ensemble score -- never
 * combining different engines (that is ORC-001's `assertNoCrossEngineMixing` concern, reused here
 * via `assertSingleEngineScope`). This module does not invent a weighting scheme itself: each of
 * equal/IC/regime/performance/V5-baseline weighting is computed by its own existing or future
 * caller logic; what this contract adds is:
 *
 *  - `correlationAdjustedWeights`: a pure, deterministic shrink-and-renormalize step that reduces a
 *    raw weight vector's exposure to highly-correlated strategies (the "double counting" risk at
 *    the ensemble layer -- near-duplicate signals should not count twice), reusing
 *    `risk-statistics.ts`'s `RiskCovariance`/`correlationMatrix` *type* only (no duplicated
 *    covariance math).
 *  - `compareEnsembleToBaseline`: the one decision this phase needs that nothing else makes --
 *    whether a candidate weighting scheme's cost-adjusted net EV (from V6-PRB-003's
 *    `evaluateExpectedNetValue`) beats the existing V5 baseline on the *same* locked-OOS evaluation,
 *    optionally checked against a meta-label confirmation (V6-PRB-004's `compareMetaLabels`).
 *
 * Real-data gate (same discipline as V6-LRN-004's champion-challenger contract and V6-XPH-0008):
 * "net OOS fayda" can only be claimed from an actual authorized per-engine snapshot. Every actual
 * call in this sandboxed session therefore returns `BLOCKED_NO_REAL_DATA` -- this exercises the
 * decision logic deterministically on synthetic numbers, which is not an empirical performance
 * claim. No real engine activation, no runtime wiring, no risk-gate change, no order.
 */

import type { EngineId } from './orchestrator-score-contract.ts'
import type { RiskCovariance } from './risk-statistics.ts'

export type WeightingMethod = 'V5_BASELINE' | 'EQUAL' | 'IC_WEIGHTED' | 'REGIME_WEIGHTED' | 'PERFORMANCE_WEIGHTED'
export type DataProvenance = 'REAL_AUTHORIZED_SNAPSHOT' | 'SYNTHETIC_OR_UNAVAILABLE'

export interface StrategyComponent {
  engine: EngineId
  strategyId: string
  rawWeight: number
}

/** Asserts every component belongs to the single declared engine -- ensembling never mixes engines. */
export function assertSingleEngineScope(engine: EngineId, components: readonly StrategyComponent[]): void {
  for (const c of components) {
    if (c.engine !== engine) throw new Error(`ensemble component for ${c.engine} does not belong to declared engine ${engine}`)
  }
}

export interface CorrelationAdjustedWeight {
  strategyId: string
  weight: number
}

/**
 * Shrinks each strategy's raw weight by its average absolute correlation with every other strategy
 * in the set, then renormalizes so weights sum to 1 (or returns all-zero if the input sums to 0).
 * A strategy perfectly correlated with the rest of the set is shrunk toward (but never below) a
 * small floor rather than zeroed out entirely, so one dominant signal cannot erase its peers; a
 * strategy uncorrelated with the rest keeps its full raw weight share. Pure, deterministic, no
 * randomness, no real data required -- this is linear algebra over caller-supplied numbers.
 */
export function correlationAdjustedWeights(
  components: readonly StrategyComponent[],
  correlation: RiskCovariance,
): CorrelationAdjustedWeight[] {
  const n = components.length
  if (n === 0) return []
  if (correlation.length !== n || correlation.some(row => row.length !== n)) {
    throw new Error('correlation matrix dimensions must match component count')
  }
  for (const row of correlation) {
    for (const v of row) {
      if (!Number.isFinite(v) || v < -1 - 1e-9 || v > 1 + 1e-9) throw new Error('invalid correlation value')
    }
  }
  for (const c of components) {
    if (!Number.isFinite(c.rawWeight) || c.rawWeight < 0) throw new Error('invalid raw weight')
  }
  const MIN_SHRINK_FLOOR = 0.1 // a fully correlated strategy keeps at least 10% of its raw weight's influence
  const shrunk = components.map((c, i) => {
    const others = n - 1
    const avgAbsCorr = others === 0
      ? 0
      : correlation[i].reduce((sum, v, j) => (i === j ? sum : sum + Math.abs(v)), 0) / others
    const shrinkFactor = Math.max(MIN_SHRINK_FLOOR, 1 - avgAbsCorr)
    return { strategyId: c.strategyId, shrunkWeight: c.rawWeight * shrinkFactor }
  })
  const total = shrunk.reduce((sum, s) => sum + s.shrunkWeight, 0)
  if (total <= 0) return components.map(c => ({ strategyId: c.strategyId, weight: 0 }))
  return shrunk.map(s => ({ strategyId: s.strategyId, weight: s.shrunkWeight / total }))
}

// --- Baseline vs candidate comparison -----------------------------------------------------------

export interface EnsembleEvSummary {
  /** From V6-PRB-003's EVResult on the locked OOS holdout. */
  status: 'READY' | 'ABSTAIN_INSUFFICIENT_OUTCOMES'
  expectedNetMinor: number | null
}

export interface EnsembleMetaLabelSummary {
  /** From V6-PRB-004's MetaLabelResult -- only used as a confirmation signal, never to pick a winner on its own. */
  status: 'COMPARISON_READY' | 'ABSTAIN_INSUFFICIENT_CLASS' | 'ABSTAIN_INVALID_SPLIT'
  /** Best (lowest) Brier score across whichever challenger models ran; null if none did. */
  bestBrier: number | null
}

export interface EnsembleComparisonInput {
  engine: EngineId
  dataProvenance: DataProvenance
  candidateMethod: Exclude<WeightingMethod, 'V5_BASELINE'>
  baseline: EnsembleEvSummary
  candidate: EnsembleEvSummary
  metaLabel?: EnsembleMetaLabelSummary
}

export type EnsembleComparisonDecision = 'ADOPT_CANDIDATE' | 'KEEP_V5_BASELINE' | 'BLOCKED_NO_REAL_DATA' | 'BLOCKED_ABSTAIN'

export interface EnsembleComparisonResult {
  decision: EnsembleComparisonDecision
  candidateMethod: WeightingMethod
  reasons: string[]
}

function evOk(e: EnsembleEvSummary): boolean {
  return (e.status === 'READY' && Number.isFinite(e.expectedNetMinor)) ||
    (e.status === 'ABSTAIN_INSUFFICIENT_OUTCOMES' && e.expectedNetMinor === null)
}

/**
 * Decides whether a candidate weighting scheme replaces the V5 baseline for one engine, on the
 * *same* locked-OOS cost-adjusted net EV comparison. Never on synthetic-only or unavailable data.
 * Abstains (never adopts) if either side's EV evaluation itself abstained for insufficient outcomes,
 * or if a supplied meta-label confirmation could not run (ABSTAIN_* status) -- inconclusive evidence
 * never becomes an adoption. Adoption requires the candidate's net EV to strictly beat the baseline's
 * and, when a meta-label confirmation is supplied and ran, its best Brier not be worse than 0.5
 * (worse than a coin flip calibration would itself be a red flag the EV number alone would miss).
 */
export function compareEnsembleToBaseline(input: EnsembleComparisonInput): EnsembleComparisonResult {
  if (input.dataProvenance !== 'REAL_AUTHORIZED_SNAPSHOT') {
    return { decision: 'BLOCKED_NO_REAL_DATA', candidateMethod: input.candidateMethod, reasons: ['GERCEK_YETKILI_ANLIK_GORUNTU_YOK'] }
  }
  if (!evOk(input.baseline) || !evOk(input.candidate)) throw new Error('invalid EV summary')
  if (input.baseline.status === 'ABSTAIN_INSUFFICIENT_OUTCOMES' || input.candidate.status === 'ABSTAIN_INSUFFICIENT_OUTCOMES') {
    return { decision: 'BLOCKED_ABSTAIN', candidateMethod: input.candidateMethod, reasons: ['YETERSIZ_SONUC_ABSTAIN'] }
  }
  if (input.metaLabel) {
    if (input.metaLabel.status !== 'COMPARISON_READY') {
      return { decision: 'BLOCKED_ABSTAIN', candidateMethod: input.candidateMethod, reasons: ['META_LABEL_ABSTAIN'] }
    }
    if (input.metaLabel.bestBrier !== null && (!Number.isFinite(input.metaLabel.bestBrier) || input.metaLabel.bestBrier < 0)) {
      throw new Error('invalid meta-label brier')
    }
    if (input.metaLabel.bestBrier !== null && input.metaLabel.bestBrier >= 0.5) {
      return { decision: 'KEEP_V5_BASELINE', candidateMethod: input.candidateMethod, reasons: ['META_LABEL_KALIBRASYON_ZAYIF'] }
    }
  }
  const baselineNet = input.baseline.expectedNetMinor as number
  const candidateNet = input.candidate.expectedNetMinor as number
  if (candidateNet > baselineNet) return { decision: 'ADOPT_CANDIDATE', candidateMethod: input.candidateMethod, reasons: [] }
  return { decision: 'KEEP_V5_BASELINE', candidateMethod: input.candidateMethod, reasons: ['NET_EV_USTUNLUGU_YOK'] }
}
