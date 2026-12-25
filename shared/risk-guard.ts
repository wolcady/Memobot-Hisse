/**
 * V6-RSK-006 — Risk data gaps, kill switch, daily loss latch, drift and account reconciliation.
 *
 * Pure, deterministic, in-memory contract. No broker, database, order or runtime call.
 * The caller persists the returned latch, mismatch-start and kill-switch records and supplies
 * them on the next evaluation. Output modes are monotone in severity:
 *   ALLOW        new risk may be considered by the existing V5/V6 gates (this is not an authorization)
 *   NO_NEW_RISK  only risk-reducing actions; any unknown or stale risk data lands here
 *   HALT         kill switch tripped; no automated action; manual operator handling only
 *
 * Rules:
 *  - Unknown broker information => no new risk (US PAPER pools). BIST is recommendation-only and
 *    uses model-portfolio evidence; broker reconciliation is NOT_APPLICABLE there.
 *  - The shared US account pool aggregates US equity and US options: a latch, mismatch or kill
 *    trip on that pool affects both engines.
 *  - Daily loss latch persists for the caller-supplied trading day even if equity recovers.
 *  - Kill switches may trip automatically (loss >= kill threshold, mismatch persisting too long)
 *    but are never reset automatically. A reset needs an explicit named operator request and
 *    clear underlying conditions; it never raises any limit.
 */
export type GuardEngine = 'BIST' | 'US_EQUITY' | 'US_OPTIONS'
export const guardEngines: readonly GuardEngine[] = ['BIST', 'US_EQUITY', 'US_OPTIONS']
export type GuardMode = 'ALLOW' | 'NO_NEW_RISK' | 'HALT'
export type KillScope = 'GLOBAL' | GuardEngine

export interface GuardPosition { symbol: string; quantity: number }
export interface GuardOrder { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }
export interface GuardMark { priceMinor: number; observedAt: string; source: string }

export interface GuardPool {
  id: string
  currency: 'TRY' | 'USD'
  engines: GuardEngine[]
  /** Exchange trading day chosen by the caller (YYYY-MM-DD); no time-zone inference here. */
  tradingDay: string
  equity: { startOfDayMinor: number | null; currentMinor: number | null; source: string | null; observedAt: string | null }
  /** Broker snapshot; null means unknown. BIST must use 'NOT_APPLICABLE'. */
  broker: null | 'NOT_APPLICABLE' | {
    positions: GuardPosition[]; cashMinor: number; openOrders: GuardOrder[]; source: string; observedAt: string
  }
  ledger: { positions: GuardPosition[]; cashMinor: number; openOrderIds: string[] }
  marks: Record<string, GuardMark>
  /** Approved target weights by symbol; null => drift not evaluated (reported). */
  targets: Record<string, number> | null
  mismatchSince: string | null
  latch: GuardLatch | null
}

export interface GuardLatch { poolId: string; day: string; trippedAt: string; lossMinor: number }
export interface KillSwitch { scope: KillScope; state: 'ARMED' | 'TRIPPED'; at: string; by: string; reason: string }
export interface KillReset { scope: KillScope; by: string; reason: string; at: string }

export interface GuardLimits {
  maxEvidenceAgeMs: number
  /** Loss from start-of-day equity that latches no-new-risk for the day (0 < x < 1). */
  dailyLossLatchFraction: number
  /** Loss that trips the kill switch (latch <= x < 1). */
  killLossFraction: number
  cashToleranceMinor: number
  /** Absolute weight drift from approved targets that stops new risk (0 < x <= 1). */
  maxWeightDrift: number
  /** A reconciliation mismatch lasting this long trips the kill switch. */
  maxMismatchMs: number
}

export interface GuardInput {
  now: number
  pools: GuardPool[]
  limits: GuardLimits
  killSwitches: KillSwitch[]
  resets: KillReset[]
}

export interface GuardResult {
  engines: { engine: GuardEngine; mode: GuardMode; poolId: string | null; reasons: string[] }[]
  pools: {
    id: string; mode: GuardMode; reasons: string[]
    reconciliation: 'MATCHED' | 'MISMATCH' | 'UNKNOWN' | 'NOT_APPLICABLE'
    lossFraction: number | null
    maxWeightDrift: number | null
    /** Records the caller must persist. */
    latch: GuardLatch | null
    mismatchSince: string | null
  }[]
  /** Complete kill-switch state the caller must persist (one row per scope). */
  killSwitches: KillSwitch[]
  resets: { scope: KillScope; accepted: boolean; reason: string }[]
  recommendation: 'NONE'
}

const rank: Record<GuardMode, number> = { ALLOW: 0, NO_NEW_RISK: 1, HALT: 2 }
const worst = (a: GuardMode, b: GuardMode): GuardMode => rank[a] >= rank[b] ? a : b
const safeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)
const day = /^\d{4}-\d{2}-\d{2}$/

