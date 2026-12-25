/**
 * V6-RSK-006 guard girdisinin gerçek runtime kaynaklarından toplanması.
 *
 * `shared/risk-guard.ts` saf bir sözleşmedir; neyi yasaklayacağını bilir ama hiçbir değeri kendisi
 * okumaz. Bu modül o değerleri runtime'ın zaten ürettiği yerlerden alıp `GuardPool` şekline sokar.
 * Hiçbir risk kararı vermez ve **hiçbir eksik değeri doldurmaz**.
 *
 * Tek kuralı var: bir alan ya gerçek bir gözlemden gelir ya da `null` kalır. Guard eksik kanıtta
 * zaten kapanıyor (`EQUITY_EVIDENCE_UNKNOWN_OR_STALE`, `BROKER_STATE_UNKNOWN_NO_NEW_RISK`), yani
 * null güvenli taraftır; uydurulmuş bir 0 ise güvenli görünen ama yanlış bir ALLOW üretir. Bu yüzden
 * burada hiçbir yerde "bilinmiyorsa sıfır say" yoktur.
 *
 * Özkaynak tazeliği hakkında: bir havuzun özkaynağı, onu oluşturan **en bayat** bileşen kadar
 * tazedir. `observedAt` bu yüzden markların en eskisinden alınır, en yenisinden değil; aksi hâlde
 * tek taze mark, bayat bir portföyü taze gösterirdi.
 *
 * Para birimi: sözleşme her tutarı minor birimde (kuruş / cent) ve güvenli tam sayı olarak ister.
 * Runtime kaynakları major birimde (TL / USD) tutar, bu yüzden tek dönüşüm noktası `minorOf`'tur.
 */

import type { GuardLatch, GuardMark, GuardPool, GuardPosition } from '../../shared/risk-guard.ts'

/** Majör birimden (TL/USD) minor birime (kuruş/cent). Güvenli tam sayıya oturmuyorsa null. */
export function minorOf(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const minor = Math.round(value * 100)
  return Number.isSafeInteger(minor) ? minor : null
}

/** Pozisyon listesini sözleşmenin istediği şekle indirger; geçersiz satır tüm listeyi geçersiz kılar. */
function positionsOf(rows: readonly { symbol: string; quantity: number }[]): GuardPosition[] | null {
  const seen = new Set<string>()
  const out: GuardPosition[] = []
  for (const row of rows) {
    const symbol = typeof row.symbol === 'string' ? row.symbol.trim() : ''
    if (!symbol || seen.has(symbol) || !Number.isFinite(row.quantity)) return null
    seen.add(symbol)
    out.push({ symbol, quantity: row.quantity })
  }
  return out
}

/**
 * Okunamayan nakit için kullanılan değer. Sözleşme `cashMinor`'ı `number` olarak tipliyor, yani
 * "bilinmiyor" diye bir değer yok; 0 yazmak ise defteri sıfır nakitle mutabık göstermeye çalışırdı.
 * NaN güvenli tam sayı olmadığından guard bunu `LEDGER_INVALID` ile reddeder — istenen davranış tam
 * olarak bu: bilinmeyen defter mutabık sayılmaz.
 */
const UNREADABLE_CASH = Number.NaN

export interface EquityObservation { minor: number; source: string; observedAt: string }

/**
 * Nakit + Σ(adet × mark) toplamı. **Her** pozisyonun markı yoksa null döner: kısmi bir toplam
 * özkaynak değildir. `server/portfolio/analytics.ts:53` ve `server/us/option-portfolio.ts`'in
 * `complete` kuralı da aynı şeyi söylüyor; burada o kural havuz tarafında tekrar uygulanıyor.
 */
