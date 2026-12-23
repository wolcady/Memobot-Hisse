/**
 * V6-EXE-005 — MFE/MAE, implementation shortfall and break-even/trailing/time-expiry exit
 * experiments over already-closed US option PAPER positions.
 *
 * Pure, deterministic, in-memory contract. No broker, provider, order or runtime call, and no
 * change to any existing file: `option-exit.ts`'s live break-even/trailing/time-expiry decision
 * logic and `option-risk.ts`'s risk snapshot are untouched. This module is read-only measurement
 * over caller-supplied, already-recorded trade data — it never informs or alters a live exit
 * decision, never estimates a fill it cannot verify, and never weakens any existing risk gate
 * ("riski zayıflatma yok"): it has no write path into any gate at all.
 *
 * MFE/MAE reuse the exact same risk-normalized formula the existing equity performance ledger
 * already uses (`server/monitor/ledger.ts`): up = (price - entry) / risk, down = (price - entry) /
 * risk, with risk = entry - stop. For options this is evaluated over the observed bid stream
 * (the same side `option-exit.ts`'s own `peakBid` tracking already uses), not intrabar highs/lows,
 * since option quotes are point observations, not daily bars.
 *
 * Implementation shortfall is the gap between the exit level a policy decided on (an armed stop,
 * a target, or the bid observed at the moment the decision fired) and the actual broker-confirmed
 * fill: positive is a real cost (worse than decided), negative is price improvement.
 */
import type { UsOptionExitReason } from './us-market.ts'

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits

// --- MFE / MAE ------------------------------------------------------------------------------

export interface OptionExcursionQuote { at: string; bid: number }

export interface OptionExcursionInput {
  entry: number
  stop: number
  /** All bid observations during the holding period, in non-decreasing time order. */
  quotes: readonly OptionExcursionQuote[]
}

export interface OptionExcursionResult {
  status: 'READY' | 'BLOCKED'
  reasons: string[]
  mfeR: number | null
  maeR: number | null
  sampleCount: number
}

export function optionTradeExcursion(input: OptionExcursionInput): OptionExcursionResult {
  const reasons: string[] = []
  const { entry, stop, quotes } = input
  if (!finite(entry) || entry <= 0) reasons.push('GİRİŞ_FİYATI_GEÇERSİZ')
  if (!finite(stop) || stop <= 0) reasons.push('STOP_GEÇERSİZ')
  if (finite(entry) && finite(stop) && entry <= stop) reasons.push('RİSK_SIFIR_VEYA_NEGATİF')
  if (!Array.isArray(quotes) || quotes.length === 0) reasons.push('KOTASYON_DİZİSİ_BOŞ_VEYA_GEÇERSİZ')
  if (reasons.length) return { status: 'BLOCKED', reasons, mfeR: null, maeR: null, sampleCount: 0 }

  const risk = entry - stop
  let lastAt = -Infinity
  let mfeR: number | null = null
  let maeR: number | null = null
  for (const quote of quotes) {
    const at = Date.parse(quote.at)
    if (!Number.isFinite(at) || at < lastAt || !finite(quote.bid) || quote.bid < 0) {
      return { status: 'BLOCKED', reasons: ['KOTASYON_SIRASI_VEYA_DEĞERİ_GEÇERSİZ'], mfeR: null, maeR: null, sampleCount: 0 }
    }
    lastAt = at
    const r = round((quote.bid - entry) / risk, 4)
    mfeR = mfeR === null ? r : Math.max(mfeR, r)
    maeR = maeR === null ? r : Math.min(maeR, r)
  }
  return { status: 'READY', reasons: [], mfeR, maeR, sampleCount: quotes.length }
}

// --- Implementation shortfall ----------------------------------------------------------------

export interface OptionShortfallInput {
  /** The exit price the policy decided on (armed stop/target level, or the bid observed when the decision fired). */
  decisionReferencePrice: number
  /** The actual broker-confirmed average fill price for the exit leg. */
  realizedFillPrice: number
  quantity: number
  /** Standard US equity option multiplier; any other value is unverified here and fails closed. */
  multiplier: number
}

