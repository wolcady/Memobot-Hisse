import { shadowHorizons, shadowMinimumTurnover, shadowVersion } from '../../shared/daily-analysis.ts'
import type { AnalysisBar, MarketAnalysis, MarketFeature, MarketSnapshot, ShadowRank } from '../../shared/daily-analysis.ts'
import type { MonitorCandidate } from '../../shared/monitor.ts'
import { adjacentSession } from '../monitor/calendar.ts'
import { median, robustZ, std } from '../statistics/observations.ts'

export function sessionDates(day: string, count: number) {
  const dates = [day]
  while (dates.length < count) {
    const previous = adjacentSession(dates[0], -1)
    if (!previous) break
    dates.unshift(previous.date)
  }
  return dates
}

function returnOver(prices: Map<string, number>, sessions: string[], periods: number) {
  const before = sessions.at(-1 - periods)
  const now = prices.get(sessions.at(-1)!)
  const start = before && prices.get(before)
  return typeof start === 'number' && start > 0 && now && now > 0 ? (now / start - 1) * 100 : null
}

export function priceFeatures(rows: AnalysisBar[], sessions: string[], index: Map<string, number>): MarketFeature | null {
  const byDate = new Map(rows.filter(row => row.close > 0 && Number.isFinite(row.close)).map(row => [row.date, row]))
  const current = byDate.get(sessions.at(-1)!)
  if (!current) return null
  const prices = new Map([...byDate].map(([date, row]) => [date, row.close]))
  const day = returnOver(prices, sessions, 1)
  const week = returnOver(prices, sessions, 5)
  const lastSessions = sessions.slice(-21)
  const series = lastSessions.flatMap(date => prices.has(date) ? [prices.get(date)!] : [])
  const volumes = lastSessions.slice(0, -1).flatMap(date => {
    const value = byDate.get(date)?.volume
    return typeof value === 'number' && value > 0 ? [Math.log(value)] : []
  })
  const volumeZ = volumes.length === 20 && current.volume && current.volume > 0 ?
    robustZ(Math.log(current.volume), volumes) : null
  let volatility: number | null = null
  let momentum: number | null = null
  if (lastSessions.length === 21 && series.length === 21) {
    const returns = series.slice(1).map((close, i) => Math.log(close / series[i]))
    volatility = std(returns)
    const history = sessions.slice(-61)
    const turnover = median(lastSessions.slice(0, -1).flatMap(date => {
      const row = byDate.get(date)
      return row?.volume && row.volume > 0 ? [row.close * row.volume] : []
    }))
    const eligible = history.length === 61 && history.every(date => prices.has(date) && index.has(date)) &&
      volumes.length === 20 && current.volume !== null && current.volume > 0 && turnover !== null && turnover >= shadowMinimumTurnover
    if (eligible) {
      const last = sessions.at(-1)!
      const weights = [0.5, 0.3, 0.2]
      momentum = shadowHorizons.reduce((sum, horizon, i) => {
        const past = sessions.at(-1 - horizon)!
        const excess = Math.log(prices.get(last)! / prices.get(past)!) - Math.log(index.get(last)! / index.get(past)!)
        return sum + weights[i] * excess / (Math.max(volatility!, 0.005) * Math.sqrt(horizon))
      }, 0)
    }
  }
  return { day, week, momentum, volatility, volumeZ }
}

