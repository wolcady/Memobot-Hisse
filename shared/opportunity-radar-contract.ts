/**
 * V6-ORC-005 — Opportunity Radar: within-engine risk-adjusted ranking (Phase 19, V6-ORC).
 *
 * Master Plan V1.1 p.38: "Opportunity Radar: motor içi risk-adjusted EV, horizon, likidite, veri
 * yaşı; farklı varlık PnL'leri doğrudan puanla karıştırılmaz." (Opportunity Radar: within-engine
 * risk-adjusted EV, horizon, liquidity, data age; different assets' PnL are never mixed directly
 * into a score.) Phase acceptance (unchanged from ORC-001..004): "Veto önceliği ve deterministik
 * fallback; veri karışımı ve double counting 0."
 *
 * This module does NOT compute an EV, a liquidity figure or a risk-unit cost itself -- those come
 * from already-accepted contracts (V6-PRB-003's EVResult shape, RSK-001/003's risk-unit sizing,
 * the engine's own market-data feed for liquidity/data-age). What it adds is the ranking layer the
 * plan line names:
 *
 *  - `scoreOpportunity` combines one instrument's already-computed risk-adjusted EV with two
 *    deterministic discount factors -- a horizon factor (nearer-term opportunities score higher)
 *    and a liquidity factor (a wider bid/ask spread discounts the score) -- and fails closed
 *    (EXCLUDED_*, no score) on stale data, an abstaining EV, non-positive risk units or invalid
 *    liquidity evidence, rather than silently scoring a questionable candidate.
 *  - `rankEngineOpportunities` ranks a single engine's candidates by that score. "Motor içi"
 *    (within-engine) is enforced structurally: every candidate must share one engine, and mixing
 *    two engines' candidates in one ranking call throws (reusing the same single-scope discipline
 *    ORC-002's `assertSingleEngineScope` already established for ensemble weighting).
 *  - "Farklı varlık PnL'leri doğrudan puanla karıştırılmaz" (different assets' PnL are never mixed
 *    directly into a score) is enforced two ways: `scoreOpportunity`'s signature takes exactly one
 *    candidate and returns exactly one score -- there is no aggregation step through which two
 *    instruments' expectedNetMinor could be summed into one blended figure -- and
 *    `assertNoDuplicateInstruments` rejects a duplicate instrumentId in one ranking batch, the same
 *    double-counting failure mode ORC-001's `assertNoCrossEngineMixing` already guards against at
 *    the score-envelope layer.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation.
 */

import type { EngineId } from './orchestrator-score-contract.ts'
import { riskBudgetEngines } from './risk-budget.ts'

function isValidEngine(x: unknown): x is EngineId {
  return typeof x === 'string' && (riskBudgetEngines as readonly string[]).includes(x)
}

export interface OpportunityEvSummary {
  /** From V6-PRB-003's EVResult (or an engine's own equivalent summary) -- never recomputed here. */
  status: 'READY' | 'ABSTAIN_INSUFFICIENT_OUTCOMES'
  expectedNetMinor: number | null
}

export interface OpportunityLiquidity {
  avgDailyVolume: number
  bidAskSpreadBps: number
}

export interface OpportunityCandidate {
  engine: EngineId
  instrumentId: string
  ev: OpportunityEvSummary
  /** Already-computed risk units this opportunity would consume (RSK-001/003); never recomputed here. */
  riskUnits: number
  horizonDays: number
  liquidity: OpportunityLiquidity
  dataAgeMs: number
  maxDataAgeMs: number
}

export interface OpportunityScoringConfig {
  /** Horizon (days) at which the horizon discount factor equals 0.5; must be > 0. */
  horizonScaleDays: number
  /** Spread (bps) at or above which the liquidity factor floors to 0; must be > 0. */
  maxSpreadBps: number
}

export type OpportunityExclusionReason =
  | 'STALE_DATA'
  | 'ABSTAIN_EV'
  | 'INVALID_RISK_UNITS'
  | 'INVALID_LIQUIDITY'

export interface OpportunityScore {
  engine: EngineId
  instrumentId: string
  status: 'SCORED' | 'EXCLUDED'
  riskAdjustedEv: number | null
  horizonFactor: number | null
  liquidityFactor: number | null
  score: number | null
  reasons: OpportunityExclusionReason[]
}

