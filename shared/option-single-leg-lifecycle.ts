/**
 * V6-EXE-004 — US option single-leg day limit, partial entry/exit, cancel/replace, orphan-position
 * safety, and the cross-engine (equity+options, same underlying/account) combined new-risk gate
 * required to close V6-XPH-0003.
 *
 * Pure, deterministic, in-memory contract. No broker, database, order or runtime call. Every
 * function here is additive: it composes already-accepted pure contracts (RSK-001 shared budget,
 * RSK-003 combined delta/premium exposure, RSK-006 guard mode) and the existing, unmodified
 * `option-paper.ts` state machine; none of those modules are changed. The account/session lease
 * is the existing, unmodified `us_paper_lease` table already used by the equity PAPER engine
 * (`server/us/paper-orders.ts`): equities and options share one US PAPER account, so they must
 * also share its lease and its RSK-001 capital/risk pool — a second, options-only lease table
 * would defeat the purpose and is intentionally not created.
 *
 * Known, explicit boundary: PAPER exit orders here remain simple limit orders (no server-side
 * stop order type exists in this repo). A limit-only exit can still miss an overnight gap past the
 * intended stop; `optionDayLimitDecision` and `optionOrphanPositionGuard` prevent that from ever
 * being silently treated as "flat" or "safe", but they do not and cannot guarantee a fill at any
 * particular price. Actual gap-risk cost measurement belongs to V6-EXE-005 (implementation
 * shortfall / MFE-MAE experiments).
 */
import type { GuardEngine, GuardResult } from './risk-guard.ts'
import type { RiskBudgetSnapshot } from './risk-budget.ts'
import type { OptionExposureSnapshot } from './option-risk-exposure.ts'

// --- 1. Cross-engine combined new-risk gate (V6-XPH-0003) ------------------------------------

export interface CrossEngineGateInput {
  engine: Extract<GuardEngine, 'US_EQUITY' | 'US_OPTIONS'>
  guard: GuardResult
  budget: RiskBudgetSnapshot
  exposure: OptionExposureSnapshot
  /** The existing equity preflight's own conservative veto (paper-risk.ts hasOtherAssets/orderLimitReached-style flag). Never loosened here. */
  legacyEquityVeto: boolean
  underlying: string
  maxUnderlyingGrossExposureUsd: number
  requiredCapitalUsd: number
  requiredRiskUsd: number
  poolId: string
}

export interface CrossEngineGateResult {
  status: 'ALLOW' | 'NO_NEW_RISK'
  reasons: string[]
}

/**
 * Combines the shared-pool guard mode, the shared capital/risk budget and the per-underlying
 * combined equity+option exposure into one fail-closed "may this engine take new risk now"
 * decision. Any BLOCKED/unknown component, or the preserved legacy equity veto, forces
 * NO_NEW_RISK: this can only be more conservative than any single input, never looser.
 */
export function crossEngineNewRiskGate(input: CrossEngineGateInput): CrossEngineGateResult {
  const reasons: string[] = []
  if (input.legacyEquityVeto) reasons.push('LEGACY_EQUITY_VETO')

  const engineGuard = input.guard.engines.find(row => row.engine === input.engine)
  if (!engineGuard || engineGuard.mode !== 'ALLOW') reasons.push('GUARD_MODE_NOT_ALLOW')

  if (input.budget.status !== 'READY') reasons.push('BUDGET_SNAPSHOT_BLOCKED')
  else {
    const pool = input.budget.pools.find(row => row.id === input.poolId)
    const row = input.budget.engines.find(r => r.engine === input.engine && r.poolId === input.poolId)
    if (!pool || !row || pool.availableCapital === null || pool.availableRisk === null) reasons.push('BUDGET_POOL_EVIDENCE_MISSING')
    else if (!Number.isFinite(input.requiredCapitalUsd) || input.requiredCapitalUsd < 0 ||
      !Number.isFinite(input.requiredRiskUsd) || input.requiredRiskUsd < 0) reasons.push('REQUIRED_AMOUNT_INVALID')
    else if (input.requiredCapitalUsd > pool.availableCapital || input.requiredRiskUsd > pool.availableRisk) reasons.push('SHARED_BUDGET_INSUFFICIENT')
  }

  if (input.exposure.status !== 'READY') reasons.push('EXPOSURE_SNAPSHOT_BLOCKED')
  else {
    const row = input.exposure.underlyings.find(u => u.underlying === input.underlying)
    if (!row) reasons.push('UNDERLYING_EXPOSURE_EVIDENCE_MISSING')
    else if (!Number.isFinite(input.maxUnderlyingGrossExposureUsd) || input.maxUnderlyingGrossExposureUsd <= 0) reasons.push('EXPOSURE_LIMIT_INVALID')
    else if (row.grossAbsoluteDeltaExposureUsd > input.maxUnderlyingGrossExposureUsd) reasons.push('UNDERLYING_EXPOSURE_LIMIT_EXCEEDED')
  }

  return reasons.length ? { status: 'NO_NEW_RISK', reasons: [...new Set(reasons)] } : { status: 'ALLOW', reasons: [] }
}

