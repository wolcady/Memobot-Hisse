/**
 * V6-UIX-001 Kontrol Merkezi sözleşmesinin gerçek runtime'dan doldurulması (V6-XPH-0032).
 *
 * `shared/control-center-contract.ts` neyin gösterilebileceğini tarif eder ama hiçbir değeri kendisi
 * okumaz; bu modül o değerleri runtime'ın zaten ürettiği yerlerden alır. Hiçbir skor, sayı veya
 * durum burada hesaplanmaz.
 *
 * Tek kural, risk havuzlarındakiyle aynı: bir alan ya gerçek bir gözlemden gelir ya da durumu
 * dürüstçe bildirilir. Sözleşmenin `assertNoPlaceholderForUnknownField` kuralı zaten AVAILABLE/EMPTY/
 * DEMO dışındaki her durumda sayısal alanın null olmasını şart koşuyor; burada o kurala karşı
 * çalışılmaz, onunla çalışılır. "Bilinmiyorsa sıfır yaz" hiçbir yerde yok.
 *
 * EMPTY ile UNKNOWN arasındaki fark bilinçlidir ve sözleşmenin kendi sözleriyle: EMPTY **doğrulanmış
 * bir sıfırdır**, tahmin değil. Tarama koştu ve hiç aday bulamadıysa EMPTY; tarama hiç koşmadıysa
 * UNKNOWN. İkisini birbirine karıştırmak, veri akmadığını "fırsat yok" diye göstermek olurdu.
 */

import type {
  ControlCenterEngine, ControlCenterSnapshot, EngineStatusView, FeedAgeView,
  MarketRegimeView, OpportunitySummaryView, PerformanceView, PnlView, PositionSummaryView, SessionView,
} from '../../shared/control-center-contract.ts'
import type { FieldState } from '../../shared/control-center-contract.ts'
import { fieldStateCarriesValue } from '../../shared/control-center-contract.ts'
import type { MonitorView } from '../../shared/monitor.ts'
import type { ModelPortfolioView } from '../../shared/model-portfolio.ts'
import type { UsOptionPortfolioView, UsPaperPortfolio } from '../../shared/us-market.ts'

/**
 * Sözleşmenin kuralı: AVAILABLE/EMPTY/DEMO dışındaki bir durumda hiçbir sayısal, metinsel veya
 * boolean alan değer taşıyamaz. Bunu her alanda tek tek hatırlamak yerine burada bir kez zorluyoruz;
 * unutulan bir alan, bilinmeyeni biliniyormuş gibi gösterirdi.
 */
const carries = fieldStateCarriesValue
function only<T>(state: FieldState, value: T): T | null { return carries(state) ? value : null }

/** Tarama durumundan bağlantı durumu. Hiçbiri "iyimser" eşlenmez: belirsiz her durum UNKNOWN'dır. */
export function bistConnectionState(status: MonitorView['status'] | null): FieldState {
  switch (status) {
    case 'READY': case 'PARTIAL': case 'SCANNING': return 'AVAILABLE'
    case 'CLOSED': return 'EMPTY'
    case 'WAITING': return 'LOADING'
    case 'SOURCE_REQUIRED': return 'DISABLED'
    case 'ACCESS_DENIED': case 'RATE_LIMITED': case 'SOURCE_UNAVAILABLE': case 'STORAGE_ERROR': return 'ERROR'
    default: return 'UNKNOWN'
  }
}

/**
 * Besleme yaşı durumu. Eşik çağırandan gelir; burada gizli bir sabit yoktur, çünkü her motorun
 * tazelik ölçeği farklıdır (BIST 15 dakikalık mum, Alpaca saniyelik).
 */
export function feedState(observedAt: string | null, now: number, staleAfterMs: number): FieldState {
  if (!observedAt) return 'UNKNOWN'
  const at = Date.parse(observedAt)
  if (!Number.isFinite(at)) return 'UNKNOWN'
  if (at > now) return 'ERROR'
  return now - at > staleAfterMs ? 'STALE' : 'AVAILABLE'
}

