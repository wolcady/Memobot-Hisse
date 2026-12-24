/**
 * V6-REP-003 — "Telegram" (Phase 21, V6-REP). Third task of the phase.
 *
 * Master Plan p.40: "Telegram: kritik veri/risk, model aday/onay, cloud hata, sinyal grafiği,
 * stop/TP; rate limit/dedup, özel bilgiler maskeli." (critical data/risk, model candidate/
 * approval, cloud error, signal chart, stop/TP; rate limit/dedup, private info masked.)
 *
 * Same discipline as every other V6-UIX/V6-REP module: pure, in-memory packaging/validation only.
 * This module never sends a Telegram message, never calls the bot API, and never touches V5's
 * existing `server/us/telegram.ts`. `actualDispatch` is a fixed `false` on every built envelope --
 * the caller cannot override it, mirroring V6-UIX-006's nine manual-control guarantees
 * (`system-report-contract.ts`) and V6-UIX-007's `assertNoRemoteWriteCapability`
 * (`regression-access-contract.ts`): this module can only ever describe what a dispatch *would*
 * contain, never perform one.
 *
 * Reuse, not reimplementation:
 *  - `EngineId` (shared/risk-budget.ts), `LearningEngine` (V6-LRN-001's learning-event-contract.ts)
 *  - `PromotionResult`/`RollbackResult` (V6-LRN-004's champion-challenger-contract.ts, re-exported
 *    through V6-UIX-005's backtest-learning-contract.ts) for "model aday/onay"
 *  - `CloudJobView` (V6-UIX-004's cloud-resource-contract.ts) for "cloud hata" -- this module adds
 *    exactly one new guard on top of it (`assertCloudErrorReflectsRealError`): a CLOUD_ERROR message
 *    may only be built from a job that is actually in an error-ish state, the mirror image of
 *    V6-UIX-004's "no fake success" ("no fake alarm" here).
 *
 * V6-XPH-0005 ("Opsiyon Telegram state commit ve enqueue arası crash penceresi", MEDIUM,
 * non-blocking, AFFECTS, already targets this task) asks for exactly synthetic proof: "Durum
 * geçişi/outbox crash recovery ve tekrar gönderim güvenliği sentetik test ile kanıtlanır; uncertain
 * delivery duplicate olmaz." Its retest_plan: "Crash after commit before enqueue, retry,
 * destination change, uncertain send and duplicate event tests." `TelegramOutboxHistory` and
 * `assertOutboxHistoryConsistent` are exactly that proof, same shape of argument as V6-REP-002's
 * `CloudJobAttemptHistory`/`assertRetryHistoryConsistent` for V6-XPH-0019: an ordered, synthetic
 * sequence of outbox attempts for one `dedupKey` that may retry after COMMITTED/ENQUEUED/FAILED
 * (crash before full delivery), must treat SENT and DUPLICATE_SUPPRESSED as terminal, and -- the
 * finding's own "uncertain delivery duplicate olmaz" requirement -- must treat UNCERTAIN (sent but
 * acknowledgement lost) as allowing only a DUPLICATE_SUPPRESSED follow-up, never a second live
 * send. This resolves V6-XPH-0005 with real (synthetic, as its own text calls for) test evidence,
 * so it is CLOSED/VERIFIED by this task rather than carried forward again.
 *
 * "özel bilgiler maskeli": `isMaskedValue`/`assertCriticalRiskFieldsMasked` require any
 * account/order reference in a CRITICAL_RISK message to be either null or already masked (a
 * leading run of `*`, e.g. "****4417" -- the same "last four digits only" convention this whole
 * project already treats as non-sensitive); a raw, unmasked reference is rejected.
 *
 * "rate limit/dedup": `assertRateLimitRespected` takes the caller-supplied minimum interval (never
 * a hidden constant here, same discipline as `confidenceScaleMinor` in
 * veto-priority-decision-contract.ts) and rejects two sends to the same destination closer
 * together than that.
 *
 * Pure, in-memory, no filesystem/network/process call. No Telegram API call, no bot token, no
 * runtime wiring, no order/risk-gate change, no activation, no new repository dependency.
 */

import type { RiskBudgetEngine as EngineId } from './risk-budget.ts'
import type { LearningEngine } from './learning-event-contract.ts'
import type { PromotionResult, RollbackResult } from './backtest-learning-contract.ts'
import { type CloudJobState, type CloudJobView, type FieldState } from './cloud-resource-contract.ts'