function quantities(rows: GuardPosition[]): Map<string, number> | null {
  const m = new Map<string, number>()
  for (const r of rows) {
    if (!r.symbol?.trim() || !Number.isFinite(r.quantity) || m.has(r.symbol)) return null
    if (r.quantity !== 0) m.set(r.symbol, r.quantity)
  }
  return m
}

export function evaluateRiskGuard(input: GuardInput): GuardResult {
  const { now, limits: L } = input
  const fresh = (stamp: string | null, source: string | null) => {
    const at = stamp === null ? NaN : Date.parse(stamp)
    return !!source?.trim() && Number.isFinite(at) && at <= now && now - at <= L.maxEvidenceAgeMs
  }
  const globalReasons: string[] = []
  if (!Number.isFinite(now)) globalReasons.push('INVALID_EVALUATION_TIME')
  const limitsOk = Number.isFinite(L.maxEvidenceAgeMs) && L.maxEvidenceAgeMs >= 0 &&
    L.dailyLossLatchFraction > 0 && L.dailyLossLatchFraction < 1 && L.killLossFraction >= L.dailyLossLatchFraction && L.killLossFraction < 1 &&
    safeInt(L.cashToleranceMinor) && L.cashToleranceMinor >= 0 && L.maxWeightDrift > 0 && L.maxWeightDrift <= 1 &&
    Number.isFinite(L.maxMismatchMs) && L.maxMismatchMs >= 0
  if (!limitsOk) globalReasons.push('GUARD_LIMITS_INVALID')

  // Kill-switch state: one row per scope; malformed state fails closed to HALT for that scope (or all).
  const switches = new Map<KillScope, KillSwitch>()
  let switchStateInvalid = false
  for (const s of input.killSwitches) {
    const validScope = s.scope === 'GLOBAL' || guardEngines.includes(s.scope as GuardEngine)
    if (!validScope || switches.has(s.scope) || (s.state !== 'ARMED' && s.state !== 'TRIPPED') || !s.by?.trim() || !Number.isFinite(Date.parse(s.at))) {
      switchStateInvalid = true; continue
    }
    switches.set(s.scope, { ...s })
  }
  const trips: KillSwitch[] = []
  const trip = (scope: KillScope, reason: string) => {
    const cur = switches.get(scope)
    if (cur?.state === 'TRIPPED') return
    const row: KillSwitch = { scope, state: 'TRIPPED', at: new Date(Number.isFinite(now) ? now : 0).toISOString(), by: 'AUTO', reason }
    switches.set(scope, row); trips.push(row)
  }

  // Pools.
  const engineToPool = new Map<GuardEngine, string>()
  const poolIds = new Set<string>()
  const poolResults: GuardResult['pools'] = []
  for (const pool of input.pools) {
    const reasons: string[] = [...globalReasons]
    let mode: GuardMode = globalReasons.length ? 'NO_NEW_RISK' : 'ALLOW'
    const block = (r: string, m: GuardMode = 'NO_NEW_RISK') => { reasons.push(r); mode = worst(mode, m) }
    if (!pool.id?.trim() || poolIds.has(pool.id)) block('DUPLICATE_OR_INVALID_POOL')
    poolIds.add(pool.id)
    for (const e of pool.engines) {
      if (!guardEngines.includes(e) || engineToPool.has(e)) block('ENGINE_POOL_ASSIGNMENT_INVALID')
      else engineToPool.set(e, pool.id)
    }
    const isBist = pool.engines.includes('BIST')
    if (isBist && (pool.engines.length !== 1 || pool.currency !== 'TRY')) block('BIST_POOL_MUST_BE_INDEPENDENT_TRY')
    if (!isBist && pool.currency !== 'USD') block('US_POOL_MUST_BE_USD')
    if (!day.test(pool.tradingDay)) block('TRADING_DAY_INVALID')

    // Equity and daily loss latch.
    const eq = pool.equity
    let lossFraction: number | null = null
    let latch = pool.latch
    if (latch && (latch.poolId !== pool.id || !day.test(latch.day) || !Number.isFinite(Date.parse(latch.trippedAt)))) { block('LATCH_RECORD_INVALID'); latch = null }
    if (latch && latch.day !== pool.tradingDay) latch = latch.day > pool.tradingDay ? (block('LATCH_FROM_FUTURE_DAY'), latch) : null
    if (!safeInt(eq.startOfDayMinor) || eq.startOfDayMinor <= 0 || !safeInt(eq.currentMinor) || eq.currentMinor < 0 || !fresh(eq.observedAt, eq.source)) {
      block('EQUITY_EVIDENCE_UNKNOWN_OR_STALE')
    } else {
      const loss = eq.startOfDayMinor - eq.currentMinor
      lossFraction = loss / eq.startOfDayMinor
      if (limitsOk && lossFraction >= L.dailyLossLatchFraction && !latch) {
        latch = { poolId: pool.id, day: pool.tradingDay, trippedAt: new Date(now).toISOString(), lossMinor: loss }
      }
      if (limitsOk && lossFraction >= L.killLossFraction) {
        block('DAILY_LOSS_KILL_THRESHOLD', 'HALT')
        for (const e of pool.engines) trip(e, 'AUTO_DAILY_LOSS:' + pool.id)
      }
    }
    if (latch && latch.day === pool.tradingDay) block('DAILY_LOSS_LATCHED')

    // Broker reconciliation.
    let reconciliation: GuardResult['pools'][number]['reconciliation'] = 'UNKNOWN'
    let mismatchSince = pool.mismatchSince
    const ledgerQty = quantities(pool.ledger.positions)
    if (!ledgerQty || !safeInt(pool.ledger.cashMinor)) block('LEDGER_INVALID')
    let brokerQty: Map<string, number> | null = null
    if (pool.broker === 'NOT_APPLICABLE') {
      if (!isBist) block('BROKER_REQUIRED_FOR_US_POOL')
      else { reconciliation = 'NOT_APPLICABLE'; mismatchSince = null; brokerQty = ledgerQty }
    } else if (pool.broker === null || !fresh(pool.broker.observedAt, pool.broker.source)) {
      block('BROKER_STATE_UNKNOWN_NO_NEW_RISK')
    } else {
      if (isBist) block('BIST_HAS_NO_BROKER_PATH')
      brokerQty = quantities(pool.broker.positions)
      const orderIds = new Set(pool.broker.openOrders.map(o => o.id))
      const badOrders = pool.broker.openOrders.some(o => !o.id?.trim() || !o.symbol?.trim() || !(o.quantity > 0)) || orderIds.size !== pool.broker.openOrders.length
      if (!brokerQty || !safeInt(pool.broker.cashMinor) || badOrders) block('BROKER_SNAPSHOT_INVALID')
      else if (ledgerQty) {
        const diffs: string[] = []
        for (const s of new Set([...brokerQty.keys(), ...ledgerQty.keys()])) if ((brokerQty.get(s) ?? 0) !== (ledgerQty.get(s) ?? 0)) diffs.push('POSITION:' + s)
        if (Math.abs(pool.broker.cashMinor - pool.ledger.cashMinor) > L.cashToleranceMinor) diffs.push('CASH')
        const ledgerOrders = new Set(pool.ledger.openOrderIds)
        for (const id of orderIds) if (!ledgerOrders.has(id)) diffs.push('ORPHAN_BROKER_ORDER:' + id)
        for (const id of ledgerOrders) if (!orderIds.has(id)) diffs.push('MISSING_BROKER_ORDER:' + id)
        if (diffs.length === 0) { reconciliation = 'MATCHED'; mismatchSince = null }
        else {
          reconciliation = 'MISMATCH'
          for (const d of diffs) reasons.push('RECONCILIATION_' + d)
          block('RECONCILIATION_MISMATCH')
          const since = mismatchSince !== null && Number.isFinite(Date.parse(mismatchSince)) && Date.parse(mismatchSince) <= now ? mismatchSince : new Date(now).toISOString()
          mismatchSince = since
          if (limitsOk && now - Date.parse(since) >= L.maxMismatchMs) {
            block('RECONCILIATION_MISMATCH_PERSISTENT', 'HALT')
            for (const e of pool.engines) trip(e, 'AUTO_RECONCILIATION:' + pool.id)
          }
        }
      }
    }

    // Exposure drift against approved targets (uses reconciled/broker quantities).
    let maxDrift: number | null = null
    if (pool.targets === null) reasons.push('DRIFT_TARGETS_NOT_SUPPLIED')
    else if (brokerQty && safeInt(eq.currentMinor) && eq.currentMinor > 0 && limitsOk) {
      const symbols = new Set([...brokerQty.keys(), ...Object.keys(pool.targets)])
      const targetValues = Object.values(pool.targets)
      if (targetValues.some(w => !Number.isFinite(w) || w < 0) || targetValues.reduce((a, b) => a + b, 0) > 1 + 1e-9) block('DRIFT_TARGETS_INVALID')
      else {
        let drift = 0, markGap = false
        for (const s of symbols) {
          const qty = brokerQty.get(s) ?? 0
          let weight = 0
          if (qty !== 0) {
            const m = pool.marks[s]
            if (!m || !safeInt(m.priceMinor) || m.priceMinor <= 0 || !fresh(m.observedAt, m.source)) { markGap = true; continue }
            weight = qty * m.priceMinor / eq.currentMinor
          }
          drift = Math.max(drift, Math.abs(weight - (pool.targets[s] ?? 0)))
        }
        if (markGap) block('RISK_MARK_UNKNOWN_OR_STALE')
        else { maxDrift = drift; if (drift > L.maxWeightDrift) block('EXPOSURE_DRIFT_EXCEEDED') }
      }
    } else if (!brokerQty) reasons.push('DRIFT_NOT_EVALUATED_POSITIONS_UNKNOWN')

    poolResults.push({ id: pool.id, mode, reasons: [...new Set(reasons)], reconciliation, lossFraction, maxWeightDrift: maxDrift, latch, mismatchSince })
  }

  // Operator resets: explicit, named, never automatic; only when every affected pool is otherwise clear.
  const resets: GuardResult['resets'] = []
  for (const r of input.resets) {
    const at = Date.parse(r.at)
    const affected = r.scope === 'GLOBAL' ? poolResults : poolResults.filter(p => engineToPool.get(r.scope as GuardEngine) === p.id)
    const cur = switches.get(r.scope)
    let reason = 'RESET_ACCEPTED'
    if (!r.by?.trim() || r.by === 'AUTO' || !r.reason?.trim()) reason = 'RESET_REQUIRES_NAMED_OPERATOR_AND_REASON'
    else if (!Number.isFinite(at) || at > now || now - at > L.maxEvidenceAgeMs) reason = 'RESET_REQUEST_STALE_OR_FUTURE'
    else if (!cur || cur.state !== 'TRIPPED') reason = 'RESET_SCOPE_NOT_TRIPPED'
    else if (trips.some(t => t.scope === r.scope)) reason = 'RESET_REJECTED_CONDITION_ACTIVE'
    else if (switchStateInvalid || affected.length === 0 || affected.some(p => p.mode !== 'ALLOW')) reason = 'RESET_REJECTED_CONDITION_ACTIVE'
    const accepted = reason === 'RESET_ACCEPTED'
    if (accepted) switches.set(r.scope, { scope: r.scope, state: 'ARMED', at: new Date(now).toISOString(), by: r.by, reason: 'RESET:' + r.reason })
    resets.push({ scope: r.scope, accepted, reason })
  }

  const globalTripped = switches.get('GLOBAL')?.state === 'TRIPPED'
  const engines = guardEngines.map(engine => {
    const poolId = engineToPool.get(engine) ?? null
    const pool = poolResults.find(p => p.id === poolId)
    const reasons: string[] = []
    let mode: GuardMode = 'ALLOW'
    if (!pool) { mode = 'NO_NEW_RISK'; reasons.push('POOL_MISSING') }
    else { mode = pool.mode; reasons.push(...pool.reasons) }
    if (switchStateInvalid) { mode = 'HALT'; reasons.push('KILL_SWITCH_STATE_INVALID') }
    if (globalTripped) { mode = 'HALT'; reasons.push('KILL_SWITCH_GLOBAL_TRIPPED') }
    if (switches.get(engine)?.state === 'TRIPPED') { mode = 'HALT'; reasons.push('KILL_SWITCH_ENGINE_TRIPPED') }
    // A pool HALT from an auto-trip is already reflected via the engine switch.
    return { engine, mode, poolId, reasons: [...new Set(reasons)] }
  })

  const order: KillScope[] = ['GLOBAL', ...guardEngines]
  return {
    engines,
    pools: poolResults,
    killSwitches: order.flatMap(s => switches.has(s) ? [switches.get(s)!] : []),
    resets,
    recommendation: 'NONE',
  }
}

