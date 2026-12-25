import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UsPaperOrder } from '../../shared/us-market.ts'
import { openGuardState } from './guard-state.ts'
import { canAnchor, deriveEquityLedger, type EquityLedgerAnchor } from './equity-ledger.ts'

const AT = '2026-12-25T13:29:00.000Z'
const REF = 'a'.repeat(64)
const anchor: EquityLedgerAnchor = { accountRef: REF, cashMajor: 100_000, anchoredAt: '2026-12-01T00:00:00.000Z' }

function order(over: Partial<UsPaperOrder>): UsPaperOrder {
  return {
    id: 'mbp-' + '1'.repeat(40), symbol: 'AAPL', createdAt: AT, updatedAt: AT, marketBarEnd: AT, scanId: 's',
    state: 'CLOSED', plan: { qty: 10, limit: 100, stop: 90, target: 120 } as UsPaperOrder['plan'],
    filledQty: 0, entryAvg: null, exitQty: 0, exitAvg: null, realizedGrossUsd: null,
    brokerStatus: 'filled', detail: '', ...over,
  }
}

test('an open position and its cash both come from verified fills', () => {
  const ledger = deriveEquityLedger([
    order({ id: 'o1', symbol: 'AAPL', state: 'PROTECTED', filledQty: 10, entryAvg: 200 }),
  ], anchor, REF, AT)
  assert.deepEqual(ledger?.positions, [{ symbol: 'AAPL', quantity: 10 }])
  assert.equal(ledger?.cashMajor, 100_000 - 10 * 200)
  assert.deepEqual(ledger?.openOrderIds, ['o1'])
})

test('a fully exited order leaves no position and returns its proceeds to cash', () => {
  const ledger = deriveEquityLedger([
    order({ id: 'o1', symbol: 'AAPL', state: 'CLOSED', filledQty: 10, entryAvg: 200, exitQty: 10, exitAvg: 210 }),
  ], anchor, REF, AT)
  assert.deepEqual(ledger?.positions, [])
  assert.equal(ledger?.cashMajor, 100_000 - 2_000 + 2_100)
  assert.deepEqual(ledger?.openOrderIds, [], 'kapanmış emir açık emir değildir')
})

test('a partial exit leaves the remaining shares held', () => {
  const ledger = deriveEquityLedger([
    order({ id: 'o1', symbol: 'AAPL', state: 'ATTENTION', filledQty: 10, entryAvg: 200, exitQty: 4, exitAvg: 210 }),
  ], anchor, REF, AT)
  assert.deepEqual(ledger?.positions, [{ symbol: 'AAPL', quantity: 6 }])
  assert.equal(ledger?.cashMajor, 100_000 - 2_000 + 840)
})

test('positions in the same symbol across several orders add up', () => {
  const ledger = deriveEquityLedger([
    order({ id: 'o1', symbol: 'AAPL', state: 'CLOSED', filledQty: 10, entryAvg: 200, exitQty: 10, exitAvg: 205 }),
    order({ id: 'o2', symbol: 'AAPL', state: 'PROTECTED', filledQty: 5, entryAvg: 210 }),
    order({ id: 'o3', symbol: 'MSFT', state: 'PROTECTED', filledQty: 3, entryAvg: 400 }),
  ], anchor, REF, AT)
  assert.deepEqual(ledger?.positions.sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [{ symbol: 'AAPL', quantity: 5 }, { symbol: 'MSFT', quantity: 3 }])
})

test('an older still-open order is not dropped — the reason the full history is read', () => {
  // `list()` son 50 kayıtla sınırlı; 50'den eski açık bir pozisyon oradan türetilseydi yok sayılırdı.
  const old = order({ id: 'eski', symbol: 'NVDA', state: 'PROTECTED', filledQty: 7, entryAvg: 100 })
  const recent = Array.from({ length: 60 }, (_, i) =>
    order({ id: 'o' + i, symbol: 'AAPL', state: 'CLOSED', filledQty: 1, entryAvg: 10, exitQty: 1, exitAvg: 10 }))
  const ledger = deriveEquityLedger([old, ...recent], anchor, REF, AT)
  assert.ok(ledger?.positions.some(p => p.symbol === 'NVDA' && p.quantity === 7))
})

