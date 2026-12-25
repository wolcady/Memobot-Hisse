/**
 * V6-RSK-006: runtime görünümlerini havuz girdisine çeviren adaptörler.
 *
 * `pools.ts` havuzu kurar ama girdiyi nereden alacağını bilmez; burası o dönüşümün olduğu yer.
 * Hepsi saf fonksiyondur, hiçbir şey okumaz ve hiçbir eksik alanı doldurmaz. Bir görünüm
 * okunamıyorsa `null` döner ve guard kapanır.
 *
 * Adaptörlerin tamamı aynı sertliği paylaşır: **kısmen okunabilen bir anlık görüntü reddedilir.**
 * Yarısı okunan bir pozisyon listesi mutabakat için okunabilir sayılamaz; eksik satırı atlayıp
 * kalanı kabul etmek, var olan bir pozisyonu yok göstermenin en sessiz yoludur.
 */

import type { GuardMark } from '../../shared/risk-guard.ts'
import type { UsOptionBrokerSnapshot, UsPaperPortfolio } from '../../shared/us-market.ts'
import type { UsOptionPortfolioView } from '../../shared/us-market.ts'
import { minorOf, type PersistedGuardRecords } from './pools.ts'
import type { UsPoolInput, BistModelPoolInput } from './pools.ts'

/** Alpaca `side` ile `qty` işaretinin tutarlılığı; uyuşmuyorsa pozisyon okunamaz sayılır. */
function signedQuantity(quantity: number | null, side: string): number | null {
  if (quantity === null || !Number.isFinite(quantity) || quantity === 0) return null
  if (side === 'short') return quantity < 0 ? quantity : null
  if (side === 'long') return quantity > 0 ? quantity : null
  return null
}

/**
 * Alpaca hisse anlık görüntüsü → broker girdisi.
 *
 * Açığa satış burada sessiz bir hata kaynağı: Alpaca kısa pozisyonu negatif `qty` ve `side: 'short'`
 * ile verir. İşaret atılıp mutlak değer kullanılsaydı, 10 adetlik bir kısa pozisyon defterdeki
 * 10 adetlik uzun pozisyonla **mutabık** görünürdü — yani tam ters yöndeki bir maruziyet eşleşmiş
 * sayılırdı. Bu yüzden işaret ile `side` çapraz doğrulanır ve uyuşmazlıkta anlık görüntü reddedilir.
 *
 * `orderLimitReached` de reddedilir: 500 emirde kesilen bir liste tam liste değildir ve eksik emir,
 * mutabakatta "broker'da olmayan emir" gibi okunur.
 */
export function alpacaEquityBroker(portfolio: UsPaperPortfolio | null): UsPoolInput['broker'] {
  if (!portfolio || portfolio.orderLimitReached) return null
  const positions: { symbol: string; quantity: number }[] = []
  for (const row of portfolio.positions) {
    const quantity = signedQuantity(row.quantity, row.side)
    if (!row.symbol?.trim() || quantity === null) return null
    positions.push({ symbol: row.symbol, quantity })
  }
  const orders: { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }[] = []
  for (const row of portfolio.orders) {
    if (row.side !== 'buy' && row.side !== 'sell') return null
    if (!row.id?.trim() || !row.symbol?.trim() || row.quantity === null || !(row.quantity > 0)) return null
    orders.push({ id: row.id, symbol: row.symbol, side: row.side, quantity: row.quantity })
  }
  const status = portfolio.account
  if (status.blocked) return null
  return {
    positions, openOrders: orders, cashMajor: status.cashUsd,
    source: 'alpaca-paper', observedAt: status.session.at,
  }
}

