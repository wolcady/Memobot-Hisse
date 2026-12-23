/**
 * V6-LRN-006 — Candidate approval and rollback contract (Phase 18, V6-LRN "Aday onay ve rollback").
 *
 * Master Plan V1.1 p.37: "V6-LRN-006: Aday manifest ve açıklama, kullanıcının açık onayı, atomik
 * local activation/rollback; hiçbir model kod/risk/anahtar değiştiremez." ("Candidate manifest and
 * explanation, the user's explicit approval, atomic local activation/rollback; no model may ever
 * change code/risk parameters/keys.")
 *
 * This is the final decision-layer task of Phase 18 (V6-LRN): it gates V6-LRN-004's PROMOTE
 * decision behind one more mandatory step — a human-readable manifest and the owner's own fresh,
 * exactly-scoped, named approval — before a promoted candidate may actually be activated locally,
 * and provides the paired rollback path. It reimplements none of V6-LRN-004/005: `buildCandidateManifest`
 * only summarizes an existing `PromotionResult`/`CandidateMetrics` pair into something a human can
 * read and approve; `activateCandidate` adds the approval gate (same fresh/scoped/named shape as
 * V6-EXE-006's `releaseActivationGate`, V6-LRN-002's `researchExportGate` and V6-LRN-003's
 * `gpuUsageGate`); `rollbackActivation` is a thin, intentionally approval-free wrapper over
 * V6-LRN-004's own `decideRollback` result.
 *
 * Design choice on "kullanıcının açık onayı" (explicit approval) for *both* activation and
 * rollback: approval gates only the risky direction. Activating a candidate — letting it start
 * acting locally — always requires the owner's fresh, named, exactly-scoped approval.
 * Rolling back — reverting to the previous, already-proven-safe champion — does not wait on a
 * fresh approval, because `decideRollback` only ever fires on an already-deterministic safety
 * trigger (high drift, net-EV regression, or a calibration regression) and gating the safety net
 * itself behind a human in the loop would keep a failing candidate live longer, not safer. Every
 * rollback is still fully atomic and attributable to the `RollbackResult` that triggered it.
 *
 * "Hiçbir model kod/risk/anahtar değiştiremez" is enforced structurally: `assertNoCodeRiskOrKeyMutation`
 * fails closed the moment a manifest or activation payload contains any field resembling source
 * code, a risk-gate/limit setting, or a credential/key/secret/token — activation can only ever
 * flip a candidate's own local-activation status, nothing else.
 *
 * "Atomic" here means what it can mean in a pure, in-memory, no-I/O contract: every decision
 * function returns one single complete result or throws — there is no partially-applied state to
 * observe in between, and no caller-visible side effect of any kind.
 *
 * Pure, in-memory, no filesystem/network/process call, no training run, no model activation of a
 * real runtime (this records the *decision* to activate; wiring it to an actual running engine is
 * out of this task's scope and remains gated behind Paper Only / 0 TL / Main-V5-protected exactly
 * as every other LRN task).
 */

import type { LearningEngine } from './learning-event-contract.ts'
import type { OwnerApproval } from './trade-data-privacy.ts'
import type { PromotionDecision, PromotionResult, RollbackResult, CandidateMetrics } from './champion-challenger-contract.ts'

const CANDIDATE_ACTIVATION_SCOPE_PREFIX = 'CANDIDATE_ACTIVATION'

/** The exact approval scope string required to activate this specific candidate — an approval for any other candidate, or a merely similar scope, never matches. */
export function candidateActivationScope(candidateId: string): string {
  return `${CANDIDATE_ACTIVATION_SCOPE_PREFIX}:${candidateId}`
}

const FORBIDDEN_MUTATION_KEYS = ['code', 'script', 'riskgate', 'risklimit', 'apikey', 'apisecret', 'secret', 'credential', 'credentials', 'token', 'privatekey', 'accesskey']

/** Fails closed if a manifest or activation payload contains anything resembling source code, a risk-gate/limit setting, or a credential/key/secret/token. Activation may only ever flip a candidate's own local status. */
export function assertNoCodeRiskOrKeyMutation(payload: unknown): void {
  const serialized = JSON.stringify(payload).toLowerCase()
  for (const key of FORBIDDEN_MUTATION_KEYS) {
    if (serialized.includes(`"${key}"`)) throw new Error(`activation payload may never carry a code/risk/key field: ${key}`)
  }
}

// --- Candidate manifest ---------------------------------------------------------------------------

export interface CandidateMetricsSummary {
  candidateId: string
  brier: number
  logLoss: number
  ece: number
  netEvAfterCosts: number
}

