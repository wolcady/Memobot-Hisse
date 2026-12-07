import type { MarketCandleFrame } from '../../shared/market-candles.ts'
import { localDay, monday, shiftDay } from '../bist/calendar.ts'
import { combineOhlcv } from '../bist/candles.ts'
import { calendarKnown, sessionFor } from '../monitor/calendar.ts'

export const baseCandleMs = 15 * 60_000

export interface ArchiveBar {
  start: number
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface ReplayPeriod {
  start: number
  end: number
  session: string
  sourceStarts: number[]
}

const nativeParts = { '15m': 1, '30m': 2, '1h': 4, '4h': 16 } as const

export function sessionBounds(day: string) {
  const session = sessionFor(day)
  return session && { open: Date.parse(session.openAt), end: Date.parse(session.continuousEndAt) }
}

function period(start: number, end: number, session: string): ReplayPeriod {
  return { start, end, session,
    sourceStarts: Array.from({ length: (end - start) / baseCandleMs }, (_, i) => start + i * baseCandleMs) }
}

function weeklyPeriods(first: string, last: string, through: number) {
  const weeks: ReplayPeriod[] = []
  for (let week = monday(first); week <= last; week = shiftDay(week, 7)) {
    if (!calendarKnown(week) || !calendarKnown(shiftDay(week, 4))) continue
    const sessions: ReplayPeriod[] = []
    for (let day = week; day <= shiftDay(week, 4); day = shiftDay(day, 1)) {
      const times = sessionBounds(day)
      if (times) sessions.push(period(times.open, times.end, day))
    }
    const open = sessions[0]
    const close = sessions.at(-1)
    if (open && close && close.end <= through) weeks.push({
      start: open.start, end: close.end, session: week, sourceStarts: sessions.flatMap(item => item.sourceStarts),
    })
  }
  return weeks
}

export function replayPeriods(firstAt: number, lastAt: number, through: number, frame: MarketCandleFrame): ReplayPeriod[] {
  const first = localDay(firstAt)
  const last = localDay(lastAt)
  if (frame === '1w') return weeklyPeriods(first, last, through)
  const periods: ReplayPeriod[] = []
  for (let day = first; day <= last; day = shiftDay(day, 1)) {
    const times = sessionBounds(day)
    if (!times) continue
    const duration = frame === '1d' ? times.end - times.open : nativeParts[frame] * baseCandleMs
    for (let start = times.open; start + duration <= Math.min(times.end, through); start += duration) {
      periods.push(period(start, start + duration, day))
    }
  }
  return periods
}

export function mergeReplayBars(periods: ReplayPeriod[], rows: ArchiveBar[]) {
  const source = new Map(rows.map(row => [row.start, row]))
  return periods.map(item => {
    const bars = item.sourceStarts.map(start => source.get(start))
    if (!bars.every(bar => bar !== undefined)) return null
    const merged = combineOhlcv(bars.map(bar => ({ ...bar, volume: bar.volume ?? 0 })))
    return merged ? { ...merged, start: item.start, volume: bars.every(bar => bar.volume !== null) ? merged.volume : null } : null
  })
}
