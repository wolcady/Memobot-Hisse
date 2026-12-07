import { supertrendId } from './strategy.ts'

export const modelsPath = '/api/bist/models'
export const modelVersion = 'bist-observation-1'
type ModelState = 'OBSERVATION' | 'SHADOW' | 'VALIDATION' | 'RESEARCH' | 'UNSUPPORTED'
export interface ModelDefinition { id: string; name: string; state: ModelState; source: string }
const rows: [string, ModelState, string][] = [
  ['Hareketli ortalama ve standart sapma', 'OBSERVATION', 'Kapanmış fiyat'],
  ['Getiri Z-skoru', 'OBSERVATION', 'Kapanmış fiyat'],
  ['Robust Z-skoru · MAD', 'OBSERVATION', 'Kapanmış hacim veya getiri'],
  ['Yüzdelik dilim', 'OBSERVATION', 'Kapanmış oynaklık serisi'],
  ['OLS regresyonu', 'OBSERVATION', 'Kapanmış fiyat'],
  ['Normalize eğim ve R²', 'OBSERVATION', 'Kapanmış fiyat'],
  ['Pearson korelasyonu', 'OBSERVATION', 'Ortak fiyat serisi veya doğrulanmış işlem yönü'],
  ['Spearman sıra korelasyonu', 'RESEARCH', 'Ortak fiyat serisi'],
  ['Gecikmeli çapraz korelasyon', 'RESEARCH', 'Zamanı hizalanmış çift'],
  ['Engle–Granger eşbütünleşme', 'RESEARCH', 'Ortak düzeltilmiş çift geçmişi'],
  ['ADF durağanlık testi', 'RESEARCH', 'Artık serisi'],
  ['AR(1) ve yarı ömür', 'RESEARCH', 'Durağanlığı sınanmış artık'],
  ['Tarihsel oynaklık', 'OBSERVATION', 'Kapanış getirileri'],
  ['EWMA oynaklığı', 'OBSERVATION', 'Kapanış getirileri'],
  ['Kovaryans matrisi', 'OBSERVATION', 'Ortak kapanış getirileri · Portföy'],
  ['Ledoit–Wolf kovaryansı', 'RESEARCH', 'Ortak fiyat serisi'],
  ['BIST 100 betası', 'OBSERVATION', 'Hisse ve BIST 100 · Portföy'],
  ['Piyasa rejimi', 'OBSERVATION', 'XU100 günlük kapanışları · MemoBot'],
  ['Koşullu başarı ve beklenti', 'VALIDATION', 'Kapanmış öneriler · strateji ve rejim'],
  ['Bayesçi daraltma', 'RESEARCH', 'Bağımsızlığı değerlendirilen kapanmış örnekler'],
  ['Wilson güven aralığı', 'VALIDATION', 'Kapanmış öneriler'],
  ['Lojistik olasılık kalibrasyonu', 'RESEARCH', 'Ayrı eğitim ve ileri dönem sonucu'],
  ['İzotonik olasılık kalibrasyonu', 'RESEARCH', 'Daha geniş ileri dönem örneklemi'],
  ['Kesitsel momentum sıralaması', 'SHADOW', 'Senkron BIST Tüm kapanışları'],
  ['Monte Carlo risk senaryoları', 'RESEARCH', 'Doğrulanmış risk ve tarih'],
  ['Blok bootstrap', 'RESEARCH', 'Örtüşme ve seans bağımlılığı kontrolü'],
  ['GARCH oynaklığı', 'RESEARCH', 'Düzeltilmiş yeterli geçmiş'],
  ['Gizli Markov rejimi', 'RESEARCH', 'Kronolojik eğitim ve doğrulama'],
  ['VAR', 'RESEARCH', 'Ortak durağan getiriler'],
  ['Granger öngörü testi', 'RESEARCH', 'Çoklu test düzeltmeli ortak seri'],
  ['Düzeltilmiş Sharpe oranı', 'RESEARCH', 'Arşivlenmiş deney matrisi'],
  ['Backtest aşırı uyum olasılığı', 'RESEARCH', 'Çoklu aday ve deney arşivi'],
  ['CUSUM değişim tespiti', 'RESEARCH', 'Doğrulanmış getiri rejimleri'],
  ['Mahalanobis aykırı değer', 'RESEARCH', 'Çok değişkenli ortak geçmiş'],
  ['Portföy risk katkısı', 'OBSERVATION', 'Gerçek kayıtlar ve ortak kapanışlar · Portföy'],
]
export const modelDefinitions: ModelDefinition[] = rows.map(([name, state, source], i) => ({
  id: 'SM' + String(i + 1).padStart(2, '0'), name, state, source,
}))

