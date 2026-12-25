/**
 * V6-RSK-006: ABD hisse yerel defterinin dolu fillerden türetilmesi.
 *
 * Neden gerekti: guard'ın mutabakatı "yerel defter ↔ broker" karşılaştırmasıdır ve ABD hissesinde
 * karşılaştıracak bağımsız bir kayıt yoktu. V5'in `paper-orders.ts` içindeki `reconcile`'ı **emir
 * yaşam döngüsünü** mutabık kılar (fill, iptal, koruma emri, VOID/UNKNOWN) — portföy düzeyinde
 * pozisyon ve nakit mutabakatı yapmaz. Broker'ı kendisiyle karşılaştırmak sahte bir güvence olurdu,
 * boş bir defterle karşılaştırmak ise her gerçek pozisyonu uyuşmazlık gösterirdi; bu yüzden defter
 * gerçekten kuruldu.
 *
 * Defter, doğrulanmış fillerden türetilir ve hiçbir şeyi tahmin etmez:
 *   pozisyon(sembol) = Σ (filledQty − exitQty)
 *   nakit            = çapa + Σ (exitQty × exitAvg) − Σ (filledQty × entryAvg)
 *
 * Çapa hakkında: nakit mutlak bir referans ister ve emir geçmişi yalnız değişimleri bilir. Opsiyon
 * defteri bunu `us_option_portfolio.initial_cents` ile çözüyor; burada da aynısı yapılır — defter ilk
 * kurulduğunda broker'ın o anki nakdi çapa olarak yazılır ve bir daha değişmez. Çapa hesaba bağlıdır:
 * PAPER hesabı değişirse eski çapa geçersizdir (V5 de `accountRef` uyuşmazlığında zaten hata veriyor).
 *
 * Bilinen ve kasıtlı davranış: aynı PAPER hesabında elle açılmış bir pozisyon, bu defterde olmadığı
 * için uyuşmazlık olarak görünür. Bu bir kusur değil, mutabakatın işidir — defter botun ne yaptığını
 * bilir, hesapta başka birinin ne yaptığını bilemez ve bilmediğini "mutabık" diye raporlamaz.
 */

import type { UsPaperOrder } from '../../shared/us-market.ts'

export interface EquityLedgerAnchor {
  accountRef: string
  cashMajor: number
  anchoredAt: string
}

export interface DerivedEquityLedger {
  positions: { symbol: string; quantity: number }[]
  cashMajor: number
  openOrderIds: string[]
  observedAt: string
}

/** Pozisyon taşıyan ama çıkışı tamamlanmamış kayıtlar hâlâ açık emir sayılır. */
const settledStates = new Set<UsPaperOrder['state']>(['CLOSED', 'VOID'])

/**
 * Defteri türetir. Tek bir okunamayan fill tüm defteri geçersiz kılar (null): eksik kaydı atlayıp
 * kalanı kabul etmek, var olan bir pozisyonu yok göstermenin en sessiz yoludur ve mutabakat tam da
 * bunu yakalamak için var.
 *
 * `orders` **tam** geçmiş olmalıdır. `paper-orders.ts`'in `list()`'i son 50 kayıtla sınırlı olduğu
 * için ona verilemez; `ledgerRows()` bu yüzden eklendi.
 */
export function deriveEquityLedger(
  orders: readonly UsPaperOrder[] | null,
  anchor: EquityLedgerAnchor | null,
  accountRef: string | null,
  observedAt: string,
): DerivedEquityLedger | null {
  if (!orders || !anchor || !accountRef) return null
  // Çapa başka bir hesaba aitse defter bu hesap için hiçbir şey söylemez.
  if (anchor.accountRef !== accountRef) return null
  if (!Number.isFinite(anchor.cashMajor)) return null

  const quantities = new Map<string, number>()
  const openOrderIds: string[] = []
  let cash = anchor.cashMajor

  for (const order of orders) {
    if (!order.symbol?.trim() || !order.id?.trim()) return null
    const filled = order.filledQty
    const exited = order.exitQty
    if (!Number.isSafeInteger(filled) || !Number.isSafeInteger(exited) || filled < 0 || exited < 0) return null
    if (exited > filled) return null

    // Dolu bir giriş ortalama fiyatsız olamaz; olursa nakit hesaplanamaz ve defter geçersizdir.
    if (filled > 0) {
      if (typeof order.entryAvg !== 'number' || !Number.isFinite(order.entryAvg) || order.entryAvg <= 0) return null
      cash -= filled * order.entryAvg
    }
    if (exited > 0) {
      if (typeof order.exitAvg !== 'number' || !Number.isFinite(order.exitAvg) || order.exitAvg <= 0) return null
      cash += exited * order.exitAvg
    }

    const held = filled - exited
    if (held !== 0) quantities.set(order.symbol, (quantities.get(order.symbol) ?? 0) + held)
    if (!settledStates.has(order.state)) openOrderIds.push(order.id)
  }

  if (!Number.isFinite(cash)) return null
  const positions = [...quantities].filter(([, quantity]) => quantity !== 0)
    .map(([symbol, quantity]) => ({ symbol, quantity }))
  return { positions, cashMajor: Math.round(cash * 100) / 100, openOrderIds, observedAt }
}

/**
 * Çapanın kurulabilir olup olmadığını söyler. Çapa yalnız **defter boşken** kurulabilir: zaten
 * pozisyon taşıyan bir geçmişin üstüne o anki broker nakdini çapa yazmak, o pozisyonların maliyetini
 * iki kez saymak olurdu.
 */
export function canAnchor(orders: readonly UsPaperOrder[] | null): boolean {
  if (!orders) return false
  return orders.every(order => order.filledQty === 0 || order.filledQty === order.exitQty)
}
