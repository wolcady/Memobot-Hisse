/**
 * V6-RSK-006 guard döngüsü: guard'ı çağırır ve sözleşmenin "çağıran saklar" dediği kayıtları geri yazar.
 *
 * `shared/risk-guard.ts` kendi başlığında şunu söylüyor: dönen latch, uyuşmazlık başlangıcı ve kill
 * switch kayıtlarını çağıran saklar ve bir sonraki değerlendirmede geri verir. Bu modül o çevrimi
 * kapatır. Hiçbir eşiği kendisi uygulamaz, hiçbir değeri yeniden hesaplamaz; yalnız guard'ın
 * ürettiğini kalıcı hâle getirir.
 *
 * Döngünün yönü önemli: guard saf bir fonksiyondur ve neyi sakladığınızı bilmez. Latch'i yazmazsanız
 * bir sonraki turda zarar oranı yeniden hesaplanır, özkaynak toparlamışsa latch sessizce kalkar ve
 * gün içi zarar limiti hiçbir şeyi durdurmamış olur. Yazmak bu yüzden isteğe bağlı değil.
 */

import type { GuardInput, GuardMode, GuardResult } from '../../shared/risk-guard.ts'
import { evaluateRiskGuard } from '../../shared/risk-guard.ts'
import type { openGuardState } from './guard-state.ts'

export type GuardState = ReturnType<typeof openGuardState>

/**
 * Gün başı özkaynağını, yalnız gerçekten gün başına ait olduğunda kaydeder.
 *
 * Buradaki tehlike sessiz ve ciddi: gün başı değeri "o gün ilk gördüğüm özkaynak" diye tanımlanırsa
 * ve bot seans ortasında, zaten zarardayken açılırsa, o anki düşük özkaynak gün başı olarak yazılır
 * ve sabahki kayıp hiç olmamış sayılır. Zarar limiti tam da işlemesi gereken günde devre dışı kalır.
 *
 * Bu yüzden gözlem bir pencereyle sınırlanmıştır: yalnız seans açılışından sonraki `windowMs` içinde
 * alınmış bir okuma gün başı sayılır. Pencere kaçırılmışsa o gün için gün başı **bilinmez** kalır;
 * guard zarar oranını hesaplamaz ve havuz gün boyunca NO_NEW_RISK'te durur. Bu kasıtlı olarak
 * temkinli taraftır — yanlış bir referans noktası, eksik bir referans noktasından çok daha kötüdür.
 *
 * Broker gün başı değerini kendisi veriyorsa (Alpaca `last_equity`) bu fonksiyona hiç gerek yoktur.
 */
export function recordDayOpenIfInWindow(state: GuardState, input: {
  poolId: string
  day: string
  /** Guard'ın kabul edeceği türden, taze ve eksiksiz bir özkaynak gözlemi; yoksa null. */
  equity: { minor: number; source: string; observedAt: string } | null
  sessionOpenMs: number
  windowMs: number
}): { recorded: boolean; reason?: string } {
  if (!input.equity) return { recorded: false, reason: 'EQUITY_UNKNOWN' }
  if (state.dayOpenEquity(input.poolId, input.day)) return { recorded: false, reason: 'ALREADY_RECORDED' }
  const at = Date.parse(input.equity.observedAt)
  if (!Number.isFinite(at) || !Number.isFinite(input.sessionOpenMs) || !(input.windowMs > 0)) {
    return { recorded: false, reason: 'WINDOW_INVALID' }
  }
  if (at < input.sessionOpenMs) return { recorded: false, reason: 'BEFORE_SESSION_OPEN' }
  if (at - input.sessionOpenMs > input.windowMs) return { recorded: false, reason: 'OUTSIDE_OPEN_WINDOW' }
  if (!Number.isSafeInteger(input.equity.minor) || input.equity.minor <= 0) return { recorded: false, reason: 'EQUITY_INVALID' }
  state.recordDayOpenEquity({
    poolId: input.poolId, day: input.day, equityMinor: input.equity.minor,
    source: input.equity.source, observedAt: input.equity.observedAt,
  })
  return { recorded: true }
}

export interface GuardCycleOutcome {
  result: GuardResult
  /** Motor başına nihai mod; karar yolunun soracağı tek şey budur. */
  modes: Record<string, GuardMode>
  /** Bu turda kalıcı hâle getirilen kayıtlar; denetim ve test için. */
  persisted: { latches: number; mismatches: number; cleared: number; trips: number }
}

/**
 * Guard'ı çalıştırır ve dönen durumu yazar.
 *
 * Kill switch tarafı: guard "scope başına tek satır" halinde tam durumu döndürür, ama otomatik
 * tripleri ayırt etmek çağırana kalır. Zaten düşmüş bir anahtar yeniden yazılmaz (geçmiş append-only
 * olduğu için her tur yeni bir TRIP satırı üretirdi); yalnız bu turda yeni düşenler kaydedilir.
 *
 * Reset burada **hiçbir koşulda** yapılmaz. Sözleşme otomatik resete izin vermiyor ve bu döngü
 * otomatik çalışıyor; resetin tek yolu adı ve gerekçesi olan operatör işlemidir.
 */
export function runGuardCycle(state: GuardState, input: Omit<GuardInput, 'killSwitches' | 'resets'>): GuardCycleOutcome {
  const before = state.killSwitches()
  const tripped = new Set(before.filter(s => s.state === 'TRIPPED').map(s => s.scope))
  const result = evaluateRiskGuard({ ...input, killSwitches: before, resets: [] })

  const persisted = { latches: 0, mismatches: 0, cleared: 0, trips: 0 }
  for (const pool of result.pools) {
    if (pool.latch) { state.setLatch(pool.latch); persisted.latches++ }
    if (pool.mismatchSince) { state.markMismatch(pool.id, pool.mismatchSince); persisted.mismatches++ }
    else if (pool.reconciliation === 'MATCHED' || pool.reconciliation === 'NOT_APPLICABLE') {
      // Yalnız mutabakatın gerçekten sağlandığı durumda temizlenir. UNKNOWN "sorun yok" demek
      // değildir; broker okunamadığı için süren bir uyuşmazlığı temizlemek, süre eşiğini sıfırlar.
      if (state.mismatchSince(pool.id)) { state.clearMismatch(pool.id); persisted.cleared++ }
    }
  }
  for (const row of result.killSwitches) {
    if (row.state !== 'TRIPPED' || tripped.has(row.scope)) continue
    state.trip({ scope: row.scope, at: row.at, by: row.by, reason: row.reason })
    persisted.trips++
  }

  const modes: Record<string, GuardMode> = {}
  for (const engine of result.engines) modes[engine.engine] = engine.mode
  return { result, modes, persisted }
}