export interface ControlCenterSources {
  now: number
  /** BIST tarama görünümü; null => okunamadı. */
  monitor: MonitorView | null
  /** BIST model portföyü; null => okunamadı. */
  model: ModelPortfolioView | null
  /** Alpaca PAPER hesabı; null => yapılandırılmamış ya da okunamadı. */
  usPaper: UsPaperPortfolio | null
  /** Alpaca yapılandırılmış mı: null okumayı "devre dışı" ile "hata"dan ayırmak için gerekir. */
  usConfigured: boolean
  /** Opsiyon kâğıt defteri; null => okunamadı. */
  options: UsOptionPortfolioView | null
  bistStaleAfterMs: number
  usStaleAfterMs: number
}

function usState(configured: boolean, portfolio: UsPaperPortfolio | null): FieldState {
  if (!configured) return 'DISABLED'
  if (!portfolio) return 'UNKNOWN'
  return portfolio.account.blocked ? 'ERROR' : 'AVAILABLE'
}

function optionState(view: UsOptionPortfolioView | null): FieldState {
  if (!view) return 'UNKNOWN'
  switch (view.state) {
    case 'READY': return 'AVAILABLE'
    case 'NOT_STARTED': return 'EMPTY'
    case 'INCOMPLETE_VALUATION': return 'STALE'
    case 'INTEGRITY_ERROR': return 'ERROR'
    default: return 'UNKNOWN'
  }
}

function engineStatuses(s: ControlCenterSources): EngineStatusView[] {
  const bistConn = bistConnectionState(s.monitor?.status ?? null)
  const bistFeed = feedState(s.monitor?.lastScanAt ?? null, s.now, s.bistStaleAfterMs)
  const usConn = usState(s.usConfigured, s.usPaper)
  const usFeed = s.usPaper ? feedState(s.usPaper.account.session.at, s.now, s.usStaleAfterMs) : usConn === 'DISABLED' ? 'DISABLED' : 'UNKNOWN'
  const optConn = optionState(s.options)
  return [
    { engine: 'BIST', connectionState: bistConn, feedState: bistFeed,
      sessionState: s.monitor?.session ? 'AVAILABLE' : s.monitor ? 'EMPTY' : 'UNKNOWN',
      opportunityState: opportunityStateOf(s) },
    { engine: 'US_EQUITY', connectionState: usConn, feedState: usFeed,
      sessionState: s.usPaper ? 'AVAILABLE' : usConn === 'DISABLED' ? 'DISABLED' : 'UNKNOWN',
      opportunityState: usConn === 'AVAILABLE' ? 'UNKNOWN' : usConn },
    { engine: 'US_OPTIONS', connectionState: optConn, feedState: s.options ? feedState(s.options.observedAt, s.now, s.usStaleAfterMs) : 'UNKNOWN',
      sessionState: s.usPaper ? 'AVAILABLE' : 'UNKNOWN',
      opportunityState: optConn === 'AVAILABLE' ? 'UNKNOWN' : optConn },
  ]
}

/** Tarama hiç koşmadıysa UNKNOWN; koştu ve aday yoksa EMPTY. Bu ayrım bilinçli. */
function opportunityStateOf(s: ControlCenterSources): FieldState {
  if (!s.monitor || !s.monitor.lastScanAt) return 'UNKNOWN'
  const conn = bistConnectionState(s.monitor.status)
  if (conn === 'ERROR' || conn === 'LOADING') return conn
  return s.monitor.candidates.length > 0 ? 'AVAILABLE' : 'EMPTY'
}

function opportunities(s: ControlCenterSources): OpportunitySummaryView[] {
  const bist = opportunityStateOf(s)
  const ids = bist === 'AVAILABLE' ? (s.monitor?.candidates ?? []).map(c => c.symbol) : []
  const idle = (engine: ControlCenterEngine, state: FieldState): OpportunitySummaryView =>
    ({ engine, state, count: state === 'EMPTY' ? 0 : null, candidateIds: [] })
  return [
    { engine: 'BIST', state: bist, count: bist === 'AVAILABLE' ? ids.length : bist === 'EMPTY' ? 0 : null, candidateIds: ids },
    idle('US_EQUITY', usState(s.usConfigured, s.usPaper) === 'AVAILABLE' ? 'UNKNOWN' : usState(s.usConfigured, s.usPaper)),
    idle('US_OPTIONS', optionState(s.options) === 'AVAILABLE' ? 'UNKNOWN' : optionState(s.options)),
  ]
}

