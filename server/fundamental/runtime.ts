import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fundamentalPath } from '../../shared/fundamental.ts'
import type { FundamentalModel, FundamentalPageData, FundamentalRun } from '../../shared/fundamental.ts'
import { iso, utcTime } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { technicalStore } from '../strategy/store.ts'
import { combineFundamentals, technicalEvidence } from './combine.ts'
import { fundamentalConfig as config } from './config.ts'
import { snapshotSource, SnapshotFailure } from './provider.ts'
import { object } from './reports.ts'
import { evaluateFundamentals, pendingFundamentals } from './scoring.ts'
import { fundamentalStore } from './store.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const maxRequestBytes = 16_000
const model: FundamentalModel = {
  modelVersion: config.version,
  weights: {
    fundamental: config.fundamentalWeight, technical: config.technicalWeight, peer: config.peerWeight,
    ownHistory: config.historyWeight, minCoverage: config.minimumCoverage,
  },
}

class RequestFailure extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

interface RunInput {
  symbol: string
  asOf: string
  holding: boolean
  technicalRunId?: string
}

export function startFundamentalRuntime(env: Record<string, string | undefined>) {
  const source = snapshotSource(env)
  const database = env.DATABASE_URL && /^postgres(?:ql)?:\/\//.test(env.DATABASE_URL) ? env.DATABASE_URL : undefined
  const store = database ? fundamentalStore(database) : undefined
  const technical = database ? technicalStore(database) : undefined
  const running = new Set<string>()

  async function financialInputs(symbol: string, asOf: string) {
    if (source.status !== 'CONFIGURED') return { source: source.status, dataset: null }
    try {
      return { source: source.status, dataset: await source.load(symbol, asOf) }
    } catch (error) {
      if (!(error instanceof SnapshotFailure)) throw error
      return { source: error.status, dataset: null }
    }
  }

  return {
    async findAsOf(symbol: string, cutoff: string, id?: string) {
      return await store?.findAsOf(symbol, cutoff, id) ?? null
    },
    async get(symbol: string, id?: string): Promise<FundamentalPageData> {
      const page: FundamentalPageData = {
        symbol, model, source: source.status, preview: pendingFundamentals(source.status), canRecord: false, run: null, history: [],
      }
      if (!store) return page
      try {
        await store.ready()
        const [run, history] = await Promise.all([store.read(symbol, id), store.history(symbol)])
        if (id && !run) throw new RequestFailure(404, 'Bu sembole ait değerlendirme kaydı bulunamadı.')
        return { ...page, canRecord: true, run, history }
      } catch (error) {
        if (error instanceof RequestFailure) throw error
        return page
      }
    },

    async run({ symbol, asOf, holding, technicalRunId }: RunInput): Promise<FundamentalRun> {
      if (!store || !technical) throw new RequestFailure(503, 'Değerlendirme kaydı için PostgreSQL bağlantısı gerekli.')
      if (running.has(symbol) || running.size >= 4) throw new RequestFailure(409, 'Başka bir temel değerlendirme tamamlanıyor.')
      running.add(symbol)
      try {
        await store.ready()
        const [input, technicalRun] = await Promise.all([
          financialInputs(symbol, asOf), technical.findAsOf(symbol, asOf, technicalRunId),
        ])
        if (technicalRunId && !technicalRun) {
          throw new RequestFailure(404, 'Bu sembol ve analiz zamanı için teknik kayıt bulunamadı.')
        }
        const fundamental = input.dataset ? evaluateFundamentals(input.dataset, asOf) : pendingFundamentals(input.source)
        const evidence = technicalEvidence(technicalRun)
        const run: FundamentalRun = {
          ...model, id: randomUUID(), symbol, asOf, recordedAt: iso(Date.now()),
          fundamental, technical: evidence, combined: combineFundamentals(fundamental, evidence, holding),
        }
        await store.append(run, input.dataset, technicalRun)
        return run
      } finally {
        running.delete(symbol)
      }
    },

    async stop() { await Promise.all([store?.close(), technical?.close()]) },
  }
}

async function parseRun(request: IncomingMessage): Promise<RunInput> {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestFailure(415, 'İstek JSON biçiminde olmalı.')
  }
  if (Number(request.headers['content-length']) > maxRequestBytes) {
    request.resume()
    throw new RequestFailure(413, 'İstek çok büyük.')
  }
  const buffers: Buffer[] = []
  let bytes = 0
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part)
    bytes += chunk.length
    if (bytes > maxRequestBytes) {
      request.resume()
      throw new RequestFailure(413, 'İstek çok büyük.')
    }
    buffers.push(chunk)
  }
  try {
    const { symbol, asOf, holding = false, technicalRunId } = object(JSON.parse(Buffer.concat(buffers).toString('utf8')))
    const now = iso(Date.now())
    const cutoff = asOf === undefined ? now : utcTime(asOf)
    if (!validSymbol(symbol) || cutoff > now || typeof holding !== 'boolean' ||
      (technicalRunId !== undefined && (typeof technicalRunId !== 'string' || !uuid.test(technicalRunId)))) throw new Error()
    return { symbol, asOf: cutoff, holding, technicalRunId }
  } catch {
    throw new RequestFailure(400, 'Sembol, analiz zamanı veya teknik kayıt kimliği geçersiz.')
  }
}

function reply(response: ServerResponse, status: number, body?: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(body === undefined ? undefined : JSON.stringify(body))
}

export async function serveFundamentals(request: IncomingMessage, response: ServerResponse,
  runtime: ReturnType<typeof startFundamentalRuntime>) {
  if (request.url?.split('?')[0] !== fundamentalPath) return false
  try {
    if (request.method === 'POST') {
      reply(response, 201, await runtime.run(await parseRun(request)))
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      const url = new URL(request.url, 'http://localhost')
      const symbol = url.searchParams.get('symbol')
      const id = url.searchParams.get('run') ?? undefined
      if (!validSymbol(symbol) || (id !== undefined && !uuid.test(id))) throw new RequestFailure(400, 'Sembol veya kayıt kimliği geçersiz.')
      const page = await runtime.get(symbol, id)
      reply(response, 200, request.method === 'HEAD' ? undefined : page)
    } else {
      response.setHeader('Allow', 'GET, HEAD, POST')
      reply(response, 405)
    }
  } catch (error) {
    if (error instanceof RequestFailure) reply(response, error.status, { error: error.message })
    else reply(response, 503, { error: 'Temel değerlendirme alınamadı veya kayıt tamamlanamadı.' })
  }
  return true
}
