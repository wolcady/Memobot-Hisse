import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BistAgentStatus, BistCandle } from '../../shared/bist.ts'
import { initialBistStatus } from '../../shared/bist.ts'
import { bistSwingProfile, bistSwingStrategies, initialBistSwingSelection, initialStrategySelection, strategies } from '../../shared/strategy.ts'
import type { AnalysisFrame, StrategyId } from '../../shared/strategy.ts'
import { iso, readCalendar } from '../bist/calendar.ts'
import type { Schedule, Slot } from '../bist/calendar.ts'
import { normalizeCandles } from '../bist/candles.ts'
import { prepareFrames, sessionBuckets } from './data.ts'
import type { Bar, Frames } from './data.ts'
import { evaluateStrategies } from './engine.ts'
import { adx, confirmedPivots, lastPivot, sessionVwap } from './indicators.ts'
import { pivotBreakRetest, smartMoney } from './market-structure.ts'
import { readSelection } from './runtime.ts'
import { alphaTrend, cvdDivergence, donchian, emaBreakout, meanReversion, priorSessionSweep, volatilitySqueeze, vwapReclaim } from './simple.ts'
import { fibonacci, fvgRetest, orderBlock, supplyDemand } from './structure.ts'

const epoch = Date.parse('2026-01-05T07:00:00.000Z')
const status: BistAgentStatus = { ...initialBistStatus('READY'), provider: 'fixture' }
const selection = initialStrategySelection()

type Shape = number | (Pick<Bar, 'close'> & Partial<Bar>)
function barsOf(prices: Shape[], minutes = 15, start = epoch): Bar[] {
  return prices.map((item, i) => {
    const overrides = typeof item === 'number' ? { close: item } : item
    const { close } = overrides
    const from = iso(start + i * minutes * 60_000)
    const end = iso(start + (i + 1) * minutes * 60_000)
    return {
      start: from, end, sourceAt: end, receivedAt: end, delaySeconds: 0, open: close,
      low: close - 1, high: close + 1, volume: 100, session: iso(start),
      sessionSize: prices.length, sessionIndex: i, tickSize: 0.01, ...overrides,
    }
  })
}
const flat = (length: number, price = 100) => Array<number>(length).fill(price)
const trend = (length: number, start = 100, step = 0.3) => Array.from({ length }, (_, i) => start + i * step)
const withInput = (bars: Bar[], higher: Bar[] = [], settings = selection) => ({ bars, higher, selection: settings })

function decision(frames: Partial<Record<AnalysisFrame, Bar[]>>, id: StrategyId, settings = selection,
  profile?: typeof bistSwingProfile) {
  const prepared = Object.fromEntries((['15m', '1h', '4h', '1d', '1w'] as const).map((frame) =>
    [frame, { bars: frames[frame] ?? [] }])) as Frames
  return evaluateStrategies({ decisionAt: '2026-11-26T18:00:00.000Z', symbol: 'ORNEK',
    source: status, frames: prepared, selection: settings, profile }).decisions.find((item) => item.id === id)!
}

test('daily price strategies can run when volume remains unavailable for the current session', () => {
  const bars = barsOf(trend(220), 1440)
  bars[bars.length - 1].volume = null
  const pick = (id: StrategyId) => decision({ '1d': bars }, id, initialBistSwingSelection(), bistSwingProfile)
  assert.equal(pick('S02').status, 'READY')
  assert.equal(pick('S04').status, 'READY')
  assert.equal(pick('S01').status, 'DATA_UNAVAILABLE')
  assert.equal(pick('S07').status, 'DATA_UNAVAILABLE')
})

