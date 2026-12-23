/**
 * V6-ORC-003 — Veto priority decision contract (Phase 19, V6-ORC).
 *
 * Master Plan V1.1 p.38: "Önce hard veri/risk vetosu, sonra kalibre olasılık/EV, portföy
 * uygunluğu, eylem; confidence ve no-trade gerekçesi." (First hard data/risk veto, then calibrated
 * probability/EV, portfolio suitability, action; confidence and no-trade rationale.) Phase
 * acceptance: "Veto önceliği ve deterministik fallback; veri karışımı ve double counting 0."
 *
 * V6-XPH-0041 (HIGH, blocking, targets this task) reads: "ORC-003 applies RSK-006 guard (risk-data
 * gap, kill switch, daily loss latch, drift, reconciliation) and RSK-001 budgets as hard vetoes
 * before probability/EV and sizing; RSK-005 Kelly stays research-only unless separately approved;
 * EXE-002/003/004 regressions prove persisted latch/kill/mismatch records, shared US pool and
 * broker-unknown no-new-risk on the real PAPER path; V5 limits never raised."
 *
 * This module delivers the BUILDABLE half of that acceptance only: the veto-priority ORDERING
 * logic (hard veto -> EV -> portfolio fit -> action), composed entirely from already-accepted pure
 * contracts --
 *   - `evaluateHardVeto` applies RSK-006's guard mode (`risk-guard.ts` `evaluateRiskGuard`) for
 *     BIST (recommendation-only; no shared-pool budget/exposure concern there), and for
 *     US_EQUITY/US_OPTIONS reuses V6-EXE-004's `crossEngineNewRiskGate` UNCHANGED, which already
 *     composes RSK-006 guard + RSK-001 shared budget + RSK-003 combined exposure into one
 *     fail-closed ALLOW/NO_NEW_RISK verdict. No risk logic is recomputed or duplicated here.
 *   - `evaluateCalibratedEv` and `evaluatePortfolioFit` are small, pure, deterministic steps that
 *     only read already-computed summaries (an EV summary shaped like V6-PRB-003's EVResult, and
 *     an ORC-002 correlation-adjusted-weight suitability check) -- they do not compute a score, EV
 *     or weight themselves.
 *   - `evaluateVetoPriorityDecision` sequences all of the above in the exact Master Plan order,
 *     fails closed (NO_TRADE) the instant any step is not a clean ALLOW/READY/SUITABLE -- so a
 *     missing or invalid input can never silently fall through to ENTER -- and this is the
 *     deterministic fallback the phase acceptance requires.
 *
 * What this module explicitly does NOT do, and what therefore remains open: it is never called
 * from any runtime, order, decision or account path; it performs no broker call, no persistence of
 * guard/latch/kill-switch records, and no "real PAPER path" regression. That is the runtime
 * hard-veto *integration* XPH-0041 also asks for, and it requires real broker/account access this
 * sandboxed session has never had (the same, already-documented limitation behind V6-XPH-0008).
 * V6-XPH-0041 therefore stays OPEN and unresolved after this task -- it is not closed, deferred or
 * waived -- and no runtime wiring, order or activation change is made here. RSK-005 Kelly sizing is
 * untouched and not consulted; confidence below is a transparent, deterministic function of the
 * EV summary alone, never a Kelly fraction.
 */

import type { EngineId } from './orchestrator-score-contract.ts'
import type { GuardResult } from './risk-guard.ts'
import { crossEngineNewRiskGate } from './option-single-leg-lifecycle.ts'
import type { CrossEngineGateInput } from './option-single-leg-lifecycle.ts'
import type { EnsembleEvSummary } from './ensemble-weighting-contract.ts'

// --- Step 1: hard data/risk veto (RSK-006 + RSK-001, via the existing EXE-004 gate for US engines) --

export type HardVetoVerdict = 'ALLOW' | 'NO_NEW_RISK' | 'HALT'

