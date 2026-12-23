/**
 * V6-LRN-002 — Özel outcome araştırma (custom-outcome research path).
 *
 * Master Plan V1.1 p.37: "Kapanan işlemler, reddedilen ve açılmayan sinyaller, shadow
 * alternatifler; private gerçek veriyi public'e aktarmadan izinli araştırma yolu." — closed
 * trades, rejected and never-opened signals, and shadow (counterfactual) alternatives, with an
 * AUTHORIZED research path that never moves private real data into this public repository.
 *
 * Pure, in-memory, no filesystem/network/process call. No training run, no model activation, no
 * real data pull. Builds on `shared/learning-event-contract.ts` (the event envelope every LRN
 * task records through) and `shared/trade-data-privacy.ts` (the SIMULATED/INDICATIVE/PAPER/REAL/
 * UNKNOWN classification already proven at V6-EXE-006), rather than inventing new taxonomies.
 *
 * Two separate guarantees:
 *  1. `buildOutcomeLearningEnvelope` turns one outcome observation into an `OUTCOME_RECORDED`
 *     learning-event envelope, rejecting (via the existing manual-trade-history guard) any
 *     payload coupled to the user's own manually recorded trade history.
 *  2. `researchExportGate` decides whether an outcome's *aggregate* may ever leave this
 *     repository's private boundary for the research path, and separately whether its *raw*
 *     per-record form may. Raw PAPER/REAL/UNKNOWN data is NEVER exportable, approval or not —
 *     only a synthetic (SIMULATED) or indicative record may ever be exported raw. An aggregate
 *     over real PAPER/REAL data is exportable only with a fresh, exactly-scoped, named owner
 *     approval — the same shape of gate already proven at V6-EXE-006's `releaseActivationGate`.
 *     UNKNOWN is never guessed upward into exportable, in either form.
 */

import type { TradeDataClass, OwnerApproval } from './trade-data-privacy.ts'
import { assertNoManualTradeHistoryCoupling } from './learning-event-contract.ts'
import type { LearningEventEnvelope, LearningEngine } from './learning-event-contract.ts'

// --- Outcome record ---------------------------------------------------------------------------

/** Closed trade (realized outcome); a signal the risk/strategy chain rejected before any order; a
 * signal that would have been taken but was never opened (e.g. budget/slot exhausted); or a
 * shadow/counterfactual alternative evaluated alongside a real decision without being acted on. */
export type OutcomeKind = 'CLOSED_TRADE' | 'REJECTED_SIGNAL' | 'UNOPENED_SIGNAL' | 'SHADOW_ALTERNATIVE'

const VALID_OUTCOME_KINDS: readonly OutcomeKind[] = ['CLOSED_TRADE', 'REJECTED_SIGNAL', 'UNOPENED_SIGNAL', 'SHADOW_ALTERNATIVE']
const VALID_DATA_CLASSES: readonly TradeDataClass[] = ['SIMULATED', 'INDICATIVE', 'PAPER', 'REAL', 'UNKNOWN']
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export interface OutcomeRecord {
  engine: LearningEngine
  outcomeKind: OutcomeKind
  subjectId: string
  dataClass: TradeDataClass
  /** False while the outcome remains open/right-censored — e.g. a closed-trade record written
   * before its final bar, or a shadow alternative whose horizon hasn't elapsed yet ("etiket
   * gecikmesi" — label delay). Never guessed true; the caller states it from its own clock. */
  labelAvailable: boolean
  /** Arbitrary JSON-serializable detail; never the user's own manual trade history. */
  payload: unknown
}

function outcomeRecordOk(r: OutcomeRecord): boolean {
  return VALID_OUTCOME_KINDS.includes(r.outcomeKind) &&
    VALID_DATA_CLASSES.includes(r.dataClass) &&
    ID_RE.test(r.subjectId) &&
    typeof r.labelAvailable === 'boolean'
}

/**
 * Builds an `OUTCOME_RECORDED` learning-event envelope from one outcome observation, ready for
 * `appendLearningEvent`. Fails closed (throws) on a malformed record or on a payload coupled to
 * the user's own manually recorded trade history — checked here, not left to the caller.
 */
