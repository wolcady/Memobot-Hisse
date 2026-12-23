/**
 * V6-LRN-003 — Bounded, seeded, prunable study/trial contract ("Optuna").
 *
 * Master Plan V1.1 p.37: "Optuna: bağımsız motor/study, seed, pruning, bütçe, parametre
 * sınırları; günlük incremental backtest, haftalık tuning, aylık/data-driven eğitim." Task
 * acceptance (TASK_REGISTER.json): "Bounded Optuna, izinli kalıcı study/checkpoint, trial ID ve
 * resume; GPU onay kapısı."
 *
 * DEPENDENCY NOTE: the Optuna package itself (`V6-R11` in REPO_REGISTER.json) is still only
 * `CANDIDATE` status — "exact pin/license/security and owner approval required for new
 * adoption" per `REPO_REVIEW_PROTOCOL.md`, which requires an 8-point decision file and explicit
 * owner approval before any package install, exactly for this case. Rather than install an
 * unreviewed Python ML dependency on an implicit "whatever's best" instruction, this task
 * implements the architecture Optuna would eventually sit behind — bounded parameter search,
 * a seeded deterministic sampler, a pruning decision point, a trial budget, and durable
 * study/checkpoint/trial-ID/resume semantics built on V6-LRN-001's hash-chained event log — as a
 * pure, native, zero-new-dependency contract. Swapping in the real Optuna library as the sampler
 * backend later is a separate, narrower, explicitly-flagged dependency-approval step; nothing
 * here forecloses it, and nothing here claims Optuna's own algorithms (TPE, median pruning) are
 * reproduced — the deterministic sampler and pruning rule below are this task's own placeholder
 * policy, documented as such.
 *
 * Pure, in-memory, no filesystem/network/process call. No training run, no model activation, no
 * real data pull, no GPU use (CPU-only sampler; `gpuUsageGate` fails closed on any GPU request
 * without a fresh, exactly-scoped, named owner approval).
 */

import { assertNoManualTradeHistoryCoupling } from './learning-event-contract.ts'
import type { LearningEventEnvelope, LearningEngine, LearningEventRecord } from './learning-event-contract.ts'
import type { OwnerApproval } from './trade-data-privacy.ts'

// --- Search space, budget, study spec ------------------------------------------------------------

const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export interface ParameterBound {
  name: string
  min: number
  max: number
}

export interface StudyBudget {
  /** Deterministic sampler seed; same (studyId, seed, trialIndex, searchSpace) always proposes the identical parameters. */
  seed: number
  /** Hard cap on the number of trials this study may ever propose. */
  maxTrials: number
}

export interface StudySpec {
  id: string
  engine: LearningEngine
  searchSpace: readonly ParameterBound[]
  budget: StudyBudget
}

function studySpecOk(spec: StudySpec): boolean {
  if (!ID_RE.test(spec.id)) return false
  if (!Number.isSafeInteger(spec.budget.seed) || spec.budget.seed < 0) return false
  if (!Number.isSafeInteger(spec.budget.maxTrials) || spec.budget.maxTrials < 1 || spec.budget.maxTrials > 10_000) return false
  if (spec.searchSpace.length < 1 || spec.searchSpace.length > 64) return false
  const names = new Set<string>()
  for (const bound of spec.searchSpace) {
    if (!ID_RE.test(bound.name) || names.has(bound.name)) return false
    names.add(bound.name)
    if (!Number.isFinite(bound.min) || !Number.isFinite(bound.max) || bound.min >= bound.max) return false
  }
  return true
}

export function validateStudySpec(spec: StudySpec): void {
  if (!studySpecOk(spec)) throw new Error('invalid study specification')
}

// --- Deterministic sampler (placeholder policy; not Optuna's own algorithm) ----------------------

function fnv1aHash32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type BudgetDecision = 'ALLOWED' | 'BUDGET_EXHAUSTED'

/** Fails closed to BUDGET_EXHAUSTED the moment trialsSoFar would reach or exceed the study's maxTrials. */
export function enforceBudget(spec: StudySpec, trialsSoFar: number): BudgetDecision {
  validateStudySpec(spec)
  if (!Number.isSafeInteger(trialsSoFar) || trialsSoFar < 0) throw new Error('invalid trial count')
  return trialsSoFar < spec.budget.maxTrials ? 'ALLOWED' : 'BUDGET_EXHAUSTED'
}

