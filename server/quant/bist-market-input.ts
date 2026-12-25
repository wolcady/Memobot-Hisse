/**
 * V6 quant kütüphanesinin BIST girdisinin gerçek arşivden kurulması.
 *
 * `server/backtest/` altındaki 40 V6 quant modülü yazılmış durumda ama hiçbiri runtime'dan
 * çağrılmıyordu. Sebebi tek bir eksik parçaydı: bu modüller iyi biçimli, point-in-time disiplinli
 * girdi istiyor (her çubuk `at`, `knownAt` ve artan `seq` taşımalı), arşiv ise günlük satırlar
 * tutuyor. Bu modül o dönüşümü yapar ve başka hiçbir şey yapmaz — tek bir metrik hesaplamaz.
 *
 * Point-in-time kuralı burada gerçek: `research_prices.observed` sütunu çubuğun ne zaman
 * **bilindiğini** söyler ve kesme bunun üzerinden yapılır. Bugünün bilgisiyle dünü değerlendirmek
 * (lookahead) tam da bu sütunu yok saymakla olur, o yüzden `observed > cutoff` olan satır hiç
 * okunmaz.
 *
 * Eksik veri gizlenmez: okunamayan ya da kronolojiye uymayan çubuk **atlanır ve sayılır**. Kapsam
 * raporlanır, çünkü 575 sembolün 300'üyle üretilmiş bir piyasa görüntüsü 575 sembollük değildir.
 */

import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BistMarketInput, BistMarketMember, MarketBar } from '../backtest/v6-bqt001-bist-market.ts'
import type { Bar as FactorBar, Series as FactorSeries } from '../backtest/v6-fac001-factors.ts'

/** Arşivdeki günlük satır. */
interface StoredBar { open?: number; close: number; high?: number; low?: number; volume?: number | null }

export interface MarketInputCoverage {
  symbolsRequested: number
  symbolsWithBars: number
  barsRead: number
  /** Kronoloji ya da değer kuralına uymadığı için atlanan satırlar; gizlenmez. */
  barsSkipped: number
  skipReasons: Record<string, number>
}

export interface BuildMarketInputOptions {
  /** Değerlendirme anı; bu andan sonra bilinen hiçbir şey okunmaz. */
  asOf: Date
  /** Okunacak seans günleri, eskiden yeniye sıralı. */
  days: readonly string[]
  horizon: number
  members: readonly string[]
  bist100: readonly string[]
  bist30: readonly string[]
  sectors: Readonly<Record<string, string | undefined>>
  /** Endeks çubukları için sembol; arşivde XU100 olarak duruyor. */
  indexSymbol?: string
}

const dayStart = (day: string) => Date.parse(day + 'T00:00:00.000Z')

function readSeries(
  db: DatabaseSync, symbol: string, days: readonly string[], cutoffIso: string, cov: MarketInputCoverage,
): MarketBar[] {
  const rows = db.prepare(
    'SELECT day, value, observed FROM research_prices WHERE symbol = ? AND observed <= ? ORDER BY day',
  ).all(symbol, cutoffIso) as { day: string; value: string; observed: string }[]
  // seq gun indeksidir, artan bir sayac degil. Sayac kullanilsaydi atlanan bir gun takvim bosluguyla
  // birlikte gizlenirdi: modulun kendi boşluk kontrolu (now.seq - past.seq === horizon) o zaman 5
  // cubukluk bir getiriyi 6 takvim gunu uzerinden hesaplayip gecerli sayardi. Gun indeksi bosluğu
  // goreve birakir, saklamaz.
  const index = new Map(days.map((day, i) => [day, i]))
  const bars: MarketBar[] = []
  let lastAt = -1
  for (const row of rows) {
    const seq = index.get(row.day)
    if (seq === undefined) continue
    cov.barsRead++
    const skip = (reason: string) => { cov.barsSkipped++; cov.skipReasons[reason] = (cov.skipReasons[reason] ?? 0) + 1 }
    let parsed: StoredBar
    try { parsed = JSON.parse(row.value) as StoredBar } catch { skip('UNPARSEABLE'); continue }
    const at = dayStart(row.day)
    const knownAt = Date.parse(row.observed)
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(knownAt)) { skip('BAD_TIMESTAMP'); continue }
    // Sozlesme knownAt >= at istiyor. Daha erken bir gozlem kirpilmaz: kirpmak, bilinmeyen bir ani
    // bilinmis gibi gostermek olurdu. Satir atlanir ve sayilir.
    if (knownAt < at) { skip('OBSERVED_BEFORE_SESSION'); continue }
    if (at <= lastAt) { skip('DUPLICATE_OR_UNORDERED_DAY'); continue }
    const close = parsed.close
    const volume = typeof parsed.volume === 'number' && Number.isFinite(parsed.volume) && parsed.volume >= 0 ? parsed.volume : 0
    if (!Number.isFinite(close) || close <= 0) { skip('INVALID_CLOSE'); continue }
    const bar: MarketBar = { seq, at, knownAt, close, volume }
    const { high, low } = parsed
    // Yuksek/dusuk yalniz ikisi de tutarliysa tasinir; yarim bir aralik sozlesmeyi hata verdirirdi.
    if (Number.isFinite(high) && Number.isFinite(low) && low! > 0 && high! >= Math.max(close, low!) && low! <= close) {
      bar.high = high
      bar.low = low
    }
    lastAt = at
    bars.push(bar)
  }
  return bars
}

/**
 * Arşivden `buildBistMarketSnapshot` girdisi üretir.
 *
 * `usdtry` ve `cpi` bilerek boş bırakılır: bu seriler arşivde tutulmuyor ve uydurulmuş bir makro
 * serisi reel getiri metriklerini sessizce yanlış hesaplatırdı. Modül eksik makroyu zaten UNKNOWN
 * olarak raporluyor, yani boş geçmek dürüst olan yoldur.
 */
