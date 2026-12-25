import { existsSync, mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BorsapyCatalog, BorsapyStatus } from '../../shared/borsapy.ts'
import { opportunitiesPath, opportunityPeriods } from '../../shared/opportunities.ts'
import type {
  OpportunityList, OpportunityMetric, OpportunityPeriod, OpportunityReport, OpportunityRow, OpportunitySignal,
  OpportunityStatus, OpportunityView,
} from '../../shared/opportunities.ts'
import { uiRequest } from '../ui-request.ts'
import { iso, localDay, opportunityCloseDay } from './calendar.ts'
import { validSymbol } from './provider.ts'

export interface MeasuredPeriod {
  date: string | null
  metrics: OpportunityMetric[]
}
interface Measurements {
  status: BorsapyStatus
  checked?: number
  fetchedAt?: string
  sampledAt?: string
  periods?: Record<OpportunityPeriod, MeasuredPeriod>
}
type FetchSource = () => Promise<{ list: BorsapyCatalog; raw: Measurements }>
const dayMs = 86_400_000
const dayString = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && iso(Date.parse(s)).slice(0, 10) === s
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function validMetric(row: OpportunityMetric) {
  return row && validSymbol(row.symbol) && positive(row.close) && positive(row.previousClose) &&
    positive(row.priorHigh) && row.priorHigh >= row.previousClose && positive(row.volumeRatio)
}

export function matchSignals(row: OpportunityMetric): OpportunitySignal[] {
  const signals: OpportunitySignal[] = []
  if (row.close > row.priorHigh) signals.push('breakout')
  if (row.close > row.previousClose && row.volumeRatio >= 1.5) signals.push('volume')
  return signals
}

function filterPeriod(input: MeasuredPeriod, list: BorsapyCatalog, checked: number, asOf: string): OpportunityList {
  if (!Array.isArray(input?.metrics) || input.metrics.length > checked ||
    (input.date === null ? input.metrics.length > 0 : !dayString(input.date) || input.date > asOf)) {
    throw new Error('Dönem doğrulanamadı.')
  }
  const seen = new Set<string>()
  const rows: OpportunityRow[] = []
  for (const row of input.metrics) {
    if (!validMetric(row) || !list.members.includes(row.symbol) || seen.has(row.symbol)) throw new Error('Hisse ölçümleri doğrulanamadı.')
    seen.add(row.symbol)
    const signals = matchSignals(row)
    if (signals.length) rows.push({ symbol: row.symbol, close: row.close, previousClose: row.previousClose,
      priorHigh: row.priorHigh, volumeRatio: row.volumeRatio, signals })
  }
  rows.sort((a, b) => b.signals.length - a.signals.length || b.volumeRatio - a.volumeRatio || a.symbol.localeCompare(b.symbol))
  return { date: input.date, covered: seen.size, missing: list.members.filter(symbol => !seen.has(symbol)), rows }
}

function createReport(list: BorsapyCatalog, raw: Measurements, now: number): OpportunityReport {
  const checked = raw.checked
  const time = Date.parse(raw.fetchedAt ?? '')
  const sampledAt = Date.parse(raw.sampledAt ?? raw.fetchedAt ?? '')
  if (list.members.length !== 100 || new Set(list.members).size !== 100 || !list.members.every(validSymbol) ||
    !dayString(list.referenceDate) || !raw.periods || typeof checked !== 'number' || !Number.isSafeInteger(checked) ||
    checked < 0 || checked > list.members.length || !Number.isFinite(time) || !Number.isFinite(sampledAt) ||
    sampledAt > time || time > now + 60_000) {
    throw new Error('Tarama kaydı doğrulanamadı.')
  }
  const asOf = localDay(sampledAt)
  const daily = filterPeriod(raw.periods.daily, list, checked, asOf)
  const weekly = filterPeriod(raw.periods.weekly, list, checked, asOf)
  if (daily.date && weekly.date && weekly.date > daily.date) throw new Error('Haftalık kapanış doğrulanamadı.')
  return { version: 1, fetchedAt: iso(time), total: list.members.length, checked,
    sampledAt: iso(sampledAt), listSource: list.listSource, referenceDate: list.referenceDate, periods: { daily, weekly } }
}

function reportStatus(report: OpportunityReport, now: number): OpportunityStatus {
  const { daily, weekly } = report.periods
  const today = localDay(now)
  if (!daily.covered && !weekly.covered) return 'NO_DATA'
  if (Date.parse(report.sampledAt ?? report.fetchedAt) < Date.parse(opportunityCloseDay(now) + 'T18:30:00+03:00') ||
    (daily.date && Date.parse(today) - Date.parse(daily.date) > 7 * dayMs) ||
    (weekly.date && Date.parse(today) - Date.parse(weekly.date) > 14 * dayMs)) return 'STALE'
  return report.checked < report.total || daily.missing.length || weekly.missing.length ||
    report.listSource === 'snapshot' ? 'PARTIAL' : 'READY'
}