/**
 * V6-XPH-0041 (26.12.2026, sahip onayi "2 sonra 1 yapalim"): runtime karar noktalarinin yeni risk
 * (yeni pozisyon/emir/BUY) acip acamayacagina karar vermek icin cagirdigi TEK yer. Guard'in kendisi
 * `recommendation: 'NONE'` dondurur (bu sozlesme hicbir eylemi kendisi komuta etmez); bu fonksiyon
 * cagiranin "motor basina nihai mod" degerinden (GuardCycleOutcome.modes[engine]) acik bir
 * izin/engel kararina cevirir.
 *
 * Fail-closed: yalniz tam olarak 'ALLOW' izin verir. Hukum hic alinamadiysa (mode null — outcome
 * yok, gozlem atlandi/patladi) veya mode 'NO_NEW_RISK'/'HALT' ise sonuc bloktur. Varsayilan izin
 * hicbir kosulda uygulanmaz ("veri yoksa yeni risk yok").
 *
 * Mevcut pozisyonlarin korunmasini, bekleyen emir iptalini veya cikisi ETKILEMEZ — yalniz cagiranin
 * zaten YENI giris olarak ayirdigi yolu durdurur; o ayrim bu fonksiyonun disindadir.
 */
export function guardBlocksNewRisk(mode: GuardMode | null): boolean {
  return mode !== 'ALLOW'
}
