import { DEMO_TIME, STALE_TIME, stocks } from './fixtures'
import type { Candle, DataScenario, DataState, IndexSnapshot, MarketData, Period, Stock } from './types'

const baseDaily = [
  7, 11, 8, 13, 11, 20, 18, 23, 17, 13, 19, 15, 28, 25, 32, 29, 23, 32, 42, 35, 44, 40, 34, 41,
  37, 54, 61, 56, 65, 59, 64, 57, 69, 72, 65, 80, 74, 82, 78, 90, 83, 89, 96, 91, 100,
]
const baseWeekly = [
  10, 17, 24, 19, 14, 22, 40, 38, 30, 42, 49, 44, 37, 55, 60, 54, 64, 68, 61, 67, 80, 74, 87, 92, 100,
]

function makeIndex(id: string, label: string, value: number, daily: number, weekly: number, variation: number): IndexSnapshot {
  function series(base: number[], change: number) {
    const opening = value / (1 + change / 100)
    return base.map((point, index) => {
      const movement = index === 0 || index === base.length - 1 ? 0 : Math.sin(index * 0.8) * variation
      const progress = (point - base[0]) / (100 - base[0])
      return opening + (value - opening) * (progress + movement)
    })
  }
  return {
    id, label, value, changes: { daily, weekly },
    series: { daily: series(baseDaily, daily), weekly: series(baseWeekly, weekly) },
  }
}

const indices = [
  makeIndex('xu100', 'BIST 100', 10842.36, 1.38, 3.56, 0),
  makeIndex('xu030', 'BIST 30', 12106.82, 1.62, 4.12, 0.09),
  makeIndex('xbank', 'BIST Banka', 15520.42, -0.42, 1.18, 0.18),
]

export interface MarketService {
  snapshot(scenario: DataScenario, allowDelayed: boolean): MarketData
  history(stock: Stock, period: Period, asOf: string, signal?: AbortSignal): Promise<Candle[]>
}

export const isAvailable = (state: DataState) => state === 'fresh' || state === 'delayed' || state === 'stale'

const stateOf = (scenario: DataScenario, allowDelayed: boolean): DataState =>
  scenario === 'delayed' && !allowDelayed ? 'delay-blocked' : scenario

function snapshot(scenario: DataScenario, allowDelayed: boolean): MarketData {
  const state = stateOf(scenario, allowDelayed)
  const asOf = state === 'delayed' ? DEMO_TIME : state === 'fresh' ? '2026-11-25T18:20:00+03:00' : state === 'stale' ? STALE_TIME : undefined
  const availableStocks = state === 'stale'
    ? stocks.map((stock) => stock.news && Date.parse(stock.news.at) > Date.parse(STALE_TIME) ? { ...stock, news: undefined } : stock)
    : stocks
  return {
    state, asOf, source: 'Memobot Demo', session: asOf ? 'closed' : 'unknown',
    delayMinutes: state === 'delayed' || state === 'delay-blocked' ? 15 : undefined,
    stocks: isAvailable(state) ? availableStocks : [],
    indices: isAvailable(state) ? indices : [],
  }
}

export function demoDelay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(new DOMException('İstek iptal edildi.', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)

    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function candleTime(asOf: string, offset: number, period: Period) {
  const day = new Date(asOf)
  while (offset > 0) {
    day.setUTCDate(day.getUTCDate() - (period === 'weekly' ? 7 : 1))
    if (period === 'weekly' || (day.getUTCDay() !== 0 && day.getUTCDay() !== 6)) offset--
  }
  return day.toISOString()
}

async function history(stock: Stock, period: Period, asOf: string, signal?: AbortSignal) {
  await demoDelay(360, signal)
  const count = period === 'weekly' ? 25 : 34
  const tech = stock.technical[period]
  const seed = Array.from(stock.symbol).reduce((total, char) => total + char.charCodeAt(0), 0) / 31
  const move = tech.trend === 'up' ? 0.095 : tech.trend === 'down' ? -0.085 : 0.014
  const priorClose = stock.price / (1 + stock.changes[period] / 100)
  let previousClose = stock.price * (1 - move)

  return Array.from({ length: count }, (_, index): Candle => {
    const remaining = count - 1 - index
    const progress = index / (count - 1)
    const noise = Math.sin(index * 0.53 + seed) * 0.016 + Math.cos(index * 1.82 + seed) * 0.007
    const close = remaining === 0 ? stock.price : remaining === 1 ? priorClose : stock.price * (1 - move * (1 - progress) + noise)
    const open = previousClose + stock.price * Math.sin(index * 2.1 + seed) * 0.005
    const wick = stock.price * (0.004 + (Math.sin(index * 2.51 + seed) + 1) * 0.004)
    previousClose = close
    return {
      at: candleTime(asOf, remaining, period), open, close,
      high: Math.max(open, close) + wick, low: Math.min(open, close) - wick,
      volume: Math.round((tech.liquidity * (0.53 + (Math.cos(index * 1.29 + seed) + 1) * 0.35)) / close * 1000000),
      ema: {
        20: tech.ema[20] * (1 - (1 - progress) * move * 0.77),
        50: tech.ema[50] * (1 - (1 - progress) * move * 0.54),
        200: tech.ema[200] * (1 - (1 - progress) * move * 0.29),
      },
    }
  })
}

export const marketService: MarketService = { snapshot, history }
export const stockDirectory = stocks.map(({ symbol, name, sector, tone }) => ({ symbol, name, sector, tone }))
