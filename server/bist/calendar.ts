import type { Timeframe } from '../../shared/bist.ts'
import { DataFailure, object } from './provider.ts'

const dateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
})

export const iso = (ms: number) => new Date(ms).toISOString()
export const localDay = (date: number) => dateFormatter.format(date)
export const shiftDay = (day: string, offset: number) =>
  iso(Date.parse(day) + offset * 86_400_000).slice(0, 10)
export const monday = (day: string) => shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7))

export function opportunityCloseDay(now: number) {
  const today = localDay(now)
  // This is the refresh boundary. The price series supplies actual session dates.
  let day = now >= Date.parse(today + 'T18:30:00+03:00') ? today : shiftDay(today, -1)
  while ([0, 6].includes(new Date(day).getUTCDay())) day = shiftDay(day, -1)
  return day
}

export function utcTime(value: unknown): string {
  if (typeof value !== 'string') throw new DataFailure('SCHEMA_ERROR')
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  const ms = Date.parse(value)
  if (!match || !Number.isFinite(ms) || shiftDay(match[1], 0) !== match[1]) throw new DataFailure('SCHEMA_ERROR')
  return iso(ms)
}

export interface Slot {
  start: string
  end: string
}

export interface PeriodSlot extends Slot {
  bars: Slot[]
}

export type Schedule = Record<Timeframe, PeriodSlot[]> & { from: string; through: string }

function parseDay(date: string, input: unknown): Slot[] {
  const { bars } = object(input)
  if (!Array.isArray(bars)) throw new DataFailure('CALENDAR_UNVERIFIED')
  let previousEnd = ''
  return bars.map((item): Slot => {
    const raw = object(item)
    const start = utcTime(raw.start)
    const end = utcTime(raw.end)
    const duration = Date.parse(end) - Date.parse(start)
    if (localDay(Date.parse(start)) !== date || localDay(Date.parse(end) - 1) !== date ||
      start < previousEnd || duration <= 0 || duration > 900_000) throw new DataFailure('CALENDAR_UNVERIFIED')
    previousEnd = end
    return { start, end }
  })
}

const span = (bars: Slot[]): PeriodSlot => ({ start: bars[0].start, end: bars[bars.length - 1].end, bars })

export function readCalendar(input: unknown, from: string, through: string, reference: string): Schedule {
  try {
    const payload = object(input)
    if (payload.reference !== reference || payload.timezone !== 'Europe/Istanbul' || !Array.isArray(payload.days)) {
      throw new DataFailure('CALENDAR_UNVERIFIED')
    }
    const days = new Map<string, Slot[]>()
    for (const value of payload.days) {
      const day = object(value)
      if (typeof day.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day.date) ||
        day.date < from || day.date > through || days.has(day.date)) throw new DataFailure('CALENDAR_UNVERIFIED')
      days.set(day.date, parseDay(day.date, day))
    }
    const schedule: Schedule = { '15m': [], '1d': [], '1w': [], from, through }
    let week: Slot[] = []

    for (let date = from; date <= through; date = shiftDay(date, 1)) {
      const bars = days.get(date)
      if (!bars) throw new DataFailure('CALENDAR_UNVERIFIED')
      schedule['15m'].push(...bars.map((bar) => span([bar])))
      if (bars.length) schedule['1d'].push(span(bars))
      week.push(...bars)
      if (new Date(date).getUTCDay() === 0) {
        if (week.length) schedule['1w'].push(span(week))
        week = []
      }
    }
    return schedule
  } catch {
    throw new DataFailure('CALENDAR_UNVERIFIED')
  }
}
