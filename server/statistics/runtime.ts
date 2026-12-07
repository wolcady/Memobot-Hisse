import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BorsapyHistory } from '../../shared/borsapy.ts'
import type { DailyAnalysisView, MarketSnapshot } from '../../shared/daily-analysis.ts'
import { canonicalStrategyId, modelLinkCatalog, modelsPath, modelStrategyId, strategyModelNames } from '../../shared/models.ts'
import type { ModelLibraryView } from '../../shared/models.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { strategyJournal } from '../monitor/signal-journal.ts'
import type { TradeRecord } from '../../shared/monitor.ts'
import { validSymbol } from '../bist/provider.ts'
import { marketRegime } from '../monitor/context.ts'
import { closedNetR, uniqueClosedEvidence } from '../monitor/evidence-outcomes.ts'
import { performanceStats } from '../monitor/ledger.ts'
import { uiRequest } from '../ui-request.ts'
import { approvedStatistics, qualificationIsReady } from '../monitor/statistics-v2.ts'
import { modelObservations } from './observations.ts'

interface Options {
  history(symbol: string): Promise<BorsapyHistory>
  market(): DailyAnalysisView
  snapshot(day: string): MarketSnapshot | undefined
  trades(): TradeRecord[]
  signals?: (day: string) => SignalJournalRow[]
  closingRegime?: () => { day: string; regime?: string } | null
}

export function startModelLibrary({ history, market, snapshot, trades, signals, closingRegime }: Options) {
  async function view(symbol: string | null): Promise<ModelLibraryView> {
    const analysis = market()
    const marketDay = analysis.date
    const sessions = marketDay ? snapshot(marketDay) : undefined
    const warm = closingRegime?.()
    const regime = warm && warm.day === marketDay && warm.regime ? warm.regime : sessions?.index.length ? marketRegime(sessions.index.map(row =>
      ({ ...row, open: row.close, high: row.close, low: row.close, volume: null }))).regime : undefined
    const sample = trades()
    const performance = Object.keys(strategyModelNames).map(strategy => {
      const stats = performanceStats(sample.filter(row => row.signals.some(id => modelStrategyId(id) === strategy)))
      return { strategy, sample: stats.trades, winRate: stats.winRate, low: stats.winRateLow, high: stats.winRateHigh, expectancyR: stats.expectancyR }
    })
    const result = symbol ? await history(symbol).catch(() => null) : null
    const bars = result?.rows.filter(row => row.symbol === symbol && (!marketDay || row.start <= marketDay))
      .sort((a, b) => a.start.localeCompare(b.start)) ?? []
    const observed = modelObservations(bars, undefined, regime)
    const rank = analysis.market?.ranking.rows.find(row => row.symbol === symbol)
    if (rank && analysis.market?.checked === analysis.market?.total)
      observed.push({ id: 'SM24', metric: 'S19 BIST sırası', value: rank.rank, sample: analysis.market!.ranking.eligible })
    const checkedAt = Date.now()
    const qualifiedLinks = approvedStatistics.filter(rule => qualificationIsReady(rule, checkedAt)).map(rule => ({
      model: rule.model, strategyKey: rule.strategyKey, strategyVersion: rule.strategyVersion, version: rule.version,
      validationCount: rule.validationCount, maximumPoints: rule.maximumPoints, approvedAt: rule.approvedAt,
    }))
    const closedByStrategy = new Map<string, number>()
    for (const trade of uniqueClosedEvidence(sample, checkedAt)) {
      if (closedNetR(trade) === null) continue
      const structured = [trade.primaryStrategy, ...(trade.supportingStrategies ?? [])]
      const keys = new Set(structured.flatMap(row =>
        row?.strategy_version && row.timeframe ? canonicalStrategyId(row.strategy_id) ?? [] : []))
      for (const key of keys) closedByStrategy.set(key, (closedByStrategy.get(key) ?? 0) + 1)
    }
    const roleEvidence = modelLinkCatalog.map<NonNullable<ModelLibraryView['roleEvidence']>[number]>(link => ({
      model: link.model, strategyKey: link.strategyKey, role: link.role,
      closedSamples: canonicalStrategyId(link.strategyKey) ?
        closedByStrategy.get(link.strategyKey) ?? 0 : null,
      status: link.role === 'TECHNICAL' ?
        qualifiedLinks.some(rule => rule.model === link.model && rule.strategyKey === link.strategyKey) ?
          'APPROVED_TECHNICAL' : 'NEEDS_TECHNICAL_EVIDENCE' :
        link.role === 'RISK' ? 'RISK_MEASUREMENT' : link.role,
    }))
    return { day: bars.at(-1)?.start ?? marketDay, symbol, observed, performance, qualifiedLinks, roleEvidence,
      strategyPeriods: marketDay ? strategyJournal(signals?.(marketDay) ?? [], marketDay) : undefined }
  }
  return { view }
}

export async function serveModels(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startModelLibrary>) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.pathname !== modelsPath) return false
  response.setHeader('Cache-Control', 'no-store')
  const symbol = url.searchParams.get('symbol')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET') response.writeHead(405, { Allow: 'GET' }).end()
  else if (symbol !== null && !validSymbol(symbol)) response.writeHead(400).end()
  else {
    try { response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(await runtime.view(symbol))) }
    catch { response.writeHead(503).end() }
  }
  return true
}
