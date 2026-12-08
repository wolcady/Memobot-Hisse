import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { MonitorEvaluation, TradeRecord } from '../../shared/monitor.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import type { CandleSource, SnapshotSource } from './evidence.ts'
import type { PortfolioTrade } from '../../shared/portfolio.ts'
import { closingReportPath } from '../../shared/closing-report.ts'
import type { ClosingReportStatus, ReportDeliveryState } from '../../shared/closing-report.ts'
import { iso, localDay, shiftDay } from '../bist/calendar.ts'
import type { BulletinMailbox } from '../bulletins/config.ts'
import { uiRequest } from '../ui-request.ts'
import type { ModelPortfolioView } from '../../shared/model-portfolio.ts'
import { modelSummary, modelMarkdown, type ModelMark } from './model-summary.ts'
import { usModelSummary } from './model-summary.ts'
import type { UsClosingReport } from '../us/closing-report.ts'
import { optionClosingMarkdown } from '../us/option-closing-report.ts'
import { buildReport, markdownReport } from './content.ts'
import { reportNames, sendClosingReport } from './smtp.ts'
import type { ReportFiles } from './smtp.ts'

interface Options {
  usClosing?: (day: string) => Promise<{ state: 'WAITING' | 'CLOSED' | 'HOLIDAY' | 'UNAVAILABLE'; report?: UsClosingReport }>
  bistModel?: (day: string) => { view: ModelPortfolioView; mark: ModelMark | null }
  research?: (day:string)=>ReturnType<ReturnType<typeof import('../research/runtime.ts').startResearch>['report']>
  view(day: string): DailyAnalysisView
  evaluations(day: string): MonitorEvaluation[]
  trades(): TradeRecord[]
  manual(day: string): PortfolioTrade[]
  portfolio(day: string): Promise<unknown>
  signals?: (day: string) => SignalJournalRow[]
  snapshot?: SnapshotSource
  candles?: CandleSource
  mail: () => BulletinMailbox | string
  refreshNews?: () => Promise<void>
  file?: string
  clock?: () => number
  auto?: boolean
  send?: typeof sendClosingReport
}

