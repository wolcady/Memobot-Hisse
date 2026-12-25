import { install,remember } from '../research/storage.ts'
import { bistPriceArchiveSchema } from '../bist/price-archive.ts'
import { installDelivery, delivery } from './delivery.ts'
import { mkdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { MarketSnapshot } from '../../shared/daily-analysis.ts'
import type { StrategyVersion, VersionedStrategyId } from '../../shared/strategy.ts'
import type { MonitorCandidate, MonitorReport, TradeRecord } from '../../shared/monitor.ts'
import { shiftDay } from '../bist/calendar.ts'
import { activeCandidates, closeOutcomes } from './screen.ts'
import { recommendationMemory } from '../research/recommendation-memory.ts'
import type { SessionBook } from './screen.ts'
import { signalJournal } from './signal-journal.ts'

export function monitorStore(file: string) {
  let db: DatabaseSync | undefined
  function open() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const created = new DatabaseSync(file)
    try {
      created.exec(`
        PRAGMA busy_timeout = 3000;
        CREATE TABLE IF NOT EXISTS scan_decision_audit (
          scan_id TEXT PRIMARY KEY, day TEXT NOT NULL, decided_at TEXT NOT NULL, payload BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS scan_decision_audit_day ON scan_decision_audit(day, decided_at);
        CREATE TABLE IF NOT EXISTS scan_books (day TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS monitor_latest_episode (symbol TEXT PRIMARY KEY, day TEXT NOT NULL,
          published TEXT NOT NULL, candidate TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS scan_reports (
          id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, published TEXT NOT NULL, value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS scan_reports_date ON scan_reports(day, kind);
        CREATE TABLE IF NOT EXISTS monitor_preferences (key TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS daily_market_analysis (day TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS monitor_trades (
          id TEXT PRIMARY KEY, symbol TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL, value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS monitor_trades_status ON monitor_trades(status, symbol);
        CREATE TABLE IF NOT EXISTS monitor_telegram_outbox (
          report_id TEXT PRIMARY KEY, target TEXT NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
        );
      `)
      installDelivery(created)
      install(created)
      created.exec(bistPriceArchiveSchema)
      db = created
      return db
    } catch (error) {
      created.close()
      throw error
    }
  }

  function book(day?: string) {
    const row = day
      ? open().prepare('SELECT value FROM scan_books WHERE day = ?').get(day)
      : open().prepare('SELECT value FROM scan_books ORDER BY day DESC LIMIT 1').get()
    return row ? JSON.parse(String(row.value)) as SessionBook : undefined
  }

  function earlier(day: string) {
    const row = open().prepare('SELECT value FROM scan_books WHERE day < ? ORDER BY day DESC LIMIT 1').get(day)
    return row ? JSON.parse(String(row.value)) as SessionBook : undefined
  }

  function saveBook(value: SessionBook) {
    remember(open(),value)
    open().prepare('INSERT OR REPLACE INTO scan_books(day, value) VALUES (?, ?)').run(value.date, JSON.stringify(value))
  }

  function saveEpisodeEntries(day: string, candidates: readonly MonitorCandidate[]) {
    if (!candidates.length) return
    const statement = open().prepare(`
      INSERT INTO monitor_latest_episode VALUES (?,?,?,?)
      ON CONFLICT(symbol) DO UPDATE SET day=excluded.day,published=excluded.published,candidate=excluded.candidate
      WHERE excluded.published > monitor_latest_episode.published
    `)
    for (const candidate of candidates) {
      statement.run(candidate.symbol, day, candidate.publishedAt, JSON.stringify(candidate))
    }
  }

  function earlierEpisodes(day: string) {
    return new Map(open().prepare('SELECT symbol,candidate FROM monitor_latest_episode WHERE day < ?').all(day)
      .map(row => [String(row.symbol), JSON.parse(String(row.candidate)) as MonitorCandidate]))
  }

  function saveDecisionAudit(book: SessionBook) {
    if (!book.lastScanAt) return
    const scanId = book.date + '/' + book.sample
    const accepted = activeCandidates(book).filter(row => row.decision?.scanId === scanId)
    const payload = gzipSync(JSON.stringify({ evaluations: book.evaluations, accepted }), { level: 3 })
    open().prepare('INSERT OR IGNORE INTO scan_decision_audit VALUES (?, ?, ?, ?)')
      .run(scanId, book.date, book.lastScanAt, payload)
  }

  function decisionAudit(scanId: string): { evaluations: SessionBook['evaluations']; accepted: ReturnType<typeof activeCandidates> } | null {
    const row = open().prepare('SELECT payload FROM scan_decision_audit WHERE scan_id = ?').get(scanId)
    return row?.payload instanceof Uint8Array ? JSON.parse(gunzipSync(row.payload).toString('utf8')) : null
  }

  const alerts = delivery(open)
  function saveReport(value: MonitorReport, telegramTarget: string | null = null, changed = true) {
    const db = open()
    const result = db.prepare('INSERT OR IGNORE INTO scan_reports(id, day, kind, published, value) VALUES (?, ?, ?, ?, ?)')
      .run(value.id, value.sessionDate, value.kind, value.publishedAt, JSON.stringify(value))
    if (result.changes) alerts.report(value, telegramTarget, changed)
  }

  function pendingTelegram(target: string, now: number) {
    const db = open()
    const horizon = new Date(now - 86_400_000).toISOString()
    db.prepare("DELETE FROM monitor_telegram_outbox WHERE report_id IN (SELECT id FROM scan_reports WHERE published < ?)").run(horizon)
    const row = db.prepare(`
      SELECT r.value, o.attempts FROM monitor_telegram_outbox o JOIN scan_reports r ON r.id = o.report_id
      WHERE o.target = ? AND o.next_at <= ? ORDER BY r.published, r.id LIMIT 1
    `).get(target, now)
    return row ? { report: JSON.parse(String(row.value)) as MonitorReport, attempts: Number(row.attempts) } : undefined
  }

  function finishTelegram(id: string) {
    open().prepare('DELETE FROM monitor_telegram_outbox WHERE report_id = ?').run(id)
  }

  function retryTelegram(id: string, nextAt: number) {
    open().prepare('UPDATE monitor_telegram_outbox SET attempts = attempts + 1, next_at = ? WHERE report_id = ?').run(nextAt, id)
  }

  function hasReport(id: string) {
    return Boolean(open().prepare('SELECT 1 FROM scan_reports WHERE id = ?').get(id))
  }

  function getReports() {
    return open().prepare('SELECT value FROM scan_reports ORDER BY published DESC, id DESC LIMIT 50').all()
      .map(row => JSON.parse(String(row.value)) as MonitorReport)
  }

  const journal = {
    dates() {
      return open().prepare(`SELECT day FROM scan_reports UNION SELECT day FROM daily_market_analysis ORDER BY day DESC LIMIT 30`)
        .all().map(row => String(row.day))
    },
    reports(day: string) {
      return open().prepare(`SELECT value FROM scan_reports WHERE day = ? AND kind NOT IN ('WEEKLY', 'HOURLY')
        ORDER BY published, id`).all(day).map(row => JSON.parse(String(row.value)) as MonitorReport)
    },
    signals(day: string, all = false) {
      const reports = open().prepare("SELECT value FROM scan_reports WHERE day BETWEEN ? AND ? AND kind <> 'WEEKLY' ORDER BY published, id")
        .all(all ? "0000-01-01" : shiftDay(day, -89), day).map(row => JSON.parse(String(row.value)) as MonitorReport)
      const current = book(day)
      const active = current ? closeOutcomes(current, new Map(), day + 'T23:59:59+03:00') : []
      return signalJournal(reports, trades(), day, active)
    },
    memory(day: string, at: string) {
      const reports = open().prepare("SELECT value FROM scan_reports WHERE day <= ? AND kind NOT IN ('WEEKLY', 'HOURLY') ORDER BY published, id")
        .all(day).map(row => JSON.parse(String(row.value)) as MonitorReport)
      const current = book(day) ?? earlier(day)
      const activations = current ? closeOutcomes(current, new Map(), at) : []
      const journal = signalJournal(reports, trades(), day, activations)
      return recommendationMemory(journal, reports, activeCandidates(current))
    },
    evaluations(day: string) { return book(day)?.evaluations ?? [] },
    trades() { return trades() },
    snapshot(day: string) {
      const row = open().prepare('SELECT value FROM daily_market_analysis WHERE day = ?').get(day)
      return row ? JSON.parse(String(row.value)) as MarketSnapshot : undefined
    },
    saveSnapshot(snapshot: MarketSnapshot) {
      open().prepare('INSERT OR REPLACE INTO daily_market_analysis(day, value) VALUES (?, ?)')
        .run(snapshot.date, JSON.stringify(snapshot))
    },
  }

  function weeklyOutcomes(from: string, through: string) {
    return open().prepare("SELECT value FROM scan_reports WHERE kind = 'CLOSE' AND day BETWEEN ? AND ? ORDER BY day").all(from, through)
      .flatMap(row => (JSON.parse(String(row.value)) as MonitorReport).outcomes)
  }

  function saveTrade(trade: TradeRecord) {
    open().prepare('INSERT OR REPLACE INTO monitor_trades(id, symbol, day, status, value) VALUES (?, ?, ?, ?, ?)')
      .run(trade.id, trade.symbol, trade.sessionDate, trade.status, JSON.stringify(trade))
  }

  function openTrades() {
    return open().prepare("SELECT value FROM monitor_trades WHERE status = 'OPEN' ORDER BY day, id").all()
      .map(row => JSON.parse(String(row.value)) as TradeRecord)
  }

  function trades() {
    return open().prepare('SELECT value FROM monitor_trades ORDER BY day, id').all()
      .map(row => JSON.parse(String(row.value)) as TradeRecord)
  }

  function hasTrade(id: string) {
    return Boolean(open().prepare('SELECT 1 FROM monitor_trades WHERE id = ?').get(id))
  }

  function transaction<T>(perform: () => T) {
    const sql = open()
    sql.exec('BEGIN IMMEDIATE')
    try {
      const result = perform()
      sql.exec('COMMIT')
      return result
    } catch (error) {
      sql.exec('ROLLBACK')
      throw error
    }
  }

  function supertrendEnabled() {
    return open().prepare("SELECT enabled FROM monitor_preferences WHERE key='supertrend'").get()?.enabled === 1
  }

  function setSupertrendEnabled(enabled: boolean) {
    open().prepare("INSERT OR REPLACE INTO monitor_preferences (key, enabled) VALUES ('supertrend', ?)").run(Number(enabled))
  }

  function strategyVersion(id: VersionedStrategyId): StrategyVersion {
    return open().prepare('SELECT enabled FROM monitor_preferences WHERE key = ?').get('version/' + id)?.enabled === 2 ? 'V2' : 'V1'
  }

  function saveStrategyVersion(id: VersionedStrategyId, version: StrategyVersion) {
    open().prepare('INSERT OR REPLACE INTO monitor_preferences (key, enabled) VALUES (?, ?)')
      .run('version/' + id, version === 'V2' ? 2 : 1)
  }

  return { alerts, open, journal, book, supertrendEnabled, setSupertrendEnabled, strategyVersion, saveStrategyVersion, earlier, saveBook, saveEpisodeEntries, earlierEpisodes, saveDecisionAudit, decisionAudit, saveReport, hasReport, getReports, weeklyOutcomes, transaction, saveTrade, openTrades, trades, hasTrade, pendingTelegram, finishTelegram, retryTelegram,
    close() { db?.close(); db = undefined } }
}
