import { modelStrategyId, strategyModels } from '../../shared/models.ts'
import type { ModelObservation } from '../../shared/models.ts'

interface ObservationBar { close: number; high: number; low: number; volume: number | null; session?: string;
  aggressor?: { buyVolume: number; sellVolume: number } }
export const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
export function std(values: number[]) {
  if (values.length < 2) return null
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}
export function median(values: number[]) {
  if (!values.length) return null
  const ordered = [...values].sort((a, b) => a - b)
  const middle = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2
}
export function robustZ(current: number, history: number[]) {
  const center = median(history)
  if (center === null) return null
  const mad = median(history.map(value => Math.abs(value - center)))
  return mad && mad > 0 ? 0.67449 * (current - center) / mad : null
}

function regress(x: number[], y: number[]) {
  if (x.length !== y.length || x.length < 2) return null
  const ax = mean(x), ay = mean(y)
  const xx = x.reduce((sum, v) => sum + (v - ax) ** 2, 0)
  const yy = y.reduce((sum, v) => sum + (v - ay) ** 2, 0)
  const xy = x.reduce((sum, v, i) => sum + (v - ax) * (y[i] - ay), 0)
  return xx > 0 && yy > 0 ? { slope: xy / xx, corr: xy / Math.sqrt(xx * yy) } : null
}

function vwapResiduals(bars: ObservationBar[]) {
  let session: string | undefined
  let volume = 0, total = 0
  return bars.flatMap(row => {
    if (row.session === undefined) return []
    if (row.session !== session) { session = row.session; volume = 0; total = 0 }
    if (row.volume === null || row.volume <= 0) return []
    volume += row.volume
    total += (row.high + row.low + row.close) / 3 * row.volume
    return [(row.close - total / volume) / row.close]
  })
}

export function modelObservations(bars: ObservationBar[], strategy?: string, regime?: string): ModelObservation[] {
  const id = modelStrategyId(strategy ?? '')
  if (id === 'S08' || id === 'S11') return []
  const include = new Set<string>(strategyModels[id as keyof typeof strategyModels] ??
    ['SM01','SM02','SM03','SM04','SM05','SM06','SM13','SM14','SM18'])
  const outputs: ModelObservation[] = []
  const put = (id: string, metric: string, value: number | string | null, sample: number) => {
    if (include.has(id) && value !== null && (typeof value === 'string' || Number.isFinite(value)))
      outputs.push({ id, metric, value: typeof value === 'number' ? Math.round(value * 10000) / 10000 : value, sample })
  }
  const prices = bars.map(row => row.close)
  if (prices.some(value => value <= 0 || !Number.isFinite(value))) return outputs
  if (prices.length >= 21) {
    const recent = prices.slice(-20)
    const returns = prices.slice(1).map((value, i) => Math.log(value / prices[i]))
    const window = returns.slice(-20)
    const logs = recent.map(Math.log)
    const line = regress(logs.map((_, i) => i), logs)
    put('SM01', '20 mum ortalama fiyat', mean(recent), 20)
    put('SM05', 'OLS log fiyat eğimi · % / mum', line ? line.slope * 100 : null, 20)
    put('SM06', 'R² · trendin uyumu', line ? line.corr ** 2 : null, 20)
    if (include.has('SM06') && line) {
      const range = mean(bars.slice(-20).map(row => row.high - row.low))
      put('SM06', 'Mum aralığına göre trend eğimi', range > 0 ? line.slope * recent.at(-1)! / range : null, 20)
    }
    const vol = std(window)
    put('SM13', '20 mum oynaklığı · % / mum', vol === null ? null : vol * 100, 20)
    if (include.has('SM14')) {
      let variance = window[0] ** 2
      for (const ret of window.slice(1)) variance = 0.94 * variance + 0.06 * ret ** 2
      put('SM14', 'EWMA (λ 0,94) · % / mum', Math.sqrt(variance) * 100, 20)
    }
    if (include.has('SM04') && returns.length >= 40 && vol !== null) {
      const history = returns.slice(-100, -1).flatMap((_, i, values) => i >= 19 ? [std(values.slice(i - 19, i + 1))!] : [])
      put('SM04', 'Oynaklık yüzdeliği · %', history.filter(value => value <= vol).length / history.length * 100, history.length)
    }
    if (id === 'S10') {
      const paired = bars.slice(-20).flatMap((row, i) => row.aggressor ?
        [[window[i], row.aggressor.buyVolume - row.aggressor.sellVolume] as const] : [])
      if (paired.length === 20) {
        const relation = regress(paired.map(row => row[0]), paired.map(row => row[1]))
        put('SM07', 'Getiri ve işlem yönü farkı korelasyonu', relation?.corr ?? null, 20)
      }
    }
    const series = id === 'S06' ? vwapResiduals(bars.slice(-200)) : returns
    const history = series.slice(-21, -1)
    const current = series.at(-1)
    if (history.length === 20 && current !== undefined) {
      const deviation = std(history)
      put('SM02', id === 'S06' ? 'VWAP sapma Z-skoru' : 'Getiri Z-skoru',
        deviation ? (current - mean(history)) / deviation : null, 20)
      if (id !== 'S16') put('SM03', id === 'S06' ? 'Robust VWAP sapması' : 'Robust getiri sapması', robustZ(current, history), 20)
    }
    const volumes = bars.slice(-21, -1).flatMap(row => row.volume && row.volume > 0 ? [Math.log(row.volume)] : [])
    const lastVolume = bars.at(-1)?.volume
    if ((id === 'S16' || !strategy) && volumes.length === 20 && lastVolume && lastVolume > 0)
      put('SM03', 'Robust hacim Z-skoru', robustZ(Math.log(lastVolume), volumes), 20)
  }
  if (regime && regime !== 'UNKNOWN') put('SM18', 'XU100 piyasa rejimi', regime, 1)
  return outputs
}