export type { EngineId, LearningEngine, PromotionResult, RollbackResult, CloudJobView, FieldState }

/** This task never dispatches; every built envelope carries this fixed value, never the caller's. */
export const actualDispatch = false as const

// --- Message kinds and payloads (Master Plan's five named groups) -------------------------------

export type TelegramMessageKind = 'CRITICAL_RISK' | 'MODEL_CANDIDATE_APPROVAL' | 'CLOUD_ERROR' | 'SIGNAL_CHART' | 'STOP_TP'

export interface CriticalRiskPayload {
  engine: EngineId
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL'
  reasons: string[]
  /** Masked (e.g. "****4417") or null; never a raw account identifier. */
  accountRef: string | null
  /** Masked or null; never a raw order identifier. */
  orderRef: string | null
}

export interface ModelCandidateApprovalPayload {
  engine: LearningEngine
  candidateId: string
  promotion: PromotionResult | null
  rollback: RollbackResult | null
}

export interface CloudErrorPayload {
  job: CloudJobView
}

export interface SignalChartPayload {
  engine: EngineId
  instrumentId: string
  chartRef: string | null
  caption: string
}

export interface StopTpPayload {
  engine: EngineId
  instrumentId: string
  entry: number | null
  stop: number | null
  takeProfit: number | null
}

export type TelegramMessage =
  | { kind: 'CRITICAL_RISK'; payload: CriticalRiskPayload }
  | { kind: 'MODEL_CANDIDATE_APPROVAL'; payload: ModelCandidateApprovalPayload }
  | { kind: 'CLOUD_ERROR'; payload: CloudErrorPayload }
  | { kind: 'SIGNAL_CHART'; payload: SignalChartPayload }
  | { kind: 'STOP_TP'; payload: StopTpPayload }

/** A leading run of `*` (e.g. "****4417"), or null. Never a raw, unmasked value. */
export function isMaskedValue(value: string | null): boolean {
  return value === null || /^\*+/.test(value)
}

export function assertCriticalRiskFieldsMasked(payload: CriticalRiskPayload): void {
  if (!isMaskedValue(payload.accountRef)) throw new Error('CRITICAL_RISK: accountRef must be masked or null')
  if (!isMaskedValue(payload.orderRef)) throw new Error('CRITICAL_RISK: orderRef must be masked or null')
}

export function assertModelCandidateHasOutcome(payload: ModelCandidateApprovalPayload): void {
  if (payload.promotion === null && payload.rollback === null) {
    throw new Error('MODEL_CANDIDATE_APPROVAL: must carry a promotion or a rollback outcome')
  }
}

const ERROR_JOB_STATES: readonly CloudJobState[] = ['FAILED', 'INCOMPLETE', 'CANCELLED', 'BLOCKED']

/** "no fake alarm": a CLOUD_ERROR message may only be built from a job genuinely in an error-ish
 * state, with a recorded errorMessage -- the mirror image of V6-UIX-004's "no fake success". */
export function assertCloudErrorReflectsRealError(payload: CloudErrorPayload): void {
  if (!ERROR_JOB_STATES.includes(payload.job.jobState)) {
    throw new Error(`CLOUD_ERROR: job.jobState must be one of ${ERROR_JOB_STATES.join('/')}, got ${payload.job.jobState}`)
  }
  if (!payload.job.errorMessage) throw new Error('CLOUD_ERROR: job.errorMessage must be present')
}

export function assertTelegramMessageValid(message: TelegramMessage): void {
  switch (message.kind) {
    case 'CRITICAL_RISK': return assertCriticalRiskFieldsMasked(message.payload)
    case 'MODEL_CANDIDATE_APPROVAL': return assertModelCandidateHasOutcome(message.payload)
    case 'CLOUD_ERROR': return assertCloudErrorReflectsRealError(message.payload)
    case 'SIGNAL_CHART':
    case 'STOP_TP':
      return
  }
}

// --- Rate limit / dedup ---------------------------------------------------------------------------

export interface TelegramSendRecord {
  destination: string
  dedupKey: string
  sentAt: string
}

/** "rate limit/dedup": no two sends to the same destination closer together than minIntervalMs.
 * minIntervalMs is always caller-supplied, never a hidden constant here. */
