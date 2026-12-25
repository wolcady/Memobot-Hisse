import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateRiskGuard, guardBlocksNewRisk } from '../../shared/risk-guard.ts'
import type { GuardInput, GuardPool } from '../../shared/risk-guard.ts'

const NOW = Date.parse('2026-12-23T15:00:00Z')
const at = (ms: number) => new Date(NOW - ms).toISOString()
const DAY = '2026-12-23'

function us(over: Partial<GuardPool> = {}): GuardPool {
  return {
    id: 'US', currency: 'USD', engines: ['US_EQUITY', 'US_OPTIONS'], tradingDay: DAY,
    equity: { startOfDayMinor: 1_000_000, currentMinor: 1_000_000, source: 'synthetic', observedAt: at(1_000) },
    broker: { positions: [{ symbol: 'AAA', quantity: 10 }], cashMinor: 900_000, openOrders: [{ id: 'o1', symbol: 'BBB', side: 'buy', quantity: 5 }], source: 'synthetic', observedAt: at(1_000) },
    ledger: { positions: [{ symbol: 'AAA', quantity: 10 }], cashMinor: 900_000, openOrderIds: ['o1'] },
    marks: { AAA: { priceMinor: 10_000, observedAt: at(1_000), source: 'synthetic' } },
    targets: { AAA: 0.1 },
    mismatchSince: null, latch: null,
    ...over,
  }
}
function bist(over: Partial<GuardPool> = {}): GuardPool {
  return {
    id: 'TR', currency: 'TRY', engines: ['BIST'], tradingDay: DAY,
    equity: { startOfDayMinor: 500_000, currentMinor: 500_000, source: 'model-portfolio', observedAt: at(1_000) },
    broker: 'NOT_APPLICABLE', ledger: { positions: [], cashMinor: 500_000, openOrderIds: [] }, marks: {}, targets: null,
    mismatchSince: null, latch: null, ...over,
  }
}
function input(over: Partial<GuardInput> = {}): GuardInput {
  return {
    now: NOW, pools: [bist(), us()], killSwitches: [], resets: [],
    limits: { maxEvidenceAgeMs: 60_000, dailyLossLatchFraction: 0.03, killLossFraction: 0.06, cashToleranceMinor: 100, maxWeightDrift: 0.05, maxMismatchMs: 300_000 },
    ...over,
  }
}
const mode = (r: ReturnType<typeof evaluateRiskGuard>, e: string) => r.engines.find(x => x.engine === e)!

test('clean reconciled evidence allows new risk consideration; output is never an authorization', () => {
  const r = evaluateRiskGuard(input())
  assert.deepEqual(r.engines.map(e => e.mode), ['ALLOW', 'ALLOW', 'ALLOW'])
  assert.equal(r.recommendation, 'NONE')
  const pool = r.pools.find(p => p.id === 'US')!
  assert.equal(pool.reconciliation, 'MATCHED')
  assert.ok(Math.abs(pool.maxWeightDrift!) < 1e-12)
  assert.equal(r.pools.find(p => p.id === 'TR')!.reconciliation, 'NOT_APPLICABLE')
  assert.ok(r.pools.find(p => p.id === 'TR')!.reasons.includes('DRIFT_TARGETS_NOT_SUPPLIED'))
})

test('unknown or stale broker information means no new risk on both shared US engines', () => {
  for (const broker of [null, { ...(us().broker as object), observedAt: at(120_000) }] as GuardPool['broker'][]) {
    const r = evaluateRiskGuard(input({ pools: [bist(), us({ broker })] }))
    assert.equal(mode(r, 'US_EQUITY').mode, 'NO_NEW_RISK')
    assert.equal(mode(r, 'US_OPTIONS').mode, 'NO_NEW_RISK')
    assert.ok(mode(r, 'US_OPTIONS').reasons.includes('BROKER_STATE_UNKNOWN_NO_NEW_RISK'))
    assert.equal(mode(r, 'BIST').mode, 'ALLOW')
  }
  const notApplicable = evaluateRiskGuard(input({ pools: [bist(), us({ broker: 'NOT_APPLICABLE' })] }))
  assert.ok(mode(notApplicable, 'US_EQUITY').reasons.includes('BROKER_REQUIRED_FOR_US_POOL'))
})

