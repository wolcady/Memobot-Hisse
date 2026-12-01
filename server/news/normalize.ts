import { newsCategories } from '../../shared/news.ts'
import type { NewsCategory, NewsDirection, NewsEvent, NewsImportance, NewsIssuer, NewsReason, NewsRevision } from '../../shared/news.ts'
import { utcTime } from '../bist/calendar.ts'
import { object, validSymbol } from '../bist/provider.ts'

type Claim = NewsEvent['unmatchedClaims'][number]
export interface NewsIdentity extends NewsEventSource {
  linkHosts: string[]
  delaySeconds: number
}
type NewsEventSource = NewsEvent['source']

export function requiredText(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('invalid text')
  return value.trim().replace(/\s+/g, ' ')
}

const optionalText = (value: unknown, max: number) =>
  value === undefined || value === null ? undefined : requiredText(value, max)

function claim(value: unknown): Claim {
  const raw = object(value)
  const companyName = optionalText(raw.companyName, 255)
  const kapIssuerId = optionalText(raw.kapIssuerId, 128)
  const isin = optionalText(raw.isin, 12)
  const symbol = optionalText(raw.symbol, 16)
  if ((isin && !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) || (symbol && !validSymbol(symbol))) {
    throw new Error('invalid issuer identity')
  }
  return { companyName, kapIssuerId, isin, symbol }
}

export interface IssuerDirectory {
  bySymbol: Map<string, NewsIssuer[]>
  byIsin: Map<string, NewsIssuer[]>
  byKapId: Map<string, NewsIssuer[]>
}

export function issuerDirectory(input: unknown): IssuerDirectory {
  const { issuers } = object(input)
  if (!Array.isArray(issuers) || issuers.length > 20_000) throw new Error('invalid issuer directory')
  const directory: IssuerDirectory = { bySymbol: new Map(), byIsin: new Map(), byKapId: new Map() }
  for (const row of issuers) {
    const raw = object(row)
    const { companyName, isin, kapIssuerId, symbol } = claim(row)
    const { market, currency, assetType, indices, active } = raw
    if (!companyName || !symbol || (!isin && !kapIssuerId) || market !== 'BIST' || currency !== 'TRY' || assetType !== 'equity' ||
      typeof active !== 'boolean' || !Array.isArray(indices) || !indices.every((x) => x === 'BIST30' || x === 'BIST100')) {
      throw new Error('invalid issuer directory row')
    }
    if (!active) continue
    const issuer = { companyName, isin, kapIssuerId, symbol, indices }
    for (const [index, value] of [[directory.bySymbol, symbol], [directory.byIsin, isin], [directory.byKapId, kapIssuerId]] as const) {
      if (!value) continue
      const matches = index.get(value) ?? []
      matches.push(issuer)
      index.set(value, matches)
    }
  }
  return directory
}

function matchIssuer(raw: Claim, directory: IssuerDirectory) {
  const { symbol, isin, kapIssuerId } = raw
  const candidates = symbol ? directory.bySymbol.get(symbol) : isin ? directory.byIsin.get(isin) :
    kapIssuerId ? directory.byKapId.get(kapIssuerId) : undefined
  const matches = candidates?.filter((issuer) => (!isin || issuer.isin === isin) && (!kapIssuerId || issuer.kapIssuerId === kapIssuerId))
  return matches?.length === 1 ? matches[0] : undefined
}

const consequentialCategories = new Set<NewsCategory>(['financial', 'merger', 'audit', 'adverse', 'regulatory', 'trading'])
const mediumCategories = new Set<NewsCategory>(['outlook', 'business', 'asset', 'dividend', 'capital', 'buyback', 'governance'])

