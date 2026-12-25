import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GuardLimits, GuardMark, GuardPool } from '../../shared/risk-guard.ts'
import { openGuardState } from './guard-state.ts'
import { runGuardCycle, recordDayOpenIfInWindow, type GuardState } from './cycle.ts'
import { bistModelPool, usPool } from './pools.ts'

const DAY = '2026-12-25'
const OPEN = Date.parse('2026-12-25T07:00:00.000Z')
const NOW = Date.parse('2026-12-25T13:30:00.000Z')
const FRESH = '2026-12-25T13:29:00.000Z'

const limits: GuardLimits = {
  maxEvidenceAgeMs: 10 * 60_000,
  dailyLossLatchFraction: 0.03,
  killLossFraction: 0.06,
  cashToleranceMinor: 100,
  maxWeightDrift: 0.2,
  maxMismatchMs: 30 * 60_000,
}

const mark = (priceMinor: number, observedAt = FRESH): GuardMark => ({ priceMinor, observedAt, source: 'archive' })

function withState<T>(action: (state: GuardState) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'guard-cycle-'))
  const state = openGuardState(join(dir, 'risk-guard.sqlite'))
  try { return action(state) } finally { state.close(); rmSync(dir, { recursive: true, force: true }) }
}

/** 30.000 TL gün başına karşı, markı `priceMinor` olan 100 adetlik tek pozisyon. */
function bist(state: GuardState, priceMinor: number): GuardPool {
  return bistModelPool('bist-model', {
    tradingDay: DAY, cashObservedAt: FRESH, marks: { THYAO: mark(priceMinor) },
    account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
    persisted: {
      dayOpenEquity: state.dayOpenEquity('bist-model', DAY),
      latch: state.latch('bist-model', DAY),
      mismatchSince: state.mismatchSince('bist-model'),
    },
  })
}

const usLedger = {
  cashMajor: 10_000, positions: [{ symbol: 'AAPL', quantity: 10 }], openOrderIds: [],
  equityMajor: 12_000, source: 'ledger', observedAt: FRESH,
}
const usBroker = {
  positions: [{ symbol: 'AAPL', quantity: 10 }], cashMajor: 10_000,
  openOrders: [] as { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }[],
  source: 'alpaca', observedAt: FRESH,
}

/** Kanıt zaman damgaları değerlendirme anına göre üretilir; sabit damga sonraki turda bayatlardı. */
function us(state: GuardState, brokerPositions: typeof usBroker.positions | null, atMs = NOW): GuardPool {
  const at = new Date(atMs - 60_000).toISOString()
  return usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: { ...usLedger, observedAt: at }, marks: { AAPL: mark(200_00, at) }, brokerStartOfDayMajor: 12_000,
    broker: brokerPositions ? { ...usBroker, positions: brokerPositions, observedAt: at } : null,
    persisted: {
      dayOpenEquity: state.dayOpenEquity('us-equity', DAY),
      latch: state.latch('us-equity', DAY),
      mismatchSince: state.mismatchSince('us-equity'),
    },
  })
}

