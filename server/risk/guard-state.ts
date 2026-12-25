/**
 * V6-RSK-006 guard durumunun kalıcılığı: kill switch, günlük zarar latch'i ve mutabakat
 * uyuşmazlığı başlangıcı.
 *
 * `shared/risk-guard.ts` saf bir sözleşmedir ve kendi başlığında şunu söyler: "The caller persists
 * the returned latch, mismatch-start and kill-switch records and supplies them on the next
 * evaluation." Bu modül tam olarak o çağırandır; hiçbir risk kararı vermez, yalnız guard'ın
 * okuyacağı durumu saklar ve operatör işlemlerini kaydeder.
 *
 * Neden ayrı ve neden SQLite: kill switch bir güvenlik mekanizmasıdır ve isteğe bağlı bir
 * bileşene bağlanamaz. PostgreSQL bu kurulumda isteğe bağlıdır (bağlanmazsa karar arşivi
 * çalışmaz), oysa kill switch her koşulda okunabilir olmak zorundadır. Bu yüzden kendi
 * SQLite dosyasında durur ve başka hiçbir deponun varlığına bağlı değildir.
 *
 * Bu modül mevcut V5 risk kapısının (server/us/options-ledger.ts → evaluateOptionRisk) yerine
 * geçmez. V6 guard'ı onun üstüne eklenecek bir katmandır; buradaki durum yalnız o katmanı besler.
 *
 * Sert kurallar, sözleşmeden devralındı:
 *  - Kill switch otomatik tripleyebilir ama **asla otomatik resetlenmez**. Reset, adı ve gerekçesi
 *    olan açık bir operatör işlemidir.
 *  - Hiçbir işlem bir limiti yükseltmez; bu modül yalnız durdurucu durum tutar.
 *  - Kayıtlar append-only tutulur: trip ve reset geçmişi silinmez, denetlenebilir kalır.
 *  - Latch çağıranın verdiği işlem günü boyunca durur; özkaynak toparlasa bile kalkmaz.
 */

import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { KillScope, KillSwitch, KillReset, GuardLatch } from '../../shared/risk-guard.ts'
import { guardEngines } from '../../shared/risk-guard.ts'

const killScopes: readonly KillScope[] = ['GLOBAL', ...guardEngines]
const day = /^\d{4}-\d{2}-\d{2}$/

function isoTime(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value))
}

function text(value: string, limit = 400): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed || trimmed.length > limit) throw new Error('Geçersiz metin alanı.')
  return trimmed
}

function scopeOf(value: string): KillScope {
  if (!killScopes.includes(value as KillScope)) throw new Error('Geçersiz kill switch kapsamı.')
  return value as KillScope
}

