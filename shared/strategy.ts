import type { BistAgentStatus, BistInstrument, BistMarketSnapshot, BistUniverse, DecisionFrame, QualityStatus } from './bist.ts'

export const strategyPath = '/api/bist/strategies'
export const supertrendId = 'S17_SUPERTREND'
export const supertrendPath = `${strategyPath}/supertrend`
export const strategyVersionPath = `${strategyPath}/version`
export const versionedStrategies = { S01: ['V1', 'V2'], S02: ['V1', 'V2'] } as const
export type VersionedStrategyId = keyof typeof versionedStrategies
export type StrategyVersion = typeof versionedStrategies[VersionedStrategyId][number]
export type StrategyVersions = Partial<Record<VersionedStrategyId, StrategyVersion>>

export function isVersionedStrategy(id: unknown): id is VersionedStrategyId {
  return typeof id === 'string' && Object.hasOwn(versionedStrategies, id)
}
export type AnalysisFrame = '15m' | '30m' | '1h' | '4h' | '1d' | '1w'

export const frameLabels: Record<AnalysisFrame | '1m', string> = {
  '1m': '1 dakika', '15m': '15 dakika', '30m': '30 dakika', '1h': '1 saat', '4h': '4 saat', '1d': 'Günlük', '1w': 'Haftalık',
}

export const strategies = [
  { id: 'S01', name: 'AlphaTrend', frame: '1h', eod: true, detail: 'ATR-SMA, MFI ve iki mum gecikmeli AlphaTrend kesişimi.' },
  { id: 'S02', name: 'EMA Trend Kırılımı', frame: '15m', eod: true, detail: 'EMA20 kesişimi, EMA50/EMA200 trendi ve tek long kurulumu.' },
  { id: 'S03', name: 'Swing Imbalance / FVG', frame: '4h', structure: true, detail: 'Üç mumlu boşluk, EMA200 eğimi ve ilk dönüş teyidi.' },
  { id: 'S04', name: 'Donchian Kanal Kırılımı', frame: '1h', eod: true, detail: 'Sinyal mumu hariç 20 mumluk kanal, ATR tamponu ve R hedefi.' },
  { id: 'S05', name: 'Yatay Piyasa Ortalamaya Dönüş', frame: '15m', higher: '1h', detail: 'Saatlik ADX, Bollinger içine dönüş ve RSI toparlanması.' },
  { id: 'S06', name: 'Günlük VWAP Geri Kazanımı', frame: '15m', detail: 'Seans açılışında sıfırlanan hacim ağırlıklı fiyatın geri kazanımı.' },
  { id: 'S07', name: 'Volatilite Sıkışması ve Açılımı', frame: '15m', detail: 'Bollinger genişliği yüzdeliği ve hacim teyitli açılım.' },
  { id: 'S08', name: 'Funding ve Açık Pozisyon Aşırılığı Dönüşü', frame: '1h', detail: 'Binance perpetual funding dağılımı, açık pozisyon çözülmesi ve kapanış teyidi.', unavailable: 'BIST spot pay verisi Binance perpetual funding ve açık pozisyon verisi içermez.' },
  { id: 'S09', name: 'Önceki Gün Seviyesi Kırılım Başarısızlığı', frame: '15m', detail: 'Önceki işlem seansı uçları, süpürme ve kapanış teyidi.' },
  { id: 'S10', name: 'CVD Uyumsuzluğu ve Fiyat Teyidi', frame: '15m', detail: 'Doğrulanmış agresif işlem yönü, onaylı fiyat ve CVD pivotları, fiyat teyidi.' },
  { id: 'S11', name: 'Cross-Crypto Lead-Lag Momentum', frame: '1m', detail: 'Binance USDⓈ-M USDT perpetual, point-in-time 100 sembol, Adaptive LASSO ve 10 dakikalık yeniden dengeleme.', unavailable: 'Bu 1 dakikalık strateji Binance USDT perpetual evrenine özgüdür. BIST paylarına uygulanmaz.' },
  { id: 'S12', name: 'Fibonacci Trend Geri Çekilmesi', frame: '4h', eod: true, detail: 'Onaylı 3/3 swing pivotları, EMA trendi ve %50 seviye teyidi.' },
  { id: 'S13', name: 'Order Block BOS Retest', frame: '1h', higher: '4h', structure: true, detail: 'Onaylı pivot kırılımı, son karşıt mum ve tüketilebilir ilk retest.' },
  { id: 'S14', name: 'Supply & Demand Retest', frame: '15m', higher: '4h', structure: true, detail: 'Dört saatlik base ve displacement, 15 dakikalık ilk retest.' },
  { id: 'S15', name: 'Pivot Destek/Direnç Kırılımı ve Retest', frame: '15m', higher: '4h', structure: true, disabled: true, detail: 'Onaylı pivot kümeleri, gövdeli kırılım, ilk retest ve yapısal mesafe.' },
  { id: 'S16_SMART_MONEY_STRUCTURE_LIQUIDITY', name: 'Smart Money Structure & Liquidity', frame: '15m', higher: '1h', structure: true, detail: 'Üst yapı yönü, likidite süpürmesi, MSS ve FVG/OB ilk retesti.' },
  { id: supertrendId, name: 'SuperTrend', frame: '15m', higher: '1h', disabled: true, detail: 'ATR bant dönüşü, beş bileşenli sinyal puanı ve risk vetoları.' },
] as const satisfies readonly StrategyDefinition[]

