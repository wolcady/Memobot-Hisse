import { monitorRules, type ElderImpulse, type MarketRegime, type PriceContext, type PriceZone } from '../../shared/monitor.ts'
import { ema, mean, rsi } from '../strategy/indicators.ts'
import type { DailyBar } from './source.ts'

/**
 * Fiyat bağlamı: 52 haftalık konum, uzama ve kitap tabanlı uyarılar.
 *
 * Kaynaklar:
 * - George & Hwang (2004): 52 haftalık zirveye yakınlık orta vadede pozitif getiriyle ilişkili.
 * - Huddart, Lang & Yetman (2009): zirve/dip geçişleri hacim patlamasıyla gelir, sonrasında getiri pozitif.
 * - Chen & Yu: zirve etkisi ilk ayda zayıf, 2–3 ay sonra pozitif. Özkan (2021, BIST): pozitif ama anlamsız.
 * - Elder (impulse), Nison (ayısal mumlar), Rosenbloom (uyumsuzluk), Kase (DevStop), Minervini (trend şablonu).
 */

export const sessions52w = 252

export interface PriceFeatures {
  ema13Rising: boolean
  macdHistRising: boolean
  ema50: number
  ema200: number | null
  high52: number
  low52: number
  /** Son üç seansın her birinden önceki 52 haftanın en yüksek değeri aşıldı mı (kapanışla). */
  breakoutRecent: boolean
  /** Son mumun kapanışının gün aralığındaki yeri (0 = dip, 1 = tepe). */
  closeLocation: number
  volumeRatio: number | null
  volumeAverage: number | null
  close5: number | null
  bearishCandle: string | null
  rsiDivergence: boolean
  devStopDistance: number | null
  swingLow20: number
  swingHigh20: number
}

const last = <T>(values: (T | null)[], back = 1) => values.at(-back) ?? null

function bearishCandle(rows: DailyBar[], ema20: number): string | null {
  const bar = rows.at(-1)
  const prior = rows.at(-2)
  if (!bar || !prior) return null
  const range = bar.high - bar.low
  if (range <= 0) return null
  const body = Math.abs(bar.close - bar.open)
  const upper = bar.high - Math.max(bar.open, bar.close)
  const lower = Math.min(bar.open, bar.close) - bar.low
  const uptrend = bar.close > ema20 || prior.close > ema20
  if (!uptrend) return null
  if (upper >= 2 * Math.max(body, range * 0.05) && lower <= range * 0.15 && Math.max(bar.open, bar.close) <= bar.low + range / 3) {
    return 'Kayan yıldız'
  }
  const priorBull = prior.close > prior.open
  const bear = bar.close < bar.open
  if (priorBull && bear && bar.open >= prior.close && bar.close <= prior.open) return 'Ayı yutan'
  if (priorBull && bear && bar.open > prior.high && bar.close < (prior.open + prior.close) / 2 && bar.close > prior.open) {
    return 'Kara bulut örtüsü'
  }
  return null
}

function macdHistogram(rows: DailyBar[]) {
  const fast = ema(rows, 12)
  const slow = ema(rows, 26)
  const macd = fast.map((value, i) => value === null || slow[i] === null ? null : value - slow[i]!)
  const start = macd.findIndex(value => value !== null)
  if (start < 0) return []
  const signal = ema(macd.slice(start).map(value => ({ close: value! })), 9)
  return signal.map((value, i) => value === null ? null : macd[start + i]! - value)
}

/** Kase DevStop mesafesi: iki mumluk gerçek aralığın 30 seanslık ortalaması + 2,2 standart sapma. */
export function devStopDistance(rows: DailyBar[], period = 30, deviations = 2.2) {
  const ranges: number[] = []
  for (let i = Math.max(1, rows.length - period); i < rows.length; i++) {
    ranges.push(Math.max(rows[i].high, rows[i - 1].high) - Math.min(rows[i].low, rows[i - 1].low))
  }
  if (ranges.length < period) return null
  const average = mean(ranges)
  const deviation = Math.sqrt(mean(ranges.map(value => (value - average) ** 2)))
  return average + deviations * deviation
}

