/**
 * V6-EXE-001 — BIST recommendation surface: target/stop tracking, delay labeling and paper simulation.
 *
 * Pure, deterministic, in-memory contract. Consumes BQT-005 PAPER_CANDIDATE rows only (entry/stop/take
 * reference prices and the entry/expiry window already computed there); no broker, database, order,
 * model-activation or runtime call of its own. No BIST orders: `execution` is always 'NO_ORDERS' and
 * `activationEligible` is always false on input, never upgraded here.
 *
 * This module and its state never read, derive from or expose the user's own recorded trade history:
 * the recommendation/simulation surface and the user's own ledger are kept fully separate contracts,
 * by construction (no import, no shared type, no shared store) and by a static source check in the
 * test file, which guards this file's text against reintroducing that coupling by name.
 *
 * Delay label reflects the freshness of the quote used to evaluate a recommendation right now, not the
 * signal's own latency window (entryValidFrom/expiresAt already encode that). It never upgrades a stale
 * or unknown quote to a trusted touch: a target/stop touch, or an entry, is only ever recorded from a
 * REALTIME or DELAYED observation. A STALE or UNKNOWN observation can still expire a recommendation on
 * time alone, but never resolves it to TARGET_HIT or STOP_HIT and never starts one.
 *
 * State machine (monotone; a terminal state never leaves, and advance() is idempotent on it):
 *   PENDING_ENTRY -> ACTIVE          (entry window open, trusted quote observed)
 *   PENDING_ENTRY -> EXPIRED         (entry window elapsed, never entered)
 *   ACTIVE        -> TARGET_HIT | STOP_HIT   (trusted quote touches the take/stop reference)
 *   ACTIVE        -> EXPIRED         (horizon elapsed without a touch)
 *
 * Simulation is a paper reconstruction only: exits are booked at the signal's own stop/take reference
 * price (never the raw touch price), explicitly labelled SIMULATION_NOT_REAL_ORDER. An expiry exit is
 * booked at the last trusted quote only when one is available for that cycle; otherwise the exit price
 * stays unknown rather than assumed.
 */
export type DelayLabel = 'REALTIME' | 'DELAYED' | 'STALE' | 'UNKNOWN'
export type RecommendationState = 'PENDING_ENTRY' | 'ACTIVE' | 'TARGET_HIT' | 'STOP_HIT' | 'EXPIRED'
export const terminalStates: readonly RecommendationState[] = ['TARGET_HIT', 'STOP_HIT', 'EXPIRED']
export const isTerminal = (state: RecommendationState): boolean => terminalStates.includes(state)

/** BQT-005 output row, narrowed to what this surface consumes. Never read as an order. */
export interface CandidateSignal {
  id: string
  instrumentId: string
  strategy: string
  horizon: number
  entryValidFrom: number
  expiresAt: number
  entryReferenceMinor: number
  stopReferenceMinor: number
  takeReferenceMinor: number
  status: 'PAPER_CANDIDATE'
  activationEligible: false
}

export interface DelayPolicy { realtimeMaxMs: number; delayedMaxMs: number }
export interface Quote { priceMinor: number; observedAt: number; source: string; feedLatencyMs: number | null }

export interface SimulatedExit { exitMinor: number; grossReturn: number; note: 'SIMULATION_NOT_REAL_ORDER' }

export interface Recommendation {
  id: string
  instrumentId: string
  strategy: string
  horizon: number
  entryValidFrom: number
  expiresAt: number
  entryReferenceMinor: number
  stopReferenceMinor: number
  takeReferenceMinor: number
  state: RecommendationState
  delayLabel: DelayLabel
  enteredAt: number | null
  resolvedAt: number | null
  lastObservedAt: number | null
  lastQuoteSource: string | null
  reasons: string[]
  simulation: SimulatedExit | null
  execution: 'NO_ORDERS'
}

export interface TrackingInput {
  now: number
  policy: DelayPolicy
  /** This cycle's freshly supplied BQT-005 candidates; already-tracked ids are a no-op, not a reset. */
  candidates: readonly CandidateSignal[]
  /** Full prior recommendation set (every id tracked so far, terminal ones included). */
  prior: readonly Recommendation[]
  /** Latest quote per instrumentId this cycle; absent or null means no quote observed this cycle. */
  quotes: Readonly<Record<string, Quote | null | undefined>>
}

export interface TrackingResult {
  recommendations: Recommendation[]
  admitted: number
  reasons: string[]
}

function delayLabel(now: number, quote: Quote | null | undefined, policy: DelayPolicy): DelayLabel {
  if (!quote || !Number.isFinite(quote.priceMinor) || quote.priceMinor <= 0 ||
    !Number.isFinite(quote.observedAt) || quote.observedAt > now || !quote.source?.trim()) return 'UNKNOWN'
  const declared = quote.feedLatencyMs
  const declaredAge = Number.isFinite(declared as number) && (declared as number) >= 0 ? (declared as number) : Infinity
  const age = Math.max(declaredAge, now - quote.observedAt)
  if (!Number.isFinite(age)) return 'UNKNOWN'
  if (age <= policy.realtimeMaxMs) return 'REALTIME'
  if (age <= policy.delayedMaxMs) return 'DELAYED'
  return 'STALE'
}
const trusted = (label: DelayLabel): boolean => label === 'REALTIME' || label === 'DELAYED'

