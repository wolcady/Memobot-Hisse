/**
 * V6-ORC-006 — Decision trail and audit replay (Phase 19, V6-ORC). Final task of the phase.
 *
 * Master Plan V1.1 p.38: "Karar izleri, feature/model SHA, ağırlık, veto, model sürümü, kullanıcı
 * ayarı ve fallback; audit replay." (Decision trails: feature/model SHA, weight, veto, model
 * version, user setting and fallback; audit replay.) Phase acceptance (unchanged across
 * ORC-001..005): "Veto önceliği ve deterministik fallback; veri karışımı ve double counting 0."
 *
 * This is the capstone task of V6-ORC: every field the plan line names is already produced by an
 * already-accepted ORC-001..005 contract --
 *   - feature/model SHA and strategy weights: ORC-001's EngineScoreEnvelope (modelSha,
 *     strategyWeights)
 *   - veto verdict: ORC-003's evaluateVetoPriorityDecision / ORC-004's applyCentralAccountRiskVeto
 *   - model version / user setting: caller-supplied identity strings, packaged (never computed)
 *   - fallback: ORC-003's deterministic NO_TRADE fallback path
 * `buildDecisionTrailRecord` only packages and validates these already-computed fields into one
 * immutable record per decision -- it never computes a score, EV, weight or veto itself.
 * `assertFallbackDisciplineHolds` makes "deterministik fallback" concrete and testable: an ENTER
 * action can never coexist with an applied fallback (a fallback is by construction the
 * deterministic NO_TRADE path), and a fallback must always carry a non-empty reason -- never a
 * silent, unexplained override.
 * `compareDecisionTrailProvenance` is the "audit replay" primitive: given a stored trail and a
 * freshly re-derived set of identity hashes (feature/model/user-setting SHA, recomputed from the
 * same historical inputs by whatever external process does that replay), it reports exactly which
 * identities still match and which drifted -- it never re-executes the original scoring, weighting
 * or veto logic, which is out of scope for a pure, offline contract.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation.
 */

import type { EngineId, EngineStrategyWeight } from './orchestrator-score-contract.ts'
import { riskBudgetEngines } from './risk-budget.ts'

function isValidEngine(x: unknown): x is EngineId {
  return typeof x === 'string' && (riskBudgetEngines as readonly string[]).includes(x)
}

function nonEmptyString(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0
}

export type DecisionVetoVerdict = 'ALLOW' | 'NO_NEW_RISK' | 'HALT' | 'NOT_EVALUATED'
export type DecisionAction = 'ENTER' | 'NO_TRADE'

export interface DecisionTrailRecord {
  engine: EngineId
  instrumentId: string
  /** ISO-8601 timestamp the decision was made at. */
  decisionAt: string
  /** Identity (hash/SHA) of the feature snapshot the decision was computed from. */
  featureSha: string
  /** The exact model commit/artifact SHA that produced the score, or null if untracked (ORC-001's EngineScoreEnvelope.modelSha convention). */
  modelSha: string | null
  modelVersion: string
  strategyWeights: EngineStrategyWeight[]
  vetoVerdict: DecisionVetoVerdict
  action: DecisionAction
  fallbackApplied: boolean
  fallbackReason: string | null
  /** Identity (hash/SHA) of the user-configurable settings/flags active at decision time. */
  userSettingsSha: string
  reasons: string[]
}

export interface DecisionTrailInput {
  engine: EngineId
  instrumentId: string
  decisionAt: string
  featureSha: string
  modelSha?: string | null
  modelVersion: string
  strategyWeights: EngineStrategyWeight[]
  vetoVerdict: DecisionVetoVerdict
  action: DecisionAction
  fallbackApplied: boolean
  fallbackReason?: string | null
  userSettingsSha: string
  reasons?: string[]
}

/**
 * Packages one decision's already-computed provenance into an immutable trail record. Pure
 * validation only -- never computes a score, EV, weight or veto; the caller owns all of that.
 */