export type HardVetoInput =
  | { engine: 'BIST'; guard: GuardResult }
  | { engine: 'US_EQUITY' | 'US_OPTIONS'; crossEngineGate: CrossEngineGateInput }

export interface HardVetoResult {
  verdict: HardVetoVerdict
  reasons: string[]
}

/**
 * BIST is recommendation-only (no orders, no shared-pool budget/exposure concern), so its hard
 * veto is the RSK-006 guard mode alone. US_EQUITY/US_OPTIONS reuse `crossEngineNewRiskGate`
 * unmodified, which already composes guard + budget + exposure; this function does not
 * re-implement any part of that composition.
 */
export function evaluateHardVeto(input: HardVetoInput): HardVetoResult {
  if (input.engine === 'BIST') {
    const engineGuard = input.guard.engines.find(row => row.engine === 'BIST')
    if (!engineGuard) return { verdict: 'HALT', reasons: ['GUARD_EVIDENCE_MISSING_FOR_ENGINE'] }
    if (engineGuard.mode === 'HALT') return { verdict: 'HALT', reasons: engineGuard.reasons.length ? engineGuard.reasons : ['GUARD_HALT'] }
    return engineGuard.mode === 'ALLOW'
      ? { verdict: 'ALLOW', reasons: [] }
      : { verdict: 'NO_NEW_RISK', reasons: engineGuard.reasons.length ? engineGuard.reasons : ['GUARD_NO_NEW_RISK'] }
  }
  const engineGuard = input.crossEngineGate.guard.engines.find(row => row.engine === input.engine)
  if (!engineGuard) return { verdict: 'HALT', reasons: ['GUARD_EVIDENCE_MISSING_FOR_ENGINE'] }
  if (engineGuard.mode === 'HALT') return { verdict: 'HALT', reasons: engineGuard.reasons.length ? engineGuard.reasons : ['GUARD_HALT'] }
  const gate = crossEngineNewRiskGate(input.crossEngineGate)
  return gate.status === 'ALLOW' ? { verdict: 'ALLOW', reasons: [] } : { verdict: 'NO_NEW_RISK', reasons: gate.reasons }
}

// --- Step 2: calibrated probability/EV (reads an already-computed EV summary only) ------------

export type EvDecision = 'READY_POSITIVE' | 'READY_NONPOSITIVE' | 'ABSTAIN'

export function evaluateCalibratedEv(ev: EnsembleEvSummary): EvDecision {
  if (ev.status === 'ABSTAIN_INSUFFICIENT_OUTCOMES') {
    if (ev.expectedNetMinor !== null) throw new Error('invalid EV summary: abstain status must carry a null expectedNetMinor')
    return 'ABSTAIN'
  }
  if (ev.expectedNetMinor === null || !Number.isFinite(ev.expectedNetMinor)) throw new Error('invalid EV summary')
  return ev.expectedNetMinor > 0 ? 'READY_POSITIVE' : 'READY_NONPOSITIVE'
}

// --- Step 3: portfolio suitability (reads an already-computed ORC-002 correlation-adjusted weight) --

export interface PortfolioFitInput {
  strategyId: string
  correlationAdjustedWeight: number
  minSuitableWeight: number
}

export type PortfolioFitVerdict = 'SUITABLE' | 'UNSUITABLE'
export interface PortfolioFitResult { verdict: PortfolioFitVerdict; reasons: string[] }

export function evaluatePortfolioFit(input: PortfolioFitInput): PortfolioFitResult {
  if (!Number.isFinite(input.correlationAdjustedWeight) || input.correlationAdjustedWeight < 0) throw new Error('invalid correlationAdjustedWeight')
  if (!Number.isFinite(input.minSuitableWeight) || input.minSuitableWeight < 0) throw new Error('invalid minSuitableWeight')
  return input.correlationAdjustedWeight >= input.minSuitableWeight
    ? { verdict: 'SUITABLE', reasons: [] }
    : { verdict: 'UNSUITABLE', reasons: ['CORRELATION_ADJUSTED_WEIGHT_BELOW_MINIMUM'] }
}