function positions(s: ControlCenterSources): PositionSummaryView[] {
  const rows: PositionSummaryView[] = []
  // BIST: model portföy kâğıt üstünde uzlaşır, bu yüzden sanal model defteri ve SIMULATED.
  const account = s.model?.account
  rows.push({
    engine: 'BIST', ledgerType: 'VIRTUAL_MODEL', tradeDataClass: 'SIMULATED',
    quantity: account ? account.positions.length : null,
    currency: only(account ? (account.positions.length ? 'AVAILABLE' : 'EMPTY') : 'UNKNOWN', 'TRY'), markAgeSeconds: null, partialCoverage: null,
    state: account ? (account.positions.length ? 'AVAILABLE' : 'EMPTY') : 'UNKNOWN',
  })
  const usAvailable = usState(s.usConfigured, s.usPaper)
  rows.push({
    engine: 'US_EQUITY', ledgerType: 'PAPER_BROKER_VERIFIED', tradeDataClass: 'PAPER',
    quantity: usAvailable === 'AVAILABLE' ? s.usPaper!.positions.length : null,
    currency: usAvailable === 'AVAILABLE' ? 'USD' : null, markAgeSeconds: null,
    // Kesilmiş liste ya da hesaptaki başka varlıklar kapsamı kısmi yapar; bu gizlenmez.
    partialCoverage: usAvailable === 'AVAILABLE' ? (s.usPaper!.orderLimitReached || s.usPaper!.hasOtherAssets) : null,
    state: usAvailable === 'AVAILABLE' ? (s.usPaper!.positions.length ? 'AVAILABLE' : 'EMPTY') : usAvailable,
  })
  const opt = optionState(s.options)
  rows.push({
    engine: 'US_OPTIONS', ledgerType: 'VIRTUAL_MODEL', tradeDataClass: 'SIMULATED',
    quantity: opt === 'AVAILABLE' ? s.options!.openCount : null,
    currency: opt === 'AVAILABLE' ? 'USD' : null, markAgeSeconds: null,
    partialCoverage: opt === 'AVAILABLE' ? s.options!.staleMarks > 0 || s.options!.unresolvedExpiries > 0 : null,
    state: opt === 'AVAILABLE' ? (s.options!.openCount ? 'AVAILABLE' : 'EMPTY') : opt,
  })
  return rows
}

function pnl(s: ControlCenterSources): PnlView[] {
  const opt = optionState(s.options)
  return [
    {
      engine: 'BIST', ledgerType: 'VIRTUAL_MODEL', tradeDataClass: 'SIMULATED',
      // Model portföy gerçekleşmiş/gerçekleşmemiş ayrımını bu görünümde vermiyor; uydurulmaz.
      // Model portföy gerçekleşmiş/gerçekleşmemiş ayrımını bu görünümde vermiyor, bu yüzden durum
      // UNKNOWN; o hâlde para birimi de taşınamaz.
      realized: null, unrealized: null, currency: null,
      fxAsOf: null, feeBasisDisclosed: true, state: 'UNKNOWN',
    },
    {
      engine: 'US_EQUITY', ledgerType: 'PAPER_BROKER_VERIFIED', tradeDataClass: 'PAPER',
      realized: null, unrealized: null, currency: null,
      fxAsOf: null, feeBasisDisclosed: true, state: 'UNKNOWN',
    },
    {
      engine: 'US_OPTIONS', ledgerType: 'VIRTUAL_MODEL', tradeDataClass: 'SIMULATED',
      realized: opt === 'AVAILABLE' ? s.options!.realizedPnlUsd : null,
      unrealized: opt === 'AVAILABLE' ? s.options!.unrealizedPnlUsd : null,
      currency: opt === 'AVAILABLE' ? 'USD' : null, fxAsOf: null,
      // Defter kendi ücret tabanını açıkça 0 olarak bildiriyor (feesUsd), yani taban beyan edilmiş.
      feeBasisDisclosed: true, state: opt,
    },
  ]
}

