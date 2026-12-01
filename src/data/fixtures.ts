import type { Agent, AgentEvent, FundamentalData, Notification, Stock, TechnicalData, Tone } from './types'

export const DEMO_TIME = '2026-11-25T18:05:00+03:00'
export const INITIAL_SCAN_TIME = '2026-11-25T18:09:00+03:00'
export const DEMO_DATE = '2026-11-25'
export const STALE_TIME = '2026-11-23T17:45:00+03:00'

function zone(price: number, bottom: number, top: number) {
  return { low: +(price * bottom).toFixed(2), high: +(price * top).toFixed(2) }
}

function tech(
  price: number,
  rsi: number,
  trend: TechnicalData['trend'],
  volumeRatio: number,
  liquidity: number,
  atrPercent: number,
  emaFactors: [number, number, number],
  scale = 1,
): TechnicalData {
  const [short, medium, long] = emaFactors
  return {
    ema: { 20: +(price * short).toFixed(2), 50: +(price * medium).toFixed(2), 200: +(price * long).toFixed(2) },
    rsi,
    trend,
    volumeRatio,
    liquidity,
    atrPercent,
    support: zone(price, 1 - 0.052 * scale, 1 - 0.036 * scale),
    resistance: zone(price, 1 + 0.036 * scale, 1 + 0.054 * scale),
  }
}

function company(
  revenueGrowth: number, netGrowth: number, roe: number, debtEquity: number, pe: number,
  pb: number, cashFlow: number, netProfit: number, operatingProfit: number,
): FundamentalData {
  return {
    kind: 'company', revenueGrowth, netGrowth, roe, debtEquity, pe, pb, cashFlow, netProfit, operatingProfit,
    equityGrowth: Math.round(revenueGrowth * 0.6 + netGrowth * 0.2),
    operatingGrowth: Math.round(revenueGrowth * 0.5 + netGrowth * 0.4),
    reportDate: '2026-11-06',
  }
}

function bank(netGrowth: number, roe: number, pe: number, pb: number, capitalAdequacy: number, npl: number): FundamentalData {
  return {
    kind: 'financial', netGrowth, roe, pe, pb, capitalAdequacy, nonPerformingLoans: npl,
    netProfit: netGrowth * 400 + 2400, equityGrowth: netGrowth + 8, reportDate: '2026-10-30',
  }
}

type StockFixture = {
  symbol: string
  name: string
  sector: string
  price: number
  daily: number
  weekly: number
  rsi: number
  weeklyRsi: number
  relativeVolume: number
  liquidity: number
  atr: number
  emaFactors: [number, number, number]
  fundamentals: FundamentalData
  confidence?: Stock['confidence']
  membership?: Stock['membership']
  tone: Tone
  news?: Stock['news']
  newCandidate?: boolean
}

function makeStock(fixture: StockFixture): Stock {
  const {
    symbol, name, sector, price, daily, weekly, rsi, weeklyRsi, relativeVolume, liquidity,
    atr, emaFactors, fundamentals, confidence = 'high', membership = 'bist30', tone, news, newCandidate,
  } = fixture
  const trend = (delta: number): TechnicalData['trend'] => delta > 0.65 ? 'up' : delta < -0.65 ? 'down' : 'flat'
  const weeklyEma: [number, number, number] = [
    emaFactors[0] - weekly * 0.002, emaFactors[1] - weekly * 0.0015, emaFactors[2] - weekly * 0.001,
  ]
  return {
    symbol, name, sector, price, changes: { daily, weekly }, fundamentals, confidence, membership, tone, news,
    firstQualifiedOn: newCandidate ? DEMO_DATE : undefined,
    technical: {
      daily: tech(price, rsi, trend(daily), relativeVolume, liquidity, atr, emaFactors),
      weekly: tech(price, weeklyRsi, trend(weekly), +(relativeVolume * (1 + weekly * 0.035)).toFixed(2), liquidity, +(atr * 1.48).toFixed(2), weeklyEma, 1.5),
    },
  }
}

