import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { connectionsPath } from '../../shared/connections.ts'
import { startConnections } from './runtime.ts'
import { connectionStore } from './store.ts'
import { connectionChange } from './config.ts'

test('credential bindings reject a changed destination without a replacement secret', () => {
  assert.throws(() => connectionChange('gmail', { BIST_BULLETIN_IMAP_USER: 'new@example.com' }, {
    BIST_BULLETIN_IMAP_USER: 'old@example.com', BIST_BULLETIN_IMAP_PASSWORD: 'fixture-secret', BIST_BULLETIN_IMAP_HOST: 'imap.gmail.com',
  }, {}), /yeniden gir/)
})

test('local settings persist encrypted, hide secrets, reject cross-origin writes and support removal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-connections-'))
  const base = { MEMOBOT_CONNECTIONS_DIR: directory }
  const runtime = await startConnections(base)
  const server = createServer((req, res) => { void runtime.serve(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const url = `http://127.0.0.1:${address.port}${connectionsPath}`
  const token = '123456:abcdefghijklmnopqrstuvwxyz123456'
  const post = (values: object, origin?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ id: 'telegram', values }) })
  try {
    assert.equal((await post({ TELEGRAM_BOT_TOKEN: token }, 'https://example.org')).status, 403)
    assert.equal((await post({ UNRECOGNIZED: 'value' })).status, 400)
    for (const id of ['datacedar', 'eodhd', 'matriks']) {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, values: {} }) })
      assert.equal(response.status, 400)
    }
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

test('reads old Gmail settings while skipping retired connection fields', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-legacy-gmail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const base = { MEMOBOT_CONNECTIONS_DIR: directory }
  const gmail = {
    BIST_BULLETIN_IMAP_USER: 'fixture@example.org',
    BIST_BULLETIN_IMAP_PASSWORD: 'fixture-password',
    BIST_BULLETIN_OSMANLI_FROM: 'osmanli@example.org',
  }
  await connectionStore(base).save({ ...gmail, BIST_BULLETIN_INFO_FROM: 'legacy@example.org',
    BIST_BULLETIN_INFO_SUBJECT: 'Legacy', BIST_BULLETIN_INFO_PDF_HOST: 'legacy.example.org',
    BIST_DATACEDAR_API_KEY: 'retired-fixture', BIST_EODHD_API_KEY: 'retired-fixture', MATRIKS_IQ_PORT: '18890' })
  assert.deepEqual(await connectionStore(base).load(), gmail)
  const { env } = await startConnections(base)
  assert.equal(env.BIST_BULLETIN_IMAP_HOST, 'imap.gmail.com')
  assert.equal(env.BIST_BULLETIN_IMAP_PASSWORD, gmail.BIST_BULLETIN_IMAP_PASSWORD)
})
