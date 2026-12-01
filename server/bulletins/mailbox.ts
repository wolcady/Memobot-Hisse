import { createHash } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import type { BulletinPreview } from '../../shared/bulletins.ts'
import { iso } from '../bist/calendar.ts'
import type { BulletinMailbox, Sender } from './config.ts'
import { bulletinText, cleanText, isBulletinSubject } from './extract.ts'

const maxMessageBytes = 8 * 1024 * 1024
export const bulletinHistoryMs = 7 * 86_400_000

export interface MailBulletin extends BulletinPreview {
  sentAt: string | null
  authenticated: boolean
}

const timestamp = (value: Date | string | undefined) =>
  value instanceof Date ? value.getTime() : Date.parse(value ?? '')

export function bulletinMailError(error: unknown) {
  if (error && typeof error === 'object' &&
    (('authenticationFailed' in error && error.authenticationFailed === true) ||
      ('serverResponseCode' in error && error.serverResponseCode === 'AUTHENTICATIONFAILED'))) return 'AUTH_FAILED'
  return 'UNAVAILABLE'
}

export async function pollBulletinMailbox(
  config: BulletinMailbox, known: ReadonlyMap<string, MailBulletin>, clock: () => number, signal: AbortSignal,
) {
  const client = new ImapFlow({
    host: config.host, port: config.port, secure: true,
    auth: { user: config.user, pass: config.password },
    logger: false, disableAutoIdle: true, disableCompression: true,
    connectionTimeout: 9000, greetingTimeout: 9000, socketTimeout: 12_000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  })
  client.on('error', () => {})
  const close = () => client.close()
  signal.throwIfAborted()
  signal.addEventListener('abort', close, { once: true })
  try {
    await client.connect()
    const lock = await client.getMailboxLock(config.folder, { readOnly: true })
    try {
      const mailboxEpoch = client.mailbox && String(client.mailbox.uidValidity)
      const since = new Date(clock() - bulletinHistoryMs)
      const result: MailBulletin[] = []
      for (const sender of config.senders) {
        signal.throwIfAborted()
        const uids = await client.search({ from: sender.email, since }, { uid: true })
        if (!uids || !uids.length) continue
        const entries = await client.fetchAll([...uids].sort((a, b) => b - a).slice(0, 40), {
          envelope: true, internalDate: true, size: true, uid: true,
        }, { uid: true })
        const matches = entries.flatMap((entry) => {
          const from = entry.envelope?.from
          const subject = entry.envelope?.subject
          const received = timestamp(entry.internalDate)
          if (from?.length !== 1 || from[0].address?.toLowerCase() !== sender.email ||
            !subject || !isBulletinSubject(subject, sender) || !Number.isFinite(received) ||
            received < since.getTime() || received > clock()) return []
          return [{ entry, subject, received }]
        }).sort((a, b) => b.received - a.received || b.entry.uid - a.entry.uid).slice(0, 2)
        for (const { entry, subject, received } of matches) {
          signal.throwIfAborted()
          const id = createHash('sha256').update(JSON.stringify([sender.id, mailboxEpoch, entry.uid])).digest('hex').slice(0, 24)
          const previous = known.get(id)
          if (previous && previous.issue !== 'PARSE_ERROR') { result.push(previous); continue }
          const sent = timestamp(entry.envelope?.date)
          const first: MailBulletin = {
            id, source: sender.id, subject: cleanText(subject).replace(/\s+/g, ' ').slice(0, 180),
            sentAt: Number.isFinite(sent) ? iso(sent) : null, receivedAt: iso(received),
            observedAt: iso(clock()), points: [], authenticated: false,
          }
          const summary = await readMessage(client, sender, entry.uid, entry.size, signal, config.host.toLowerCase() === 'imap.gmail.com')
          result.push({ ...first, ...summary, observedAt: iso(clock()) })
        }
      }
      return result
    } finally {
      lock.release()
    }
  } finally {
    signal.removeEventListener('abort', close)
    client.close()
  }
}

async function readMessage(client: ImapFlow, sender: Sender, uid: number, size: number | undefined, signal: AbortSignal, gmail: boolean) {
  if (!Number.isSafeInteger(size) || !size || size > maxMessageBytes) {
    return { points: [], issue: 'TOO_LARGE' as const }
  }
  const message = await client.fetchOne(String(uid), { source: { start: 0, maxLength: maxMessageBytes + 1 } }, { uid: true })
  if (!message || !message.source) return { points: [], issue: 'PARSE_ERROR' as const }
  if (message.source.length > maxMessageBytes) return { points: [], issue: 'TOO_LARGE' as const }
  try {
    return await bulletinText(sender, message.source, signal, gmail)
  } catch {
    signal.throwIfAborted()
    return { points: [], issue: 'PARSE_ERROR' as const }
  }
}
