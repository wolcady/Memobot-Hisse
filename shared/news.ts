import type { BistUniverse } from './bist.ts'

export const bistNewsPath = '/api/bist/news'

export const newsCategories = {
  financial: 'Finansal rapor ve tablo',
  outlook: 'Beklenti ve görünüm',
  business: 'İş ilişkisi, sözleşme ve yatırım',
  asset: 'Varlık alımı ve satımı',
  dividend: 'Temettü ve hak kullanımı',
  capital: 'Sermaye ve pay işlemleri',
  buyback: 'Geri alım ve ortak işlemleri',
  merger: 'Birleşme, devralma ve bölünme',
  governance: 'Genel kurul ve yönetim',
  audit: 'Bağımsız denetim',
  adverse: 'Dava, faaliyet ve finansal zorluk',
  regulatory: 'Düzenleyici işlem',
  trading: 'İşlem sırası ve piyasa',
  other: 'Diğer',
} as const

export type NewsCategory = keyof typeof newsCategories
export type NewsDirection = 'olumlu' | 'olumsuz' | 'nötr' | 'karma' | 'belirsiz'
export type NewsImportance = 'düşük' | 'orta' | 'yüksek'
export type NewsQuality =
  | 'READY' | 'SOURCE_DELAYED' | 'STALE' | 'PARTIAL' | 'SOURCE_UNAVAILABLE' | 'SOURCE_NOT_CONFIGURED'
  | 'LICENSE_UNVERIFIED' | 'RATE_LIMITED' | 'UNMATCHED_ISSUER' | 'SCHEMA_ERROR' | 'STORAGE_UNAVAILABLE'

export type NewsReason = NewsQuality | 'PUBLICATION_UNVERIFIED' | 'UNLINKED_REVISION' | 'INVALID_EVENT'
export type NewsRevision = 'original' | 'correction' | 'cancellation' | 'supplement'

export interface NewsIssuer {
  companyName: string
  kapIssuerId?: string
  isin?: string
  symbol: string
  indices: ('BIST30' | 'BIST100')[]
}

export interface NewsEvent {
  market: 'BIST'
  source: { id: string; name: string; kind: 'kap' | 'news' }
  id: string
  kapDisclosureId?: string
  title: string
  issuers: NewsIssuer[]
  unmatchedClaims: { companyName?: string; kapIssuerId?: string; isin?: string; symbol?: string }[]
  originalCategory: string
  category: NewsCategory
  subcategory?: string
  publishedAt: string | null
  availableAt: string | null
  updatedAt: string | null
  receivedAt: string
  firstSeenAt: string
  lastSeenAt: string
  url: string
  summary: string
  tags: string[]
  direction: NewsDirection
  horizon: 'kısa' | 'orta' | 'uzun' | 'belirsiz'
  importance: NewsImportance
  confidence: NewsImportance
  rationale: string
  quality: NewsQuality
  reasons: NewsReason[]
  revision: NewsRevision
  relatedIds: string[]
}

export interface NewsSourceStatus {
  id: string
  name: string
  kind: 'kap' | 'news'
  quality: NewsQuality
  reasons: NewsReason[]
  lastCheckAt: string | null
  lastSuccessAt: string | null
  lastPublishedAt: string | null
  retryAt: string | null
  usingCache: boolean
  invalidEvents: number
}

export interface NewsScope {
  universe: BistUniverse
  watchlist: string[]
  symbol?: string
}

export interface NewsFeed {
  sources: NewsSourceStatus[]
  events: NewsEvent[]
  newToday: number
}

export interface NewsDecisionSnapshot {
  version: string
  from: string
  sources: NewsSourceStatus[]
  events: NewsEvent[]
  truncated: boolean
}

export const newSourceStatus = (id: string, name: string, kind: NewsSourceStatus['kind'], quality: NewsQuality): NewsSourceStatus => ({
  id, name, kind, quality, reasons: [quality], lastCheckAt: null, lastSuccessAt: null, lastPublishedAt: null,
  retryAt: null, usingCache: false, invalidEvents: 0,
})
