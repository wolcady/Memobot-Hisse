import type { DatabaseSync } from 'node:sqlite'
import { validStockBar, type AlpacaBar } from './alpaca.ts'
import type { UsStockFeed } from '../../shared/us-market.ts'

/**
 * ABD gunluk fiyat arsivi. BIST tarafinda research_prices'in yaptigi isin karsiligi; ABD tarafinda
 * boyle bir tablo hic yoktu: cubuklar dailyBatch ile canli cekilip siralama icin kullaniliyor ve
 * atiliyordu, dolayisiyla yeniden uretilebilir bir backtest okuyacak hicbir sey yoktu.
 *
 * Iki alan bu tablonun varlik sebebi:
 *
 *  observed_at -- cubugun ne zaman BILINDIGI. us_replay_bars'ta bu sutun yok, bu yuzden oradan PIT
 *  kesimi yapilamaz. Kesim bu sutuna karsi calisir; cubugun kendi gunune karsi degil.
 *
 *  adjustment -- fiyatin hangi esasa gore yazildigi. Alpaca'da bu acik bir parametre ('raw' |
 *  'split' | 'dividend' | 'all'). Duzeltilmis ve duzeltmesiz cubuklari tek seride karistirmak,
 *  gorunurde tutarli ama sessizce yanlis bir seri uretir -- bir backtest'in fark etmesi en zor
 *  bozulma turu. Bu yuzden esas anahtarin parcasidir: ayni gun iki esasla inebilir, ama asla ayni
 *  satiri paylasmaz ve okurken esas secmek zorunludur.
 *
 * Yazim write-once (INSERT OR IGNORE). ABD gecmisi BIST endeks uyeligi gibi zamana duyarli degil --
 * Alpaca ayni araligi yeniden verir -- ama bir kez yazilan satir yine de yeniden yazilmaz: gecmis
 * bilginin sonradan degistirilmesi tam olarak PIT disiplininin engelledigi seydir. Yeni bir esasla
 * inen veri yeni satirdir, eskisinin uzerine yazmaz.
 */

export const usPriceArchiveSchema = `
  CREATE TABLE IF NOT EXISTS us_price_daily (
    symbol TEXT NOT NULL,
    day TEXT NOT NULL,
    feed TEXT NOT NULL,
    adjustment TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY(symbol, day, feed, adjustment)
  );
`

/** Alpaca'nin kendi duzeltme esaslari. Serbest metin degil; okunurken de secilmek zorunda. */
export type UsPriceAdjustment = 'raw' | 'split' | 'dividend' | 'all'
export const usPriceAdjustments: readonly UsPriceAdjustment[] = ['raw', 'split', 'dividend', 'all']

export function isUsPriceAdjustment(value: unknown): value is UsPriceAdjustment {
  return typeof value === 'string' && (usPriceAdjustments as readonly string[]).includes(value)
}

export interface UsDailyBar {
  symbol: string
  day: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** Cubugun bilindigi an. Kesim buna karsi calisir. */
  observedAt: string
}

export interface UsPriceWriteResult {
  inserted: number
  /** Zaten var olan ve bu yuzden dokunulmayan satirlar. Sessizce yutulmaz, sayilir. */
  alreadyPresent: number
  /** Alpaca'nin kendi tutarlilik kurallarini gecemeyen satirlar, sebebiyle. */
  rejected: Record<string, number>
}

/** Gun damgasi: Alpaca 't' alanini ISO olarak verir, gun New York seansinin takvim gunudur. */
function dayOf(stamp: string): string | null {
  const at = Date.parse(stamp)
  if (!Number.isSafeInteger(at)) return null
  const day = stamp.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}

/**
 * Cubuklari arsive yazar. observedAt cagirandan gelir ve cubugun ne zaman BILINDIGIDIR -- indirme
 * ani. Bir gecmis cubuga kendi seans gununu damgalamak, duzeltilmis fiyatta o gun var olmayan bir
 * sayiyi o gun bilinmis gibi gostermek olurdu; bu yuzden damga cagiranin kolayca yanlis
 * verebilecegi bir sey degil, ayri bir parametredir ve 'raw' disinda bir esasta gecmise
 * tarihlenmesi assertStampIsHonest ile reddedilir.
 */