export const stocks: Stock[] = [
  makeStock({
    symbol: 'THYAO', name: 'Türk Hava Yolları', sector: 'Havacılık', price: 305.75, daily: 2.45, weekly: 5.32,
    rsi: 58, weeklyRsi: 62, relativeVolume: 1.63, liquidity: 4230, atr: 2.9, emaFactors: [0.965, 0.937, 0.905],
    fundamentals: company(23, 18, 22, 0.58, 7.1, 1.7, 7600, 10240, 8550), tone: 'red', newCandidate: true,
    news: {
      title: 'Yolcu ve trafik sonuçları açıklandı', source: 'Demo KAP', at: '2026-11-25T17:42:00+03:00',
      type: 'disclosure', effect: 'positive',
    },
  }),
  makeStock({
    symbol: 'ASELS', name: 'Aselsan', sector: 'Savunma Sanayii', price: 122.60, daily: 1.85, weekly: 4.20,
    rsi: 63, weeklyRsi: 64, relativeVolume: 1.46, liquidity: 2784, atr: 3.1, emaFactors: [0.977, 0.948, 0.912],
    fundamentals: company(28, 24, 17, 0.35, 22.4, 3.1, 4300, 3750, 5200), tone: 'blue', newCandidate: true,
    news: {
      title: 'Yeni iş ilişkisi bildirimi yayımlandı', source: 'Demo KAP', at: '2026-11-25T15:20:00+03:00',
      type: 'disclosure', effect: 'positive',
    },
  }),
  makeStock({
    symbol: 'TUPRS', name: 'Tüpraş', sector: 'Enerji', price: 164.25, daily: 1.23, weekly: 3.61,
    rsi: 59, weeklyRsi: 57, relativeVolume: 1.24, liquidity: 1930, atr: 2.65, emaFactors: [0.974, 0.959, 0.938],
    fundamentals: company(11, 14, 19, 0.20, 11.8, 2.0, 5800, 6120, 7100), tone: 'orange',
    news: {
      title: 'Kâr payı dağıtım takvimi açıklandı', source: 'Demo KAP', at: '2026-11-24T16:48:00+03:00',
      type: 'capital', effect: 'neutral',
    },
  }),
  makeStock({
    symbol: 'BIMAS', name: 'BİM Mağazalar', sector: 'Perakende', price: 518.50, daily: 0.84, weekly: 2.16,
    rsi: 64, weeklyRsi: 59, relativeVolume: 1.08, liquidity: 910, atr: 1.9, emaFactors: [0.984, 0.965, 0.916],
    fundamentals: company(16, 11, 14, 0.34, 19.1, 2.6, 2700, 3150, 4050), tone: 'red',
    news: {
      title: 'Üçüncü çeyrek finansal raporu yayımlandı', source: 'Demo KAP', at: '2026-11-06T18:22:00+03:00',
      type: 'report', effect: 'neutral',
    },
  }),
  makeStock({
    symbol: 'GARAN', name: 'Garanti BBVA', sector: 'Bankacılık', price: 130.40, daily: -0.62, weekly: 1.48,
    rsi: 52, weeklyRsi: 56, relativeVolume: 1.19, liquidity: 1915, atr: 3.2, emaFactors: [1.011, 0.967, 0.922],
    fundamentals: bank(17, 24, 6.4, 1.25, 16.8, 2.3), tone: 'green',
  }),
  makeStock({
    symbol: 'SISE', name: 'Şişecam', sector: 'Cam ve Kimya', price: 43.22, daily: -1.42, weekly: -2.67,
    rsi: 37, weeklyRsi: 41, relativeVolume: 0.82, liquidity: 487, atr: 5.6, emaFactors: [1.028, 1.045, 1.09],
    fundamentals: company(-4, -26, 6, 1.03, 23.5, 0.9, -830, 570, 510), tone: 'teal', confidence: 'medium',
    news: {
      title: 'Cam sektöründe talep beklentileri güncellendi', source: 'Demo haber', at: '2026-11-25T12:20:00+03:00',
      type: 'news', effect: 'unclear',
    },
  }),
  makeStock({
    symbol: 'KCHOL', name: 'Koç Holding', sector: 'Holding', price: 179.20, daily: 0.71, weekly: 1.69,
    rsi: 54, weeklyRsi: 57, relativeVolume: 1.15, liquidity: 1090, atr: 4.1, emaFactors: [0.982, 0.961, 0.95],
    fundamentals: company(15, 9, 14, 0.52, 14.6, 1.5, 2450, 2900, 3120), tone: 'purple', confidence: 'medium',
  }),
  makeStock({
    symbol: 'AKBNK', name: 'Akbank', sector: 'Bankacılık', price: 62.18, daily: -0.87, weekly: 0.66,
    rsi: 48, weeklyRsi: 53, relativeVolume: 0.97, liquidity: 1750, atr: 3.5, emaFactors: [1.013, 1.002, 0.963],
    fundamentals: bank(10, 18, 7.3, 1.17, 15.2, 2.9), tone: 'red', confidence: 'medium',
  }),
  makeStock({
    symbol: 'EREGL', name: 'Ereğli Demir Çelik', sector: 'Metal Ana Sanayi', price: 24.74, daily: -1.24, weekly: -3.70,
    rsi: 34, weeklyRsi: 38, relativeVolume: 0.72, liquidity: 340, atr: 5.2, emaFactors: [1.017, 1.048, 1.089],
    fundamentals: company(-7, -32, 4, 1.17, 0, 0.85, -185, -420, -108), tone: 'muted', confidence: 'low',
    news: {
      title: 'Örnek sektör görünümünde marj baskısı', source: 'Demo haber', at: '2026-11-24T11:05:00+03:00',
      type: 'news', effect: 'negative',
    },
  }),
  makeStock({
    symbol: 'FROTO', name: 'Ford Otosan', sector: 'Otomotiv', price: 104.50, daily: 1.04, weekly: 3.10,
    rsi: 55, weeklyRsi: 61, relativeVolume: 1.25, liquidity: 722, atr: 4.35, emaFactors: [0.981, 0.958, 0.914],
    fundamentals: company(19, 13, 19, 0.66, 16.4, 3.0, 1770, 2120, 2840), tone: 'blue', confidence: 'medium', newCandidate: true,
  }),
  makeStock({
    symbol: 'ENKAI', name: 'Enka İnşaat', sector: 'İnşaat', price: 59.93, daily: 0.31, weekly: 1.05,
    rsi: 49, weeklyRsi: 54, relativeVolume: 0.91, liquidity: 296, atr: 3.8, emaFactors: [0.994, 0.972, 0.961],
    fundamentals: company(12, 5, 11, 0.18, 17.7, 1.3, 1090, 850, 1010), tone: 'teal',
  }),
  makeStock({
    symbol: 'MAVI', name: 'Mavi Giyim', sector: 'Tekstil ve Perakende', price: 42.70, daily: 0.16, weekly: -1.07,
    rsi: 45, weeklyRsi: 43, relativeVolume: 0.88, liquidity: 144, atr: 4.45, emaFactors: [1.008, 1.032, 0.971],
    fundamentals: company(8, -9, 10, 0.72, 15.2, 1.7, 191, 168, 212), tone: 'blue', confidence: 'medium', membership: 'bist100',
  }),
  makeStock({
    symbol: 'TOASO', name: 'Tofaş', sector: 'Otomotiv', price: 212.90, daily: -0.29, weekly: 0.42,
    rsi: 47, weeklyRsi: 49, relativeVolume: 0.86, liquidity: 480, atr: 4.2, emaFactors: [1.018, 0.992, 0.985],
    fundamentals: company(6, -10, 8, 1.06, 29.1, 2.13, 62, 280, 391), tone: 'orange', membership: 'bist100',
  }),
  makeStock({
    symbol: 'KRVGD', name: 'Kervan Gıda', sector: 'Gıda', price: 2.46, daily: -1.60, weekly: -4.90,
    rsi: 29, weeklyRsi: 33, relativeVolume: 0.66, liquidity: 47, atr: 6.1, emaFactors: [1.029, 1.056, 1.11],
    fundamentals: company(3, -38, 3, 1.48, 31.5, 1.34, -44, 53, 73), tone: 'purple', confidence: 'low', membership: 'other',
  }),
]

