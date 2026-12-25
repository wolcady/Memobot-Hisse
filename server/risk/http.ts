/**
 * Kill switch operatör arayüzü.
 *
 * Yalnız yerelden yazılabilir. Uzaktan (Tailscale) erişim bu projede GET/HEAD ile sınırlıdır
 * (V6-XPH-0034'ün konusu) ve kill switch resetlemek gibi bir işlem uzaktan yapılamaz. Durumu
 * okumak serbesttir; durdurmayı kaldırmak değildir.
 *
 * Bu uç hiçbir limit yükseltmez ve hiçbir emir göndermez. Yapabildiği iki şey var: durdur, ve
 * adı geçen bir operatörün gerekçesiyle durdurmayı kaldır.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { uiRequest } from '../ui-request.ts'
import type { GuardState } from './guard-state.ts'
import type { KillScope } from '../../shared/risk-guard.ts'
import { guardEngines } from '../../shared/risk-guard.ts'

export const guardPath = '/api/risk/guard'

const scopes: readonly string[] = ['GLOBAL', ...guardEngines]

async function readBody(request: IncomingMessage, limit = 8 * 1024): Promise<unknown> {
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).byteLength
    if (size > limit) throw new Error('Gövde çok büyük.')
    parts.push(chunk as Buffer)
  }
  if (!parts.length) throw new Error('Gövde boş.')
  return JSON.parse(Buffer.concat(parts, size).toString('utf8'))
}

export async function serveGuard(
  request: IncomingMessage, response: ServerResponse, state: GuardState, clock = Date.now,
): Promise<boolean> {
  if (request.url?.split('?')[0] !== guardPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) { response.writeHead(403).end(); return true }

  if (request.method === 'GET' || request.method === 'HEAD') {
    const body = request.method === 'HEAD' ? undefined : JSON.stringify({
      killSwitches: state.killSwitches(),
      history: state.history().slice(-50),
    })
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
    return true
  }

  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'GET, HEAD, POST' }).end()
    return true
  }

  let payload: { action?: unknown; scope?: unknown; by?: unknown; reason?: unknown }
  try { payload = (await readBody(request)) as typeof payload }
  catch { response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
    .end(JSON.stringify({ error: 'Geçersiz istek gövdesi.' })); return true }

  const { action, scope, by, reason } = payload
  if ((action !== 'trip' && action !== 'reset') || typeof scope !== 'string' || !scopes.includes(scope) ||
    typeof by !== 'string' || typeof reason !== 'string') {
    response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(JSON.stringify({ error: 'action trip|reset, scope, by ve reason zorunludur.' }))
    return true
  }

  const at = new Date(clock()).toISOString()
  try {
    if (action === 'trip') state.trip({ scope: scope as KillScope, at, by, reason })
    else state.reset({ scope: scope as KillScope, at, by, reason })
  } catch (error) {
    // Reddedilen işlem sessizce başarılı görünmez; sebebi çağırana döner.
    response.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(JSON.stringify({ error: error instanceof Error ? error.message : 'İşlem reddedildi.' }))
    return true
  }

  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    .end(JSON.stringify({ killSwitches: state.killSwitches() }))
  return true
}
