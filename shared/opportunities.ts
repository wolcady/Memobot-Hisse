export const opportunitiesPath = '/api/bist/opportunities'
export const opportunityPeriods = ['daily', 'weekly'] as const
export type OpportunityPeriod = typeof opportunityPeriods[number]
export type OpportunitySignal = 'breakout' | 'volume'

export interface OpportunityMetric {
  symbol: string
  close: number
  previousClose: number
  priorHigh: number
  volumeRatio: number
}
export interface OpportunityRow extends OpportunityMetric {
  signals: OpportunitySignal[]
}
export interface OpportunityList {
  date: string | null
  covered: number
  missing: string[]
  rows: OpportunityRow[]
}
export interface OpportunityReport {
  version: 1
  fetchedAt: string
  sampledAt?: string
  total: number
  checked: number
  listSource: 'borsapy' | 'snapshot'
  referenceDate: string
  periods: Record<OpportunityPeriod, OpportunityList>
}
export type OpportunityStatus = 'EMPTY' | 'READY' | 'PARTIAL' | 'STALE' | 'RATE_LIMITED' | 'ACCESS_DENIED' |
  'SOURCE_UNAVAILABLE' | 'RUNTIME_MISSING' | 'NO_DATA' | 'SCHEMA_ERROR' | 'BUSY' | 'STORAGE_ERROR'
export interface OpportunityView {
  status: OpportunityStatus
  report: OpportunityReport | null
  retained?: boolean
}