export const agents: Agent[] = [
  {
    id: 'fundamental', name: 'Temel Analiz Ajanı', status: 'missing',
    lastRun: '2026-11-25T17:40:00+03:00', lastSuccess: '2026-11-25T16:40:00+03:00',
    description: 'Finansal tabloları sektöre uygun ölçütlerle değerlendirir.', issue: 'Örnek finansal rapor kuyruğunda bir rapor bekleniyor.',
  },
  {
    id: 'strategy', name: 'Strateji Ajanı', status: 'ready',
    lastRun: INITIAL_SCAN_TIME, lastSuccess: INITIAL_SCAN_TIME,
    description: 'Kayıtlı ölçütleri evrendeki hisselere uygular ve aday listesini oluşturur.',
  },
  {
    id: 'risk', name: 'Risk Ajanı', status: 'unconfigured',
    description: 'Oynaklık, likidite ve veri güveniyle ilgili notları toplar.',
    issue: 'Risk entegrasyonu bağlantı bekliyor.',
  },
]

export const initialEvents: AgentEvent[] = [
  {
    id: 'strategy-1', agent: 'strategy', title: 'Günlük tarama tamamlandı',
    description: 'Standart filtre seti uygulandı.', at: INITIAL_SCAN_TIME,
  },
  {
    id: 'data-1', agent: 'data', title: 'Demo fiyat örneği hazırlandı',
    description: 'Demo kaynak · 15 dk gecikme', at: DEMO_TIME,
  },
  {
    id: 'news-1', agent: 'news', title: 'Yeni KAP bildirimleri işlendi',
    description: 'THYAO ve ASELS için örnek bildirim', at: '2026-11-25T17:58:00+03:00',
  },
  {
    id: 'fundamental-1', agent: 'fundamental', title: 'Finansal rapor bekleniyor',
    description: 'Örnek rapor kuyruğunda eksik veri', at: '2026-11-25T17:40:00+03:00',
  },
]

