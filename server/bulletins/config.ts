import type { BulletinSource } from '../../shared/bulletins.ts'

export interface Sender {
  id: BulletinSource
  email: string
  subject?: string
  pdfHost?: string
}

export interface BulletinMailbox {
  host: string
  port: number
  user: string
  password: string
  folder: string
  senders: Sender[]
}

const hostName = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i
const emailAddress = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i

export function localBulletinHost(host: unknown) {
  return typeof host === 'string' && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host.toLowerCase())
}

export function bulletinMailbox(env: Record<string, string | undefined>) {
  const host = env.BIST_BULLETIN_IMAP_HOST?.trim()
  const user = env.BIST_BULLETIN_IMAP_USER?.trim()
  const password = host?.toLowerCase() === 'imap.gmail.com'
    ? env.BIST_BULLETIN_IMAP_PASSWORD?.replace(/[ \t]/g, '') : env.BIST_BULLETIN_IMAP_PASSWORD
  const port = Number(env.BIST_BULLETIN_IMAP_PORT ?? 993)
  const folder = env.BIST_BULLETIN_IMAP_FOLDER?.trim() || 'INBOX'
  const email = env.BIST_BULLETIN_OSMANLI_FROM?.trim().toLowerCase()
  const subject = env.BIST_BULLETIN_OSMANLI_SUBJECT?.trim() || undefined
  const pdfHost = env.BIST_BULLETIN_OSMANLI_PDF_HOST?.trim().toLowerCase() || undefined
  if (!host && !user && !password && !email) return 'NOT_CONFIGURED'
  if (!host || !hostName.test(host) || !user || /[\r\n]/.test(user) ||
    !password || !Number.isInteger(port) || port < 1 || port > 65535 || /[\r\n]/.test(folder) ||
    !email || !emailAddress.test(email) || (subject && subject.length > 120) ||
    (pdfHost && (!hostName.test(pdfHost) || !/\.[a-z][a-z0-9-]*$/i.test(pdfHost)))) return 'CONFIG_ERROR'
  return { host, port, user, password, folder, senders: [{ id: 'osmanli', email, subject, pdfHost }] } satisfies BulletinMailbox
}
