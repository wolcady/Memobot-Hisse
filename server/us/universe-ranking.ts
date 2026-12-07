import type { UsAsset, UsDailyBar, UsStockFeed } from '../../shared/us-market.ts'
import { closedDailyBars, type alpacaPaperClient } from './alpaca.ts'

export const usUniverseRankVersion = 'us-universe-daily-pilot-1'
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
  drawdown52: number
}

/** Daily ranking only; a high rank is not an entry signal. No imputation of missing evidence. */
export function rankUsDaily(symbol: string, bars: readonly UsDailyBar[], expectedDay: string, benchmarkReturn20: number): UsUniverseRank | null {
  if (bars.length < 200 || !Number.isFinite(benchmarkReturn20)) return null
  const values = bars.slice(-252)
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
  const peak = Math.max(...values.map(row => row.high))
  const drawdown52 = 1 - last.close / peak
  const low = Math.min(...recent.map(row => row.low))
  const high = Math.max(...recent.map(row => row.high))
  const location = high > low ? (last.close - low) / (high - low) : 0.5
  const above50 = last.close > ma50
  const above200 = last.close > ma200
  const score = Math.round(
    25 * ((Number(above50) + Number(above200) + Number(ma50 > ma200)) / 3) +
    20 * clamp(0.5 + return20 / 0.2) +
    20 * clamp((Math.log10(dollarVolume) - 5) / 3) +
    15 * clamp(location) +
    10 * clamp(0.5 + (return20 - benchmarkReturn20) / 0.2) +
    10 * clamp(1 - volatility20 / 0.06)
  )
  return { symbol, score, close: last.close, asOf: last.at, above50, above200, dollarVolume, return20, volatility20, drawdown52 }
}

export async function buildUsUniverseRanking(input: {
  client: Pick<ReturnType<typeof alpacaPaperClient>, 'dailyBatch' | 'calendar'>
  candidates: readonly UsAsset[]
  feed: UsStockFeed
  now: number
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
  const ranked: UsUniverseRank[] = []
  const unavailable: string[] = []
  for (let offset = 0; offset < candidates.length; offset += 32) {
    signal.throwIfAborted()
    const batch = candidates.slice(offset, offset + 32)
    const rows = await client.dailyBatch(batch.map(asset => asset.symbol), feed, start, end)
    signal.throwIfAborted()
    for (const asset of batch) {
      const sessions = schedules.get(asset.exchange) ?? []
      const expected = sessions.filter(session => Date.parse(session.core_end) <= cutoff).at(-1)?.date
      const daily = closedDailyBars(rows.get(asset.symbol) ?? [], sessions, cutoff)
      // Require contiguous evidence in the latest 200 sessions, not before listing.
      const tail = sessions.filter(session => Date.parse(session.core_end) <= cutoff).slice(-200)
      const known = new Set(daily.bars.map(bar => marketDate.format(Date.parse(bar.at))))
      const result = expected === benchmarkDay && tail.length === 200 && tail.every(session => known.has(session.date))
        ? rankUsDaily(asset.symbol, daily.bars, expected, reference.return20) : null
      if (result) ranked.push(result)
      else unavailable.push(asset.symbol)
    }
    input.onProgress?.(Math.min(offset + batch.length, candidates.length), candidates.length)
  }
  return { version: usUniverseRankVersion, session: benchmarkDay, feed, observedAt: new Date(Math.max(now, Date.now())).toISOString(),
    eligible: candidates.length, ranked: ranked.sort((a, b) => b.score - a.score || b.dollarVolume - a.dollarVolume || a.symbol.localeCompare(b.symbol)),
    unavailable }
}