export interface CandidateManifest {
  candidateId: string
  engine: LearningEngine
  promotionDecision: PromotionDecision
  reasons: string[]
  champion: CandidateMetricsSummary
  challenger: CandidateMetricsSummary
}

function summarize(m: CandidateMetrics): CandidateMetricsSummary {
  return { candidateId: m.candidateId, brier: m.brier, logLoss: m.logLoss, ece: m.ece, netEvAfterCosts: m.netEvAfterCosts }
}

/** Builds the human-readable candidate manifest an owner reviews before approving activation. Pure summary of an existing PromotionResult and the champion/challenger metrics that produced it. */
export function buildCandidateManifest(engine: LearningEngine, champion: CandidateMetrics, challenger: CandidateMetrics, promotion: PromotionResult): CandidateManifest {
  const manifest: CandidateManifest = {
    candidateId: challenger.candidateId,
    engine,
    promotionDecision: promotion.decision,
    reasons: promotion.reasons,
    champion: summarize(champion),
    challenger: summarize(challenger),
  }
  assertNoCodeRiskOrKeyMutation(manifest)
  return manifest
}

// --- Activation (approval-gated) ------------------------------------------------------------------

export type ActivationStatus = 'ACTIVATED' | 'BLOCKED_NOT_PROMOTED' | 'BLOCKED_APPROVAL_INVALID'

export interface ActivationResult {
  status: ActivationStatus
  candidateId: string
  reasons: string[]
}

export interface ActivationInput {
  manifest: CandidateManifest
  ownerApproval: OwnerApproval | null
  now: number
  maxApprovalAgeMs: number
}

/**
 * Activates a candidate only when its manifest already records a PROMOTE decision and the owner
 * supplies a fresh, exactly-scoped (`CANDIDATE_ACTIVATION`), named approval for this specific
 * candidate. No default-allow path: missing, wrong-scope, wrong-candidate, stale, or
 * future-dated approval all block. Returns one single complete result; never partially applied.
 */
export function activateCandidate(input: ActivationInput): ActivationResult {
  assertNoCodeRiskOrKeyMutation(input.manifest)
  if (input.manifest.promotionDecision !== 'PROMOTE') {
    return { status: 'BLOCKED_NOT_PROMOTED', candidateId: input.manifest.candidateId, reasons: ['YUKSELTME_KARARI_PROMOTE_DEGIL'] }
  }
  const reasons: string[] = []
  if (!Number.isFinite(input.now) || !Number.isFinite(input.maxApprovalAgeMs) || input.maxApprovalAgeMs < 0) {
    reasons.push('ZAMAN_PARAMETRELERI_GECERSIZ')
  }
  if (!input.ownerApproval) {
    reasons.push('SAHIP_ONAYI_YOK')
  } else {
    if (!input.ownerApproval.approvedBy?.trim()) reasons.push('ONAYLAYAN_KIMLIGI_GECERSIZ')
    if (input.ownerApproval.scope !== candidateActivationScope(input.manifest.candidateId)) reasons.push('ONAY_KAPSAMI_ESLESMIYOR')
    const at = Date.parse(input.ownerApproval.approvedAt)
    if (!Number.isFinite(at) || at > input.now || input.now - at > input.maxApprovalAgeMs) reasons.push('ONAY_ESKI_VEYA_GECERSIZ')
  }
  if (reasons.length) return { status: 'BLOCKED_APPROVAL_INVALID', candidateId: input.manifest.candidateId, reasons: [...new Set(reasons)] }
  return { status: 'ACTIVATED', candidateId: input.manifest.candidateId, reasons: [] }
}

// --- Rollback (approval-free, protective direction) -----------------------------------------------

export type RollbackActivationStatus = 'ROLLED_BACK' | 'NOT_APPLICABLE'

export interface RollbackActivationResult {
  status: RollbackActivationStatus
  candidateId: string
  reasons: string[]
}

/**
 * Rolls back an active candidate's local activation. Deliberately requires no fresh owner
 * approval — it only ever executes on an already-deterministic V6-LRN-004 `decideRollback` trigger
 * (high drift, net-EV regression, or calibration regression), so gating the safety net behind a
 * human in the loop would keep a failing candidate live longer, not safer. A non-ROLLBACK
 * RollbackResult is NOT_APPLICABLE here — nothing to roll back.
 */
export function rollbackActivation(candidateId: string, rollback: RollbackResult): RollbackActivationResult {
  if (rollback.decision !== 'ROLLBACK') return { status: 'NOT_APPLICABLE', candidateId, reasons: [] }
  return { status: 'ROLLED_BACK', candidateId, reasons: rollback.reasons }
}
