import type {
  AgentStatus, CandidateStatus, Confidence, NewsEffect, NotificationType, Period, Trend, Universe,
} from './types'

export const periodLabels: Record<Period, string> = { daily: 'Günlük', weekly: 'Haftalık' }
export const universeLabels: Record<Universe, string> = {
  bist30: 'BIST 30',
  bist100: 'BIST 100',
  all: 'Tüm uygun hisseler',
  watchlist: 'Kendi izleme listem',
}
export const confidenceLabels: Record<Confidence, string> = { high: 'Yüksek', medium: 'Orta', low: 'Düşük' }
export const candidateLabels: Record<CandidateStatus, string> = { buy: 'Alım adayı', watch: 'İzle', excluded: 'Filtre dışı' }
export const trendLabels: Record<Trend, string> = { up: 'Yükseliş', flat: 'Yatay', down: 'Düşüş' }
export const effectLabels: Record<NewsEffect, string> = {
  positive: 'Olumlu', neutral: 'Nötr', negative: 'Olumsuz', unclear: 'Belirsiz',
}
export const agentStatusLabels: Record<AgentStatus, string> = {
  ready: 'Hazır', delayed: 'Gecikmeli', missing: 'Eksik veri', error: 'Hata', unconfigured: 'Yapılandırılmadı',
}
export const notificationLabels: Record<NotificationType, string> = {
  daily: 'Günlük aday özeti',
  weekly: 'Haftalık değerlendirme',
  zone: 'Destek / direnç uyarısı',
  candidate: 'Filtre koşulu uyarısı',
  news: 'KAP / haber bildirimi',
}

const round = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })
const fixed = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const flexible = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const local = { timeZone: 'Europe/Istanbul' }
const clock = new Intl.DateTimeFormat('tr-TR', { ...local, hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('tr-TR', { ...local, day: 'numeric', month: 'short' })
const date = new Intl.DateTimeFormat('tr-TR', { ...local, day: 'numeric', month: 'long', year: 'numeric' })
const dateKeyFormatter = new Intl.DateTimeFormat('sv-SE', {
  ...local, day: '2-digit', month: '2-digit', year: 'numeric',
})

export const integer = (value: number) => round.format(value)
export const number = (value: number) => fixed.format(value)
export const decimal = (value: number) => flexible.format(value)
export const change = (value: number) => `${value < 0 ? '−' : value > 0 ? '+' : ''}%${number(Math.abs(value))}`
export const percent = (value: number) => `%${decimal(value)}`
export const timeText = (at: string) => clock.format(new Date(at))
export const dayText = (at: string) => day.format(new Date(at))
export const dateText = (at: string) => date.format(new Date(at))
export const dateKey = (at: string) => dateKeyFormatter.format(new Date(at))

export function shortTime(at?: string) {
  return at ? `${dayText(at)}, ${timeText(at)}` : '—'
}
