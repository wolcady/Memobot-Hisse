import { createRequire } from 'node:module'
import type { BulletinMailbox } from '../bulletins/config.ts'

export interface ReportFiles { day: string; json: string; markdown: string }
export function reportNames(day: string) {
  const base = 'memobot_hisse_gunluk_' + day
  return { json: base + '.json', markdown: base + '.md' }
}
interface SmtpClient {
  sendMail(message: Record<string, unknown>): Promise<{ accepted: string[] }>
  close(): void
}
const nodemailer = createRequire(import.meta.url)('nodemailer') as {
  createTransport(options: Record<string, unknown>): SmtpClient
}

export function reportMessage(user: string, files: ReportFiles) {
  const names = reportNames(files.day)
  return {
    from: { name: 'MemoBot Hisse', address: user }, to: [{ address: user }],
    subject: 'MemoBot Hisse Günlük Strateji Raporu | ' + files.day,
    messageId: '<memobot-hisse-' + files.day + '@memobot.local>',
    text: files.day + ' BIST seansının kapanış raporu iki ekte yer alıyor.',
    attachments: [
      { filename: names.json, content: files.json, contentType: 'application/json' },
      { filename: names.markdown, content: files.markdown, contentType: 'text/markdown; charset=utf-8' },
    ],
  }
}
export async function sendClosingReport(config: BulletinMailbox, files: ReportFiles,
  createTransport: typeof nodemailer.createTransport = nodemailer.createTransport.bind(nodemailer)) {
  const transport = createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, requireTLS: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, auth: { user: config.user, pass: config.password },
    connectionTimeout: 9000, greetingTimeout: 9000, socketTimeout: 18000, logger: false,
  })
  try {
    const info = await transport.sendMail(reportMessage(config.user, files))
    if (!info.accepted.length) throw new Error('SMTP did not accept recipient')
  } finally { transport.close() }
}
