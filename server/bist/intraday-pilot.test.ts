import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { BorsapyCatalog } from '../../shared/borsapy.ts'
import type { IntradayBatch, IntradayRequestRow } from '../../shared/intraday-pilot.ts'
import { startIntradayPilot } from '../backtest/intraday-pilot.ts'
import { mergeReplayBars, replayPeriods } from '../backtest/replay-bars.ts'

const firstDay = '2026-12-02'
const nextDay = '2026-12-03'
const interval = 900_000
const stocks = ['ASELS', 'GARAN', 'THYAO']
const catalog = async (): Promise<BorsapyCatalog> =>
  ({ status: 'READY', members: ['THYAO'], all: stocks, referenceDate: firstDay, listSource: 'borsapy' })

function bar(symbol: string, day: string, slot: number, open: number, close = open) {
  const start = new Date(Date.parse(day + 'T10:00:00+03:00') + slot * interval).toISOString()
  return { symbol, start, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 3000 }
}

test('pilot persists only eligible closed bars, resumes by date and replays from a strictly later open', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-pilot-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'pilot.sqlite')
  let now = Date.parse(firstDay + 'T18:30:00+03:00')
  const calls: { symbol: string; since?: string }[] = []
  function fixture(symbol: string) {
    const rows = Array.from({ length: 32 }, (_, i) => {
      if (symbol === 'XU100') return bar(symbol, firstDay, i, 500)
      if (i === 23) return bar(symbol, firstDay, i, 666)
      if (i === 24) return bar(symbol, firstDay, i, 100)
      if (i === 27) return bar(symbol, firstDay, i, 104)
      return bar(symbol, firstDay, i, i < 21 ? 100 - i : 200)
    }).filter((_, i) => symbol !== 'ASELS' || i !== 25)
    return [...rows, rows[0], bar(symbol, firstDay, 32, 99), bar(symbol, nextDay, 0, 70), bar(symbol, nextDay, 1, 71)]
  }
  const history = async (requests: IntradayRequestRow[]): Promise<IntradayBatch> => {
    calls.push(...requests)
    return { status: 'READY', series: Object.fromEntries(requests.map(({ symbol }) => [symbol, fixture(symbol)])) }
  }
  const options = { auto: false, file, clock: () => now, history, catalog, busy: () => false }
  const first = startIntradayPilot(options)
  try {
    await first.tick()
    const view = first.view()
    assert.equal(view.status, 'READY')
    assert.equal(view.expected, 32)
    assert.deepEqual(view.coverage.map(row => [row.symbol, row.total]), [['XU100', 32], ['ASELS', 31], ['GARAN', 32], ['THYAO', 32]])
    const measured = view.result!
    assert.equal(measured.signals, 1)
    assert.equal(measured.measured, 1)
    assert.equal(measured.benchmarkMatched, 1)
    assert.ok(Math.abs(measured.meanReturn! - 4) < 1e-9)
    assert.ok(Math.abs(measured.meanExcess! - 4) < 1e-9)
    assert.equal(first.view('ASELS').result!.measured, 0)
    await first.tick()
    assert.equal(calls.length, 4)
  } finally { await first.stop() }

  const restarted = startIntradayPilot(options)
  try {
    now = Date.parse(nextDay + 'T10:29:00+03:00')
    await restarted.tick()
    assert.equal(calls.length, 4)
    now += 60_000
    await restarted.tick()
    assert.equal(calls.length, 8)
    assert.ok(calls.slice(4).every(call => call.since === firstDay))
    const view = restarted.view()
    assert.equal(view.expected, 1)
    assert.deepEqual(view.coverage.map(row => row.total), [33, 32, 33, 33])
    assert.ok(view.coverage.every(row => row.last === nextDay + 'T07:00:00.000Z'))
  } finally { await restarted.stop() }
})

test('pilot pauses a throttled round and leaves existing price sources free to run', async t => {
  let calls = 0
  let now = Date.parse(firstDay + 'T18:30:00+03:00')
  let busy = true
  const runtime = startIntradayPilot({ file: ':memory:', auto: false, clock: () => now, busy: () => busy, catalog,
    history: async () => { calls++; return { status: 'RATE_LIMITED', series: {} } },
  })
  t.after(() => runtime.stop())
  await runtime.tick()
  assert.equal(calls, 0)
  busy = false
  await runtime.tick()
  assert.equal(runtime.view().status, 'PARTIAL')
  await runtime.tick()
  assert.equal(calls, 1)
  now += interval
  await runtime.tick()
  assert.equal(calls, 2)
})

test('local AlphaTrend uses the archived volume and delayed entry within the selected date range', async t => {
  const now = Date.parse(firstDay + 'T18:30:00+03:00')
  const runtime = startIntradayPilot({
    file: ':memory:', auto: false, clock: () => now, busy: () => false, catalog,
    history: async requests => ({
      status: 'READY',
      series: Object.fromEntries(requests.map(({ symbol }) => [symbol, Array.from({ length: 32 }, (_, i) => {
        const close = symbol === 'XU100' ? 500 : i < 18 ? 100 - i : i === 18 ? 4000 : i === 19 ? 4500 : 4800
        const row = bar(symbol, firstDay, i, close)
        return symbol === 'ASELS' ? { ...row, volume: null } : row
      })])),
    }),
  })
  t.after(() => runtime.stop())
  await runtime.tick()
  const alpha = runtime.view('THYAO', 'S01').result!
  assert.equal(alpha.strategy, 'S01')
  assert.ok(alpha.evaluated > 0)
  assert.ok(alpha.measured > 0)
  assert.equal(alpha.benchmarkMatched, alpha.measured)
  assert.equal(alpha.meanReturn, 0)
  assert.equal(runtime.view('ASELS', 'S01').result!.evaluated, 0)
  assert.equal(runtime.view('THYAO', 'S01', Date.parse(nextDay)).result!.bars, 0)
})

