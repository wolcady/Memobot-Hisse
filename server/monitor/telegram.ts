import { createHash } from 'node:crypto'
import { bulletinMarketLabels } from '../../shared/bulletins.ts'
import { priceZoneLabels } from '../../shared/monitor.ts'
import type { MonitorCandidate, MonitorReport, MonitorReportKind } from '../../shared/monitor.ts'
import { telegramChat, telegramToken } from '../connections/config.ts'
import { performanceText } from './ledger.ts'

const labels: Record<MonitorReportKind, string> = {
  PREOPEN: 'Açılış öncesi', OPEN_SESSION: 'İlk seans taraması', HOURLY: 'Saatlik özet',
  SCAN: 'Tarama güncellemesi', OPPORTUNITY: 'Aday listesi değişikliği', CLOSE: 'Kapanış', WEEKLY: 'Haftalık rapor',
}
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const marketValue = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 6 })
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', timeStyle: 'short' })

function contextLines(row: MonitorCandidate) {
  const context = row.context
  if (!context) return ''
  const lines = [priceZoneLabels[context.zone] + ' · 52H zirveye ' + number.format((1 - context.pth) * 100) + '% · EMA20’den ' +
    number.format(context.extensionAtr) + ' ATR']
  for (const veto of context.vetoes) lines.push('⚠ ' + veto)
  return lines.join('\n') + '\n'
}

export function telegramReportText(report: MonitorReport) {
  const { coverage } = report
  const lines = [
    'MemoBot Hisse · ' + labels[report.kind] + ' · ' + report.sessionDate + ' ' + time.format(new Date(report.publishedAt)),
    coverage.evaluated + '/' + coverage.total + ' hisse değerlendirildi · ' + report.activeCount + ' aktif aday',
  ]
  if (!report.activeCount) lines.push(coverage.evaluated ? 'Tarama tamamlandı. Seçim kriterlerini karşılayan hisse bulunamadı.' : 'Değerlendirme için veri bekleniyor.')
  if (report.kind === 'SCAN' || report.kind === 'OPEN_SESSION') {
    for (const row of report.candidates.slice(0,12))
      lines.push(row.symbol+' · '+number.format(row.price)+' TL · Puan '+number.format(row.combinedScore))
  }
  const market = report.marketContext?.market
  lines.push(market ? 'BIST 100 teknik yorum: ' + bulletinMarketLabels[market.direction] + ' · ' + market.reasons.join(' ') :
    'BIST 100 teknik yorum: aynı gün için doğrulanmış veri yok.')
  const quotes = report.marketContext?.quotes ?? []
  if (quotes.length) lines.push(quotes.map(row => row.label + ' ' + marketValue.format(row.value) +
    ' (' + (row.change > 0 ? '+' : '') + number.format(row.change) + '%)').join(' · '))
  const details: string[] = []
  for (const row of report.issuerUpdates ?? []) {
    details.push(row.symbol + ' · Net ' + number.format(Math.abs(row.netShares)) + ' pay ' +
      (row.netShares > 0 ? 'geri alım' : 'satım') + ' · Ort. ' + number.format(row.averagePrice) + ' TL · Temel ' +
      (row.points > 0 ? '+' : '') + number.format(row.points) + ' puan')
  }
  if (report.financialRefreshed !== undefined) lines.push('Bu taramada mali tablosu doğrulanan: ' + report.financialRefreshed + '/' + coverage.total)
  if (report.performance && (report.kind === 'WEEKLY' || report.kind === 'CLOSE')) lines.push(performanceText(report.performance))
  if (report.dataAt) lines.push('Fiyat verisi: ' + time.format(new Date(report.dataAt)) + ' (İstanbul)')
  for (const row of report.financialUpdates ?? []) {
    details.push(row.symbol + ' · Mali tablo: ' + row.previousPeriodEnd + ' → ' + row.periodEnd +
      ' · Temel ' + number.format(row.previousScore) + ' → ' + number.format(row.score) + '\n' + row.reason)
  }
  for (const row of report.bulletinUpdates ?? []) {
    details.push(row.symbol + ' · Osmanlı bülteni ' + row.opinion + ' · ' +
      (row.points > 0 ? '+' : '') + number.format(row.points) + ' puan')
  }
  for (const row of report.disclosureUpdates ?? []) {
    details.push(row.symbol + ' · BorsaDirekt KAP · ' + row.impact + ' · ' + row.reason)
  }
  for (const row of report.entries) {
    details.push(row.symbol + (row.sector ? ' · ' + row.sector : '') + ' · Yeni aday · Temel ' + number.format(row.fundamentalScore) +
      ' · Teknik ' + number.format(row.technicalScore) + ' · Birleşik ' + number.format(row.combinedScore) + '\n' +
      (row.bulletin ? 'Osmanlı bülteni ' + row.bulletin.opinion + ' · ' + (row.bulletin.points > 0 ? '+' : '') +
        number.format(row.bulletin.points) + ' puan\n' : '') +
      contextLines(row) +
      [...new Set([row.reasons[0], ...row.reasons.slice(-2)])].filter(Boolean).join('\n') + '\nTetik ' + number.format(row.entry) + ' TL · Zarar kes ' + number.format(row.stop) +
      ' TL · Hedef ' + number.format(row.target) + ' TL' + (row.decision_id ? '\nKarar ' + row.decision_id : ''))
  }
  for (const row of report.resumptions ?? [])
    details.push(row.symbol + ' · Önceki planla devam' + (row.decision_id ? ' · Karar ' + row.decision_id : ''))
  for (const row of report.exits) details.push(row.symbol + ' · Listeden çıktı · ' + row.reason)
  for (const row of report.outcomes) {
    const result = row.returnPercent === null ? 'getiri ölçülemedi' : '%' + number.format(row.returnPercent)
    details.push(row.symbol + ' · Model girişinden kapanışa ' + result)
  }

  const omitted = '\n\nDiğer ayrıntılar MemoBot Raporlar ekranında.'
  const limit = 4000 - omitted.length
  let text = lines.join('\n')
  for (const detail of details) {
    if (text.length + detail.length + 2 > limit) return text + omitted
    text += '\n\n' + detail
  }
  return text
}

