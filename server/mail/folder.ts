import { ImapFlow } from 'imapflow'
import type { BulletinMailbox } from '../bulletins/config.ts'

export async function withMailFolder<T>(config: BulletinMailbox, folder: string, signal: AbortSignal,
  read: (client: ImapFlow) => Promise<T>) {
  signal.throwIfAborted()
  const client = new ImapFlow({
    host: config.host, port: config.port, secure: true, auth: { user: config.user, pass: config.password },
    logger: false, disableAutoIdle: true, disableCompression: true, connectionTimeout: 9000,
    greetingTimeout: 9000, socketTimeout: 12000, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  })
  client.on('error', () => {})
  const close = () => client.close()
  signal.addEventListener('abort', close, { once: true })
  try {
    await client.connect()
    const lock = await client.getMailboxLock(folder, { readOnly: true })
    try { return await read(client) } finally { lock.release() }
  } finally {
    signal.removeEventListener('abort', close)
    client.close()
  }
}