// --- 2. Single-leg day limit -------------------------------------------------------------------

export type OptionLifecycleState = 'SUBMITTING' | 'PENDING' | 'PARTIAL' | 'FILLED' | 'VOID' | 'ATTENTION'

export interface OptionDayLimitInput {
  now: number
  state: OptionLifecycleState
  /** Already-owned (filled) quantity; never touched by a day-limit cancel. */
  filled: number
  qty: number
  sessionNextClose: string
  /** Cancel the unfilled remainder this long before close, never exactly at the bell. */
  cancelBeforeCloseMs: number
}

export interface OptionDayLimitResult { action: 'HOLD' | 'CANCEL_REMAINDER'; reason: string | null }

/**
 * A PENDING or PARTIAL entry left unfilled past its day-order deadline must have its unfilled
 * remainder actively canceled rather than relying on silent broker-side day-order expiry; any
 * already-filled (owned) quantity is never touched by this decision.
 */
export function optionDayLimitDecision(input: OptionDayLimitInput): OptionDayLimitResult {
  const { now, state, filled, qty, sessionNextClose, cancelBeforeCloseMs } = input
  if (!Number.isFinite(now) || !Number.isSafeInteger(filled) || filled < 0 || !Number.isSafeInteger(qty) || qty < 1 ||
    filled > qty || !Number.isFinite(cancelBeforeCloseMs) || cancelBeforeCloseMs < 0) {
    return { action: 'HOLD', reason: 'GEÇERSİZ_GİRDİ' }
  }
  if (state !== 'PENDING' && state !== 'PARTIAL') return { action: 'HOLD', reason: null }
  if (filled >= qty) return { action: 'HOLD', reason: null }
  const closeAt = Date.parse(sessionNextClose)
  if (!Number.isFinite(closeAt)) return { action: 'CANCEL_REMAINDER', reason: 'SEANS_KAPANIŞI_DOĞRULANAMADI' }
  if (closeAt - now <= cancelBeforeCloseMs) return { action: 'CANCEL_REMAINDER', reason: 'GÜN_LİMİTİ_DOLDU' }
  return { action: 'HOLD', reason: null }
}

// --- 3. Partial entry / partial exit -----------------------------------------------------------

export interface OptionPartialExitInput {
  /** Verified, broker-confirmed owned quantity from the filled entry leg. */
  ownedQty: number
  /** Sum of quantities already exited (filled or in-flight) across prior exit submissions for this position. */
  priorExitedQty: number
  requestedExitQty: number
}

export interface OptionPartialExitResult { status: 'READY' | 'BLOCKED'; reasons: string[]; exitQty: number | null }

/**
 * A single owned option position may be exited across more than one partial submission. Each
 * request is validated against what is still actually held; an over-exit is never admitted, and a
 * request can legitimately ask for less than the full remaining owned quantity (a true partial exit).
 */
