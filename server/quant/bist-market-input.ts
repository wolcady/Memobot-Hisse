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
  const wanted = new Set(days)
  const bars: MarketBar[] = []
  let seq = 0
  let lastAt = -1
  for (const row of rows) {
    if (!wanted.has(row.day)) continue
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
    const bar: MarketBar = { seq: seq++, at, knownAt, close, volume }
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
