import { setTimeout as wait } from 'node:timers/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { bistNewsPath, newSourceStatus } from '../../shared/news.ts'
import type { NewsDecisionSnapshot, NewsEvent, NewsFeed, NewsQuality, NewsReason, NewsScope, NewsSourceStatus } from '../../shared/news.ts'
import { iso, shiftDay } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { normalizeEvent } from './normalize.ts'
import type { IssuerDirectory } from './normalize.ts'
import { backoff, NewsFailure, newsProvider, parseSources } from './provider.ts'
import type { NewsSource } from './provider.ts'
import { mergeEvent, newsStore } from './store.ts'
import type { NewsState } from './store.ts'

const dayMs = 86_400_000
const overlapMs = 900_000

function maxTime(times: (string | null)[]) {
  return times.reduce<string | null>((latest, time) => time && (!latest || time > latest) ? time : latest, null)
}

function currentQuality(reasons: NewsReason[]): NewsQuality {
  if (reasons.includes('INVALID_EVENT') || reasons.includes('PUBLICATION_UNVERIFIED') || reasons.includes('UNLINKED_REVISION')) return 'PARTIAL'
  if (reasons.includes('UNMATCHED_ISSUER')) return 'UNMATCHED_ISSUER'
  if (reasons.includes('SOURCE_DELAYED')) return 'SOURCE_DELAYED'
  return 'READY'
}