function admit(c: CandidateSignal): Recommendation | { reason: string } {
  if (!c.id?.trim() || !c.instrumentId?.trim() || !c.strategy?.trim() ||
    c.status !== 'PAPER_CANDIDATE' || c.activationEligible !== false) {
    return { reason: 'MALFORMED_CANDIDATE:' + (c.id ?? '?') }
  }
  if (![c.entryValidFrom, c.expiresAt, c.entryReferenceMinor, c.stopReferenceMinor, c.takeReferenceMinor].every(Number.isFinite) ||
    c.expiresAt <= c.entryValidFrom || c.entryReferenceMinor <= 0 || c.stopReferenceMinor <= 0 || c.takeReferenceMinor <= 0 ||
    c.stopReferenceMinor >= c.entryReferenceMinor || c.takeReferenceMinor <= c.entryReferenceMinor) {
    return { reason: 'INVALID_PRICE_LEVELS:' + c.id }
  }
  return {
    id: c.id, instrumentId: c.instrumentId, strategy: c.strategy, horizon: c.horizon,
    entryValidFrom: c.entryValidFrom, expiresAt: c.expiresAt,
    entryReferenceMinor: c.entryReferenceMinor, stopReferenceMinor: c.stopReferenceMinor, takeReferenceMinor: c.takeReferenceMinor,
    state: 'PENDING_ENTRY', delayLabel: 'UNKNOWN', enteredAt: null, resolvedAt: null,
    lastObservedAt: null, lastQuoteSource: null, reasons: [], simulation: null, execution: 'NO_ORDERS',
  }
}

function advance(rec: Recommendation, now: number, policy: DelayPolicy, quote: Quote | null | undefined): Recommendation {
  if (isTerminal(rec.state)) return rec
  const label = delayLabel(now, quote, policy)
  const observedThisCycle = label !== 'UNKNOWN'
  const base: Recommendation = {
    ...rec, delayLabel: label, reasons: [],
    lastObservedAt: observedThisCycle ? now : rec.lastObservedAt,
    lastQuoteSource: observedThisCycle ? quote!.source : rec.lastQuoteSource,
  }
  if (rec.state === 'PENDING_ENTRY') {
    if (now >= rec.expiresAt) return { ...base, state: 'EXPIRED', resolvedAt: now, reasons: ['ENTRY_WINDOW_ELAPSED'] }
    if (now >= rec.entryValidFrom) {
      if (trusted(label) && quote) return { ...base, state: 'ACTIVE', enteredAt: now }
      base.reasons.push('ENTRY_WINDOW_OPEN_QUOTE_UNTRUSTED')
    }
    return base
  }
  // ACTIVE
  if (trusted(label) && quote) {
    if (quote.priceMinor <= rec.stopReferenceMinor) {
      return {
        ...base, state: 'STOP_HIT', resolvedAt: now,
        simulation: { exitMinor: rec.stopReferenceMinor, grossReturn: rec.stopReferenceMinor / rec.entryReferenceMinor - 1, note: 'SIMULATION_NOT_REAL_ORDER' },
      }
    }
    if (quote.priceMinor >= rec.takeReferenceMinor) {
      return {
        ...base, state: 'TARGET_HIT', resolvedAt: now,
        simulation: { exitMinor: rec.takeReferenceMinor, grossReturn: rec.takeReferenceMinor / rec.entryReferenceMinor - 1, note: 'SIMULATION_NOT_REAL_ORDER' },
      }
    }
  } else {
    base.reasons.push('QUOTE_UNTRUSTED_NO_TOUCH_CHECK')
  }
  if (now >= rec.expiresAt) {
    const exit = trusted(label) && quote
      ? { exitMinor: quote.priceMinor, grossReturn: quote.priceMinor / rec.entryReferenceMinor - 1, note: 'SIMULATION_NOT_REAL_ORDER' as const }
      : null
    return {
      ...base, state: 'EXPIRED', resolvedAt: now, simulation: exit,
      reasons: [...base.reasons, exit ? 'HORIZON_EXPIRED_MARKED_TO_LAST_QUOTE' : 'HORIZON_EXPIRED_EXIT_PRICE_UNKNOWN'],
    }
  }
  return base
}

export function trackBistRecommendations(input: TrackingInput): TrackingResult {
  const reasons: string[] = []
  const timeOk = Number.isFinite(input.now)
  if (!timeOk) reasons.push('INVALID_EVALUATION_TIME')
  const policyOk = Number.isFinite(input.policy?.realtimeMaxMs) && input.policy.realtimeMaxMs >= 0 &&
    Number.isFinite(input.policy?.delayedMaxMs) && input.policy.delayedMaxMs >= input.policy.realtimeMaxMs
  if (!policyOk) reasons.push('DELAY_POLICY_INVALID')
  const byId = new Map(input.prior.map(r => [r.id, r]))
  if (byId.size !== input.prior.length) reasons.push('DUPLICATE_PRIOR_ID')
  const priorIds = new Set(byId.keys())
  let admitted = 0
  const seenThisBatch = new Set<string>()
  for (const c of input.candidates) {
    if (seenThisBatch.has(c.id)) { reasons.push('DUPLICATE_CANDIDATE_ID:' + c.id); continue }
    seenThisBatch.add(c.id)
    if (priorIds.has(c.id)) continue // already tracked; re-supply is a no-op, never a reset
    const result = admit(c)
    if ('reason' in result) { reasons.push(result.reason); continue }
    byId.set(c.id, result); admitted++
  }
  const canAdvance = timeOk && policyOk
  const recommendations = [...byId.values()]
    .map(rec => canAdvance ? advance(rec, input.now, input.policy, input.quotes[rec.instrumentId]) : rec)
    .sort((a, b) => a.id.localeCompare(b.id))
  return { recommendations, admitted, reasons: [...new Set(reasons)] }
}
