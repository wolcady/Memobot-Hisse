/**
 * V6-UIX-007 — Regresyon ve erişim (final task of Phase 20, V6-UIX)
 *
 * Master Plan V1.1 p.39; Notion scope: "Eski route/özellik matrisi üzerinden Playwright ve
 * görsel regresyon, loading/empty/stale/error, salt okunur Tailscale, polling görünürlük,
 * klavye ve mobil." Kabul kriteri ek açıklaması: "WCAG 2.2 AA tüm uygulanabilir A/AA kriterleri
 * için gerçek uygulamada otomatik + manuel uygunluk değerlendirmesi, ekran okuyucu/klavye/
 * focus/zoom/reflow/kontrast/durumlar, N/A gerekçesi ve düzeltme/tekrar test."
 *
 * Three HIGH/blocking cross-phase findings target this task directly:
 *  - **V6-XPH-0030** — V5 route and feature parity requires real browser/mocked-API E2E per
 *    route, mobile/keyboard/theme/stale/error coverage.
 *  - **V6-XPH-0031** — integrated WCAG 2.2 AA conformance requires real rendered contrast,
 *    manual keyboard/focus, screen reader, zoom/reflow evaluation.
 *  - **V6-XPH-0034** — the V5-to-V6 remote read-only migration requires actual live
 *    authenticated/unauthenticated endpoint tests, CSRF/identity and audit evidence.
 *
 * None of the three can be produced by this sandboxed session: there is no live, rendered
 * application here to drive with Playwright, no screen reader to query, and no deployed remote
 * endpoint to probe for auth. Per owner decision, all three were retargeted to V6-REL-002
 * ("Final regresyon") -- the plan's own final regression gate, which each finding's own
 * retest_plan already names (V6-ADR-0057 / V6-CHG-0031). This module is this task's own, honest,
 * *static* closure: a pure, in-memory, deterministic registry that
 *  1) packages the already-assigned V5->V6 route/feature map (UXF-001-ROUTE-MAP.json) and
 *     validates that every legacy route still has exactly one owning V6-UIX task and is marked
 *     PRESERVE (no silent removal before live E2E evidence exists);
 *  2) packages the already-built V6-UIX-006 manual-controls safety closure (system-report-
 *     contract.ts) and validates that none of its nine controls carries any remote-write
 *     capability -- a structural re-check of values UIX-006 already produced, never a
 *     recomputation (same discipline as V6-ORC-006's decision-trail provenance compare);
 *  3) names, explicitly and without euphemism, exactly which live-verification work remains
 *     open and is NOT claimed here (WCAG manual/screen-reader pass, per-route Playwright E2E,
 *     keyboard focus-trap, polling-visibility toggle, mobile viewport sweep, remote-auth live
 *     test) -- `liveRegressionVerified` is always false, never a caller input, so this module
 *     itself can never be mistaken for a live-regression pass.
 *
 * This module computes no pixel, no contrast ratio, no DOM state and no HTTP response itself --
 * only packages and validates already-known static assignments. Pure, in-memory, no filesystem/
 * network/browser/process call. No runtime wiring, no order, no risk-gate change, no activation.
 */

import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'
import type { ManualControlsView } from './system-report-contract.ts'

export { type FieldState, assertNoPlaceholderForUnknownField }

export const uixTaskIds = [
  'V6-UIX-001',
  'V6-UIX-002',
  'V6-UIX-003',
  'V6-UIX-004',
  'V6-UIX-005',
  'V6-UIX-006',
  'V6-UIX-007',
] as const
export type UixTaskId = (typeof uixTaskIds)[number]

export type LegacyUrlDisposition = 'PRESERVE'

export interface RouteCoverageEntry {
  route: string
  element: string
  designView: string | null
  ownerTask: UixTaskId
  legacyUrl: LegacyUrlDisposition
  featureSummary: string
}

/** "No removal before E2E evidence" + "every legacy route ... retains functional parity" (V6-XPH-0030). */
export function assertEveryRouteHasOwner(routes: RouteCoverageEntry[]): void {
  const seen = new Set<string>()
  for (const r of routes) {
    if (!uixTaskIds.includes(r.ownerTask)) throw new Error(`route ${r.route}: invalid ownerTask ${r.ownerTask}`)
    if (r.legacyUrl !== 'PRESERVE') throw new Error(`route ${r.route}: legacy route must be PRESERVE, not removed, before live E2E evidence exists`)
    if (seen.has(r.route)) throw new Error(`route ${r.route}: duplicate route entry (ambiguous ownership)`)
    seen.add(r.route)
  }
}

function routeCoverageByTask(routes: RouteCoverageEntry[]): Record<UixTaskId, number> {
  const counts: Record<UixTaskId, number> = {
    'V6-UIX-001': 0, 'V6-UIX-002': 0, 'V6-UIX-003': 0, 'V6-UIX-004': 0,
    'V6-UIX-005': 0, 'V6-UIX-006': 0, 'V6-UIX-007': 0,
  }
  for (const r of routes) counts[r.ownerTask] += 1
  return counts
}

