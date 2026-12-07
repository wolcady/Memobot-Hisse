import type { Bar } from './data.ts'

export type Series = (number | null)[]
export const mean = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0) / numbers.length

function smooth(values: Series, period: number, weight: number): Series {
  let seed: number[] = []
  let prior: number | null = null
  return values.map((value) => {
    if (value === null) {
      seed = []
      prior = null
      return null
    }
    if (prior === null) {
      seed.push(value)
      if (seed.length < period) return null
      prior = mean(seed)
    } else {
      prior += (value - prior) * weight
    }
    return prior
  })
}

export const ema = (bars: Pick<Bar, 'close'>[], period: number) => smooth(bars.map(({ close }) => close), period, 2 / (period + 1))

function trueRange(bars: Pick<Bar, 'low' | 'high' | 'close'>[]) {
  return bars.map(({ low, high }, i) => i === 0 ? high - low :
    Math.max(high - low, Math.abs(high - bars[i - 1].close), Math.abs(low - bars[i - 1].close)))
}

export function atr(bars: Pick<Bar, 'low' | 'high' | 'close'>[], period = 14, simple = false): Series {
  const ranges = trueRange(bars)
  return simple
    ? ranges.map((_, i) => i + 1 >= period ? mean(ranges.slice(i + 1 - period, i + 1)) : null)
    : smooth(ranges, period, 1 / period)
}

export function rsi(bars: Pick<Bar, 'close'>[], period: number): Series {
  const changes = bars.map(({ close }, index) => index ? close - bars[index - 1].close : null)
  const ups = smooth(changes.map((value) => value === null ? null : Math.max(value, 0)), period, 1 / period)
  const downs = smooth(changes.map((value) => value === null ? null : Math.max(-value, 0)), period, 1 / period)
  return ups.map((up, i) => {
    const down = downs[i]
    return up === null || down === null ? null : up + down === 0 ? 50 : 100 * up / (up + down)
  })
}

export function adx(bars: Bar[], period: number): Series {
  const movements = bars.map((bar, i) => i ? [bar.high - bars[i - 1].high, bars[i - 1].low - bar.low] : null)
  const ups = smooth(movements.map((m) => !m ? null : m[0] > Math.max(0, m[1]) ? m[0] : 0), period, 1 / period)
  const downs = smooth(movements.map((m) => !m ? null : m[1] > Math.max(0, m[0]) ? m[1] : 0), period, 1 / period)
  // +DI and -DI have the same smoothed TR divisor. It cancels in their DX ratio.
  const dx = ups.map((up, i) => {
    const down = downs[i]
    return up === null || down === null ? null : up + down === 0 ? 0 : 100 * Math.abs(up - down) / (up + down)
  })
  return smooth(dx, period, 1 / period)
}

export function mfi(bars: Pick<Bar, 'high' | 'low' | 'close' | 'volume'>[], period: number): Series {
  const typical = bars.map(({ high, low, close }) => (high + low + close) / 3)
  return bars.map((_, i) => {
    if (i < period) return null
    let up = 0
    let down = 0
    for (let j = i - period + 1; j <= i; j++) {
      const volume = bars[j].volume
      if (volume === null) return null
      const flow = typical[j] * volume
      if (typical[j] > typical[j - 1]) up += flow
      if (typical[j] < typical[j - 1]) down += flow
    }
    return up + down === 0 ? 50 : 100 * up / (up + down)
  })
}

export function bollinger(bars: Bar[], period = 20, multiples = 2) {
  return bars.map((_, i) => {
    if (i + 1 < period) return null
    const prices = bars.slice(i + 1 - period, i + 1).map(({ close }) => close)
    const mid = mean(prices)
    const spread = multiples * Math.sqrt(mean(prices.map((price) => (price - mid) ** 2)))
    return { lower: mid - spread, mid, upper: mid + spread, width: 2 * spread / mid }
  })
}

export function sessionVwap(bars: Bar[]): Series {
  let session = ''
  let complete = false
  let value = 0
  let volume = 0
  return bars.map((bar) => {
    if (bar.session !== session) {
      session = bar.session
      complete = bar.sessionIndex === 0
      value = 0
      volume = 0
    }
    if (bar.volume === null) {
      complete = false
      return null
    }
    value += (bar.high + bar.low + bar.close) / 3 * bar.volume
    volume += bar.volume
    return complete && volume > 0 ? value / volume : null
  })
}

export const crossedUp = (previous: number, current: number, before: number, level: number) =>
  previous <= before && current > level
export const crossedDown = (previous: number, current: number, before: number, level: number) =>
  previous >= before && current < level

export type SwingKind = 'high' | 'low'
export interface Pivot {
  index: number
  confirmed: number
  value: number
  kind: SwingKind
}

export function isPivot(values: number[], i: number, width: number, kind: SwingKind) {
  if (i - width < 0 || i + width >= values.length) return false
  const value = values[i]
  for (let j = i - width; j <= i + width; j++) {
    if (j !== i && (kind === 'high' ? values[j] >= value : values[j] <= value)) return false
  }
  return true
}

export function confirmedPivots(bars: Bar[], width = 3) {
  const highs = bars.map(({ high }) => high)
  const lows = bars.map(({ low }) => low)
  const pivots: Pivot[] = []
  for (let i = width; i + width < bars.length; i++) {
    if (isPivot(highs, i, width, 'high')) pivots.push({ kind: 'high', index: i, confirmed: i + width, value: highs[i] })
    if (isPivot(lows, i, width, 'low')) pivots.push({ kind: 'low', index: i, confirmed: i + width, value: lows[i] })
  }
  return pivots
}

export function lastPivot(pivots: Pivot[], kind: SwingKind, knowBefore: number) {
  for (let i = pivots.length - 1; i >= 0; i--) {
    if (pivots[i].kind === kind && pivots[i].confirmed < knowBefore) return pivots[i]
  }
}

export function closedIndex(bars: Bar[], time: string) {
  let low = 0
  let high = bars.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (bars[mid].end <= time) low = mid + 1
    else high = mid
  }
  return low - 1
}