/**
 * Deterministically proposes parameter values within every bound of the search space for one
 * trial index. Same (study id, seed, trialIndex, search space) always proposes the identical
 * values — the mechanism underlying this contract's resume guarantee. Rejects a trial index at or
 * beyond the study's budget rather than silently proposing past it.
 */
export function proposeTrialParameters(spec: StudySpec, trialIndex: number): Record<string, number> {
  validateStudySpec(spec)
  if (!Number.isSafeInteger(trialIndex) || trialIndex < 0) throw new Error('invalid trial index')
  if (enforceBudget(spec, trialIndex) === 'BUDGET_EXHAUSTED') throw new Error('trial index beyond study budget')
  const rng = mulberry32(fnv1aHash32(`${spec.id}:${spec.budget.seed}:${trialIndex}`))
  const params: Record<string, number> = {}
  for (const bound of spec.searchSpace) params[bound.name] = bound.min + rng() * (bound.max - bound.min)
  return params
}

// --- Pruning (placeholder policy; not Optuna's own pruner) ---------------------------------------

export type PruningDecision = 'CONTINUE' | 'PRUNE'

export interface PruningInput {
  trialIndex: number
  /** Intermediate score so far; higher is better, by this contract's convention. */
  intermediateScore: number
  /** Best completed score across the study so far, or null if no trial has completed yet. */
  bestScoreSoFar: number | null
  /** Trials to always let run to completion before pruning becomes possible. */
  patience: number
  /** How far below bestScoreSoFar an intermediate score must fall before pruning. */
  margin: number
}

/** PRUNE only once past the patience window and once the margin is clearly missed; never prunes the first trial, and never prunes on invalid input (fails closed to CONTINUE — a trial is never dropped on bad data, only on a clearly worse score). */
export function decidePruning(input: PruningInput): PruningDecision {
  const { trialIndex, intermediateScore, bestScoreSoFar, patience, margin } = input
  if (!Number.isSafeInteger(trialIndex) || trialIndex < 0) throw new Error('invalid trial index')
  if (!Number.isFinite(intermediateScore) || !Number.isFinite(margin) || margin < 0 || !Number.isSafeInteger(patience) || patience < 0) throw new Error('invalid pruning parameters')
  if (bestScoreSoFar === null) return 'CONTINUE'
  if (trialIndex < patience) return 'CONTINUE'
  return intermediateScore < bestScoreSoFar - margin ? 'PRUNE' : 'CONTINUE'
}

// --- Cadence (daily incremental backtest / weekly tuning / monthly data-driven training) ---------

export type Cadence = 'DAILY_INCREMENTAL_BACKTEST' | 'WEEKLY_TUNING' | 'MONTHLY_DATA_DRIVEN_TRAINING' | 'NONE_DUE'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
const MONTH_MS = 30 * DAY_MS // Fixed 30-day window, not a calendar month — deterministic and testable.

export interface CadenceInput {
  now: number
  lastDailyAt: number | null
  lastWeeklyAt: number | null
  lastMonthlyAt: number | null
}

/**
 * Decides which cadence of learning work is due, if any. A null "last" timestamp means that
 * cadence has never run and is due. When more than one is due at once, the rarer cadence takes
 * priority (monthly > weekly > daily) since it subsumes the more frequent work. Fails closed to
 * NONE_DUE on any non-finite input rather than guessing a cadence is due.
 */
export function decideCadence(input: CadenceInput): Cadence {
  const { now, lastDailyAt, lastWeeklyAt, lastMonthlyAt } = input
  if (!Number.isFinite(now)) return 'NONE_DUE'
  for (const t of [lastDailyAt, lastWeeklyAt, lastMonthlyAt]) if (t !== null && !Number.isFinite(t)) return 'NONE_DUE'
  const monthlyDue = lastMonthlyAt === null || now - lastMonthlyAt >= MONTH_MS
  const weeklyDue = lastWeeklyAt === null || now - lastWeeklyAt >= WEEK_MS
  const dailyDue = lastDailyAt === null || now - lastDailyAt >= DAY_MS
  if (monthlyDue) return 'MONTHLY_DATA_DRIVEN_TRAINING'
  if (weeklyDue) return 'WEEKLY_TUNING'
  if (dailyDue) return 'DAILY_INCREMENTAL_BACKTEST'
  return 'NONE_DUE'
}

// --- GPU approval gate -----------------------------------------------------------------------

export const LRN_003_GPU_STUDY_SCOPE = 'LRN_003_GPU_STUDY'

