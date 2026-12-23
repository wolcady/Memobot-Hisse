import { test } from 'node:test'
import assert from 'node:assert/strict'
import { optionPaperPreflight } from '../../shared/option-paper-preflight.ts'
import type { OptionPaperPreflightInput } from '../../shared/option-paper-preflight.ts'

const now = Date.parse('2026-12-23T16:00:00.000Z')
const nextClose = new Date(now + 2 * 3_600_000).toISOString()
const quoteAt = new Date(now - 5_000).toISOString()
const sessionAt = new Date(now - 5_000).toISOString()
const expiration = '2027-01-22' // ~30 DTE from 2026-12-23

function baseInput(overrides: Partial<OptionPaperPreflightInput> = {}): OptionPaperPreflightInput {
  return {
    now,
    account: { blocked: false, cashUsd: 5_000, buyingPowerUsd: 5_000, session: { open: true, at: sessionAt, nextOpen: sessionAt, nextClose } },
    contract: { symbol: 'AAPL270122C00200000', feed: 'opra', bid: 2.3, ask: 2.5, quoteAt, expiration },
    side: 'buy',
    qty: 2,
    hasOpenEntry: false,
    limits: { minDays: 14, maxDays: 45, maxSpreadPercent: 15, maxContracts: 10, maxPositionPremiumPercent: 10, referenceCapitalUsd: 10_000 },
    ...overrides,
  }
}

test('well-formed opening plan is READY with buy_to_open and priced premium', () => {
  const result = optionPaperPreflight(baseInput())
  assert.equal(result.status, 'READY')
  assert.equal(result.plan?.positionIntent, 'buy_to_open')
  assert.equal(result.plan?.limit, 2.5)
  assert.equal(result.plan?.premiumUsd, 500) // 2.50 * 100 * 2
  assert.ok(result.plan!.dte >= 14 && result.plan!.dte <= 45)
})

test('closing plan requires a verified open entry and is sell_to_close otherwise blocked', () => {
  const blocked = optionPaperPreflight(baseInput({ side: 'sell', hasOpenEntry: false }))
  assert.equal(blocked.status, 'BLOCKED')
  assert.ok(blocked.reasons[0].length > 0)
  const ready = optionPaperPreflight(baseInput({ side: 'sell', hasOpenEntry: true }))
  assert.equal(ready.status, 'READY')
  assert.equal(ready.plan?.positionIntent, 'sell_to_close')
  assert.equal(ready.plan?.limit, 2.3)
})

test('a second opening plan on an already-open, unreconciled contract is blocked, never defaulted', () => {
  const result = optionPaperPreflight(baseInput({ side: 'buy', hasOpenEntry: true }))
  assert.equal(result.status, 'BLOCKED')
  assert.equal(result.plan, null)
})

test('indicative feed is never accepted, only opra', () => {
  const result = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, feed: 'indicative' } }))
  assert.equal(result.status, 'BLOCKED')
})

test('stale, inverted or missing quotes are blocked', () => {
  const stale = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, quoteAt: new Date(now - 60_000).toISOString() } }))
  assert.equal(stale.status, 'BLOCKED')
  const inverted = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, bid: 5.1, ask: 5.0 } }))
  assert.equal(inverted.status, 'BLOCKED')
  const missing = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, bid: null } }))
  assert.equal(missing.status, 'BLOCKED')
})

test('spread above policy max is blocked', () => {
  const result = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, bid: 3.0, ask: 5.0 } }))
  assert.equal(result.status, 'BLOCKED')
})

test('DTE outside the policy band is blocked in both directions', () => {
  const tooSoon = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, symbol: 'AAPL270105C00200000', expiration: '2027-01-05' } }))
  assert.equal(tooSoon.status, 'BLOCKED')
  const tooFar = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, symbol: 'AAPL270315C00200000', expiration: '2027-03-15' } }))
  assert.equal(tooFar.status, 'BLOCKED')
})

test('a broker-unparseable or expiration-mismatched symbol is never treated as a tradable contract', () => {
  const malformed = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, symbol: 'NOT-AN-OPTION' } }))
  assert.equal(malformed.status, 'BLOCKED')
  const mismatched = optionPaperPreflight(baseInput({ contract: { ...baseInput().contract, symbol: 'AAPL270201C00200000' } }))
  assert.equal(mismatched.status, 'BLOCKED')
})

test('account blocked or session closed/stale/too-short is blocked', () => {
  const blockedAccount = optionPaperPreflight(baseInput({ account: { ...baseInput().account, blocked: true } }))
  assert.equal(blockedAccount.status, 'BLOCKED')
  const closedSession = optionPaperPreflight(baseInput({ account: { ...baseInput().account, session: { ...baseInput().account.session, open: false } } }))
  assert.equal(closedSession.status, 'BLOCKED')
  const shortSession = optionPaperPreflight(baseInput({ account: { ...baseInput().account, session: { ...baseInput().account.session, nextClose: new Date(now + 60_000).toISOString() } } }))
  assert.equal(shortSession.status, 'BLOCKED')
})

test('insufficient cash/buying power or premium budget blocks an opening plan but never a closing one', () => {
  const noCash = optionPaperPreflight(baseInput({ account: { ...baseInput().account, cashUsd: 100, buyingPowerUsd: 100 } }))
  assert.equal(noCash.status, 'BLOCKED')
  const overBudget = optionPaperPreflight(baseInput({ limits: { ...baseInput().limits, maxPositionPremiumPercent: 1 } })) // budget 100 < premium 500
  assert.equal(overBudget.status, 'BLOCKED')
  const closingWithNoCash = optionPaperPreflight(baseInput({ side: 'sell', hasOpenEntry: true, account: { ...baseInput().account, cashUsd: 0, buyingPowerUsd: 0 } }))
  assert.equal(closingWithNoCash.status, 'READY')
})

test('quantity outside [1, maxContracts] or invalid limits are blocked, never throw', () => {
  assert.equal(optionPaperPreflight(baseInput({ qty: 0 })).status, 'BLOCKED')
  assert.equal(optionPaperPreflight(baseInput({ qty: 11 })).status, 'BLOCKED')
  assert.equal(optionPaperPreflight(baseInput({ limits: { ...baseInput().limits, maxDays: 10 } })).status, 'BLOCKED')
  assert.doesNotThrow(() => optionPaperPreflight(baseInput({ now: NaN })))
  assert.equal(optionPaperPreflight(baseInput({ now: NaN })).status, 'BLOCKED')
})
