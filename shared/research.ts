export const researchPath = '/api/bist/research'
export const defaults = {
  enabled: true, preOpen: true, open: true, close: true, selections: true, summaries: true, emptyScans: true,
  pictures: true, detailed: true, entries: true, targets: true, stops: true, expirations: true, reminders: false,
  nearPercent: 1, reminderHours: 24, probabilityChange: 15, track: true, repeat: false, capacity: 100, entrySessions: 1,
  entryMode: 'BREAKOUT', maxSessions: 10, minSample: 30, minProbability: 30, minConfidence: 40, minRR: 1.5,
  feeBps: 10, slipBps: 0, reviewMinutes: 15, extraSessions: 5, historyWeight: 10,
  volumePeriod: 20, volatilityPeriod: 20, pivotWidth: 2, divergencePeriod: 10, patternPeriod: 40,
  volumeBands: '0.5,0.8,1.2,2,3', valueMethod: 'VWMA', deviation: 2, leading: true, analogues: true,
  chartBars: 90, chartFrame: '1D', averages: '20,50,100,200', yearly: true, levels: true, trends: true, patterns: true,
  band: true, zones: true, arrow: true, valueBands: false, panel: true,
}
export type Preferences = typeof defaults
export function preferences(raw: unknown): Preferences {
  if (!raw || typeof raw !== 'object') throw Error('Ayarlar eksik.')
  const result = { ...defaults }
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(defaults, key) || typeof value !== typeof defaults[key as keyof Preferences]) throw Error('Geçersiz ayar.')
    if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || value > 10000)) throw Error('Sayı aralıklarını kontrol et.')
    Object.assign(result, { [key]: value })
  }
  for (const key of ['volumePeriod','volatilityPeriod','pivotWidth','divergencePeriod','patternPeriod','entrySessions','maxSessions','minSample','capacity','reviewMinutes','chartBars','extraSessions'] as const)
    if (!Number.isInteger(result[key]) || result[key] < (key === 'extraSessions' ? 0 : 1) || result[key] > 500) throw Error('Geçersiz dönem veya adet.')
  const bands = result.volumeBands.split(',').map(Number)
  if (bands.length !== 5 || bands.some((v,i) => !Number.isFinite(v) || v <= (bands[i-1] ?? 0)) ||
    !/^[1-9]\d{0,2}(,[1-9]\d{0,2}){0,5}$/.test(result.averages) ||
    !['BREAKOUT','LIMIT','FIRST','PULLBACK','STRATEGY'].includes(result.entryMode) ||
    !['1D','1W'].includes(result.chartFrame) || !['VWMA','SMA'].includes(result.valueMethod) || result.maxSessions > 30 || result.minSample < 3 ||
    result.deviation <= 0 || result.chartBars < 15 || result.volatilityPeriod < 2 || result.volumePeriod < 2 ||
    Math.max(result.minConfidence,result.minProbability,result.historyWeight,result.probabilityChange) > 100)
    throw Error('Dönemleri, eşikleri ve liste biçimini kontrol et.')
  return result
}
export interface Notice { text: string; image?: string }
