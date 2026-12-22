import type { OptionEventCalendar } from './option-events.ts'
import { calendarCurrent } from './option-events.ts'

export type CrushRisk = 'ELEVATED' | 'NOT_ELEVATED' | 'UNKNOWN'
export type EarningsExposure = 'EVENT_BEFORE_OR_ON_EXPIRY' | 'NO_MATCHING_EVENT_IN_COVERED_WINDOW' | 'UNKNOWN'
export type EventIvRisk = {
  version: 'event-iv-risk-v1'
  symbol: string
  evaluatedAt: string
  expiry: string
  calendarCoverageThrough: string | null
  earningsExposure: EarningsExposure
  ivCrushRisk: CrushRisk
  status: 'RISK_PRESENT' | 'NO_FLAG_IN_COVERED_WINDOW' | 'UNKNOWN'
  clearanceAllowed: false
  reasons: string[]
}

const ny = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const iso = (time: number) => new Date(time).toISOString()
function dateOnly(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && iso(Date.parse(value)).slice(0, 10) === value
}

/** Research annotation only. It never clears an option for selection or trading. */
export function assessEventIvRisk(input: {
  symbol: string
  expiry: string
  calendar: OptionEventCalendar | undefined
  ivCrushRisk: CrushRisk
  now: number
}): EventIvRisk {
  const { symbol, expiry, calendar, ivCrushRisk, now } = input
  if (!/^[A-Z0-9.-]{1,16}$/.test(symbol) || !dateOnly(expiry) || !Number.isFinite(now) ||
      now < 0 || !['ELEVATED', 'NOT_ELEVATED', 'UNKNOWN'].includes(ivCrushRisk)) throw new Error('invalid event-risk input')
  const today = ny.format(now)
  if (expiry < today) throw new Error('expired contract')
  const current = calendarCurrent(calendar, now)
  const coversExpiry = current && dateOnly(calendar?.to) && calendar!.to >= expiry
  const matching = coversExpiry && calendar!.earnings.some((event) =>
    event.symbol.toUpperCase() === symbol.toUpperCase() && dateOnly(event.day) && event.day >= today && event.day <= expiry)
  const earningsExposure: EarningsExposure = !coversExpiry ? 'UNKNOWN' : matching
    ? 'EVENT_BEFORE_OR_ON_EXPIRY' : 'NO_MATCHING_EVENT_IN_COVERED_WINDOW'
  const reasons: string[] = []
  if (!coversExpiry) reasons.push('TAKVİM_KAPSAMI_VADEYE_YETMİYOR')
  if (matching) reasons.push('BİLANÇO_VADE_ÖNCESİ_VEYA_VADE_GÜNÜNDE')
  if (ivCrushRisk === 'ELEVATED') reasons.push('IV_CRUSH_RİSKİ_YÜKSEK')
  if (ivCrushRisk === 'UNKNOWN') reasons.push('IV_CRUSH_KANITI_YETERSİZ')
  const status: EventIvRisk['status'] = matching || ivCrushRisk === 'ELEVATED' ? 'RISK_PRESENT' :
    earningsExposure === 'NO_MATCHING_EVENT_IN_COVERED_WINDOW' && ivCrushRisk === 'NOT_ELEVATED'
      ? 'NO_FLAG_IN_COVERED_WINDOW' : 'UNKNOWN'
  return {
    version: 'event-iv-risk-v1', symbol: symbol.toUpperCase(), evaluatedAt: iso(now), expiry,
    calendarCoverageThrough: current && dateOnly(calendar?.to) ? calendar!.to : null,
    earningsExposure, ivCrushRisk, status, clearanceAllowed: false, reasons,
  }
}
