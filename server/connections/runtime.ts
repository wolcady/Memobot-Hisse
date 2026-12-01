import type { IncomingMessage, ServerResponse } from 'node:http'
import { connectionIds, connectionsPath, validConnectionId } from '../../shared/connections.ts'
import type { ConnectionId, ConnectionTest } from '../../shared/connections.ts'
import { testDataCedarConnection, validDataCedarKey } from '../bist/datacedar.ts'
import { pacedRequest } from '../bist/provider.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import { connectionChange, ConnectionInputError, effectiveConnections, publicConnection } from './config.ts'
import { matriksPort, testMatriksConnection } from './matriks.ts'
import { connectionStore } from './store.ts'
import type { ConnectionEnvironment, ConnectionValues } from './store.ts'

export async function startConnections(base: ConnectionEnvironment) {
  const store = connectionStore(base)
  let values: ConnectionValues = {}
  let issue: string | undefined
  let busy = false
  const tests: Partial<Record<ConnectionId, ConnectionTest>> = {}
  try { values = await store.load() } catch { issue = 'Kayıtlı bağlantılar okunamadı. Güvenli depoyu kontrol edin.' }
  const env = effectiveConnections(base, values)
  const requestDataCedar = pacedRequest(1_100)
  const requestBurkut = pacedRequest(6_200)
  function view() {
    const current = effectiveConnections(base, values)
    const groups = Object.fromEntries(connectionIds.map(id => [id, { ...publicConnection(id, current), test: tests[id] }]))
    return { editable: !issue, issue, groups }
  }
  return {
    env,
    telegramSettings: () => {
      const current = effectiveConnections(base, values)
      return { token: current.TELEGRAM_BOT_TOKEN, chat: current.TELEGRAM_CHAT_ID }
    },
    burkutKey: () => effectiveConnections(base, values).BIST_BURKUT_API_KEY,
    dataCedarKey: () => effectiveConnections(base, values).BIST_DATACEDAR_API_KEY,
    requestDataCedar,
    requestBurkut,
    async serve(request: IncomingMessage, response: ServerResponse) {
      if (request.url?.split('?')[0] !== connectionsPath) return false
      response.setHeader('Cache-Control', 'no-store')
      const reply = (status: number, body: unknown) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body))
      const origin = request.headers.origin
      if (!localBulletinRequest(request) || (origin && origin !== 'http://' + request.headers.host) || request.headers['sec-fetch-site'] === 'cross-site') {
        reply(403, { error: 'Bağlantı ayarlarına yalnızca yerel uygulamadan erişilebilir.' }); return true
      }
      if (request.method === 'GET') { reply(200, view()); return true }
      if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); reply(405, { error: 'Desteklenmeyen işlem.' }); return true }
      if (!request.headers['content-type']?.startsWith('application/json')) { reply(415, { error: 'JSON gerekli.' }); return true }
      if (issue || busy) { reply(409, { error: issue || 'Başka bir kayıt işlemi sürüyor.' }); return true }
      busy = true
      try {
        request.setEncoding('utf8')
        let body = ''
        for await (const chunk of request) {
          body += chunk
          if (Buffer.byteLength(body) > 100_000) throw new ConnectionInputError('İstek çok büyük.')
        }
        let input
        try { input = JSON.parse(body) } catch { throw new ConnectionInputError('Geçersiz JSON.') }
        if (!input || !validConnectionId(input.id)) throw new ConnectionInputError('Geçersiz bağlantı.')
        const id = input.id
        const current = effectiveConnections(base, values)
        if (input.action === 'test' && (id === 'matriks' || id === 'datacedar')) {
          if (id === 'matriks') {
            const port = matriksPort(current.MATRIKS_IQ_PORT)
            if (port === undefined) throw new ConnectionInputError('Matriks IQ için 1 ile 65535 arasında bir port kaydet.')
            tests.matriks = await testMatriksConnection(port)
          } else {
            const key = current.BIST_DATACEDAR_API_KEY
            if (!validDataCedarKey(key)) throw new ConnectionInputError('Önce DataCedar API anahtarını kaydet.')
            const retryAt = tests.datacedar?.retryAt
            if (!retryAt || Date.parse(retryAt) <= Date.now()) {
              const controller = new AbortController()
              const cancel = () => controller.abort()
              response.once('close', cancel)
              try {
                tests.datacedar = await testDataCedarConnection(key, { signal: controller.signal, request: requestDataCedar })
              } finally {
                response.off('close', cancel)
              }
            }
          }
          if (!response.destroyed) reply(200, view())
          return true
        }
        if (input.action !== undefined) throw new ConnectionInputError('Desteklenmeyen bağlantı işlemi.')
        const next = connectionChange(id, input.values, base, values)
        await store.save(next.values)
        values = next.values
        if (matriksPort(current.MATRIKS_IQ_PORT) !== matriksPort(next.env.MATRIKS_IQ_PORT)) delete tests.matriks
        if (current.BIST_DATACEDAR_API_KEY !== next.env.BIST_DATACEDAR_API_KEY) delete tests.datacedar
        const message = id === 'matriks' ? 'Port kaydedildi. Bağlantıyı test edebilirsin.'
          : id === 'datacedar' ? 'Ayar kaydedildi. Piyasa Fiyatları ekranında gün içi mumları sorgulayabilirsin.'
            : id === 'burkut' ? 'Ayar kaydedildi. Piyasa Fiyatları ekranında günlük ve haftalık mumları sorgulayabilirsin.'
            : 'Kaydedildi. Ajanların yeni ayarları kullanması için uygulama sunucusunu yeniden başlatın.'
        reply(200, { ...view(), message })
      } catch (error) {
        reply(error instanceof ConnectionInputError ? 400 : 500, { error: error instanceof ConnectionInputError ? error.message : 'Ayarlar kaydedilemedi. Depolama erişimini kontrol edin; başka bir uygulama açıksa kapatıp yeniden başlatın.' })
      } finally { busy = false }
      return true
    },
  }
}