export function optionPartialExitPlan(input: OptionPartialExitInput): OptionPartialExitResult {
  const { ownedQty, priorExitedQty, requestedExitQty } = input
  const reasons: string[] = []
  if (!Number.isSafeInteger(ownedQty) || ownedQty < 1) reasons.push('SAHİP_OLUNAN_ADET_GEÇERSİZ')
  if (!Number.isSafeInteger(priorExitedQty) || priorExitedQty < 0) reasons.push('ÖNCEKİ_ÇIKIŞ_ADEDİ_GEÇERSİZ')
  if (!Number.isSafeInteger(requestedExitQty) || requestedExitQty < 1) reasons.push('İSTENEN_ÇIKIŞ_ADEDİ_GEÇERSİZ')
  if (reasons.length) return { status: 'BLOCKED', reasons, exitQty: null }
  const remaining = ownedQty - priorExitedQty
  if (remaining <= 0) return { status: 'BLOCKED', reasons: ['AÇIK_POZİSYON_KALMADI'], exitQty: null }
  if (requestedExitQty > remaining) return { status: 'BLOCKED', reasons: ['ÇIKIŞ_ADEDİ_SAHİP_OLUNANI_AŞIYOR'], exitQty: null }
  return { status: 'READY', reasons: [], exitQty: requestedExitQty }
}

// --- 4. Cancel / replace -----------------------------------------------------------------------

export interface OptionCancelReplaceInput {
  state: OptionLifecycleState
  side: 'buy' | 'sell'
  qty: number
  originalLimit: number
  replacementLimit: number
  replacementQty: number
  /** Maximum allowed distance from the original limit, as a fraction (e.g. 0.1 = 10%). Prevents price-chasing via repeated replace. */
  maxRepriceFraction: number
}

export interface OptionCancelReplaceResult { status: 'READY' | 'BLOCKED'; reasons: string[] }

/**
 * A cancel/replace (reprice) is only ever admitted while the order is still cancelable
 * (PENDING/PARTIAL), never changes side or quantity (single-leg, size-preserving), and is bounded
 * to a maximum distance from the original limit so repeated replaces cannot chase the market
 * indefinitely.
 */
export function optionCancelReplaceDecision(input: OptionCancelReplaceInput): OptionCancelReplaceResult {
  const { state, qty, originalLimit, replacementLimit, replacementQty, maxRepriceFraction } = input
  const reasons: string[] = []
  if (state !== 'PENDING' && state !== 'PARTIAL') reasons.push('DURUM_DEĞİŞTİRİLEBİLİR_DEĞİL')
  if (!Number.isSafeInteger(qty) || qty < 1 || replacementQty !== qty) reasons.push('ADET_DEĞİŞTİRİLEMEZ')
  if (!Number.isFinite(originalLimit) || originalLimit <= 0 || !Number.isFinite(replacementLimit) || replacementLimit <= 0) reasons.push('LİMİT_FİYAT_GEÇERSİZ')
  if (!Number.isFinite(maxRepriceFraction) || maxRepriceFraction <= 0 || maxRepriceFraction >= 1) reasons.push('YENİDEN_FİYATLAMA_SINIRI_GEÇERSİZ')
  if (reasons.length) return { status: 'BLOCKED', reasons }
  const distance = Math.abs(replacementLimit - originalLimit) / originalLimit
  if (distance > maxRepriceFraction) reasons.push('YENİDEN_FİYATLAMA_SINIRI_AŞILDI')
  return reasons.length ? { status: 'BLOCKED', reasons } : { status: 'READY', reasons: [] }
}

// --- 5. Orphan real-broker-position guard -------------------------------------------------------

export interface OptionOrphanGuardInput {
  /** true only when the broker itself reports a confirmed error looking up this order (e.g. 404), not any other failure mode. */
  brokerOrderNotFound: boolean
  /** true only when a separate, independently verified broker position query shows an open position for this contract. */
  verifiedOpenPosition: boolean
}

export type OptionOrphanGuardState = 'NOT_ORPHANED' | 'SAFE_TO_VOID' | 'UNKNOWN_HOLD'

/**
 * Mirrors the equity engine's fail-closed orphan handling for options: a missing broker order
 * record is only ever safe to resolve to VOID when no real position can be found for it. If a
 * verified position is still open, the record stays UNKNOWN indefinitely — never automatically
 * voided — regardless of how much time has elapsed.
 */
export function optionOrphanPositionGuard(input: OptionOrphanGuardInput): OptionOrphanGuardState {
  if (!input.brokerOrderNotFound) return 'NOT_ORPHANED'
  return input.verifiedOpenPosition ? 'UNKNOWN_HOLD' : 'SAFE_TO_VOID'
}
