import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import type { FundamentalSource } from '../../shared/fundamental.ts'
import { validSymbol } from '../bist/provider.ts'
import { readDataset } from './reports.ts'
import type { FundamentalDataset } from './reports.ts'

type Environment = Record<string, string | undefined>
export type SnapshotSource = { status: 'CONFIGURED'; load: (symbol: string, asOf: string) => Promise<FundamentalDataset> } |
  { status: Exclude<FundamentalSource, 'CONFIGURED'> }
const limit = 24 * 1024 * 1024

export class SnapshotFailure extends Error {
  readonly status: 'SOURCE_UNAVAILABLE' | 'SCHEMA_ERROR'
  constructor(status: SnapshotFailure['status']) {
    super(status)
    this.status = status
  }
}

function https(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url
  } catch {
    return undefined
  }
}

async function readSnapshot(body: AsyncIterable<Uint8Array>, symbol: string, asOf: string) {
  const buffers: Buffer[] = []
  let bytes = 0
  for await (const part of body) {
    bytes += part.byteLength
    if (bytes > limit) throw new SnapshotFailure('SCHEMA_ERROR')
    buffers.push(Buffer.from(part))
  }
  try {
    return readDataset(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers, bytes))), symbol, asOf)
  } catch {
    throw new SnapshotFailure('SCHEMA_ERROR')
  }
}

async function* responseBytes(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      yield part.value
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function snapshotSource(env: Environment, request = fetch): SnapshotSource {
  const directory = env.BIST_FUNDAMENTAL_SNAPSHOT_DIR?.trim()
  if (directory) {
    return { status: 'CONFIGURED', async load(symbol, asOf) {
      if (!validSymbol(symbol)) throw new SnapshotFailure('SCHEMA_ERROR')
      try {
        const stream = createReadStream(join(directory, `${symbol}.json`), { end: limit })
        return await readSnapshot(stream, symbol, asOf)
      } catch (error) {
        if (error instanceof SnapshotFailure) throw error
        throw new SnapshotFailure('SOURCE_UNAVAILABLE')
      }
    } }
  }
  const source = https(env.BIST_FUNDAMENTAL_SOURCE_URL)
  if (!source) return { status: 'SOURCE_NOT_CONFIGURED' }
  if (!https(env.BIST_FUNDAMENTAL_USAGE_REFERENCE)) return { status: 'LICENSE_UNVERIFIED' }
  const token = env.BIST_FUNDAMENTAL_TOKEN?.trim()
  return { status: 'CONFIGURED', async load(symbol, asOf) {
    if (!validSymbol(symbol)) throw new SnapshotFailure('SCHEMA_ERROR')
    try {
      const url = new URL(source)
      url.searchParams.set('symbol', symbol)
      url.searchParams.set('asOf', asOf)
      const headers = new Headers({ Accept: 'application/json' })
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const response = await request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(12_000) })
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => {})
        throw new SnapshotFailure('SOURCE_UNAVAILABLE')
      }
      return await readSnapshot(responseBytes(response.body), symbol, asOf)
    } catch (error) {
      if (error instanceof SnapshotFailure) throw error
      throw new SnapshotFailure('SOURCE_UNAVAILABLE')
    }
  } }
}
