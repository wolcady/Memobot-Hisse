import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MEASURED_SECONDS_PER_SYMBOL,
  BATCH_TIMEOUT_MS,
  UNIVERSE_CHUNK_SIZE,
  assertChunkFitsTimeout,
  chunkSymbols,
  scanUniverse,
} from './universe-scan.ts'
import type { MeasuredPeriod } from './opportunities.ts'
import type { BorsapyStatus } from '../../shared/borsapy.ts'

function universe(count: number, prefix = 'S') {
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(4, '0')}`)
}

function metric(symbol: string, { close = 110, previousClose = 100, priorHigh = 105, volumeRatio = 2 } = {}) {
  return { symbol, close, previousClose, priorHigh, volumeRatio }
}

function ready(symbols: string[], metrics = symbols.map((s) => metric(s))) {
  return {
    status: 'READY' as BorsapyStatus,
    checked: symbols.length,
    periods: { daily: { date: '2026-12-25', metrics } as MeasuredPeriod },
  }
}

// --- parça boyutu ölçümden türetilir ------------------------------------------

test('the chunk size comes from the measurement and leaves timeout margin', () => {
  assert.doesNotThrow(() => assertChunkFitsTimeout(UNIVERSE_CHUNK_SIZE))
  // Ölçülen hızda tek parçada tüm evren (575) kesinlikle sığmaz.
  assert.throws(() => assertChunkFitsTimeout(575), /sığmıyor/)
  // Tavanın tamamı da güvenli değil: 240 sn / 1,16 ≈ 206 sembol, güvenlik payıyla reddedilir.
  assert.throws(() => assertChunkFitsTimeout(206), /sığmıyor/)
  // Ölçüm ve tavan sabitleri kayda bağlıdır; biri değişirse bu test uyarır.
  assert.equal(MEASURED_SECONDS_PER_SYMBOL, 1.16)
  assert.equal(BATCH_TIMEOUT_MS, 240_000)
})

test('invalid chunk sizes and budgets are refused', () => {
  for (const size of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => assertChunkFitsTimeout(size), /pozitif tam sayı/)
  }
  assert.throws(() => assertChunkFitsTimeout(10, 0), /bütçe/)
  assert.throws(() => assertChunkFitsTimeout(10, 1, 240_000, 1.5), /bütçe/)
})

test('chunking is ordered, complete and rejects a duplicated universe', () => {
  const symbols = universe(575)
  const chunks = chunkSymbols(symbols)
  assert.equal(chunks.length, Math.ceil(575 / UNIVERSE_CHUNK_SIZE))
  assert.equal(chunks.flat().length, 575)
  assert.deepEqual(chunks.flat(), symbols)
  assert.equal(chunks.at(-1)!.length, 575 % UNIVERSE_CHUNK_SIZE)
  assert.throws(() => chunkSymbols(['AAA', 'AAA']), /tekrarlanan/)
})

// --- kapsama dürüstlüğü --------------------------------------------------------

test('a full successful scan covers every symbol and reports complete', async () => {
  const symbols = universe(575)
  const result = await scanUniverse({ universe: symbols, run: async (part) => ready(part) })
  assert.equal(result.total, 575)
  assert.equal(result.covered, 575)
  assert.equal(result.uncovered, 0)
  assert.equal(result.complete, true)
  assert.equal(result.chunks.length, 5)
  assert.ok(result.chunks.every((chunk) => chunk.outcome === 'READY'))
})

test('a failed chunk leaves its symbols uncovered and never reports complete', async () => {
  const symbols = universe(575)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => (part[0] === symbols[120] ? { status: 'RATE_LIMITED' as BorsapyStatus } : ready(part)),
  })
  assert.equal(result.complete, false)
  assert.equal(result.covered, 575 - 120)
  assert.equal(result.uncovered, 120)
  assert.equal(result.chunks[1]!.outcome, 'FAILED')
  assert.equal(result.chunks[1]!.status, 'RATE_LIMITED')
  assert.equal(result.chunks[1]!.checked, 0)
  // Diğer parçalar etkilenmez: tek geçici hata taramanın tamamını çöpe atmaz.
  assert.equal(result.chunks.filter((chunk) => chunk.outcome === 'READY').length, 4)
})

test('covered plus uncovered always equals the universe size', async () => {
  for (const failing of [0, 2, 4]) {
    const symbols = universe(575)
    const result = await scanUniverse({
      universe: symbols,
      run: async (part) => (part[0] === symbols[failing * 120]
        ? { status: 'SOURCE_UNAVAILABLE' as BorsapyStatus } : ready(part)),
    })
    assert.equal(result.covered + result.uncovered, result.total, `failing chunk ${failing}`)
  }
})

test('a thrown chunk is recorded as FAILED rather than aborting the scan', async () => {
  const symbols = universe(240)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => { if (part[0] === symbols[0]) throw new Error('ağ hatası'); return ready(part) },
  })
  assert.equal(result.chunks[0]!.outcome, 'FAILED')
  assert.equal(result.chunks[1]!.outcome, 'READY')
  assert.equal(result.covered, 120)
  assert.equal(result.complete, false)
})

// --- kapsam ve bütünlük muhafızları -------------------------------------------

test('a chunk may not report a symbol outside its own slice', async () => {
  const symbols = universe(240)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => ready(part, [metric(symbols[200]!)]),
  })
  // İlk parça kendi dilimi dışındaki sembolü raporladı: parça reddedilir.
  assert.equal(result.chunks[0]!.outcome, 'FAILED')
})

test('a symbol measured twice across chunks is refused', async () => {
  const symbols = universe(240)
  let call = 0
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => { call++; return ready(part, [metric(call === 1 ? part[0]! : symbols[0]!)]) },
  })
  assert.equal(result.chunks[0]!.outcome, 'READY')
  assert.equal(result.chunks[1]!.outcome, 'FAILED')
})

test('an invalid metric fails its chunk instead of entering the rows', async () => {
  const symbols = universe(120)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => ready(part, [metric(part[0]!, { close: -1 })]),
  })
  assert.equal(result.chunks[0]!.outcome, 'FAILED')
  assert.equal(result.rows.length, 0)
})

test('a checked count larger than the chunk is refused', async () => {
  const symbols = universe(120)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => ({ ...ready(part), checked: part.length + 1 }),
  })
  assert.equal(result.chunks[0]!.outcome, 'FAILED')
  assert.equal(result.covered, 0)
})

test('a READY chunk with no measured period counts as checked zero, not as coverage', async () => {
  const symbols = universe(120)
  const result = await scanUniverse({
    universe: symbols,
    run: async () => ({ status: 'READY' as BorsapyStatus, checked: 0, periods: {} }),
  })
  assert.equal(result.chunks[0]!.outcome, 'READY')
  assert.equal(result.covered, 0)
  assert.equal(result.uncovered, 120)
  assert.equal(result.complete, false)
})

// --- sinyaller -----------------------------------------------------------------

test('only matching rows are listed and they are sorted by signal strength', async () => {
  const symbols = universe(4)
  const rows = [
    metric(symbols[0]!, { close: 99, previousClose: 100, priorHigh: 105, volumeRatio: 1 }), // sinyal yok
    metric(symbols[1]!, { close: 110, previousClose: 100, priorHigh: 105, volumeRatio: 2 }), // iki sinyal
    metric(symbols[2]!, { close: 110, previousClose: 100, priorHigh: 105, volumeRatio: 1 }), // breakout
    metric(symbols[3]!, { close: 110, previousClose: 100, priorHigh: 105, volumeRatio: 3 }), // iki sinyal
  ]
  const result = await scanUniverse({ universe: symbols, run: async (part) => ready(part, rows), chunkSize: 4 })
  assert.equal(result.rows.length, 3)
  assert.deepEqual(result.rows.map((row) => row.symbol), [symbols[3], symbols[1], symbols[2]])
  assert.deepEqual(result.rows[0]!.signals, ['breakout', 'volume'])
})

test('rows never come from a failed chunk', async () => {
  const symbols = universe(240)
  const result = await scanUniverse({
    universe: symbols,
    run: async (part) => (part[0] === symbols[0] ? { status: 'NO_DATA' as BorsapyStatus } : ready(part)),
  })
  assert.ok(result.rows.every((row) => symbols.indexOf(row.symbol) >= 120))
})