export function openGuardState(file = resolve('runtime', 'risk-guard.sqlite')) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout=3000')
  db.exec(`
    CREATE TABLE IF NOT EXISTS kill_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK(kind IN ('TRIP','RESET')),
      scope TEXT NOT NULL,
      at TEXT NOT NULL,
      by TEXT NOT NULL,
      reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS loss_latches (
      pool_id TEXT NOT NULL,
      day TEXT NOT NULL,
      tripped_at TEXT NOT NULL,
      loss_minor INTEGER NOT NULL,
      PRIMARY KEY (pool_id, day)
    );
    CREATE TABLE IF NOT EXISTS reconciliation (
      pool_id TEXT PRIMARY KEY,
      mismatch_since TEXT
    );
    CREATE TABLE IF NOT EXISTS ledger_anchors (
      pool_id TEXT NOT NULL,
      account_ref TEXT NOT NULL,
      cash_major REAL NOT NULL,
      anchored_at TEXT NOT NULL,
      PRIMARY KEY (pool_id, account_ref)
    );
    CREATE TABLE IF NOT EXISTS day_open_equity (
      pool_id TEXT NOT NULL,
      day TEXT NOT NULL,
      equity_minor INTEGER NOT NULL,
      source TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (pool_id, day)
    );
  `)

  return {
    close() { db.close() },

    /**
     * Guard'a verilecek kill switch listesi. Her kapsam için **son** olay belirleyicidir:
     * TRIP sonrası RESET gelmişse o kapsam ARMED sayılır. Geçmiş silinmez, yalnız özetlenir.
     */
    killSwitches(): KillSwitch[] {
      const rows = db.prepare(`
        SELECT kind, scope, at, by, reason FROM kill_events
        WHERE id IN (SELECT MAX(id) FROM kill_events GROUP BY scope)
      `).all() as { kind: string; scope: string; at: string; by: string; reason: string }[]
      return rows.filter(row => row.kind === 'TRIP').map(row => ({
        scope: scopeOf(row.scope), state: 'TRIPPED' as const, at: row.at, by: row.by, reason: row.reason,
      }))
    },

    /** Operatör reset kayıtları; guard bunları trip'lerle birlikte değerlendirir. */
    resets(): KillReset[] {
      const rows = db.prepare(`
        SELECT scope, at, by, reason FROM kill_events WHERE kind = 'RESET' ORDER BY id
      `).all() as { scope: string; at: string; by: string; reason: string }[]
      return rows.map(row => ({ scope: scopeOf(row.scope), at: row.at, by: row.by, reason: row.reason }))
    },

    /** Tam geçmiş; denetim için. Hiçbir satır silinmez. */
    history(): { kind: 'TRIP' | 'RESET'; scope: KillScope; at: string; by: string; reason: string }[] {
      const rows = db.prepare('SELECT kind, scope, at, by, reason FROM kill_events ORDER BY id').all() as
        { kind: string; scope: string; at: string; by: string; reason: string }[]
      return rows.map(row => ({ kind: row.kind as 'TRIP' | 'RESET', scope: scopeOf(row.scope), at: row.at, by: row.by, reason: row.reason }))
    },

    /**
     * Kill switch'i düşürür. Otomatik de çağrılabilir (guard eşiği aştığında) ama her çağrı
     * kimin ve neden düşürdüğünü kaydetmek zorundadır.
     */
    trip(input: { scope: KillScope; at: string; by: string; reason: string }) {
      const scope = scopeOf(input.scope)
      if (!isoTime(input.at)) throw new Error('Geçersiz zaman damgası.')
      db.prepare('INSERT INTO kill_events (kind, scope, at, by, reason) VALUES (?, ?, ?, ?, ?)')
        .run('TRIP', scope, input.at, text(input.by, 120), text(input.reason))
    },

    /**
     * Operatör reseti. Sözleşme otomatik resete izin vermez, bu yüzden `by` ve `reason` zorunludur
     * ve boş geçilemez. Reset hiçbir limiti yükseltmez, yalnız durdurmayı kaldırır.
     */
    reset(input: { scope: KillScope; at: string; by: string; reason: string }) {
      const scope = scopeOf(input.scope)
      if (!isoTime(input.at)) throw new Error('Geçersiz zaman damgası.')
      const by = text(input.by, 120)
      const reason = text(input.reason)
      const current = db.prepare(
        'SELECT kind FROM kill_events WHERE scope = ? ORDER BY id DESC LIMIT 1').get(scope) as { kind?: string } | undefined
      if (current?.kind !== 'TRIP') throw new Error('Düşmemiş bir kill switch resetlenemez.')
      db.prepare('INSERT INTO kill_events (kind, scope, at, by, reason) VALUES (?, ?, ?, ?, ?)')
        .run('RESET', scope, input.at, by, reason)
    },

    /** Havuzun o gün için latch'i; yoksa null. Guard bunu girdi olarak alır. */
    latch(poolId: string, tradingDay: string): GuardLatch | null {
      if (!day.test(tradingDay)) throw new Error('Geçersiz işlem günü.')
      const row = db.prepare('SELECT pool_id, day, tripped_at, loss_minor FROM loss_latches WHERE pool_id = ? AND day = ?')
        .get(text(poolId, 80), tradingDay) as { pool_id: string; day: string; tripped_at: string; loss_minor: number } | undefined
      return row ? { poolId: row.pool_id, day: row.day, trippedAt: row.tripped_at, lossMinor: row.loss_minor } : null
    },

    /**
     * Latch'i kaydeder. Aynı gün için zaten varsa **değiştirilmez**: latch gün boyunca durur ve
     * ilk düşüş anı korunur; sonradan gelen daha küçük bir zarar onu gevşetemez.
     */
    setLatch(latch: GuardLatch) {
      if (!day.test(latch.day)) throw new Error('Geçersiz işlem günü.')
      if (!isoTime(latch.trippedAt)) throw new Error('Geçersiz zaman damgası.')
      if (!Number.isSafeInteger(latch.lossMinor) || latch.lossMinor < 0) throw new Error('Geçersiz zarar tutarı.')
      db.prepare(`INSERT INTO loss_latches (pool_id, day, tripped_at, loss_minor) VALUES (?, ?, ?, ?)
        ON CONFLICT(pool_id, day) DO NOTHING`).run(text(latch.poolId, 80), latch.day, latch.trippedAt, latch.lossMinor)
    },

    /** Havuzun mutabakat uyuşmazlığının başlangıcı; eşleşiyorsa null. */
    mismatchSince(poolId: string): string | null {
      const row = db.prepare('SELECT mismatch_since FROM reconciliation WHERE pool_id = ?')
        .get(text(poolId, 80)) as { mismatch_since: string | null } | undefined
      return row?.mismatch_since ?? null
    },

    /**
     * Uyuşmazlığı işaretler. İlk gözlem anı korunur: süren bir uyuşmazlık her kontrolde
     * "yeni başlamış" gibi görünemez, yoksa süre eşiği hiç dolmaz ve kill switch hiç düşmez.
     */
    markMismatch(poolId: string, observedAt: string) {
      if (!isoTime(observedAt)) throw new Error('Geçersiz zaman damgası.')
      db.prepare(`INSERT INTO reconciliation (pool_id, mismatch_since) VALUES (?, ?)
        ON CONFLICT(pool_id) DO UPDATE SET mismatch_since = COALESCE(reconciliation.mismatch_since, excluded.mismatch_since)`)
        .run(text(poolId, 80), observedAt)
    },

    /** Havuzun bu PAPER hesabı için nakit çapası; yoksa null. */
    ledgerAnchor(poolId: string, accountRef: string): { accountRef: string; cashMajor: number; anchoredAt: string } | null {
      const row = db.prepare('SELECT account_ref, cash_major, anchored_at FROM ledger_anchors WHERE pool_id = ? AND account_ref = ?')
        .get(text(poolId, 80), text(accountRef, 120)) as { account_ref: string; cash_major: number; anchored_at: string } | undefined
      return row ? { accountRef: row.account_ref, cashMajor: row.cash_major, anchoredAt: row.anchored_at } : null
    },

    /**
     * Nakit çapasını yazar. Hesap başına bir kez: çapa gün içinde yeniden tanımlanabilseydi, defter
     * ile broker arasındaki birikmiş fark her yazımda sıfırlanır ve nakit mutabakatı hiçbir sapmayı
     * yakalayamazdı. Hesap değişirse yeni hesabın kendi çapası olur, eskisi silinmez.
     */
    setLedgerAnchor(input: { poolId: string; accountRef: string; cashMajor: number; anchoredAt: string }) {
      if (!isoTime(input.anchoredAt)) throw new Error('Geçersiz zaman damgası.')
      if (typeof input.cashMajor !== 'number' || !Number.isFinite(input.cashMajor)) throw new Error('Geçersiz nakit tutarı.')
      db.prepare(`INSERT INTO ledger_anchors (pool_id, account_ref, cash_major, anchored_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(pool_id, account_ref) DO NOTHING`)
        .run(text(input.poolId, 80), text(input.accountRef, 120), input.cashMajor, input.anchoredAt)
    },

    /**
     * Havuzun o güne ait gün başı özkaynağı; yoksa null.
     *
     * Neden saklanıyor: guard `startOfDayMinor` olmadan zarar oranını hesaplayamaz, hesaplayamayınca
     * da EQUITY_EVIDENCE_UNKNOWN_OR_STALE verip havuzu kalıcı olarak NO_NEW_RISK'te tutar. Alpaca
     * `last_equity` alanını kendisi verir, ama yerel kâğıt portföylerin böyle bir alanı yoktur; onlar
     * için gün başı değeri ancak **o gün gözlenerek** bilinebilir. Burada tutulan şey bir gözlemdir,
     * türetilmiş bir tahmin değil: yalnız gerçek, taze ve eksiksiz bir özkaynak okunabildiğinde yazılır.
     */
    dayOpenEquity(poolId: string, tradingDay: string): { equityMinor: number; source: string; observedAt: string } | null {
      if (!day.test(tradingDay)) throw new Error('Geçersiz işlem günü.')
      const row = db.prepare('SELECT equity_minor, source, observed_at FROM day_open_equity WHERE pool_id = ? AND day = ?')
        .get(text(poolId, 80), tradingDay) as { equity_minor: number; source: string; observed_at: string } | undefined
      return row ? { equityMinor: row.equity_minor, source: row.source, observedAt: row.observed_at } : null
    },

    /**
     * Günün ilk doğrulanmış özkaynağını yazar. Aynı gün için zaten varsa **değiştirilmez**: gün başı
     * değeri gün içinde yeniden tanımlanabilseydi, zarar oranı her ölçümde sıfırlanır ve latch hiç
     * tetiklenmezdi. Bu, latch'in kendi "gevşetilemez" kuralının referans noktasındaki karşılığıdır.
     */
    recordDayOpenEquity(input: { poolId: string; day: string; equityMinor: number; source: string; observedAt: string }) {
      if (!day.test(input.day)) throw new Error('Geçersiz işlem günü.')
      if (!isoTime(input.observedAt)) throw new Error('Geçersiz zaman damgası.')
      if (!Number.isSafeInteger(input.equityMinor) || input.equityMinor <= 0) throw new Error('Geçersiz özkaynak tutarı.')
      db.prepare(`INSERT INTO day_open_equity (pool_id, day, equity_minor, source, observed_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(pool_id, day) DO NOTHING`)
        .run(text(input.poolId, 80), input.day, input.equityMinor, text(input.source, 120), input.observedAt)
    },

    /** Mutabakat sağlandı: uyuşmazlık başlangıcı temizlenir. */
    clearMismatch(poolId: string) {
      db.prepare(`INSERT INTO reconciliation (pool_id, mismatch_since) VALUES (?, NULL)
        ON CONFLICT(pool_id) DO UPDATE SET mismatch_since = NULL`).run(text(poolId, 80))
    },
  }
}

export type GuardState = ReturnType<typeof openGuardState>
