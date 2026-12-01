import { setTimeout as wait } from 'node:timers/promises'
import type { BistInstrument, ReasonCode, Timeframe } from '../../shared/bist.ts'

export const timeframes: Timeframe[] = ['15m', '1d', '1w']

export class DataFailure extends Error {
  readonly code: ReasonCode
  readonly retryAt?: string

  constructor(code: ReasonCode, retryAt?: string) {
    super(code)
    this.code = code
    this.retryAt = retryAt
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DataFailure('SCHEMA_ERROR')
  return value as Record<string, unknown>
}

export const validSymbol = (symbol: unknown): symbol is string =>
  typeof symbol === 'string' && /^[A-Z0-9]{1,16}$/.test(symbol)

export function pacedRequest(spacingMs: number, request = fetch): typeof fetch {
  let nextAt = 0
  return async (input, init) => {
    const now = Date.now()
    const at = Math.max(now, nextAt)
    nextAt = at + spacingMs
    if (at > now) await wait(at - now, undefined, { signal: init?.signal ?? undefined })
    return request(input, init)
  }
}

export interface Catalog {
  instruments: BistInstrument[]
  intervals: Timeframe[]
  maxBatchSize: number
  documentedDelaySeconds: number
}

export interface CandleRange {
  symbol: string
  from: string
  through: string
}

export interface BistProvider {
  id: string
  catalog(): Promise<Catalog>
  calendar(from: string, through: string): Promise<unknown>
  candles(timeframe: Timeframe, ranges: CandleRange[]): Promise<unknown[]>
}

export function retryAfter(header: string | null, now: number) {
  const seconds = header && /^\d+$/.test(header) ? Number(header) * 1000 : Number.NaN
  const timestamp = Number.isFinite(seconds) ? now + seconds : Date.parse(header ?? '')
  return new Date(Number.isFinite(timestamp) && timestamp > now && timestamp < 8.64e15 ? timestamp : now + 60_000).toISOString()
}

export async function readProviderJson(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body) throw new DataFailure('SCHEMA_ERROR')
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > maxBytes) throw new DataFailure('SCHEMA_ERROR')
    text += decoder.decode(chunk, { stream: true })
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown
  } catch {
    throw new DataFailure('SCHEMA_ERROR')
  }
}

function readCatalog(input: unknown): Catalog {
  const { instruments, intervals, maxBatchSize, documentedDelaySeconds } = object(input)
  if (!Array.isArray(instruments) || !Array.isArray(intervals) ||
    !intervals.every((value) => timeframes.includes(value)) ||
    typeof maxBatchSize !== 'number' || !Number.isSafeInteger(maxBatchSize) || maxBatchSize < 1 ||
    typeof documentedDelaySeconds !== 'number' || !Number.isSafeInteger(documentedDelaySeconds) ||
    documentedDelaySeconds < 0 || documentedDelaySeconds > 86400) throw new DataFailure('SCHEMA_ERROR')

  const seen = new Set<string>()
  const equities = instruments.map((input): BistInstrument => {
    const { symbol, companyName, isin, market, assetType, currency, indices } = object(input)
    if (!validSymbol(symbol) || seen.has(symbol) || typeof companyName !== 'string' || !companyName.trim() ||
      market !== 'BIST' || assetType !== 'equity' || currency !== 'TRY' ||
      (isin !== undefined && (typeof isin !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin))) ||
      !Array.isArray(indices) || !indices.every((value) => value === 'BIST30' || value === 'BIST100')) {
      throw new DataFailure('SCHEMA_ERROR')
    }
    seen.add(symbol)
    return { symbol, companyName: companyName.trim(), isin, indices }
  })
  return { instruments: equities, intervals: timeframes.filter((item) => intervals.includes(item)), maxBatchSize, documentedDelaySeconds }
}

export function gatewayProvider(
  options: { id: string; url: URL; token?: string },
  reserve: () => Promise<void>,
  request = fetch,
): BistProvider {
  async function json(path: string, payload?: object) {
    await reserve()
    const signal = AbortSignal.timeout(12_000)
    try {
      const headers = new Headers({ Accept: 'application/json' })
      if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
      if (payload) headers.set('Content-Type', 'application/json')
      const response = await request(new URL(path, options.url), {
        headers, signal, redirect: 'error', method: payload ? 'POST' : 'GET',
        body: payload ? JSON.stringify(payload) : undefined,
      })
      if (response.status === 429) throw new DataFailure('RATE_LIMITED', retryAfter(response.headers.get('retry-after'), Date.now()))
      if (!response.ok) throw new DataFailure('SOURCE_UNAVAILABLE')
      return await readProviderJson(response, 24 * 1024 * 1024)
    } catch (error) {
      if (error instanceof DataFailure) throw error
      throw new DataFailure(signal.aborted ? 'REQUEST_TIMEOUT' : 'SOURCE_UNAVAILABLE')
    }
  }
  return {
    id: options.id,
    async catalog() { return readCatalog(await json('catalog')) },
    calendar(from, through) { return json(`calendar?from=${from}&through=${through}`) },
    async candles(timeframe, ranges) {
      const { candles } = object(await json('candles', { timeframe, ranges }))
      if (!Array.isArray(candles)) throw new DataFailure('SCHEMA_ERROR')
      return candles
    },
  }
}