test('aggregate periods align to the BIST session and exclude an incomplete day and week', () => {
  const first = Date.parse('2026-10-26T10:00:00+03:00')
  const last = Date.parse('2026-10-30T17:45:00+03:00')
  const cutoff = last + interval
  const base = replayPeriods(first, last, cutoff, '15m')
  assert.equal(base.length, 106)
  assert.equal(replayPeriods(first, last, cutoff, '30m').length, 53)
  assert.equal(replayPeriods(first, last, cutoff, '1h').length, 26)
  assert.equal(replayPeriods(first, last, cutoff, '4h').length, 6)
  const days = replayPeriods(first, last, cutoff, '1d')
  const weeks = replayPeriods(first, last, cutoff, '1w')
  assert.equal(days.length, 4)
  assert.equal(weeks.length, 1)
  assert.equal(replayPeriods(first, last, cutoff - 1, '1w').length, 0)
  const rows = base.map((slot, i) => ({ start: slot.start, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 10 }))
  const [week] = mergeReplayBars(weeks, rows)
  assert.deepEqual(week, { start: first, open: 100, high: 207, low: 99, close: 206, volume: 1060 })
  assert.equal(mergeReplayBars(days, rows.slice(1)).filter(Boolean).length, 3)
  assert.deepEqual(mergeReplayBars(weeks, rows.slice(1)), [null])
})

test('portfolio symbols enter the next collection batch during monitor work and expose only closed marks', async t => {
  let now = Date.parse(firstDay + 'T18:40:00+03:00')
  let monitorBusy = false
  const requests: string[][] = []
  const runtime = startIntradayPilot({ file: ':memory:', auto: false, clock: () => now, catalog,
    busy: () => monitorBusy, prioritySymbols: () => ['GARAN'],
    history: async batch => {
      requests.push(batch.map(row => row.symbol))
      return { status: 'READY', series: Object.fromEntries(batch.map(({ symbol }) => [symbol,
        [bar(symbol, firstDay, 31, 100), bar(symbol, nextDay, 0, 101), bar(symbol, nextDay, 1, 999)]])) }
    },
  })
  t.after(() => runtime.stop())
  await runtime.tick()
  now = Date.parse(nextDay + 'T10:29:00+03:00')
  monitorBusy = true
  await runtime.tick()
  assert.equal(runtime.portfolioPrices(['GARAN'], nextDay), null)
  now += 60_000
  await runtime.tick()
  assert.deepEqual(requests[1], ['GARAN'])
  const prices = runtime.portfolioPrices(['GARAN', 'THYAO'], nextDay)!
  assert.equal(prices.expectedAt, nextDay + 'T07:15:00.000Z')
  assert.deepEqual(prices.marks.get('GARAN'), { at: prices.expectedAt, close: 101 })
  assert.equal(prices.marks.has('THYAO'), false)
})

test('BIST Tüm backfill advances in bounded batches and keeps candles for stocks leaving the index', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-intraday-universe-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  let now = Date.parse(firstDay + 'T18:30:00+03:00')
  let members = Array.from({ length: 25 }, (_, i) => 'PAY' + i)
  const batches: IntradayRequestRow[][] = []
  const runtime = startIntradayPilot({
    file: join(directory, 'archive.sqlite'), auto: false, clock: () => now, busy: () => false,
    catalog: async () => ({ status: 'READY', all: members, members: [members[0]], referenceDate: firstDay, listSource: 'borsapy' }),
    history: async requests => {
      batches.push(requests)
      const day = now === Date.parse(firstDay + 'T18:30:00+03:00') ? firstDay : nextDay
      return { status: 'READY', series: Object.fromEntries(requests.map(({ symbol }) => [symbol, [bar(symbol, day, 31, 100)]])) }
    },
  })
  try {
    await runtime.tick()
    assert.equal(runtime.view().coverage.length, 26)
    assert.equal(runtime.view().coverage.filter(row => row.total > 0).length, 12)
    await runtime.tick()
    await runtime.tick()
    assert.deepEqual(batches.map(batch => batch.length), [12, 12, 2])
    assert.equal(runtime.view().coverage.filter(row => row.total > 0).length, 26)
    assert.equal(batches[0][0].symbol, 'XU100')
    members = ['PAY1', 'NEW']
    now = Date.parse(nextDay + 'T18:30:00+03:00')
    await runtime.tick()
    assert.deepEqual(runtime.view().coverage.map(row => row.symbol), ['XU100', 'NEW', 'PAY1'])
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(directory, 'archive.sqlite'), { readOnly: true })
    try { assert.equal(db.prepare("SELECT count(*) AS total FROM bars WHERE symbol = 'PAY0'").get()?.total, 1) }
    finally { db.close() }
  } finally { await runtime.stop() }
})