test('a day-open observation inside the opening window is recorded once and never revised', () => {
  withState(state => {
    const first = recordDayOpenIfInWindow(state, {
      poolId: 'bist-model', day: DAY,
      equity: { minor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:02:00.000Z' },
      sessionOpenMs: OPEN, windowMs: 15 * 60_000,
    })
    assert.equal(first.recorded, true)
    const again = recordDayOpenIfInWindow(state, {
      poolId: 'bist-model', day: DAY,
      equity: { minor: 2_000_000, source: 'bist-model', observedAt: '2026-12-25T07:05:00.000Z' },
      sessionOpenMs: OPEN, windowMs: 15 * 60_000,
    })
    assert.equal(again.recorded, false)
    assert.equal(again.reason, 'ALREADY_RECORDED')
    assert.equal(state.dayOpenEquity('bist-model', DAY)?.equityMinor, 3_000_000)
  })
})

test('a late observation is refused, so a mid-session loss cannot be rewritten as the day-open', () => {
  withState(state => {
    const out = recordDayOpenIfInWindow(state, {
      poolId: 'bist-model', day: DAY,
      // Seans açılışından 6,5 saat sonra, zaten zarardayken alınmış bir okuma.
      equity: { minor: 2_500_000, source: 'bist-model', observedAt: FRESH },
      sessionOpenMs: OPEN, windowMs: 15 * 60_000,
    })
    assert.equal(out.recorded, false)
    assert.equal(out.reason, 'OUTSIDE_OPEN_WINDOW')
    assert.equal(state.dayOpenEquity('bist-model', DAY), null)
  })
})

test('an observation stamped before the session open is refused', () => {
  withState(state => {
    const out = recordDayOpenIfInWindow(state, {
      poolId: 'bist-model', day: DAY,
      equity: { minor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T06:30:00.000Z' },
      sessionOpenMs: OPEN, windowMs: 15 * 60_000,
    })
    assert.equal(out.reason, 'BEFORE_SESSION_OPEN')
  })
})

test('with no day-open on file the pool holds at NO_NEW_RISK rather than guessing one', () => {
  withState(state => {
    const out = runGuardCycle(state, { now: NOW, pools: [bist(state, 280_00)], limits })
    assert.equal(out.modes.BIST, 'NO_NEW_RISK')
    assert.ok(out.result.pools[0].reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
    assert.equal(out.persisted.latches, 0)
  })
})

test('a latch the guard returns is written, and still binds after equity recovers', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })

    // 29.000 TL / 30.000 TL → %3,33 zarar: latch eşiğinin üstünde, kill eşiğinin altında.
    const tripped = runGuardCycle(state, { now: NOW, pools: [bist(state, 290_00)], limits })
    assert.equal(tripped.modes.BIST, 'NO_NEW_RISK')
    assert.equal(tripped.persisted.latches, 1)
    assert.equal(state.latch('bist-model', DAY)?.day, DAY)

    // Özkaynak gün başının üstüne çıkıyor; latch yine de bağlar.
    const recovered = runGuardCycle(state, { now: NOW, pools: [bist(state, 320_00)], limits })
    assert.equal(recovered.modes.BIST, 'NO_NEW_RISK')
    assert.ok(recovered.result.pools[0].reasons.includes('DAILY_LOSS_LATCHED'))
  })
})

test('without writing the latch back the limit would stop nothing — that is what the cycle prevents', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })
    runGuardCycle(state, { now: NOW, pools: [bist(state, 290_00)], limits })
    // Latch saklanmasaydı, toparlamış özkaynakla bu tur ALLOW dönerdi. Saklandığı için dönmüyor.
    const next = runGuardCycle(state, { now: NOW, pools: [bist(state, 310_00)], limits })
    assert.notEqual(next.modes.BIST, 'ALLOW')
  })
})

test('an automatic kill trip is recorded once, not re-logged every cycle', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })
    // 27.000 TL / 30.000 TL → %10 zarar: kill eşiğinin üstünde.
    const first = runGuardCycle(state, { now: NOW, pools: [bist(state, 270_00)], limits })
    assert.equal(first.modes.BIST, 'HALT')
    assert.equal(first.persisted.trips, 1)
    assert.equal(state.killSwitches().filter(s => s.state === 'TRIPPED').length, 1)

    const second = runGuardCycle(state, { now: NOW, pools: [bist(state, 270_00)], limits })
    assert.equal(second.persisted.trips, 0, 'zaten düşmüş anahtar her turda yeniden yazılmamalı')
    assert.equal(state.history().filter(e => e.kind === 'TRIP').length, 1)
    assert.equal(second.modes.BIST, 'HALT')
  })
})

