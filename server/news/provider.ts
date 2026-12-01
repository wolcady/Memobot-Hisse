import type { NewsQuality } from '../../shared/news.ts'
import { object, retryAfter } from '../bist/provider.ts'
import { issuerDirectory, requiredText } from './normalize.ts'
import type { NewsIdentity } from './normalize.ts'

type Env = Record<string, string | undefined>

export interface NewsSource extends NewsIdentity {
  url: URL
  token?: string
  requestsPerDay: number
  intervalMs: number
  spacingMs: number
  historyDays: number
}

export interface SourceConfig {
  id: string
  name: string
  kind: NewsSource['kind']
  quality: NewsQuality
  source?: NewsSource
}

export class NewsFailure extends Error {
  readonly quality: NewsQuality
  readonly retryAt?: string
  constructor(quality: NewsQuality, retryAt?: string) {
    super(quality)
    this.quality = quality
    this.retryAt = retryAt
  }
}

function https(value: unknown) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url : undefined
  } catch {
    return undefined
  }
}

function number(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error('invalid limit')
  return value
}

export function parseSources(env: Env): SourceConfig[] {
  const incomplete: SourceConfig = { id: 'kap', name: 'KAP', kind: 'kap', quality: 'SOURCE_NOT_CONFIGURED' }
  if (!env.BIST_NEWS_SOURCES) return [incomplete]
  try {
    const items: unknown = JSON.parse(env.BIST_NEWS_SOURCES)
    if (!Array.isArray(items) || items.length < 1 || items.length > 10) return [incomplete]
    const seen = new Set<string>()
    let kapConfigured = false
    return items.map((value): SourceConfig => {
      const raw = object(value)
      const id = requiredText(raw.id, 40)
      const name = requiredText(raw.name, 80)
      const kind = raw.kind
      if (!/^[a-z0-9_-]+$/.test(id) || seen.has(id) || (kind !== 'kap' && kind !== 'news')) throw new Error('invalid source')
      if (kind === 'kap' && kapConfigured) throw new Error('duplicate KAP source')
      if (kind === 'kap') kapConfigured = true
      seen.add(id)
      const identity = { id, name, kind } as const
      if (!https(raw.usageReference)) return { ...identity, quality: 'LICENSE_UNVERIFIED' }
      const url = https(raw.url)
      const linkHosts = raw.linkHosts
      const tokenEnv = raw.tokenEnv
      const token = typeof tokenEnv === 'string' && /^BIST_NEWS_TOKEN_[A-Z0-9_]+$/.test(tokenEnv) ? env[tokenEnv] : undefined
      if (!url || !Array.isArray(linkHosts) || !linkHosts.length || linkHosts.length > 30 ||
        !linkHosts.every((host) => typeof host === 'string' && /^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) ||
        (tokenEnv !== undefined && !token) || (kind === 'kap' && (!https(raw.contractReference) || !token))) {
        return { ...identity, quality: 'SOURCE_NOT_CONFIGURED' }
      }
      url.pathname = url.pathname.replace(/\/+$/, '') + '/'
      try {
        return { ...identity, quality: 'SOURCE_UNAVAILABLE', source: {
          ...identity, url, token, linkHosts,
          requestsPerDay: number(raw.requestsPerDay, 1, 1_000_000),
          intervalMs: number(raw.intervalMs, 15_000, 86_400_000),
          spacingMs: number(raw.spacingMs ?? 1000, 100, 60_000),
          historyDays: number(raw.historyDays ?? 7, 1, 366),
          delaySeconds: number(raw.delaySeconds ?? 0, 0, 86400),
        } }
      } catch {
        return { ...identity, quality: 'SOURCE_NOT_CONFIGURED' }
      }
    })
  } catch {
    return [incomplete]
  }
}

export interface Validators {
  target: string
  etag?: string
  modified?: string
}

export type EventPage = { unchanged: true; validators: Validators } | {
  unchanged: false; validators: Validators; events: unknown[]; nextCursor?: string; hasMore: boolean
}

export function newsProvider(source: NewsSource, reserve: () => Promise<void>, request = fetch) {
  async function read(path: string, stored?: Validators) {
    await reserve()
    const headers = new Headers({ Accept: 'application/json' })
    if (source.token) headers.set('Authorization', `Bearer ${source.token}`)
    if (stored?.target === path) {
      if (stored.etag) headers.set('If-None-Match', stored.etag)
      if (stored.modified) headers.set('If-Modified-Since', stored.modified)
    }
    try {
      const reply = await request(new URL(path, source.url), {
        headers, redirect: 'error', signal: AbortSignal.timeout(12_000),
      })
      const etag = reply.headers.get('etag')?.slice(0, 512) ?? undefined
      const modified = reply.headers.get('last-modified')?.slice(0, 128) ?? undefined
      const validators = { target: path, etag, modified }
      if (reply.status === 304 && stored?.target === path && (stored.etag || stored.modified)) {
        return { unchanged: true as const, validators: { target: path, etag: etag ?? stored.etag, modified: modified ?? stored.modified } }
      }
      if (!reply.ok) {
        await reply.body?.cancel().catch(() => {})
        if (reply.status === 429) throw new NewsFailure('RATE_LIMITED', retryAfter(reply.headers.get('retry-after'), Date.now()))
        throw new NewsFailure('SOURCE_UNAVAILABLE')
      }
      if (!reply.body) throw new NewsFailure('SCHEMA_ERROR')
      const decoder = new TextDecoder()
      let data = ''
      let size = 0
      for await (const bytes of reply.body as unknown as AsyncIterable<Uint8Array>) {
        size += bytes.byteLength
        if (size > 12 * 1024 * 1024) throw new NewsFailure('SCHEMA_ERROR')
        data += decoder.decode(bytes, { stream: true })
      }
      try {
        return { unchanged: false as const, validators, payload: JSON.parse(data + decoder.decode()) as unknown }
      } catch {
        throw new NewsFailure('SCHEMA_ERROR')
      }
    } catch (error) {
      if (error instanceof NewsFailure) throw error
      throw new NewsFailure('SOURCE_UNAVAILABLE')
    }
  }

  return {
    async issuers() {
      const result = await read('issuers')
      try {
        return issuerDirectory(result.unchanged ? null : result.payload)
      } catch {
        throw new NewsFailure('SCHEMA_ERROR')
      }
    },
    async events(cursor: string | undefined, since: string, validators?: Validators): Promise<EventPage> {
      const search = new URLSearchParams(cursor ? { cursor } : { since })
      const result = await read(`events?${search}`, validators)
      if (result.unchanged) return result
      try {
        const raw = object(result.payload)
        const { events } = raw
        const nextCursor = raw.nextCursor === undefined || raw.nextCursor === null ? undefined :
          typeof raw.nextCursor === 'string' && raw.nextCursor.length <= 1024 && raw.nextCursor.length > 0 ? raw.nextCursor : null
        if (!Array.isArray(events) || events.length > 1000 || nextCursor === null ||
          (raw.hasMore !== undefined && typeof raw.hasMore !== 'boolean') ||
          (raw.hasMore && (!nextCursor || nextCursor === cursor))) throw new Error('invalid page')
        return { unchanged: false, events, nextCursor, hasMore: raw.hasMore === true, validators: result.validators }
      } catch {
        throw new NewsFailure('SCHEMA_ERROR')
      }
    },
  }
}

export function backoff(intervalMs: number, failures: number) {
  return Math.max(intervalMs, Math.min(3_600_000, Math.max(intervalMs, 60_000) * 2 ** Math.min(failures - 1, 8)))
}
