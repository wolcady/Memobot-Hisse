import type { Holding, PortfolioView } from '../../shared/portfolio.ts'

export const minimumRiskSessions = 40
export const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
export function covariance(a: number[], b: number[]) {
  const ma = mean(a), mb = mean(b)
  return a.reduce((sum, value, i) => sum + (value - ma) * (b[i] - mb), 0) / (a.length - 1)
}

export function portfolioRisk(holdings: Holding[], dates: string[], prices: Map<string, Map<string, number>>,
  benchmark: Map<string, number>): PortfolioView['risk'] {
  const unknown = { sample: 0, volatility: null, beta: null, drawdown: null, pairs: [] }
  if (!holdings.length || holdings.some(row => row.weight === null)) return unknown
  const data = holdings.map(row => prices.get(row.symbol) ?? new Map<string, number>())
  let returns = dates.slice(1).flatMap((date, i) => {
    const before = dates[i]
    const aligned = data.map(series => {
      const first = series.get(before), second = series.get(date)
      return first && second && first > 0 && second > 0 ? second / first - 1 : null
    })
    const first = benchmark.get(before), second = benchmark.get(date)
    const index = first && second && first > 0 && second > 0 ? second / first - 1 : null
    return aligned.some(value => value === null) ? [null] : [{ index, stocks: aligned as number[] }]
  })
  const lastGap = returns.lastIndexOf(null)
  returns = returns.slice(lastGap + 1).slice(-60)
  const observations = returns.filter(row => row !== null)
  if (observations.length < minimumRiskSessions) return { ...unknown, sample: observations.length }
  const stocks = holdings.map((_, i) => observations.map(row => row.stocks[i]))
  const weights = holdings.map(row => row.weight! / 100)
  const total = observations.map(row => row.stocks.reduce((sum, v, i) => sum + weights[i] * v, 0))
  const std = Math.sqrt(Math.max(0, covariance(total, total)))
  const index = observations.flatMap(row => row.index === null ? [] : [row.index])
  const indexVar = index.length === observations.length ? covariance(index, index) : 0
  let equity = 1, peak = 1, drawdown = 0
  for (const value of total) {
    equity *= 1 + value
    peak = Math.max(peak, equity)
    drawdown = Math.min(drawdown, equity / peak - 1)
  }
  const pairs: PortfolioView['risk']['pairs'] = []
  const vol = stocks.map(s => Math.sqrt(Math.max(0, covariance(s, s))))
  for (let i = 0; i < holdings.length; i++) {
    holdings[i].beta = indexVar > 0 ? covariance(stocks[i], index) / indexVar : null
    holdings[i].riskContribution = std > 0 ? covariance(stocks[i], total) * weights[i] / (std * std) * 100 : null
    for (let j = i + 1; j < holdings.length; j++) {
      const scale = vol[i] * vol[j]
      if (scale > 0) pairs.push({ a: holdings[i].symbol, b: holdings[j].symbol,
        correlation: Math.min(1, Math.max(-1, covariance(stocks[i], stocks[j]) / scale)) })
    }
  }
  return { sample: observations.length, volatility: std * Math.sqrt(252) * 100,
    beta: indexVar > 0 ? covariance(total, index) / indexVar : null, drawdown: drawdown * 100,
    pairs: pairs.sort((a, b) => b.correlation - a.correlation).slice(0, 6) }
}
