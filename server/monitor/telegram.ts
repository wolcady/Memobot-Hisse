import { createHash } from 'node:crypto'
import { bulletinMarketLabels } from '../../shared/bulletins.ts'
import type { MonitorReport, MonitorReportKind } from '../../shared/monitor.ts'
import { telegramChat, telegramToken } from '../connections/config.ts'

const labels: Record<MonitorReportKind, string> = {
  PREOPEN: 'Açılış öncesi', OPEN_SESSION: 'İlk seans taraması', HOURLY: 'Saatlik özet',
  SCAN: 'Tarama güncellemesi', OPPORTUNITY: 'Aday listesi değişikliği', CLOSE: 'Kapanış', WEEKLY: 'Haftalık rapor',
}
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const marketValue = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 6 })
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', timeStyle: 'short' })

export function telegramReportText(report: MonitorReport) {
  const { coverage } = report
  const lines = [
    'MemoBot Hisse · ' + labels[report.kind] + ' · ' + report.sessionDate + ' ' + time.format(new Date(report.publishedAt)),
    coverage.evaluated + '/' + coverage.total + ' hisse değerlendirildi · ' + report.activeCount + ' aktif aday',
  ]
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
  if (report.dataAt) lines.push('Fiyat verisi: ' + time.format(new Date(report.dataAt)) + ' (İstanbul)')
  for (const row of report.financialUpdates ?? []) {
    details.push(row.symbol + ' · Mali tablo: ' + row.previousPeriodEnd + ' → ' + row.periodEnd +
      ' · Temel ' + number.format(row.previousScore) + ' → ' + number.format(row.score) + '\n' + row.reason)
  }
  for (const row of report.bulletinUpdates ?? []) {
    details.push(row.symbol + ' · Osmanlı bülteni ' + row.opinion + ' · ' +
      (row.points > 0 ? '+' : '') + number.format(row.points) + ' puan')
  }
  for (const row of report.entries) {
    details.push(row.symbol + ' · Yeni aday · Temel ' + number.format(row.fundamentalScore) +
      ' · Teknik ' + number.format(row.technicalScore) + ' · Birleşik ' + number.format(row.combinedScore) + '\n' +
      (row.bulletin ? 'Osmanlı bülteni ' + row.bulletin.opinion + ' · ' + (row.bulletin.points > 0 ? '+' : '') +
        number.format(row.bulletin.points) + ' puan\n' : '') +
      [...new Set([row.reasons[0], ...row.reasons.slice(-2)])].filter(Boolean).join('\n') + '\nTetik ' + number.format(row.entry) + ' TL · Zarar kes ' + number.format(row.stop) +
      ' TL · Hedef ' + number.format(row.target) + ' TL')
  }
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
type Delivery = 'sent' | { retryAfterMs: number }
export interface MonitorTelegram {
  target(): string | null
  send(report: MonitorReport, signal: AbortSignal): Promise<Delivery>
}

export function startMonitorTelegram(settings: () => TelegramSettings, request = fetch): MonitorTelegram {
  function current() {
    const { token, chat } = settings()
    return token && chat && telegramToken(token) && telegramChat(chat) ? { token, chat } : null
  }
  return {
    target() {
      const config = current()
      return config ? createHash('sha256').update(JSON.stringify(config)).digest('hex') : null
    },
    async send(report, signal) {
      const config = current()
      if (!config) return { retryAfterMs: 60_000 }
      try {
        const response = await request('https://api.telegram.org/bot' + config.token + '/sendMessage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: config.chat, text: telegramReportText(report) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          redirect: 'error',
        })
        const result = await response.json()
        if (response.ok && result.ok === true) return 'sent'
        const wait = Number(result.parameters?.retry_after)
        return { retryAfterMs: Number.isFinite(wait) && wait > 0 ? wait * 1000 : 0 }
      } catch {
        return { retryAfterMs: 0 }
      }
    },
  }
}
