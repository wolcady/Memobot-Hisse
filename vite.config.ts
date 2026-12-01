import { startConnections } from './server/connections/runtime.ts'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin, PreviewServer, ViteDevServer } from 'vite'
import { serveBistStatus, startBistRuntime } from './server/bist/runtime.ts'
import { serveBurkutEod, startBurkutEod } from './server/bist/burkut-eod.ts'
import { serveBorsapy, startBorsapy } from './server/bist/borsapy.ts'
import { serveOpportunities, startOpportunities } from './server/bist/opportunities.ts'
import { serveEodPrices, startEodPrices } from './server/bist/eod-prices.ts'
import { serveMarketCandles, startMarketCandles } from './server/bist/market-candles.ts'
import { serveBacktests, startBacktestRuntime } from './server/backtest/runtime.ts'
import { localBulletinRequest, serveBulletins, startBulletins } from './server/bulletins/runtime.ts'
import { serveDecisions, startDecisionRuntime } from './server/decision/runtime.ts'
import { serveFundamentals, startFundamentalRuntime } from './server/fundamental/runtime.ts'
import { serveNews, startNewsRuntime } from './server/news/runtime.ts'
import { serveStrategies, startStrategyRuntime } from './server/strategy/runtime.ts'
import { borsapyMonitorSource } from './server/monitor/borsapy.ts'
import { serveFundamentalStrategies, startFundamentalStrategies } from './server/monitor/fundamental.ts'
import { serveMonitor, startMonitor } from './server/monitor/runtime.ts'

function dataAgent(mode: string): Plugin {
  async function attach(server: ViteDevServer | PreviewServer, host: unknown) {
    const connections = await startConnections({ ...loadEnv(mode, process.cwd(), ''), ...process.env })
    const env = connections.env
    const monitorSource = borsapyMonitorSource(env)
    const bulletins = startBulletins(env, host)
    const monitor = startMonitor(monitorSource, { bulletinSnapshot: bulletins.decisionSnapshot, bulletinAnalysis: bulletins.analysisSnapshot })
    const fundamentalStrategies = startFundamentalStrategies(monitorSource)
    const runtime = startBistRuntime(env)
    const borsapy = startBorsapy(env)
    const opportunities = startOpportunities(borsapy.opportunityData)
    const eodPrices = startEodPrices(env)
    const burkutEod = startBurkutEod(connections.burkutKey, connections.requestBurkut)
    const marketCandles = startMarketCandles({
      intraday: { key: connections.dataCedarKey, request: connections.requestDataCedar },
      weekly: { key: connections.burkutKey, request: connections.requestBurkut },
    })
    const news = startNewsRuntime(env)
    const strategy = startStrategyRuntime(env, runtime, borsapy)
    const fundamental = startFundamentalRuntime(env)
    const decisions = startDecisionRuntime(env, { data: runtime, strategy, fundamental, news, bulletins })
    const backtests = startBacktestRuntime(env, runtime)
    server.middlewares.use((request, response, next) => {
      if (request.url?.startsWith('/api/bist/') && bulletins.enabled && !localBulletinRequest(request)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      if (serveBistStatus(request, response, runtime) || serveBulletins(request, response, bulletins) || serveMonitor(request, response, monitor)) return
      void (async () => {
        if (await connections.serve(request, response)) return
        if (await serveFundamentalStrategies(request, response, fundamentalStrategies) ||
          await serveEodPrices(request, response, eodPrices) || await serveBurkutEod(request, response, burkutEod) ||
          await serveMarketCandles(request, response, marketCandles) ||
          await serveBorsapy(request, response, borsapy) ||
          await serveOpportunities(request, response, opportunities) ||
          await serveNews(request, response, news) ||
          await serveStrategies(request, response, strategy) ||
          await serveFundamentals(request, response, fundamental) || await serveDecisions(request, response, decisions) ||
          await serveBacktests(request, response, backtests)) return
        next()
      })().catch(next)
    })
    server.httpServer?.once('close', () => {
      void Promise.all([monitor.stop(), runtime.stop(), news.stop(), bulletins.stop(), strategy.stop(), fundamental.stop(), decisions.stop(), backtests.stop()])
    })
  }
  return {
    name: 'memobot-bist',
    configureServer: (server) => attach(server, server.config.server.host ?? 'localhost'),
    configurePreviewServer: (server) => attach(server, server.config.preview.host ?? 'localhost'),
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), dataAgent(mode)],
  base: './',
}))