export function startClosingReports({ view, evaluations, trades, manual, portfolio, mail, research, refreshNews, signals, snapshot, candles, usClosing, bistModel,
  file = resolve('runtime', 'bist-closing-reports.sqlite'), clock = Date.now, auto = true, send = sendClosingReport }: Options) {
  let db: DatabaseSync | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let stopped = false
  function database() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const next = new DatabaseSync(file)
    next.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS reports (day TEXT PRIMARY KEY, created TEXT NOT NULL," +
      "json TEXT NOT NULL, markdown TEXT NOT NULL, state TEXT NOT NULL, delivered TEXT, next INTEGER NOT NULL DEFAULT 0);")
    next.exec('CREATE TABLE IF NOT EXISTS bist_model_marks(day TEXT PRIMARY KEY, value TEXT NOT NULL)')
    if (auto) next.exec("UPDATE reports SET state='UNCERTAIN' WHERE state='SENDING'")
    return db = next
  }
  function status(day: string): ClosingReportStatus {
    const row = database().prepare('SELECT created,state,delivered FROM reports WHERE day=?').get(day)
    return { day, createdAt: row ? String(row.created) : null, state: (row?.state as ReportDeliveryState | undefined) ?? 'WAITING',
      deliveredAt: row?.delivered ? String(row.delivered) : null }
  }
  function get(day: string): ReportFiles | null {
    const row = database().prepare('SELECT json,markdown FROM reports WHERE day=?').get(day)
    return row ? { day, json: String(row.json), markdown: String(row.markdown) } : null
  }
  const nyDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
  async function step() {
    const now = clock()
    const today = usClosing ? nyDate.format(now) : localDay(now)
    const sql = database()
    const pending = usClosing ? sql.prepare("SELECT day FROM reports WHERE day<? AND state IN ('WAITING','PENDING','RETRY') AND next<=? ORDER BY day LIMIT 1").get(today, now) : undefined
    const day = pending ? String(pending.day) : today
    let files = get(day)
    if (!files) {
      let analysis = view(day)
      const close = analysis.reports.find(row => row.kind === 'CLOSE')
      if (!close || close.sessionDate !== day) return
      const ready = analysis.market && analysis.market.checked >= analysis.market.total
      if (!ready && now < Date.parse(close.publishedAt) + 40 * 60_000) return
      await refreshNews?.().catch(() => {})
      if (stopped) return
      analysis = view(day)
      const positions = await portfolio(day).catch(() => null)
      if (stopped) return
      const document = buildReport({ day, research:research?.(day), generatedAt: iso(clock()), view: analysis, evaluations: evaluations(day),
        trades: trades(), manual: manual(day), portfolio: positions, signals: signals?.(day), snapshot, candles, historyView: view })
      const model = bistModel?.(day)
      if (model?.mark) sql.prepare('INSERT OR REPLACE INTO bist_model_marks VALUES (?,?)').run(day, JSON.stringify(model.mark))
      const marks = sql.prepare('SELECT value FROM bist_model_marks WHERE day<=? ORDER BY day').all(day).map(row => JSON.parse(String(row.value)) as ModelMark)
      const modelReport = model ? modelSummary('TRY', day, model.view.account, marks, model.view.revisions ?? []) : null
      const frozen = { ...document, model_portfolio: modelReport }
      sql.prepare("INSERT OR IGNORE INTO reports(day,created,json,markdown,state) VALUES (?,?,?, ?,?)")
        .run(day, document.generated_at, JSON.stringify(frozen, null, 2), markdownReport(document) + (modelReport ? modelMarkdown('BIST Model Portföy', modelReport) : ''), usClosing ? 'WAITING' : 'PENDING')
      files = get(day)
    }
    if (usClosing && files && status(day).state === 'WAITING') {
      const us = await usClosing(day).catch(() => ({ state: 'UNAVAILABLE' as const, report: undefined }))
      if (stopped) return
      if (us.state === 'WAITING' || us.state === 'UNAVAILABLE') {
        sql.prepare('UPDATE reports SET next=? WHERE day=?').run(now + 5 * 60_000, day)
        return
      }
      const bist = JSON.parse(files.json)
      const combined = { ...bist, report_type: 'memobot_bist_us_daily_v1', schema_version: 3,
        BIST: bist, US: us.report ? { ...us.report, modelPortfolioSummary: us.report.modelPortfolio ? usModelSummary(day, us.report.modelPortfolio) : null } : { day, state: us.state }, OPTIONS: us.report?.options??{day,state:us.state==='HOLIDAY'?'HOLIDAY':'UNAVAILABLE',currency:'USD'}, SYSTEM: { generatedAt: iso(clock()), usState: us.state, optionsState:us.report?.options?.state??(us.state==='HOLIDAY'?'HOLIDAY':'UNAVAILABLE') } }
      const report = us.report
      const modelReport = report?.modelPortfolio ? usModelSummary(day, report.modelPortfolio) : null
      const extra = report ? [
        '', '## ABD · ' + day + ' (USD)', '',
        'Tarama: ' + report.summary.scans + ' · Benzersiz sinyal: ' + report.summary.uniqueSignals,
        'AL: ' + report.summary.buys + ' · SAT: ' + report.summary.sells + ' · Veri eksik satır: ' + report.summary.missingRows,
        'Geniş evren: ' + report.ranking.rankedCount + '/' + report.ranking.eligible,
        '', '### Top 100 kapanış listesi', '',
        '| Hisse | Puan | 52 hafta zirve | 52 hafta dip |', '| --- | --- | --- | --- |',
        ...report.ranking.top.map(row => '| ' + row.symbol + ' | ' + row.score + ' | ' + (row.high52 ?? '—') + ' | ' + (row.low52 ?? '—') + ' |'),
        '', '### PAPER emirleri (gerçekleşen brüt USD, net PnL değil)',
        ...report.orders.map(row => '- ' + row.symbol + ' · ' + row.state + ' · ' + (row.realizedGrossUsd ?? '—')),
        '', 'Ayrıntılı taramalar, ileri izleme ve piyasa verileri JSON ekinde.'
      ].join('\n') : '\n## ABD\nResmî seans yok (tatil).\n'
      sql.prepare("UPDATE reports SET json=?,markdown=?,state='PENDING' WHERE day=? AND state='WAITING'")
        .run(JSON.stringify(combined, null, 2), files.markdown + extra + '\n' + (modelReport ? modelMarkdown('ABD Model Portföy', modelReport) : '') + optionClosingMarkdown(report?.options,us.state), day)
      files = get(day)
    }
    const config = mail()
    if (!files || typeof config === 'string' || config.host.toLowerCase() !== 'imap.gmail.com' ||
      !/^[A-Z0-9.!#$%&'*+/=?^_{}|~-]+@gmail\.com$/i.test(config.user) || stopped) return
    const claim = sql.prepare("UPDATE reports SET state='SENDING' WHERE day=? AND state IN ('PENDING','RETRY') AND next<=?").run(day, now)
    if (!claim.changes) return
    try {
      await send(config, files)
      sql.prepare("UPDATE reports SET state='SENT', delivered=? WHERE day=?").run(iso(clock()), day)
    } catch (error) {
      const e = error as { command?: string; code?: string; responseCode?: number }
      const definitelyFailed = e.command === 'CONN' || e.command === 'EHLO' || e.command?.startsWith('AUTH') ||
        e.command === 'MAIL FROM' || e.command === 'RCPT TO' ||
        (e.code === 'EENVELOPE' && e.responseCode !== undefined)
      sql.prepare('UPDATE reports SET state=?, next=? WHERE day=?').run(definitelyFailed ? 'RETRY' : 'UNCERTAIN',
        clock() + 15 * 60_000, day)
    }
  }
  function tick() {
    if (stopped) return Promise.resolve()
    return running ??= step().catch(() => {}).finally(() => { running = undefined })
  }
  function run() {
    void tick().finally(() => {
      if (!stopped) { timer = setTimeout(run, 25_000); timer.unref() }
    })
  }
  if (auto) run()
  return { tick, status, get, async stop() { stopped = true; clearTimeout(timer); await running; db?.close() } }
}

export function serveClosingReports(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startClosingReports>) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.pathname !== closingReportPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) { response.writeHead(403).end(); return true }
  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return true }
  const day = url.searchParams.get('date') ?? localDay(Date.now())
  const format = url.searchParams.get('format')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || shiftDay(day, 0) !== day ||
    (format !== null && format !== 'json' && format !== 'md')) { response.writeHead(400).end(); return true }
  try {
    if (format) {
      const report = runtime.get(day), names = reportNames(day)
      if (!report) response.writeHead(404).end()
      else response.writeHead(200, { 'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8',
        'Content-Disposition': 'attachment; filename="' + (format === 'json' ? names.json : names.markdown) + '"',
        'X-Content-Type-Options': 'nosniff' }).end(request.method === 'HEAD' ? undefined : format === 'json' ? report.json : report.markdown)
    } else response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(request.method === 'HEAD' ? undefined : JSON.stringify(runtime.status(day)))
  } catch { response.writeHead(503).end() }
  return true
}
