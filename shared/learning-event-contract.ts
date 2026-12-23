/**
 * V6-LRN-001 — Deterministic learning-event/log contract (Phase 18, V6-LRN "Olay sözleşmesi").
 *
 * Pure, in-memory, hash-chained append-only event envelope for the autonomous-learning phase.
 * Every later LRN task (Optuna search, Champion–Challenger, model registry/drift, candidate
 * approval/rollback) records its occurrences through this one contract instead of inventing its
 * own ad-hoc log shape. This task defines the envelope and the chain mechanics only: no training
 * run, no model activation, no real data pull, no filesystem/network/process call. Synthetic
 * evidence only, exactly like V6-VAL-006's experiment journal (`server/backtest/v6-val006-experiment.ts`)
 * and V6-EXE-006's privacy/activation contract (`shared/trade-data-privacy.ts`), whose patterns
 * this generalizes for the learning phase.
 *
 * Privacy: a learning event's payload must never reference the user's own manually recorded
 * trade history. `assertNoManualTradeHistoryCoupling` fails closed (throws) the moment any of the
 * same forbidden tokens already banned across the EXE phase appear anywhere in a payload's
 * serialized form, so every event recorded through this contract carries the same separation
 * V6-EXE-001/002/006 already proved per engine.
 *
 * V6-LRN-002 addendum: the `OUTCOME_RECORDED` kind (closed trades, rejected/unopened signals,
 * shadow alternatives) is recorded through `shared/outcome-research-contract.ts`'s
 * `buildOutcomeLearningEnvelope`, which also carries that task's own authorized-research-export
 * gate for keeping private real-data outcomes out of this public repository's research path.
 */

import { createHash } from 'node:crypto'

// --- Envelope -------------------------------------------------------------------------------

export type LearningEventKind =
  | 'EVENT_CONTRACT_SELF_TEST'
  | 'TRIAL_PROPOSED'
  | 'TRIAL_RECORDED'
  | 'MODEL_CANDIDATE_REGISTERED'
  | 'MODEL_CANDIDATE_APPROVED'
  | 'MODEL_CANDIDATE_ROLLED_BACK'
  | 'DRIFT_DETECTED'
  | 'OUTCOME_RECORDED'

export type LearningEngine = 'BIST' | 'US' | 'OPT'

const VALID_KINDS: readonly LearningEventKind[] = [
  'EVENT_CONTRACT_SELF_TEST', 'TRIAL_PROPOSED', 'TRIAL_RECORDED',
  'MODEL_CANDIDATE_REGISTERED', 'MODEL_CANDIDATE_APPROVED', 'MODEL_CANDIDATE_ROLLED_BACK', 'DRIFT_DETECTED',
  'OUTCOME_RECORDED',
]
const VALID_ENGINES: readonly LearningEngine[] = ['BIST', 'US', 'OPT']
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

/** Deterministic identity for one learning event: who recorded what, about which subject, in which phase, at what sequence. */
export interface LearningEventEnvelope {
  engine: LearningEngine
  phaseId: string
  kind: LearningEventKind
  subjectId: string
  sequence: number
  /** Arbitrary JSON-serializable payload; never the user's own manual trade history (see assertNoManualTradeHistoryCoupling). */
  payload: unknown
}

function envelopeOk(e: LearningEventEnvelope): boolean {
  return VALID_ENGINES.includes(e.engine) &&
    ID_RE.test(e.phaseId) &&
    VALID_KINDS.includes(e.kind) &&
    ID_RE.test(e.subjectId) &&
    Number.isSafeInteger(e.sequence) && e.sequence >= 1
}

/** Deterministic key: same inputs always produce the same key; any differing field produces a different key. */
export function buildLearningEventKey(e: Pick<LearningEventEnvelope, 'engine' | 'phaseId' | 'kind' | 'subjectId' | 'sequence'>): string {
  if (!envelopeOk(e as LearningEventEnvelope)) throw new Error('invalid learning event identity')
  return `${e.engine}:${e.phaseId}:${e.kind}:${e.subjectId}:${e.sequence}`
}

// --- Privacy guard ----------------------------------------------------------------------------

/** Same tokens already banned across the EXE-phase manual-trade-history separation (V6-EXE-001/002/006), plus the equivalent JSON-serialized form for payload scanning. */
const FORBIDDEN_TOKENS = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'', '"origin":"MANUAL"']

/** Fails closed: throws the moment a payload's serialized form contains any token coupling it to the user's own manual trade history. */
export function assertNoManualTradeHistoryCoupling(payload: unknown): void {
  const serialized = JSON.stringify(payload) ?? ''
  for (const token of FORBIDDEN_TOKENS) {
    if (serialized.includes(token)) throw new Error(`learning event payload içeriğinde yasak belirteç bulundu: ${token}`)
  }
}

// --- Hash-chained append-only log ---------------------------------------------------------------

function digestHex(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

export interface LearningEventRecord {
  sequence: number
  previousHash: string
  key: string
  envelope: LearningEventEnvelope
  hash: string
}

export const GENESIS_HASH = '0'.repeat(64)

function canonicalBody(sequence: number, previousHash: string, envelope: LearningEventEnvelope): string {
  // Explicit field order; never relies on JSON.stringify's incidental object-key order for anything caller-controlled.
  return JSON.stringify({
    sequence,
    previousHash,
    engine: envelope.engine,
    phaseId: envelope.phaseId,
    kind: envelope.kind,
    subjectId: envelope.subjectId,
    eventSequence: envelope.sequence,
    payload: envelope.payload,
  })
}

/**
 * Appends one envelope to an existing (possibly empty) chain and returns a NEW array — the input
 * chain is never mutated. Rejects a duplicate key, an out-of-order sequence, or a payload that
 * fails the manual-trade-history privacy guard. No I/O of any kind.
 */
export function appendLearningEvent(chain: readonly LearningEventRecord[], envelope: LearningEventEnvelope): LearningEventRecord[] {
  if (!envelopeOk(envelope)) throw new Error('invalid learning event identity')
  assertNoManualTradeHistoryCoupling(envelope.payload)
  const key = buildLearningEventKey(envelope)
  if (chain.some(r => r.key === key)) throw new Error('duplicate learning event key')
  // Sequence is numbered per (engine, phaseId, subjectId) lineage — a subject's own event stream —
  // regardless of kind, so e.g. a trial's PROPOSED/RECORDED pair numbers 1, 2 in order.
  const priorForLineage = chain.filter(r => r.envelope.engine === envelope.engine && r.envelope.phaseId === envelope.phaseId && r.envelope.subjectId === envelope.subjectId)
  if (envelope.sequence !== priorForLineage.length + 1) throw new Error('out-of-order learning event sequence')
  const previousHash = chain.at(-1)?.hash ?? GENESIS_HASH
  const hash = digestHex(canonicalBody(chain.length + 1, previousHash, envelope))
  const record: LearningEventRecord = { sequence: chain.length + 1, previousHash, key, envelope: structuredClone(envelope), hash }
  return [...chain, record]
}

/** Recomputes every link; returns false the moment any record's stored hash does not match its recomputed hash or its previousHash does not match the prior record's hash. Detects any tampering with a record after the fact. */
export function validateLearningEventChain(chain: readonly LearningEventRecord[]): boolean {
  let previous = GENESIS_HASH
  for (const record of chain) {
    if (record.previousHash !== previous) return false
    const recomputed = digestHex(canonicalBody(record.sequence, record.previousHash, record.envelope))
    if (recomputed !== record.hash) return false
    previous = record.hash
  }
  return true
}
