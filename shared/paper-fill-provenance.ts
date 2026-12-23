/**
 * V6-EXE-002 — US equity PAPER fill provenance separation (V6-XPH-0036).
 *
 * Pure, deterministic classifier; no network, broker, order or database call of its own. It only
 * classifies an observation already produced elsewhere.
 *
 * A fill, exit or realized-PnL observation is reported as BROKER_PAPER_VERIFIED only when all of these
 * hold: it is tagged with the one source that names the existing, already-accepted Alpaca paper-broker
 * reconciliation path (server/us/paper-orders.ts: submit()/reconcile()/evolve()); it carries a concrete
 * non-empty broker status string; and its observation timestamp is chronologically sane (on or after the
 * order's own creation time, not in the future). Every other source — an offline forward-shadow replay,
 * a virtual/book reconstruction, or a caller that cannot name its source at all — collapses to
 * SYNTHETIC_REPLAY, VIRTUAL or UNKNOWN and can never be upgraded to BROKER_PAPER_VERIFIED downstream by
 * this function; nor can a correctly-tagged broker source that fails the status/time check, which fails
 * closed to UNKNOWN rather than fabricating a verification it cannot actually support.
 */
export type PaperFillSource = 'ALPACA_PAPER_API' | 'OFFLINE_REPLAY' | 'VIRTUAL_BOOK' | (string & {})
export type PaperFillProvenance = 'BROKER_PAPER_VERIFIED' | 'VIRTUAL' | 'SYNTHETIC_REPLAY' | 'UNKNOWN'

export interface PaperFillObservation {
  source: PaperFillSource
  brokerStatus: string | null
  observedAt: string | null
  createdAt: string
  now: number
}

export function classifyPaperFillProvenance(input: PaperFillObservation): PaperFillProvenance {
  const { source, brokerStatus, observedAt, createdAt, now } = input
  if (source === 'ALPACA_PAPER_API') {
    const created = Date.parse(createdAt)
    const observed = observedAt === null ? NaN : Date.parse(observedAt)
    const sane = Number.isFinite(created) && Number.isFinite(observed) && observed >= created && observed <= now
    return sane && typeof brokerStatus === 'string' && brokerStatus.trim() !== '' ? 'BROKER_PAPER_VERIFIED' : 'UNKNOWN'
  }
  if (source === 'OFFLINE_REPLAY') return 'SYNTHETIC_REPLAY'
  if (source === 'VIRTUAL_BOOK') return 'VIRTUAL'
  return 'UNKNOWN'
}
