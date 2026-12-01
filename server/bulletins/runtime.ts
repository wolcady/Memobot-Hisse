import type { IncomingMessage, ServerResponse } from 'node:http'
import { bulletinsPath } from '../../shared/bulletins.ts'
import type { BulletinFeed, DecisionBulletins } from '../../shared/bulletins.ts'
import { iso, localDay } from '../bist/calendar.ts'
import { bulletinMailbox, localBulletinHost } from './config.ts'
import { explicitOpinion, mentionsSymbol } from './extract.ts'
import { bulletinHistoryMs, bulletinMailError, pollBulletinMailbox } from './mailbox.ts'
import type { MailBulletin } from './mailbox.ts'

const refreshMs = 20 * 60_000
const newMailWaitMs = 50_000

function newest(documents: MailBulletin[]) {
  return documents.filter(({ source }) => source === 'osmanli')
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.observedAt.localeCompare(a.observedAt))
    .slice(0, 1)
}

function sameDayBulletin(documents: MailBulletin[], cutoff: string) {
  const day = localDay(Date.parse(cutoff))
  return newest(documents.filter(({ sentAt, receivedAt, observedAt }) => sentAt && sentAt <= cutoff &&
    receivedAt <= cutoff && observedAt <= cutoff && localDay(Date.parse(sentAt)) === day && localDay(Date.parse(receivedAt)) === day))
}

export function relevantBulletins(documents: MailBulletin[], symbol: string, cutoff: string): DecisionBulletins {
  const latest = sameDayBulletin(documents, cutoff)
  return {
    items: latest.flatMap(({ id, source, subject, receivedAt, observedAt, points, authenticated }) => {
      const relevant = points.filter((point) => mentionsSymbol(point.text, symbol))
      if (!relevant.length) return []
      const votes = new Set(relevant.flatMap(({ text, tableOpinion }) => {
        const vote = tableOpinion ?? explicitOpinion(text)
        return vote?.symbol === symbol ? [vote.opinion] : []
      }))
      const opinions = [...votes]
      const opinion = opinions.length === 1 ? opinions[0] :
        votes.size === 2 && votes.has('AL') && votes.has('GÜÇLÜ AL') ? 'AL' :
          votes.size === 2 && votes.has('SAT/ÇIKIŞ') && votes.has('GÜÇLÜ SAT') ? 'SAT/ÇIKIŞ' : null
      return [{ id, source, subject, receivedAt, observedAt, points: relevant.slice(0, 3), opinion, authenticated }]
    }),
    affectedLabel: false,
  }
}

export function startBulletins(
  env: Record<string, string | undefined>, host: unknown,
  read = pollBulletinMailbox, clock = Date.now,
) {
  const config = bulletinMailbox(env)
  const enabled = typeof config !== 'string' && localBulletinHost(host)
  const control = new AbortController()
  const documents = new Map<string, MailBulletin>()
  let status: BulletinFeed['status'] = typeof config === 'string' ? config : enabled ? 'CHECKING' : 'LOCAL_ONLY'
  let checkedAt: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: Promise<void> | undefined

  async function poll() {
    if (typeof config === 'string') return
    let next = refreshMs
    try {
      const received = (await read(config, documents, clock, AbortSignal.any([control.signal, AbortSignal.timeout(newMailWaitMs)])))
        .filter(({ source }) => source === 'osmanli')
      for (const document of received) documents.set(document.id, document)
      for (const [id, document] of documents) {
        if (Date.parse(document.receivedAt) < clock() - bulletinHistoryMs) documents.delete(id)
      }
      status = received.length ? 'READY' : 'EMPTY'
    } catch (error) {
      status = bulletinMailError(error)
      next = status === 'AUTH_FAILED' ? 60 * 60_000 : refreshMs
    }
    checkedAt = iso(clock())
    if (!control.signal.aborted) {
      timer = setTimeout(run, next)
      timer.unref()
    }
  }

  function run() { active = poll() }
  if (enabled) run()

  return {
    enabled,
    ready: () => active,
    feed(): BulletinFeed {
      const now = clock()
      const bulletins = newest([...documents.values()].filter(({ receivedAt }) => Date.parse(receivedAt) >= now - bulletinHistoryMs))
        .map(({ id, source, subject, receivedAt, observedAt, points, issue, analysis, documents }) => ({
          id, source, subject, receivedAt, observedAt, points, issue, analysis, documents,
        }))
      return { status, day: localDay(now), checkedAt,
        sources: typeof config === 'string' ? [] : config.senders.map(({ id }) => id), bulletins }
    },
    analysisSnapshot(cutoff: string) {
      const current = sameDayBulletin([...documents.values()], cutoff)[0]
      return current?.authenticated ? current.analysis : undefined
    },
    decisionSnapshot(symbol: string, cutoff: string) { return relevantBulletins([...documents.values()], symbol, cutoff) },
    async stop() {
      control.abort()
      clearTimeout(timer)
      await active
    },
  }
}

export function localBulletinRequest(request: IncomingMessage) {
  try {
    return localBulletinHost(request.socket.remoteAddress) &&
      localBulletinHost(new URL('http://' + request.headers.host).hostname)
  } catch { return false }
}

export function serveBulletins(request: IncomingMessage, response: ServerResponse,
  runtime: ReturnType<typeof startBulletins>, authorizedTailscaleRead = false,
) {
  if (request.url?.split('?')[0] !== bulletinsPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!localBulletinRequest(request) && !authorizedTailscaleRead) {
    response.writeHead(403).end()
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  } else {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(request.method === 'HEAD' ? undefined : JSON.stringify(runtime.feed()))
  }
  return true
}