export interface StrategyDefinition {
  id: string
  name: string
  frame: AnalysisFrame | '1m'
  detail: string
  higher?: AnalysisFrame
  eod?: boolean
  structure?: boolean
  disabled?: boolean
  unavailable?: string
  auxiliary?: boolean
}

export const strategyCatalog: readonly StrategyDefinition[] = strategies
export type StrategyId = typeof strategies[number]['id']
export const bistSwingProfile = 'BIST_SWING' as const

const swingDefaults: Partial<Record<StrategyId, Partial<Pick<StrategyDefinition, 'frame' | 'higher' | 'detail' | 'auxiliary'>>>> = {
  [supertrendId]: { frame: '1d', higher: '1w', detail: 'Günlük SuperTrend dönüşü ve haftalık yön uyumu. Açıldığında BIST Tüm otomatik taramasına katılır.' },
  S01: { frame: '1d', detail: 'Günlük ATR21 ve MFI21 ile AlphaTrend kesişimi. Haftalık seçim 10 mum kullanır.' },
  S02: { frame: '1d', detail: 'Günlük EMA20 geri kazanımı ve EMA50/200 trendi. Haftalık seçim EMA4/10/40 kullanır.' },
  S03: { frame: '1d', detail: 'Günlük üç mumluk FVG, EMA200 yönü ve 30 seans içinde ilk retest.' },
  S04: { frame: '1d', detail: 'Sinyal mumu hariç 55 günlük veya 20 haftalık Donchian kanalının kapanışla kırılımı.' },
  S05: { frame: '1d', higher: '1w', detail: 'Haftalık ADX ile yatay piyasa seçimi ve gün sonunda Bollinger bandına RSI14 teyidiyle dönüş.' },
  S06: { auxiliary: true },
  S07: { frame: '1d', detail: 'Günlük Bollinger sıkışmasının hacim teyidiyle açılması.' },
  S09: { auxiliary: true },
  S10: { auxiliary: true },
  S12: { frame: '1d', detail: 'Günlük veya haftalık onaylı swing ve trend yönünde %50 geri çekilme teyidi.' },
  S13: { frame: '1d', higher: '1w', detail: 'Haftalık EMA10/40 trendinde günlük yapı kırılımı ve 30 seans içinde ilk retest.' },
  S14: { frame: '1d', higher: '1w', detail: 'Haftalık arz ve talep bölgesini ilk test eden günlük kapanış. Stop için ATR tamponu.' },
  S15: { frame: '1d', higher: '1w', detail: 'Haftalık pivot kümesinin günlük kapanışla kırılımı ve ilk retest. İsteğe bağlı.' },
  S16_SMART_MONEY_STRUCTURE_LIQUIDITY: { frame: '1d', higher: '1w',
    detail: 'Haftalık yapı yönünde günlük likidite süpürmesi, MSS ve ilk bölge retesti.' },
}

export const bistSwingStrategies: readonly (StrategyDefinition & { id: StrategyId })[] = strategies.map((item) =>
  ({ ...item, ...swingDefaults[item.id] }))
export const structureNotice = 'S03, S13, S14, S15 ve S16 aynı fiyat yapısını kullanabilir. Bu değerlendirmeler bağımsız teyit olarak toplanmaz.'

export const strategyParameters = {
  donchianStopAtr: { value: 0.25, min: 0, max: 10, step: 0.05, label: 'S04 · Stop ATR tamponu' },
  donchianTargetR: { value: 2, min: 0.1, max: 20, step: 0.1, label: 'S04 · Hedef R' },
  reversionLowRsi: { value: 30, min: 1, max: 49, step: 1, label: 'S05 · Düşük RSI' },
  reversionHighRsi: { value: 70, min: 51, max: 99, step: 1, label: 'S05 · Yüksek RSI' },
  reversionStopAtr: { value: 1.5, min: 0.05, max: 10, step: 0.05, label: 'S05 · Stop ATR katsayısı' },
  squeezePercentile: { value: 0.2, min: 0.01, max: 0.5, step: 0.01, label: 'S07 · Genişlik yüzdeliği (oran)' },
  squeezeVolumeRatio: { value: 1.5, min: 1, max: 8, step: 0.1, label: 'S07 · Hacim teyit oranı' },
  squeezeStopAtr: { value: 1.5, min: 0.05, max: 10, step: 0.05, label: 'S07 · Stop ATR katsayısı' },
  sweepStopAtr: { value: 0.25, min: 0, max: 10, step: 0.05, label: 'S09 · Süpürme ATR tamponu' },
  sweepConfirmBars: { value: 1, min: 1, max: 8, step: 1, integer: true, label: 'S09 · Teyit için kapanmış mum sayısı' },
  cvdPivotBars: { value: 3, min: 1, max: 10, step: 1, integer: true, label: 'S10 · CVD pivot sol/sağ mum sayısı' },
  cvdStopAtr: { value: 0.25, min: 0, max: 10, step: 0.05, label: 'S10 · Swing ATR tamponu' },
  blockStopAtr: { value: 0.1, min: 0.01, max: 10, step: 0.01, label: 'S13 · Yapısal ATR tamponu' },
  supplyPivotBars: { value: 3, min: 1, max: 10, step: 1, integer: true, label: 'S14 · BOS pivot sol/sağ mum sayısı' },
} as const

