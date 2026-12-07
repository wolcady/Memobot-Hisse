import type { DatabaseSync } from 'node:sqlite'
import type { UsDisclosureView } from '../../shared/us-market.ts'
import type { startSec } from './sec.ts'

type Provider = ReturnType<typeof startSec>
type Snapshot = Awaited<ReturnType<Provider['disclosures']>>
const hour = 60 * 60_000
const iso = (time: number) => new Date(time).toISOString()
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })

export const usDisclosureSchema = `
  CREATE TABLE IF NOT EXISTS us_sec_disclosure_state (
    cik TEXT PRIMARY KEY, observed_at TEXT, due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, failed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS us_sec_disclosure_due ON us_sec_disclosure_state (due) WHERE due IS NOT NULL;
  CREATE TABLE IF NOT EXISTS us_sec_disclosure_items (
    cik TEXT NOT NULL, accession TEXT NOT NULL, filed TEXT NOT NULL, seen_at TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (cik, accession)
  );
  CREATE INDEX IF NOT EXISTS us_sec_disclosure_history ON us_sec_disclosure_items (cik, filed DESC, seen_at DESC);
`

export function startUsDisclosures(database: () => DatabaseSync, sec: Provider) {
  const requests = new Map<string, Promise<UsDisclosureView>>()

  function write(cik: string, snapshot: Snapshot, now: number) {
    const sql = database()
    sql.prepare(`
      INSERT INTO us_sec_disclosure_state (cik, observed_at) VALUES (?, ?)
      ON CONFLICT(cik) DO UPDATE SET observed_at = excluded.observed_at, attempts = 0, due = NULL, error = NULL, failed_at = NULL
      WHERE observed_at IS NULL OR observed_at < excluded.observed_at
    `).run(cik, snapshot.observedAt)
    const insert = sql.prepare('INSERT OR IGNORE INTO us_sec_disclosure_items (cik, accession, filed, seen_at, value) VALUES (?, ?, ?, ?, ?)')
    for (const filing of snapshot.filings) {
      insert.run(cik, filing.accession, filing.filed, iso(now), JSON.stringify(filing))
    }
  }

  function view(cik: string, at: number): UsDisclosureView {
    const sql = database()
    const state = sql.prepare('SELECT observed_at, error FROM us_sec_disclosure_state WHERE cik = ?').get(cik)
    const raw = typeof state?.observed_at === 'string' ? state.observed_at : null
    const observedAt = raw && Date.parse(raw) <= at ? raw : null
    const filings = sql.prepare(`
      SELECT value, seen_at FROM us_sec_disclosure_items
      WHERE cik = ? AND seen_at <= ? AND filed >= ?
      ORDER BY filed DESC, json_extract(value, '$.acceptedSource') DESC, accession DESC LIMIT 12
    `).all(cik, iso(at), marketDate.format(at - 30 * 24 * hour)).map(row => ({
      ...JSON.parse(String(row.value)), seenAt: String(row.seen_at),
    })) as UsDisclosureView['filings']
    return { observedAt, status: !observedAt ? 'NOT_CHECKED' : at - Date.parse(observedAt) < hour ? 'CURRENT' : 'STALE',
      error: typeof state?.error === 'string' ? state.error : null, filings }
  }

  function enroll(cik: string, now: number) {
    database().prepare(`
      INSERT INTO us_sec_disclosure_state(cik, due) VALUES (?, ?)
      ON CONFLICT(cik) DO UPDATE SET due = excluded.due, attempts = 0
      WHERE due IS NULL AND (observed_at IS NULL OR observed_at <= ?)
        AND (failed_at IS NULL OR attempts < 3 OR failed_at < ?)
    `).run(cik, now, iso(now - hour), now - 6 * hour)
  }

  function refresh(cik: string) {
    const existing = requests.get(cik)
    if (existing) return existing
    const now = Date.now()
    const prior = view(cik, now)
    if (prior.observedAt && now - Date.parse(prior.observedAt) < 15 * 60_000) return Promise.resolve(prior)
    const failed = database().prepare('SELECT failed_at FROM us_sec_disclosure_state WHERE cik = ?').get(cik)
    if (typeof failed?.failed_at === 'number' && now - failed.failed_at < 60_000) return Promise.resolve(prior)
    if (requests.size >= 2) return Promise.resolve({ ...prior, error: 'Önce açık SEC bildirim sorgularının tamamlanmasını bekle.' })
    const task = sec.disclosures(cik).then(snapshot => {
      const sql = database()
      sql.exec('BEGIN IMMEDIATE')
      try {
        write(cik, snapshot, Date.now())
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
      return view(cik, Date.now())
    }).catch(() => {
      database().prepare(`
        INSERT INTO us_sec_disclosure_state (cik, due, attempts, error, failed_at) VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(cik) DO UPDATE SET attempts = attempts + 1, error = excluded.error,
          due = CASE WHEN attempts >= 2 THEN NULL ELSE excluded.due END, failed_at = excluded.failed_at
      `).run(cik, Date.now() + 15 * 60_000, 'SEC şirket bildirimleri güncellenemedi.', Date.now())
      return view(cik, Date.now())
    }).finally(() => { requests.delete(cik) })
    requests.set(cik, task)
    return task
  }

  async function follow(now: number) {
    const next = database().prepare('SELECT cik FROM us_sec_disclosure_state WHERE due <= ? ORDER BY due, cik LIMIT 1').get(now)
    if (typeof next?.cik === 'string') await refresh(next.cik)
  }

  async function close() { await Promise.allSettled(requests.values()) }
  return { write, view, enroll, refresh, follow, close }
}
