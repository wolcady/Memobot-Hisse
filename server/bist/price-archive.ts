import type { DatabaseSync } from 'node:sqlite'

/**
 * BIST gunluk fiyat ve sermaye islemi arsivi.
 *
 * Mevcut research_prices tablosu dokunulmadan birakildi: write-once ve canli taramanin ileriye
 * dogru yazdigi kayit orada: gecmise donuk bir indirmeyi onun icine karistirmak, farkli esaslardaki
 * cubuklari ayirt edilemez hale getirirdi. Bu tablo ABD tarafindaki us_price_daily ile ayni
 * tasarimi izler ve ayni iki soruyu cevaplar:
 *
 *   observed_at -- cubugun ne zaman BILINDIGI. PIT kesimi buna karsi calisir.
 *   adjustment  -- fiyatin hangi esasa gore yazildigi, ANAHTARIN PARCASI.
 *
 * borsapy 0.11.0 kaynagi okunarak dogrulandi (ticker.py:676-684): history() uc ayri parametre
 * tasiyor -- adjust (VARSAYILAN True, bolunmeye gore duzeltilmis), adjust=False (duzeltmesiz ham
 * fiyat, _unadjust_prices ile) ve actions=True (Dividends ve Stock Splits sutunlari). Depodaki
 * okuyucu bunlarin hicbirini gecmiyor, bu yuzden bugune kadar hep duzeltilmis seri alinmis;
 * borsapy_reader.py:256'daki yorum dogruymus.
 *
 * Sermaye islemleri icin onemli duzeltme: bu projede daha once "hicbir kaynakta yok" diye
 * kaydedilmisti. Yanlis. borsapy actions=True ile bolunme ve nakit temettu veriyor. Ama DORT
 * turden IKISI: BONUS (bedelsiz) ve RIGHTS (ruchan) hala yok, o yuzden kapsam PARTIAL yazilir,
 * COMPLETE degil -- BistPit'i tam doyurmaz.
 */

export const bistPriceArchiveSchema = `
  CREATE TABLE IF NOT EXISTS bist_price_daily (
    symbol TEXT NOT NULL,
    day TEXT NOT NULL,
    source TEXT NOT NULL,
    adjustment TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY(symbol, day, source, adjustment)
  );
  CREATE TABLE IF NOT EXISTS bist_corporate_actions (
    symbol TEXT NOT NULL,
    effective_day TEXT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY(symbol, effective_day, kind, source)
  );
`

/** borsapy'nin kendi ucuncu secenegi 'auto_adjust' OHLC'yi degistirmez, yalniz Adj Close ekler;
 *  bu yuzden arsiv esasi olarak sayilmaz ve burada yer almaz. */
export type BistAdjustment = 'raw' | 'split'
export const bistAdjustments: readonly BistAdjustment[] = ['raw', 'split']
export function isBistAdjustment(v: unknown): v is BistAdjustment {
  return v === 'raw' || v === 'split'
}

/** borsapy actions=True'nun gercekten verdigi iki tur. Digerleri bilerek yok. */
export type BistActionKind = 'SPLIT' | 'CASH_DIVIDEND'
/** BistPit'in istedigi ama bu kaynagin VERMEDIGI turler. Kapsam raporunda adlandirilir. */
export const bistActionKindsNotCovered = ['BONUS', 'RIGHTS'] as const

export interface BistDailyBar {
  symbol: string; day: string
  open: number; high: number; low: number; close: number; volume: number
  observedAt: string
}

export interface BistArchiveWrite {
  inserted: number
  alreadyPresent: number
  rejected: Record<string, number>
}

function emptyWrite(): BistArchiveWrite { return { inserted: 0, alreadyPresent: 0, rejected: {} } }

export interface BistBarInput {
  symbol: string; day: string
  open: number; high: number; low: number; close: number; volume?: number
}

export function recordBistDailyBars(
  db: DatabaseSync,
  bars: Iterable<BistBarInput>,
  options: { source: string; adjustment: BistAdjustment; observedAt: string }
): BistArchiveWrite {
  const { source, adjustment, observedAt } = options
  if (!isBistAdjustment(adjustment)) throw new Error('unknown adjustment basis')
  if (!source) throw new Error('source is required')
  const observedMs = Date.parse(observedAt)
  if (!Number.isSafeInteger(observedMs)) throw new Error('observedAt is not a timestamp')

  const insert = db.prepare('INSERT OR IGNORE INTO bist_price_daily VALUES(?,?,?,?,?,?)')
  const out = emptyWrite()
  const reject = (r: string) => { out.rejected[r] = (out.rejected[r] ?? 0) + 1 }

  for (const bar of bars) {
    if (!bar.symbol) { reject('EMPTY_SYMBOL'); continue }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bar.day)) { reject('BAD_DAY'); continue }
    const dayMs = Date.parse(bar.day + 'T00:00:00Z')
    if (!Number.isSafeInteger(dayMs)) { reject('BAD_DAY'); continue }
    // Cubuk kendi gununden once bilinmis olamaz.
    if (observedMs < dayMs) { reject('OBSERVED_BEFORE_SESSION'); continue }
    const { open, high, low, close } = bar
    if (![open, high, low, close].every(v => Number.isFinite(v) && v > 0)) { reject('INVALID_OHLC'); continue }
    // Ayni tutarlilik kurali research/storage.ts'in cache()'indeki ile aynidir.
    if (high < Math.max(open, close) || low > Math.min(open, close) || low > high) { reject('INCONSISTENT_OHLC'); continue }
    const volume = Number.isFinite(bar.volume) && (bar.volume as number) >= 0 ? bar.volume : 0
    const value = JSON.stringify({ open, high, low, close, volume })
    if (insert.run(bar.symbol, bar.day, source, adjustment, observedAt, value).changes) out.inserted += 1
    else out.alreadyPresent += 1
  }
  return out
}