export interface GpuUsageGateInput {
  requestedGpu: boolean
  ownerApproval: OwnerApproval | null
  now: number
  maxApprovalAgeMs: number
}
export interface GpuUsageGateResult {
  decision: 'ALLOWED' | 'BLOCKED'
  reasons: string[]
}

/** The CPU path (requestedGpu=false) is always ALLOWED. A GPU request is ALLOWED only with a fresh, exactly-scoped, named owner approval — no path defaults to ALLOWED for GPU use. */
export function gpuUsageGate(input: GpuUsageGateInput): GpuUsageGateResult {
  const { requestedGpu, ownerApproval, now, maxApprovalAgeMs } = input
  if (!requestedGpu) return { decision: 'ALLOWED', reasons: [] }
  const reasons: string[] = []
  if (!Number.isFinite(now) || !Number.isFinite(maxApprovalAgeMs) || maxApprovalAgeMs < 0) reasons.push('ZAMAN_PARAMETRELERİ_GEÇERSİZ')
  if (!ownerApproval) reasons.push('SAHİP_ONAYI_YOK')
  else {
    if (!ownerApproval.approvedBy?.trim()) reasons.push('ONAYLAYAN_KİMLİĞİ_GEÇERSİZ')
    if (ownerApproval.scope !== LRN_003_GPU_STUDY_SCOPE) reasons.push('ONAY_KAPSAMI_EŞLEŞMİYOR')
    const at = Date.parse(ownerApproval.approvedAt)
    if (!Number.isFinite(at) || at > now || now - at > maxApprovalAgeMs) reasons.push('ONAY_ESKİ_VEYA_GEÇERSİZ')
  }
  return reasons.length ? { decision: 'BLOCKED', reasons: [...new Set(reasons)] } : { decision: 'ALLOWED', reasons: [] }
}

// --- Trial envelopes (recorded through V6-LRN-001's event contract) and resume state -------------

export function buildTrialProposedEnvelope(spec: StudySpec, trialIndex: number, phaseId: string, sequence: number): LearningEventEnvelope {
  const params = proposeTrialParameters(spec, trialIndex)
  const payload = { trialIndex, params }
  assertNoManualTradeHistoryCoupling(payload)
  return { engine: spec.engine, phaseId, kind: 'TRIAL_PROPOSED', subjectId: spec.id, sequence, payload }
}

export function buildTrialRecordedEnvelope(spec: StudySpec, trialIndex: number, score: number, pruned: boolean, phaseId: string, sequence: number): LearningEventEnvelope {
  validateStudySpec(spec)
  if (!Number.isSafeInteger(trialIndex) || trialIndex < 0) throw new Error('invalid trial index')
  if (!Number.isFinite(score)) throw new Error('invalid trial score')
  const payload = { trialIndex, score, pruned }
  assertNoManualTradeHistoryCoupling(payload)
  return { engine: spec.engine, phaseId, kind: 'TRIAL_RECORDED', subjectId: spec.id, sequence, payload }
}

export interface StudyState {
  trialsProposed: number
  trialsRecorded: number
  /** Best completed (non-pruned) score across the study so far, or null if none yet — higher is better. */
  bestScoreSoFar: number | null
  /** The next trial index to propose, for resuming a study after a restart from only its chain. */
  nextTrialIndex: number
}

/**
 * Derives a study's current state purely from an existing learning-event chain — the durable
 * checkpoint this contract relies on for resume. No file or process state of its own; the caller
 * is responsible for persisting the chain itself (e.g. the same append-only journal pattern
 * already used at V6-VAL-006).
 */
export function deriveStudyState(chain: readonly LearningEventRecord[], engine: LearningEngine, phaseId: string, studyId: string): StudyState {
  const own = chain.filter(r => r.envelope.engine === engine && r.envelope.phaseId === phaseId && r.envelope.subjectId === studyId)
  const proposed = own.filter(r => r.envelope.kind === 'TRIAL_PROPOSED')
  const recorded = own.filter(r => r.envelope.kind === 'TRIAL_RECORDED')
  const maxProposedIndex = proposed.reduce((m, r) => Math.max(m, (r.envelope.payload as { trialIndex: number }).trialIndex), -1)
  const completedScores = recorded
    .map(r => r.envelope.payload as { score: number; pruned: boolean })
    .filter(p => !p.pruned)
    .map(p => p.score)
  const bestScoreSoFar = completedScores.length ? Math.max(...completedScores) : null
  return { trialsProposed: proposed.length, trialsRecorded: recorded.length, bestScoreSoFar, nextTrialIndex: maxProposedIndex + 1 }
}
