// V6-EXE-002 — Regression over the existing (already-accepted) V5 US equity PAPER bracket/OCO engine
// (startPaperOrders / alpacaPaperClient): idempotency, partial fill, timeout, restart, orphan position.
// No behavior change to paper-orders.ts; this file only proves the existing contract under each case.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { UsPaperPortfolio, UsPaperPreflight } from '../../shared/us-market.ts'
import { alpacaPaperClient } from './alpaca.ts'
import { paperOrderSchema, startPaperOrders } from './paper-orders.ts'

const now = Date.parse('2025-11-28T15:31:00Z')
const at = new Date(now).toISOString()
const parentId = 'c2345678-1234-1234-1234-123456789001'
const protectionBrokerId = 'c2345678-1234-1234-1234-123456789009'
const check: UsPaperPreflight = {
  symbol: 'ACME', at, scanId: 'scan-1', status: 'READY', reasons: [],
  plan: { qty: 3, limit: 10, stop: 9, target: 14, exposureUsd: 30, plannedRiskUsd: 3 },
}
const accountRef = 'test-paper-account'
function portfolio(over: Partial<UsPaperPortfolio> = {}): UsPaperPortfolio {
  return {
    positions: [], orders: [], orderLimitReached: false, hasOtherAssets: false,
    account: { accountRef, accountStatus: 'ACTIVE', blocked: false, cashUsd: 1000, buyingPowerUsd: 1000,
      equityUsd: 1000, priorEquityUsd: 1000, session: { at, open: true, nextOpen: '', nextClose: '2025-11-28T18:00:00Z' } },
    ...over,
  }
}
function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec(paperOrderSchema)
  return { db, orders: () => startPaperOrders(() => db) }
}
function inputFor(provider: ReturnType<typeof alpacaPaperClient>) {
  return { provider, check, accountRef, marketBarEnd: '2025-11-28T15:30:00Z', feed: 'iex' as const }
}

test('idempotency: a second sequential submit for the same decision never reaches the broker', async () => {
  const { db, orders } = setup()
  try {
    let posts = 0
    const provider = alpacaPaperClient({ key: 'k', secret: 's' }, async (_url, init) => {
      if (init?.method === 'POST') posts++
      return Response.json({ id: parentId, asset_class: 'us_equity', client_order_id: 'x', order_class: 'bracket',
        symbol: 'ACME', side: 'buy', type: 'limit', status: 'accepted', filled_qty: '0', filled_avg_price: null })
    })
    const input = inputFor(provider)
    const first = await orders().submit(input)
    const second = await orders().submit(input) // sequential, after the first already claimed the active slot
    assert.equal(first, true)
    assert.equal(second, false)
    assert.equal(posts, 1)
    assert.equal(orders().list().length, 1)
  } finally { db.close() }
})

test('partial fill: a terminal entry with remaining unprotected shares submits OCO protection exactly once', async () => {
  const { db, orders } = setup()
  try {
    let entryId = ''
    let protectionId = ''
    let protectionPosts = 0
    const entryOrder = () => ({ id: parentId, asset_class: 'us_equity', client_order_id: entryId, order_class: 'bracket',
      symbol: 'ACME', side: 'buy', type: 'limit', status: 'canceled', filled_qty: '2', filled_avg_price: '10', legs: [] })
    const protectionOrder = () => ({ id: protectionBrokerId, asset_class: 'us_equity', client_order_id: protectionId,
      order_class: 'oco', symbol: 'ACME', side: 'sell', type: 'limit', status: 'accepted', filled_qty: '0', filled_avg_price: null, legs: [] })
    const provider = alpacaPaperClient({ key: 'k', secret: 's' }, async (reqUrl, init) => {
      const url = new URL(String(reqUrl))
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (body.order_class === 'bracket') { entryId = body.client_order_id; return Response.json(entryOrder()) }
        protectionId = body.client_order_id; protectionPosts++
        return Response.json(protectionOrder())
      }
      const queried = url.searchParams.get('client_order_id') ?? ''
      const byPath = url.pathname.replace(/^\/v2\/orders\//, '')
      if ((protectionId && queried === protectionId) || (protectionId && byPath === protectionBrokerId)) return Response.json(protectionOrder())
      return Response.json(entryOrder())
    })
    provider.quote = async () => ({ bid: 10, ask: 10.05, at: new Date().toISOString() })
    const input = inputFor(provider)
    assert.equal(await orders().submit(input), true)
    const withPosition = portfolio({ positions: [{ symbol: 'ACME', side: 'long', quantity: 2, marketValueUsd: 20, unrealizedUsd: 0 }] })
    await orders().reconcile(provider, withPosition, true, now + 5_000)
    const firstProtectionId = orders().active()?.protectionId
    assert.ok(firstProtectionId, 'protection order should have been requested')
    assert.equal(protectionPosts, 1)
    // A later reconcile with the same unresolved shortfall must not resend the protection request.
    await orders().reconcile(provider, withPosition, true, now + 6_000)
    assert.equal(protectionPosts, 1)
    assert.equal(orders().active()?.protectionId, firstProtectionId)
  } finally { db.close() }
})