function collector(source: NewsSource, store: ReturnType<typeof newsStore>, initial: NewsSourceStatus) {
  let directory: { value: IssuerDirectory; expires: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: Promise<void> | undefined
  let stopped = false
  let storageError = false
  let status = initial

  async function cycle() {
    let next = Date.now() + source.intervalMs
    try {
      const finished = await store.locked(source.id, async (session) => {
        const state: NewsState = await session.load() ?? { status: initial, requests: 0, nextAt: 0, failures: 0 }
        const now = Date.now()
        if (state.nextAt > now || stopped) return state

        const provider = newsProvider(source, async () => {
          const spacing = (state.lastRequestAt ?? 0) + source.spacingMs - Date.now()
          if (spacing > 0) await wait(spacing)
          const at = Date.now()
          const day = iso(at).slice(0, 10)
          const count = state.quotaDay === day ? state.requests : 0
          if (count >= source.requestsPerDay) throw new NewsFailure('RATE_LIMITED', iso(Date.parse(shiftDay(day, 1))))
          state.quotaDay = day
          state.requests = count + 1
          state.lastRequestAt = at
          await session.checkpoint(state)
        })
        const checkedAt = iso(now)
        let invalid = 0

        try {
          if (!directory || directory.expires <= now) {
            const value = await provider.issuers()
            directory = { value, expires: now + 12 * 3_600_000 }
          }
          if (state.reuseSinceUntil && state.reuseSinceUntil <= now && !state.cycleStartedAt) {
            state.pendingSince = undefined
            state.reuseSinceUntil = undefined
          }
          state.pendingSince ??= state.completedSince
            ? iso(Date.parse(state.completedSince) - overlapMs)
            : iso(now - source.historyDays * dayMs)
          state.cycleStartedAt ??= checkedAt
          const page = await provider.events(state.cursor, state.pendingSince, state.validators)
          const receivedAt = iso(Date.now())
          const byId = new Map<string, NewsEvent>()
          if (!page.unchanged) {
            for (const value of page.events) {
              try {
                const event = normalizeEvent(value, source, directory.value, receivedAt)
                byId.set(event.id, mergeEvent(byId.get(event.id), event))
              } catch {
                invalid++
              }
            }
            if (invalid && byId.size === 0) throw new NewsFailure('SCHEMA_ERROR')
            state.cursor = page.nextCursor ?? state.cursor
          }
          const accepted = [...byId.values()]
          const reasons = new Set<NewsReason>(accepted.flatMap((event) => event.reasons))
          if (invalid) reasons.add('INVALID_EVENT')
          if (!page.unchanged && (accepted.length || invalid)) state.batchReasons = [...reasons]
          const hasMore = !page.unchanged && page.hasMore
          if (!hasMore) {
            state.completedSince = state.cycleStartedAt
            state.cycleStartedAt = undefined
            if (!state.cursor && (page.validators.etag || page.validators.modified)) {
              state.reuseSinceUntil ??= now + Math.max(source.intervalMs * 2, 300_000)
            } else {
              state.pendingSince = undefined
              state.reuseSinceUntil = undefined
            }
          }
          state.validators = page.validators
          state.failures = 0
          state.nextAt = Date.now() + source.intervalMs
          const quality = currentQuality(state.batchReasons ?? [])
          state.status = {
            ...state.status, quality, reasons: state.batchReasons?.length ? state.batchReasons : [quality],
            lastCheckAt: checkedAt, lastSuccessAt: receivedAt,
            lastPublishedAt: maxTime([state.status.lastPublishedAt, ...accepted.map(({ publishedAt }) => publishedAt)]),
            usingCache: false, retryAt: null, invalidEvents: page.unchanged ? state.status.invalidEvents : invalid,
          }
          await session.commit(state, accepted)
        } catch (error) {
          if (!(error instanceof NewsFailure)) throw error
          state.failures = Math.min(10, state.failures + 1)
          state.nextAt = Math.max(Date.now() + backoff(source.intervalMs, state.failures), error.retryAt ? Date.parse(error.retryAt) : 0)
          const lastSuccess = state.status.lastSuccessAt
          const stale = Boolean(lastSuccess && now - Date.parse(lastSuccess) > Math.max(3 * source.intervalMs, 180_000))
          const quality = stale && error.quality === 'SOURCE_UNAVAILABLE' ? 'STALE' : error.quality
          const reasons = [...new Set<NewsReason>([error.quality, ...(stale ? ['STALE' as const] : []), ...(state.batchReasons ?? [])])]
          state.status = {
            ...state.status, quality, reasons, lastCheckAt: checkedAt,
            usingCache: Boolean(lastSuccess), retryAt: iso(state.nextAt), invalidEvents: invalid || state.status.invalidEvents,
          }
          await session.checkpoint(state)
        }
        return state
      })
      storageError = false
      if (finished) {
        status = finished.status
        next = finished.nextAt
      }
    } catch {
      storageError = true
    }
    if (!stopped) {
      timer = setTimeout(run, Math.max(1000, next - Date.now()))
      timer.unref()
    }
  }

  function run() { active = cycle() }
  run()
  return {
    status: (persisted?: NewsSourceStatus): NewsSourceStatus => storageError
      ? { ...status, quality: 'STORAGE_UNAVAILABLE', reasons: ['STORAGE_UNAVAILABLE'], usingCache: false }
      : persisted ?? status,
    async stop() {
      stopped = true
      clearTimeout(timer)
      await active
    },
  }
}

export function startNewsRuntime(env: Record<string, string | undefined>) {
  const configs = parseSources(env)
  const enabled = configs.flatMap((item) => item.source ? [item.source] : [])
  const database = env.DATABASE_URL && /^postgres(?:ql)?:\/\//.test(env.DATABASE_URL) ? env.DATABASE_URL : undefined
  const store = enabled.length && database ? newsStore(database) : undefined
  const initial = configs.map((item) => newSourceStatus(item.id, item.name, item.kind,
    item.source && !store ? 'STORAGE_UNAVAILABLE' : item.quality))
  const workers = new Map(store ? enabled.map((item) => [
    item.id, collector(item, store, initial.find((status) => status.id === item.id)!),
  ]) : [])

  return {
    async decisionSnapshot(symbol: string, from: string, cutoff: string): Promise<NewsDecisionSnapshot> {
      const base = { version: 'bist-news-evidence-1', from, sources: initial, events: [], truncated: false }
      if (!store) return base
      const ids = [...workers.keys()]
      try {
        const [persisted, snapshot] = await Promise.all([store.statuses(ids), store.decisionEvents(ids, symbol, from, cutoff)])
        const sources = initial.map((item) => {
          const observed = persisted.get(item.id)
          return observed && [observed.lastCheckAt, observed.lastSuccessAt, observed.lastPublishedAt].every((at) => !at || at <= cutoff)
            ? observed : item
        })
        return { ...base, ...snapshot, sources }
      } catch {
        return { ...base, sources: initial.map((item) => workers.has(item.id)
          ? newSourceStatus(item.id, item.name, item.kind, 'STORAGE_UNAVAILABLE') : item) }
      }
    },
    async feed(scope: NewsScope): Promise<NewsFeed> {
      if (!store) return { sources: initial, events: [], newToday: 0 }
      const ids = [...workers.keys()]
      try {
        const [persisted, feed] = await Promise.all([store.statuses(ids), store.feed(ids, scope)])
        const sources = initial.map((item) => workers.get(item.id)?.status(persisted.get(item.id)) ?? item)
        return { ...feed, sources }
      } catch {
        const sources = initial.map((item) => workers.has(item.id)
          ? { ...item, quality: 'STORAGE_UNAVAILABLE' as const, reasons: ['STORAGE_UNAVAILABLE' as const] } : item)
        return { sources, events: [], newToday: 0 }
      }
    },
    async stop() {
      await Promise.all([...workers.values()].map((worker) => worker.stop()))
      await store?.close()
    },
  }
}

const scopes = new Set<string>(['all', 'bist100', 'bist30', 'watchlist'])
const readScope = (url: URL): NewsScope | undefined => {
  const universe = url.searchParams.get('universe') ?? 'bist100'
  const symbol = url.searchParams.get('symbol') ?? undefined
  const watchlist = [...new Set((url.searchParams.get('watchlist') ?? '').split(',').filter(Boolean))]
  if (!scopes.has(universe) || (symbol !== undefined && !validSymbol(symbol)) ||
    watchlist.length > 600 || watchlist.some((item) => !validSymbol(item))) return undefined
  return { universe: universe as NewsScope['universe'], symbol, watchlist }
}

export async function serveNews(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startNewsRuntime>) {
  if (request.url?.split('?')[0] !== bistNewsPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return true
  }

  const scope = readScope(new URL(request.url, 'http://localhost'))
  if (!scope) {
    response.writeHead(400).end()
    return true
  }
  if (request.method === 'HEAD') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end()
    return true
  }
  const feed = await runtime.feed(scope)
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(feed))
  return true
}
