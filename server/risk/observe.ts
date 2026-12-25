/**
 * V6-RSK-006 gözlem modu: guard'ı gerçek karar anında çalıştırır, ama kararı engellemez.
 *
 * Sahip kararı (25.12.2026): guard önce gözlem modunda koşsun, hostta gerçek veriyle doğrulansın,
 * zorlamaya ayrı bir adımda geçilsin. Bu modül o gözlem adımıdır — durumu hesaplar ve kalıcı hâle
 * getirir, hükmü döndürür, fakat çağıran onu henüz uygulamaz. V5'in mevcut kapısı (usPaperPreflight,
 * evaluateOptionRisk) yerinde ve tek yetkili kapı olarak kalır.
 *
 * Neden zamanlayıcı değil de karar anı: `provider.portfolio()` zaten tam olarak karar verilirken
 * çağrılıyor. Guard'ı oraya bağlamak ek broker çağrısı, ek timer ve ek kota tüketimi doğurmaz, üstelik
 * hüküm tam gerektiği anda tazedir. Kill switch'in işi yeni riski durdurmaktır ve yeni risk yalnız
 * karar noktalarında doğar; boştayken değerlendirme yapılmaması bu yüzden bir eksiklik değildir.
 */

import { portfolioRefreshMs } from '../../shared/portfolio.ts'
import type { GuardLimits, GuardMark } from '../../shared/risk-guard.ts'
import type { UsOptionBrokerSnapshot, UsOptionPortfolioView, UsPaperOrder, UsPaperPortfolio } from '../../shared/us-market.ts'
import { bistModelPool, minorOf, usPool } from './pools.ts'
import { alpacaEquityBroker, alpacaOptionBroker, optionLedgerInput } from './collect.ts'
import { canAnchor, deriveEquityLedger } from './equity-ledger.ts'
import { recordDayOpenIfInWindow, runGuardCycle, type GuardCycleOutcome, type GuardState } from './cycle.ts'

export const US_EQUITY_POOL = 'us-equity'

/**
 * Broker'ın kendi pozisyon değerlemesinden mark üretir. Bu uydurma değil, broker'ın verdiği
 * `market_value` alanıdır; tek enstrümanın kotasyonu tüm havuzu değerlemeye yetmediği için kullanılır.
 * Adet sıfırsa ya da değer okunamıyorsa mark **atlanır** ve özkaynak null olur.
 */
export function marksFromBrokerValues(portfolio: UsPaperPortfolio): Record<string, GuardMark> {
  const marks: Record<string, GuardMark> = {}
  for (const row of portfolio.positions) {
    const quantity = row.quantity
    const value = row.marketValueUsd
    if (!row.symbol?.trim() || quantity === null || value === null || quantity === 0) continue
    const price = value / quantity
    if (!Number.isFinite(price) || price <= 0) continue
    const priceMinor = Math.round(price * 100)
    if (!Number.isSafeInteger(priceMinor) || priceMinor <= 0) continue
    marks[row.symbol] = { priceMinor, observedAt: portfolio.account.session.at, source: 'alpaca-paper-marks' }
  }
  return marks
}

export interface UsEquityObservation {
  outcome: GuardCycleOutcome | null
  /** Gözlem neden yapılamadıysa; hüküm yoksa dolu olur. */
  skipped?: string
}

/**
 * ABD hisse havuzunu gerçek durumdan kurar, guard'ı çalıştırır ve dönen kayıtları saklar.
 *
 * Özkaynak broker'ın kendi rakamıdır (`equity`, `last_equity`). Defter mutabakat içindir, özkaynak
 * için değil: zarar limiti gerçek hesap özkaynağı üzerinden ölçülmelidir, botun kendi defteri broker
 * ile ayrışmışsa bile. Ayrışmanın kendisi zaten mutabakat tarafında uyuşmazlık olarak raporlanır.
 */