// --- Step 4: action, confidence, no-trade rationale --------------------------------------------

export type OrcAction = 'ENTER' | 'NO_TRADE'

export interface VetoPriorityDecisionInput {
  engine: EngineId
  hardVeto: HardVetoInput
  ev: EnsembleEvSummary
  portfolioFit: PortfolioFitInput
  /** The expectedNetMinor magnitude that saturates confidence to 1.0; caller-supplied, never a hidden constant. */
  confidenceScaleMinor: number
}

export interface VetoPriorityDecisionResult {
  action: OrcAction
  /** 0 whenever action is NO_TRADE; otherwise expectedNetMinor / confidenceScaleMinor, clamped to [0,1]. */
  confidence: number
  noTradeReason: string[] | null
  hardVeto: HardVetoResult
  evDecision: EvDecision
  portfolioFit: PortfolioFitResult
}

const NOT_EVALUATED_HARD_VETO: PortfolioFitResult = { verdict: 'UNSUITABLE', reasons: ['NOT_EVALUATED_HARD_VETO_FIRST'] }
const NOT_EVALUATED_EV: PortfolioFitResult = { verdict: 'UNSUITABLE', reasons: ['NOT_EVALUATED_EV_FIRST'] }

/**
 * Sequences the Master Plan's exact veto priority -- hard data/risk veto, then calibrated
 * probability/EV, then portfolio suitability, then action -- and fails closed (NO_TRADE, 0
 * confidence) the instant any step is not a clean ALLOW/READY_POSITIVE/SUITABLE. This is the
 * "deterministik fallback" the phase acceptance requires: a missing or invalid upstream input can
 * never silently resolve to ENTER. "engine" must match engine identity consistently across the
 * hard-veto input and the caller-supplied EV/portfolio-fit summaries; this function does not
 * cross-check that itself since those summaries do not carry an engine field -- callers must only
 * ever assemble this input from same-engine components.
 */
export function evaluateVetoPriorityDecision(input: VetoPriorityDecisionInput): VetoPriorityDecisionResult {
  const hardVeto = evaluateHardVeto(input.hardVeto)
  if (hardVeto.verdict !== 'ALLOW') {
    return {
      action: 'NO_TRADE',
      confidence: 0,
      noTradeReason: hardVeto.reasons.length ? hardVeto.reasons : [`HARD_VETO_${hardVeto.verdict}`],
      hardVeto,
      evDecision: 'ABSTAIN',
      portfolioFit: NOT_EVALUATED_HARD_VETO,
    }
  }

  const evDecision = evaluateCalibratedEv(input.ev)
  if (evDecision !== 'READY_POSITIVE') {
    return {
      action: 'NO_TRADE',
      confidence: 0,
      noTradeReason: [evDecision === 'ABSTAIN' ? 'EV_ABSTAIN_INSUFFICIENT_OUTCOMES' : 'EV_NOT_POSITIVE'],
      hardVeto,
      evDecision,
      portfolioFit: NOT_EVALUATED_EV,
    }
  }

  const portfolioFit = evaluatePortfolioFit(input.portfolioFit)
  if (portfolioFit.verdict !== 'SUITABLE') {
    return { action: 'NO_TRADE', confidence: 0, noTradeReason: portfolioFit.reasons, hardVeto, evDecision, portfolioFit }
  }

  if (!Number.isFinite(input.confidenceScaleMinor) || input.confidenceScaleMinor <= 0) throw new Error('invalid confidenceScaleMinor')
  const evMinor = input.ev.expectedNetMinor as number
  const confidence = Math.min(1, evMinor / input.confidenceScaleMinor)
  return { action: 'ENTER', confidence, noTradeReason: null, hardVeto, evDecision, portfolioFit }
}