export const strategyModels = {
  S01: ['SM05','SM06','SM04','SM18'], S02: ['SM05','SM06','SM18','SM19'],
  S03: ['SM19','SM21'], S04: ['SM19','SM05','SM04'], S05: ['SM02','SM03','SM11','SM12'],
  S06: ['SM02','SM03','SM19'], S07: ['SM04','SM13','SM19'], S08: ['SM02','SM05'],
  S09: ['SM19','SM21'], S10: ['SM07','SM05','SM03'],
  S11: ['SM09','SM29','SM30','SM33'], S12: ['SM19','SM21'], S13: ['SM19','SM21'],
  S14: ['SM19','SM18','SM21'], S15: ['SM19','SM21'], S16: ['SM19','SM03'],
  'research.pairs_trading': ['SM05','SM10','SM11','SM12','SM02','SM15'],
  'bist.supertrend': ['SM04','SM05','SM06','SM13','SM14','SM18'],
  S18: ['SM18','SM02','SM14','SM19'], S19: ['SM24','SM13','SM15','SM17'],
} satisfies Record<string, string[]>

export const strategyModelNames: Record<string, string> = {
  S01:'AlphaTrend', S02:'EMA Trend', S03:'FVG', S04:'Donchian', S05:'Mean Reversion', S06:'VWAP', S07:'Squeeze',
  S08:'Funding ve OI', S09:'Previous Day', S10:'CVD', S11:'Lead-Lag', S12:'Fibonacci', S13:'Order Block',
  S14:'Supply & Demand', S15:'Support & Resistance', S16:'Smart Money', 'research.pairs_trading':'Pairs Trading', 'bist.supertrend':'SuperTrend', S18:'Momentum & Reversal',
  S19:'Cross-Sectional Momentum',
}
export const strategyIdentity = {
  S01: 'bist.alpha_trend', S02: 'bist.ema_breakout', S03: 'bist.fvg', S04: 'bist.donchian',
  S05: 'bist.mean_reversion', S06: 'bist.vwap_reclaim', S07: 'bist.volatility_squeeze',
  S08: 'crypto.funding_open_interest', S09: 'bist.previous_session', S10: 'bist.cvd',
  S11: 'crypto.lead_lag', S12: 'bist.fibonacci', S13: 'bist.order_block', S14: 'bist.supply_demand',
  S15: 'bist.support_resistance', S16: 'bist.smart_money', 'research.pairs_trading': 'research.pairs_trading',
  S18: 'research.momentum_reversal', S19: 'research.cross_sectional_momentum', 'bist.supertrend': 'bist.supertrend',
} as const satisfies Record<keyof typeof strategyModels, string>

const aliases: ReadonlyMap<string, keyof typeof strategyIdentity> = new Map([
  ...(Object.keys(strategyIdentity) as (keyof typeof strategyIdentity)[]).map(id => [id, id] as const),
  ...(Object.entries(strategyIdentity) as [keyof typeof strategyIdentity, string][]).map(([id, key]) => [key, id] as const),
  [supertrendId, 'bist.supertrend'],
  ['S16_SMART_MONEY_STRUCTURE_LIQUIDITY', 'S16'],
  ['S17_PAIRS_TRADING', 'research.pairs_trading'],
])

export const modelStrategyId = (id: string) => aliases.get(id) ?? id

// Bare S17 was reused by old views. Without an exact strategy identifier, it has no cohort.
export function canonicalStrategyId(id: string): string | null {
  const known = aliases.get(id)
  return known ? strategyIdentity[known] : null
}
export type ModelRole = 'TECHNICAL' | 'RISK' | 'VALIDATION' | 'RESEARCH'
type ModelLinkRule = {
  role: ModelRole
  family: string
  sampleMinimum: number | null
  window: string
  frames: readonly string[]
  direction: 'SETUP_DEPENDENT' | 'NONE'
  maximumPoints: number
}

const linkRule = (role: ModelRole, family: string, window: string, sampleMinimum: number | null,
  frames: readonly string[] = ['1d', '1w']): ModelLinkRule => ({
  role, family, window, sampleMinimum, frames,
  direction: role === 'TECHNICAL' ? 'SETUP_DEPENDENT' : 'NONE',
  maximumPoints: 0,
})