export function observeUsEquity(state: GuardState, input: {
  now: number
  tradingDay: string
  portfolio: UsPaperPortfolio | null
  orders: readonly UsPaperOrder[] | null
  limits: GuardLimits
}): UsEquityObservation {
  const portfolio = input.portfolio
  const accountRef = portfolio?.account.accountRef ?? null
  if (!portfolio || !accountRef) return { outcome: null, skipped: 'ACCOUNT_REF_UNKNOWN' }

  // Çapa yoksa ve defter boşsa, broker'ın o anki nakdi çapa olarak yazılır. Açık pozisyon varken
  // yazılmaz: mevcut pozisyonların maliyetini iki kez saymak olurdu.
  let anchor = state.ledgerAnchor(US_EQUITY_POOL, accountRef)
  if (!anchor && canAnchor(input.orders) && portfolio.account.cashUsd !== null) {
    state.setLedgerAnchor({
      poolId: US_EQUITY_POOL, accountRef, cashMajor: portfolio.account.cashUsd,
      anchoredAt: new Date(input.now).toISOString(),
    })
    anchor = state.ledgerAnchor(US_EQUITY_POOL, accountRef)
  }

  const derived = deriveEquityLedger(input.orders, anchor, accountRef, portfolio.account.session.at)
  const pool = usPool(US_EQUITY_POOL, ['US_EQUITY'], {
    tradingDay: input.tradingDay,
    ledger: derived ? {
      cashMajor: derived.cashMajor,
      positions: derived.positions,
      openOrderIds: derived.openOrderIds,
      // Özkaynak broker'ın kendi rakamı; defterin türettiği değer değil.
      equityMajor: portfolio.account.equityUsd,
      source: 'alpaca-paper-account',
      observedAt: portfolio.account.session.at,
    } : null,
    broker: alpacaEquityBroker(portfolio),
    marks: marksFromBrokerValues(portfolio),
    brokerStartOfDayMajor: portfolio.account.priorEquityUsd,
    persisted: {
      dayOpenEquity: state.dayOpenEquity(US_EQUITY_POOL, input.tradingDay),
      latch: state.latch(US_EQUITY_POOL, input.tradingDay),
      mismatchSince: state.mismatchSince(US_EQUITY_POOL),
    },
  })

  return { outcome: runGuardCycle(state, { now: input.now, pools: [pool], limits: input.limits }) }
}

/**
 * Guard limitleri. Her değerin kaynağı açıkça belirtilmiştir; hiçbiri serbestçe seçilmemiştir.
 *
 *  - `dailyLossLatchFraction` %3: `shared/us-market.ts:521`'deki zaten onaylı `maxDailyLossPercent: 3`
 *    ile birebir aynıdır. V5'in bugünkü davranışı bu eşikte korunur.
 *  - `killLossFraction` %6: onaylı limitin iki katı; sahip kararı (25.12.2026). İki kademe ayrı kalır —
 *    %3'te yeni risk durur, %6'da motor HALT'a geçer ve yalnız operatör resetiyle kalkar.
 *  - `cashToleranceMinor` 100 cent: sahip kararı (25.12.2026). Opsiyon defteri kendi içinde tam eşitlik
 *    kullanır, fakat hisse defterinin nakdi ortalama fiyatlardan türetildiği için kuruş düzeyinde meşru
 *    yuvarlama olabilir; 1 USD bunu yutar ama en az bir hisselik gerçek fill farkını yakalar.
 *  - `maxMismatchMs` ve `maxEvidenceAgeMs` 5 dakika: `server/us/paper-orders.ts`'in bir tutarsızlığı
 *    gerçek saymadan önce beklediği mevcut pencereyle (`5 * 60_000`) aynıdır.
 *  - `maxWeightDrift` 1: sapma değerlendirilmez. Onaylı hedef ağırlık kaydı runtime'da yok, bu yüzden
 *    `targets` her havuzda null ve guard bunu "sapma değerlendirilmedi" olarak raporluyor. Değerin en
 *    gevşek geçerli değer olması, burada bir sapma limiti iddia edilmediğini açık eder.
 */
