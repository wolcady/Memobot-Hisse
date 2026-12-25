import assert from 'node:assert/strict'
import test from 'node:test'
import { bist100PilotSymbols } from '../../shared/bist100.ts'
import { startBorsapy } from './borsapy.ts'

const now = Date.parse('2026-11-29T12:00:00Z')
const members = [...bist100PilotSymbols.slice(1), 'YENI']
const catalog = { status: 'READY' as const, members, banks: ['YKBNK'], insurers: ['TURSG'], all: [...members, 'EK'],
  fetchedAt: new Date(now).toISOString() }
const row = { symbol: 'YENI', start: '2026-11-27T15:00:00.000Z', open: 10, high: 12, low: 8, close: 11, volume: 810 }

test('scans the current XU100 cohort and counts a symbol only in the same native period', async () => {
  let scans = 0
  const runtime = startBorsapy({}, async input => {
    if (input.view === 'catalog') return catalog
    assert.equal(input.view, 'scan')
    assert.deepEqual(input.symbols, members)
    assert.equal(input.frame, '4h')
    scans++
    return { status: 'READY', checked: 100, rows: [row, { ...row, symbol: 'TURSG', start: '2026-11-26T15:00:00.000Z' }] }
  }, () => now)
  assert.equal((await runtime.catalog()).all.length, 101)
  const [first, other] = await Promise.all([runtime.scan('4h'), runtime.scan('4h')])
  assert.deepEqual(first, other)
  assert.equal(first.status, 'PARTIAL')
  assert.equal(first.checked, 100)
  assert.equal(first.listSource, 'borsapy')
  assert.deepEqual(first.frames['4h']?.rows, [row])
  assert.equal(first.frames['4h']?.missing.length, 99)
  assert.ok(!first.frames['4h']?.missing.includes(bist100PilotSymbols[0]))
  assert.equal(scans, 1)
})

test('labels the dated fallback on catalog failure and preserves missing-runtime status', async () => {
  const actions: string[] = []
  const missing = startBorsapy({}, async input => {
    actions.push(input.view)
    return { status: 'RUNTIME_MISSING' }
  })
  const report = await missing.scan('1w')
  assert.deepEqual(actions, ['catalog'])
  assert.equal(report.listSource, 'snapshot')
  assert.equal(report.status, 'RUNTIME_MISSING')
  assert.deepEqual(report.frames['1w']?.missing, bist100PilotSymbols)
  const partialList = startBorsapy({}, async input => {
    if (input.view === 'catalog') return { ...catalog, members: members.slice(1) }
    return { status: 'ACCESS_DENIED', checked: 2 }
  })
  const fallback = await partialList.scan('15m')
  assert.equal(fallback.listSource, 'snapshot')
  assert.equal(fallback.status, 'ACCESS_DENIED')
  assert.equal(fallback.checked, 2)
})

test('uses the financial group of banks and insurers and keeps native history separate by frame', async () => {
  const groups: string[] = []
  const runtime = startBorsapy({}, async input => {
    if (input.view === 'catalog') return catalog
    if (input.view === 'financials') {
      groups.push(input.group)
      return { status: 'READY', group: input.group, tables: { balance: { periods: ['2026/09'], rows: [{ label: 'Aktif', values: [0] }] } } }
    }
    assert.equal(input.view, 'history')
    return { status: 'READY', rows: [{ ...row, start: input.frame === '1w' ? '2026-10-12' : row.start }] }
  }, () => now)
  for (const symbol of ['YKBNK', 'TURSG', 'ARCLK']) {
    assert.deepEqual((await runtime.financials(symbol)).tables?.balance?.rows[0].values, [0])
  }
  assert.deepEqual(groups, ['UFRS', 'UFRS', 'XI_29'])
  assert.equal((await runtime.history('YENI', '15m')).status, 'READY')
  assert.equal((await runtime.history('YENI', '1w')).status, 'STALE')
})

test('the universe scan uses the catalogue all list, not the hundred index members', async () => {
  // 240 sembollük evren: 120'lik iki parça. members yalnız 100 tanesidir.
  const wide = Array.from({ length: 240 }, (_, i) => 'U' + String(i).padStart(3, '0'))
  const seen: string[][] = []
  const runtime = startBorsapy({}, async input => {
    if (input.view === 'catalog') return { ...catalog, all: wide }
    assert.equal(input.view, 'opportunities')
    seen.push(input.symbols)
    const metrics = input.symbols.map(symbol => ({
      symbol, close: 110, previousClose: 100, priorHigh: 105, volumeRatio: 2 }))
    return { status: 'READY', checked: input.symbols.length,
      periods: { daily: { date: '2026-11-27', metrics }, weekly: { date: null, metrics: [] } } }
  }, () => now)

  const report = await runtime.universeScan()
  assert.equal(report.status, 'READY')
  assert.equal(report.result?.total, 240)
  assert.equal(report.result?.covered, 240)
  assert.equal(report.result?.complete, true)
  // İki parça hâlinde istendi ve hiçbir parça tavanı zorlamadı.
  assert.equal(seen.length, 2)
  assert.deepEqual(seen.map(part => part.length), [120, 120])
  // Taranan küme members değil all: 240 sembolün hepsi sinyal verdi.
  assert.equal(report.result?.rows.length, 240)
})

test('the universe scan reports a partial cohort honestly instead of claiming completion', async () => {
  const wide = Array.from({ length: 240 }, (_, i) => 'U' + String(i).padStart(3, '0'))
  const runtime = startBorsapy({}, async input => {
    if (input.view === 'catalog') return { ...catalog, all: wide }
    if (input.view === 'opportunities' && input.symbols[0] === wide[0]) return { status: 'RATE_LIMITED' }
    return { status: 'READY', checked: (input as { symbols: string[] }).symbols.length,
      periods: { daily: { date: '2026-11-27', metrics: [] }, weekly: { date: null, metrics: [] } } }
  }, () => now)

  const report = await runtime.universeScan()
  // Rate limiter kaynak başınadır ve tüm toplu fiyat sorgularının kaynağı 'prices'. Bir parça
  // sınıra çarpınca kalan parçalar 5 dakika boyunca anında reddedilir; bu koruma kasıtlıdır,
  // tarama sağlayıcıyı zorlamaya devam etmez. Sonuç dürüstçe sıfır kapsama olarak raporlanır.
  assert.equal(report.result?.complete, false)
  assert.equal(report.result?.covered, 0)
  assert.equal(report.result?.uncovered, 240)
  assert.ok(report.result?.chunks.every(chunk => chunk.outcome === 'FAILED'))
  assert.ok(report.result?.chunks.every(chunk => chunk.status === 'RATE_LIMITED'))
})

test('the universe scan preserves a missing runtime and never invents a result', async () => {
  const runtime = startBorsapy({}, async () => ({ status: 'RUNTIME_MISSING' }))
  const report = await runtime.universeScan()
  assert.equal(report.status, 'RUNTIME_MISSING')
  assert.equal(report.result, null)
})
