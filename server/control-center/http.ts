/**
 * Kontrol Merkezi anlık görüntüsünün sunulması (V6-UIX-001 / V6-XPH-0032).
 *
 * Yalnız okuma yapar; hiçbir şeyi değiştirmez. Uzaktan da okunabilir olması bilinçli:
 * `shared/regression-access-contract.ts`'in salt-okunur geçiş kuralı GET/HEAD'i serbest bırakır,
 * yazmayı değil.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildControlCenterSnapshot } from '../../shared/control-center-contract.ts'
import { collectControlCenter, type ControlCenterSources } from './collect.ts'

export const controlCenterPath = '/api/control-center'

export function serveControlCenter(
  request: IncomingMessage,
  response: ServerResponse,
  sources: () => Omit<ControlCenterSources, 'now'>,
  clock = Date.now,
): boolean {
  if (request.url?.split('?')[0] !== controlCenterPath) return false
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    response.writeHead(405).end()
    return true
  }
  let body: string
  try {
    body = JSON.stringify(buildControlCenterSnapshot(collectControlCenter({ ...sources(), now: clock() })))
  } catch (error) {
    // Sözleşme ihlali sessizce yutulmaz: bozuk bir anlık görüntü göstermektense hata göstermek doğru.
    response.setHeader('content-type', 'application/json; charset=utf-8')
    response.writeHead(500).end(JSON.stringify({ error: error instanceof Error ? error.message : 'Kontrol merkezi anlık görüntüsü üretilemedi.' }))
    return true
  }
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.writeHead(200).end(request.method === 'HEAD' ? undefined : body)
  return true
}
