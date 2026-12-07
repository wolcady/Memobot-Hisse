import { cache } from './server/research/storage.ts'
import { startResearch } from './server/research/runtime.ts'
import { serveResearch } from './server/research/http.ts'
import { servePortfolio, startPortfolio } from './server/portfolio/runtime.ts'
import { portfolioPath } from './shared/portfolio.ts'
import { serveClosingReports, startClosingReports } from './server/report/runtime.ts'
import { serveModels, startModelLibrary } from './server/statistics/runtime.ts'
import { startBrokerMail } from './server/mail/runtime.ts'
import { serveDailyAnalysis, startDailyAnalysis } from './server/analysis/runtime.ts'
import { startConnections } from './server/connections/runtime.ts'
import { startUsMarket } from './server/us/runtime.ts'
import { sharedStrategyWorkers } from './server/us/resource-scheduler.ts'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin, PreviewServer, ViteDevServer } from 'vite'
import { serveBistStatus, startBistRuntime } from './server/bist/runtime.ts'
import { serveBurkutEod, startBurkutEod } from './server/bist/burkut-eod.ts'
import { pythonWorker, serveBorsapy, startBorsapy } from './server/bist/borsapy.ts'
import { serveOpportunities, startOpportunities } from './server/bist/opportunities.ts'
import { serveMarketCandles, startMarketCandles } from './server/bist/market-candles.ts'
import { serveBacktests, startBacktestRuntime } from './server/backtest/runtime.ts'
import { serveIntradayPilot, startIntradayPilot } from './server/backtest/intraday-pilot.ts'
import { startStrategyReplay } from './server/backtest/strategy-replay-runtime.ts'
import { localBulletinRequest, serveBulletins, startBulletins } from './server/bulletins/runtime.ts'
import { serveDecisions, startDecisionRuntime } from './server/decision/runtime.ts'
import { serveFundamentals, startFundamentalRuntime } from './server/fundamental/runtime.ts'
import { serveNews, startNewsRuntime } from './server/news/runtime.ts'
import { serveStrategies, startStrategyRuntime } from './server/strategy/runtime.ts'
import { borsapyMonitorSource } from './server/monitor/borsapy.ts'
import { serveFundamentalStrategies, startFundamentalStrategies } from './server/monitor/fundamental.ts'
import { serveMonitor, serveStrategySettings, startMonitor } from './server/monitor/runtime.ts'

function dataAgent(mode: string): Plugin {
  async function attach(server: ViteDevServer | PreviewServer, host: unknown) {
    const connections = await startConnections({ ...loadEnv(mode, process.cwd(), ''), ...process.env })
    const env = connections.env
    const monitorSource = borsapyMonitorSource(env)
    const sharedWorkers = sharedStrategyWorkers(pythonWorker(env))
    const technicalWorker = sharedWorkers.bist
    const usMarket = startUsMarket(connections.paperCredentials, connections.secContact, sharedWorkers.us, { automate: false })
    const bulletins = startBulletins(env, host)
    const brokerMail = startBrokerMail(connections.gmailSettings)
    const monitor = startMonitor(monitorSource, { supertrendWorker: technicalWorker, emaWorker: technicalWorker, alphaWorker: technicalWorker, bulletinSnapshot: bulletins.decisionSnapshot, bulletinAnalysis: bulletins.analysisSnapshot, disclosures: brokerMail.events })
    const fundamentalStrategies = startFundamentalStrategies(monitorSource)
    const runtime = startBistRuntime(env)
    const borsapy = startBorsapy(env)
    const opportunities = startOpportunities(borsapy.opportunityData)
    const burkutEod = startBurkutEod(connections.burkutKey, connections.requestBurkut)
    const marketCandles = startMarketCandles({ key: connections.burkutKey, request: connections.requestBurkut })
    const news = startNewsRuntime(env)
    const dailyAnalysis = startDailyAnalysis({ source: monitorSource, monitor, broker: brokerMail,
      cacheDaily: (series,at)=>monitor.store.transaction(()=>cache(monitor.store.open(),series,at)),
      history: symbol => borsapy.history(symbol, '1d'), news: news.decisionSnapshot,
    })
    const portfolio = startPortfolio({ history: symbol => borsapy.history(symbol, '1d'),
      snapshot: monitor.journal.snapshot, disclosures: brokerMail.events, signals: monitor.journal.signals,
      intradayPrices: (symbols, day) => intradayPilot.portfolioPrices(symbols, day),
    })
    const models = startModelLibrary({ history: symbol => borsapy.history(symbol, '1d'), market: dailyAnalysis.view,
      snapshot: monitor.journal.snapshot, trades: monitor.journal.trades, signals: monitor.journal.signals, closingRegime: monitor.closingRegime,
    })
    const closingReports = startClosingReports({ research: day => research.report(day), view: dailyAnalysis.view, evaluations: monitor.journal.evaluations,
      trades: monitor.journal.trades, manual: portfolio.records, portfolio: portfolio.view, signals: monitor.journal.signals,
      snapshot: monitor.journal.snapshot, candles: (symbols, day) => intradayPilot.reportCandles(symbols, day), mail: connections.gmailSettings, auto: false,
    })
    const strategy = startStrategyRuntime(env, runtime, borsapy, monitor.strategyVersion)
    const fundamental = startFundamentalRuntime(env)
    const decisions = startDecisionRuntime(env, { data: runtime, strategy, fundamental, news, bulletins })
    const backtests = startBacktestRuntime(env, runtime)
    const intradayPilot = startIntradayPilot({ history: borsapy.intradayBatch, catalog: borsapy.catalog, busy: monitor.busy,
      prioritySymbols: ()=>[...new Set([...portfolio.openSymbols(),...research.activeSymbols()])] })
    const strategyReplay = startStrategyReplay({ bistSignals: monitor.journal.signals, bistCandles: intradayPilot.reportCandles,
      us: usMarket.replay, python: env.BORSAPY_PYTHON })
    const research = startResearch({monitor,source:monitorSource,candles:intradayPilot.reportCandles,auto:false})
    server.middlewares.use((request, response, next) => {
      if (request.url?.split('?')[0] === '/api/bist/research') { void serveResearch(request,response,research).catch(next);return }
      if (request.url?.split('?')[0] === portfolioPath) {
        void servePortfolio(request, response, portfolio).catch(next)
        return
      }
      if (request.url?.startsWith('/api/bist/') && bulletins.enabled && !localBulletinRequest(request)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      if (serveBistStatus(request, response, runtime) || serveBulletins(request, response, bulletins) || serveMonitor(request, response, monitor)) return
      void (async () => {
        if (await serveStrategySettings(request, response, monitor) || await connections.serve(request, response) ||
          await usMarket.serve(request, response) || await strategyReplay.serve(request, response)) return
        if (serveClosingReports(request, response, closingReports) ||
          serveIntradayPilot(request, response, intradayPilot) ||
          await serveDailyAnalysis(request, response, dailyAnalysis) ||
          await serveModels(request, response, models) ||
          await serveFundamentalStrategies(request, response, fundamentalStrategies) ||
          await serveBurkutEod(request, response, burkutEod) ||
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
      void research.stop().then(()=>closingReports.stop()).finally(() => Promise.all([
        dailyAnalysis.stop().finally(() => monitor.stop()), brokerMail.stop(), runtime.stop(), news.stop(), bulletins.stop(),
        strategy.stop(), fundamental.stop(), decisions.stop(), backtests.stop(), portfolio.stop(), intradayPilot.stop(), usMarket.close(), strategyReplay.close(),
      ]))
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