export function valueEquity(
  cashMinor: number | null,
  positions: readonly GuardPosition[],
  marks: Readonly<Record<string, GuardMark>>,
  source: string,
): EquityObservation | null {
  if (cashMinor === null || !Number.isSafeInteger(cashMinor)) return null
  let total = cashMinor
  let oldest: string | null = null
  for (const position of positions) {
    if (position.quantity === 0) continue
    const mark = marks[position.symbol]
    if (!mark || !Number.isSafeInteger(mark.priceMinor) || mark.priceMinor <= 0) return null
    if (!mark.source?.trim() || !Number.isFinite(Date.parse(mark.observedAt))) return null
    const leg = Math.round(position.quantity * mark.priceMinor)
    if (!Number.isSafeInteger(leg)) return null
    total += leg
    if (oldest === null || Date.parse(mark.observedAt) < Date.parse(oldest)) oldest = mark.observedAt
  }
  if (!Number.isSafeInteger(total)) return null
  // Pozisyonsuz havuzun tazeliği nakdin kendi gözlemine dayanır; onu çağıran verir.
  return { minor: total, source, observedAt: oldest ?? new Date(0).toISOString() }
}

/** Guard-state'ten gelen, her havuz için ortak kalıcı kayıtlar. */
export interface PersistedGuardRecords {
  dayOpenEquity: { equityMinor: number; source: string; observedAt: string } | null
  latch: GuardLatch | null
  mismatchSince: string | null
}

export interface BistModelPoolInput {
  tradingDay: string
  /** Model portföyün kendi hesabı (`server/model-portfolio`); null => okunamadı. */
  account: { cashMajor: number; positions: readonly { symbol: string; quantity: number }[] } | null
  /** Sembol → bugünkü mark. Eksik sembol "bilinmiyor" demektir, sıfır değil. */
  marks: Readonly<Record<string, GuardMark>>
  /** Nakit gözleminin kaynağı ve anı; pozisyonsuz havuzda tazeliği bu belirler. */
  cashObservedAt: string
  /**
   * Bir önceki seansın kapanış değerlemesi. Portföy günü önceki kapanışla açar, bu yüzden bu gerçek
   * bir gün başı gözlemidir — Alpaca'nın `last_equity` alanının BIST karşılığı. Eksik mark yüzünden
   * o değerleme eksikse null gelmeli; kısmi bir toplam gün başı değeri değildir.
   */
  startOfDayMajor?: number | null
  persisted: PersistedGuardRecords
}

/**
 * BIST model portföyü. Sözleşme BIST havuzunun bağımsız ve TRY olmasını, broker alanının da
 * `NOT_APPLICABLE` olmasını şart koşuyor — BIST'te emir yolu yok, mutabakat edilecek bir karşı
 * taraf da yok. Bu doğru: `server/model-portfolio` kâğıt üstünde uzlaşır, bir aracıya emir göndermez.
 */
export function bistModelPool(id: string, input: BistModelPoolInput): GuardPool {
  const positions = input.account ? positionsOf(input.account.positions) : null
  // Pozisyon listesi okunamıyorsa nakit de okunamaz sayılır. Aksi hâlde bozuk bir liste sessizce
  // "pozisyonsuz ama nakitli geçerli defter"e dönüşür ve guard onu mutabık sayabilirdi — hisseleri
  // kaybetmenin tam olarak bu projede yasaklanan biçimi.
  const cashMinor = input.account && positions ? minorOf(input.account.cashMajor) : null
  const current = positions ? valueEquity(cashMinor, positions, input.marks, 'bist-model') : null
  const observedAt = positions && positions.every(p => p.quantity === 0) ? input.cashObservedAt : current?.observedAt ?? null
  return {
    id,
    currency: 'TRY',
    engines: ['BIST'],
    tradingDay: input.tradingDay,
    equity: {
      // Önceki kapanış değerlemesi varsa o kullanılır; yoksa gün içinde kaydedilmiş gözleme düşülür.
      startOfDayMinor: minorOf(input.startOfDayMajor ?? null) ?? input.persisted.dayOpenEquity?.equityMinor ?? null,
      currentMinor: current?.minor ?? null,
      source: current ? 'bist-model' : null,
      observedAt: current ? observedAt : null,
    },
    broker: 'NOT_APPLICABLE',
    ledger: { positions: positions ?? [], cashMinor: cashMinor ?? UNREADABLE_CASH, openOrderIds: [] },
    marks: input.marks,
    // Onaylı hedef ağırlık kaydı runtime'da yok; sözleşme null'ı "sapma değerlendirilmedi" olarak
    // raporluyor. Uydurma bir hedef, gerçek olmayan bir sapma ölçümü üretirdi.
    targets: null,
    mismatchSince: input.persisted.mismatchSince,
    latch: input.persisted.latch,
  }
}

