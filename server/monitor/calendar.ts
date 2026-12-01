import type { SessionTimes } from '../../shared/monitor.ts'
import { iso, monday, shiftDay } from '../bist/calendar.ts'

// Borsa İstanbul's 2025/2026 holiday table and DHMI's 2027 statutory dates.
const holidays = new Set([
  '2025-01-01', '2025-03-30', '2025-03-31', '2025-04-01', '2025-04-23', '2025-05-01', '2025-05-19',
  '2025-06-06', '2025-06-07', '2025-06-08', '2025-06-09', '2025-07-15', '2025-08-30', '2025-10-29',
  '2026-01-01', '2026-03-20', '2026-03-21', '2026-03-22', '2026-04-23', '2026-05-01', '2026-05-19',
  '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30', '2026-07-15', '2026-08-30', '2026-10-29',
  '2027-01-01', '2027-03-09', '2027-03-10', '2027-03-11', '2027-04-23', '2027-05-01',
  '2027-05-16', '2027-05-17', '2027-05-18', '2027-05-19', '2027-07-15', '2027-08-30', '2027-10-29',
])
const halfDays = new Set([
  '2025-03-29', '2025-06-05', '2025-10-28',
  '2026-03-19', '2026-05-26', '2026-10-28',
  '2027-03-08', '2027-05-15', '2027-10-28',
])

const timeOf = (date: string, time: string) => iso(Date.parse(date + 'T' + time + ':00+03:00'))

export const calendarKnown = (day: string) => day >= '2025-01-01' && day <= '2027-12-31'

export function sessionFor(day: string): SessionTimes | null {
  if (!calendarKnown(day) || [0, 6].includes(new Date(day).getUTCDay()) || holidays.has(day)) return null
  const halfDay = halfDays.has(day)
  return { date: day, halfDay, preOpenAt: timeOf(day, '09:40'), openAt: timeOf(day, '10:00'),
    continuousEndAt: timeOf(day, halfDay ? '12:30' : '18:00'),
    closeAt: timeOf(day, halfDay ? '12:40' : '18:10') }
}

export function adjacentSession(day: string, direction: -1 | 1) {
  for (let date = shiftDay(day, direction); calendarKnown(date); date = shiftDay(date, direction)) {
    const session = sessionFor(date)
    if (session) return session
  }
  return null
}

export function weekEnd(day: string) {
  const next = adjacentSession(day, 1)
  return Boolean(next && monday(next.date) !== monday(day))
}