export interface BistActionInput {
  symbol: string
  effectiveDay: string
  kind: BistActionKind
  /** SPLIT icin bolunme orani (sonraki/onceki), CASH_DIVIDEND icin hisse basi brut nakit. */
  amount: number
}

export function recordBistCorporateActions(
  db: DatabaseSync,
  actions: Iterable<BistActionInput>,
  options: { source: string; observedAt: string }
): BistArchiveWrite {
  const { source, observedAt } = options
  if (!source) throw new Error('source is required')
  if (!Number.isSafeInteger(Date.parse(observedAt))) throw new Error('observedAt is not a timestamp')
  const insert = db.prepare('INSERT OR IGNORE INTO bist_corporate_actions VALUES(?,?,?,?,?,?)')
  const out = emptyWrite()
  const reject = (r: string) => { out.rejected[r] = (out.rejected[r] ?? 0) + 1 }

  for (const action of actions) {
    if (!action.symbol) { reject('EMPTY_SYMBOL'); continue }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(action.effectiveDay)) { reject('BAD_DAY'); continue }
    if (action.kind !== 'SPLIT' && action.kind !== 'CASH_DIVIDEND') { reject('UNSUPPORTED_KIND'); continue }
    // Sifir veya negatif bir oran/temettu anlamsizdir; sessizce gecmez.
    if (!Number.isFinite(action.amount) || action.amount <= 0) { reject('INVALID_AMOUNT'); continue }
    const value = JSON.stringify({ amount: action.amount })
    if (insert.run(action.symbol, action.effectiveDay, action.kind, source, observedAt, value).changes) out.inserted += 1
    else out.alreadyPresent += 1
  }
  return out
}

export function bistDailySeries(
  db: DatabaseSync, symbol: string,
  options: { source: string; adjustment: BistAdjustment; knownBy?: string }
): BistDailyBar[] {
  const rows = db.prepare(
    'SELECT day, observed_at, value FROM bist_price_daily WHERE symbol=? AND source=? AND adjustment=? ORDER BY day'
  ).all(symbol, options.source, options.adjustment) as { day: string; observed_at: string; value: string }[]
  const cutoff = options.knownBy === undefined ? null : Date.parse(options.knownBy)
  if (cutoff !== null && !Number.isSafeInteger(cutoff)) throw new Error('knownBy is not a timestamp')

  const bars: BistDailyBar[] = []
  for (const row of rows) {
    if (cutoff !== null && Date.parse(row.observed_at) > cutoff) continue
    let parsed: { open: number; high: number; low: number; close: number; volume: number }
    try { parsed = JSON.parse(row.value) } catch { continue }
    bars.push({ symbol, day: row.day, ...parsed, observedAt: row.observed_at })
  }
  return bars
}

/**
 * Sermaye islemi kapsami. state daima PARTIAL doner cunku bu kaynak dort turden ikisini veriyor;
 * COMPLETE demek, olmayan BONUS ve RIGHTS kayitlarini yok sayarak BistPit'i yanlis doyurmak olurdu.
 */
export function bistActionCoverage(db: DatabaseSync, source: string) {
  const row = db.prepare(
    'SELECT COUNT(*) AS actions, COUNT(DISTINCT symbol) AS symbols, MIN(effective_day) AS firstDay, MAX(effective_day) AS lastDay FROM bist_corporate_actions WHERE source=?'
  ).get(source) as { actions: number; symbols: number; firstDay: string | null; lastDay: string | null }
  return {
    ...row,
    state: 'PARTIAL' as const,
    coveredKinds: ['SPLIT', 'CASH_DIVIDEND'] as const,
    missingKinds: bistActionKindsNotCovered,
    reason: 'Kaynak bolunme ve nakit temettu veriyor; bedelsiz ve ruchan vermiyor.',
  }
}

export function bistArchiveSpan(db: DatabaseSync, options?: { source?: string; adjustment?: BistAdjustment }) {
  const where: string[] = []
  const args: string[] = []
  if (options?.source) { where.push('source=?'); args.push(options.source) }
  if (options?.adjustment) { where.push('adjustment=?'); args.push(options.adjustment) }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : ''
  return db.prepare(
    'SELECT COUNT(*) AS bars, COUNT(DISTINCT symbol) AS symbols, MIN(day) AS firstDay, MAX(day) AS lastDay FROM bist_price_daily' + clause
  ).get(...args) as { bars: number; symbols: number; firstDay: string | null; lastDay: string | null }
}

export function bistArchiveAdjustments(db: DatabaseSync, symbol: string): BistAdjustment[] {
  const rows = db.prepare('SELECT DISTINCT adjustment FROM bist_price_daily WHERE symbol=? ORDER BY adjustment')
    .all(symbol) as { adjustment: string }[]
  return rows.map(r => r.adjustment).filter(isBistAdjustment)
}
