import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import test from 'node:test'
import { portfolioPath } from '../../shared/portfolio.ts'

test('only the approved same-origin Tailscale session can add and edit portfolio rows', async t => {
  const host = 'sample.test:8443'
  const login = 'owner@example.test'
  process.env.MEMOBOT_TAILSCALE_HOST = host
  process.env.MEMOBOT_TAILSCALE_LOGIN = login
  const { servePortfolio, startPortfolio } = await import('../portfolio/runtime.ts')
  const now = Date.parse('2026-12-03T12:00:00+03:00')
  const runtime = startPortfolio({ file: ':memory:', clock: () => now, snapshot: () => undefined,
    history: async () => ({ status: 'NO_DATA', rows: [] }) })
  const server = createServer((req, res) => { void servePortfolio(req, res, runtime) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    runtime.stop()
  })
  const trade = { id: randomUUID(), date: '2026-12-03', symbol: 'THYAO', side: 'BUY',
    quantity: 1, price: 100, fee: 0, origin: 'MANUAL' }
  const writePort = (headers: Record<string, string>, row = trade) => new Promise<number>((resolve, reject) => {
    const reply = request({ host: '127.0.0.1', port: address.port, path: portfolioPath, method: 'POST',
      headers: { Host: host, 'Content-Type': 'application/json', ...headers } }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode ?? 0))
    })
    reply.on('error', reject)
    reply.end(JSON.stringify(row))
  })
  const identity = { 'Tailscale-User-Login': login, Origin: 'https://' + host }
  assert.equal(await writePort({ Origin: identity.Origin }), 403)
  assert.equal(await writePort({ 'Tailscale-User-Login': login }), 403)
  assert.equal(await writePort({ ...identity, 'Tailscale-User-Login': 'different@example.test' }), 403)
  assert.equal(await writePort({ ...identity, 'Sec-Fetch-Site': 'cross-site' }), 403)
  assert.equal(await writePort({ ...identity, Origin: 'https://other.test' }), 403)
  assert.equal(runtime.records('2026-12-03').length, 0)
  assert.equal(await writePort(identity), 200)
  assert.equal(await writePort(identity, { ...trade, quantity: 2 }), 200)
  assert.equal(runtime.records('2026-12-03')[0].quantity, 2)
  assert.equal(await writePort({ Host: '127.0.0.1:' + address.port }, { ...trade, id: randomUUID() }), 200)
  assert.equal(runtime.records('2026-12-03').length, 2)
})