export const GUARD_LIMITS: GuardLimits = {
  maxEvidenceAgeMs: 5 * 60_000,
  dailyLossLatchFraction: 0.03,
  killLossFraction: 0.06,
  cashToleranceMinor: 100,
  maxWeightDrift: 1,
  maxMismatchMs: 5 * 60_000,
}

/**
 * BIST havuzunun limitleri. Zarar ve mutabakat eşikleri ABD ile aynıdır; **kanıt yaşı farklıdır** ve
 * bunun somut bir gerekçesi var.
 *
 * `GUARD_LIMITS` 5 dakikalık pencereyi `paper-orders.ts`'ten alır: Alpaca anlık görüntüsü karar anında
 * çekilir, saniyeler içinde tazedir. BIST ise öyle değil — fiyatlar 15 dakikalık mumlarla gelir
 * (`shared/portfolio.ts`'in onaylı `portfolioRefreshMs` sabiti) ve `server/portfolio/runtime.ts` son
 * mumun henüz gelmemiş olabileceğini açıkça ele alır ("Son 15 dakikalık mum bekleniyor", o durumda bir
 * önceki fiyatı kullanır). Yani en kötü hâlde geçerli bir mark bir tam mum eskidir.
 *
 * 5 dakikalık pencere BIST'e uygulansaydı her mark bayat sayılır, özkaynak hiç hesaplanamaz ve havuz
 * kalıcı olarak NO_NEW_RISK'te kalırdı — guard işini yapmış değil, işlevini kaybetmiş olurdu. Bu yüzden
 * pencere iki mum süresidir: bir mum beklemede olabilir, biri de gerçekten kullanılan mumdur.
 *
 * Her havuz kendi turunda değerlendirildiği için bu ayrım sözleşmeyi zorlamaz: `runGuardCycle` tek bir
 * limits kümesi alır ve ABD havuzu kendi turunda kendi penceresiyle değerlendirilmeye devam eder.
 */
export const BIST_GUARD_LIMITS: GuardLimits = {
  ...GUARD_LIMITS,
  maxEvidenceAgeMs: 2 * portfolioRefreshMs,
}

export const BIST_MODEL_POOL = 'bist-model'

export interface BistObservation {
  outcome: GuardCycleOutcome | null
  skipped?: string
}

/**
 * BIST model portföyünü gözlemler. Sözleşme BIST havuzunu bağımsız, TRY ve broker'sız sayar; bu
 * doğru, çünkü model portföy kâğıt üstünde uzlaşır ve hiçbir aracıya emir göndermez. Dolayısıyla
 * burada mutabakat yoktur (NOT_APPLICABLE) — guard'ın BIST'teki işi kill switch ve günlük zarar
 * latch'idir.
 *
 * Gün başı özkaynağı çağıranın verdiği **önceki seans kapanış değerlemesidir**. Bunun uydurma olmayan
 * tek doğru kaynak olmasının nedeni: model portföy haftalık uzlaşır, gün içi fiyat yolu yoktur ve
 * revizyon kararı kapanıştan sonra verilir. Önceki haftanın uzlaşmış değerini "gün başı" diye
 * kullanmak, bir haftanın zararını günlük zarar gibi etiketlemek olurdu; o yüzden yapılmaz.
 *
 * Eksik mark varsa çağıran null geçmelidir: kısmi bir değerleme özkaynak değildir ve guard bu durumda
 * zaten kapanır.
 */
export function observeBistModel(state: GuardState, input: {
  now: number
  tradingDay: string
  cashMajor: number
  positions: readonly { symbol: string; quantity: number }[]
  marks: Record<string, GuardMark>
  observedAt: string
  startOfDayMajor: number | null
}): BistObservation {
  const pool = bistModelPool(BIST_MODEL_POOL, {
    tradingDay: input.tradingDay,
    account: { cashMajor: input.cashMajor, positions: input.positions },
    marks: input.marks,
    cashObservedAt: input.observedAt,
    startOfDayMajor: input.startOfDayMajor,
    persisted: {
      dayOpenEquity: state.dayOpenEquity(BIST_MODEL_POOL, input.tradingDay),
      latch: state.latch(BIST_MODEL_POOL, input.tradingDay),
      mismatchSince: state.mismatchSince(BIST_MODEL_POOL),
    },
  })
  return { outcome: runGuardCycle(state, { now: input.now, pools: [pool], limits: BIST_GUARD_LIMITS }) }
}