test('the cycle never resets a kill switch, however healthy the pool looks afterwards', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })
    runGuardCycle(state, { now: NOW, pools: [bist(state, 270_00)], limits })
    const healthy = runGuardCycle(state, { now: NOW, pools: [bist(state, 350_00)], limits })
    assert.equal(healthy.modes.BIST, 'HALT')
    assert.equal(state.history().filter(e => e.kind === 'RESET').length, 0)

    // Yalnız açık operatör işlemi kaldırır — ama kill'in kalkması latch'i kaldırmaz.
    state.reset({ scope: 'BIST', at: FRESH, by: 'wolcady', reason: 'incelendi' })
    const after = runGuardCycle(state, { now: NOW, pools: [bist(state, 350_00)], limits })
    assert.equal(after.modes.BIST, 'NO_NEW_RISK')
    assert.ok(after.result.pools[0].reasons.includes('DAILY_LOSS_LATCHED'))
    assert.ok(!after.result.pools[0].reasons.includes('DAILY_LOSS_KILL_THRESHOLD'))

    // Ertesi gün latch bağlamaz; kill de zaten resetlenmişti.
    const tomorrow = '2026-12-26'
    const next = runGuardCycle(state, { now: Date.parse('2026-12-26T13:30:00.000Z'), limits,
      pools: [bistModelPool('bist-model', {
        tradingDay: tomorrow, cashObservedAt: '2026-12-26T13:29:00.000Z',
        marks: { THYAO: mark(350_00, '2026-12-26T13:29:00.000Z') },
        account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
        persisted: { dayOpenEquity: { equityMinor: 3_500_000, source: 'bist-model', observedAt: '2026-12-26T07:01:00.000Z' },
          latch: state.latch('bist-model', tomorrow), mismatchSince: state.mismatchSince('bist-model') },
      })] })
    assert.equal(next.modes.BIST, 'ALLOW')
  })
})

test('a reconciliation mismatch is persisted and keeps its first observation across cycles', () => {
  withState(state => {
    const first = runGuardCycle(state, { now: NOW, pools: [us(state, [{ symbol: 'AAPL', quantity: 9 }])], limits })
    assert.equal(first.result.pools[0].reconciliation, 'MISMATCH')
    assert.equal(first.persisted.mismatches, 1)
    const since = state.mismatchSince('us-equity')
    assert.ok(since)

    const later = runGuardCycle(state, { now: NOW + 60_000, pools: [us(state, [{ symbol: 'AAPL', quantity: 9 }], NOW + 60_000)], limits })
    assert.equal(state.mismatchSince('us-equity'), since, 'süren uyuşmazlık yeniden başlatılmamalı')
    assert.equal(later.modes.US_EQUITY, 'NO_NEW_RISK')
  })
})

test('a mismatch lasting past the threshold trips the kill switch', () => {
  withState(state => {
    runGuardCycle(state, { now: NOW, pools: [us(state, [{ symbol: 'AAPL', quantity: 9 }])], limits })
    const lateNow = NOW + limits.maxMismatchMs + 1_000
    const late = runGuardCycle(state, {
      now: lateNow, pools: [us(state, [{ symbol: 'AAPL', quantity: 9 }], lateNow)], limits,
    })
    assert.equal(late.modes.US_EQUITY, 'HALT')
    assert.ok(late.result.pools[0].reasons.includes('RECONCILIATION_MISMATCH_PERSISTENT'))
    assert.equal(state.killSwitches().some(s => s.scope === 'US_EQUITY' && s.state === 'TRIPPED'), true)
  })
})

test('a mismatch is cleared only once reconciliation actually matches', () => {
  withState(state => {
    runGuardCycle(state, { now: NOW, pools: [us(state, [{ symbol: 'AAPL', quantity: 9 }])], limits })
    assert.ok(state.mismatchSince('us-equity'))

    // Broker okunamıyor: UNKNOWN "sorun yok" değildir, uyuşmazlık başlangıcı korunur.
    const unknown = runGuardCycle(state, { now: NOW + 60_000, pools: [us(state, null, NOW + 60_000)], limits })
    assert.equal(unknown.result.pools[0].reconciliation, 'UNKNOWN')
    assert.equal(unknown.persisted.cleared, 0)
    assert.ok(state.mismatchSince('us-equity'), 'okunamayan broker uyuşmazlığı silmemeli')

    const matched = runGuardCycle(state, { now: NOW + 120_000, pools: [us(state, usBroker.positions, NOW + 120_000)], limits })
    assert.equal(matched.result.pools[0].reconciliation, 'MATCHED')
    assert.equal(matched.persisted.cleared, 1)
    assert.equal(state.mismatchSince('us-equity'), null)
  })
})