/** Alpaca opsiyon anlık görüntüsü → broker girdisi. Hisse tarafıyla aynı sertlik. */
export function alpacaOptionBroker(
  snapshot: UsOptionBrokerSnapshot | null,
  cashMajor: number | null,
): UsPoolInput['broker'] {
  if (!snapshot || snapshot.orderLimitReached) return null
  const positions: { symbol: string; quantity: number }[] = []
  for (const row of snapshot.positions) {
    const quantity = signedQuantity(row.quantity, row.side)
    if (!row.symbol?.trim() || quantity === null) return null
    positions.push({ symbol: row.symbol, quantity })
  }
  const orders: { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }[] = []
  for (const row of snapshot.orders) {
    if (row.side !== 'buy' && row.side !== 'sell') return null
    if (!row.id?.trim() || !row.symbol?.trim() || row.quantity === null || !(row.quantity > 0)) return null
    orders.push({ id: row.id, symbol: row.symbol, side: row.side, quantity: row.quantity })
  }
  if (cashMajor === null || minorOf(cashMajor) === null) return null
  return { positions, openOrders: orders, cashMajor, source: 'alpaca-paper-options', observedAt: snapshot.observedAt }
}

/**
 * Opsiyon kâğıt defteri → defter girdisi.
 *
 * `optionPortfolioView` zaten kendi bütünlük kontrolünü yapıyor ve eksik/bayat markta `equityUsd`'yi
 * null bırakıyor (option-portfolio.ts: `const equity = complete ? cash+knownValue : null`). O kural
 * burada yeniden uygulanmaz, yalnız taşınır: yalnız `READY` durumu özkaynak taşıyabilir.
 * `INCOMPLETE_VALUATION` bilerek özkaynaksız geçer — bayat markla hesaplanmış bir özkaynak,
 * guard'ın zarar oranını yanlış hesaplamasına yol açardı.
 */
export function optionLedgerInput(
  view: UsOptionPortfolioView | null,
  openPositions: readonly { symbol: string; quantity: number }[] | null,
  openOrderIds: readonly string[],
): UsPoolInput['ledger'] {
  if (!view || openPositions === null) return null
  if (view.state === 'INTEGRITY_ERROR' || view.state === 'NOT_STARTED') return null
  return {
    cashMajor: view.cashUsd,
    positions: openPositions,
    openOrderIds,
    equityMajor: view.state === 'READY' ? view.equityUsd : null,
    source: 'option-paper-ledger',
    observedAt: view.observedAt,
  }
}

/** BIST model portföy hesabı → havuz girdisi. Adet tam sayı değilse hesap okunamaz sayılır. */
export function bistModelInput(
  account: { cash: number; positions: readonly { symbol: string; units: number }[] } | null,
  marks: Readonly<Record<string, GuardMark>>,
  cashObservedAt: string,
  tradingDay: string,
  persisted: PersistedGuardRecords,
): BistModelPoolInput {
  let positions: { symbol: string; quantity: number }[] | null = null
  if (account) {
    positions = []
    for (const row of account.positions) {
      if (!row.symbol?.trim() || !Number.isSafeInteger(row.units)) { positions = null; break }
      positions.push({ symbol: row.symbol, quantity: row.units })
    }
  }
  return {
    tradingDay, marks, cashObservedAt, persisted,
    account: account && positions ? { cashMajor: account.cash, positions } : null,
  }
}

/**
 * Fiyatları guard'ın mark şekline çevirir. Geçersiz fiyat **atlanır**, sıfıra çevrilmez: eksik mark
 * guard tarafında "bilinmiyor" olarak okunur ve özkaynağı null yapar; sıfır fiyat ise pozisyonu
 * değersiz gösterip özkaynağı sessizce düşürürdü.
 */
export function marksFrom(
  prices: Iterable<readonly [string, number]>,
  observedAt: string,
  source: string,
): Record<string, GuardMark> {
  const marks: Record<string, GuardMark> = {}
  for (const [symbol, price] of prices) {
    const priceMinor = minorOf(price)
    if (!symbol?.trim() || priceMinor === null || priceMinor <= 0) continue
    marks[symbol] = { priceMinor, observedAt, source }
  }
  return marks
}
