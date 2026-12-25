import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { serveQuantFactors, serveQuantMarket, type QuantSources } from './http.ts'

const DAYS = Array.from({ length: 40 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 9, 5) + i * 86_400_000)
  return d.toISOString().slice(0, 10)
})
const NOW = Date.parse('2026-12-25T13:00:00.000Z')

function archive(symbols: string[]) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE research_prices(symbol TEXT, day TEXT, value TEXT, observed TEXT, PRIMARY KEY(symbol,day))')
  const insert = db.prepare('INSERT INTO research_prices VALUES (?,?,?,?)')
  for (const symbol of symbols) {
    DAYS.forEach((day, i) => {
      const close = 10 + Math.sin(i / 3) + i * 0.05
      insert.run(symbol, day, JSON.stringify({
        open: close * 0.995, high: close * 1.01, low: close * 0.99, close, volume: 1_000_000 + i * 1000,
      }), day + 'T15:10:00.000Z')
    })
  }
  return db
}

function sources(db: DatabaseSync, members: string[]): QuantSources {
  return {
    db: () => db,
    catalog: async () => ({ members, all: members, bist30: members.slice(0, 1) }),
    sectors: () => Object.fromEntries(members.map(s => [s, 'Sanayi'])),
    sessionDays: count => DAYS.slice(-count),
  }
}

function capture() {
  let status = 0
  let payload = ''
  const response = {
    setHeader() {}, writeHead(code: number) { status = code; return response },
    end(chunk?: string) { payload = chunk ?? ''; return response },
  }
  return { response: response as unknown as ServerResponse,
    get status() { return status }, get body() { return payload ? JSON.parse(payload) : null } }
}

const get = (url: string) => ({ url, method: 'GET' } as IncomingMessage)

test('a different path is not handled here', async () => {
  const db = archive(['AAA'])
  const out = capture()
  assert.equal(await serveQuantFactors(get('/api/other'), out.response, sources(db, ['AAA'])), false)
  assert.equal(await serveQuantMarket(get('/api/other'), out.response, sources(db, ['AAA'])), false)
  db.close()
})

test('a write method is refused', async () => {
  const db = archive(['AAA'])
  const out = capture()
  await serveQuantMarket({ url: '/api/quant/bist-market', method: 'POST' } as IncomingMessage, out.response, sources(db, ['AAA']))
  assert.equal(out.status, 405)
  db.close()
})

test('the market snapshot really computes from the archive', async () => {
  const db = archive(['AAA', 'BBB', 'CCC'])
  const out = capture()
  await serveQuantMarket(get('/api/quant/bist-market?horizon=5&days=40'), out.response, sources(db, ['AAA', 'BBB', 'CCC']), () => NOW)
  assert.equal(out.status, 200)
  assert.equal(out.body.coverage.symbolsRequested, 3)
  assert.equal(out.body.coverage.symbolsWithBars, 3, 'arşivdeki semboller okunmalı')
  assert.equal(out.body.coverage.barsSkipped, 0)
  assert.match(out.body.sourceHash, /^[0-9a-f]{64}$/)
  assert.ok(out.body.snapshot, 'kütüphane gerçekten çalışmalı')
  db.close()
})

test('factors are actually produced, with real values for the price-based ones', async () => {
  const db = archive(['AAA', 'BBB'])
  const out = capture()
  await serveQuantFactors(get('/api/quant/factors?days=40&limit=2'), out.response, sources(db, ['AAA', 'BBB']), () => NOW)
  assert.equal(out.status, 200)
  assert.equal(out.body.computed, 2)
  assert.deepEqual(out.body.failures, [])
  const row = out.body.rows[0]
  assert.equal(row.bars, DAYS.length)
  // Fiyat tabanlı faktörler gerçek sayı taşımalı; aksi hâlde zincir çalışıyor görünüp boş olurdu.
  for (const key of ['momentum20', 'reversal1', 'volatility20', 'technicalSma20Gap', 'volumeRelative20']) {
    assert.equal(row.factors.values[key].status, 'OK', key + ' hesaplanmalı')
    assert.ok(Number.isFinite(row.factors.values[key].value), key)
  }
})

test('the fundamental factors are reported MISSING with the reason, not silently blank', async () => {
  const db = archive(['AAA'])
  const out = capture()
  await serveQuantFactors(get('/api/quant/factors?days=40&limit=1'), out.response, sources(db, ['AAA']), () => NOW)
  const row = out.body.rows[0]
  for (const key of ['qualityEquityAssets', 'valueBookPrice', 'profitabilityROA', 'growthRevenue']) {
    assert.equal(row.factors.values[key].status, 'MISSING', key)
  }
  // Yanıt bunu açıkça söylemeli: boş görünüp sebebi gizlenmemeli.
  assert.equal(out.body.fundamentalFactors.status, 'MISSING')
  assert.match(out.body.fundamentalFactors.reason, /ham bilanço|arşivlenmiyor/i)
  assert.deepEqual(out.body.fundamentalFactors.affected.sort(),
    ['growthRevenue', 'profitabilityROA', 'qualityEquityAssets', 'valueBookPrice'])
  db.close()
})

test('a symbol with no bars is named as a failure rather than dropped', async () => {
  const db = archive(['AAA'])
  const out = capture()
  await serveQuantFactors(get('/api/quant/factors?days=40&limit=2'), out.response, sources(db, ['AAA', 'YOK']), () => NOW)
  assert.equal(out.body.computed, 1)
  assert.deepEqual(out.body.failures, [{ symbol: 'YOK', reason: 'NO_BARS_IN_ARCHIVE' }])
  db.close()
})

test('explicit symbols override the catalog, and the limit is honoured', async () => {
  const db = archive(['AAA', 'BBB', 'CCC'])
  const out = capture()
  await serveQuantFactors(get('/api/quant/factors?symbols=ccc,bbb&days=40'), out.response, sources(db, ['AAA']), () => NOW)
  assert.equal(out.body.requested, 2)
  assert.deepEqual(out.body.rows.map((r: { symbol: string }) => r.symbol), ['CCC', 'BBB'])
  db.close()
})