function validateCandidateShape(candidate: OpportunityCandidate): void {
  if (!isValidEngine(candidate.engine)) throw new Error('invalid engine id')
  if (typeof candidate.instrumentId !== 'string' || candidate.instrumentId.trim().length === 0) {
    throw new Error('invalid instrumentId')
  }
  if (!Number.isFinite(candidate.horizonDays) || candidate.horizonDays < 0) throw new Error('invalid horizonDays')
  if (!Number.isFinite(candidate.dataAgeMs) || candidate.dataAgeMs < 0) throw new Error('invalid dataAgeMs')
  if (!Number.isFinite(candidate.maxDataAgeMs) || candidate.maxDataAgeMs < 0) throw new Error('invalid maxDataAgeMs')
  if (!Number.isFinite(candidate.riskUnits)) throw new Error('invalid riskUnits')
  if (candidate.ev.status !== 'READY' && candidate.ev.status !== 'ABSTAIN_INSUFFICIENT_OUTCOMES') {
    throw new Error('invalid ev status')
  }
  if (candidate.ev.expectedNetMinor !== null && !Number.isFinite(candidate.ev.expectedNetMinor)) {
    throw new Error('invalid ev.expectedNetMinor')
  }
  if (!Number.isFinite(candidate.liquidity.avgDailyVolume) || !Number.isFinite(candidate.liquidity.bidAskSpreadBps)) {
    throw new Error('invalid liquidity')
  }
}

function validateConfig(config: OpportunityScoringConfig): void {
  if (!Number.isFinite(config.horizonScaleDays) || config.horizonScaleDays <= 0) throw new Error('invalid horizonScaleDays')
  if (!Number.isFinite(config.maxSpreadBps) || config.maxSpreadBps <= 0) throw new Error('invalid maxSpreadBps')
}

/**
 * Scores exactly one instrument's already-computed EV, discounted by horizon and liquidity. Never
 * reads or combines another candidate's data -- there is no array input here, by construction,
 * which is the structural half of "farklı varlık PnL'leri doğrudan puanla karıştırılmaz".
 */
export function scoreOpportunity(candidate: OpportunityCandidate, config: OpportunityScoringConfig): OpportunityScore {
  validateCandidateShape(candidate)
  validateConfig(config)

  const reasons: OpportunityExclusionReason[] = []
  if (candidate.dataAgeMs > candidate.maxDataAgeMs) reasons.push('STALE_DATA')
  if (candidate.ev.status === 'ABSTAIN_INSUFFICIENT_OUTCOMES' || candidate.ev.expectedNetMinor === null) reasons.push('ABSTAIN_EV')
  if (candidate.riskUnits <= 0) reasons.push('INVALID_RISK_UNITS')
  if (candidate.liquidity.avgDailyVolume <= 0 || candidate.liquidity.bidAskSpreadBps < 0) reasons.push('INVALID_LIQUIDITY')

  if (reasons.length > 0) {
    return {
      engine: candidate.engine, instrumentId: candidate.instrumentId, status: 'EXCLUDED',
      riskAdjustedEv: null, horizonFactor: null, liquidityFactor: null, score: null, reasons,
    }
  }

  const riskAdjustedEv = (candidate.ev.expectedNetMinor as number) / candidate.riskUnits
  const horizonFactor = config.horizonScaleDays / (config.horizonScaleDays + candidate.horizonDays)
  const liquidityFactor = Math.max(0, Math.min(1, 1 - candidate.liquidity.bidAskSpreadBps / config.maxSpreadBps))
  const score = riskAdjustedEv * horizonFactor * liquidityFactor

  return {
    engine: candidate.engine, instrumentId: candidate.instrumentId, status: 'SCORED',
    riskAdjustedEv, horizonFactor, liquidityFactor, score, reasons: [],
  }
}

/**
 * Rejects a duplicate instrumentId within one ranking batch -- the same double-counting failure
 * mode ORC-001's `assertNoCrossEngineMixing` guards against at the score-envelope layer, applied
 * here at the opportunity layer: a duplicate can only mean the same instrument's EV was counted
 * twice toward the ranked set.
 */
export function assertNoDuplicateInstruments(candidates: readonly OpportunityCandidate[]): void {
  const seen = new Set<string>()
  for (const c of candidates) {
    const key = `${c.engine}:${c.instrumentId}`
    if (seen.has(key)) throw new Error(`duplicate instrument in opportunity batch (double counting): ${key}`)
    seen.add(key)
  }
}

/**
 * Ranks one engine's opportunity candidates by score, descending; excluded candidates are appended
 * after all scored ones, in their original order, each carrying its exclusion reasons. "Motor içi"
 * is enforced structurally: every candidate must share the same engine as the first, or this
 * throws -- mixing engines here would itself be the "veri karışımı" the phase acceptance forbids.
 */
export function rankEngineOpportunities(
  candidates: readonly OpportunityCandidate[],
  config: OpportunityScoringConfig
): OpportunityScore[] {
  if (!Array.isArray(candidates) || candidates.length === 0) throw new Error('invalid candidates list')
  const engine = candidates[0].engine
  for (const c of candidates) {
    if (!isValidEngine(c.engine)) throw new Error('invalid engine id')
    if (c.engine !== engine) throw new Error(`rankEngineOpportunities received candidates from more than one engine: ${engine}, ${c.engine}`)
  }
  assertNoDuplicateInstruments(candidates)

  const scored = candidates.map(c => scoreOpportunity(c, config))
  const ranked = scored.filter(s => s.status === 'SCORED').sort((a, b) => (b.score as number) - (a.score as number))
  const excluded = scored.filter(s => s.status === 'EXCLUDED')
  return [...ranked, ...excluded]
}