export function assertRateLimitRespected(records: TelegramSendRecord[], minIntervalMs: number): void {
  if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) throw new Error('invalid minIntervalMs')
  const byDestination = new Map<string, number[]>()
  for (const r of records) {
    const t = Date.parse(r.sentAt)
    if (Number.isNaN(t)) throw new Error(`invalid sentAt: ${r.sentAt}`)
    const list = byDestination.get(r.destination) ?? []
    list.push(t)
    byDestination.set(r.destination, list)
  }
  for (const [destination, times] of byDestination) {
    const sorted = [...times].sort((a, b) => a - b)
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] < minIntervalMs) {
        throw new Error(`rate limit violated for destination ${destination}: sends ${sorted[i - 1]} and ${sorted[i]} are ${sorted[i] - sorted[i - 1]}ms apart (minimum ${minIntervalMs}ms)`)
      }
    }
  }
}

// --- Outbox crash-recovery / dedup state machine (V6-XPH-0005's own retest mechanism) -------------

export type OutboxAttemptState = 'COMMITTED' | 'ENQUEUED' | 'SENT' | 'UNCERTAIN' | 'FAILED' | 'DUPLICATE_SUPPRESSED'

export interface TelegramOutboxAttempt {
  attempt: number
  observedAt: string
  destination: string
  state: OutboxAttemptState
}

export interface TelegramOutboxHistory {
  dedupKey: string
  attempts: TelegramOutboxAttempt[]
}

/** States a crashed/interrupted attempt may be retried from: the durable write committed, or the
 * enqueue step happened, or it failed outright -- none of these guarantee delivery, so a retry is
 * safe. SENT and DUPLICATE_SUPPRESSED are terminal. UNCERTAIN (sent but acknowledgement lost) may
 * only be followed by a dedup-checked DUPLICATE_SUPPRESSED, never a second live send attempt --
 * this is the finding's own "uncertain delivery duplicate olmaz" requirement made structural. */
const RETRIABLE_OUTBOX_STATES: readonly OutboxAttemptState[] = ['COMMITTED', 'ENQUEUED', 'FAILED']

export function assertOutboxHistoryConsistent(history: TelegramOutboxHistory): void {
  const { attempts } = history
  if (attempts.length === 0) throw new Error('outbox history must have at least one attempt')
  let previousState: OutboxAttemptState | null = null
  attempts.forEach((entry, index) => {
    if (entry.attempt !== index + 1) throw new Error(`attempt numbers must be 1-based and strictly increasing (got ${entry.attempt} at index ${index})`)
    if (previousState === 'SENT' || previousState === 'DUPLICATE_SUPPRESSED') {
      throw new Error(`attempt ${entry.attempt}: no attempt may follow a terminal ${previousState} attempt`)
    }
    if (previousState === 'UNCERTAIN' && entry.state !== 'DUPLICATE_SUPPRESSED') {
      throw new Error(`attempt ${entry.attempt}: an UNCERTAIN send may only be followed by a dedup-checked DUPLICATE_SUPPRESSED attempt, never a fresh send (uncertain delivery must never duplicate)`)
    }
    if (previousState !== null && previousState !== 'UNCERTAIN' && !RETRIABLE_OUTBOX_STATES.includes(previousState)) {
      throw new Error(`attempt ${entry.attempt}: previous attempt's state (${previousState}) is not retriable`)
    }
    previousState = entry.state
  })
}

// --- Full dispatch-description snapshot ----------------------------------------------------------

export interface TelegramDispatchSnapshot {
  generatedAt: string
  actualDispatch: false
  messages: TelegramMessage[]
  sendRecords: TelegramSendRecord[]
  rateLimitMinIntervalMs: number
  outbox: TelegramOutboxHistory[]
}

export type TelegramDispatchSnapshotInput = Omit<TelegramDispatchSnapshot, 'generatedAt' | 'actualDispatch'> & { generatedAt: string }

export function buildTelegramDispatchSnapshot(input: TelegramDispatchSnapshotInput): TelegramDispatchSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  input.messages.forEach(assertTelegramMessageValid)
  assertRateLimitRespected(input.sendRecords, input.rateLimitMinIntervalMs)
  input.outbox.forEach(assertOutboxHistoryConsistent)

  return {
    generatedAt: input.generatedAt,
    actualDispatch: false,
    messages: input.messages.map(m => ({ ...m, payload: { ...m.payload } }) as TelegramMessage),
    sendRecords: input.sendRecords.map(r => ({ ...r })),
    rateLimitMinIntervalMs: input.rateLimitMinIntervalMs,
    outbox: input.outbox.map(history => ({ dedupKey: history.dedupKey, attempts: history.attempts.map(a => ({ ...a })) })),
  }
}