export type StrategyParameters = Record<keyof typeof strategyParameters, number>

export const bistSwingStrategyParameters = {
  ...strategyParameters,
  donchianStopAtr: { ...strategyParameters.donchianStopAtr, value: 0.5 },
  reversionStopAtr: { ...strategyParameters.reversionStopAtr, value: 2 },
  squeezeStopAtr: { ...strategyParameters.squeezeStopAtr, value: 2 },
  blockStopAtr: { ...strategyParameters.blockStopAtr, value: 0.25 },
}

export interface StrategySelection {
  enabled: StrategyId[]
  eodFrames: Partial<Record<StrategyId, '1d' | '1w'>>
  parameters: StrategyParameters
  holding: boolean
}

export function initialStrategySelection(): StrategySelection {
  return {
    enabled: strategies.filter((item) => !('disabled' in item) && !('unavailable' in item)).map(({ id }) => id),
    eodFrames: {},
    parameters: Object.fromEntries(Object.entries(strategyParameters).map(([key, item]) => [key, item.value])) as StrategyParameters,
    holding: false,
  }
}

export function initialBistSwingSelection(): StrategySelection {
  return {
    ...initialStrategySelection(),
    parameters: Object.fromEntries(Object.entries(bistSwingStrategyParameters)
      .map(([key, item]) => [key, item.value])) as StrategyParameters,
  }
}

export type DecisionStatus = 'READY' | 'DATA_UNAVAILABLE' | 'INSUFFICIENT_HISTORY' | 'NOT_APPLICABLE' | 'DISABLED'
export type Recommendation = 'AL' | 'SAT/ÇIKIŞ' | 'BEKLE' | 'VERİ YETERSİZ' | 'UYGULANAMAZ'

export interface StrategyCondition {
  label: string
  passed: boolean
}

export interface TechnicalLevels {
  entry?: number
  entryTiming?: 'NEXT_OPEN'
  invalidation?: number
  stop?: number
  target?: number
}

export interface EvaluationInput {
  frame: AnalysisFrame
  count: number
  from: string | null
  through: string | null
  asOf: string | null
  receivedAt: string | null
  delaySeconds: number | null
}

export interface StrategyDecision {
  version?: StrategyVersion
  observations?: import('./models.ts').ModelObservation[]
  id: StrategyId
  name: string
  symbol: string
  frame: AnalysisFrame | '1m'
  status: DecisionStatus
  recommendation: Recommendation
  decisionAt: string
  candleClosedAt: string | null
  asOf: string | null
  provider: string | null
  delaySeconds: number | null
  sourceQuality: QualityStatus
  sourceReasons: BistAgentStatus['reasons']
  inputs: EvaluationInput[]
  indicators: Record<string, string | number | null>
  parameters: Record<string, number | string>
  conditions: StrategyCondition[]
  levels: TechnicalLevels
  explanation: string
  refusal: string | null
  evidenceGroup?: 'PRICE_STRUCTURE'
}

export interface TechnicalScope {
  universe: BistUniverse
  watchlist: string[]
}

export interface TechnicalRun {
  id: string
  symbol: string
  decidedAt: string
  recordedAt?: string
  ruleVersion: string
  scope: TechnicalScope
  selection: StrategySelection
  decisions: StrategyDecision[]
  technical_score?: number
  technical_reason?: string
  technical_direction?: Extract<Recommendation, 'AL' | 'SAT/ÇIKIŞ' | 'BEKLE'>
  technical_frame?: DecisionFrame
  market_snapshots?: Record<DecisionFrame, BistMarketSnapshot>
}

export interface TechnicalRunSummary {
  id: string
  decidedAt: string
}

export interface StrategyPageData {
  symbols: BistInstrument[]
  data: BistAgentStatus
  availableFrames: AnalysisFrame[]
  selection: StrategySelection
  run: TechnicalRun | null
  history: TechnicalRunSummary[]
  canRecord: boolean
}
