// V6-EXE-004 — "account lease" and "hisse ortak bütçe" (shared equity budget) requirement for US
// option PAPER: equities and options share one US PAPER account, so they must share its lease and
// RSK-001 capital/risk pool, not get a second, options-only lease table. This regresses the
// existing, unmodified us_paper_lease mechanism (server/us/paper-orders.ts) under a distinct
// options-side owner id, proving an options submission can reuse it as-is for cross-engine mutual
// exclusion on the single shared account.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { paperOrderSchema, startPaperOrders } from './paper-orders.ts'

function setup() {
  const db = new DatabaseSync(':memory:')
  db.exec(paperOrderSchema)
  return startPaperOrders(() => db)
}

test('an options-side owner cannot acquire the shared lease while the equity engine holds it', () => {
  const { withLease } = setup()
  const now = Date.parse('2026-12-23T16:00:00.000Z')
  assert.equal(withLease('us-equity-worker', now), true)
  assert.equal(withLease('us-options-worker', now + 1_000), false)
})

test('releasing the shared lease lets the other engine acquire it, proving the lease is truly shared, not duplicated', () => {
  const { withLease, releaseLease } = setup()
  const now = Date.parse('2026-12-23T16:00:00.000Z')
  assert.equal(withLease('us-equity-worker', now), true)
  releaseLease('us-equity-worker')
  assert.equal(withLease('us-options-worker', now + 1_000), true)
})

test('an expired lease is reclaimable by either engine without a release', () => {
  const { withLease } = setup()
  const now = Date.parse('2026-12-23T16:00:00.000Z')
  assert.equal(withLease('us-equity-worker', now), true)
  assert.equal(withLease('us-options-worker', now + 121_000), true) // past the 120s expiry
})

test('releasing with the wrong owner id never frees a lease held by another engine', () => {
  const { withLease, releaseLease } = setup()
  const now = Date.parse('2026-12-23T16:00:00.000Z')
  assert.equal(withLease('us-equity-worker', now), true)
  releaseLease('us-options-worker')
  assert.equal(withLease('us-options-worker', now + 1_000), false)
})
