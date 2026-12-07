import type { IncomingMessage } from 'node:http'
import { localBulletinRequest } from './bulletins/runtime.ts'

const tailscaleHost = process.env.MEMOBOT_TAILSCALE_HOST?.trim().toLowerCase()
const tailscaleLogin = process.env.MEMOBOT_TAILSCALE_LOGIN?.trim()
export const tailscaleUiConfigured = Boolean(tailscaleHost && tailscaleLogin)

function tailscaleIdentityRequest(request: IncomingMessage) {
  return tailscaleUiConfigured && request.socket.localAddress === '127.0.0.1' &&
    request.socket.remoteAddress === '127.0.0.1' && request.headers.host?.toLowerCase() === tailscaleHost &&
    request.headers['tailscale-user-login'] === tailscaleLogin
}

export function tailscaleReadRequest(request: IncomingMessage) {
  return tailscaleIdentityRequest(request) && (request.method === 'GET' || request.method === 'HEAD')
}

export function portfolioWriteRequest(request: IncomingMessage) {
  if (request.method !== 'POST' || request.headers['sec-fetch-site'] === 'cross-site') return false
  if (localBulletinRequest(request)) return uiRequest(request)
  return tailscaleIdentityRequest(request) && request.headers.origin === 'https://' + request.headers.host
}

export function uiRequest(request: IncomingMessage) {
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const isTailscale = tailscaleReadRequest(request)
  if (!isTailscale && !localBulletinRequest(request)) return false
  const origin = request.headers.origin
  return !origin || origin === (isTailscale ? 'https://' : 'http://') + request.headers.host
}