/**
 * Performans. Hiçbir motor için kazanç/kayıp sayımı bu görünümlerden türetilemiyor, bu yüzden
 * üçü de UNKNOWN ve sayılar null. Bir sayı uydurmaktansa bilinmediğini söylemek sözleşmenin
 * kendi kuralı; `denominatorDisclosed` false, çünkü payda gerçekten açıklanmış değil.
 */
function performance(): PerformanceView[] {
  return (['BIST', 'US_EQUITY', 'US_OPTIONS'] as ControlCenterEngine[]).map(engine => ({
    engine, period: 'DAILY', resultType: 'MODEL_VIRTUAL',
    winCount: null, lossCount: null, drawdown: null, denominatorDisclosed: false, state: 'UNKNOWN',
  }))
}

function feedAges(s: ControlCenterSources): FeedAgeView[] {
  const row = (engine: ControlCenterEngine, state: FieldState, source: string | null,
    observedAt: string | null, receivedAt: string | null, threshold: string): FeedAgeView => ({
    engine, state,
    source: only(state, source), observedAt: only(state, observedAt), receivedAt: only(state, receivedAt),
    staleThresholdSource: only(state, threshold), rightsClass: null,
  })
  const bist = feedState(s.monitor?.lastScanAt ?? null, s.now, s.bistStaleAfterMs)
  const us = s.usPaper ? feedState(s.usPaper.account.session.at, s.now, s.usStaleAfterMs) : usState(s.usConfigured, null)
  const opt = s.options ? feedState(s.options.observedAt, s.now, s.usStaleAfterMs) : 'UNKNOWN'
  return [
    row('BIST', bist, s.monitor?.source ?? null, s.monitor?.preparedThrough ?? null, s.monitor?.lastScanAt ?? null, 'monitor.pulse'),
    row('US_EQUITY', us, 'alpaca-paper', s.usPaper?.account.session.at ?? null, s.usPaper?.account.session.at ?? null, 'alpaca.clock'),
    row('US_OPTIONS', opt, 'option-paper-ledger', s.options?.observedAt ?? null, s.options?.observedAt ?? null, 'option-portfolio.observedAt'),
  ]
}

function sessions(s: ControlCenterSources): SessionView[] {
  return [
    { market: 'BIST', timezone: s.monitor?.session ? 'Europe/Istanbul' : null,
      isHoliday: s.monitor ? !s.monitor.session : null,
      isEarlyClose: s.monitor?.session?.halfDay ?? null,
      state: s.monitor ? 'AVAILABLE' : 'UNKNOWN' },
    { market: 'US', timezone: s.usPaper ? 'America/New_York' : null,
      // Alpaca saati açık/kapalı der; tatil mi yoksa seans dışı mı olduğunu ayırt etmez, o yüzden null.
      isHoliday: null, isEarlyClose: null,
      state: s.usPaper ? 'AVAILABLE' : usState(s.usConfigured, null) },
  ]
}

/** Rejim verisi runtime'da yok; sözleşme bunu UNKNOWN olarak raporluyor, uydurma etiket üretilmiyor. */
function marketRegimes(): MarketRegimeView[] {
  return (['BIST', 'US'] as const).map(market => ({
    market, regime: 'UNKNOWN', state: 'UNKNOWN', source: null, asOf: null,
    reason: 'Rejim sınıflandırması runtime tarafından henüz üretilmiyor.',
  }))
}

export function collectControlCenter(s: ControlCenterSources): Omit<ControlCenterSnapshot, 'generatedAt'> & { generatedAt: string } {
  return {
    generatedAt: new Date(s.now).toISOString(),
    marketRegimes: marketRegimes(),
    engineStatuses: engineStatuses(s),
    opportunities: opportunities(s),
    positions: positions(s),
    pnl: pnl(s),
    performance: performance(),
    feedAges: feedAges(s),
    sessions: sessions(s),
  }
}
