import type { UsAsset, UsDailyBar, UsStockFeed } from '../../shared/us-market.ts'
import { closedDailyBars, validStockBar, type AlpacaBar, type alpacaPaperClient } from './alpaca.ts'

export const usUniverseRankVersion = 'us-universe-daily-pilot-3'
const dayMs = 86_400_000
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const clamp = (value: number) => Math.max(0, Math.min(1, value))

export interface UsUniverseRank {
  symbol: string
  score: number
  close: number
  asOf: string
  above50: boolean
  above200: boolean
  dollarVolume: number
  return20: number
  volatility20: number
  drawdown52: number | null
  high52: number | null
  low52: number | null
  distanceFromHigh52: number | null
  distanceFromLow52: number | null
  dailyScore?: number
  openingReturn?: number
  openingRelativeReturn?: number
  openingBarEnd?: string
  range52Score: number
  range52State: 'BREAKOUT' | 'NEAR_HIGH' | 'RECOVERY' | 'NEAR_LOW' | 'MID_RANGE' | 'EXTENDED' | 'INSUFFICIENT'
}

/** Daily ranking only; a high rank is not an entry signal. No imputation of missing evidence. */
export function rankUsDaily(symbol: string, bars: readonly UsDailyBar[], expectedDay: string, benchmarkReturn20: number): UsUniverseRank | null {
  if (bars.length < 200 || !Number.isFinite(benchmarkReturn20)) return null
  const values = bars
  if (values.some((bar, i) => ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) ||
    bar.low <= 0 || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.volume < 0 ||
    !Number.isFinite(Date.parse(bar.at)) || (i > 0 && Date.parse(bar.at) <= Date.parse(values[i - 1].at)))) return null
  const last = values.at(-1)!
  if (marketDate.format(Date.parse(last.at)) !== expectedDay) return null
  const closes = values.map(row => row.close)
  const ma50 = average(closes.slice(-50))
  const ma200 = average(closes.slice(-200))
  const return20 = last.close / closes[closes.length - 21] - 1
  const recent = values.slice(-20)
  const dollarVolume = average(recent.map(row => row.close * row.volume))
  if (dollarVolume <= 0 || !Number.isFinite(dollarVolume)) return null
  const changes = closes.slice(-21).slice(1).map((price, index) => price / closes[closes.length - 21 + index] - 1)
  const center = average(changes)
  const volatility20 = Math.sqrt(average(changes.map(change => (change - center) ** 2)))
  const low = Math.min(...recent.map(row => row.low))
  const high = Math.max(...recent.map(row => row.high))
  const location = high > low ? (last.close - low) / (high - low) : 0.5
  const above50 = last.close > ma50
  const above200 = last.close > ma200
  const yearStart = Date.parse(last.at) - 364 * dayMs
  const annual = bars.filter(row => Date.parse(row.at) >= yearStart)
  const complete = Date.parse(bars[0].at) <= yearStart && annual.length >= 240
  const high52 = complete ? Math.max(...annual.map(row => row.high)) : null
  const low52 = complete ? Math.min(...annual.map(row => row.low)) : null
  const distanceFromHigh52 = high52 === null ? null : 1 - last.close / high52
  const distanceFromLow52 = low52 === null ? null : last.close / low52 - 1
  const priorVolume = average(recent.slice(0, -1).map(row => row.volume))
  const volumeRatio = priorVolume > 0 ? last.volume / priorVolume : 0
  const previousHigh = Math.max(...annual.slice(0, -1).map(row => row.high))
  let range52Score = 0
  let range52State: UsUniverseRank['range52State'] = 'INSUFFICIENT'
  if (distanceFromHigh52 !== null && distanceFromLow52 !== null) {
    if (last.close > ma50 * 1.20) {
      range52State = 'EXTENDED'; range52Score = 3
    } else if (last.close > previousHigh && above50 && above200 && volumeRatio >= 1.5) {
      range52State = 'BREAKOUT'; range52Score = 15
    } else if (distanceFromHigh52 <= 0.05 && above50 && above200 && return20 > 0) {
      range52State = 'NEAR_HIGH'; range52Score = 12
    } else if (distanceFromLow52 <= 0.15 && above50 && return20 > 0 && last.close > recent[0].close && volumeRatio >= 1.2) {
      range52State = 'RECOVERY'; range52Score = 10
    } else if (distanceFromLow52 <= 0.15) {
      range52State = 'NEAR_LOW'; range52Score = 0
    } else {
      range52State = 'MID_RANGE'
      range52Score = above50 && return20 > 0 ? 8 : 3
    }
  }
  const drawdown52 = distanceFromHigh52
  const score = Math.round(
    25 * ((Number(above50) + Number(above200) + Number(ma50 > ma200)) / 3) +
    15 * clamp(0.5 + return20 / 0.2) +
    15 * clamp((Math.log10(dollarVolume) - 5) / 3) +
    10 * clamp(location) + range52Score +
    10 * clamp(0.5 + (return20 - benchmarkReturn20) / 0.2) +
    10 * clamp(1 - volatility20 / 0.06)
  )
  return { symbol, score, close: last.close, asOf: last.at, above50, above200, dollarVolume, return20, volatility20, drawdown52, high52, low52, distanceFromHigh52, distanceFromLow52, range52Score, range52State }
}

