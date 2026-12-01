import { startConnections } from './connections/runtime.ts'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tailscaleReadRequest, tailscaleUiConfigured, uiRequest } from './ui-request.ts'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveBistStatus, startBistRuntime } from './bist/runtime.ts'
import { serveBurkutEod, startBurkutEod } from './bist/burkut-eod.ts'
import { serveBorsapy, startBorsapy } from './bist/borsapy.ts'
import { serveOpportunities, startOpportunities } from './bist/opportunities.ts'
import { serveEodPrices, startEodPrices } from './bist/eod-prices.ts'
import { serveMarketCandles, startMarketCandles } from './bist/market-candles.ts'
import { serveBacktests, startBacktestRuntime } from './backtest/runtime.ts'
import { localBulletinRequest, serveBulletins, startBulletins } from './bulletins/runtime.ts'
import { serveDecisions, startDecisionRuntime } from './decision/runtime.ts'
import { serveFundamentals, startFundamentalRuntime } from './fundamental/runtime.ts'
import { serveNews, startNewsRuntime } from './news/runtime.ts'
import { serveStrategies, startStrategyRuntime } from './strategy/runtime.ts'
import { borsapyMonitorSource } from './monitor/borsapy.ts'
import { serveFundamentalStrategies, startFundamentalStrategies } from './monitor/fundamental.ts'
import { serveMonitor, startMonitor } from './monitor/runtime.ts'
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
const bulletins = startBulletins(env, host)
const monitor = startMonitor(monitorSource, {
  telegram: startMonitorTelegram(connections.telegramSettings), bulletinSnapshot: bulletins.decisionSnapshot,
  bulletinAnalysis: bulletins.analysisSnapshot,
})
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
const server = createServer(async (request, response) => {
  if (await connections.serve(request, response)) return
  const local = localBulletinRequest(request)
  const tailscaleRead = tailscaleReadRequest(request) && uiRequest(request)
  if (!local && !tailscaleRead && (bulletins.enabled || tailscaleUiConfigured)) {
    response.writeHead(403, { 'Cache-Control': 'no-store' }).end()
    return
  }
  if (serveBistStatus(request, response, runtime) || serveBulletins(request, response, bulletins, tailscaleRead) ||
    serveMonitor(request, response, monitor) ||
    await serveFundamentalStrategies(request, response, fundamentalStrategies) ||
    await serveEodPrices(request, response, eodPrices) ||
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
const stop = () => server.close(() => {
  void Promise.all([monitor.stop(), runtime.stop(), news.stop(), bulletins.stop(), strategy.stop(), fundamental.stop(), decisions.stop(), backtests.stop()])
})
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