function readRow(db: DatabaseSync): OpportunityReport | null {
  const row = db.prepare('SELECT report FROM opportunity_report WHERE id = 1').get()
  if (!row) return null
  const report: OpportunityReport = JSON.parse(String(row.report))
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 100
  if (report.version !== 1 || report.total !== 100 || !count(report.checked) || !dayString(report.referenceDate) ||
    !['borsapy', 'snapshot'].includes(report.listSource) || !Number.isFinite(Date.parse(report.fetchedAt)) ||
    (report.sampledAt !== undefined && (!Number.isFinite(Date.parse(report.sampledAt)) || Date.parse(report.sampledAt) > Date.parse(report.fetchedAt))) ||
    !opportunityPeriods.every(p => {
      const s = report.periods?.[p]
      return s && (dayString(s.date) || (s.date === null && !s.covered)) && count(s.covered) && s.covered <= report.checked &&
        Array.isArray(s.missing) && s.covered + s.missing.length === report.total && s.missing.every(validSymbol) &&
        Array.isArray(s.rows) && s.rows.length <= s.covered && s.rows.every(r => validMetric(r) && Array.isArray(r.signals) &&
          r.signals.length > 0 && r.signals.join(',') === matchSignals(r).join(','))
    })) throw new Error('Kayıtlı liste okunamadı.')
  return report
}

function withStore<T>(file: string, action: (db: DatabaseSync) => T): T {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout=3000')
    db.exec('CREATE TABLE IF NOT EXISTS opportunity_report (id INTEGER PRIMARY KEY CHECK(id = 1), report TEXT NOT NULL)')
    return action(db)
  } finally { db.close() }
}

function keepPrevious(previous: OpportunityReport, next: OpportunityReport) {
  const older = opportunityPeriods.some(key => (next.periods[key].date ?? '') < (previous.periods[key].date ?? ''))
  if (older) return true
  const sameDates = opportunityPeriods.every(key => previous.periods[key].date === next.periods[key].date)
  if (!sameDates) return false
  return previous.fetchedAt > next.fetchedAt || (previous.listSource === 'borsapy' && next.listSource === 'snapshot') ||
    opportunityPeriods.some(key => next.periods[key].covered < previous.periods[key].covered)
}

export function startOpportunities(fetchSource: FetchSource, file = resolve('runtime', 'firsatlar.sqlite'), clock = Date.now) {
  let pending: Promise<OpportunityView> | undefined

  function latest(): OpportunityView {
    try {
      const report = existsSync(file) ? withStore(file, readRow) : null
      return { status: report ? reportStatus(report, clock()) : 'EMPTY', report }
    } catch { return { status: 'STORAGE_ERROR', report: null } }
  }

  function failure(status: OpportunityStatus): OpportunityView {
    const { report } = latest()
    return { status, report, retained: Boolean(report) }
  }

  async function scan(): Promise<OpportunityView> {
    let source: Awaited<ReturnType<FetchSource>>
    try { source = await fetchSource() } catch { return failure('SOURCE_UNAVAILABLE') }
    const { raw, list } = source
    if (raw.status !== 'READY' && raw.status !== 'PARTIAL') {
      switch (raw.status) {
        case 'ACCESS_DENIED': case 'RATE_LIMITED': case 'SCHEMA_ERROR': case 'BUSY': case 'RUNTIME_MISSING': case 'NO_DATA':
          return failure(raw.status)
        default: return failure('SOURCE_UNAVAILABLE')
      }
    }
    let report: OpportunityReport
    try { report = createReport(list, raw, clock()) } catch { return failure('SCHEMA_ERROR') }
    const status = reportStatus(report, clock())
    if (status === 'NO_DATA') return failure(status)
    try {
      return withStore(file, db => {
        db.exec('BEGIN IMMEDIATE')
        let previous: OpportunityReport | null
        try { previous = readRow(db) } catch { previous = null }
        if (previous && keepPrevious(previous, report)) {
          db.exec('COMMIT')
          return { status: status === 'READY' ? reportStatus(previous, clock()) : status, report: previous, retained: true }
        }
        db.prepare('INSERT OR REPLACE INTO opportunity_report(id, report) VALUES (1, ?)').run(JSON.stringify(report))
        db.exec('COMMIT')
        return { status, report }
      })
    } catch { return { status: 'STORAGE_ERROR', report } }
  }
  function refresh() {
    if (!pending) pending = scan().finally(() => { pending = undefined })
    return pending
  }
  return { latest, refresh }
}

export async function serveOpportunities(req: IncomingMessage, res: ServerResponse, runtime: ReturnType<typeof startOpportunities>) {
  if (req.url?.split('?')[0] !== opportunitiesPath) return false
  res.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(req)) {
    res.writeHead(403).end()
  } else if (req.method === 'GET' || req.method === 'POST' || req.method === 'HEAD') {
    const body = req.method === 'HEAD' ? undefined : JSON.stringify(req.method === 'POST' ? await runtime.refresh() : runtime.latest())
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
  } else res.writeHead(405, { Allow: 'GET, POST, HEAD' }).end()
  return true
}