// Opening overlay uses exactly the first completed regular-session candle, never a partial daily candle.
export function applyUsOpeningRank(rank: UsUniverseRank, rows: readonly AlpacaBar[], open: number, benchmarkReturn: number): UsUniverseRank | null {
  const matching = rows.filter(row => Date.parse(row.t) === open)
  if (matching.length !== 1 || !validStockBar(matching[0]) || !Number.isFinite(benchmarkReturn)) return null
  const bar = matching[0]
  if (bar.v <= 0) return null
  const openingReturn = bar.c / rank.close - 1
  const relative = openingReturn - benchmarkReturn
  const openingScore = 50 * clamp(0.5 + relative / 0.06) + 30 * clamp(0.5 + (bar.c / bar.o - 1) / 0.04) +
    20 * clamp((Math.log10(bar.c * bar.v) - 4) / 3)
  return { ...rank, dailyScore: rank.score, score: Math.round(rank.score * 0.8 + openingScore * 0.2),
    openingReturn, openingRelativeReturn: relative, openingBarEnd: new Date(open + 900_000).toISOString() }
}

export async function buildUsUniverseRanking(input: {
  client: Pick<ReturnType<typeof alpacaPaperClient>, 'dailyBatch' | 'calendar' | 'intraday'>
  candidates: readonly UsAsset[]
  feed: UsStockFeed
  now: number
  phase?: 'open' | 'close'
  signal: AbortSignal
  onProgress?: (processed: number, total: number) => void
}) {
  const { client, candidates, feed, now, signal } = input
  const cutoff = now - 15 * 60_000
  const start = marketDate.format(now - 390 * dayMs)
  const day = marketDate.format(now)
  const exchanges = [...new Set(candidates.map(asset => asset.exchange))]
  const schedules = new Map(await Promise.all(exchanges.map(async exchange => [exchange, await client.calendar(exchange, start, day)] as const)))
  const benchmarkSessions = schedules.get('NYSE') ?? schedules.get('NASDAQ') ?? []
  const benchmarkDay = benchmarkSessions.filter(session => Date.parse(session.core_end) <= cutoff).at(-1)?.date
  if (!benchmarkDay) throw new Error('Günlük kıyas seansı doğrulanamadı.')
  const end = new Date(now).toISOString()
  signal.throwIfAborted()
  const benchmarkRows = await client.dailyBatch(['SPY'], feed, start, end)
  const benchmark = closedDailyBars(benchmarkRows.get('SPY') ?? [], benchmarkSessions, cutoff)
  const reference = rankUsDaily('SPY', benchmark.bars, benchmarkDay, 0)
  if (!reference || benchmark.missingSessions !== 0) throw new Error('Günlük SPY kıyas verisi eksik.')
  const opening = input.phase === 'open' ? benchmarkSessions.find(session => session.date === day) : undefined
  const openingAt = opening ? Date.parse(opening.core_start) : null
  let benchmarkOpeningReturn = 0
  if (input.phase === 'open') {
    if (openingAt === null || now - (feed === 'sip' ? 900_000 : 0) - 30_000 < openingAt + 900_000) throw new Error('Açılış mumu henüz tamamlanmadı.')
    const rows = await client.intraday(['SPY'], feed, new Date(openingAt).toISOString(), new Date(openingAt + 900_000).toISOString())
    const openingRank = applyUsOpeningRank(reference, rows.get('SPY') ?? [], openingAt, 0)
    if (!openingRank || openingRank.openingReturn === undefined) throw new Error('SPY açılış mumu eksik.')
    benchmarkOpeningReturn = openingRank.openingReturn
  }
  const ranked: UsUniverseRank[] = []
  const unavailable: string[] = []
  for (let offset = 0; offset < candidates.length; offset += 32) {
    signal.throwIfAborted()
    const batch = candidates.slice(offset, offset + 32)
    const rows = await client.dailyBatch(batch.map(asset => asset.symbol), feed, start, end)
    signal.throwIfAborted()
    const openingRows = openingAt === null ? null : await client.intraday(batch.map(asset => asset.symbol), feed,
      new Date(openingAt).toISOString(), new Date(openingAt + 900_000).toISOString())
    signal.throwIfAborted()
    for (const asset of batch) {
      const sessions = schedules.get(asset.exchange) ?? []
      const expected = sessions.filter(session => Date.parse(session.core_end) <= cutoff).at(-1)?.date
      const daily = closedDailyBars(rows.get(asset.symbol) ?? [], sessions, cutoff)
      // Require contiguous evidence in the latest 200 sessions, not before listing.
      const closed = sessions.filter(session => Date.parse(session.core_end) <= cutoff)
      const tail = closed.filter(session => Date.parse(session.core_end) >= Date.parse(closed.at(-1)?.core_end ?? '') - 364 * dayMs)
      const known = new Set(daily.bars.map(bar => marketDate.format(Date.parse(bar.at))))
      const result = expected === benchmarkDay && tail.length >= 240 && tail.every(session => known.has(session.date))
        ? rankUsDaily(asset.symbol, daily.bars, expected, reference.return20) : null
      const openingResult = result && openingAt !== null ? applyUsOpeningRank(result, openingRows?.get(asset.symbol) ?? [], openingAt, benchmarkOpeningReturn) : result
      if (openingResult) ranked.push(openingResult)
      else unavailable.push(asset.symbol)
    }
    input.onProgress?.(Math.min(offset + batch.length, candidates.length), candidates.length)
  }
  return { version: usUniverseRankVersion, session: benchmarkDay, feed, observedAt: new Date(Math.max(now, Date.now())).toISOString(),
    benchmarkClose: reference.close, eligible: candidates.length, ranked: ranked.sort((a, b) => b.score - a.score || b.dollarVolume - a.dollarVolume || a.symbol.localeCompare(b.symbol)),
    unavailable }
}
