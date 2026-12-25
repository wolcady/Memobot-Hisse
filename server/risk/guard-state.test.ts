import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openGuardState } from './guard-state.ts'

function withState<T>(action: (state: ReturnType<typeof openGuardState>) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'guard-state-'))
  const state = openGuardState(join(dir, 'risk-guard.sqlite'))
  try { return action(state) } finally { state.close(); rmSync(dir, { recursive: true, force: true }) }
}

const at = '2026-12-25T10:00:00.000Z'
const later = '2026-12-25T11:00:00.000Z'

// --- kill switch ---------------------------------------------------------------

test('a fresh state has no tripped switch', () => {
  withState(state => {
    assert.deepEqual(state.killSwitches(), [])
    assert.deepEqual(state.resets(), [])
    assert.deepEqual(state.history(), [])
  })
})

test('a trip is reported to the guard with its operator and reason', () => {
  withState(state => {
    state.trip({ scope: 'US_OPTIONS', at, by: 'otomatik: zarar esigi', reason: 'KILL_LOSS' })
    const switches = state.killSwitches()
    assert.equal(switches.length, 1)
    assert.deepEqual(switches[0], { scope: 'US_OPTIONS', state: 'TRIPPED', at, by: 'otomatik: zarar esigi', reason: 'KILL_LOSS' })
  })
})

test('a reset clears the switch but never erases the history', () => {
  withState(state => {
    state.trip({ scope: 'GLOBAL', at, by: 'otomatik', reason: 'MISMATCH_TOO_LONG' })
    state.reset({ scope: 'GLOBAL', at: later, by: 'wolcady', reason: 'mutabakat saglandi' })
    assert.deepEqual(state.killSwitches(), [])
    assert.equal(state.resets().length, 1)
    // Denetim izi korunur: iki olay da duruyor.
    assert.deepEqual(state.history().map(row => row.kind), ['TRIP', 'RESET'])
  })
})

test('a switch that never tripped cannot be reset', () => {
  withState(state => {
    assert.throws(() => state.reset({ scope: 'BIST', at, by: 'wolcady', reason: 'deneme' }), /Dusmemis|Düşmemiş/)
  })
})

test('a reset demands a named operator and a reason', () => {
  withState(state => {
    state.trip({ scope: 'BIST', at, by: 'otomatik', reason: 'GUARD' })
    assert.throws(() => state.reset({ scope: 'BIST', at: later, by: '  ', reason: 'x' }), /metin/)
    assert.throws(() => state.reset({ scope: 'BIST', at: later, by: 'wolcady', reason: '' }), /metin/)
    // Reddedilen resetler durumu değiştirmedi.
    assert.equal(state.killSwitches().length, 1)
  })
})

test('a re-trip after a reset is reported again', () => {
  withState(state => {
    state.trip({ scope: 'US_EQUITY', at, by: 'otomatik', reason: 'KILL_LOSS' })
    state.reset({ scope: 'US_EQUITY', at: later, by: 'wolcady', reason: 'incelendi' })
    state.trip({ scope: 'US_EQUITY', at: '2026-12-25T12:00:00.000Z', by: 'otomatik', reason: 'KILL_LOSS' })
    assert.equal(state.killSwitches().length, 1)
    assert.equal(state.history().length, 3)
  })
})

test('scopes are independent and an invalid scope is refused', () => {
  withState(state => {
    state.trip({ scope: 'BIST', at, by: 'otomatik', reason: 'GUARD' })
    state.trip({ scope: 'US_EQUITY', at, by: 'otomatik', reason: 'GUARD' })
    state.reset({ scope: 'BIST', at: later, by: 'wolcady', reason: 'duzeldi' })
    assert.deepEqual(state.killSwitches().map(row => row.scope), ['US_EQUITY'])
    assert.throws(() => state.trip({ scope: 'HEPSI' as never, at, by: 'x', reason: 'y' }), /kapsam/)
  })
})

test('a trip refuses an unusable timestamp', () => {
  withState(state => {
    assert.throws(() => state.trip({ scope: 'GLOBAL', at: 'dun', by: 'x', reason: 'y' }), /zaman damgasi|zaman damgası/)
  })
})

// --- günlük zarar latch'i --------------------------------------------------------

test('a latch is stored per pool and trading day', () => {
  withState(state => {
    assert.equal(state.latch('US', '2026-12-25'), null)
    state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 12_500 })
    assert.deepEqual(state.latch('US', '2026-12-25'),
      { poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 12_500 })
    // Başka gün ve başka havuz etkilenmez.
    assert.equal(state.latch('US', '2026-12-26'), null)
    assert.equal(state.latch('BIST', '2026-12-25'), null)
  })
})

test('an existing latch is never loosened by a later, smaller loss', () => {
  withState(state => {
    state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 12_500 })
    state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: later, lossMinor: 10 })
    // İlk düşüş anı ve tutarı korunur; latch gün boyunca durur.
    assert.deepEqual(state.latch('US', '2026-12-25'),
      { poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 12_500 })
  })
})

test('a malformed latch is refused', () => {
  withState(state => {
    assert.throws(() => state.setLatch({ poolId: 'US', day: '25.12.2026', trippedAt: at, lossMinor: 1 }), /islem gunu|işlem günü/)
    assert.throws(() => state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: 'dun', lossMinor: 1 }), /zaman damgasi|zaman damgası/)
    assert.throws(() => state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: -1 }), /zarar/)
    assert.throws(() => state.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 1.5 }), /zarar/)
  })
})

// --- mutabakat -------------------------------------------------------------------

test('a mismatch keeps its first observation instead of restarting the clock', () => {
  withState(state => {
    assert.equal(state.mismatchSince('US'), null)
    state.markMismatch('US', at)
    state.markMismatch('US', later)
    // Süren bir uyuşmazlık her kontrolde yeniden başlasaydı süre eşiği hiç dolmazdı.
    assert.equal(state.mismatchSince('US'), at)
  })
})

test('a matched reconciliation clears the mismatch and a new one starts fresh', () => {
  withState(state => {
    state.markMismatch('US', at)
    state.clearMismatch('US')
    assert.equal(state.mismatchSince('US'), null)
    state.markMismatch('US', later)
    assert.equal(state.mismatchSince('US'), later)
  })
})

test('mismatch state is per pool', () => {
  withState(state => {
    state.markMismatch('US', at)
    assert.equal(state.mismatchSince('BIST'), null)
  })
})

// --- kalıcılık -------------------------------------------------------------------

test('state survives reopening, which is the point of persisting it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-state-'))
  const file = join(dir, 'risk-guard.sqlite')
  try {
    const first = openGuardState(file)
    first.trip({ scope: 'GLOBAL', at, by: 'otomatik', reason: 'KILL_LOSS' })
    first.setLatch({ poolId: 'US', day: '2026-12-25', trippedAt: at, lossMinor: 900 })
    first.markMismatch('US', at)
    first.close()

    const second = openGuardState(file)
    try {
      assert.equal(second.killSwitches().length, 1)
      assert.equal(second.latch('US', '2026-12-25')?.lossMinor, 900)
      assert.equal(second.mismatchSince('US'), at)
    } finally { second.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
