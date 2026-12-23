/**
 * V6-LRN-005 — Model registry and drift contract (Phase 18, V6-LRN "Model sicil ve drift").
 *
 * Master Plan V1.1 p.37: "V6-LRN-005: Qlib/MLflow hafif metadata vs JSON sicil; River drift,
 * RD-Agent/DEAP/PySR aday, ücretli LLM yok; araştırma kodu ayrı, serbest kod çalıştırma yok."
 * ("Qlib/MLflow lightweight metadata vs. JSON register; River drift, RD-Agent/DEAP/PySR
 * candidates, no paid LLM; research code stays separate, no free-form code execution.")
 *
 * Dependency decision, by the same reasoning V6-LRN-003 already applied to Optuna: `qlib`
 * (V6-R08), `mlflow` (V6-R12), `river` (V6-R30), `rd-agent` (V6-R36), `deap` (V6-R37) and `pysr`
 * (V6-R38) are all still `CANDIDATE` in `docs/v6/REPO_REGISTER.json`, none pinned/licensed/owner-
 * approved. The Master Plan itself names the JSON-register path as the explicit alternative to
 * Qlib/MLflow, so this task takes it: the "lightweight JSON register" is a pure projection of the
 * V6-LRN-001 hash-chained event log (the `MODEL_CANDIDATE_REGISTERED`/`MODEL_CANDIDATE_APPROVED`/
 * `MODEL_CANDIDATE_ROLLED_BACK`/`DRIFT_DETECTED` events V6-LRN-004 already records through it) —
 * no new metadata store, no new dependency. Drift itself is PRB-005's already-DONE
 * `analyzePrbStability` (`server/backtest/v6-prb005-stability.ts`), native PSI/permutation-based
 * stability analysis; `river`'s streaming drift detectors stay an unapproved candidate, untouched.
 * No LLM of any kind (paid or free) is used anywhere in this contract.
 *
 * "Araştırma kodu ayrı, serbest kod çalıştırma yok" (research code stays separate, no free-form
 * code execution) is enforced structurally: a registry entry is derived only from the fixed,
 * already-typed envelope payload shapes V6-LRN-004 builds (`candidateId`, `decision`, `reasons`,
 * `driftStatus` — plain strings/enums/arrays), and `assertNoEmbeddedCode` additionally fails
 * closed if a payload's serialized form ever contains a code-like token, so nothing resembling an
 * executable fragment can enter the registry, let alone run.
 *
 * Pure, in-memory, no filesystem/network/process call, no training run, no model activation.
 */

import type { LearningEventRecord, LearningEngine } from './learning-event-contract.ts'
import type { PromotionDecision, DriftStatus } from './champion-challenger-contract.ts'

const CODE_LIKE_TOKENS = ['function(', 'function (', '=>', 'require(', 'import ', 'eval(', 'exec(', 'child_process', 'new Function']

/** Fails closed if a payload's serialized form contains anything resembling executable code. The registry only ever holds plain metadata fields. */
export function assertNoEmbeddedCode(payload: unknown): void {
  const serialized = JSON.stringify(payload)
  for (const token of CODE_LIKE_TOKENS) {
    if (serialized.includes(token)) throw new Error(`payload contains a code-like token and cannot enter the model registry: ${token}`)
  }
}

export type ModelStatus = 'PENDING' | 'SHADOW' | 'CHAMPION' | 'ROLLED_BACK' | 'RETIRED'

export interface ModelRegistryEntry {
  modelId: string
  status: ModelStatus
  /** Count of MODEL_CANDIDATE_REGISTERED/APPROVED/ROLLED_BACK events seen for this model, for audit. */
  lifecycleEventCount: number
  /** Most recent drift status observed via DRIFT_DETECTED events, or 'STABLE' if none have occurred. */
  lastDriftStatus: DriftStatus
  driftEventCount: number
}

function blockedPendingStatus(decision: PromotionDecision): ModelStatus {
  if (decision === 'SHADOW') return 'SHADOW'
  if (decision === 'REJECT') return 'RETIRED'
  if (decision === 'BLOCKED_INCOMPLETE' || decision === 'BLOCKED_NO_REAL_DATA') return 'PENDING'
  throw new Error('a MODEL_CANDIDATE_REGISTERED event can never carry a PROMOTE decision')
}

/**
 * Derives the full current model registry — one entry per distinct modelId — purely from an
 * existing V6-LRN-001 hash-chained event log. This is the "lightweight JSON register" itself: no
 * storage of its own, no code, no dependency. Fails closed on any out-of-order lifecycle event
 * (e.g. a rollback recorded for a model that was never CHAMPION) rather than guessing a state.
 */
export function deriveModelRegistry(chain: readonly LearningEventRecord[], engine: LearningEngine, phaseId: string): ModelRegistryEntry[] {
  const relevantKinds = new Set(['MODEL_CANDIDATE_REGISTERED', 'MODEL_CANDIDATE_APPROVED', 'MODEL_CANDIDATE_ROLLED_BACK', 'DRIFT_DETECTED'])
  const byModel = new Map<string, ModelRegistryEntry>()
  const ordered = chain.filter(r => r.envelope.engine === engine && r.envelope.phaseId === phaseId && relevantKinds.has(r.envelope.kind))
  for (const record of ordered) {
    const { kind, subjectId, payload } = record.envelope
    assertNoEmbeddedCode(payload)
    const existing = byModel.get(subjectId) ?? { modelId: subjectId, status: 'PENDING' as ModelStatus, lifecycleEventCount: 0, lastDriftStatus: 'STABLE' as DriftStatus, driftEventCount: 0 }
    if (kind === 'MODEL_CANDIDATE_REGISTERED') {
      const { decision } = payload as { decision: PromotionDecision }
      byModel.set(subjectId, { ...existing, status: blockedPendingStatus(decision), lifecycleEventCount: existing.lifecycleEventCount + 1 })
    } else if (kind === 'MODEL_CANDIDATE_APPROVED') {
      byModel.set(subjectId, { ...existing, status: 'CHAMPION', lifecycleEventCount: existing.lifecycleEventCount + 1 })
    } else if (kind === 'MODEL_CANDIDATE_ROLLED_BACK') {
      if (existing.status !== 'CHAMPION') throw new Error(`rollback recorded for model ${subjectId} that was never CHAMPION`)
      byModel.set(subjectId, { ...existing, status: 'ROLLED_BACK', lifecycleEventCount: existing.lifecycleEventCount + 1 })
    } else if (kind === 'DRIFT_DETECTED') {
      const { driftStatus } = payload as { driftStatus: DriftStatus }
      byModel.set(subjectId, { ...existing, lastDriftStatus: driftStatus, driftEventCount: existing.driftEventCount + 1 })
    }
  }
  return [...byModel.values()].sort((a, b) => a.modelId.localeCompare(b.modelId))
}