export function recordUsDailyBars(
  db: DatabaseSync,
  rows: Iterable<readonly [string, readonly AlpacaBar[]]>,
  options: { feed: UsStockFeed; adjustment: UsPriceAdjustment; observedAt: string }
): UsPriceWriteResult {
  const { feed, adjustment, observedAt } = options
  if (!isUsPriceAdjustment(adjustment)) throw new Error('unknown adjustment basis')
  if (!Number.isSafeInteger(Date.parse(observedAt))) throw new Error('observedAt is not a timestamp')
  const insert = db.prepare('INSERT OR IGNORE INTO us_price_daily VALUES(?,?,?,?,?,?)')
  const result: UsPriceWriteResult = { inserted: 0, alreadyPresent: 0, rejected: {} }
  const reject = (reason: string) => { result.rejected[reason] = (result.rejected[reason] ?? 0) + 1 }

  for (const [symbol, bars] of rows) {
    if (!symbol) { reject('EMPTY_SYMBOL'); continue }
    for (const bar of bars) {
      const day = dayOf(bar.t)
      if (!day) { reject('BAD_TIMESTAMP'); continue }
      // Alpaca'nin kendi cubuk tutarliligi; burada gecmeyen cubuk arsive girmez.
      if (!validStockBar(bar)) { reject('INCONSISTENT_BAR'); continue }
      const observedMs = Date.parse(observedAt)
      // Cubuk kendi gununden once bilinmis olamaz.
      if (observedMs < Date.parse(day + 'T00:00:00Z')) { reject('OBSERVED_BEFORE_SESSION'); continue }
      const value = JSON.stringify({ open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: bar.v })
      const changes = insert.run(symbol, day, feed, adjustment, observedAt, value).changes
      if (changes) result.inserted += 1
      else result.alreadyPresent += 1
    }
  }
  return result
}

/**
 * Arsivden tek sembolun serisini okur. Esas secmek ZORUNLU: parametre opsiyonel olsaydi cagiran
 * farkinda olmadan iki esasi karistirabilirdi, ki bu tablonun engellemek icin var oldugu sey tam
 * olarak budur.
 */
export function usDailySeries(
  db: DatabaseSync,
  symbol: string,
  options: { feed: UsStockFeed; adjustment: UsPriceAdjustment; knownBy?: string }
): UsDailyBar[] {
  const rows = db.prepare(
    'SELECT day, observed_at, value FROM us_price_daily WHERE symbol=? AND feed=? AND adjustment=? ORDER BY day'
  ).all(symbol, options.feed, options.adjustment) as { day: string; observed_at: string; value: string }[]

  const cutoff = options.knownBy === undefined ? null : Date.parse(options.knownBy)
  if (cutoff !== null && !Number.isSafeInteger(cutoff)) throw new Error('knownBy is not a timestamp')

  const bars: UsDailyBar[] = []
  for (const row of rows) {
    // PIT kesimi: o an henuz bilinmeyen cubuk okunmaz. us_replay_bars'ta bu mumkun degil.
    if (cutoff !== null && Date.parse(row.observed_at) > cutoff) continue
    let parsed: { open: number; high: number; low: number; close: number; volume: number }
    try { parsed = JSON.parse(row.value) } catch { continue }
    const { open, high, low, close, volume } = parsed
    if (![open, high, low, close].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)) continue
    bars.push({ symbol, day: row.day, open, high, low, close,
      volume: typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 ? volume : 0,
      observedAt: row.observed_at })
  }
  return bars
}

/** Arsivin kapsami: hangi sembol, hangi esas, hangi aralik. Olcmeden backfill planlanamaz. */
export function usArchiveSpan(db: DatabaseSync, options?: { feed?: UsStockFeed; adjustment?: UsPriceAdjustment }) {
  const where: string[] = []
  const args: string[] = []
  if (options?.feed) { where.push('feed=?'); args.push(options.feed) }
  if (options?.adjustment) { where.push('adjustment=?'); args.push(options.adjustment) }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : ''
  const row = db.prepare(
    'SELECT COUNT(*) AS bars, COUNT(DISTINCT symbol) AS symbols, MIN(day) AS firstDay, MAX(day) AS lastDay FROM us_price_daily' + clause
  ).get(...args) as { bars: number; symbols: number; firstDay: string | null; lastDay: string | null }
  return { bars: row.bars, symbols: row.symbols, firstDay: row.firstDay, lastDay: row.lastDay }
}

/**
 * Bir sembolun arsivde hangi esaslarla durdugunu soyler. Birden fazla esas varsa bu bir hata
 * DEGILDIR -- ayri serilerdir -- ama okuyanin hangisini istedigini bilmesi gerekir.
 */
export function usArchiveAdjustments(db: DatabaseSync, symbol: string): UsPriceAdjustment[] {
  const rows = db.prepare('SELECT DISTINCT adjustment FROM us_price_daily WHERE symbol=? ORDER BY adjustment')
    .all(symbol) as { adjustment: string }[]
  return rows.map(r => r.adjustment).filter(isUsPriceAdjustment)
}
