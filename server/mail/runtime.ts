import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BrokerDisclosure, BrokerMailStatus } from '../../shared/disclosure.ts'
import { iso } from '../bist/calendar.ts'
import type { BulletinMailbox } from '../bulletins/config.ts'
import { bulletinMailError } from '../bulletins/mailbox.ts'
import { brokerSender, parseBrokerMail } from './disclosures.ts'
import { withMailFolder } from './folder.ts'

const limitBytes = 512 * 1024
const refresh = 3 * 60_000
type MailSettings = () => BulletinMailbox | 'NOT_CONFIGURED' | 'CONFIG_ERROR'

export async function readDisclosures(config: BulletinMailbox, known: (key: string) => boolean, clock: () => number,
  signal: AbortSignal, accept: (key: string, event: BrokerDisclosure | null) => void) {
  await withMailFolder(config, 'INBOX', signal, async client => {
    const changed = await client.search({ from: brokerSender, since: new Date(clock() - 3 * 86_400_000) }, { uid: true })
    if (!changed) return
    const epoch = client.mailbox && String(client.mailbox.uidValidity)
    const prefix = epoch + '/'
    const unseen = changed.slice(-1200).filter(uid => !known(prefix + uid)).slice(0, 100)
    if (!unseen.length) return
    const rows = await client.fetchAll(unseen, { envelope: true, size: true, uid: true, internalDate: true }, { uid: true })
    for (const row of rows) {
      signal.throwIfAborted()
      const key = prefix + row.uid
      const from = row.envelope?.from
      if (from?.length !== 1 || from[0].address?.toLowerCase() !== brokerSender || !row.size || row.size > limitBytes) {
        accept(key, null)
        continue
      }
      const message = await client.fetchOne(String(row.uid), { source: { start: 0, maxLength: limitBytes + 1 } }, { uid: true })
      if (!message || !message.source || message.source.length > limitBytes) continue
      const received = row.internalDate instanceof Date ? row.internalDate.getTime() : Date.parse(row.internalDate ?? '')
      const event = await parseBrokerMail(message.source, received, clock())
      signal.throwIfAborted()
      accept(key, event)
    }
  })
}

export function startBrokerMail(settings: MailSettings, options: {
  file?: string; clock?: () => number; auto?: boolean; read?: typeof readDisclosures
} = {}) {
  const { file = resolve('runtime', 'bist-broker-news.sqlite'), clock = Date.now, auto = true,
    read = readDisclosures } = options
  const controller = new AbortController()
  let db: DatabaseSync | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<void> | undefined
  let status: BrokerMailStatus = 'CHECKING'
  let checkedAt: string | null = null
  function database() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const next = new DatabaseSync(file)
    next.exec('CREATE TABLE IF NOT EXISTS mail_seen (key TEXT PRIMARY KEY);' +
      'CREATE TABLE IF NOT EXISTS mail_disclosures (id TEXT, symbol TEXT, received TEXT, observed TEXT, value TEXT, PRIMARY KEY(id, symbol));' +
      'CREATE INDEX IF NOT EXISTS mail_disclosures_time ON mail_disclosures(received, observed);')
    return db = next
  }
  function tick() {
    if (controller.signal.aborted) return Promise.resolve()
    return pending ??= (async () => {
      const config = settings()
      if (typeof config === 'string' || config.host.toLowerCase() !== 'imap.gmail.com') { status = 'NOT_CONFIGURED'; return }
      const sql = database()
      const known = sql.prepare('SELECT key FROM mail_seen WHERE key = ?')
      const seen = sql.prepare('INSERT OR IGNORE INTO mail_seen (key) VALUES (?)')
      const store = sql.prepare('INSERT OR IGNORE INTO mail_disclosures (id,symbol,received,observed,value) VALUES (?,?,?,?,?)')
      await read(config, key => Boolean(known.get(key)), clock, AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]),
        (key, event) => {
          if (event) store.run(event.id, event.symbol, event.receivedAt, event.observedAt, JSON.stringify(event))
          seen.run(key)
        })
      status = 'READY'
      checkedAt = iso(clock())
    })().catch(error => {
      if (!controller.signal.aborted) status = bulletinMailError(error) === 'AUTH_FAILED' ? 'AUTH_FAILED' : 'UNAVAILABLE'
    }).finally(() => { pending = undefined })
  }
  function run() {
    void tick().finally(() => {
      if (!controller.signal.aborted) { timer = setTimeout(run, status === 'AUTH_FAILED' ? 30 * 60_000 : refresh); timer.unref() }
    })
  }
  if (auto) run()
  return {
    tick,
    status: () => ({ state: status, checkedAt }),
    events(day: string, cutoff = iso(clock())) {
      try {
        const from = iso(Date.parse(day + 'T00:00:00+03:00'))
        const through = iso(Date.parse(from) + 86_400_000)
        return database().prepare('SELECT value FROM mail_disclosures WHERE received >= ? AND received < ? AND observed <= ? ORDER BY received,id')
          .all(from, through, cutoff).map(row => JSON.parse(String(row.value)) as BrokerDisclosure)
      } catch { return [] }
    },
    async stop() { controller.abort(); clearTimeout(timer); await pending; db?.close() },
  }
}
