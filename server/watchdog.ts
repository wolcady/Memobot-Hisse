import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { uiRequest, portfolioWriteRequest } from './ui-request.ts'

const dir = resolve('runtime', 'watchdog')
const read = (name: string): any => { try { return JSON.parse(readFileSync(resolve(dir, name), 'utf8')) } catch { return null } }
export function supervisorSecret(value: unknown) {
  const secret = process.env.MEMOBOT_WATCHDOG_SECRET
  if (!secret || typeof value !== 'string') return false
  const a = Buffer.from(secret), b = Buffer.from(value)
  return a.length === b.length && timingSafeEqual(a,b)
}
export function watchdogEvent(): { id: string; message: string } | null {
  const event = read('event.json')
  return typeof event?.id === 'string' && typeof event?.message === 'string' ? event : null
}
export async function serveWatchdog(request: IncomingMessage, response: ServerResponse, safe: () => Promise<boolean>, readiness:()=>boolean=()=>true) {
  const path = request.url?.split('?')[0]
  if (!path?.startsWith('/api/watchdog/')) return false
  const reply = (status: number, body: unknown) => response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))
  if (path === '/api/watchdog/health' && request.method === 'GET') {
    if (!supervisorSecret(request.headers['x-memobot-supervisor'])) { reply(403, {}); return true }
    let ready=false
    try{ready=readiness()}catch{/* Invalid local storage is not ready. */}
    reply(200, { ready, updateSafe: ready&&request.headers['x-memobot-check-update'] === '1' ? await safe().catch(() => false) : false })
    return true
  }
  if (path === '/api/watchdog/status' && request.method === 'GET' && uiRequest(request)) {
    reply(200, process.env.MEMOBOT_WATCHDOG_SECRET ? read('state.json') ?? { phase: 'STARTING' } : { phase: 'OFF' })
    return true
  }
  if (path === '/api/watchdog/approve' && request.method === 'POST' && portfolioWriteRequest(request)) {
    // Existing UI write authorization is reused; no additional Tailscale login step.
    if (!process.env.MEMOBOT_WATCHDOG_SECRET || request.headers['content-type']?.split(';')[0] !== 'application/json') { reply(403, {}); return true }
    let body = ''
    for await (const chunk of request) {
      body += String(chunk)
      if (body.length > 1024) { reply(413, {}); return true }
    }
    try {
      const { sha } = JSON.parse(body)
      const status = read('state.json')
      if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha) || status?.update?.sha !== sha ||
        !['AVAILABLE','FAILED'].includes(status.phase) || existsSync(resolve(dir, 'approval.json'))) {
        reply(409, { error: 'Sürüm artık uygun değil veya bir onay zaten bekliyor.' }); return true
      }
      const temp = resolve(dir, 'approval-' + randomUUID() + '.tmp')
      writeFileSync(temp, JSON.stringify({ sha, approvedAt: new Date().toISOString() }), { flag: 'wx' })
      renameSync(temp, resolve(dir, 'approval.json'))
      reply(202, { accepted: true })
    } catch { reply(400, { error: 'Güncelleme onayı kaydedilemedi.' }) }
    return true
  }
  reply(403, {})
  return true
}