test('missing or stale risk data blocks new risk (equity, marks, pool)', () => {
  const eq = evaluateRiskGuard(input({ pools: [bist(), us({ equity: { ...us().equity, currentMinor: null } })] }))
  assert.ok(mode(eq, 'US_EQUITY').reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
  const mark = evaluateRiskGuard(input({ pools: [bist(), us({ marks: { AAA: { priceMinor: 10_000, observedAt: at(120_000), source: 'synthetic' } } })] }))
  assert.equal(mode(mark, 'US_EQUITY').mode, 'NO_NEW_RISK')
  assert.ok(mode(mark, 'US_EQUITY').reasons.includes('RISK_MARK_UNKNOWN_OR_STALE'))
  const missing = evaluateRiskGuard(input({ pools: [us()] }))
  assert.equal(mode(missing, 'BIST').mode, 'NO_NEW_RISK')
  assert.ok(mode(missing, 'BIST').reasons.includes('POOL_MISSING'))
})

test('daily loss latch persists for the trading day even after recovery and clears on a new day', () => {
  const hit = evaluateRiskGuard(input({ pools: [bist(), us({ equity: { ...us().equity, currentMinor: 965_000 } })] }))
  const pool = hit.pools.find(p => p.id === 'US')!
  assert.equal(mode(hit, 'US_OPTIONS').mode, 'NO_NEW_RISK')
  assert.deepEqual(pool.latch, { poolId: 'US', day: DAY, trippedAt: new Date(NOW).toISOString(), lossMinor: 35_000 })
  const recovered = evaluateRiskGuard(input({ pools: [bist(), us({ latch: pool.latch })] }))
  assert.equal(mode(recovered, 'US_EQUITY').mode, 'NO_NEW_RISK')
  assert.ok(mode(recovered, 'US_EQUITY').reasons.includes('DAILY_LOSS_LATCHED'))
  const nextDay = evaluateRiskGuard(input({ pools: [bist(), us({ tradingDay: '2026-12-24', latch: pool.latch })] }))
  assert.equal(mode(nextDay, 'US_EQUITY').mode, 'ALLOW')
  assert.equal(nextDay.pools.find(p => p.id === 'US')!.latch, null)
  const bistLoss = evaluateRiskGuard(input({ pools: [bist({ equity: { ...bist().equity, currentMinor: 480_000 } }), us()] }))
  assert.equal(mode(bistLoss, 'BIST').mode, 'NO_NEW_RISK')
  assert.equal(mode(bistLoss, 'US_EQUITY').mode, 'ALLOW')
})

test('kill threshold trips engine kill switches automatically; trips persist', () => {
  const r = evaluateRiskGuard(input({ pools: [bist(), us({ equity: { ...us().equity, currentMinor: 930_000 } })] }))
  assert.equal(mode(r, 'US_EQUITY').mode, 'HALT')
  assert.equal(mode(r, 'US_OPTIONS').mode, 'HALT')
  assert.equal(mode(r, 'BIST').mode, 'ALLOW')
  assert.deepEqual(r.killSwitches.map(s => [s.scope, s.state, s.by]), [['US_EQUITY', 'TRIPPED', 'AUTO'], ['US_OPTIONS', 'TRIPPED', 'AUTO']])
  // Equity recovers next evaluation: switches stay tripped (no automatic reset).
  const later = evaluateRiskGuard(input({ pools: [bist(), us({ tradingDay: '2026-12-24' })], killSwitches: r.killSwitches }))
  assert.equal(mode(later, 'US_EQUITY').mode, 'HALT')
  assert.ok(mode(later, 'US_EQUITY').reasons.includes('KILL_SWITCH_ENGINE_TRIPPED'))
})

test('manual global kill switch halts every engine', () => {
  const r = evaluateRiskGuard(input({ killSwitches: [{ scope: 'GLOBAL', state: 'TRIPPED', at: at(5_000), by: 'operator', reason: 'manual' }] }))
  assert.deepEqual(r.engines.map(e => e.mode), ['HALT', 'HALT', 'HALT'])
  const dup = evaluateRiskGuard(input({ killSwitches: [
    { scope: 'BIST', state: 'ARMED', at: at(5_000), by: 'operator', reason: 'x' }, { scope: 'BIST', state: 'ARMED', at: at(4_000), by: 'operator', reason: 'y' }] }))
  assert.deepEqual(dup.engines.map(e => e.mode), ['HALT', 'HALT', 'HALT'])
  assert.ok(dup.engines[0]!.reasons.includes('KILL_SWITCH_STATE_INVALID'))
})

test('reset requires a named operator, reason, fresh request and clear conditions', () => {
  const tripped = [{ scope: 'US_EQUITY' as const, state: 'TRIPPED' as const, at: at(10_000), by: 'AUTO', reason: 'AUTO_DAILY_LOSS:US' }]
  const auto = evaluateRiskGuard(input({ killSwitches: tripped, resets: [{ scope: 'US_EQUITY', by: 'AUTO', reason: 'x', at: at(1_000) }] }))
  assert.equal(auto.resets[0]!.reason, 'RESET_REQUIRES_NAMED_OPERATOR_AND_REASON')
  const stale = evaluateRiskGuard(input({ killSwitches: tripped, resets: [{ scope: 'US_EQUITY', by: 'operator', reason: 'reviewed', at: at(120_000) }] }))
  assert.equal(stale.resets[0]!.reason, 'RESET_REQUEST_STALE_OR_FUTURE')
  const active = evaluateRiskGuard(input({ pools: [bist(), us({ broker: null })], killSwitches: tripped,
    resets: [{ scope: 'US_EQUITY', by: 'operator', reason: 'reviewed', at: at(1_000) }] }))
  assert.equal(active.resets[0]!.accepted, false)
  assert.equal(mode(active, 'US_EQUITY').mode, 'HALT')
  const ok = evaluateRiskGuard(input({ killSwitches: tripped, resets: [{ scope: 'US_EQUITY', by: 'operator', reason: 'reviewed', at: at(1_000) }] }))
  assert.equal(ok.resets[0]!.accepted, true)
  assert.equal(mode(ok, 'US_EQUITY').mode, 'ALLOW')
  assert.equal(ok.killSwitches[0]!.state, 'ARMED')
  assert.equal(ok.killSwitches[0]!.by, 'operator')
  const notTripped = evaluateRiskGuard(input({ resets: [{ scope: 'BIST', by: 'operator', reason: 'r', at: at(1_000) }] }))
  assert.equal(notTripped.resets[0]!.reason, 'RESET_SCOPE_NOT_TRIPPED')
})

test('reconciliation detects position, cash, orphan and missing orders; persistent mismatch trips kill switch', () => {
  const broker = { ...(us().broker as Exclude<GuardPool['broker'], null | 'NOT_APPLICABLE'>) }
  const r = evaluateRiskGuard(input({ pools: [bist(), us({ broker: { ...broker, positions: [{ symbol: 'AAA', quantity: 12 }], cashMinor: 899_000,
    openOrders: [{ id: 'o2', symbol: 'CCC', side: 'sell', quantity: 1 }] } })] }))
  const pool = r.pools.find(p => p.id === 'US')!
  assert.equal(pool.reconciliation, 'MISMATCH')
  for (const reason of ['RECONCILIATION_POSITION:AAA', 'RECONCILIATION_CASH', 'RECONCILIATION_ORPHAN_BROKER_ORDER:o2', 'RECONCILIATION_MISSING_BROKER_ORDER:o1']) {
    assert.ok(pool.reasons.includes(reason), reason)
  }
  assert.equal(pool.mismatchSince, new Date(NOW).toISOString())
  assert.equal(mode(r, 'US_EQUITY').mode, 'NO_NEW_RISK')
  const persistent = evaluateRiskGuard(input({ pools: [bist(), us({ broker: { ...broker, cashMinor: 800_000 }, mismatchSince: at(400_000) })] }))
  assert.equal(mode(persistent, 'US_OPTIONS').mode, 'HALT')
  assert.equal(persistent.pools.find(p => p.id === 'US')!.mismatchSince, at(400_000))
  assert.ok(persistent.killSwitches.some(s => s.scope === 'US_OPTIONS' && s.state === 'TRIPPED' && s.reason === 'AUTO_RECONCILIATION:US'))
  const tolerated = evaluateRiskGuard(input({ pools: [bist(), us({ broker: { ...broker, cashMinor: 899_950 }, mismatchSince: at(10_000) })] }))
  assert.equal(tolerated.pools.find(p => p.id === 'US')!.reconciliation, 'MATCHED')
  assert.equal(tolerated.pools.find(p => p.id === 'US')!.mismatchSince, null)
})

test('exposure drift against approved targets stops new risk', () => {
  const r = evaluateRiskGuard(input({ pools: [bist(), us({ targets: { AAA: 0.02 } })] }))
  assert.equal(mode(r, 'US_EQUITY').mode, 'NO_NEW_RISK')
  assert.ok(Math.abs(r.pools.find(p => p.id === 'US')!.maxWeightDrift! - 0.08) < 1e-12)
  assert.ok(mode(r, 'US_EQUITY').reasons.includes('EXPOSURE_DRIFT_EXCEEDED'))
  const underweight = evaluateRiskGuard(input({ pools: [bist(), us({ targets: { AAA: 0.1, BBB: 0.2 } })] }))
  assert.ok(Math.abs(underweight.pools.find(p => p.id === 'US')!.maxWeightDrift! - 0.2) < 1e-12)
  const invalid = evaluateRiskGuard(input({ pools: [bist(), us({ targets: { AAA: 0.8, BBB: 0.4 } })] }))
  assert.ok(mode(invalid, 'US_EQUITY').reasons.includes('DRIFT_TARGETS_INVALID'))
})

test('engine separation and invalid configuration fail closed', () => {
  const split = evaluateRiskGuard(input({ pools: [bist({ engines: ['BIST', 'US_EQUITY'] }), us({ engines: ['US_OPTIONS'] })] }))
  assert.ok(mode(split, 'BIST').reasons.includes('BIST_POOL_MUST_BE_INDEPENDENT_TRY'))
  const dupEngine = evaluateRiskGuard(input({ pools: [bist(), us(), { ...us(), id: 'US2' }] }))
  assert.ok(dupEngine.pools.find(p => p.id === 'US2')!.reasons.includes('ENGINE_POOL_ASSIGNMENT_INVALID'))
  const limits = evaluateRiskGuard(input({ limits: { ...input().limits, killLossFraction: 0.01 } }))
  assert.deepEqual(limits.engines.map(e => e.mode), ['NO_NEW_RISK', 'NO_NEW_RISK', 'NO_NEW_RISK'])
  const badDay = evaluateRiskGuard(input({ pools: [bist({ tradingDay: '23.12.2026' }), us()] }))
  assert.ok(mode(badDay, 'BIST').reasons.includes('TRADING_DAY_INVALID'))
  const brokerOnBist = evaluateRiskGuard(input({ pools: [bist({ broker: us().broker }), us()] }))
  assert.ok(mode(brokerOnBist, 'BIST').reasons.includes('BIST_HAS_NO_BROKER_PATH'))
})

test('deterministic and input is not mutated', () => {
  const i = input({ pools: [bist(), us({ equity: { ...us().equity, currentMinor: 930_000 } })] })
  const snapshot = JSON.stringify(i)
  assert.deepEqual(evaluateRiskGuard(i), evaluateRiskGuard(i))
  assert.equal(JSON.stringify(i), snapshot)
})

// V6-XPH-0041 (26.12.2026): guardBlocksNewRisk is the single runtime decision point that turns a
// per-engine mode into an allow/block verdict for new entries. Fail-closed is the entire point —
// only an explicit ALLOW may let a new position open; everything else, including an absent
// judgement, blocks.
test('guardBlocksNewRisk: only ALLOW lets a new position open', () => {
  assert.equal(guardBlocksNewRisk('ALLOW'), false)
  assert.equal(guardBlocksNewRisk('NO_NEW_RISK'), true)
  assert.equal(guardBlocksNewRisk('HALT'), true)
})

test('guardBlocksNewRisk: a missing judgement (no outcome, skipped observation) fails closed', () => {
  assert.equal(guardBlocksNewRisk(null), true)
})

test('guardBlocksNewRisk: a real HALT (kill switch tripped) from evaluateRiskGuard blocks new risk', () => {
  const tripped = evaluateRiskGuard(input({
    killSwitches: [{ scope: 'US_EQUITY', state: 'TRIPPED', at: at(1_000), by: 'OPERATOR', reason: 'test' }],
  }))
  const usEngine = tripped.engines.find(e => e.engine === 'US_EQUITY')!
  assert.equal(usEngine.mode, 'HALT')
  assert.equal(guardBlocksNewRisk(usEngine.mode), true)
  // Sibling engine in a different pool is unaffected by another engine's kill switch.
  const bistEngine = tripped.engines.find(e => e.engine === 'BIST')!
  assert.equal(guardBlocksNewRisk(bistEngine.mode), false)
})

test('guardBlocksNewRisk: a clean, fully-evidenced pool allows new risk', () => {
  const clean = evaluateRiskGuard(input())
  for (const engine of clean.engines) assert.equal(guardBlocksNewRisk(engine.mode), false, engine.engine)
})
