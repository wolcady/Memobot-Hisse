import type { Attribution, PortfolioInput, PortfolioTrade, SignalChoice } from '../../shared/portfolio.ts'
import { validSymbol } from '../bist/provider.ts'
import { localDay, shiftDay } from '../bist/calendar.ts'

export const cents = (value: number) => Math.round(value * 100) / 100
export function portfolioInput(raw: unknown, today: string): PortfolioInput {
  if (!raw || typeof raw !== 'object') throw new Error('İşlem bilgileri eksik.')
  const v = raw as Partial<PortfolioInput>
  const numeric = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
  if (typeof v.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(v.id) || !validSymbol(v.symbol) ||
    typeof v.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !Number.isFinite(Date.parse(v.date)) ||
    shiftDay(v.date, 0) !== v.date || v.date < '1990-01-01' || v.date > today ||
    !['BUY', 'SELL'].includes(v.side ?? '') || !['MANUAL', 'MEMOBOT'].includes(v.origin ?? '') ||
    !Number.isSafeInteger(v.quantity) || !numeric(v.quantity, 1, 1e9) || !numeric(v.price, 0.0001, 1e7) ||
    !numeric(v.fee, 0, 1e8) || v.fee! > v.quantity! * v.price!) throw new Error('Tarih, hisse, yön, adet, fiyat ve komisyon alanlarını kontrol et.')
  const { id, date, symbol, side, quantity, price, fee, origin } = v as PortfolioInput
  const names = [v.actor, v.recordedBy].map(value => {
    if (value == null || value === '') return undefined
    if (typeof value !== 'string' || value.trim().length > 80 || /[\r\n]/.test(value)) throw new Error('İsim alanlarını kontrol et.')
    return value.trim() || undefined
  })
  let executedAt: string | undefined
  if (v.executedAt) {
    const instant = Date.parse(v.executedAt)
    if (typeof v.executedAt !== 'string' || !Number.isFinite(instant) || localDay(instant) !== date ||
      !/(?:Z|[+-]\d\d:\d\d)$/.test(v.executedAt)) throw new Error('İşlem saati seçilen tarihte olmalı.')
    executedAt = new Date(instant).toISOString()
  }
  const botAdvice = v.botAdvice ?? 'UNKNOWN'
  if (!['YES', 'NO', 'UNKNOWN'].includes(botAdvice)) throw new Error('MemoBot önerisi alanını kontrol et.')
  if (v.signalId && (side !== 'BUY' || botAdvice !== 'YES' || typeof v.signalId !== 'string' || v.signalId.length > 100))
    throw new Error('Sinyal yalnızca MemoBot önerisi işaretli alışa bağlanabilir.')
  return { id, date, symbol, side, quantity, price, fee, origin, actor: names[0], recordedBy: names[1],
    executedAt, botAdvice, signalId: v.signalId || undefined }
}

export type RecordedTrade = PortfolioInput & { recordedAt: string; match?: SignalChoice }

export function accountTrades(rows: RecordedTrade[]) {
  const holdings = new Map<string, { quantity: number; cost: number; positionId: string; attribution: Attribution; match?: SignalChoice }>()
  const records: PortfolioTrade[] = []
  const untimedDays = new Set(rows.filter(row => !row.executedAt).map(row => row.date))
  const orderTime = (row: RecordedTrade) => untimedDays.has(row.date) ? row.recordedAt : row.executedAt ?? row.recordedAt
  const ordered = [...rows].sort((a, b) => a.date.localeCompare(b.date) || orderTime(a).localeCompare(orderTime(b)) ||
    a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
  for (const row of ordered) {
    const attribution: Attribution = row.botAdvice === 'NO' ? 'OWN' : row.botAdvice === 'YES'
      ? row.match ? 'MEMOBOT_MATCHED' : 'MEMOBOT_UNLINKED' : 'UNKNOWN'
    const current = holdings.get(row.symbol) ?? { quantity: 0, cost: 0, positionId: 'position/' + row.id,
      attribution, match: row.match }
    const fields = { portfolioId: 'hisse/primary', positionId: current.positionId, attribution,
      positionAttribution: current.attribution, positionMatch: current.match }
    const amount = row.quantity * row.price
    if (row.side === 'BUY') {
      records.push({ ...row, ...fields, operation: current.quantity ? 'ADD' : 'OPEN', realized: null })
      current.quantity += row.quantity
      current.cost += amount + row.fee
    } else {
      if (row.quantity > current.quantity) throw new Error(row.symbol + ' için satış tarihinde yeterli adet yok.')
      const soldCost = current.cost * row.quantity / current.quantity
      current.quantity -= row.quantity
      current.cost -= soldCost
      records.push({ ...row, ...fields, operation: current.quantity ? 'PARTIAL' : 'CLOSE',
        disposedCost: cents(soldCost), realized: cents(amount - row.fee - soldCost) })
    }
    if (current.quantity) holdings.set(row.symbol, current)
    else holdings.delete(row.symbol)
  }
  return { holdings, records }
}