export interface UsPoolInput {
  tradingDay: string
  /** Yerel defter; null => defter okunamadı veya bütünlük hatası var. */
  ledger: {
    cashMajor: number | null
    positions: readonly { symbol: string; quantity: number }[]
    openOrderIds: readonly string[]
    /** Defterin kendi hesapladığı özkaynak; eksik/bayat markta null olmalı. */
    equityMajor: number | null
    source: string
    observedAt: string
  } | null
  /** Gerçek broker anlık görüntüsü; null => alınamadı (guard bunu NO_NEW_RISK sayar). */
  broker: {
    positions: readonly { symbol: string; quantity: number }[]
    cashMajor: number | null
    openOrders: readonly { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }[]
    source: string
    observedAt: string
  } | null
  marks: Readonly<Record<string, GuardMark>>
  /** Broker gün başı özkaynağı (Alpaca `last_equity`); yoksa kalıcı gözlem kullanılır. */
  brokerStartOfDayMajor?: number | null
  persisted: PersistedGuardRecords
}

/**
 * ABD havuzu (hisse veya opsiyon). BIST'ten farklı olarak sözleşme burada **gerçek bir broker
 * anlık görüntüsü** istiyor: `broker === null` ise mutabakat yapılamaz ve havuz yeni risk alamaz.
 * Bu bilinçli bir sertliktir — karşı tarafı okunamayan bir defter mutabık sayılamaz.
 *
 * Gün başı özkaynak iki kaynaktan gelebilir: broker kendisi veriyorsa (Alpaca `last_equity`) o
 * kullanılır; vermiyorsa günün ilk doğrulanmış gözlemi (guard-state) kullanılır. İkisi de yoksa
 * null kalır ve guard zarar oranını hesaplamaz.
 */
export function usPool(
  id: string,
  engines: GuardPool['engines'],
  input: UsPoolInput,
): GuardPool {
  const ledgerPositions = input.ledger ? positionsOf(input.ledger.positions) : null
  // BIST tarafındaki ile aynı gerekçe: okunamayan pozisyon listesi defteri bütün olarak geçersiz kılar.
  const ledgerCash = input.ledger && ledgerPositions ? minorOf(input.ledger.cashMajor) : null
  const equityMinor = input.ledger ? minorOf(input.ledger.equityMajor) : null
  const brokerPositions = input.broker ? positionsOf(input.broker.positions) : null
  const brokerCash = input.broker && brokerPositions ? minorOf(input.broker.cashMajor) : null
  const brokerStart = minorOf(input.brokerStartOfDayMajor ?? null)
  const orders = input.broker?.openOrders.map(o => ({ ...o }))
  return {
    id,
    currency: 'USD',
    engines,
    tradingDay: input.tradingDay,
    equity: {
      startOfDayMinor: brokerStart ?? input.persisted.dayOpenEquity?.equityMinor ?? null,
      currentMinor: equityMinor,
      source: equityMinor === null ? null : input.ledger!.source,
      observedAt: equityMinor === null ? null : input.ledger!.observedAt,
    },
    broker: input.broker && brokerPositions && brokerCash !== null && orders
      ? { positions: brokerPositions, cashMinor: brokerCash, openOrders: orders, source: input.broker.source, observedAt: input.broker.observedAt }
      : null,
    ledger: {
      positions: ledgerPositions ?? [],
      cashMinor: ledgerCash ?? UNREADABLE_CASH,
      openOrderIds: input.ledger ? [...input.ledger.openOrderIds] : [],
    },
    marks: input.marks,
    targets: null,
    mismatchSince: input.persisted.mismatchSince,
    latch: input.persisted.latch,
  }
}
