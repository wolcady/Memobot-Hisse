import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { UsPaperPortfolio, UsPaperPreflight } from '../../shared/us-market.ts'
import { alpacaPaperClient } from './alpaca.ts'
import { paperOrderSchema, startPaperOrders } from './paper-orders.ts'

const now = Date.parse('2025-11-28T15:31:00Z')
const at = new Date(now).toISOString()
const parentId = 'c2345678-1234-1234-1234-123456789001'
const takeId = 'c2345678-1234-1234-1234-123456789002'
const stopId = 'c2345678-1234-1234-1234-123456789003'
const check: UsPaperPreflight = {
  symbol: 'ACME', at, scanId: 'scan-1', status: 'READY', reasons: [],
  plan: { qty: 3, limit: 10, stop: 9, target: 14, exposureUsd: 30, plannedRiskUsd: 3 },
}
const accountRef = 'test-paper-account'
const portfolio: UsPaperPortfolio = {
  positions: [], orders: [], orderLimitReached: false, hasOtherAssets: false,
  account: { accountRef, accountStatus: 'ACTIVE', blocked: false, cashUsd: 1000, buyingPowerUsd: 1000,
    equityUsd: 1000, priorEquityUsd: 1000, session: { at, open: true, nextOpen: '', nextClose: '2025-11-28T18:00:00Z' } },
}

function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec(paperOrderSchema)
  return { db, orders: startPaperOrders(() => db) }
}

test('PAPER emri bir kez gönderilir ve gerçekleşen dolumlarla kapanır', async () => {
  const { db, orders } = setup()
  try {
    let id = ''
    let posts = 0
    let done = false
    const provider = alpacaPaperClient({ key: 'paper-test-key', secret: 'paper-test-secret' }, async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, 'https://paper-api.alpaca.markets')
      if (init?.method === 'POST') {
        posts++
        const body = JSON.parse(String(init.body))
        id = body.client_order_id
        assert.equal(body.side, 'buy')
        assert.equal(body.order_class, 'bracket')
        assert.equal(body.extended_hours, false)
        assert.equal(body.stop_loss.stop_price, '9.00')
        assert.equal(body.take_profit.limit_price, '14.00')
      }
      const parent = { id: parentId, asset_class: 'us_equity', client_order_id: id, order_class: 'bracket',
        symbol: 'ACME', side: 'buy', type: 'limit', status: done ? 'filled' : 'accepted',
        filled_qty: done ? '3' : '0', filled_avg_price: done ? '9.90' : null }
      if (url.pathname === '/v2/orders/' + parentId) return Response.json({ ...parent, legs: [
        { id: takeId, symbol: 'ACME', side: 'sell', type: 'limit', status: 'filled', filled_qty: '3', filled_avg_price: '14.10' },
        { id: stopId, symbol: 'ACME', side: 'sell', type: 'stop', status: 'canceled', filled_qty: '0', filled_avg_price: null },
      ] })
      return Response.json(parent)
    })
    const input = { provider, check, accountRef, marketBarEnd: '2025-11-28T15:30:00Z', feed: 'iex' as const }
    assert.deepEqual(await Promise.all([orders.submit(input), orders.submit(input)]), [true, false])
    assert.equal(orders.active()?.state, 'ENTRY_PENDING')
    done = true
    await orders.reconcile(provider, portfolio, true, now + 10000)
    assert.equal(orders.active(), null)
    assert.equal(orders.list()[0].state, 'CLOSED')
    assert.ok(Math.abs((orders.list()[0].realizedGrossUsd ?? 0) - 12.6) < 1e-8)
    assert.equal(await orders.submit(input), false)
    assert.equal(posts, 1)
  } finally {
    db.close()
  }
})

test('Belirsiz emir yanıtı yeniden gönderilmez ve sıradaki girişi engeller', async () => {
  const { db, orders } = setup()
  try {
    let posts = 0
    const provider = alpacaPaperClient({ key: 'paper-test-key', secret: 'paper-test-secret' }, async (_url, init) => {
      if (init?.method === 'POST') { posts++; throw new TypeError('Network error') }
      return Response.json({}, { status: 404 })
    })
    const input = { provider, check, accountRef, marketBarEnd: '2025-11-28T15:30:00Z', feed: 'iex' as const }
    assert.equal(await orders.submit(input), true)
    assert.equal(orders.active()?.state, 'UNKNOWN')
    await orders.reconcile(provider, portfolio, true, now + 10000)
    assert.equal(orders.active()?.state, 'UNKNOWN')
    assert.equal(await orders.submit({ ...input, marketBarEnd: '2025-11-28T15:45:00Z' }), false)
    assert.equal(posts, 1)
  } finally {
    db.close()
  }
})

test('PAPER dolum miktarı geriye giderse kayıt korunur ve yeni giriş engellenir', async () => {
  const { db, orders } = setup()
  try {
    let id = ''
    const provider = alpacaPaperClient({ key: 'test', secret: 'test' }, async (_url, init) => {
      const post = init?.method === 'POST'
      if (post) id = JSON.parse(String(init.body)).client_order_id
      return Response.json({ id: parentId, asset_class: 'us_equity', client_order_id: id, order_class: 'bracket',
        symbol: 'ACME', side: 'buy', type: 'limit', status: 'partially_filled',
        filled_qty: post ? '2' : '1', filled_avg_price: '10' })
    })
    const input = { provider, check, accountRef, marketBarEnd: '2025-11-28T15:30:00Z', feed: 'iex' as const }
    assert.equal(await orders.submit(input), true)
    await orders.reconcile(provider, portfolio, true, now + 10000)
    assert.equal(orders.active()?.state, 'ATTENTION')
    assert.equal(orders.active()?.filledQty, 2)
    assert.equal(await orders.submit({ ...input, marketBarEnd: '2025-11-28T15:45:00Z' }), false)
  } finally { db.close() }
})
