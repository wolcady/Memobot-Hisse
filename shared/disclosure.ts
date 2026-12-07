export type NewsImpact = 'OLUMLU' | 'OLUMSUZ' | 'NÖTR' | 'KARMA' | 'BELİRSİZ'
export interface BrokerDisclosure {
  id: string
  symbol: string
  url: string
  publishedAt?: string | null
  receivedAt: string
  observedAt: string
  impact: NewsImpact
  category: string
  reason: string
  important: boolean
  tradingStatus?: 'HALTED' | 'RESUMED'
}
export type BrokerMailStatus = 'CHECKING' | 'READY' | 'AUTH_FAILED' | 'UNAVAILABLE' | 'NOT_CONFIGURED'
