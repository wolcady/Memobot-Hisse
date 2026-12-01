import { createConnection } from 'node:net'
import { defaultMatriksPort } from '../../shared/connections.ts'
import type { ConnectionTest } from '../../shared/connections.ts'

const frameEnd = '\x0b'
const listAccounts = '{"ApiCommands":0}' + frameEnd
const maxResponseBytes = 512 * 1024

export function matriksPort(value?: string) {
  const text = value?.trim() || String(defaultMatriksPort)
  const port = Number(text)
  return /^\d+$/.test(text) && port >= 1 && port <= 65_535 ? port : undefined
}

function readAccountStatus(frame: string) {
  let reply: { ApiCommands?: unknown; Accounts?: unknown } | null
  try { reply = JSON.parse(frame) } catch { return undefined }
  if (reply?.ApiCommands !== 0 || !Array.isArray(reply.Accounts)) return undefined

  let hasAccount = false
  for (const broker of reply.Accounts) {
    if (!Array.isArray(broker?.AccountIdList) || !broker.AccountIdList.some(
      (account: { AccountId?: unknown } | null) => typeof account?.AccountId === 'string' && account.AccountId.trim(),
    )) continue
    hasAccount = true
    if (typeof broker.BrokageName !== 'string') continue
    const name = broker.BrokageName.replace(/[\[\]]/g, '').trim().replace(/\s+/g, ' ')
      .toLocaleLowerCase('tr-TR').replaceAll('ı', 'i')
    if (/^matriks (?:demo|deneme)(?: ortami| hesabi)?$/.test(name)) return 'demo'
  }
  return hasAccount ? 'other-account' : 'no-account'
}

export function testMatriksConnection(port: number): Promise<ConnectionTest> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    let connected = false
    let receivedBytes = 0
    let pending = ''
    const noConnection = `Yerel API 127.0.0.1:${port} adresinde açılamadı. Matriks IQ’da Dışarıdan Emir Kabulü erişimini kontrol et.`
    const noResponse = 'Port açıldı ancak Matriks IQ hesap listesi yanıtı alınamadı. API erişimini ve portu kontrol et.'
    const finish = (ok: boolean, message: string) => {
      clearTimeout(timeout)
      socket.destroy()
      resolve({ ok, message, checkedAt: new Date().toISOString() })
    }
    const timeout = setTimeout(() => finish(false, connected ? noResponse : noConnection), 8_000)

    socket.setEncoding('utf8').setNoDelay(true)
    socket.once('connect', () => {
      connected = true
      socket.write('SetMessageType0', () => {
        if (!socket.destroyed) socket.write(listAccounts)
      })
    })
    socket.on('data', (chunk: string) => {
      receivedBytes += Buffer.byteLength(chunk)
      if (receivedBytes > maxResponseBytes) {
        finish(false, noResponse)
        return
      }
      pending += chunk
      const frames = pending.split(frameEnd)
      pending = frames.pop() ?? ''
      for (const frame of frames) {
        switch (readAccountStatus(frame)) {
          case 'demo':
            return finish(true, 'Matriks deneme hesabı doğrulandı.')
          case 'other-account':
            return finish(false, 'Matriks IQ hesap listesini döndürdü. Listede Matriks deneme hesabı görünmüyor.')
          case 'no-account':
            return finish(false, 'Matriks IQ’ya ulaşıldı. Portföy İşlemleri’nde açık bir hesap görünmüyor.')
        }
      }
    })
    socket.once('error', () => finish(false, connected ? noResponse : noConnection))
    socket.once('end', () => finish(false, noResponse))
  })
}
