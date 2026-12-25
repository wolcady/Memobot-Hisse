/**
 * Kalıcı guard durumunun V6-RSK-006 sözleşmesini **adaptörsüz** beslediğini gösterir.
 *
 * Bu dosyanın amacı sözleşmeyi yeniden test etmek değil (onun kendi testleri var); saklanan
 * kayıtların `evaluateRiskGuard`'ın beklediği şekille birebir oturduğunu ve gerçek bir verdict
 * ürettiğini kanıtlamaktır. Şekil uymasaydı araya dönüştürücü girerdi ve o dönüştürücü, uydurma
 * değer sokulabilecek ilk yer olurdu.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openGuardState } from './guard-state.ts'
import { evaluateRiskGuard, type GuardInput, type GuardLimits, type GuardPool } from '../../shared/risk-guard.ts'

const NOW = Date.parse('2026-12-25T13:00:00.000Z')
const DAY = '2026-12-25'
const OBSERVED = '2026-12-25T12:59:30.000Z'

const limits: GuardLimits = {
  maxEvidenceAgeMs: 10 * 60_000,
  dailyLossLatchFraction: 0.03,
  killLossFraction: 0.06,
  cashToleranceMinor: 100,
  maxWeightDrift: 0.2,
  maxMismatchMs: 15 * 60_000,
}

/** BIST yalnız öneri üretir: broker mutabakatı uygulanamaz, model portföy kanıtı kullanılır. */
function bistPool(overrides: Partial<GuardPool> = {}): GuardPool {
  return {
    id: 'BIST', currency: 'TRY', engines: ['BIST'], tradingDay: DAY,
    equity: { startOfDayMinor: 1_000_000, currentMinor: 1_000_000, source: 'model-portfolio', observedAt: OBSERVED },
    broker: 'NOT_APPLICABLE',
    ledger: { positions: [], cashMinor: 1_000_000, openOrderIds: [] },
    marks: {}, targets: null, mismatchSince: null, latch: null,
    ...overrides,
  }
}

function withState<T>(action: (state: ReturnType<typeof openGuardState>) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'guard-int-'))
  const state = openGuardState(join(dir, 'risk-guard.sqlite'))
  try { return action(state) } finally { state.close(); rmSync(dir, { recursive: true, force: true }) }
}

function evaluate(state: ReturnType<typeof openGuardState>, pool: GuardPool) {
  const input: GuardInput = {
    now: NOW,
    pools: [{ ...pool, latch: state.latch(pool.id, pool.tradingDay), mismatchSince: state.mismatchSince(pool.id) }],
    limits,
    killSwitches: state.killSwitches(),
    resets: state.resets(),
  }
  return evaluateRiskGuard(input)
}

test('a clean persisted state lets the guard allow BIST', () => {
  withState(state => {
    const result = evaluate(state, bistPool())
    const engine = result.engines.find(row => row.engine === 'BIST')
    assert.equal(engine?.mode, 'ALLOW')
  })
})

test('a persisted kill switch reaches the guard and halts the engine', () => {
  withState(state => {
    state.trip({ scope: 'BIST', at: OBSERVED, by: 'otomatik', reason: 'KILL_LOSS' })
    const engine = evaluate(state, bistPool()).engines.find(row => row.engine === 'BIST')
    assert.equal(engine?.mode, 'HALT')
  })
})

test('a GLOBAL kill switch halts every engine, not just one', () => {
  withState(state => {
    state.trip({ scope: 'GLOBAL', at: OBSERVED, by: 'wolcady', reason: 'elle durdurma' })
    const result = evaluate(state, bistPool())
    assert.ok(result.engines.every(row => row.mode === 'HALT'))
  })
})

test('an operator reset restores the guard, and only after an explicit reset', () => {
  withState(state => {
    state.trip({ scope: 'BIST', at: OBSERVED, by: 'otomatik', reason: 'KILL_LOSS' })
    assert.equal(evaluate(state, bistPool()).engines.find(row => row.engine === 'BIST')?.mode, 'HALT')
    state.reset({ scope: 'BIST', at: '2026-12-25T12:59:45.000Z', by: 'wolcady', reason: 'incelendi' })
    assert.equal(evaluate(state, bistPool()).engines.find(row => row.engine === 'BIST')?.mode, 'ALLOW')
  })
})

test('a persisted daily loss latch reaches the guard and stops new risk', () => {
  withState(state => {
    state.setLatch({ poolId: 'BIST', day: DAY, trippedAt: OBSERVED, lossMinor: 40_000 })
    const engine = evaluate(state, bistPool()).engines.find(row => row.engine === 'BIST')
    assert.equal(engine?.mode, 'NO_NEW_RISK')
  })
})

test('the latch still stops new risk after equity recovers, which is why it is persisted', () => {
  withState(state => {
    state.setLatch({ poolId: 'BIST', day: DAY, trippedAt: OBSERVED, lossMinor: 40_000 })
    // Özkaynak gün içinde başlangıcın üstüne çıktı; latch yine de durur.
    const recovered = bistPool({
      equity: { startOfDayMinor: 1_000_000, currentMinor: 1_050_000, source: 'model-portfolio', observedAt: OBSERVED },
    })
    assert.equal(evaluate(state, recovered).engines.find(row => row.engine === 'BIST')?.mode, 'NO_NEW_RISK')
  })
})

test('a latch from another trading day does not bind today', () => {
  withState(state => {
    state.setLatch({ poolId: 'BIST', day: '2026-12-24', trippedAt: '2026-12-24T10:00:00.000Z', lossMinor: 40_000 })
    assert.equal(evaluate(state, bistPool()).engines.find(row => row.engine === 'BIST')?.mode, 'ALLOW')
  })
})

test('stale equity evidence is not treated as healthy', () => {
  withState(state => {
    // Kanıt yaşı sınırı 10 dakika; 30 dakika önce gözlenmiş özkaynak bilinmeyen sayılmalı.
    const stale = bistPool({
      equity: { startOfDayMinor: 1_000_000, currentMinor: 1_000_000, source: 'model-portfolio',
        observedAt: '2026-12-25T12:30:00.000Z' },
    })
    const engine = evaluate(state, stale).engines.find(row => row.engine === 'BIST')
    assert.notEqual(engine?.mode, 'ALLOW')
  })
})
