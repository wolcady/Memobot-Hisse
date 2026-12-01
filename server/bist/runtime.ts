import { setTimeout as wait } from 'node:timers/promises'
import { bistAgentPath, initialBistStatus } from '../../shared/bist.ts'
import type { BistAgentStatus, BistCandle, BistUniverse, QualityStatus } from '../../shared/bist.ts'
import type { Catalog } from './provider.ts'
import type { Schedule } from './calendar.ts'
import { createBistAgent } from './agent.ts'
import { iso, shiftDay } from './calendar.ts'
import { DataFailure, gatewayProvider, validSymbol } from './provider.ts'
import { postgresStore } from './store.ts'
import type { BistStore } from './store.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

type Environment = Record<string, string | undefined>
const universes: BistUniverse[] = ['bist100', 'bist30', 'all', 'watchlist']

export interface AgentRuntime {
  status(): BistAgentStatus
  analysisContext(): { catalog?: Catalog; schedule?: Schedule }
  recent(symbol: string): Promise<BistCandle[]>
  stop(): Promise<void>
}

function secureUrl(value?: string) {
  try {
    const url = new URL(value ?? '')
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url
  } catch {
    return undefined
  }
}

function integer(value: string | undefined, fallback: number, min: number, max: number) {
  const result = value === undefined ? fallback : Number(value)
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new Error('BIST configuration')
  return result
}

function reserveRequest(store: BistStore, provider: string, requestsPerDay: number, spacing: number) {
  return async () => {
    const state = await store.quota(provider)
    if (state?.retryAt && Date.parse(state.retryAt) > Date.now()) throw new DataFailure('RATE_LIMITED', state.retryAt)
    const pause = (state?.lastAt ?? 0) + spacing - Date.now()
    if (pause > 0) await wait(pause)
    const now = Date.now()
    const day = iso(now).slice(0, 10)
    const calls = state?.day === day ? state.calls : 0
    if (calls >= requestsPerDay) throw new DataFailure('RATE_LIMITED', iso(Date.parse(shiftDay(day, 1))))
    // Fail closed if a reservation cannot be recorded before sending the request.
    await store.saveQuota(provider, { day, calls: calls + 1, lastAt: now })
  }
}

export function startBistRuntime(env: Environment): AgentRuntime {
  const selection = env.BIST_UNIVERSE as BistUniverse | undefined
  const universe = selection && universes.includes(selection) ? selection : 'bist100'
  const id = env.BIST_SOURCE_ID
  const providerId = id && /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,63}$/.test(id) ? id : null
  const disabled = (quality: QualityStatus): AgentRuntime => ({
    status: () => ({ ...initialBistStatus(quality, universe), provider: providerId }),
    analysisContext: () => ({}),
    recent: async () => [],
    stop: async () => {},
  })
  if (!env.BIST_SOURCE_URL) return disabled('SOURCE_NOT_CONFIGURED')
  if (!secureUrl(env.BIST_USAGE_REFERENCE)) return disabled('LICENSE_UNVERIFIED')
  if (!secureUrl(env.BIST_CALENDAR_REFERENCE)) return disabled('CALENDAR_UNVERIFIED')
  const url = secureUrl(env.BIST_SOURCE_URL)
  if (!url || !providerId || (selection && !universes.includes(selection))) return disabled('SOURCE_NOT_CONFIGURED')
  if (!env.DATABASE_URL) return disabled('STORAGE_UNAVAILABLE')
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`

  let options: {
    pollMs: number; requestsPerDay: number; spacing: number; intradayDays: number; historyDays: number; batchSize: number
  }
  const watchlist = (env.BIST_WATCHLIST ?? '').split(',').map((item) => item.trim().toUpperCase()).filter(Boolean)
  if (watchlist.some((item) => !validSymbol(item))) return disabled('SOURCE_NOT_CONFIGURED')
  try {
    if (!/^postgres(?:ql)?:\/\//.test(env.DATABASE_URL)) return disabled('STORAGE_UNAVAILABLE')
    options = {
      pollMs: integer(env.BIST_POLL_MS, 60_000, 15_000, 3_600_000),
      requestsPerDay: integer(env.BIST_REQUESTS_PER_DAY, 0, 1, 1_000_000),
      spacing: integer(env.BIST_REQUEST_INTERVAL_MS, 1000, 100, 60_000),
      intradayDays: integer(env.BIST_INTRADAY_DAYS, 30, 1, 3660),
      historyDays: integer(env.BIST_HISTORY_DAYS, 1500, 7, 3660),
      batchSize: integer(env.BIST_BATCH_SIZE, 10, 1, 100),
    }
  } catch {
    return disabled('SOURCE_NOT_CONFIGURED')
  }
  const store = postgresStore(env.DATABASE_URL)
  const provider = gatewayProvider({ id: providerId, url, token: env.BIST_API_TOKEN },
    reserveRequest(store, providerId, options.requestsPerDay, options.spacing))
  const agent = createBistAgent(provider, store, {
    ...options, universe, watchlist, calendarReference: env.BIST_CALENDAR_REFERENCE!,
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let active: Promise<void> | undefined
  function run() {
    if (stopped) return
    active = agent.tick().then((status) => {
      if (stopped) return
      const retry = status.retryAt ? Date.parse(status.retryAt) - Date.now() : 0
      timer = setTimeout(run, Math.min(2_147_483_647, Math.max(options.pollMs, retry)))
      timer.unref()
    })
  }
  run()
  return {
    status: agent.status,
    analysisContext: agent.analysisContext,
    recent: (symbol) => store.recent(providerId, symbol),
    async stop() {
      stopped = true
      clearTimeout(timer)
      await active
      await store.close()
    },
  }
}

export function serveBistStatus(request: IncomingMessage, response: ServerResponse, runtime: AgentRuntime) {
  if (request.url?.split('?')[0] !== bistAgentPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return true
  }

  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(request.method === 'HEAD' ? undefined : JSON.stringify(runtime.status()))
  return true
}