type TelegramSettings = { token?: string; chat?: string }
export type Delivery = 'sent' | { retryAfterMs: number; reason?: string; uncertain?: boolean; permanent?: boolean }
export interface MonitorTelegram {
  target(): string | null
  send(report: MonitorReport, signal: AbortSignal): Promise<Delivery>
  notify?(text: string, signal: AbortSignal, image?: Uint8Array): Promise<Delivery>
  check?(signal: AbortSignal): Promise<Delivery>
}

export function startMonitorTelegram(settings: () => TelegramSettings, request = fetch): MonitorTelegram {
  function current() {
    const { token, chat } = settings()
    return token && chat && telegramToken(token) && telegramChat(chat) ? { token, chat } : null
  }
  async function call(signal: AbortSignal, text?: string, image?: Uint8Array): Promise<Delivery> {
    const config = current()
    if (!config) return { retryAfterMs: 60000, reason: 'Bağlantı eksik' }
    const method = image ? 'sendPhoto' : text ? 'sendMessage' : 'getChat'
    const body = new FormData()
    body.set('chat_id',config.chat)
    if (text) body.set(image ? 'caption' : 'text',text.slice(0,image ? 1000 : 4000))
    if (image) body.set('photo',new Blob([new Uint8Array(image)], {type:'image/png'}),'MemoBot.png')
    try {
      const response = await request('https://api.telegram.org/bot'+config.token+'/'+method,{
        method:'POST',body,signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),redirect:'error',
      })
      const result = await response.json()
      if (response.ok && result.ok === true) return 'sent'
      const wait = Number(result.parameters?.retry_after)
      const code = Number(result.error_code ?? response.status)
      return { retryAfterMs: Number.isFinite(wait) && wait > 0 ? wait*1000 : 0,
        permanent: [400,401,403,404].includes(code), reason: 'Telegram HTTP '+code+
          (code===403 ? ' · Sohbet iznini kontrol et' : code===401 ? ' · Bağlantı ayarını kontrol et' : '') }
    } catch (error) {
      const code = (error as {cause?: {code?:string}}).cause?.code
      const offline = ['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT'].includes(code ?? '')
      return {retryAfterMs:0,uncertain: Boolean(text) && !offline,reason:offline ? 'Telegram bağlantısı kurulamadı' : 'Telegram yanıtı doğrulanamadı'}
    }
  }
  return {
    target() {
      const config = current()
      return config ? createHash('sha256').update(JSON.stringify(config)).digest('hex') : null
    },
    send: (report,signal) => call(signal,telegramReportText(report)),
    notify: (text,signal,image) => call(signal,text,image),
    check: signal => call(signal),
  }
}
