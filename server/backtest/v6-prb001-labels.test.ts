import test from 'node:test'
import assert from 'node:assert/strict'
import { labelOutcome, type LabelInput } from './v6-prb001-labels.ts'
const base: LabelInput = {
  engine: 'BIST', sampleId: 'candidate-1', instrumentId: 'THYAO', feedId: 'fixture',
  decisionAt: 1000, entryAt: 1100, entryPrice: 100,
  plan: { takeProfitPct: .1, stopLossPct: .05, maxBars: 3, knownAt: 900 },
  bars: [],
}
const bar = (sequence: number, at: number, values: Partial<LabelInput['bars'][number]> = {}) => ({
  sequence, at, availableAt: at + 1, open: 100, high: 104, low: 98, close: 102, ...values,
})
test('labels first take-profit or stop touch and uses gap open as the conservative observed exit', () => {
  const take = labelOutcome({ ...base, bars: [bar(1, 1200, { high: 111, close: 108 })] })
  assert.deepEqual([take.state, take.label, take.reason, take.labelKnownAt], ['CLOSED', 1, 'TAKE_PROFIT', 1201])
  assert.ok(Math.abs(take.exitPrice! - 110) < 1e-9)
  const stop = labelOutcome({ ...base, bars: [bar(1, 1200, { open: 94, high: 101, low: 92, close: 94 })] })
  assert.deepEqual([stop.state, stop.label, stop.reason, stop.exitPrice], ['CLOSED', -1, 'STOP_LOSS', 94])
})
test('same-bar dual barrier touch stays ambiguous and is not trainable', () => {
  const row = labelOutcome({ ...base, bars: [bar(1, 1200, { high: 111, low: 94 })] })
  assert.deepEqual([row.state, row.label, row.reason, row.exitPrice, row.grossReturn], ['AMBIGUOUS', null, 'INTRABAR_BOTH_BARRIERS', null, null])
})
test('mature time exit is labeled by the sign of its gross horizon return', () => {
  const row = labelOutcome({ ...base, bars: [bar(1, 1200), bar(2, 1300), bar(3, 1400, { close: 100 })] })
  assert.deepEqual([row.state, row.label, row.reason, row.labelEndAt, row.labelKnownAt, row.grossReturn], ['CLOSED', 0, 'TIME_EXIT', 1400, 1401, 0])
})
test('short horizon remains open and a sequence gap censors later evidence', () => {
  const open = labelOutcome({ ...base, bars: [bar(1, 1200)] })
  assert.deepEqual([open.state, open.label, open.reason, open.labelKnownAt], ['OPEN', null, 'HORIZON_OPEN', null])
  const censored = labelOutcome({ ...base, bars: [bar(1, 1200), bar(3, 1400, { high: 111 })] })
  assert.deepEqual([censored.state, censored.label, censored.reason, censored.labelKnownAt], ['CENSORED', null, 'SEQUENCE_GAP', null])
})
test('market and contract identity remain attached to each independent label', () => {
  const rows = [
    labelOutcome({ ...base, engine: 'BIST' }),
    labelOutcome({ ...base, engine: 'US', instrumentId: 'AAPL' }),
    labelOutcome({ ...base, engine: 'OPT', instrumentId: 'OCC:ABC:2027-01-15:C:100' }),
  ]
  assert.deepEqual(rows.map(row => [row.engine, row.namespace]), [
    ['BIST', 'PRB_LABEL_V1/BIST'], ['US', 'PRB_LABEL_V1/US'], ['OPT', 'PRB_LABEL_V1/OPT'],
  ])
})
test('rejects future-defined plans, non-PIT bars, invalid OHLC and invalid horizon', () => {
  assert.throws(() => labelOutcome({ ...base, plan: { ...base.plan, knownAt: 1001 } }), /plan must be known at decision/)
  assert.throws(() => labelOutcome({ ...base, bars: [bar(1, 1200, { availableAt: 1199 })] }), /bar point-in-time order/)
  assert.throws(() => labelOutcome({ ...base, bars: [bar(1, 1200, { low: 105 })] }), /ohlc bounds/)
  assert.throws(() => labelOutcome({ ...base, plan: { ...base.plan, maxBars: 0 } }), /horizon bounds/)
})
