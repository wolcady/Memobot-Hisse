import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MarketCandle } from '../../shared/market-candles.ts'
import { iso } from '../bist/calendar.ts'
import { sessionFor } from '../monitor/calendar.ts'
import type { DailyBar } from '../monitor/source.ts'
import { closeFrames, latestClosedDaily, previewFrames } from './borsapy.ts'

const prices = { open: 98, high: 102, low: 96, close: 100, volume: 10_000 }
const bar = (date: string, change: Partial<DailyBar> = {}): DailyBar => ({ date, ...prices, ...change })

test('derives only complete exchange weeks, including a half day and holiday midweek', () => {
  const dates = ['2026-10-23', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-30', '2026-11-02']
  const through = dates.at(-1)!
  const fetchedAt = '2026-11-02T16:00:00.000Z'
  const frames = closeFrames(dates.map(date => bar(date)), through, fetchedAt)
  assert.equal(frames['1d'].bars.length, dates.length)
  assert.equal(frames['1w'].bars.length, 1)
  assert.deepEqual(frames['1w'].bars[0], {
    ...prices, volume: prices.volume * 4,
    start: sessionFor('2026-10-26')!.openAt, end: sessionFor('2026-10-30')!.closeAt,
    sourceAt: sessionFor('2026-10-30')!.closeAt, receivedAt: fetchedAt, delaySeconds: 900,
    session: '2026-10-26', sessionIndex: 0, sessionSize: 1,
  })
  assert.equal(latestClosedDaily(Date.parse('2026-10-28T12:54:00+03:00'))?.date, '2026-10-27')
  assert.equal(latestClosedDaily(Date.parse('2026-10-28T12:55:00+03:00'))?.date, '2026-10-28')
})

test('retains only the contiguous verified history after a gap, duplicate or basis change', () => {
  const dates = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-30']
  const days = dates.map(date => bar(date))
  const through = dates.at(-1)!
  const fetchedAt = '2026-10-30T16:00:00.000Z'
  for (const series of [
    [days[0], ...days.slice(2)],
    [...days, days[1]],
    [days[0], bar(dates[1], { high: 51, low: 48, close: 50, open: 49 }), ...days.slice(2)],
  ]) {
    const frames = closeFrames(series, through, fetchedAt)
    assert.deepEqual(frames['1d'].bars.map(row => row.session), dates.slice(2))
    assert.deepEqual(frames['1w'].bars, [])
  }
  assert.equal(closeFrames(days.slice(0, -1), through, fetchedAt)['1d'].bars.length, 0)
  assert.equal(closeFrames(days, through, '2026-10-30T15:24:00.000Z')['1d'].bars.length, 0)
})

test('keeps verified daily and weekly prices when one session supplies no whole-lot volume', () => {
  const dates = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-30']
  const series = dates.map((date, index) => bar(date, index === 1 ? { volume: null } : {}))
  const frames = closeFrames(series, '2026-10-30', '2026-10-30T16:00:00.000Z')
  assert.equal(frames['1d'].bars.length, dates.length)
  assert.equal(frames['1d'].bars[1].volume, null)
  assert.equal(frames['1w'].bars.length, 1)
  assert.equal(frames['1w'].bars[0].close, prices.close)
  assert.equal(frames['1w'].bars[0].volume, null)
})

test('uses real 15-minute continuous-session closes and excludes the auction without assigning trade direction', () => {
  const time = Date.parse('2026-10-28T13:00:00+03:00')
  const fetchedAt = iso(time)
  const open = Date.parse(sessionFor('2026-10-28')!.openAt)
  const symbol = 'THYAO'
  const rows: MarketCandle[] = Array.from({ length: 11 }, (_, i) =>
    ({ ...prices, symbol, start: iso(open + i * 15 * 60_000) }))
  const daily = { status: 'READY' as const, fetchedAt,
    rows: [{ ...prices, symbol, start: '2026-10-28' }] }
  const result = previewFrames(symbol, 'bist100', time, daily, { status: 'READY', fetchedAt, rows })
  const { bars } = result.frames['15m']
  assert.equal(bars.length, 10)
  assert.equal(bars[0].sessionIndex, 0)
  assert.equal(bars[9].end, sessionFor('2026-10-28')!.continuousEndAt)
  assert.equal(bars[9].aggressor, undefined)
  assert.equal(bars[9].tickSize, undefined)
  const missing = rows.filter((_, i) => i !== 9)
  assert.equal(previewFrames(symbol, 'bist100', time, daily, { status: 'READY', fetchedAt, rows: missing }).frames['15m'].bars.length, 0)
})
