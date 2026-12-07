import type { DatabaseSync } from 'node:sqlite'
import type { MonitorReport } from '../../shared/monitor.ts'
import { defaults, preferences } from '../../shared/research.ts'
import type { Notice } from '../../shared/research.ts'

export function installDelivery(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_payload (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_history (seq INTEGER PRIMARY KEY, id TEXT, at INTEGER, state TEXT, detail TEXT);
    CREATE INDEX IF NOT EXISTS notification_history_id ON notification_history(id,seq);
    CREATE TABLE IF NOT EXISTS notification_claim (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
  `)
}
export function delivery(open: () => DatabaseSync) {
  const config = () => {
    const row = open().prepare('SELECT value FROM research_settings WHERE id=1').get()
    return row ? preferences(JSON.parse(String(row.value))) : { ...defaults }
  }
  function save(input: unknown) {
    const next = preferences(input)
    open().prepare('INSERT OR REPLACE INTO research_settings VALUES(1,?)').run(JSON.stringify(next))
    return next
  }
  function record(id: string, at: number, state: string, detail = '') {
    open().prepare('INSERT INTO notification_history(id,at,state,detail) VALUES(?,?,?,?)').run(id, at, state, detail)
  }
  function enqueue(id: string, target: string | null, now: number, notice?: Notice) {
    const db = open()
    if (db.prepare("SELECT 1 FROM notification_history WHERE id=? AND state IN ('SENT','UNCERTAIN')").get(id)) return
    if (!target) { record(id, now, 'DISABLED', 'Telegram bağlantısı yapılandırılmamış'); return }
    if (notice) db.prepare('INSERT OR IGNORE INTO notification_payload VALUES(?,?)').run(id,JSON.stringify(notice))
    if (db.prepare('INSERT OR IGNORE INTO monitor_telegram_outbox(report_id,target,next_at) VALUES(?,?,?)').run(id,target,now).changes)
      record(id,now,'QUEUED')
  }
  function report(row: MonitorReport, target: string | null, changed: boolean) {
    const p = config()
    const chosen = row.kind === 'SCAN' ? changed || (p.summaries && (row.activeCount > 0 || p.emptyScans)) :
      row.kind === 'PREOPEN' ? p.preOpen : row.kind === 'OPEN_SESSION' ? p.open :
      row.kind === 'CLOSE' || row.kind === 'WEEKLY' ? p.close : p.selections
    if (p.enabled && chosen) enqueue(row.id,target,Date.parse(row.publishedAt))
    else record(row.id,Date.parse(row.publishedAt),'FILTERED',row.activeCount ? 'Bildirim filtresi' : 'Seçim yok veya bildirim kapalı')
  }
  function next(target: string, now: number) {
    const db = open()
    if (!config().enabled) return
    for (const row of db.prepare('SELECT id FROM notification_claim WHERE at<?').all(now-120000))
      finish(String(row.id),now,'UNCERTAIN','Gönderim sırasında kesinti. Teslimi kontrol et.')
    const row = db.prepare(`SELECT q.report_id id,q.attempts,r.value report,p.value notice
      FROM monitor_telegram_outbox q LEFT JOIN scan_reports r ON r.id=q.report_id
      LEFT JOIN notification_payload p ON p.id=q.report_id
      WHERE q.target=? AND q.next_at<=? AND NOT EXISTS (SELECT 1 FROM notification_claim c WHERE c.id=q.report_id)
      ORDER BY q.next_at,q.rowid LIMIT 1`).get(target,now)
    if (!row) return
    const id = String(row.id)
    if (!db.prepare('INSERT OR IGNORE INTO notification_claim VALUES(?,?)').run(id,now).changes) return
    return { id, attempts: Number(row.attempts), report: row.report ? JSON.parse(String(row.report)) as MonitorReport : undefined,
      notice: row.notice ? JSON.parse(String(row.notice)) as Notice : undefined }
  }
  function finish(id: string, now: number, state: string, detail = '', nextAt?: number) {
    const db = open()
    record(id,now,state,detail)
    if (nextAt !== undefined) db.prepare('UPDATE monitor_telegram_outbox SET attempts=attempts+1,next_at=? WHERE report_id=?').run(nextAt,id)
    else {
      db.prepare('DELETE FROM monitor_telegram_outbox WHERE report_id=?').run(id)
      db.prepare('DELETE FROM notification_payload WHERE id=?').run(id)
    }
    db.prepare('DELETE FROM notification_claim WHERE id=?').run(id)
  }
  function status() {
    const db = open()
    const last = (states: string) => db.prepare('SELECT at,detail FROM notification_history WHERE state IN ('+states+') ORDER BY seq DESC LIMIT 1').get() ?? null
    return { pending: Number(db.prepare('SELECT count(*) n FROM monitor_telegram_outbox').get()!.n),
      connected: last("'SENT','CONNECTED'"), sent: last("'SENT'"), error: last("'RETRY','FAILED','UNCERTAIN'"),
      history: db.prepare('SELECT id,at,state,detail FROM notification_history ORDER BY seq DESC LIMIT 80').all() }
  }
  return { config,save,record,enqueue,report,next,finish,status }
}
