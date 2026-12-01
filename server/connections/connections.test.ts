import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { connectionsPath, defaultMatriksPort } from '../../shared/connections.ts'
import { startConnections } from './runtime.ts'
import { connectionStore } from './store.ts'
import { connectionChange } from './config.ts'

test('credential bindings reject a changed destination without a replacement secret', () => {
  assert.throws(() => connectionChange('gmail', { BIST_BULLETIN_IMAP_USER: 'new@example.com' }, {
    BIST_BULLETIN_IMAP_USER: 'old@example.com', BIST_BULLETIN_IMAP_PASSWORD: 'fixture-secret', BIST_BULLETIN_IMAP_HOST: 'imap.gmail.com',
  }, {}), /yeniden gir/)
})

test('Matriks checks the saved local port, identifies a demo account and keeps account IDs private', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-matriks-'))
  t.after(async () => {
    await rm(join(directory, 'connections.v1.enc'), { force: true })
    await rm(join(directory, 'connections.v1.key'), { force: true })
    await rmdir(directory)
  })
  const requests: string[] = []
  let broker = '[Matriks Deneme Ortamı]'
  const accountId = '0~matriks-private-test'
  const terminal = createTcpServer(socket => {
    socket.setEncoding('utf8').setNoDelay(true)
    socket.on('error', () => socket.destroy())
    let request = ''
    socket.on('data', (chunk: string) => {
      request += chunk
      if (!request.endsWith('\x0b')) return
      requests.push(request)
      const reply = Buffer.from('{"ApiCommands":6}\x0b' + JSON.stringify({
        ApiCommands: 0,
        Accounts: broker ? [{ BrokageName: broker, AccountIdList: [{ AccountId: accountId, ExchangeId: 4 }] }] : [],
      }) + '\x0b')
      const dotlessI = reply.indexOf(Buffer.from('ı'))
      const split = dotlessI >= 0 ? dotlessI + 1 : Math.floor(reply.length / 2)
      socket.write(reply.subarray(0, split))
      setTimeout(() => socket.end(reply.subarray(split)), 10)
    })
  })
  const runtime = await startConnections({ MEMOBOT_CONNECTIONS_DIR: directory })
  const server = createServer((req, res) => { void runtime.serve(req, res) })
  await Promise.all([terminal, server].map(listener => new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve))))
  t.after(async () => {
    await Promise.all([server, terminal].map(listener => new Promise<void>((resolve, reject) =>
      listener.close(error => error ? reject(error) : resolve()))))
  })
  const terminalAddress = terminal.address() as { port: number }
  const serverAddress = server.address() as { port: number }
  const url = `http://127.0.0.1:${serverAddress.port}${connectionsPath}`
  const post = (body: object, origin?: string) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ id: 'matriks', ...body }),
  })
  assert.equal((await (await fetch(url)).json()).groups.matriks.values.MATRIKS_IQ_PORT, String(defaultMatriksPort))
  assert.equal((await post({ values: { MATRIKS_IQ_PORT: String(terminalAddress.port) } })).status, 200)
  assert.equal((await post({ action: 'test' }, 'https://example.org')).status, 403)
  assert.equal(requests.length, 0)

  const demo = await post({ action: 'test' })
  assert.equal(demo.status, 200)
  const publicText = await demo.text()
  assert.ok(!publicText.includes(accountId))
  assert.equal(JSON.parse(publicText).groups.matriks.test.ok, true)
  assert.equal(requests[0], 'SetMessageType0{"ApiCommands":0}\x0b')

  broker = 'Osmanlı Yatırım'
  const other = await (await post({ action: 'test' })).json()
  assert.equal(other.groups.matriks.test.ok, false)
  assert.match(other.groups.matriks.test.message, /deneme hesabı görünmüyor/)
  broker = ''
  const empty = await (await post({ action: 'test' })).json()
  assert.equal(empty.groups.matriks.test.ok, false)
  assert.match(empty.groups.matriks.test.message, /açık bir hesap görünmüyor/)

  const reset = await (await post({ values: { MATRIKS_IQ_PORT: null } })).json()
  assert.equal(reset.groups.matriks.test, undefined)
})

test('local settings persist encrypted, hide secrets, reject cross-origin writes and support removal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-connections-'))
  const base = { MEMOBOT_CONNECTIONS_DIR: directory }
  const runtime = await startConnections(base)
  const server = createServer((req, res) => { void runtime.serve(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const url = `http://127.0.0.1:${address.port}/api/settings/connections`
  const token = '123456:abcdefghijklmnopqrstuvwxyz123456'
  const post = (values: object, origin?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ id: 'telegram', values }) })
  try {
    assert.equal((await post({ TELEGRAM_BOT_TOKEN: token }, 'https://example.org')).status, 403)
    assert.equal((await post({ UNRECOGNIZED: 'value' })).status, 400)
    const saved = await post({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: '12345678' })
    assert.equal(saved.status, 200)
    const publicText = await saved.text()
    assert.ok(!publicText.includes(token))
    assert.equal(JSON.parse(publicText).groups.telegram.configured, true)
    assert.ok(!(await readFile(join(directory, 'connections.v1.enc'))).includes(Buffer.from(token)))
    assert.equal((await startConnections(base)).env.TELEGRAM_BOT_TOKEN, token)
    assert.equal((await post({ TELEGRAM_CHAT_ID: '87654321' })).status, 200)
    assert.equal((await startConnections(base)).env.TELEGRAM_BOT_TOKEN, token)
    assert.equal((await post({ TELEGRAM_BOT_TOKEN: null })).status, 200)
    assert.equal((await startConnections(base)).env.TELEGRAM_BOT_TOKEN, undefined)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await rm(directory, { recursive: true, force: true })
  }
})

test('reads old Gmail settings while skipping retired bulletin fields', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-legacy-gmail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const base = { MEMOBOT_CONNECTIONS_DIR: directory }
  const gmail = {
    BIST_BULLETIN_IMAP_USER: 'fixture@example.org',
    BIST_BULLETIN_IMAP_PASSWORD: 'fixture-password',
    BIST_BULLETIN_OSMANLI_FROM: 'osmanli@example.org',
  }
  await connectionStore(base).save({ ...gmail, BIST_BULLETIN_INFO_FROM: 'legacy@example.org',
    BIST_BULLETIN_INFO_SUBJECT: 'Legacy', BIST_BULLETIN_INFO_PDF_HOST: 'legacy.example.org' })
  assert.deepEqual(await connectionStore(base).load(), gmail)
  const { env } = await startConnections(base)
  assert.equal(env.BIST_BULLETIN_IMAP_HOST, 'imap.gmail.com')
  assert.equal(env.BIST_BULLETIN_IMAP_PASSWORD, gmail.BIST_BULLETIN_IMAP_PASSWORD)
})