test('a filled entry with no average price invalidates the whole ledger', () => {
  assert.equal(deriveEquityLedger([order({ filledQty: 10, entryAvg: null })], anchor, REF, AT), null)
  assert.equal(deriveEquityLedger([order({ filledQty: 10, entryAvg: 0 })], anchor, REF, AT), null)
  assert.equal(deriveEquityLedger([order({ filledQty: 10, entryAvg: 200, exitQty: 5, exitAvg: null })], anchor, REF, AT), null)
})

test('one unreadable order rejects the ledger rather than being skipped', () => {
  const ledger = deriveEquityLedger([
    order({ id: 'o1', symbol: 'AAPL', state: 'PROTECTED', filledQty: 10, entryAvg: 200 }),
    order({ id: 'o2', symbol: 'MSFT', state: 'PROTECTED', filledQty: 5, entryAvg: null }),
  ], anchor, REF, AT)
  assert.equal(ledger, null, 'kalanı kabul etmek MSFT pozisyonunu yok göstermek olurdu')
})

test('an exit larger than the fill is impossible and invalidates the ledger', () => {
  assert.equal(deriveEquityLedger([order({ filledQty: 5, entryAvg: 100, exitQty: 6, exitAvg: 100 })], anchor, REF, AT), null)
})

test('a fractional share count invalidates the ledger rather than being rounded', () => {
  assert.equal(deriveEquityLedger([order({ filledQty: 1.5, entryAvg: 100 })], anchor, REF, AT), null)
})

test('an anchor from another PAPER account says nothing about this one', () => {
  const other = deriveEquityLedger([order({ filledQty: 10, entryAvg: 200, state: 'PROTECTED' })],
    { ...anchor, accountRef: 'b'.repeat(64) }, REF, AT)
  assert.equal(other, null)
  assert.equal(deriveEquityLedger([], anchor, null, AT), null, 'hesap kimliği yoksa defter yok')
  assert.equal(deriveEquityLedger([], null, REF, AT), null, 'çapa yoksa nakit referansı yok')
})

test('an anchor may only be set while no position is open', () => {
  assert.equal(canAnchor([]), true)
  assert.equal(canAnchor([order({ filledQty: 0 })]), true)
  assert.equal(canAnchor([order({ filledQty: 10, entryAvg: 200, exitQty: 10, exitAvg: 210 })]), true)
  // Açık pozisyonun üstüne o anki broker nakdini çapa yazmak, maliyeti iki kez saymak olurdu.
  assert.equal(canAnchor([order({ filledQty: 10, entryAvg: 200, state: 'PROTECTED' })]), false)
  assert.equal(canAnchor(null), false)
})

test('the anchor is written once per account and never revised', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-anchor-'))
  const state = openGuardState(join(dir, 'risk-guard.sqlite'))
  try {
    state.setLedgerAnchor({ poolId: 'us-equity', accountRef: REF, cashMajor: 100_000, anchoredAt: AT })
    state.setLedgerAnchor({ poolId: 'us-equity', accountRef: REF, cashMajor: 50_000, anchoredAt: AT })
    assert.equal(state.ledgerAnchor('us-equity', REF)?.cashMajor, 100_000)
    // Başka bir hesabın kendi çapası olur; eskisi silinmez.
    const second = 'b'.repeat(64)
    state.setLedgerAnchor({ poolId: 'us-equity', accountRef: second, cashMajor: 25_000, anchoredAt: AT })
    assert.equal(state.ledgerAnchor('us-equity', second)?.cashMajor, 25_000)
    assert.equal(state.ledgerAnchor('us-equity', REF)?.cashMajor, 100_000)
    assert.equal(state.ledgerAnchor('us-equity', 'c'.repeat(64)), null)
  } finally { state.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('a position the ledger does not know about surfaces as a mismatch, not as agreement', () => {
  // Aynı hesapta elle açılmış pozisyon defterde yoktur. Bu kasıtlı: defter botun ne yaptığını bilir,
  // hesapta başka birinin ne yaptığını bilemez ve bilmediğini "mutabık" diye raporlamaz.
  const ledger = deriveEquityLedger([], anchor, REF, AT)
  assert.deepEqual(ledger?.positions, [])
  assert.equal(ledger?.cashMajor, 100_000)
})