const methodRules: Record<string, ModelLinkRule> = {
  SM01: linkRule('TECHNICAL', 'TREND', '20 kapanmış mum', 20),
  SM02: linkRule('TECHNICAL', 'DEVIATION', '20 önceki gözlem', 20, ['15m', '1d', '1w']),
  SM03: linkRule('TECHNICAL', 'DEVIATION', '20 önceki gözlem', 20, ['15m', '1d', '1w']),
  SM04: linkRule('TECHNICAL', 'VOLATILITY', '20 mum oynaklığı; en az 40 getiri', 20),
  SM05: linkRule('TECHNICAL', 'TREND', '20 kapanmış mum', 20),
  SM06: linkRule('TECHNICAL', 'TREND', '20 kapanmış mum', 20),
  SM07: linkRule('RISK', 'DEPENDENCE', '20 hizalanmış gözlem', 20, ['15m', '1d']),
  SM08: linkRule('RESEARCH', 'DEPENDENCE', 'Hizalı getiriler', null),
  SM09: linkRule('RESEARCH', 'LAG', 'Hizalı seri; eğitim penceresi seçilecek', null),
  SM10: linkRule('RESEARCH', 'PAIR_STABILITY', 'Ortak düzeltilmiş geçmiş', null),
  SM11: linkRule('RESEARCH', 'PAIR_STABILITY', 'Artık serisi; gecikme seçilecek', null),
  SM12: linkRule('RESEARCH', 'PAIR_STABILITY', 'Durağan artık serisi', null),
  SM13: linkRule('TECHNICAL', 'VOLATILITY', '20 kapanış getirisi', 20),
  SM14: linkRule('TECHNICAL', 'VOLATILITY', '20 kapanış getirisi', 20),
  SM15: linkRule('RISK', 'PORTFOLIO_DEPENDENCE', 'Ortak kapanış getirileri', null),
  SM16: linkRule('RESEARCH', 'PORTFOLIO_DEPENDENCE', 'Ortak kapanış getirileri', null),
  SM17: linkRule('RISK', 'BENCHMARK_EXPOSURE', 'Ortak hisse ve endeks getirileri', null),
  SM18: linkRule('TECHNICAL', 'MARKET_CONTEXT', 'Mevcut XU100 rejimi', 1, ['1d']),
  SM19: linkRule('VALIDATION', 'OUTCOMES', 'Karar tarihinde gözlenmiş kapanışlar', null),
  SM20: linkRule('RESEARCH', 'OUTCOMES', 'Kapanmış kurulumlar', null),
  SM21: linkRule('VALIDATION', 'OUTCOMES', 'Kapanmış kurulumlar', null),
  SM22: linkRule('RESEARCH', 'CALIBRATION', 'Zamanı ayrılmış eğitim ve test', null),
  SM23: linkRule('RESEARCH', 'CALIBRATION', 'Zamanı ayrılmış eğitim ve test', null),
  SM24: linkRule('TECHNICAL', 'RELATIVE_STRENGTH', 'Aynı kesitte BIST Tüm', null, ['1d']),
  SM25: linkRule('RESEARCH', 'PORTFOLIO_RISK', 'Gözlenen getiri ve işlem senaryoları', null),
  SM26: linkRule('RESEARCH', 'OUTCOMES', 'Seans blokları', null),
  SM27: linkRule('RESEARCH', 'VOLATILITY', 'Düzeltilmiş kapanış getirileri', null),
  SM28: linkRule('RESEARCH', 'MARKET_CONTEXT', 'Kronolojik rejim eğitimi', null),
  SM29: linkRule('RESEARCH', 'LAG', 'Ortak durağan getiriler', null),
  SM30: linkRule('RESEARCH', 'LAG', 'Ortak durağan getiriler', null),
  SM31: linkRule('RESEARCH', 'EXPERIMENT_AUDIT', 'Sürümlü deney matrisi', null),
  SM32: linkRule('RESEARCH', 'EXPERIMENT_AUDIT', 'Sürümlü deney matrisi', null),
  SM33: linkRule('RESEARCH', 'DRIFT', 'Kronolojik getiri dizisi', null),
  SM34: linkRule('RESEARCH', 'DATA_QUALITY', 'Eş zamanlı özellikler', null),
  SM35: linkRule('RISK', 'PORTFOLIO_RISK', 'Ortak kapanış ve ağırlıklar', null),
}

const sharedLinks = {
  'bist.market_observation': ['SM01', 'SM02', 'SM03', 'SM04', 'SM05', 'SM06', 'SM13', 'SM14', 'SM18'],
  'portfolio.risk': ['SM07', 'SM15', 'SM16', 'SM17', 'SM25', 'SM27', 'SM35'],
  'research.prediction_quality': ['SM08', 'SM19', 'SM20', 'SM21', 'SM22', 'SM23', 'SM26'],
  'research.backtest_validation': ['SM26', 'SM31', 'SM32'],
  'research.market_regime': ['SM18', 'SM28', 'SM33'],
  'research.cross_sectional_momentum': ['SM24', 'SM13', 'SM15', 'SM17'],
  'research.input_quality': ['SM34'],
}

export const modelLinkCatalog = Object.entries({
  ...Object.fromEntries(Object.entries(strategyModels).map(([id, models]) => [canonicalStrategyId(id)!, models])),
  ...sharedLinks,
}).flatMap(([strategyKey, models]) => models.map(model => ({
  ...methodRules[model],
  model, strategyKey, scope: 'ALL_VERSIONS' as const,
})))

export interface ModelObservation { id: string; metric: string; value: number | string; sample: number }
export interface ModelLibraryView {
  strategyPeriods?: import('./signal-journal.ts').StrategyJournalRow[]
  roleEvidence?: {
    model: string
    strategyKey: string
    role: ModelRole
    closedSamples: number | null
    status: 'APPROVED_TECHNICAL' | 'NEEDS_TECHNICAL_EVIDENCE' | 'RISK_MEASUREMENT' | 'VALIDATION' | 'RESEARCH'
  }[]
  qualifiedLinks?: { model: string; strategyKey: string; strategyVersion: string; version: string;
    validationCount: number; maximumPoints: number; approvedAt: string }[]
  day: string | null
  symbol: string | null
  observed: ModelObservation[]
  performance: { strategy: string; sample: number; winRate: number | null; low: number | null; high: number | null; expectancyR: number | null }[]
}
