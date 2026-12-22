import { newsCategories } from '../../shared/news.ts'
import type { NewsEvent, NewsImportance, NewsDirection } from '../../shared/news.ts'

export type NewsModelFeatures = {
  version: 'news-model-features-v1'
  sourceKind: 'kap' | 'news'
  category: keyof typeof newsCategories
  direction: NewsDirection
  horizon: NewsEvent['horizon']
  importance: NewsImportance
  confidence: NewsImportance
  quality: NewsEvent['quality']
  revision: NewsEvent['revision']
  issuerSymbols: string[]
}

const directions = new Set<NewsDirection>(['olumlu', 'olumsuz', 'nötr', 'karma', 'belirsiz'])
const levels = new Set<NewsImportance>(['düşük', 'orta', 'yüksek'])
const horizons = new Set<NewsEvent['horizon']>(['kısa', 'orta', 'uzun', 'belirsiz'])
const qualities = new Set<NewsEvent['quality']>([
  'READY', 'SOURCE_DELAYED', 'STALE', 'PARTIAL', 'SOURCE_UNAVAILABLE', 'SOURCE_NOT_CONFIGURED',
  'LICENSE_UNVERIFIED', 'RATE_LIMITED', 'UNMATCHED_ISSUER', 'SCHEMA_ERROR', 'STORAGE_UNAVAILABLE',
])
const revisions = new Set<NewsEvent['revision']>(['original', 'correction', 'cancellation', 'supplement'])
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Allowlisted deterministic features only; source prose and links never cross this boundary. */
export function newsModelFeatures(input: unknown): NewsModelFeatures {
  if (!record(input) || !record(input.source) ||
      (input.source.kind !== 'kap' && input.source.kind !== 'news') ||
      typeof input.category !== 'string' || !Object.hasOwn(newsCategories, input.category) ||
      typeof input.direction !== 'string' || !directions.has(input.direction as NewsDirection) ||
      typeof input.horizon !== 'string' || !horizons.has(input.horizon as NewsEvent['horizon']) ||
      typeof input.importance !== 'string' || !levels.has(input.importance as NewsImportance) ||
      typeof input.confidence !== 'string' || !levels.has(input.confidence as NewsImportance) ||
      typeof input.quality !== 'string' || !qualities.has(input.quality as NewsEvent['quality']) ||
      typeof input.revision !== 'string' || !revisions.has(input.revision as NewsEvent['revision']) ||
      !Array.isArray(input.issuers) || input.issuers.length > 25 ||
      !input.issuers.every((issuer) => record(issuer) && typeof issuer.symbol === 'string' && /^[A-Z0-9.-]{1,16}$/.test(issuer.symbol))) {
    throw new Error('invalid normalized news features')
  }
  const event = input as unknown as NewsEvent
  const issuerSymbols = [...new Set(event.issuers.map(({ symbol }) => symbol))]
  return {
    version: 'news-model-features-v1', sourceKind: event.source.kind, category: event.category,
    direction: event.direction, horizon: event.horizon, importance: event.importance,
    confidence: event.confidence, quality: event.quality, revision: event.revision, issuerSymbols,
  }
}