export function priceFeatures(rows: DailyBar[], ema20: number): PriceFeatures | null {
  const bar = rows.at(-1)
  if (!bar || rows.length < 50) return null
  const window = rows.slice(-sessions52w)
  const high52 = Math.max(...window.map(row => row.high))
  const low52 = Math.min(...window.map(row => row.low))
  let breakoutRecent = false
  for (let back = 1; back <= 3 && back < rows.length; back++) {
    const index = rows.length - back
    const before = rows.slice(Math.max(0, index - sessions52w), index)
    if (before.length >= 50 && rows[index].close > Math.max(...before.map(row => row.high))) breakoutRecent = true
  }
  const volumes = rows.slice(-21, -1).map(row => row.volume).filter((value): value is number => value !== null && value > 0)
  const volumeAverage = volumes.length >= 10 ? mean(volumes) : null
  const volumeRatio = volumeAverage && bar.volume !== null ? bar.volume / volumeAverage : null
  const closes = rows.map(row => row.close)
  const rsiSeries = rsi(rows, 14)
  const priorCloses = closes.slice(-20, -1)
  const priorRsi = rsiSeries.slice(-20, -1).filter((value): value is number => value !== null)
  const currentRsi = last(rsiSeries)
  const rsiDivergence = priorCloses.length >= 10 && priorRsi.length >= 10 && currentRsi !== null &&
    bar.close >= Math.max(...priorCloses) && currentRsi < Math.max(...priorRsi) - 5
  const ema13 = ema(rows, 13)
  const histogram = macdHistogram(rows)
  const e13 = last(ema13)
  const e13Prior = last(ema13, 2)
  const h = last(histogram)
  const hPrior = last(histogram, 2)
  const recent = rows.slice(-20)
  return {
    ema13Rising: e13 !== null && e13Prior !== null && e13 > e13Prior,
    macdHistRising: h !== null && hPrior !== null && h > hPrior,
    ema50: last(ema(rows, 50)) ?? ema20,
    ema200: last(ema(rows, 200)),
    high52, low52, breakoutRecent,
    closeLocation: bar.high > bar.low ? (bar.close - bar.low) / (bar.high - bar.low) : 0.5,
    volumeRatio, volumeAverage,
    close5: rows.length > 5 ? rows[rows.length - 6].close : null,
    bearishCandle: bearishCandle(rows, ema20),
    rsiDivergence,
    devStopDistance: devStopDistance(rows),
    swingLow20: Math.min(...recent.map(row => row.low)),
    swingHigh20: Math.max(...recent.map(row => row.high)),
  }
}

export function elderImpulse(features: Pick<PriceFeatures, 'ema13Rising' | 'macdHistRising'>): ElderImpulse {
  if (features.ema13Rising && features.macdHistRising) return 'GREEN'
  if (!features.ema13Rising && !features.macdHistRising) return 'RED'
  return 'BLUE'
}

/** XU100 günlük kapanışlarından piyasa rejimi. */
export function marketRegime(rows: DailyBar[] | undefined): { regime: MarketRegime; close: number | null } {
  if (!rows || rows.length < 60) return { regime: 'UNKNOWN', close: rows?.at(-1)?.close ?? null }
  const close = rows.at(-1)!.close
  const e50 = last(ema(rows, 50))
  const e200 = last(ema(rows, 200))
  if (e50 === null) return { regime: 'UNKNOWN', close }
  if (e200 === null) return { regime: close > e50 ? 'NEUTRAL' : 'WEAK', close }
  if (close > e50 && e50 > e200) return { regime: 'STRONG', close }
  if (close < e50 && e50 < e200) return { regime: 'WEAK', close }
  return { regime: 'NEUTRAL', close }
}

export interface ContextInput {
  features: PriceFeatures
  ema20: number
  atr14: number
  rsi14: number
  previousClose: number
  price: number
  /** Gün içi en yüksek (kotasyondan), 52H zirveyi güncellemek için. */
  dayHigh?: number
  /** Gün içi hacim (kotasyondan). */
  volume?: number | null
  regime: MarketRegime
  /** Ortalamaya dönüş (S05) sinyali var mı: düşen bıçak vetosundan muaf tutar. */
  meanReversion: boolean
}

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits
const format = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 })