export const US_OPTIONS_POOL = 'us-options'

/**
 * Opsiyon kagit defterini gozlemler.
 *
 * Ozkaynak defterin kendi rakamidir, ABD hissesindeki gibi broker'in degil: opsiyon kagit portfoyu
 * `server/us/option-portfolio.ts` icinde simule edilir, Alpaca hesabi onun karsiligi degildir. O modul
 * zaten kendi butunluk kontrolunu yapiyor ve eksik ya da bayat markta `equityUsd`'yi null birakiyor;
 * burada o kural tasiniyor, yeniden hesaplanmiyor.
 *
 * Gun basi ozkaynagi icin broker tarafinda karsilik yok (`last_equity` tum hesabi kapsar, yalniz
 * opsiyon defterini degil), bu yuzden gunun ilk dogrulanmis gozlemi seans acilis penceresinde
 * kaydedilir. Pencere kacirilirsa o gun icin gun basi bilinmez kalir ve havuz NO_NEW_RISK'te durur —
 * yanlis bir referans noktasi eksik olandan cok daha kotudur.
 */
export function observeUsOptions(state: GuardState, input: {
  now: number
  tradingDay: string
  view: UsOptionPortfolioView | null
  positions: readonly { symbol: string; quantity: number }[] | null
  openOrderIds: readonly string[]
  broker: UsOptionBrokerSnapshot | null
  /** Seans acilis ani; verilmezse gun basi gozlemi kaydedilmez. */
  sessionOpenMs?: number
  openWindowMs?: number
}): UsEquityObservation {
  const ledger = optionLedgerInput(input.view, input.positions, input.openOrderIds)
  if (!ledger) return { outcome: null, skipped: 'LEDGER_UNAVAILABLE' }

  // Gunun ilk dogrulanmis ozkaynagini bir kez kaydet; yalniz acilis penceresi icinde.
  if (input.sessionOpenMs !== undefined && input.openWindowMs !== undefined && ledger.equityMajor !== null) {
    const equityMinor = minorOf(ledger.equityMajor)
    if (equityMinor !== null) {
      recordDayOpenIfInWindow(state, {
        poolId: US_OPTIONS_POOL, day: input.tradingDay,
        equity: { minor: equityMinor, source: ledger.source, observedAt: ledger.observedAt },
        sessionOpenMs: input.sessionOpenMs, windowMs: input.openWindowMs,
      })
    }
  }

  const marks: Record<string, GuardMark> = {}
  for (const row of input.broker?.positions ?? []) {
    const quantity = row.quantity
    const value = row.marketValueUsd
    if (!row.symbol?.trim() || quantity === null || value === null || quantity === 0) continue
    const priceMinor = Math.round((value / quantity) * 100)
    if (!Number.isSafeInteger(priceMinor) || priceMinor <= 0) continue
    marks[row.symbol] = { priceMinor, observedAt: input.broker!.observedAt, source: 'alpaca-paper-option-marks' }
  }

  const pool = usPool(US_OPTIONS_POOL, ['US_OPTIONS'], {
    tradingDay: input.tradingDay,
    ledger,
    broker: alpacaOptionBroker(input.broker, ledger.cashMajor),
    marks,
    brokerStartOfDayMajor: null,
    persisted: {
      dayOpenEquity: state.dayOpenEquity(US_OPTIONS_POOL, input.tradingDay),
      latch: state.latch(US_OPTIONS_POOL, input.tradingDay),
      mismatchSince: state.mismatchSince(US_OPTIONS_POOL),
    },
  })
  return { outcome: runGuardCycle(state, { now: input.now, pools: [pool], limits: GUARD_LIMITS }) }
}
