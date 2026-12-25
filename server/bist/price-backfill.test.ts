import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { assertBistPlanValid, runBistPriceBackfill, type ArchiveReader, type BistBackfillPlan } from './price-backfill.ts'
import { bistDailySeries, bistPriceArchiveSchema } from './price-archive.ts'

function db() {
  const d = new DatabaseSync(':memory:')
  d.exec(bistPriceArchiveSchema)
  return d
}

const plan: BistBackfillPlan = { symbols: ['THYAO', 'ASELS'], since: '2016-01-01', adjustment: 'raw' }
const fast = { sleep: async () => {}, now: () => Date.parse('2026-12-25T18:00:00Z') }

const row = (day: string, close: number) => ({ symbol: 'THYAO', day, open: close, high: close, low: close, close, volume: 10 })

function reader(byView: Partial<Record<string, (symbol: string) => object>>): ArchiveReader {
  return async ({ view, symbol }) => (byView[view]?.(symbol) ?? { status: 'NO_DATA' }) as never
}

test('plan dogrulanir', () => {
  assert.doesNotThrow(() => assertBistPlanValid(plan))
  assert.throws(() => assertBistPlanValid({ ...plan, symbols: [] }), /names no symbols/)
  assert.throws(() => assertBistPlanValid({ ...plan, symbols: ['A', 'A'] }), /repeats a symbol/)
  assert.throws(() => assertBistPlanValid({ ...plan, since: 'dun' }), /unparseable day/)
  assert.throws(() => assertBistPlanValid({ ...plan, adjustment: 'yakin' as never }), /unknown adjustment/)
})

test('cubuklar iner ve indirme anini tasir', async () => {
  const d = db()
  const out = await runBistPriceBackfill(d, reader({
    'archive-history': () => ({ status: 'READY', bars: [row('2016-03-01', 20)] }),
  }), { ...plan, symbols: ['THYAO'] }, fast)
  assert.equal(out.insertedBars, 1)
  const series = bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })
  assert.equal(series[0].day, '2016-03-01')
  // 2016 cubugu 2016'da degil, indirildigi gun bilindi.
  assert.equal(series[0].observedAt, '2026-12-25T18:00:00.000Z')
})

test('sermaye islemleri de iner ve kapsam kismi kalir', async () => {
  const d = db()
  const out = await runBistPriceBackfill(d, reader({
    'archive-history': () => ({ status: 'READY', bars: [row('2016-03-01', 20)] }),
    'archive-actions': () => ({ status: 'READY', actions: [
      { symbol: 'THYAO', effectiveDay: '2024-05-10', kind: 'SPLIT', amount: 2 },
      { symbol: 'THYAO', effectiveDay: '2024-06-01', kind: 'CASH_DIVIDEND', amount: 1.5 },
    ] }),
  }), { ...plan, symbols: ['THYAO'] }, fast)
  assert.equal(out.insertedActions, 2)
  // Kaynak dort turden ikisini veriyor; indirme bunu COMPLETE'e cevirmez.
  assert.equal(out.actionCoverage.state, 'PARTIAL')
  assert.deepEqual([...out.actionCoverage.missingKinds], ['BONUS', 'RIGHTS'])
})

test('includeActions false iken islem cekilmez', async () => {
  const d = db()
  let actionCalls = 0
  const read: ArchiveReader = async ({ view }) => {
    if (view === 'archive-actions') { actionCalls += 1; return { status: 'NO_DATA' } }
    return { status: 'READY', bars: [row('2016-03-01', 20)] }
  }
  await runBistPriceBackfill(d, read, { ...plan, symbols: ['THYAO'], includeActions: false }, fast)
  assert.equal(actionCalls, 0)
})

test('bos donen sembol durumuyla sayilir, indirilmis sayilmaz', async () => {
  const d = db()
  const out = await runBistPriceBackfill(d, reader({
    'archive-history': (symbol) => symbol === 'THYAO'
      ? { status: 'READY', bars: [row('2016-03-01', 20)] }
      : { status: 'RATE_LIMITED', bars: [] },
  }), plan, fast)
  assert.deepEqual(out.emptySymbols, [{ symbol: 'ASELS', status: 'RATE_LIMITED' }])
  assert.equal(out.insertedBars, 1)
})

test('bir sembol cokunce digerleri durmaz', async () => {
  const d = db()
  const read: ArchiveReader = async ({ symbol, view }) => {
    if (view === 'archive-actions') return { status: 'NO_DATA' }
    if (symbol === 'THYAO') throw new Error('SOURCE_UNAVAILABLE')
    return { status: 'READY', bars: [{ ...row('2016-03-01', 30), symbol: 'ASELS' }] }
  }
  const out = await runBistPriceBackfill(d, read, plan, fast)
  assert.equal(out.failures.length, 1)
  assert.equal(out.failures[0].symbol, 'THYAO')
  assert.equal(out.failures[0].stage, 'history')
  assert.equal(out.insertedBars, 1)
})

test('tekrar calistirmak eksigi tamamlar', async () => {
  const d = db()
  const read = reader({ 'archive-history': (symbol) => ({ status: 'READY', bars: [{ ...row('2016-03-01', 20), symbol }] }) })
  const first = await runBistPriceBackfill(d, read, { ...plan, symbols: ['THYAO'] }, fast)
  assert.equal(first.insertedBars, 1)
  const second = await runBistPriceBackfill(d, read, plan, fast)
  // THYAO zaten var, ASELS yeni.
  assert.equal(second.insertedBars, 1)
  assert.equal(second.alreadyPresentBars, 1)
})

test('iki esas ayri iner ve karismaz', async () => {
  const d = db()
  const read = reader({ 'archive-history': () => ({ status: 'READY', bars: [row('2016-03-01', 20)] }) })
  await runBistPriceBackfill(d, read, { ...plan, symbols: ['THYAO'], adjustment: 'raw' }, fast)
  const readSplit = reader({ 'archive-history': () => ({ status: 'READY', bars: [row('2016-03-01', 10)] }) })
  await runBistPriceBackfill(d, readSplit, { ...plan, symbols: ['THYAO'], adjustment: 'split' }, fast)
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })[0].close, 20)
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'split' })[0].close, 10)
})

test('semboller arasinda bekleme uygulanir, ilkinden once degil', async () => {
  const d = db()
  const waits: number[] = []
  await runBistPriceBackfill(d, reader({}), { ...plan, symbols: ['A', 'B', 'C'] },
    { ...fast, sleep: async (ms) => { waits.push(ms) }, gapMs: 250 })
  assert.deepEqual(waits, [250, 250])
})

test('reddedilen cubuklar sayilir', async () => {
  const d = db()
  const out = await runBistPriceBackfill(d, reader({
    'archive-history': () => ({ status: 'READY', bars: [
      { symbol: 'THYAO', day: '2016-03-01', open: 100, high: 90, low: 95, close: 100 },
    ] }),
  }), { ...plan, symbols: ['THYAO'] }, fast)
  assert.equal(out.rejected.INCONSISTENT_OHLC, 1)
  assert.equal(out.insertedBars, 0)
})
