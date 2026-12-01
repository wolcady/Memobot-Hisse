import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DecisionFrame } from '../../shared/bist.ts'
import { decisionPath } from '../../shared/decision.ts'
import type { DecisionPage, DecisionRun } from '../../shared/decision.ts'
import { iso, utcTime } from '../bist/calendar.ts'
import { captureMarketSnapshot } from '../bist/decision-market.ts'
import { object, validSymbol } from '../bist/provider.ts'
import type { AgentRuntime } from '../bist/runtime.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import type { startBulletins } from '../bulletins/runtime.ts'
import type { startFundamentalRuntime } from '../fundamental/runtime.ts'
import type { startNewsRuntime } from '../news/runtime.ts'
import type { startStrategyRuntime } from '../strategy/runtime.ts'
import { decisionModel as model } from './config.ts'
import { evaluateDecision } from './evaluate.ts'
import type { DecisionEvidence, DecisionRequest } from './evaluate.ts'
import { decisionStore } from './store.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dayMs = 86_400_000
const maxRequestBytes = 16_000

class RequestFailure extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

interface RunInput extends DecisionRequest {
  historical: boolean
  technicalRunId?: string
  fundamentalRunId?: string
}

interface Dependencies {
  data: AgentRuntime
  strategy: Pick<ReturnType<typeof startStrategyRuntime>, 'findAsOf'>
  fundamental: Pick<ReturnType<typeof startFundamentalRuntime>, 'findAsOf'>
  news: Pick<ReturnType<typeof startNewsRuntime>, 'decisionSnapshot'>
  bulletins?: Pick<ReturnType<typeof startBulletins>, 'decisionSnapshot'>
}

export function startDecisionRuntime(env: Record<string, string | undefined>, inputs: Dependencies, clock = Date.now) {
  const database = env.DATABASE_URL && /^postgres(?:ql)?:\/\//.test(env.DATABASE_URL) ? env.DATABASE_URL : undefined
  const store = database ? decisionStore(database) : undefined
  const running = new Set<string>()

  return {
    async get(symbol: string, frame: DecisionFrame, id?: string): Promise<DecisionPage> {
      const page: DecisionPage = { symbol, frame, model, canRecord: false, run: null, history: [] }
      if (!store) return page
      try {
        const [run, history] = await Promise.all([store.read(symbol, frame, id), store.history(symbol, frame)])
        if (id && !run) throw new RequestFailure(404, 'Bu sembol ve aralığa ait karar kaydı bulunamadı.')
        return { ...page, canRecord: true, run, history }
      } catch (error) {
        if (error instanceof RequestFailure) throw error
        return page
      }
    },
    async run(request: RunInput): Promise<DecisionRun> {
      if (!store) throw new RequestFailure(503, 'Kararı kaydetmek için PostgreSQL bağlantısı gerekli.')
      const { symbol, frame, analysis_as_of: cutoff, historical, technicalRunId, fundamentalRunId } = request
      const key = `${symbol}/${frame}`
      if (running.has(key) || running.size >= 4) throw new RequestFailure(409, 'Başka bir karar değerlendirmesi tamamlanıyor.')
      running.add(key)
      try {
        const from = iso(Date.parse(cutoff) - model.newsLookbackDays * dayMs)
        const [technical, fundamental, news, liveMarket] = await Promise.all([
          inputs.strategy.findAsOf(symbol, cutoff, technicalRunId, frame),
          inputs.fundamental.findAsOf(symbol, cutoff, fundamentalRunId),
          inputs.news.decisionSnapshot(symbol, from, cutoff),
          historical ? null : captureMarketSnapshot(inputs.data, symbol, frame, cutoff),
          store.ready(),
        ])
        if ((technicalRunId && !technical) || (fundamentalRunId && !fundamental)) {
          throw new RequestFailure(404, 'Seçilen ajan kaydı bu sembol ve analiz zamanında mevcut değil.')
        }
        const market = historical ? technical?.market_snapshots?.[frame] ?? null : liveMarket
        const evidence: DecisionEvidence = {
          technical, fundamental, news, market,
          bulletins: inputs.bulletins?.decisionSnapshot(symbol, cutoff),
        }
        const run = evaluateDecision(request, evidence, iso(clock()))
        run.evaluationMode = historical ? 'REPLAY' : 'LIVE'
        await store.append(run, evidence)
        return run
      } finally {
        running.delete(key)
      }
    },
    async stop() { await store?.close() },
  }
}

const validFrame = (frame: unknown): frame is DecisionFrame => frame === '1d' || frame === '1w'
const validId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)

async function readRun(request: IncomingMessage): Promise<RunInput> {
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
    const { symbol, frame = '1d', analysis_as_of, holding = null, technical_run_id, fundamental_run_id } =
      object(JSON.parse(Buffer.concat(buffers).toString('utf8')))
    const now = iso(Date.now())
    const cutoff = analysis_as_of === undefined ? now : utcTime(analysis_as_of)
    if (!validSymbol(symbol) || !validFrame(frame) || cutoff > now || (holding !== null && typeof holding !== 'boolean') ||
      (technical_run_id !== undefined && !validId(technical_run_id)) ||
      (fundamental_run_id !== undefined && !validId(fundamental_run_id))) throw new Error()
    return { symbol, frame, analysis_as_of: cutoff, holding, historical: analysis_as_of !== undefined,
      technicalRunId: technical_run_id, fundamentalRunId: fundamental_run_id }
  } catch {
    throw new RequestFailure(400, 'Sembol, analiz zamanı, aralık, pozisyon veya kayıt kimliği geçersiz.')
  }
}

function reply(response: ServerResponse, status: number, body?: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(body === undefined ? undefined : JSON.stringify(body))
}

export async function serveDecisions(request: IncomingMessage, response: ServerResponse,
  runtime: ReturnType<typeof startDecisionRuntime>) {
  if (request.url?.split('?')[0] !== decisionPath) return false
  try {
    if (request.method === 'POST') {
      reply(response, 201, await runtime.run(await readRun(request)))
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url, 'http://localhost').searchParams
      const symbol = query.get('symbol')
      const frame = query.get('frame') ?? '1d'
      const id = query.get('run') ?? undefined
      if (!validSymbol(symbol) || !validFrame(frame) || (id !== undefined && !validId(id))) {
        throw new RequestFailure(400, 'Sembol, aralık veya kayıt kimliği geçersiz.')
      }
      const page = await runtime.get(symbol, frame, id)
      if (page.run?.bulletins?.items.length && !localBulletinRequest(request)) {
        reply(response, 403, { error: 'Bülten içeren karar kaydı yerel bağlantıdan açılabilir.' })
      } else reply(response, 200, request.method === 'HEAD' ? undefined : page)
    } else {
      response.setHeader('Allow', 'GET, HEAD, POST')
      reply(response, 405)
    }
  } catch (error) {
    if (error instanceof RequestFailure) reply(response, error.status, { error: error.message })
    else reply(response, 503, { error: 'Karar değerlendirmesi alınamadı veya arşivlenemedi.' })
  }
  return true
}
