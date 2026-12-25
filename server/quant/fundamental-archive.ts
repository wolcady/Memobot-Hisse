/**
 * Temel veri vintage arşivi.
 *
 * Neden var ve neden acil: sağlayıcı mali tabloları **canlı** veriyor ve hiçbir yerde saklanmıyordu.
 * Point-in-time bir faktör ya da backtest, bir değerin **ne zaman bilindiğini** bilmeden kurulamaz.
 * Bu arşiv ancak ileriye doğru birikir — geriye dönük doldurma mümkün değil, o yüzden geciken her
 * tarama kalıcı bir boşluk demektir.
 *
 * `FundamentalSnapshot` zaten `periodEnd` (dönem sonu) ve `observedAt` (ne zaman bilindi) taşıyor,
 * yani vintage anahtarı hazır; eksik olan tek şey onu saklamaktı.
 *
 * Saklanan **sağlayıcının hesapladığı oranlardır**, ham bilanço kalemleri değil. Bu ayrım bilinçli ve
 * kayıtlı: FAC-001 ham kalem (aktif, hasılat, pay sayısı) ister ve onlar burada yok. `equityRatio`'dan
 * `assets` türetip ham kalem diye sunmak, türetilmiş bir büyüklüğü ölçülmüş gibi göstermek olurdu —
 * üstelik FAC-001 ondan `equityRatio`'yu yeniden hesaplayacağı için döngüsel olurdu. Oranlar oran
 * olarak raporlanır.
 */

import type { DatabaseSync } from 'node:sqlite'
import type { FundamentalSnapshot } from '../monitor/source.ts'

export const fundamentalArchiveSchema = `
  CREATE TABLE IF NOT EXISTS research_fundamental_vintages (
    symbol TEXT NOT NULL,
    period_end TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (symbol, period_end, observed_at)
  );
  CREATE INDEX IF NOT EXISTS research_fundamental_vintages_lookup
    ON research_fundamental_vintages (symbol, observed_at)
`

const day = /^\d{4}-\d{2}-\d{2}$/

export interface VintageWriteResult { written: number; skipped: number; reasons: Record<string, number> }

/**
 * Vintage'ları yazar. Aynı (sembol, dönem, gözlem) üçlüsü **değiştirilmez**: bir vintage sonradan
 * yeniden yazılabilseydi, geçmişte neyin bilindiği değişebilir ve point-in-time iddiası anlamını
 * yitirirdi. Düzeltilmiş bir tablo yeni bir `observedAt` ile ayrı satır olarak gelir.
 */
export function recordFundamentalVintages(
  db: DatabaseSync, rows: Iterable<readonly [string, FundamentalSnapshot]>, now: () => number = Date.now,
): VintageWriteResult {
  db.exec(fundamentalArchiveSchema)
  const insert = db.prepare(`INSERT INTO research_fundamental_vintages
    (symbol, period_end, observed_at, recorded_at, payload) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(symbol, period_end, observed_at) DO NOTHING`)
  const result: VintageWriteResult = { written: 0, skipped: 0, reasons: {} }
  const recordedAt = new Date(now()).toISOString()
  for (const [symbol, snapshot] of rows) {
    const skip = (reason: string) => { result.skipped++; result.reasons[reason] = (result.reasons[reason] ?? 0) + 1 }
    if (!symbol?.trim()) { skip('NO_SYMBOL'); continue }
    if (!day.test(snapshot?.periodEnd ?? '')) { skip('BAD_PERIOD_END'); continue }
    const observed = Date.parse(snapshot.observedAt)
    if (!Number.isFinite(observed)) { skip('BAD_OBSERVED_AT'); continue }
    // Donem sonundan once "bilinmis" bir tablo kronolojik olarak imkansizdir; kirpilmaz, atlanir.
    if (observed < Date.parse(snapshot.periodEnd)) { skip('OBSERVED_BEFORE_PERIOD_END'); continue }
    const changes = insert.run(symbol.trim(), snapshot.periodEnd, snapshot.observedAt, recordedAt,
      JSON.stringify(snapshot)).changes
    if (changes) result.written++
    else skip('ALREADY_RECORDED')
  }
  return result
}

export interface FundamentalVintage {
  symbol: string
  periodEnd: string
  observedAt: string
  snapshot: FundamentalSnapshot
}

/**
 * Bir kesme anına kadar **bilinen** en güncel vintage. Seçim önce döneme, eşitlikte gözlem anına
 * göredir: aynı dönemin düzeltilmiş tablosu varsa o kazanır, ama yalnız kesmeden önce bilindiyse.
 */
export function latestKnownVintage(db: DatabaseSync, symbol: string, cutoff: Date): FundamentalVintage | null {
  db.exec(fundamentalArchiveSchema)
  const row = db.prepare(`SELECT symbol, period_end, observed_at, payload
    FROM research_fundamental_vintages WHERE symbol = ? AND observed_at <= ?
    ORDER BY period_end DESC, observed_at DESC LIMIT 1`)
    .get(symbol, cutoff.toISOString()) as { symbol: string; period_end: string; observed_at: string; payload: string } | undefined
  if (!row) return null
  try {
    return { symbol: row.symbol, periodEnd: row.period_end, observedAt: row.observed_at,
      snapshot: JSON.parse(row.payload) as FundamentalSnapshot }
  } catch { return null }
}

export interface FundamentalRatios {
  periodEnd: string
  observedAt: string
  /** Özkaynak / aktif. Sağlayıcı bunu doğrudan veriyor; türetilmedi. */
  equityToAssets: number | null
  returnOnAssets: number | null
  returnOnEquity: number | null
  revenueGrowthPercent: number | null
  profitGrowthPercent: number | null
  netProfitMarginPercent: number | null
  equity: number | null
  netIncome: number | null
  /**
   * Defter/fiyat burada **yok**. Pay sayısı hiçbir kaynakta tutulmuyor ve onsuz hesaplanamaz;
   * yaklaşık bir pay sayısıyla üretmek uydurma olurdu.
   */
  bookToPrice: null
}

/** Saklanan anlık görüntüyü oran görünümüne çevirir. Hiçbir oran burada hesaplanmaz, taşınır. */
export function ratiosOf(vintage: FundamentalVintage): FundamentalRatios {
  const s = vintage.snapshot
  const value = (v: number | null | undefined) => typeof v === 'number' && Number.isFinite(v) ? v : null
  return {
    periodEnd: vintage.periodEnd, observedAt: vintage.observedAt,
    equityToAssets: value(s.equityRatio), returnOnAssets: value(s.roa), returnOnEquity: value(s.roe),
    revenueGrowthPercent: value(s.revenueGrowth), profitGrowthPercent: value(s.profitGrowth),
    netProfitMarginPercent: value(s.netProfitMargin),
    equity: value(s.equity), netIncome: value(s.profit), bookToPrice: null,
  }
}
