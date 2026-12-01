export const bulletinsPath = '/api/bist/bulletins'

export const bulletinSources = {
  osmanli: 'Osmanlı Yatırım',
} as const

export type BulletinSource = keyof typeof bulletinSources
export type BulletinOpinion = 'GÜÇLÜ AL' | 'AL' | 'BEKLE' | 'SAT/ÇIKIŞ' | 'GÜÇLÜ SAT'
export type BulletinIssue = 'NO_TEXT' | 'LINK_NOT_CONFIGURED' | 'TOO_LARGE' | 'PARSE_ERROR'

export interface BulletinPoint {
  text: string
  origin: string
  tableOpinion?: { symbol: string; opinion: BulletinOpinion }
}

export interface BulletinMarket {
  direction: 'BUY' | 'SELL' | 'NEUTRAL'
  reasons: string[]
}
export const bulletinMarketLabels = { BUY: 'Alıma uygun', SELL: 'Satıma uygun', NEUTRAL: 'Nötr' } as const

export interface BulletinIssuerTransaction {
  symbol: string
  kind: 'BUYBACK' | 'SALE'
  shares: number
  price: number
}

export interface BulletinMarketQuote {
  label: string
  value: number
  change: number
}

export interface BulletinAnalysis {
  market?: BulletinMarket
  quotes: BulletinMarketQuote[]
  transactions: BulletinIssuerTransaction[]
}
export interface BulletinDocument {
  origin: string
  text: string
  truncated?: boolean
}

export interface BulletinPreview {
  id: string
  source: BulletinSource
  subject: string
  receivedAt: string
  observedAt: string
  points: BulletinPoint[]
  issue?: BulletinIssue
  analysis?: BulletinAnalysis
  documents?: BulletinDocument[]
}

export interface BulletinFeed {
  status: 'NOT_CONFIGURED' | 'CONFIG_ERROR' | 'LOCAL_ONLY' | 'CHECKING' | 'READY' | 'EMPTY' | 'AUTH_FAILED' | 'UNAVAILABLE'
  day: string
  checkedAt: string | null
  sources: BulletinSource[]
  bulletins: BulletinPreview[]
}

export interface DecisionBulletins {
  items: (Pick<BulletinPreview, 'id' | 'subject' | 'receivedAt' | 'observedAt' | 'points'> & {
    source: BulletinSource | 'info' // Stored decisions may reference the previous bulletin source.
    opinion: BulletinOpinion | null
    authenticated: boolean
  })[]
  affectedLabel: boolean
}