export interface OptionShortfallResult {
  status: 'READY' | 'BLOCKED'
  reasons: string[]
  /** Positive = real cost (realized worse than decided); negative = price improvement. */
  shortfallUsd: number | null
  shortfallPercent: number | null
}

export function optionImplementationShortfall(input: OptionShortfallInput): OptionShortfallResult {
  const reasons: string[] = []
  const { decisionReferencePrice, realizedFillPrice, quantity, multiplier } = input
  if (!finite(decisionReferencePrice) || decisionReferencePrice <= 0) reasons.push('KARAR_REFERANS_FİYATI_GEÇERSİZ')
  if (!finite(realizedFillPrice) || realizedFillPrice < 0) reasons.push('GERÇEKLEŞEN_DOLUM_FİYATI_GEÇERSİZ')
  if (!Number.isSafeInteger(quantity) || quantity < 1) reasons.push('ADET_GEÇERSİZ')
  if (multiplier !== 100) reasons.push('ÇARPAN_DOĞRULANAMADI')
  if (reasons.length) return { status: 'BLOCKED', reasons, shortfallUsd: null, shortfallPercent: null }

  const shortfallUsd = round((decisionReferencePrice - realizedFillPrice) * multiplier * quantity, 2)
  const shortfallPercent = round((decisionReferencePrice - realizedFillPrice) * 100 / decisionReferencePrice, 3)
  return { status: 'READY', reasons: [], shortfallUsd, shortfallPercent }
}

// --- Exit-policy experiment summary (break-even / trailing / time-expiry comparison) ----------

export interface OptionExitExperimentRecord {
  reason: UsOptionExitReason | null
  excursion: OptionExcursionResult
  shortfall: OptionShortfallResult
  /** Caller-computed realized return percent for this closed trade. */
  returnPercent: number
}

export interface OptionExitExperimentBucket {
  reason: string
  trades: number
  averageMfeR: number | null
  averageMaeR: number | null
  averageShortfallUsd: number | null
  averageReturnPercent: number | null
  winRate: number | null
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : round(values.reduce((sum, v) => sum + v, 0) / values.length, 4)
}

/**
 * Buckets already-closed trades by their exit reason and reports simple averages, so that
 * break-even, trailing and time/expiry exit policy variants can be compared against each other on
 * real recorded outcomes. A record whose excursion or shortfall measurement is itself BLOCKED
 * (unverifiable data) is excluded from that bucket's averages rather than estimated.
 */
export function summarizeOptionExitExperiments(records: readonly OptionExitExperimentRecord[]): OptionExitExperimentBucket[] {
  const byReason = new Map<string, OptionExitExperimentRecord[]>()
  for (const record of records) {
    const key = record.reason ?? 'UNKNOWN'
    const list = byReason.get(key) ?? []
    list.push(record)
    byReason.set(key, list)
  }
  return [...byReason.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([reason, rows]) => {
    const verified = rows.filter(r => r.excursion.status === 'READY')
    const verifiedShortfall = rows.filter(r => r.shortfall.status === 'READY')
    return {
      reason,
      trades: rows.length,
      averageMfeR: average(verified.flatMap(r => r.excursion.mfeR === null ? [] : [r.excursion.mfeR])),
      averageMaeR: average(verified.flatMap(r => r.excursion.maeR === null ? [] : [r.excursion.maeR])),
      averageShortfallUsd: average(verifiedShortfall.flatMap(r => r.shortfall.shortfallUsd === null ? [] : [r.shortfall.shortfallUsd])),
      averageReturnPercent: average(rows.map(r => r.returnPercent)),
      winRate: rows.length === 0 ? null : round(rows.filter(r => r.returnPercent > 0).length * 100 / rows.length, 2),
    }
  })
}