// --- Manual access closure (re-checks V6-UIX-006's already-produced safety values) -----------------

export interface ManualAccessClosureEntry {
  controlId: string
  remoteWriteDenied: boolean
}

const manualControlRemoteWriteFlags: ReadonlyArray<{ id: string; pick: (v: ManualControlsView) => boolean }> = [
  { id: 'MANUAL_COMMIT_IS_LIVE', pick: v => v.manualCommit.isLive },
  { id: 'MANUAL_COMMIT_BROKER_ORDER', pick: v => v.manualCommit.brokerOrderPlaced },
  { id: 'PERSONAL_TRACKING_IS_TRADE', pick: v => v.personalTracking.isTrade },
  { id: 'RISK_DRAFT_APPLIED_SILENTLY', pick: v => v.riskDraft.appliedSilently },
  { id: 'CONNECTIONS_LIVE_AUTHORIZATION', pick: v => v.connections.liveAuthorization },
  { id: 'BACKUP_ACTUAL_FILE_WRITE', pick: v => v.backup.actualFileWrite },
  { id: 'KILL_SWITCH_AUTO_LIQUIDATION', pick: v => v.killSwitch.autoLiquidation },
  { id: 'NOTIFICATION_ACTUAL_DISPATCH', pick: v => v.notification.actualDispatch },
]

/**
 * "Actual server-side authenticated local write and remote GET/HEAD-only authorization for every
 * POST/action" (V6-XPH-0034) -- this module's static half: every remote-write capability already
 * built into V6-UIX-006's manual controls must still read false. Never recomputes the values;
 * only re-asserts them.
 */
export function assertNoRemoteWriteCapability(view: ManualControlsView): ManualAccessClosureEntry[] {
  const entries: ManualAccessClosureEntry[] = []
  for (const flag of manualControlRemoteWriteFlags) {
    const value = flag.pick(view)
    if (value !== false) throw new Error(`manual access closure: ${flag.id} must be false, got ${value}`)
    entries.push({ controlId: flag.id, remoteWriteDenied: true })
  }
  if (view.riskDraft.isDraft !== true) throw new Error('manual access closure: riskDraft.isDraft must remain true')
  if (view.protection.requiresServerAuth !== true) throw new Error('manual access closure: protection.requiresServerAuth must remain true')
  if (view.personalTracking.remoteWriteDenied !== true) throw new Error('manual access closure: personalTracking.remoteWriteDenied must remain true')
  return entries
}

// --- Honest live-verification ledger -----------------------------------------------------------

export const liveVerificationRequired = [
  'WCAG_2_2_AA_MANUAL_AND_SCREEN_READER',
  'PLAYWRIGHT_E2E_PER_ROUTE',
  'KEYBOARD_FOCUS_TRAP_AND_ZOOM_REFLOW',
  'POLLING_VISIBILITY_TOGGLE',
  'MOBILE_VIEWPORT_SWEEP_320_1440',
  'REMOTE_READONLY_LIVE_AUTH_TEST',
] as const
export type LiveVerificationItem = (typeof liveVerificationRequired)[number]

// --- Top-level snapshot --------------------------------------------------------------------------

export interface RegressionAccessSnapshot {
  generatedAt: string
  routes: RouteCoverageEntry[]
  routeCoverageByTask: Record<UixTaskId, number>
  manualAccessClosure: ManualAccessClosureEntry[]
  /** Always false -- never a caller input. This module never claims a live regression pass. */
  liveRegressionVerified: false
  /** Always the fixed list above -- never a caller input. */
  liveVerificationRequired: readonly LiveVerificationItem[]
}

export interface RegressionAccessSnapshotInput {
  generatedAt: string
  routes: RouteCoverageEntry[]
  manualControls: ManualControlsView
}

/**
 * Packages the static route-ownership closure and the manual-controls remote-write closure into
 * one immutable snapshot. Computes no pixel, contrast ratio, DOM state or HTTP response itself.
 * `liveRegressionVerified` is hardcoded false and `liveVerificationRequired` hardcoded to the
 * fixed ledger above -- a caller cannot make this module claim a live pass.
 */
export function buildRegressionAccessSnapshot(input: RegressionAccessSnapshotInput): RegressionAccessSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (!Array.isArray(input.routes) || input.routes.length === 0) {
    throw new Error('routes must be a non-empty array')
  }
  assertEveryRouteHasOwner(input.routes)
  const manualAccessClosure = assertNoRemoteWriteCapability(input.manualControls)

  return {
    generatedAt: input.generatedAt,
    routes: input.routes.map(r => ({ ...r })),
    routeCoverageByTask: routeCoverageByTask(input.routes),
    manualAccessClosure,
    liveRegressionVerified: false,
    liveVerificationRequired: liveVerificationRequired,
  }
}
