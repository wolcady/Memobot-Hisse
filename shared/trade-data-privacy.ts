/**
 * V6-EXE-006 — Trade history and fill data stay private; simulated/indicative/PAPER/real stay
 * separate; activation only through an explicit RELEASE gate and explicit owner approval.
 *
 * Pure, deterministic, in-memory contract. No broker, database, order or runtime call, and no
 * change to any existing file. This generalizes the two separation invariants already proven
 * per-engine (V6-EXE-001's BIST recommendation privacy guard; V6-EXE-002's PAPER fill-provenance
 * classifier) into one shared taxonomy and adds the explicit activation gate the Master Plan
 * requires before any engine's "enabled"/"automatic" switch may ever be flipped to true outside
 * this contract's own governance.
 *
 * Trade data classes are intentionally conservative: a record is only ever labelled PAPER or REAL
 * with a fully verified, source-tagged, timestamp-sane observation (the same bar EXE-002's
 * classifier already applies to US fills). Anything short of that is UNKNOWN, never guessed
 * upward into a more trusted class — classes are never mixed in aggregate reporting by the caller
 * because each record keeps its own class, not a pool-level label.
 */
export type TradeDataClass = 'SIMULATED' | 'INDICATIVE' | 'PAPER' | 'REAL' | 'UNKNOWN'
export type TradeDataSource = 'SYNTHETIC_REPLAY' | 'INDICATIVE_FEED' | 'PAPER_BROKER_VERIFIED' | 'LIVE_BROKER_VERIFIED' | string

export interface TradeDataClassificationInput {
  source: TradeDataSource
  /** Required for a PAPER or REAL claim: a concrete, non-empty broker/feed status string. */
  brokerStatus: string | null
  observedAt: string
  createdAt: string
  now: number
}

/**
 * Classifies one trade/fill record. A PAPER_BROKER_VERIFIED or LIVE_BROKER_VERIFIED source is only
 * accepted as PAPER/REAL when brokerStatus is a concrete non-empty string and observedAt is
 * chronologically sane (on/after createdAt, not in the future); otherwise it fails closed to
 * UNKNOWN rather than fabricating verification, exactly as EXE-002's fill classifier does. Other
 * recognized sources map to their own fixed class; an unrecognized source is UNKNOWN.
 */
export function classifyTradeDataSource(input: TradeDataClassificationInput): TradeDataClass {
  const { source, brokerStatus, observedAt, createdAt, now } = input
  const observed = Date.parse(observedAt)
  const created = Date.parse(createdAt)
  const chronologicallySane = Number.isFinite(observed) && Number.isFinite(created) && Number.isFinite(now) &&
    observed >= created && observed <= now
  const verified = !!brokerStatus && brokerStatus.trim().length > 0 && chronologicallySane
  if (source === 'PAPER_BROKER_VERIFIED') return verified ? 'PAPER' : 'UNKNOWN'
  if (source === 'LIVE_BROKER_VERIFIED') return verified ? 'REAL' : 'UNKNOWN'
  if (source === 'SYNTHETIC_REPLAY') return 'SIMULATED'
  if (source === 'INDICATIVE_FEED') return 'INDICATIVE'
  return 'UNKNOWN'
}

// --- Explicit RELEASE-gate activation decision --------------------------------------------------

export interface OwnerApproval {
  approvedBy: string
  approvedAt: string
  /** Must exactly match the caller's requested scope string; a broader or differently worded approval never covers a narrower request. */
  scope: string
}

export interface ReleaseActivationGateInput {
  /** What is being requested, e.g. 'US_EQUITY_LIVE_ORDERS', 'US_OPTIONS_LIVE_ORDERS', 'BIST_LIVE_ORDERS'. */
  requestedScope: string
  releasePhaseReached: boolean
  ownerApproval: OwnerApproval | null
  now: number
  maxApprovalAgeMs: number
}

export type ReleaseActivationDecision = 'ALLOWED' | 'BLOCKED'

export interface ReleaseActivationResult {
  decision: ReleaseActivationDecision
  reasons: string[]
}

/**
 * Activation of any real-order path is only ever ALLOWED when the RELEASE phase has been reached
 * AND an owner approval exists, exactly matches the requested scope, and is still fresh. Any
 * missing, stale, mismatched or malformed input fails closed to BLOCKED — this function has no
 * path that defaults to ALLOWED.
 */
export function releaseActivationGate(input: ReleaseActivationGateInput): ReleaseActivationResult {
  const { requestedScope, releasePhaseReached, ownerApproval, now, maxApprovalAgeMs } = input
  const reasons: string[] = []
  if (!requestedScope || !requestedScope.trim()) reasons.push('KAPSAM_GEÇERSİZ')
  if (!Number.isFinite(now) || !Number.isFinite(maxApprovalAgeMs) || maxApprovalAgeMs < 0) reasons.push('ZAMAN_PARAMETRELERİ_GEÇERSİZ')
  if (!releasePhaseReached) reasons.push('RELEASE_FAZI_ULAŞILMADI')
  if (!ownerApproval) reasons.push('SAHİP_ONAYI_YOK')
  else {
    if (!ownerApproval.approvedBy?.trim()) reasons.push('ONAYLAYAN_KİMLİĞİ_GEÇERSİZ')
    if (ownerApproval.scope !== requestedScope) reasons.push('ONAY_KAPSAMI_EŞLEŞMİYOR')
    const at = Date.parse(ownerApproval.approvedAt)
    if (!Number.isFinite(at) || at > now || now - at > maxApprovalAgeMs) reasons.push('ONAY_ESKİ_VEYA_GEÇERSİZ')
  }
  return reasons.length ? { decision: 'BLOCKED', reasons: [...new Set(reasons)] } : { decision: 'ALLOWED', reasons: [] }
}
