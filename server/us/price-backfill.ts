import type { DatabaseSync } from 'node:sqlite'
import type { AlpacaBar, alpacaPaperClient } from './alpaca.ts'
import { recordUsDailyBars, usArchiveSpan, type UsPriceAdjustment } from './price-archive.ts'
import type { UsStockFeed } from '../../shared/us-market.ts'

/**
 * ABD gunluk fiyat gecmisinin arsive indirilmesi.
 *
 * Alpaca'nin kendi sinirlari (V6-SRC-0006 sicil kaydi): ucretsiz IEX katmaninda 2016'dan beri
 * gecmis, dakikada 200 gecmis istegi, istek basina 32 sembol, sayfa basina 10.000 cubuk. Bu modul
 * o sinirlarin icinde kalir ve kendi hizini kendisi olcer; sinirlari asmak hesabin kesilmesine yol
 * acar ve bu, veri indirmekten daha pahaliya mal olur.
 *
 * Indirme ISTEGE BAGLI ve ACIK CAGRILIDIR: hicbir zamanlayici bunu kendiliginden baslatmaz. Canli
 * botun kendi veri yolunu yavaslatmamasi icin boyle; backfill arka planda sessizce calisan bir sey
 * degildir.
 */

export interface BackfillPlan {
  symbols: readonly string[]
  /** ISO gun, 2016'dan once istenemez: kaynakta veri yok, istemek bos sayfa doner. */
  start: string
  end: string
  feed: UsStockFeed
  /**
   * Hangi duzeltme esasi inecek. Backtest icin dogru cevap genellikle 'raw'dir: duzeltilmis seri
   * gecmis cubuklari bugun bilinen sermaye islemlerine gore yeniden yazar, yani 2016 cubugu 2024
   * bolunmesini bilir. Bu bir tercih degil, kayit altina alinan bir olgudur -- esas arsivde
   * anahtarin parcasi oldugu icin iki esas karismaz, ama hangisini indirdiginizi bilmek sizin
   * isinizdir.
   */
  adjustment: UsPriceAdjustment
}

export interface BackfillOutcome {
  requestedSymbols: number
  batches: number
  inserted: number
  alreadyPresent: number
  rejected: Record<string, number>
  /** Hic cubuk donmeyen semboller. Bos donus hata degildir -- sembol o aralikta islem gormemis
   *  olabilir -- ama sessizce "indirildi" sayilmaz. */
  emptySymbols: string[]
  failedBatches: { symbols: readonly string[]; reason: string }[]
  span: ReturnType<typeof usArchiveSpan>
}

/** Alpaca'nin kendi parti siniri. Asilirsa istek reddedilir. */
export const maxSymbolsPerRequest = 32
/** Ucretsiz katmanin gecmis istegi kotasi. */
export const historyRequestsPerMinute = 200
/** Kaynakta veri bulunan en erken gun (V6-SRC-0006). */
export const earliestAvailableDay = '2016-01-01'

export function assertPlanWithinSourceLimits(plan: BackfillPlan): void {
  if (!plan.symbols.length) throw new Error('backfill plan names no symbols')
  if (new Set(plan.symbols).size !== plan.symbols.length) throw new Error('backfill plan repeats a symbol')
  const start = Date.parse(plan.start + 'T00:00:00Z')
  const end = Date.parse(plan.end + 'T00:00:00Z')
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new Error('backfill plan has an unparseable day')
  if (end < start) throw new Error('backfill plan ends before it starts')
  // Kaynakta olmayan bir araligi istemek bos sayfa doner ve kotadan yer: sessizce kirpmak yerine reddedilir.
  if (start < Date.parse(earliestAvailableDay + 'T00:00:00Z')) {
    throw new Error('backfill plan starts before ' + earliestAvailableDay + ', where the source has no data')
  }
}

export function planBatches(symbols: readonly string[]): string[][] {
  const batches: string[][] = []
  for (let index = 0; index < symbols.length; index += maxSymbolsPerRequest) {
    batches.push(symbols.slice(index, index + maxSymbolsPerRequest))
  }
  return batches
}

/**
 * Kota bekleme suresi. Her parti bir gecmis istegidir; dakikada 200 istek demek, istekler arasinda
 * en az 60000/200 = 300 ms demektir. Bu hesap burada acik duruyor cunku sabit bir sayi yazmak,
 * kaynak sinirini degistirdiginde sessizce yanlis hale gelirdi.
 */
export function minimumGapMs(requestsPerMinute = historyRequestsPerMinute): number {
  if (requestsPerMinute <= 0) throw new Error('requestsPerMinute must be positive')
  return Math.ceil(60_000 / requestsPerMinute)
}

/**
 * Backfill'i yurutur. observedAt her parti icin cagri anindan alinir -- cubugun ne zaman
 * BILINDIGI budur, kendi seans gunu degil.
 *
 * Bir partinin basarisiz olmasi digerlerini durdurmaz: kismi indirme, hic indirmemekten iyidir ve
 * write-once oldugu icin tekrar calistirmak eksigi tamamlar, var olani bozmaz. Basarisiz partiler
 * sayilir ve dondurulur; sessizce basarili sayilmaz.
 */
export async function runUsPriceBackfill(
  db: DatabaseSync,
  client: Pick<ReturnType<typeof alpacaPaperClient>, 'dailyBatch'>,
  plan: BackfillPlan,
  options: { now?: () => number; sleep?: (ms: number) => Promise<void>; requestsPerMinute?: number } = {}
): Promise<BackfillOutcome> {
  assertPlanWithinSourceLimits(plan)
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const gap = minimumGapMs(options.requestsPerMinute)

  const batches = planBatches(plan.symbols)
  const outcome: BackfillOutcome = {
    requestedSymbols: plan.symbols.length, batches: batches.length, inserted: 0, alreadyPresent: 0,
    rejected: {}, emptySymbols: [], failedBatches: [], span: usArchiveSpan(db),
  }

  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index]
    // Kota araligi partiler ARASINDA beklenir; ilk partiden once beklemek bos gecikmedir.
    if (index > 0) await sleep(gap)
    let rows: Map<string, AlpacaBar[]>
    try {
      rows = await client.dailyBatch(batch, plan.feed, plan.start, plan.end, plan.adjustment) as Map<string, AlpacaBar[]>
    } catch (error) {
      outcome.failedBatches.push({ symbols: batch, reason: error instanceof Error ? error.message : String(error) })
      continue
    }
    const observedAt = new Date(now()).toISOString()
    const written = recordUsDailyBars(db, rows, { feed: plan.feed, adjustment: plan.adjustment, observedAt })
    outcome.inserted += written.inserted
    outcome.alreadyPresent += written.alreadyPresent
    for (const [reason, count] of Object.entries(written.rejected)) {
      outcome.rejected[reason] = (outcome.rejected[reason] ?? 0) + count
    }
    for (const symbol of batch) {
      const bars = rows.get(symbol)
      if (!bars || !bars.length) outcome.emptySymbols.push(symbol)
    }
  }

  outcome.span = usArchiveSpan(db, { feed: plan.feed, adjustment: plan.adjustment })
  return outcome
}
