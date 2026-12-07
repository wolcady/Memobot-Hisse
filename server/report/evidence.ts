import type { MarketSnapshot, DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { BrokerDisclosure } from '../../shared/disclosure.ts'
import type { PortfolioView } from '../../shared/portfolio.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { analyzeMarket } from '../analysis/market.ts'
import { shiftDay } from '../bist/calendar.ts'

export interface ReportCandle {
  start: string
  closedAt: string
  observedAt: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}
export type CandleSource = (symbols: string[], day: string) => Record<string, ReportCandle[]>
export type SnapshotSource = (day: string) => MarketSnapshot | undefined

function kapRelative(publishedAt: string | null, stock: ReportCandle[], index: ReportCandle[]) {
  if (!publishedAt) return null
  const timestamp = Date.parse(publishedAt)
  if (!Number.isFinite(timestamp)) return null
  const start = index.filter(row => Date.parse(row.closedAt) <= timestamp).at(-1)
  const end = index.find(row => Date.parse(row.closedAt) >= timestamp + 3600000)
  if (!start || !end || timestamp - Date.parse(start.closedAt) > 900000 || Date.parse(end.closedAt) - timestamp > 4500000) return null
  const a = stock.find(row => row.closedAt === start.closedAt)
  const b = stock.find(row => row.closedAt === end.closedAt)
  if (!a || !b) return null
  const stockPercent = (b.close / a.close - 1) * 100
  const indexPercent = (end.close / start.close - 1) * 100
  return { from: start.closedAt, through: end.closedAt, stockPercent, indexPercent, excessPctPoints: stockPercent - indexPercent }
}

export function officialDisclosures(events: BrokerDisclosure[], bars: Record<string, ReportCandle[]> = {}) {
  const grouped = new Map<string, BrokerDisclosure[]>()
  for (const event of events) {
    const list = grouped.get(event.id) ?? []
    const old = list.findIndex(row => row.symbol === event.symbol)
    if (old < 0) list.push(event)
    else if (event.observedAt < list[old].observedAt) list[old] = event
    grouped.set(event.id, list)
  }
  return [...grouped].map(([id, entries]) => {
    const ordered = [...entries].sort((a, b) => a.observedAt.localeCompare(b.observedAt))
    const stamps = [...new Set(entries.flatMap(row => row.publishedAt ? [row.publishedAt] : []))]
    const publishedAt = stamps.length === 1 ? stamps[0] : null
    return { id, url: ordered[0].url, publishedAt, firstSeenAt: ordered[0].observedAt,
      publishedAtStatus: stamps.length > 1 ? 'CONFLICT' : publishedAt ? 'VERIFIED' : 'MISSING',
      symbols: ordered.map(row => ({ ...row, relativeAfterAnnouncement: kapRelative(publishedAt, bars[row.symbol] ?? [], bars.XU100 ?? []) })) }
  })
}

export function charts(day: string, generatedAt: string, view: DailyAnalysisView, proposals: SignalJournalRow[],
  portfolio: PortfolioView | null, snapshot?: SnapshotSource, candles?: CandleSource) {
  const previous = Array.from({ length: 29 }, (_, i) => shiftDay(day, i - 29)).flatMap(date => {
    const raw = snapshot?.(date)
    return raw ? [{ day: date, market: analyzeMarket(raw, []) }] : []
  })
  const markets = [...previous, ...(view.market ? [{ day, market: view.market }] : [])]
  const events = view.disclosures ?? []
  const selected = proposals.filter(row => row.day === day)
    .sort((a, b) => b.candidate.combinedScore - a.candidate.combinedScore || a.candidate.symbol.localeCompare(b.candidate.symbol)).slice(0, 10)
  const symbols = [...new Set([...selected.map(row => row.candidate.symbol),
    ...events.filter(row => row.publishedAt).map(row => row.symbol), 'XU100'])]
  const series = candles?.(symbols, day) ?? {}
  const portfolioSectors = new Map<string, { realized: number; unrealized: number | null }>()
  for (const row of portfolio?.analytics?.contribution ?? []) {
    const sector = row.sector ?? 'Bilinmiyor'
    const old = portfolioSectors.get(sector) ?? { realized: 0, unrealized: 0 }
    portfolioSectors.set(sector, { realized: old.realized + row.realized,
      unrealized: old.unrealized === null || row.unrealized === null ? null : old.unrealized + row.unrealized })
  }
  return { timezone: 'Europe/Istanbul',
    sectors: { source: 'borsapy · arşivlenmiş piyasa kesitleri', timeframe: '1d', units: 'percent / percentage_points',
      updatedAt: markets.at(-1)?.market.observedAt ?? null,
      points: markets.map(row => ({ day: row.day, observations: row.market.checked, universe: row.market.total,
        benchmarkFiveSessions: row.market.indexWeek, benchmarkDaily: row.market.indexDay, sectors: row.market.sectors })) },
    portfolio: { source: 'Gerçek işlem defteri, nakit hareketleri ve borsapy kapanışları', timeframe: '1d',
      units: { equity: 'TRY', contribution: 'TRY', return: 'percent', drawdown: 'percent' }, updatedAt: generatedAt,
      scope: 'En çok 61 seans · para hareketleri seans sonu kabul edilir · fiyat ve nakit kapsamı zorunludur',
      points: portfolio?.analytics?.equity ?? [], symbols: portfolio?.analytics?.contribution ?? [],
      sectors: [...portfolioSectors].map(([sector, totals]) => ({ sector, ...totals })) },
    candidates: { source: 'Yerel borsapy mum arşivi, sinyal günlüğü, işlem defteri', timeframe: '15m',
      scope: 'BIST sürekli işlem seansındaki kapanmış mumlar · en yüksek puanlı 10 aday',
      units: { price: 'TRY', volume: 'shares', timestamp: 'ISO-8601 UTC' },
      updatedAt: Object.values(series).flat().map(row => row.observedAt).sort().at(-1) ?? null,
      benchmark: series.XU100 ?? [],
      series: selected.map(row => ({ signal_id: row.signal_id, symbol: row.candidate.symbol,
        modelTriggerAt: row.trade?.activatedAt ?? row.outcome?.activatedAt ?? null,
        modelEntry: row.trade?.entry ?? row.outcome?.modelEntry ?? null,
        plannedEntry: row.candidate.entry, stop: row.candidate.stop, target: row.candidate.target,
        evidenceCandle: row.candidate.technicalEvidence?.candle ?? null,
        fills: portfolio?.trades.filter(fill => fill.match?.id === row.signal_id).map(fill =>
          ({ trade_id: fill.id, at: fill.executedAt ?? null, price: fill.price, quantity: fill.quantity })) ?? [],
        bars: series[row.candidate.symbol] ?? [] })) },
    kap: officialDisclosures(events, series),
  }
}
