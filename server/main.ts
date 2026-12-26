import { serveWatchdog, supervisorSecret, watchdogEvent } from './watchdog.ts'
import { openGuardState } from './risk/guard-state.ts'
import { serveGuard } from './risk/http.ts'
import { serveControlCenter } from './control-center/http.ts'
import { serveQuantFactors, serveQuantMarket, type QuantSources } from './quant/http.ts'
import { sessionDates } from './analysis/market.ts'
import { localDay } from './bist/calendar.ts'
import { cache } from './research/storage.ts'
import { startResearch } from './research/runtime.ts'
import { serveResearch } from './research/http.ts'
import { servePortfolio, startPortfolio } from './portfolio/runtime.ts'
import { archivedModelLiquidity, archivedModelPrice, serveModelPortfolio, startModelPortfolio } from './model-portfolio/runtime.ts'
import { serveClosingReports, startClosingReports } from './report/runtime.ts'
import { serveModels, startModelLibrary } from './statistics/runtime.ts'
import { startBrokerMail } from './mail/runtime.ts'
import { serveDailyAnalysis, startDailyAnalysis } from './analysis/runtime.ts'
import { startConnections } from './connections/runtime.ts'
import { startUsMarket } from './us/runtime.ts'
import { sharedStrategyWorkers } from './us/resource-scheduler.ts'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tailscaleReadRequest, tailscaleUiConfigured, uiRequest } from './ui-request.ts'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveBistStatus, startBistRuntime } from './bist/runtime.ts'
import { serveBurkutEod, startBurkutEod } from './bist/burkut-eod.ts'
import { pythonWorker, serveBorsapy, startBorsapy } from './bist/borsapy.ts'
import { serveOpportunities, startOpportunities } from './bist/opportunities.ts'
import { serveMarketCandles, startMarketCandles } from './bist/market-candles.ts'
import { serveBacktests, startBacktestRuntime } from './backtest/runtime.ts'
import { serveIntradayPilot, startIntradayPilot } from './backtest/intraday-pilot.ts'
import { startStrategyReplay } from './backtest/strategy-replay-runtime.ts'
import { localBulletinRequest, serveBulletins, startBulletins } from './bulletins/runtime.ts'
import { serveDecisions, startDecisionRuntime } from './decision/runtime.ts'
import { serveFundamentals, startFundamentalRuntime } from './fundamental/runtime.ts'
import { serveNews, startNewsRuntime } from './news/runtime.ts'
import { serveStrategies, startStrategyRuntime } from './strategy/runtime.ts'
import { borsapyMonitorSource } from './monitor/borsapy.ts'
import { serveFundamentalStrategies, startFundamentalStrategies } from './monitor/fundamental.ts'
import { serveMonitor, serveStrategySettings, startMonitor } from './monitor/runtime.ts'
import { startMonitorTelegram } from './monitor/telegram.ts'

const root = fileURLToPath(new URL('../dist', import.meta.url))
if (!(await stat(resolve(root, 'index.html')).catch(() => null))?.isFile()) {
  console.error('Üretim derlemesi bulunamadı. Önce npm run build çalıştırın.')
  process.exit(1)
}
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
}
const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT 1–65535 aralığında olmalı.')

const connections = await startConnections(process.env)
const env = connections.env
const monitorSource = borsapyMonitorSource(env)
const sharedWorkers = sharedStrategyWorkers(pythonWorker(env))
const technicalWorker = sharedWorkers.bist
const telegram = startMonitorTelegram(connections.telegramSettings)
// V6-RSK-006 guard durumu: kill switch, gunluk zarar latch'i ve mutabakat uyusmazligi.
// Kendi SQLite dosyasinda durur; guvenlik mekanizmasi istege bagli bir bilesene baglanamaz.
const guardState = openGuardState()
const usMarket = startUsMarket(connections.paperCredentials, connections.secContact, sharedWorkers.us,
  { telegram, researchCredentials: connections.researchCredentials, guard: guardState })