test('timeout: an unfilled entry past its lifetime is canceled once, and re-requested if still pending after the retry window', async () => {
  const { db, orders } = setup()
  try {
    let deletes = 0
    let entryId = ''
    const provider = alpacaPaperClient({ key: 'k', secret: 's' }, async (_url, init) => {
      if (init?.method === 'DELETE') { deletes++; return new Response(null, { status: 204 }) }
      if (init?.method === 'POST') entryId = JSON.parse(String(init.body)).client_order_id
      return Response.json({ id: parentId, asset_class: 'us_equity', client_order_id: entryId, order_class: 'bracket',
        symbol: 'ACME', side: 'buy', type: 'limit', status: 'accepted', filled_qty: '0', filled_avg_price: null })
    })
    const input = inputFor(provider)
    assert.equal(await orders().submit(input), true)
    // Still well inside the 120s entry lifetime: no cancel.
    await orders().reconcile(provider, portfolio(), true, now + 10_000)
    assert.equal(deletes, 0)
    assert.equal(orders().active()?.state, 'ENTRY_PENDING')
    // Past the entry lifetime: exactly one cancel request, state moves to CANCEL_PENDING.
    await orders().reconcile(provider, portfolio(), true, now + 130_000)
    assert.equal(deletes, 1)
    assert.equal(orders().active()?.state, 'CANCEL_PENDING')
    // Shortly after: broker still reports it working, but the 90s retry window has not elapsed — no resend.
    await orders().reconcile(provider, portfolio(), true, now + 160_000)
    assert.equal(deletes, 1)
    // Past the 90s retry window with no broker resolution: the cancel is retried.
    await orders().reconcile(provider, portfolio(), true, now + 230_000)
    assert.equal(deletes, 2)
  } finally { db.close() }
})

test('restart: a fresh runtime instance over the same persisted store resumes the exact same order to completion', async () => {
  const { db, orders } = setup()
  try {
    let done = false
    let entryId = ''
    const provider = alpacaPaperClient({ key: 'k', secret: 's' }, async (_url, init) => {
      if (init?.method === 'POST') entryId = JSON.parse(String(init.body)).client_order_id
      return Response.json({
        id: parentId, asset_class: 'us_equity', client_order_id: entryId, order_class: 'bracket', symbol: 'ACME', side: 'buy',
        type: 'limit', status: done ? 'filled' : 'accepted', filled_qty: done ? '3' : '0', filled_avg_price: done ? '9.90' : null,
        legs: done ? [
          { id: 'c2345678-1234-1234-1234-123456789010', symbol: 'ACME', side: 'sell', type: 'limit', status: 'filled', filled_qty: '3', filled_avg_price: '14.10' },
          { id: 'c2345678-1234-1234-1234-123456789011', symbol: 'ACME', side: 'sell', type: 'stop', status: 'canceled', filled_qty: '0', filled_avg_price: null },
        ] : [],
      })
    })
    const input = inputFor(provider)
    assert.equal(await orders().submit(input), true)
    const beforeRestart = orders().active()
    assert.equal(beforeRestart?.state, 'ENTRY_PENDING')
    // Simulate a process restart: a brand-new runtime wrapper over the same durable store, no in-memory state carried over.
    const restarted = startPaperOrders(() => db)
    assert.deepEqual(restarted.active(), beforeRestart)
    done = true
    await restarted.reconcile(provider, portfolio(), true, now + 20_000)
    assert.equal(restarted.active(), null)
    assert.equal(restarted.list()[0].state, 'CLOSED')
  } finally { db.close() }
})

test('orphan position: a tracked order the broker can no longer find, while the position itself is still open, never silently drops to VOID', async () => {
  const { db, orders } = setup()
  try {
    const provider = alpacaPaperClient({ key: 'k', secret: 's' }, async () => Response.json({}, { status: 404 }))
    const input = inputFor(provider)
    assert.equal(await orders().submit(input), true)
    const orphaned = portfolio({ positions: [{ symbol: 'ACME', side: 'long', quantity: 3, marketValueUsd: 30, unrealizedUsd: 0 }] })
    await orders().reconcile(provider, orphaned, true, now + 10_000)
    assert.equal(orders().active()?.state, 'UNKNOWN')
    // Even long after the window that would void a truly absent, flat order, a real open position keeps it UNKNOWN.
    await orders().reconcile(provider, orphaned, true, now + 60 * 60_000)
    assert.equal(orders().active()?.state, 'UNKNOWN')
    assert.notEqual(orders().active()?.state, 'VOID')
  } finally { db.close() }
})