export function buildOutcomeLearningEnvelope(record: OutcomeRecord, phaseId: string, sequence: number): LearningEventEnvelope {
  if (!outcomeRecordOk(record)) throw new Error('invalid outcome record')
  assertNoManualTradeHistoryCoupling(record.payload)
  return {
    engine: record.engine,
    phaseId,
    kind: 'OUTCOME_RECORDED',
    subjectId: record.subjectId,
    sequence,
    payload: { outcomeKind: record.outcomeKind, dataClass: record.dataClass, labelAvailable: record.labelAvailable, detail: record.payload },
  }
}

// --- Authorized research-export gate ------------------------------------------------------------

export type ExportGranularity = 'RAW' | 'AGGREGATE'
export type ResearchExportDecision = 'ALLOWED' | 'BLOCKED'
export interface ResearchExportResult {
  decision: ResearchExportDecision
  reasons: string[]
}

export interface ResearchExportGateInput {
  dataClass: TradeDataClass
  granularity: ExportGranularity
  ownerApproval: OwnerApproval | null
  now: number
  maxApprovalAgeMs: number
}

/** The one scope string an owner approval must exactly match to export a PAPER/REAL aggregate. */
export const PRIVATE_OUTCOME_RESEARCH_EXPORT_SCOPE = 'PRIVATE_OUTCOME_RESEARCH_EXPORT'

/**
 * Decides whether one outcome record may leave this repository's private boundary for the
 * research path. No code path defaults to ALLOWED.
 *
 * - SIMULATED/INDICATIVE (synthetic/non-account-verified): ALLOWED at any granularity — there is
 *   no private real data to protect.
 * - UNKNOWN: always BLOCKED, any granularity, approval or not — never guessed upward.
 * - PAPER/REAL, granularity RAW: always BLOCKED. Raw private real data is never transferred to
 *   the public research path, approval or not.
 * - PAPER/REAL, granularity AGGREGATE: ALLOWED only with a fresh, exactly-scoped, named owner
 *   approval (scope must equal `PRIVATE_OUTCOME_RESEARCH_EXPORT`), else BLOCKED — the same gate
 *   shape already proven at V6-EXE-006's `releaseActivationGate`.
 */
export function researchExportGate(input: ResearchExportGateInput): ResearchExportResult {
  const { dataClass, granularity, ownerApproval, now, maxApprovalAgeMs } = input
  const reasons: string[] = []
  if (!VALID_DATA_CLASSES.includes(dataClass)) reasons.push('SINIF_GEÇERSİZ')
  if (granularity !== 'RAW' && granularity !== 'AGGREGATE') reasons.push('GRANÜLERLİK_GEÇERSİZ')
  if (!Number.isFinite(now) || !Number.isFinite(maxApprovalAgeMs) || maxApprovalAgeMs < 0) reasons.push('ZAMAN_PARAMETRELERİ_GEÇERSİZ')
  if (reasons.length) return { decision: 'BLOCKED', reasons: [...new Set(reasons)] }

  if (dataClass === 'SIMULATED' || dataClass === 'INDICATIVE') return { decision: 'ALLOWED', reasons: [] }
  if (dataClass === 'UNKNOWN') return { decision: 'BLOCKED', reasons: ['SINIF_BİLİNMİYOR'] }
  // dataClass is PAPER or REAL from here.
  if (granularity === 'RAW') return { decision: 'BLOCKED', reasons: ['HAM_ÖZEL_VERİ_DIŞARI_AKTARILAMAZ'] }
  if (!ownerApproval) reasons.push('SAHİP_ONAYI_YOK')
  else {
    if (!ownerApproval.approvedBy?.trim()) reasons.push('ONAYLAYAN_KİMLİĞİ_GEÇERSİZ')
    if (ownerApproval.scope !== PRIVATE_OUTCOME_RESEARCH_EXPORT_SCOPE) reasons.push('ONAY_KAPSAMI_EŞLEŞMİYOR')
    const at = Date.parse(ownerApproval.approvedAt)
    if (!Number.isFinite(at) || at > now || now - at > maxApprovalAgeMs) reasons.push('ONAY_ESKİ_VEYA_GEÇERSİZ')
  }
  return reasons.length ? { decision: 'BLOCKED', reasons: [...new Set(reasons)] } : { decision: 'ALLOWED', reasons: [] }
}