test('catalog preserves all identifiers, default S15 off, crypto exclusions and CVD source dependency', () => {
  assert.deepEqual(strategies.map(({ id }) => id), [
    ...Array.from({ length: 15 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`), 'S16_SMART_MONEY_STRUCTURE_LIQUIDITY', 'S17_SUPERTREND',
  ])
  assert.equal(decision({}, 'S08').status, 'NOT_APPLICABLE')
  assert.equal(decision({}, 'S11').frame, '1m')
  assert.equal(decision({}, 'S15').status, 'DISABLED')
  assert.equal(decision({}, 'S17_SUPERTREND').status, 'DISABLED')
  assert.equal(decision({ '15m': barsOf(flat(10)) }, 'S10').status, 'DATA_UNAVAILABLE')
  const daily = barsOf(flat(30), 1440)
  assert.equal(decision({ '1d': daily }, 'S04').status, 'DATA_UNAVAILABLE')
  assert.equal(decision({ '1d': daily }, 'S04', { ...selection, eodFrames: { S04: '1d' } }).status, 'READY')
  assert.equal(decision({ '1h': barsOf(flat(20), 60) }, 'S04').status, 'INSUFFICIENT_HISTORY')
  assert.throws(() => readSelection({ ...selection, eodFrames: { S06: '1d' } }))
  assert.throws(() => readSelection({ ...selection, enabled: ['S11'] }))
  assert.throws(() => readSelection({ ...selection, parameters: { sweepConfirmBars: 2.5 } }))
})

test('BIST swing uses different daily and weekly horizons without changing archived defaults', () => {
  const swing = initialBistSwingSelection()
  const daily = barsOf([...flat(55), { close: 108, high: 111 }], 1440)
  const run = decision({ '1d': daily }, 'S04', swing, bistSwingProfile)
  assert.equal(run.frame, '1d')
  assert.equal(run.status, 'READY')
  assert.equal(run.recommendation, 'AL')
  assert.deepEqual(run.parameters, { kanal: 55, ATR: 21, stopATR: 0.5, hedefR: 2 })
  assert.equal(run.indicators['Önceki 55 yüksek'], 101)
  assert.equal(decision({ '1d': daily.slice(1) }, 'S04', swing, bistSwingProfile).status, 'INSUFFICIENT_HISTORY')
  assert.equal(decision({ '1h': barsOf(flat(21), 60) }, 'S04').parameters.kanal, 20)

  const weekly = barsOf(trend(41), 1440 * 7, epoch - 40 * 7 * 86_400_000)
  const weeklyEma = decision({ '1w': weekly }, 'S02', { ...swing, eodFrames: { S02: '1w' } }, bistSwingProfile)
  assert.equal(weeklyEma.status, 'READY')
  assert.deepEqual(
    [weeklyEma.parameters.girişEMA, weeklyEma.parameters.hızlıEMA, weeklyEma.parameters.yavaşEMA],
    [4, 10, 40],
  )
  assert.equal(decision({ '1d': daily, '1w': weekly.slice(0, 39) }, 'S13', swing, bistSwingProfile)
    .status, 'INSUFFICIENT_HISTORY')
  assert.ok(bistSwingStrategies.find(({ id }) => id === 'S06')?.auxiliary)
  assert.equal(decision({ '15m': barsOf(flat(20)) }, 'S10', swing, bistSwingProfile).status, 'DATA_UNAVAILABLE')
})

const slot = (offset: number, hours = 0): Slot => ({
  start: iso(epoch + hours * 3_600_000 + offset * 900_000),
  end: iso(epoch + hours * 3_600_000 + (offset + 1) * 900_000),
})
const slots = [...Array.from({ length: 17 }, (_, i) => slot(i)), ...Array.from({ length: 5 }, (_, i) => slot(i, 5))]
const daySchedule: Schedule = readCalendar({
  reference: 'fixture', timezone: 'Europe/Istanbul',
  days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-01-${String(i + 5).padStart(2, '0')}`, bars: i ? [] : slots })),
}, '2026-01-05', '2026-01-11', 'fixture')
const providerSymbol = { symbol: 'ORNEK', companyName: 'Örnek', indices: [] }
const rowOf = (win: Slot): BistCandle => ({
  ...win, market: 'BIST', assetType: 'equity', currency: 'TRY', instrument: providerSymbol, timeframe: '15m',
  closed: true, sourceAt: win.end, receivedAt: iso(Date.parse(win.end) + 900000), delaySeconds: 900, open: 100, close: 101,
  high: 102, low: 98, volume: 100, provider: 'fixture', origin: 'native', adjustment: 'ADJUSTED', corporateActionsVerified: true,
  mode: 'DELAYED_15M', quality: 'DELAYED_15M', reasons: [],
})

test('uses the official session segments for 30m/1h/4h and keeps delivery delay separate', () => {
  assert.deepEqual(sessionBuckets(daySchedule['1d'][0], 240).map((item) => item.length), [16, 1, 5])
  assert.deepEqual(sessionBuckets(daySchedule['1d'][0], 60).map((item) => item.length), [4, 4, 4, 4, 1, 4, 1])
  const rows = slots.map(rowOf)
  const args = { rows, schedule: daySchedule, symbol: 'ORNEK', asOf: iso(Date.parse(rows.at(-1)!.receivedAt)),
    status, documentedDelaySeconds: 900, nativeIntervals: ['15m'] as const }
  const valid = prepareFrames({ ...args, nativeIntervals: ['15m'] })
  assert.equal(valid['30m'].bars[0].volume, 200)
  assert.equal(valid['30m'].bars[0].end, slots[1].end)
  assert.equal(valid['4h'].bars[0].volume, 1600)
  assert.equal(valid['4h'].bars[0].end, slots[15].end)
  assert.equal(valid['4h'].bars[2].start, slots[17].start)
  assert.equal(valid['15m'].bars[0].delaySeconds, 900)
  assert.equal(valid['1d'].bars.length, 0)
  for (const invalid of [
    rows.slice(0, -1), rows.filter((_, i) => i !== 13), [rows[1], rows[0], ...rows.slice(2)],
    [rows[0], ...rows], [{ ...rows[0], closed: false }, ...rows.slice(1)],
    [{ ...rows[0], low: -1 }, ...rows.slice(1)],
    [{ ...rows[0], receivedAt: '2099-01-01T00:00:00.000Z' }, ...rows.slice(1)],
  ]) {
    const checked = prepareFrames({ ...args, nativeIntervals: ['15m'], rows: invalid })
    assert.ok(checked['15m'].failure)
    assert.ok(checked['4h'].failure)
  }
  assert.ok(prepareFrames({ ...args, nativeIntervals: ['1d'] })['15m'].failure)
  assert.ok(prepareFrames({ ...args, nativeIntervals: ['15m'], status: { ...status, quality: 'STALE' } })['4h'].failure)
})

test('data ingestion records only explicit trade-side split and verified tick metadata', () => {
  const row = rowOf(slots[0])
  const requested = new Map([[providerSymbol.symbol, { instrument: providerSymbol, slots: new Map([[row.start, slots[0]]]) }]])
  const raw = { ...row, symbol: providerSymbol.symbol, tickSize: 0.02,
    corporateActionAffectsSeries: false, aggressor: { source: 'TRADE_SIDE', buyVolume: 62, sellVolume: 38 } }
  const valid = normalizeCandles([raw], requested, '15m', 'fixture', row.receivedAt, 0)
  assert.equal(valid.data[0].tickSize, 0.02)
  assert.equal(valid.data[0].aggressor?.buyVolume, 62)
  assert.equal(normalizeCandles([{ ...raw, aggressor: { ...raw.aggressor, source: 'OHLC_PROXY' } }],
    requested, '15m', 'fixture', row.receivedAt, 0).invalid, 1)
})

test('AlphaTrend uses the two-bar line cross and Donchian excludes the signal bar', () => {
  const source = barsOf(Array.from({ length: 150 }, (_, i) => 100 + Math.sin(i * 0.18) * 13))
  const outputs = Array.from({ length: 133 }, (_, i) => alphaTrend(withInput(source.slice(0, i + 18))))
  assert.ok(outputs.some((item) => item.side === 'up'))
  assert.ok(outputs.some((item) => item.side === 'down'))
  for (const item of outputs.filter(({ side }) => side)) {
    assert.equal(item.side === 'up', Number(item.indicators.AlphaTrend) > Number(item.indicators['AlphaTrend −2']))
  }
  const upper = donchian(withInput(barsOf([...flat(20), { open: 101, close: 108, high: 111 }])))
  assert.equal(upper.side, 'up')
  assert.equal(upper.indicators['Önceki 20 yüksek'], 101)
  assert.ok(upper.levels?.stop)
  assert.equal(upper.levels.target, 108 + 2 * (108 - upper.levels.stop))
  const down = donchian(withInput(barsOf([...flat(20), 94])))
  assert.equal(down.side, 'down')
  assert.equal(down.levels?.target, undefined)
})

test('EMA crossover suppresses additional long signals and exits a previously triggered long', () => {
  const warm = trend(221, 100, 0.5)
  const prices = [...warm, 194, 213]
  const entered = emaBreakout(withInput(barsOf(prices)))
  assert.equal(entered.side, 'up')
  assert.equal(emaBreakout(withInput(barsOf(prices), [], { ...selection, holding: true })).side, undefined)
  const exit = emaBreakout(withInput(barsOf([...prices, 196])))
  assert.equal(exit.side, 'down')
  assert.equal(exit.levels?.entry, undefined)
})

test('reversion aligns ADX at the decision close and squeeze requires prior widths and actual volume', () => {
  const higher = barsOf(flat(31), 60, epoch - 31 * 3_600_000)
  const lower = barsOf([...flat(20), 80, { open: 81, close: 99 }])
  const signal = meanReversion(withInput(lower, higher))
  assert.equal(signal.indicators['ADX14 · 1s'], 0)
  assert.equal(signal.side, 'up')
  const future = barsOf(trend(30), 60, Date.parse(lower.at(-1)!.end))
  assert.ok(adx(future, 14).at(-1)! > 20)
  assert.deepEqual(meanReversion(withInput(lower, [...higher, ...future])), signal)
  const pressure = [...flat(120), { close: 110, volume: 200 }]
  assert.equal(volatilitySqueeze(withInput(barsOf(pressure))).side, 'up')
  assert.equal(volatilitySqueeze(withInput(barsOf([...flat(120), 110]))).side, undefined)
})

test('VWAP resets at the actual next session and prior-day low needs a separate closing confirmation', () => {
  const first = barsOf([{ close: 100, high: 103 }, 95, { open: 97, close: 101 }])
  assert.equal(vwapReclaim(withInput(first)).side, 'up')
  const next = barsOf([{ close: 50, high: 52, low: 48 }], 15, epoch + 86_400_000)
  assert.equal(sessionVwap([...first, ...next]).at(-1), 50)
  assert.equal(vwapReclaim(withInput([...first, ...next])).side, undefined)
  const prior = barsOf(flat(14), 15, epoch)
  const today = barsOf([{ open: 101, close: 100, low: 96 }, { open: 100, close: 103, high: 104 }], 15, epoch + 86_400_000)
  // Keep the confirmation below the prior high breakout condition by extending the prior day's range.
  prior[0].high = 105
  assert.equal(priorSessionSweep(withInput([...prior, today[0]])).side, undefined)
  assert.equal(priorSessionSweep(withInput([...prior, ...today])).side, 'up')
  const fail = barsOf([{ close: 103, high: 108 }], 15, epoch + 86_400_000)
  assert.equal(priorSessionSweep(withInput([...prior, ...fail])).side, 'down')
})

test('CVD waits for price/cumulative pivots and subsequent break, and records a next-open entry reference', () => {
  const prices = [...flat(10), 96, 101, 102, 100, 93, 99, { open: 99, close: 103 }]
  const cum = [...flat(9, 0), -10, -40, -10, -4, -6, -20, -6, 0]
  const bars = barsOf(prices).map((bar, i) => {
    const delta = cum[i] - (cum[i - 1] ?? 0)
    return { ...bar, aggressor: { source: 'TRADE_SIDE' as const, buyVolume: (100 + delta) / 2, sellVolume: (100 - delta) / 2 } }
  })
  const options = { ...selection, parameters: { ...selection.parameters, cvdPivotBars: 1 } }
  assert.equal(cvdDivergence(withInput(bars.slice(0, -1), [], options)).side, undefined)
  const verdict = cvdDivergence(withInput(bars, [], options))
  assert.equal(verdict.side, 'up')
  assert.equal(verdict.levels?.entryTiming, 'NEXT_OPEN')
  assert.equal(verdict.levels?.entry, undefined)
})

test('FVG and Fibonacci are based on completed setup and confirmation candles', () => {
  const fvg = [...trend(210), { close: 163, high: 164 }, { open: 163, close: 168, high: 168.5, low: 162.7 },
    { open: 170, close: 170.5, high: 172, low: 169.5 }]
  assert.equal(fvgRetest(withInput(barsOf(fvg))).side, undefined)
  const retest = { open: 166.5, close: 169, high: 170, low: 166 }
  assert.equal(fvgRetest(withInput(barsOf([...fvg, retest]))).side, 'up')
  assert.equal(fvgRetest(withInput(barsOf([...fvg, retest, retest]))).side, undefined)
  assert.equal(fvgRetest(withInput(barsOf([...fvg, { ...retest, low: 163 }]))).side, undefined)

  const swing = [...trend(220, 90, 0.25), 138, { close: 137, low: 135 }, 144, 152, 160, { close: 168, high: 170 }, 160, 159]
  const withheld = barsOf(swing)
  const newestHigh = lastPivot(confirmedPivots(withheld), 'high', withheld.length)
  assert.notEqual(newestHigh?.value, 170)
  const first = barsOf([...swing, 157, 151, { open: 151, close: 155 }])
  const decision = fibonacci(withInput(first))
  assert.equal(decision.side, 'up')
  assert.equal(decision.levels?.invalidation, 135)
  assert.equal(decision.levels?.stop, 134.99)
})

test('BOS Order Block consumes the first test even when its close fails', () => {
  const higher = barsOf(trend(205), 240, epoch - 205 * 4 * 3_600_000)
  const setup = [...flat(20), { close: 117, high: 120 }, 106, 105, 104, { open: 105, close: 102, low: 101 },
    { open: 103, close: 124, high: 125 }]
  assert.equal(orderBlock(withInput(barsOf(setup, 60), higher)).side, undefined)
  const good = { open: 103, close: 110, low: 102 }
  const poor = { open: 104, close: 102, low: 101.5 }
  assert.equal(orderBlock(withInput(barsOf([...setup, good], 60), higher)).side, 'up')
  assert.equal(orderBlock(withInput(barsOf([...setup, poor, good], 60), higher)).side, undefined)
})

test('Supply/Demand waits for displacement close and the first lower-frame retest', () => {
  const upper = barsOf([...trend(220, 90, 0.25), { close: 165, high: 168 }, 156, 154, 150,
    { open: 151, close: 151, low: 150, high: 152 }, { open: 151, close: 175, high: 176, low: 150 }], 240)
  const at = Date.parse(upper.at(-1)!.end)
  const ordinary = barsOf([...flat(20, 159), { open: 151, close: 155, low: 150.5, high: 156 }], 15, at - 20 * 900_000)
  assert.equal(supplyDemand(withInput(ordinary.slice(0, -1), upper)).side, undefined)
  const signal = supplyDemand(withInput(ordinary, upper))
  assert.equal(signal.side, 'up')
  assert.ok(signal.levels!.stop! < 150)
  const firstMiss = { ...ordinary.at(-1)!, open: 151, close: 150.8 }
  const extra = { ...ordinary.at(-1)!, end: iso(at + 30 * 60_000) }
  assert.equal(supplyDemand(withInput([...ordinary.slice(0, -1), firstMiss, extra], upper)).side, undefined)
})

test('Pivot cluster waits for retest and Smart Money preserves sweep → MSS → FVG priority', () => {
  const ups = Array.from({ length: 33 }, (_, i): Shape => ({ close: 100, low: 98, high: i === 19 ? 106 : i === 26 ? 106.1 : 102 }))
  const upperPivots = barsOf(ups, 240)
  const at = Date.parse(upperPivots[29].end)
  const lower = barsOf([...flat(25), { open: 100, close: 109, high: 109.3, low: 100 },
    { open: 107, close: 108, high: 108.3, low: 106 }], 15, at - 20 * 900_000)
  assert.equal(pivotBreakRetest(withInput(lower.slice(0, -1), upperPivots)).side, undefined)
  const pivot = pivotBreakRetest(withInput(lower, upperPivots))
  assert.equal(pivot.side, 'up')
  assert.equal(pivot.levels?.target, undefined)

  const trendFrame = barsOf([...flat(10), { close: 108, high: 110 }, 104, 103, 102,
    { open: 103, close: 116, high: 117 }], 60, epoch - 15 * 3_600_000)
  const prices = Array.from({ length: 30 }, (_, i): Shape => ({ close: 103, high: i === 26 ? 110 : 104, low: i === 20 ? 98 : 102 }))
  prices.push({ open: 103, close: 101, low: 95, high: 105 }, { open: 106, close: 113, low: 106, high: 114 },
    { open: 105, close: 107.5, low: 104.5, high: 108 })
  const tape = barsOf(prices)
  assert.equal(smartMoney(withInput(tape.slice(0, -1), trendFrame)).side, undefined)
  const smc = smartMoney(withInput(tape, trendFrame))
  assert.equal(smc.side, 'up')
  assert.equal(smc.indicators['Retest türü'], 'FVG')
  assert.ok(smc.levels!.stop! < 95)
  assert.equal(smartMoney(withInput(barsOf([...prices, ...flat(13, 120), prices.at(-1)!]), trendFrame)).side, undefined)
})