export function buildDecisionTrailRecord(input: DecisionTrailInput): DecisionTrailRecord {
  if (!isValidEngine(input.engine)) throw new Error('invalid engine id')
  if (!nonEmptyString(input.instrumentId)) throw new Error('invalid instrumentId')
  if (typeof input.decisionAt !== 'string' || Number.isNaN(Date.parse(input.decisionAt))) throw new Error('invalid decisionAt')
  if (!nonEmptyString(input.featureSha)) throw new Error('invalid featureSha')
  if (input.modelSha !== undefined && input.modelSha !== null && typeof input.modelSha !== 'string') throw new Error('invalid modelSha')
  if (!nonEmptyString(input.modelVersion)) throw new Error('invalid modelVersion')
  if (!Array.isArray(input.strategyWeights)) throw new Error('invalid strategyWeights')
  for (const w of input.strategyWeights) {
    if (!nonEmptyString(w.strategyId)) throw new Error('invalid strategyId')
    if (!Number.isFinite(w.weight)) throw new Error('invalid strategy weight')
  }
  const validVerdicts: readonly DecisionVetoVerdict[] = ['ALLOW', 'NO_NEW_RISK', 'HALT', 'NOT_EVALUATED']
  if (!validVerdicts.includes(input.vetoVerdict)) throw new Error('invalid vetoVerdict')
  if (input.action !== 'ENTER' && input.action !== 'NO_TRADE') throw new Error('invalid action')
  if (typeof input.fallbackApplied !== 'boolean') throw new Error('invalid fallbackApplied')
  if (input.fallbackReason !== undefined && input.fallbackReason !== null && typeof input.fallbackReason !== 'string') {
    throw new Error('invalid fallbackReason')
  }
  if (!nonEmptyString(input.userSettingsSha)) throw new Error('invalid userSettingsSha')
  if (input.reasons !== undefined && !Array.isArray(input.reasons)) throw new Error('invalid reasons')

  const record: DecisionTrailRecord = {
    engine: input.engine,
    instrumentId: input.instrumentId,
    decisionAt: input.decisionAt,
    featureSha: input.featureSha,
    modelSha: input.modelSha ?? null,
    modelVersion: input.modelVersion,
    strategyWeights: input.strategyWeights.map(w => ({ strategyId: w.strategyId, weight: w.weight })),
    vetoVerdict: input.vetoVerdict,
    action: input.action,
    fallbackApplied: input.fallbackApplied,
    fallbackReason: input.fallbackReason ?? null,
    userSettingsSha: input.userSettingsSha,
    reasons: [...(input.reasons ?? [])],
  }
  assertFallbackDisciplineHolds(record)
  return record
}

/**
 * The concrete, testable form of "deterministik fallback": an ENTER action can never coexist with
 * an applied fallback (a fallback is by construction the deterministic NO_TRADE path ORC-003
 * already established), and an applied fallback must always carry a non-empty reason -- never a
 * silent, unexplained override. Also rejects the nonsensical ALLOW+NO_TRADE-without-fallback vs
 * HALT/NO_NEW_RISK+ENTER combinations: a NOT ALLOW veto verdict can never coexist with ENTER.
 */
export function assertFallbackDisciplineHolds(record: DecisionTrailRecord): void {
  if (record.fallbackApplied && record.action !== 'NO_TRADE') {
    throw new Error('fallback discipline violated: fallbackApplied is true but action is not NO_TRADE')
  }
  if (record.fallbackApplied && !nonEmptyString(record.fallbackReason)) {
    throw new Error('fallback discipline violated: fallbackApplied is true but fallbackReason is missing')
  }
  if (!record.fallbackApplied && record.fallbackReason !== null) {
    throw new Error('fallback discipline violated: fallbackReason set without fallbackApplied')
  }
  if (record.action === 'ENTER' && record.vetoVerdict !== 'ALLOW') {
    throw new Error('fallback discipline violated: ENTER action with a non-ALLOW veto verdict')
  }
}

export interface DecisionTrailProvenanceExpectation {
  featureSha: string
  modelSha: string | null
  userSettingsSha: string
}

export interface DecisionTrailReplayResult {
  match: boolean
  mismatches: Array<'featureSha' | 'modelSha' | 'userSettingsSha'>
}

/**
 * The "audit replay" primitive: compares a stored trail's identity fields against a freshly
 * re-derived set of identities (recomputed from the same historical inputs by whatever external
 * process performs the replay). Never re-executes the original scoring/weighting/veto logic --
 * that is out of scope for a pure, offline contract and requires the live engine code this module
 * deliberately does not duplicate.
 */
export function compareDecisionTrailProvenance(
  record: DecisionTrailRecord,
  expected: DecisionTrailProvenanceExpectation
): DecisionTrailReplayResult {
  if (!nonEmptyString(expected.featureSha)) throw new Error('invalid expected featureSha')
  if (expected.modelSha !== null && !nonEmptyString(expected.modelSha)) throw new Error('invalid expected modelSha')
  if (!nonEmptyString(expected.userSettingsSha)) throw new Error('invalid expected userSettingsSha')

  const mismatches: Array<'featureSha' | 'modelSha' | 'userSettingsSha'> = []
  if (record.featureSha !== expected.featureSha) mismatches.push('featureSha')
  if (record.modelSha !== expected.modelSha) mismatches.push('modelSha')
  if (record.userSettingsSha !== expected.userSettingsSha) mismatches.push('userSettingsSha')
  return { match: mismatches.length === 0, mismatches }
}