// Rules match complete affirmative fact sentences within a verified source body.
const facts: { pattern: RegExp; summary: string; tag: string; direction: NewsDirection }[] = [
  { pattern: /^net kâr (?:önceki döneme göre )?arttı$/u, summary: 'Metin net kârda artış bildiriyor.', tag: 'net-kâr-artışı', direction: 'olumlu' },
  { pattern: /^net kâr (?:önceki döneme göre )?azaldı$/u, summary: 'Metin net kârda azalış bildiriyor.', tag: 'net-kâr-azalışı', direction: 'olumsuz' },
  { pattern: /^faaliyetler geçici olarak durduruldu$/u, summary: 'Metin faaliyetlerin geçici olarak durdurulduğunu bildiriyor.', tag: 'faaliyet-durması', direction: 'olumsuz' },
  { pattern: /^genel kurul toplantı tarihi açıklandı$/u, summary: 'Metinde genel kurul tarihi açıklanıyor.', tag: 'genel-kurul-tarihi', direction: 'nötr' },
  { pattern: /^sözleşme imzalandı$/u, summary: 'Metinde sözleşme imzalandığı belirtiliyor.', tag: 'imzalanan-sözleşme', direction: 'belirsiz' },
  { pattern: /^bağımsız denetçi olumsuz görüş bildirdi$/u, summary: 'Metin bağımsız denetçinin olumsuz görüş verdiğini bildiriyor.', tag: 'olumsuz-denetçi-görüşü', direction: 'olumsuz' },
  { pattern: /^bağımsız denetçi görüş vermekten kaçındı$/u, summary: 'Bağımsız denetçi görüş vermekten kaçındı.', tag: 'denetçi-görüş-vermekten-kaçındı', direction: 'olumsuz' },
  { pattern: /^işletmenin sürekliliğine ilişkin önemli belirsizlik (?:bulunmaktadır|vardır|tespit edildi)$/u, summary: 'İşletmenin sürekliliğine ilişkin önemli belirsizlik bildirildi.', tag: 'önemli-süreklilik-belirsizliği', direction: 'olumsuz' },
  { pattern: /^(?:şirket|ihraççı) (?:ödemede )?temerrüde düştü$/u, summary: 'Şirketin temerrüde düştüğü bildirildi.', tag: 'temerrüt', direction: 'olumsuz' },
  { pattern: /^(?:şirketin )?(?:payların|paylarının) işlem sırası (?:geçici olarak )?durduruldu$/u, summary: 'Payların işlem sırasının durdurulduğu bildirildi.', tag: 'işlem-sırası-durduruldu', direction: 'olumsuz' },
  { pattern: /^(?:şirketin )?(?:payların|paylarının) işlem sırası yeniden açıldı$/u, summary: 'Payların işlem sırasının yeniden açıldığı bildirildi.', tag: 'işlem-sırası-açıldı', direction: 'nötr' },
  { pattern: /^(?:şirketin )?finansal tablolarında (?:önemli|ciddi) (?:finansal )?usulsüzlük tespit edildi$/u, summary: 'Finansal tablolarda ciddi usulsüzlük tespit edildiği bildirildi.', tag: 'ciddi-finansal-usulsüzlük', direction: 'olumsuz' },
]

export function assessNews(content: string | undefined, category: NewsCategory) {
  const text = content?.toLocaleLowerCase('tr-TR')
  const ambiguous = text && /iddia|gerçeği yansıtm|doğru değil|varsayım|öngörü|tahmin|beklenmektedir/u.test(text)
  const matched = text && !ambiguous ? facts.filter(({ pattern }) =>
    text.split(/[.!?\n]+/u).some((sentence) => pattern.test(sentence.trim()))) : []
  const directions = new Set(matched.map(({ direction }) => direction))
  const direction: NewsDirection = directions.has('olumlu') && directions.has('olumsuz') ? 'karma' :
    directions.has('olumsuz') ? 'olumsuz' : directions.has('olumlu') ? 'olumlu' :
      directions.has('nötr') && !directions.has('belirsiz') ? 'nötr' : 'belirsiz'
  const importance: NewsImportance = consequentialCategories.has(category) ? 'yüksek' : mediumCategories.has(category) ? 'orta' : 'düşük'
  const horizon: NewsEvent['horizon'] = !matched.length ? 'belirsiz' : category === 'trading' || category === 'adverse' || category === 'governance'
    ? 'kısa' : category === 'merger' || category === 'business' ? 'uzun' : category === 'financial' || category === 'audit' ? 'orta' : 'belirsiz'
  return {
    summary: matched.length ? matched.map(({ summary }) => summary).join(' ') :
      content ? 'Kaynak metninden güvenle özetlenebilecek bir ayrıntı çıkarılamadı.' : 'Kaynak yalnızca başlık sağladı. İçerik özeti mevcut değil.',
    tags: [category, ...matched.map(({ tag }) => tag)],
    direction, horizon, importance, confidence: (matched.length ? 'orta' : 'düşük') as NewsImportance,
    rationale: matched.length ? 'Değerlendirme, kaynak metnindeki açık olgu cümlelerine dayanır. Önem, bildirim kategorisine göre belirlenir.' :
      'İçerikten yeterli kanıt bulunamadı. Önem, bildirilen kategoriyi yansıtır.',
  }
}

