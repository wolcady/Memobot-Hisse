/**
 * V6-ORC-004 — Engine isolation and the one sanctioned central account veto (Phase 19, V6-ORC).
 *
 * Master Plan V1.1 p.38: "Aynı hisse üzerinde US sinyali opsiyonun kararı değil; bir motor
 * başarısızsa diğerleri etkilenmez; merkezi hesap risk veto." (A US signal on the same underlying
 * is not the options engine's decision; if one engine fails, the others are not affected; central
 * account-level risk veto.) Phase acceptance (unchanged from ORC-001..003): "Veto önceliği ve
 * deterministik fallback; veri karışımı ve double counting 0."
 *
 * This task adds the three concrete, testable mechanisms the plan line names, each composed only
 * from already-accepted contracts -- no scoring, EV, regime, weighting or risk-budget math is
 * recomputed here:
 *
 *  - `assertNoCrossEngineSignalCoupling` makes "a US_EQUITY signal is not the US_OPTIONS decision"
 *    a concrete, checkable property: a per-engine decision record for an underlying may only ever
 *    declare itself as its own signal source. This generalizes ORC-001's
 *    `assertNoCrossEngineMixing` (which catches an identical envelope counted twice) to the
 *    different failure mode ORC-004 targets: one engine's decision silently *consuming* another
 *    engine's signal for the same underlying, which is coupling, not duplication.
 *  - `evaluateEnginesIndependently` is "if one engine fails, the others are not affected" made
 *    literal: it runs each engine's already-built evaluation callback in its own failure boundary,
 *    so a thrown error or invalid result from one engine's pipeline can never stop, skip or corrupt
 *    another engine's evaluation in the same batch.
 *  - `applyCentralAccountRiskVeto` is the one sanctioned point of cross-engine coupling: it reads a
 *    single, already-computed RSK-001 `RiskBudgetSnapshot` (risk-budget.ts; US_EQUITY and
 *    US_OPTIONS intentionally share one capital/risk pool there, BIST's pool is independent) and
 *    overrides an engine's own ENTER decision to NO_TRADE when that pool is BLOCKED or that
 *    engine's own available capital/risk has run out -- never by reading another engine's score,
 *    signal or decision, only the one shared account-level budget row every engine already has.
 *
 * None of this performs or wires a runtime veto, order, broker call or activation; it is the same
 * pure-contract pattern as ORC-001..003, exercised with focused unit tests only.
 */

import type { EngineId } from './orchestrator-score-contract.ts'
import { riskBudgetEngines } from './risk-budget.ts'
import type { RiskBudgetSnapshot } from './risk-budget.ts'

function isValidEngine(x: unknown): x is EngineId {
  return typeof x === 'string' && (riskBudgetEngines as readonly string[]).includes(x)
}

// --- "Aynı hisse üzerinde US sinyali opsiyonun kararı değil" -------------------------------------

export interface EngineDecisionSignalRecord {
  engine: EngineId
  underlying: string
  /**
   * Which engine(s) this decision's signal was actually derived from. A clean, isolated decision
   * always lists only its own engine (or is left empty, meaning "no other engine consulted").
   * Listing any other engine here is exactly the coupling the plan line forbids, whatever the
   * underlying -- the "same hisse" case is simply the sharpest instance of it.
   */
  derivedFromEngines: EngineId[]
}

/**
 * Rejects any decision record whose signal provenance names an engine other than itself. This is
 * engine-pair-agnostic by design (BIST/US_EQUITY/US_OPTIONS alike): the plan's named failure mode
 * is US_EQUITY leaking into a US_OPTIONS decision for the same underlying, but any cross-engine
 * signal dependency is the same "veri karışımı" the phase acceptance already forbids at the score
 * layer (ORC-001) -- this only extends the same zero-tolerance rule to the decision layer.
 */
export function assertNoCrossEngineSignalCoupling(records: readonly EngineDecisionSignalRecord[]): void {
  for (const record of records) {
    if (!isValidEngine(record.engine)) throw new Error('invalid engine id')
    if (typeof record.underlying !== 'string' || record.underlying.trim().length === 0) {
      throw new Error('invalid underlying')
    }
    if (!Array.isArray(record.derivedFromEngines)) throw new Error('invalid derivedFromEngines')
    for (const source of record.derivedFromEngines) {
      if (!isValidEngine(source)) throw new Error('invalid derivedFromEngines entry')
      if (source !== record.engine) {
        throw new Error(
          `cross-engine signal coupling detected: ${record.engine} decision for ${record.underlying} ` +
          `was derived from ${source}'s signal`
        )
      }
    }
  }
}

// --- "bir motor başarısızsa diğerleri etkilenmez" ------------------------------------------------