export function priceContext(input: ContextInput): PriceContext {
  const { features, ema20, atr14, rsi14, previousClose, price, regime } = input
  const high52 = Math.max(features.high52, input.dayHigh ?? 0, price)
  const low52 = Math.min(features.low52, price)
  const pth = price / high52
  const ptl = price / low52
  const extensionAtr = (price - ema20) / atr14
  const run5Atr = features.close5 === null ? 0 : (price - features.close5) / atr14
  const gapAtr = (price - previousClose) / atr14
  const breakoutToday = price > features.high52
  const intradayVolume = input.volume && features.volumeAverage ? input.volume / features.volumeAverage : null
  const volumeRatio = Math.max(features.breakoutRecent ? features.volumeRatio ?? 0 : 0, intradayVolume ?? 0) || features.volumeRatio
  const volumeConfirmed = (volumeRatio ?? 0) >= 1.5
  const extended = extensionAtr > 2.5 || rsi14 > 75 || run5Atr > 3
  const impulse = elderImpulse(features)
  const downtrend = features.ema200 !== null && price < features.ema50 && features.ema50 < features.ema200
  let zone: PriceZone
  if (pth >= 0.97) {
    zone = extended ? 'EXTENDED' :
      (features.breakoutRecent || breakoutToday) && volumeConfirmed && extensionAtr <= 2 &&
        (breakoutToday || features.closeLocation >= 0.75) ? 'BREAKOUT' : 'AT_HIGH'
  } else if (pth >= 0.9) zone = 'BELOW_HIGH'
  else if (ptl <= 1.1) zone = downtrend ? 'FALLING_KNIFE' : 'LOW_RANGE'
  else zone = 'MID'

  const vetoes: string[] = []
  if (zone === 'EXTENDED') {
    const parts = [
      extensionAtr > 2.5 && 'EMA20’den ' + format.format(extensionAtr) + ' ATR uzakta',
      rsi14 > 75 && 'RSI14 ' + format.format(rsi14),
      run5Atr > 3 && 'son 5 seansta ' + format.format(run5Atr) + ' ATR yükseliş',
    ].filter(Boolean)
    vetoes.push('52H zirvede uzamış (' + parts.join(', ') + '). Geri çekilme beklenmeli.')
  }
  const atTop = zone === 'EXTENDED' || zone === 'AT_HIGH' || zone === 'BREAKOUT'
  if (atTop && features.bearishCandle) vetoes.push('52H zirvede ayısal mum: ' + features.bearishCandle + '.')
  if (atTop && zone !== 'BREAKOUT' && features.rsiDivergence) vetoes.push('52H zirvede negatif RSI uyumsuzluğu.')
  if (zone === 'FALLING_KNIFE' && !input.meanReversion) vetoes.push('52H dibe yakın ve fiyat EMA50/EMA200 altında (düşen bıçak).')
  if (impulse === 'RED') vetoes.push('Elder impulse kırmızı: EMA13 ve MACD histogramı birlikte düşüyor.')

  const fibTarget = features.swingHigh20 > features.swingLow20
    ? features.swingLow20 + 1.272 * (features.swingHigh20 - features.swingLow20) : null
  return {
    high52: round(high52, 4), low52: round(low52, 4), pth: round(pth, 4), ptl: round(ptl, 4),
    extensionAtr: round(extensionAtr), run5Atr: round(run5Atr), gapAtr: round(gapAtr), rsi14: round(rsi14),
    volumeRatio: volumeRatio === null ? null : round(volumeRatio),
    zone, regime, impulse, bearishCandle: features.bearishCandle, rsiDivergence: features.rsiDivergence,
    trendTemplate: pth >= 0.75 && ptl >= 1.3,
    vetoes, cappedTarget: null,
    devStop: features.devStopDistance === null ? null : round(price - features.devStopDistance, 4),
    fibTarget: fibTarget === null ? null : round(fibTarget, 4),
  }
}

/** Teknik puandaki 52 hafta konumu bileşeni (0–10). */
export function positionPoints(context: Pick<PriceContext, 'zone' | 'pth'>) {
  switch (context.zone) {
    case 'BREAKOUT': return 10
    case 'BELOW_HIGH': return 8
    case 'AT_HIGH': return 6
    case 'MID': return context.pth >= 0.75 ? Math.round(7 * (context.pth - 0.75) / 0.15) : 0
    default: return 0
  }
}

export const enforceVetoes = () => monitorRules.vetoMode === 'ENFORCE'