const bulletins = startBulletins(env, host)
const brokerMail = startBrokerMail(connections.gmailSettings)
const monitor = startMonitor(monitorSource, {
  supertrendWorker: technicalWorker, emaWorker: technicalWorker, alphaWorker: technicalWorker,
  telegram, bulletinSnapshot: bulletins.decisionSnapshot,
  bulletinAnalysis: bulletins.analysisSnapshot, disclosures: brokerMail.events,
})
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
const strategy = startStrategyRuntime(env, runtime, borsapy, monitor.strategyVersion)
const fundamental = startFundamentalRuntime(env)
const decisions = startDecisionRuntime(env, { data: runtime, strategy, fundamental, news, bulletins })
const backtests = startBacktestRuntime(env, runtime)
const intradayPilot = startIntradayPilot({ history: borsapy.intradayBatch, catalog: borsapy.catalog, busy: monitor.busy,
  prioritySymbols: ()=>[...new Set([...portfolio.openSymbols(),...research.activeSymbols()])] })
const strategyReplay = startStrategyReplay({ bistSignals: monitor.journal.signals, bistCandles: intradayPilot.reportCandles,
  us: usMarket.replay, python: env.BORSAPY_PYTHON })
const research = startResearch({monitor,source:monitorSource,candles:intradayPilot.reportCandles,auto:true})
const modelPortfolio = startModelPortfolio({
  guard: guardState,
  dates: monitor.journal.dates, reports: monitor.journal.reports,
  liquidity: (symbol, day, cutoff) => archivedModelLiquidity(monitor.store.open(), symbol, day, cutoff),
  price: (symbol, day, cutoff) => {
    if (symbol !== 'XU100') return archivedModelPrice(monitor.store.open(), symbol, day, cutoff)
    const snapshot = monitor.journal.snapshot(day)
    const close = snapshot && snapshot.observedAt <= cutoff ? snapshot.index.find(row => row.date === day)?.close : undefined
    return close === undefined ? archivedModelPrice(monitor.store.open(), symbol, day, cutoff) :
      { open: close, close, high: close, low: close, volume: null }
  },
})
const closingReports = startClosingReports({ research: day => research.report(day), view: dailyAnalysis.view, evaluations: monitor.journal.evaluations,
  trades: monitor.journal.trades, manual: portfolio.records, portfolio: portfolio.view, signals: monitor.journal.signals,
  snapshot: monitor.journal.snapshot, candles: (symbols, day) => intradayPilot.reportCandles(symbols, day), mail: connections.gmailSettings,
  refreshNews: brokerMail.tick,
  usClosing: usMarket.closingReport,
  bistModel: day => ({ view: modelPortfolio.view(), mark: modelPortfolio.dailyMark(day) }),
})
// V6 quant kutuphanesinin arsiv kaynaklari; iki uc da ayni kaynaklari kullanir.
const quantSources: QuantSources = {
  db: () => monitor.store.open(),
  catalog: () => borsapy.catalog(),
  sectors: () => Object.fromEntries((monitor.view().universe ?? []).map(row => [row.symbol, row.sector])),
  sessionDays: (count: number) => sessionDates(localDay(Date.now()), count),
}
const server = createServer(async (request, response) => {
  if (await serveWatchdog(request, response, usMarket.updateSafe, usMarket.optionsReady)) return
  if (await serveGuard(request, response, guardState)) return
  if (await serveResearch(request,response,research) || await connections.serve(request, response) ||
    await usMarket.serve(request, response) || await strategyReplay.serve(request, response) ||
    await servePortfolio(request, response, portfolio)) return
  const local = localBulletinRequest(request)
  const tailscaleRead = tailscaleReadRequest(request) && uiRequest(request)
  if (!local && !tailscaleRead && (bulletins.enabled || tailscaleUiConfigured)) {
    response.writeHead(403, { 'Cache-Control': 'no-store' }).end()
    return
  }
  if (serveBistStatus(request, response, runtime) || serveBulletins(request, response, bulletins, tailscaleRead) ||
    await serveStrategySettings(request, response, monitor) || serveMonitor(request, response, monitor) ||
    serveClosingReports(request, response, closingReports) ||
await serveQuantFactors(request, response, quantSources) ||
    await serveQuantMarket(request, response, quantSources) ||
    serveControlCenter(request, response, () => ({
      monitor: monitor.view(), model: modelPortfolio.view(),
      // V6-XPH-0032: Alpaca hesabi artik usMarket'in kendi 2 dakikalik arka plan dongusunden
      // (refreshAccountSnapshot) gelen son basarili anlik goruntu; sayfa yuklemesi yeni bir
      // broker cagrisi tetiklemez. Henuz hic basarili okuma yoksa null kalir ve Kontrol Merkezi
      // onu durust sekilde UNKNOWN raporlar. Yapilandirilmis olup olmadigi ayri bir bilgidir ve
      // DISABLED ile UNKNOWN'i ayirir.
      usPaper: usMarket.paperAccountSnapshot(), usConfigured: connections.paperCredentials() !== undefined,
      options: usMarket.optionPortfolio(),
      bistStaleAfterMs: 30 * 60_000, usStaleAfterMs: 5 * 60_000,
    })) ||
    serveModelPortfolio(request, response, modelPortfolio.view) ||
    serveIntradayPilot(request, response, intradayPilot) ||
    await serveDailyAnalysis(request, response, dailyAnalysis) ||
    await serveModels(request, response, models) ||
    await serveFundamentalStrategies(request, response, fundamentalStrategies) ||
    await serveBurkutEod(request, response, burkutEod) ||
    await serveMarketCandles(request, response, marketCandles) ||
    await serveBorsapy(request, response, borsapy) ||
    await serveOpportunities(request, response, opportunities) ||
    await serveNews(request, response, news) ||
    await serveStrategies(request, response, strategy) || await serveFundamentals(request, response, fundamental) ||
    await serveDecisions(request, response, decisions) || await serveBacktests(request, response, backtests)) return
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }

  try {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    const file = resolve(root, path === '/' ? 'index.html' : `.${path}`)
    if (!file.startsWith(root + sep)) {
      response.writeHead(404).end()
      return
    }
    const info = await stat(file).catch(() => null)
    if (!info?.isFile()) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size,
      'X-Content-Type-Options': 'nosniff',
    })
    if (request.method === 'HEAD') response.end()
    else createReadStream(file).on('error', () => response.destroy()).pipe(response)
  } catch {
    response.writeHead(400).end()
  }
})