test('a GLOBAL operator trip halts every engine through the cycle', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })
    state.trip({ scope: 'GLOBAL', at: FRESH, by: 'wolcady', reason: 'elle durduruldu' })
    const out = runGuardCycle(state, { now: NOW, pools: [bist(state, 300_00), us(state, usBroker.positions)], limits })
    assert.equal(out.modes.BIST, 'HALT')
    assert.equal(out.modes.US_EQUITY, 'HALT')
    assert.equal(out.modes.US_OPTIONS, 'HALT')
  })
})

test('one pool halting does not change the verdict of the other', () => {
  withState(state => {
    state.recordDayOpenEquity({ poolId: 'bist-model', day: DAY, equityMinor: 3_000_000, source: 'bist-model', observedAt: '2026-12-25T07:01:00.000Z' })
    const out = runGuardCycle(state, { now: NOW, pools: [bist(state, 270_00), us(state, usBroker.positions)], limits })
    assert.equal(out.modes.BIST, 'HALT')
    assert.equal(out.modes.US_EQUITY, 'ALLOW')
  })
})

test('the BIST observation uses the prior close as start of day, which is what makes the loss computable', async () => {
  const { observeBistModel, BIST_MODEL_POOL } = await import('./observe.ts')
  withState(state => {
    const marks = { THYAO: mark(280_00) }
    const positions = [{ symbol: 'THYAO', quantity: 100 }]

    // Önceki kapanış değerlemesi yoksa zarar oranı hesaplanamaz ve havuz kapanır.
    const blind = observeBistModel(state, { now: NOW, tradingDay: DAY, cashMajor: 0, positions, marks,
      observedAt: FRESH, startOfDayMajor: null })
    assert.equal(blind.outcome?.modes.BIST, 'NO_NEW_RISK')
    assert.ok(blind.outcome?.result.pools[0].reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
    assert.equal(blind.outcome?.result.pools[0].lossFraction, null)

    // 30.000 TL önceki kapanış → 28.000 TL şimdi: %6,67, kill eşiğinin üstünde.
    const seen = observeBistModel(state, { now: NOW, tradingDay: DAY, cashMajor: 0, positions, marks,
      observedAt: FRESH, startOfDayMajor: 30_000 })
    assert.ok(seen.outcome!.result.pools[0].lossFraction! > 0.06)
    assert.equal(seen.outcome?.modes.BIST, 'HALT')
    assert.equal(state.latch(BIST_MODEL_POOL, DAY)?.day, DAY, 'latch kalıcı yazılmalı')
  })
})

test('BIST reconciliation is not applicable, and that is not reported as agreement with a broker', async () => {
  const { observeBistModel } = await import('./observe.ts')
  withState(state => {
    const out = observeBistModel(state, { now: NOW, tradingDay: DAY, cashMajor: 0,
      positions: [{ symbol: 'THYAO', quantity: 100 }], marks: { THYAO: mark(300_00) },
      observedAt: FRESH, startOfDayMajor: 30_000 })
    assert.equal(out.outcome?.result.pools[0].reconciliation, 'NOT_APPLICABLE')
    assert.equal(out.outcome?.modes.BIST, 'ALLOW')
  })
})

test('an incomplete mark set leaves BIST equity unknown rather than partially valued', async () => {
  const { observeBistModel } = await import('./observe.ts')
  withState(state => {
    // Çağıran eksik markta hiç mark geçmez; burada o durum doğrudan sınanıyor.
    const out = observeBistModel(state, { now: NOW, tradingDay: DAY, cashMajor: 5_000,
      positions: [{ symbol: 'THYAO', quantity: 100 }, { symbol: 'GARAN', quantity: 50 }],
      marks: {}, observedAt: FRESH, startOfDayMajor: 30_000 })
    assert.equal(out.outcome?.result.pools[0].lossFraction, null)
    assert.notEqual(out.outcome?.modes.BIST, 'ALLOW')
  })
})

test('a GLOBAL kill switch halts the BIST model portfolio too', async () => {
  const { observeBistModel } = await import('./observe.ts')
  withState(state => {
    state.trip({ scope: 'GLOBAL', at: FRESH, by: 'wolcady', reason: 'elle durduruldu' })
    const out = observeBistModel(state, { now: NOW, tradingDay: DAY, cashMajor: 0,
      positions: [{ symbol: 'THYAO', quantity: 100 }], marks: { THYAO: mark(300_00) },
      observedAt: FRESH, startOfDayMajor: 30_000 })
    assert.equal(out.outcome?.modes.BIST, 'HALT')
  })
})

const optionView = { state: 'READY', cashUsd: 5_000, equityUsd: 5_400, observedAt: FRESH } as never

test('the options pool carries the ledger equity, not the brokerage account equity', async () => {
  const { observeUsOptions, US_OPTIONS_POOL } = await import('./observe.ts')
  withState(state => {
    const positions = [{ symbol: 'AAPL260116C00150000', quantity: 2 }]
    const broker = {
      observedAt: FRESH, orderLimitReached: false, orders: [],
      positions: [{ symbol: 'AAPL260116C00150000', side: 'long', quantity: 2, marketValueUsd: 400 }],
    }
    state.recordDayOpenEquity({ poolId: US_OPTIONS_POOL, day: DAY, equityMinor: 600_000, source: 'ledger', observedAt: FRESH })
    const out = observeUsOptions(state, { now: NOW, tradingDay: DAY, view: optionView,
      positions, openOrderIds: [], broker: broker as never })
    // 5.400 USD / 6.000 USD → %10 zarar: kill eşiğinin üstünde.
    assert.ok(out.outcome!.result.pools[0].lossFraction! > 0.06)
    assert.equal(out.outcome?.modes.US_OPTIONS, 'HALT')
  })
})

test('an options ledger with an integrity error yields no observation at all', async () => {
  const { observeUsOptions } = await import('./observe.ts')
  withState(state => {
    const out = observeUsOptions(state, { now: NOW, tradingDay: DAY,
      view: { ...(optionView as object), state: 'INTEGRITY_ERROR' } as never,
      positions: [], openOrderIds: [], broker: null })
    assert.equal(out.outcome, null)
    assert.equal(out.skipped, 'LEDGER_UNAVAILABLE')
  })
})

test('an options day-open equity is recorded only inside the opening window', async () => {
  const { observeUsOptions, US_OPTIONS_POOL } = await import('./observe.ts')
  withState(state => {
    const open = Date.parse('2026-12-25T14:30:00.000Z')
    // Gözlem anı pencerenin dışında (FRESH 13:29, açılıştan önce) → kayıt olmaz.
    observeUsOptions(state, { now: NOW, tradingDay: DAY, view: optionView, positions: [], openOrderIds: [],
      broker: null, sessionOpenMs: open, openWindowMs: 15 * 60_000 })
    assert.equal(state.dayOpenEquity(US_OPTIONS_POOL, DAY), null)

    // Pencere içinde bir gözlem → bir kez kaydedilir.
    const inside = '2026-12-25T14:33:00.000Z'
    observeUsOptions(state, { now: Date.parse(inside), tradingDay: DAY,
      view: { ...(optionView as object), observedAt: inside } as never,
      positions: [], openOrderIds: [], broker: null, sessionOpenMs: open, openWindowMs: 15 * 60_000 })
    assert.equal(state.dayOpenEquity(US_OPTIONS_POOL, DAY)?.equityMinor, 540_000)
  })
})
