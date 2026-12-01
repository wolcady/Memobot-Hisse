import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { MonitorReport } from '../../shared/monitor.ts'
import type { SessionBook } from './screen.ts'

export function monitorStore(file: string) {
  let db: DatabaseSync | undefined
  function open() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const created = new DatabaseSync(file)
    try {
      created.exec(`
        PRAGMA busy_timeout = 3000;
        CREATE TABLE IF NOT EXISTS scan_books (day TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS scan_reports (
          id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, published TEXT NOT NULL, value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS scan_reports_date ON scan_reports(day, kind);
        CREATE TABLE IF NOT EXISTS monitor_telegram_outbox (
          report_id TEXT PRIMARY KEY, target TEXT NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
        );
      `)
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
    open().prepare('INSERT OR REPLACE INTO scan_books(day, value) VALUES (?, ?)').run(value.date, JSON.stringify(value))
  }

  function saveReport(value: MonitorReport, telegramTarget: string | null = null) {
    const db = open()
    const result = db.prepare('INSERT OR IGNORE INTO scan_reports(id, day, kind, published, value) VALUES (?, ?, ?, ?, ?)')
      .run(value.id, value.sessionDate, value.kind, value.publishedAt, JSON.stringify(value))
    if (result.changes && telegramTarget) db.prepare(
      'INSERT INTO monitor_telegram_outbox(report_id, target, next_at) VALUES (?, ?, ?)'
    ).run(value.id, telegramTarget, Date.parse(value.publishedAt))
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

  function weeklyOutcomes(from: string, through: string) {
    return open().prepare("SELECT value FROM scan_reports WHERE kind = 'CLOSE' AND day BETWEEN ? AND ? ORDER BY day").all(from, through)
      .flatMap(row => (JSON.parse(String(row.value)) as MonitorReport).outcomes)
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

  return { book, earlier, saveBook, saveReport, hasReport, getReports, weeklyOutcomes, transaction, pendingTelegram, finishTelegram, retryTelegram,
    close() { db?.close(); db = undefined } }
}
