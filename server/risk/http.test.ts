import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { openGuardState } from './guard-state.ts'
import { serveGuard, guardPath } from './http.ts'

const NOW = Date.parse('2026-12-25T13:00:00.000Z')

function request(method: string, body?: unknown, { local = true } = {}): IncomingMessage {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  const message = stream as unknown as IncomingMessage
  message.method = method
  message.url = guardPath
  message.headers = { host: local ? '127.0.0.1:3000' : 'example.com' }
  // uiRequest yereli hem bağlantı hem Host üzerinden arar.
  Object.defineProperty(message, 'socket', { value: { remoteAddress: local ? '127.0.0.1' : '203.0.113.5' } })
  return message
}

function collector() {
  let status = 0
  let payload = ''
  const response = {
    setHeader() {},
    writeHead(code: number) { status = code; return response },
    end(chunk?: string) { payload = chunk ?? ''; return response },
  }
  return { response: response as unknown as ServerResponse, get status() { return status },
    get body() { return payload ? JSON.parse(payload) : null } }
}

function withState<T>(action: (state: ReturnType<typeof openGuardState>) => Promise<T> | T): Promise<T> | T {
  const dir = mkdtempSync(join(tmpdir(), 'guard-http-'))
  const state = openGuardState(join(dir, 'risk-guard.sqlite'))
  const done = () => { state.close(); rmSync(dir, { recursive: true, force: true }) }
  try {
    const result = action(state)
    return result instanceof Promise ? result.finally(done) : (done(), result)
  } catch (error) { done(); throw error }
}

test('a non-local request is refused outright', async () => {
  await withState(async state => {
    const out = collector()
    assert.equal(await serveGuard(request('GET', undefined, { local: false }), out.response, state, () => NOW), true)
    assert.equal(out.status, 403)
  })
})

test('a different path is not handled here', async () => {
  await withState(async state => {
    const message = request('GET')
    message.url = '/api/other'
    assert.equal(await serveGuard(message, collector().response, state, () => NOW), false)
  })
})

test('GET reports the current switches', async () => {
  await withState(async state => {
    state.trip({ scope: 'GLOBAL', at: '2026-12-25T12:00:00.000Z', by: 'otomatik', reason: 'KILL_LOSS' })
    const out = collector()
    await serveGuard(request('GET'), out.response, state, () => NOW)
    assert.equal(out.status, 200)
    assert.equal(out.body.killSwitches.length, 1)
    assert.equal(out.body.history.length, 1)
  })
})

test('an unknown method is refused', async () => {
  await withState(async state => {
    const out = collector()
    await serveGuard(request('DELETE'), out.response, state, () => NOW)
    assert.equal(out.status, 405)
  })
})

test('a malformed or incomplete payload is refused before touching state', async () => {
  await withState(async state => {
    for (const body of [
      {}, { action: 'trip' }, { action: 'baska', scope: 'BIST', by: 'a', reason: 'b' },
      { action: 'trip', scope: 'YOK', by: 'a', reason: 'b' },
      { action: 'trip', scope: 'BIST', by: 1, reason: 'b' },
    ]) {
      const out = collector()
      await serveGuard(request('POST', body), out.response, state, () => NOW)
      assert.equal(out.status, 400, JSON.stringify(body))
    }
    assert.deepEqual(state.killSwitches(), [])
  })
})

test('a trip goes through and the timestamp comes from the clock, not the caller', async () => {
  await withState(async state => {
    const out = collector()
    await serveGuard(request('POST', { action: 'trip', scope: 'BIST', by: 'wolcady', reason: 'elle' }),
      out.response, state, () => NOW)
    assert.equal(out.status, 200)
    assert.equal(out.body.killSwitches[0].scope, 'BIST')
    assert.equal(out.body.killSwitches[0].at, new Date(NOW).toISOString())
  })
})

test('a refused reset answers 409 with its reason instead of silently succeeding', async () => {
  await withState(async state => {
    const out = collector()
    // Düşmemiş bir anahtar resetlenemez.
    await serveGuard(request('POST', { action: 'reset', scope: 'BIST', by: 'wolcady', reason: 'deneme' }),
      out.response, state, () => NOW)
    assert.equal(out.status, 409)
    assert.match(out.body.error, /resetlenemez/)
  })
})

test('a reset without a reason is refused and the switch stays down', async () => {
  await withState(async state => {
    state.trip({ scope: 'BIST', at: '2026-12-25T12:00:00.000Z', by: 'otomatik', reason: 'KILL_LOSS' })
    const out = collector()
    await serveGuard(request('POST', { action: 'reset', scope: 'BIST', by: 'wolcady', reason: '   ' }),
      out.response, state, () => NOW)
    assert.equal(out.status, 409)
    assert.equal(state.killSwitches().length, 1)
  })
})
