import type { DatabaseSync } from 'node:sqlite'
import type { UsExchange, UsRangeArchive, UsScanReport, UsStockFeed } from '../../shared/us-market.ts'
import type { alpacaPaperClient } from './alpaca.ts'

type RangeKey = { symbol: string; exchange: UsExchange; feed: UsStockFeed; session: string }
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })

export const usRangeArchiveSchema = `
  CREATE TABLE IF NOT EXISTS us_range_archive (
    session TEXT NOT NULL, feed TEXT NOT NULL, exchange TEXT NOT NULL, symbol TEXT NOT NULL,
    due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, value TEXT NOT NULL,
    PRIMARY KEY (session, feed, exchange, symbol)
  );
  CREATE INDEX IF NOT EXISTS us_range_due ON us_range_archive (due) WHERE due IS NOT NULL;
`

export function startUsRangeArchive(database: () => DatabaseSync) {
  function enroll(report: UsScanReport) {
    if (!report.publishedAt || !report.marketBarEnd) return
    const published = Date.parse(report.publishedAt)
    const session = marketDate.format(Date.parse(report.marketBarEnd))
    if (session !== marketDate.format(published)) return
    const insert = database().prepare(`
      INSERT OR IGNORE INTO us_range_archive (session, feed, exchange, symbol, due, value) VALUES (?, ?, ?, ?, ?, ?)
    `)
    const value: UsRangeArchive = { session, status: 'PENDING', high: null, low: null, observedAt: null, missingSessions: null }
    for (const row of report.results) {
      if (row.decision?.plan && row.barEnd === report.marketBarEnd && !row.range52) {
        insert.run(session, report.settings.feed, row.exchange, row.symbol, published, JSON.stringify(value))
      }
    }
  }

  async function follow(provider: ReturnType<typeof alpacaPaperClient>, now: number) {
    const sql = database()
    const row = sql.prepare('SELECT session, feed, exchange, symbol, attempts FROM us_range_archive WHERE due <= ? ORDER BY due LIMIT 1')
      .get(now) as (RangeKey & { attempts: number }) | undefined
    if (!row) return
    const { session, feed, exchange, symbol, attempts } = row
    const archive: UsRangeArchive = { session, status: 'UNAVAILABLE', high: null, low: null, observedAt: null, missingSessions: null }
    let retryAt: number | null = null
    try {
      const history = await provider.history(symbol, exchange, feed, Date.parse(session + 'T12:00:00Z'))
      archive.observedAt = new Date().toISOString()
      archive.missingSessions = history.missingSessions
      const { high52, low52 } = history
      if (high52 !== null && low52 !== null) {
        archive.status = 'READY'
        archive.high = high52
        archive.low = low52
      } else archive.status = 'INSUFFICIENT'
    } catch {
      if (attempts < 2) {
        archive.status = 'PENDING'
        retryAt = now + (attempts + 1) * 2 * 60_000
      }
    }
    sql.prepare(`
      UPDATE us_range_archive SET due = ?, attempts = attempts + 1, value = ?
      WHERE session = ? AND feed = ? AND exchange = ? AND symbol = ? AND attempts = ? AND due IS NOT NULL
    `).run(retryAt, JSON.stringify(archive), session, feed, exchange, symbol, attempts)
  }

  function observe(report: UsScanReport) {
    if (!report.marketBarEnd || !report.decisionVersion) return report
    const session = marketDate.format(Date.parse(report.marketBarEnd))
    const read = database().prepare('SELECT value FROM us_range_archive WHERE session = ? AND feed = ? AND exchange = ? AND symbol = ?')
    for (const row of report.results) {
      if (!row.decision?.plan || row.range52) continue
      const snapshot = read.get(session, report.settings.feed, row.exchange, row.symbol)
      if (snapshot) row.rangeArchive = JSON.parse(String(snapshot.value)) as UsRangeArchive
    }
    return report
  }

  return { enroll, follow, observe }
}