export type EngineEvaluationOutcome<T> =
  | { status: 'OK'; engine: EngineId; result: T }
  | { status: 'ENGINE_FAILED'; engine: EngineId; reason: string }

/**
 * Evaluates every engine's already-built evaluation callback inside its own failure boundary. A
 * thrown error (or a callback that returns a rejected promise's synchronous twin -- this function
 * is intentionally synchronous, matching every other pure contract in this phase) in one engine's
 * callback is caught and recorded as that engine's own ENGINE_FAILED outcome; it never prevents,
 * skips or alters evaluation of any other engine in the same call. Engines are deduplicated and
 * validated up front so a caller bug (duplicate or unknown engine id) fails closed before any
 * evaluation runs, rather than silently evaluating a malformed batch.
 */
export function evaluateEnginesIndependently<T>(
  engines: readonly EngineId[],
  evaluate: (engine: EngineId) => T
): EngineEvaluationOutcome<T>[] {
  if (!Array.isArray(engines) || engines.length === 0) throw new Error('invalid engines list')
  const seen = new Set<EngineId>()
  for (const engine of engines) {
    if (!isValidEngine(engine)) throw new Error('invalid engine id')
    if (seen.has(engine)) throw new Error(`duplicate engine in batch: ${engine}`)
    seen.add(engine)
  }
  return engines.map((engine): EngineEvaluationOutcome<T> => {
    try {
      return { status: 'OK', engine, result: evaluate(engine) }
    } catch (err) {
      return { status: 'ENGINE_FAILED', engine, reason: err instanceof Error ? err.message : String(err) }
    }
  })
}

// --- "merkezi hesap risk veto" -------------------------------------------------------------------

export interface CentralVetoableDecision {
  engine: EngineId
  action: 'ENTER' | 'NO_TRADE'
}

export type CentralAccountVetoResult<T extends CentralVetoableDecision> =
  | (T & { centralVetoApplied: false })
  | (Omit<T, 'action'> & { action: 'NO_TRADE'; centralVetoApplied: true; centralVetoReasons: string[] })

/**
 * Applies the one sanctioned cross-engine coupling point: a single, already-computed RSK-001
 * account-level budget snapshot. This never reads another engine's score, signal or decision --
 * only the calling engine's own row in the one shared snapshot -- so it cannot reintroduce the
 * signal coupling `assertNoCrossEngineSignalCoupling` forbids. An ENTER decision is downgraded to
 * NO_TRADE when the snapshot is BLOCKED outright, when the engine has no row in it (evidence
 * missing), or when its own available capital or risk is null/non-positive; an already-NO_TRADE
 * decision passes through unchanged (never upgraded to ENTER by this function). This composes with
 * ORC-003's `evaluateVetoPriorityDecision` (which already applies RSK-006 guard + RSK-001 budget
 * for US_EQUITY/US_OPTIONS via `crossEngineNewRiskGate`) rather than replacing it: this function is
 * the generic, engine-agnostic form usable by any per-engine decision shape, including BIST's
 * recommendation-only path which `crossEngineNewRiskGate` does not cover.
 */
export function applyCentralAccountRiskVeto<T extends CentralVetoableDecision>(
  decision: T,
  snapshot: RiskBudgetSnapshot
): CentralAccountVetoResult<T> {
  if (!isValidEngine(decision.engine)) throw new Error('invalid engine id')
  if (decision.action !== 'ENTER' && decision.action !== 'NO_TRADE') throw new Error('invalid action')

  if (decision.action === 'NO_TRADE') {
    return { ...decision, centralVetoApplied: false } as CentralAccountVetoResult<T>
  }

  const reasons: string[] = []
  if (snapshot.status === 'BLOCKED') reasons.push(...snapshot.reasons)
  const engineRow = snapshot.engines.find(row => row.engine === decision.engine)
  if (!engineRow) {
    reasons.push('CENTRAL_BUDGET_EVIDENCE_MISSING_FOR_ENGINE')
  } else {
    if (engineRow.availableCapital === null || engineRow.availableCapital <= 0) reasons.push('CENTRAL_CAPITAL_EXHAUSTED')
    if (engineRow.availableRisk === null || engineRow.availableRisk <= 0) reasons.push('CENTRAL_RISK_BUDGET_EXHAUSTED')
  }

  if (reasons.length > 0) {
    const { action: _action, ...rest } = decision
    return { ...rest, action: 'NO_TRADE', centralVetoApplied: true, centralVetoReasons: [...new Set(reasons)] } as CentralAccountVetoResult<T>
  }
  return { ...decision, centralVetoApplied: false } as CentralAccountVetoResult<T>
}
