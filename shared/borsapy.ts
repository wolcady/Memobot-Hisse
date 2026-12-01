import type { MarketCandle, MarketCandleStatus } from './market-candles.ts'

export const borsapyPath = '/api/bist/borsapy'
export type BorsapyStatus = MarketCandleStatus
export interface BorsapyCatalog {
  status: BorsapyStatus
  members: string[]
  all: string[]
  bist30?: string[]
  names?: Record<string, string>
  referenceDate: string
  listSource: 'borsapy' | 'snapshot'
}
export interface BorsapyHistory {
  status: BorsapyStatus
  fetchedAt?: string
  rows: MarketCandle[]
}
export const statementLabels = { balance: 'Bilanço', income: 'Gelir tablosu', cash: 'Nakit akışı' } as const
export type StatementName = keyof typeof statementLabels
export interface BorsapyTable {
  periods: string[]
  rows: { label: string; values: (number | null)[] }[]
}
export interface BorsapyFinancials {
  status: BorsapyStatus
  group?: 'XI_29' | 'UFRS'
  fetchedAt?: string
  tables?: Partial<Record<StatementName, BorsapyTable>>
}