function time(value: unknown, now: string) {
  try {
    const parsed = utcTime(value)
    return parsed <= now ? parsed : null
  } catch {
    return null
  }
}

const revisions: NewsRevision[] = ['original', 'correction', 'cancellation', 'supplement']

export function normalizeEvent(input: unknown, origin: NewsIdentity, directory: IssuerDirectory, now: string): NewsEvent {
  const raw = object(input)
  const upstreamId = requiredText(raw.id, 200)
  const kapDisclosureId = origin.kind === 'kap' ? optionalText(raw.kapDisclosureId, 200) ?? upstreamId : undefined
  const id = kapDisclosureId ?? upstreamId
  const title = requiredText(raw.title, 700)
  const originalCategory = requiredText(raw.originalCategory, 255)
  const subcategory = optionalText(raw.subcategory, 180)
  const category = typeof raw.category === 'string' && Object.hasOwn(newsCategories, raw.category) ? raw.category as NewsCategory : 'other'
  const url = new URL(requiredText(raw.url, 2048))
  if (url.protocol !== 'https:' || url.username || url.password || !origin.linkHosts.includes(url.host) ||
    [...url.searchParams.keys()].some((key) => /auth|token|api[_-]?key|secret|password|signature/i.test(key))) throw new Error('invalid link')
  const rawRevision = raw.revision ?? 'original'
  if (typeof rawRevision !== 'string' || !revisions.includes(rawRevision as NewsRevision)) throw new Error('invalid revision')
  const revision = rawRevision as NewsRevision
  if (raw.relatedIds !== undefined && (!Array.isArray(raw.relatedIds) || raw.relatedIds.length > 20)) throw new Error('invalid relations')
  const relatedIds = [...new Set((raw.relatedIds as unknown[] | undefined ?? []).map((value) => requiredText(value, 200)).filter((value) => value !== id))]
  if (raw.issuers !== undefined && (!Array.isArray(raw.issuers) || raw.issuers.length > 25)) throw new Error('invalid event issuer list')
  const claims = (raw.issuers as unknown[] | undefined ?? []).map(claim)
  const issuers: NewsIssuer[] = []
  const unmatchedClaims: Claim[] = []
  for (const item of claims) {
    const matched = matchIssuer(item, directory)
    if (!matched) unmatchedClaims.push(item)
    else if (!issuers.some(({ symbol }) => symbol === matched.symbol)) issuers.push(matched)
  }

  const publishedAt = time(raw.publishedAt, now)
  const sourceAvailableAt = time(raw.availableAt, now)
  const sourceUpdatedAt = time(raw.updatedAt, now)
  const availableAt = sourceAvailableAt && publishedAt && sourceAvailableAt >= publishedAt ? sourceAvailableAt : null
  const updatedAt = sourceUpdatedAt && (!publishedAt || sourceUpdatedAt >= publishedAt) ? sourceUpdatedAt : null
  const reasons: NewsReason[] = []
  if (!publishedAt || (raw.availableAt != null && !availableAt) || (raw.updatedAt != null && !updatedAt)) reasons.push('PUBLICATION_UNVERIFIED')
  if (!issuers.length || unmatchedClaims.length) reasons.push('UNMATCHED_ISSUER')
  if (revision !== 'original' && !relatedIds.length) reasons.push('UNLINKED_REVISION')
  if (availableAt && publishedAt && origin.delaySeconds > 0 &&
    Date.parse(availableAt) - Date.parse(publishedAt) >= origin.delaySeconds * 1000) reasons.push('SOURCE_DELAYED')
  const quality = reasons.includes('UNMATCHED_ISSUER') ? 'UNMATCHED_ISSUER' :
    reasons.some((reason) => reason !== 'SOURCE_DELAYED') ? 'PARTIAL' : reasons.length ? 'SOURCE_DELAYED' : 'READY'
  const content = typeof raw.content === 'string' && raw.content.length <= 120_000 && raw.content.trim() ? raw.content : undefined
  return {
    market: 'BIST', id, kapDisclosureId, source: { id: origin.id, name: origin.name, kind: origin.kind },
    title, issuers, unmatchedClaims, originalCategory, category, subcategory, publishedAt, availableAt,
    updatedAt, receivedAt: now, firstSeenAt: now, lastSeenAt: now, url: url.toString(), ...assessNews(content, category),
    quality, reasons, revision, relatedIds,
  }
}