server.listen(port, host, () => console.log(`Memobot Hisse · ${port}`))
let shuttingDown = false
const stop = () => {
  if (shuttingDown) return
  shuttingDown = true
  clearInterval(watchdogNotices)
  server.close(() => {
  modelPortfolio.stop()
  void research.stop().then(()=>closingReports.stop()).finally(() => Promise.all([
    dailyAnalysis.stop().finally(() => monitor.stop()), brokerMail.stop(), runtime.stop(), news.stop(), bulletins.stop(),
    strategy.stop(), fundamental.stop(), decisions.stop(), backtests.stop(), portfolio.stop(), intradayPilot.stop(), usMarket.close(), strategyReplay.close(),
  ])).finally(() => process.exit(0))
  })
  server.closeIdleConnections()
}
let lastWatchdogEvent: string | undefined
const watchdogNotices = setInterval(() => {
  const event = watchdogEvent()
  if (event && event.id !== lastWatchdogEvent && process.env.MEMOBOT_WATCHDOG_SECRET && telegram.target()) {
    lastWatchdogEvent = event.id
    void telegram.notify?.(event.message, AbortSignal.timeout(30000))
  }
}, 15000)
watchdogNotices.unref()
process.on('message', (message: unknown) => {
  const data = message as { type?: string; secret?: string } | null
  if (data?.type === 'watchdog-stop' && supervisorSecret(data.secret)) stop()
})
process.once('disconnect', () => { if (process.env.MEMOBOT_WATCHDOG_SECRET) stop() })
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
