import type { IncomingMessage, ServerResponse } from 'node:http'
import { connectionIds, connectionsPath, validConnectionId } from '../../shared/connections.ts'
import { pacedRequest } from '../bist/provider.ts'
import { bulletinMailbox } from '../bulletins/config.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import { startMonitorTelegram } from '../monitor/telegram.ts'
import { connectionChange, ConnectionInputError, effectiveConnections, publicConnection } from './config.ts'
import { connectionStore } from './store.ts'
import type { ConnectionEnvironment, ConnectionValues } from './store.ts'
import { alpacaPaperClient, alpacaPaperCredentials, AlpacaRequestError } from '../us/alpaca.ts'

export async function startConnections(base: ConnectionEnvironment) {
  const store = connectionStore(base)
  let values: ConnectionValues = {}
  let issue: string | undefined
  let busy = false
  try { values = await store.load() } catch { issue = 'Kayıtlı bağlantılar okunamadı. Güvenli depoyu kontrol edin.' }
  const env = effectiveConnections(base, values)
  const requestBurkut = pacedRequest(6_200)
  function telegramSettings() {
    const current = effectiveConnections(base, values)
    return { token: current.TELEGRAM_BOT_TOKEN, chat: current.TELEGRAM_CHAT_ID }
  }
  function researchCredentials() {
    const current = effectiveConnections(base, values)
    const key = current.US_RESEARCH_OPENAI_API_KEY
    const model = current.US_RESEARCH_OPENAI_MODEL
    return key && model ? { key, model } : undefined
  }
  function view() {
    const current = effectiveConnections(base, values)
    const groups = Object.fromEntries(connectionIds.map(id => [id, publicConnection(id, current)]))
    return { editable: !issue, issue, groups }
  }
  return {
    env,
    gmailSettings: () => bulletinMailbox(effectiveConnections(base, values)),
    telegramSettings,
    burkutKey: () => effectiveConnections(base, values).BIST_BURKUT_API_KEY,
    paperCredentials: () => alpacaPaperCredentials(effectiveConnections(base, values)),
    secContact: () => effectiveConnections(base, values).US_SEC_CONTACT_EMAIL,
    researchCredentials,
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
        if (input.action === 'test' && id === 'tradingAgents') {
          const credentials = researchCredentials()
          if (!credentials) throw new ConnectionInputError('Önce TradingAgents bağlantısını kaydet.')
          const checked = await fetch('https://api.openai.com/v1/models/' + encodeURIComponent(credentials.model), {
            headers: { Authorization: 'Bearer ' + credentials.key }, signal: AbortSignal.timeout(10_000), redirect: 'error',
          }).catch(() => undefined)
          await checked?.body?.cancel().catch(() => {})
          if (!checked?.ok) reply(502, { error: 'OpenAI model erişimi doğrulanamadı. Anahtarı ve model kimliğini kontrol et.' })
          else reply(200, { ...view(), checkedAt: new Date().toISOString(), message: 'OpenAI model erişimi doğrulandı.' })
          return true
        }
        if (input.action === 'test' && id === 'alpacaPaper') {
          const credentials = alpacaPaperCredentials(effectiveConnections(base, values))
          if (!credentials) throw new ConnectionInputError('Önce PAPER anahtarlarını kaydet.')
          const account = await alpacaPaperClient(credentials).account()
          reply(200, { ...view(), checkedAt: new Date().toISOString(),
            message: account.blocked ? 'PAPER bağlantısı doğrulandı. Hesap işlemlere kapalı.' : 'PAPER bağlantısı ve seans bilgisi doğrulandı.' })
          return true
        }
        if (input.action === 'test' && id === 'telegram') {
          const telegram = startMonitorTelegram(telegramSettings)
          if (!telegram.target()) throw new ConnectionInputError('Önce Telegram bot tokenını ve sohbet kimliğini kaydet.')
          const outcome = await telegram.check?.(AbortSignal.timeout(20_000))
          if (outcome === 'sent') {
            reply(200, { ...view(), checkedAt: new Date().toISOString(), message: 'Telegram botu hedef sohbeti doğruladı.' })
          } else {
            reply(502, { error: outcome?.reason ?? 'Telegram bağlantısı doğrulanamadı.' })
          }
          return true
        }
        if (input.action !== undefined) throw new ConnectionInputError('Desteklenmeyen bağlantı işlemi.')
        const next = connectionChange(id, input.values, base, values)
        await store.save(next.values)
        values = next.values
        const message = id === 'burkut' ? 'Ayar kaydedildi. Piyasa Fiyatları ekranında gün içi mumları sorgulayabilirsin.'
            : id === 'alpacaPaper' || id === 'secEdgar' || id === 'tradingAgents' ? 'Bağlantı ayarları kaydedildi.'
            : 'Kaydedildi. Ajanların yeni ayarları kullanması için uygulama sunucusunu yeniden başlatın.'
        reply(200, { ...view(), message })
      } catch (error) {
        const inputError = error instanceof ConnectionInputError
        const alpacaError = error instanceof AlpacaRequestError
        // Beklenmeyen bir hatanin sebebi daha once tamamen atiliyordu; Windows CI'daki ~%13
        // kararsizligin (V6-DEBT-0002) yillarca kok nedeni bulunamamasinin sebebi buydu. Sunucu
        // tarafina sebebi yaz: kullaniciya giden metin degismez ve hicbir deger/anahtar sizmaz,
        // yalniz hata sinifi ve kodu gorunur.
        if (!inputError && !alpacaError) {
          const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'NO_CODE'
          const kind = error instanceof Error ? error.name : typeof error
          console.error('[connections] ayar kaydi basarisiz: ' + kind + ' ' + code)
        }
        reply(inputError ? 400 : alpacaError ? 502 : 500, {
          error: inputError || alpacaError ? error.message : 'Ayarlar kaydedilemedi. Depolama erişimini kontrol edin; başka bir uygulama açıksa kapatıp yeniden başlatın.',
        })
      } finally { busy = false }
      return true
    },
  }
}