export function analyzeMarket(snapshot: MarketSnapshot, candidates: MonitorCandidate[], fullRanking = false): MarketAnalysis {
  const { features, index } = snapshot
  const dates = sessionDates(snapshot.date, 6)
  const indexPrices = new Map(index.map(row => [row.date, row.close]))
  const indexDay = returnOver(indexPrices, dates, 1)
  const indexWeek = returnOver(indexPrices, dates, 5)
  const fx = new Map(snapshot.usdTry?.map(row => [row.date, row.close]))
  const converted = new Map(index.flatMap(({date, close}) => {
    const usdTry = fx.get(date)
    return usdTry && Number.isFinite(usdTry) && usdTry > 0 ? [[date, close / usdTry] as const] : []
  }))
  const usdEquivalent = snapshot.usdObservedAt ? {
    day: returnOver(converted, dates, 1), week: returnOver(converted, dates, 5),
    observedAt: snapshot.usdObservedAt, source: 'XU100_USDTRY_PROXY' as const,
  } : undefined
  let rising = 0
  let falling = 0
  let flat = 0
  const sectors = new Map<string, { total: number; day: number[]; week: number[] }>()
  const ranked: (Omit<ShadowRank, 'rank' | 'sectorRank' | 'sectorSize' | 'baselineRank' | 'shadowCandidateRank'>)[] = []
  const unclassified = 'Sektör bilgisi yok'
  for (const instrument of snapshot.universe) {
    const sector = instrument.sector ?? unclassified
    const bucket = sectors.get(sector) ?? { total: 0, day: [], week: [] }
    sectors.set(sector, bucket)
    bucket.total++
    const row = features[instrument.symbol]
    if (!row) continue
    if (row.day !== null) {
      bucket.day.push(row.day)
      if (row.day > 0) rising++
      else if (row.day < 0) falling++
      else flat++
    }
    if (row.week !== null) bucket.week.push(row.week)
    if (row.momentum !== null && row.volatility !== null && row.week !== null && indexWeek !== null) {
      ranked.push({ ...instrument, sector, score: row.momentum, excessWeek: row.week - indexWeek,
        sectorExcessWeek: null, volatility: row.volatility * 100, volumeZ: row.volumeZ })
    }
  }
  const sectorRows = [...sectors].map(([sector, { total, day, week }]) => {
    const weekMedian = median(week)
    return { sector, total, covered: day.length, day: median(day), week: weekMedian,
      relativeWeek: weekMedian !== null && indexWeek !== null ? weekMedian - indexWeek : null }
  }).sort((a, b) => (b.day ?? -Infinity) - (a.day ?? -Infinity) || a.sector.localeCompare(b.sector, 'tr'))
  const weekly = new Map(sectorRows.map(row => [row.sector, row.week]))
  const benchmarks = new Map<string, number[]>()
  for (const row of ranked) {
    const key = row.sector ?? unclassified
    const scores = benchmarks.get(key) ?? []
    scores.push(row.score)
    benchmarks.set(key, scores)
  }
  const sectorMomentum = new Map([...benchmarks].map(([sector, values]) => [sector, values.length >= 3 ? median(values) : null]))
  for (const row of ranked) {
    const center = sectorMomentum.get(row.sector ?? unclassified)
    if (center != null) row.score -= 0.35 * center
  }
  ranked.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))
  const live = [...candidates].sort((a, b) => b.combinedScore - a.combinedScore || b.technicalScore - a.technicalScore || a.symbol.localeCompare(b.symbol))
  const sectorSizes = new Map<string, number>()
  const sectorPositions = new Map<string, number>()
  const coveredCandidateRanks = live.filter(candidate => ranked.some(row => row.symbol === candidate.symbol))
  const comparable = new Map(coveredCandidateRanks.map(({ symbol }, i) => [symbol, i + 1]))
  let shadowCandidateRank = 0
  for (const row of ranked) {
    const sector = row.sector ?? unclassified
    sectorSizes.set(sector, (sectorSizes.get(sector) ?? 0) + 1)
  }
  const all = ranked.map((row, i) => {
    const sector = row.sector ?? unclassified
    const sectorRank = (sectorPositions.get(sector) ?? 0) + 1
    sectorPositions.set(sector, sectorRank)
    const sectorWeek = weekly.get(sector)
    const week = features[row.symbol].week!
    const baselineRank = comparable.get(row.symbol) ?? null
    return { ...row, rank: i + 1, sectorRank, sectorSize: sectorSizes.get(sector)!,
      sectorExcessWeek: sectorWeek == null ? null : week - sectorWeek,
      baselineRank, shadowCandidateRank: baselineRank === null ? null : ++shadowCandidateRank }
  })
  return {
    observedAt: snapshot.observedAt, total: snapshot.universe.length, checked: snapshot.checked,
    rising, falling, flat, index, indexDay, indexWeek, usdEquivalent, sectors: sectorRows,
    ranking: { version: shadowVersion, eligible: all.length, rows: fullRanking ? all : all.filter(row => row.rank <= 20 || row.baselineRank !== null) },
  }
}