export const initialNotifications: Notification[] = [
  {
    id: 'daily-1', type: 'daily', title: 'Günlük aday özeti hazır',
    description: 'Standart filtre setiyle yapılan son demo taramayı Genel Bakış’ta inceleyin.', at: INITIAL_SCAN_TIME, read: false,
  },
  {
    id: 'news-1', type: 'news', title: 'THYAO · Yeni KAP bildirimi',
    description: 'Yolcu ve trafik sonuçlarına ilişkin örnek açıklama.', at: '2026-11-25T17:42:00+03:00', symbol: 'THYAO', read: false,
  },
  {
    id: 'candidate-1', type: 'candidate', title: 'ASELS · Filtre koşulları sağlandı',
    description: 'Örnek veride fiyat EMA20 üzerinde ve veri güveni yüksek.', at: '2026-11-25T16:40:00+03:00', symbol: 'ASELS', read: false,
  },
  {
    id: 'zone-1', type: 'zone', title: 'TUPRS · Direnç bölgesine yaklaştı',
    description: 'Demo fiyat, günlük direnç bölgesinin alt sınırına %4 mesafede.', at: '2026-11-25T15:18:00+03:00', symbol: 'TUPRS', read: true,
  },
  {
    id: 'weekly-1', type: 'weekly', title: 'Haftalık değerlendirme hazır',
    description: 'Bir önceki hafta için hazırlanan örnek değerlendirme.', at: '2026-11-20T18:15:00+03:00', read: true,
  },
]