export function buildMarketInputFromArchive(
  db: DatabaseSync, options: BuildMarketInputOptions,
): { input: BistMarketInput; coverage: MarketInputCoverage } {
  const cutoffIso = options.asOf.toISOString()
  const coverage: MarketInputCoverage = {
    symbolsRequested: options.members.length, symbolsWithBars: 0, barsRead: 0, barsSkipped: 0, skipReasons: {},
  }
  const bist100 = new Set(options.bist100)
  const bist30 = new Set(options.bist30)
  const members: BistMarketMember[] = []
  for (const symbol of options.members) {
    const bars = readSeries(db, symbol, options.days, cutoffIso, coverage)
    if (!bars.length) continue
    coverage.symbolsWithBars++
    const indexes: ('BIST100' | 'BIST30' | 'BIST_ALL')[] = ['BIST_ALL']
    if (bist100.has(symbol)) indexes.push('BIST100')
    if (bist30.has(symbol)) indexes.push('BIST30')
    members.push({ symbol, sector: options.sectors[symbol] ?? null, indexes, bars })
  }
  const indexSymbol = options.indexSymbol ?? 'XU100'
  const indexBars = readSeries(db, indexSymbol, options.days, cutoffIso, coverage)

  // Kaynak hash'i okunan veriden turetilir, zaman damgasindan degil: ayni arsiv ayni hash'i verir,
  // boylece bir anlik goruntunun hangi veriden ciktigi sonradan dogrulanabilir.
  const sourceHash = createHash('sha256').update(JSON.stringify({
    asOf: cutoffIso, days: options.days, indexSymbol,
    members: members.map(m => [m.symbol, m.bars.length, m.bars.at(-1)?.close ?? null]),
  })).digest('hex')

  return {
    coverage,
    input: {
      asOf: options.asOf.getTime(),
      horizon: options.horizon,
      sourceHash,
      indexBars: { bist100: indexBars, bist30: indexBars },
      usdtry: [],
      cpi: [],
      members,
    },
  }
}

/**
 * FAC-001 faktör serisi. BQT-001'in çubuğundan farkı: açılış, yüksek ve düşük **zorunlu** ve modül
 * geçersiz bir OHLCV gördüğünde atlamaz, **hata fırlatır**. Yani geçersiz çubuğu buradan hiç
 * çıkarmamak gerekir; tek bozuk satır tüm faktör hesabını düşürürdü.
 *
 * Atlanan gün `seq` boşluğu bırakır ve bu kasıtlıdır: FAC-001 yalnız `expectedSeq`'e kadar **kesintisiz
 * kuyruğu** kullanır ("No bridging missing/late expected sessions"). Boşluğu kapatmak, olmayan bir
 * seansı varmış gibi göstermek olurdu.
 */
export function buildFactorSeriesFromArchive(
  db: DatabaseSync,
  options: { symbol: string; days: readonly string[]; asOf: Date; feed: string; currency?: string },
): { series: FactorSeries; expectedSeq: number; coverage: MarketInputCoverage } {
  const coverage: MarketInputCoverage = {
    symbolsRequested: 1, symbolsWithBars: 0, barsRead: 0, barsSkipped: 0, skipReasons: {},
  }
  const cutoffIso = options.asOf.toISOString()
  const index = new Map(options.days.map((day, i) => [day, i]))
  const rows = db.prepare(
    'SELECT day, value, observed FROM research_prices WHERE symbol = ? AND observed <= ? ORDER BY day',
  ).all(options.symbol, cutoffIso) as { day: string; value: string; observed: string }[]

  const bars: FactorBar[] = []
  let lastAt = -1
  for (const row of rows) {
    const seq = index.get(row.day)
    if (seq === undefined) continue
    coverage.barsRead++
    const skip = (reason: string) => { coverage.barsSkipped++; coverage.skipReasons[reason] = (coverage.skipReasons[reason] ?? 0) + 1 }
    let parsed: StoredBar
    try { parsed = JSON.parse(row.value) as StoredBar } catch { skip('UNPARSEABLE'); continue }
    const at = dayStart(row.day)
    const knownAt = Date.parse(row.observed)
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(knownAt)) { skip('BAD_TIMESTAMP'); continue }
    if (knownAt < at) { skip('OBSERVED_BEFORE_SESSION'); continue }
    if (at <= lastAt) { skip('DUPLICATE_OR_UNORDERED_DAY'); continue }
    const { open, high, low, close } = parsed
    const volume = typeof parsed.volume === 'number' && Number.isFinite(parsed.volume) && parsed.volume >= 0 ? parsed.volume : 0
    if (![open, high, low, close].every(v => typeof v === 'number' && Number.isFinite(v))) { skip('INCOMPLETE_OHLC'); continue }
    // Modulun kendi tutarlilik kurali; burada saglanmayan cubuk hic uretilmez cunku orada hata olur.
    if (!(low! > 0 && high! >= Math.max(open!, close, low!) && low! <= Math.min(open!, close))) { skip('INCONSISTENT_OHLC'); continue }
    lastAt = at
    bars.push({ seq, at, knownAt, open: open!, high: high!, low: low!, close, volume })
  }
  if (bars.length) coverage.symbolsWithBars = 1
  return {
    coverage,
    expectedSeq: options.days.length - 1,
    series: {
      engine: 'BIST', symbol: options.symbol, feed: options.feed,
      currency: options.currency ?? 'TRY', interval: '1d', priceBasis: 'RAW', bars,
    },
  }
}
