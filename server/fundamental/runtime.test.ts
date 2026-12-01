import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import pg from 'pg'
import { fundamentalPath } from '../../shared/fundamental.ts'
import type { FundamentalPageData, FundamentalRun } from '../../shared/fundamental.ts'
import { initialStrategySelection } from '../../shared/strategy.ts'
import type { TechnicalRun } from '../../shared/strategy.ts'
import { technicalStore } from '../strategy/store.ts'
import { snapshotSource } from './provider.ts'
import { serveFundamentals, startFundamentalRuntime } from './runtime.ts'
import { fixtureCutoff as asOf, fixtureDataset } from './test-fixtures.ts'

test('disabled sources expose insufficient coverage without a usable price or a demo fundamental score', async () => {
  const runtime = startFundamentalRuntime({})
  try {
    const page = await runtime.get('FNDTEST')
    assert.equal(page.canRecord, false)
    assert.equal(page.source, 'SOURCE_NOT_CONFIGURED')
    assert.equal(page.preview.status, 'INSUFFICIENT_DATA')
    assert.equal(page.preview.fundamental_score, null)
    assert.equal(page.preview.coverage, 0)
    assert.ok(page.preview.indicators.every((item) => item.raw === null && item.indicator_score === null))
    await assert.rejects(runtime.run({ symbol: 'FNDTEST', asOf, holding: false }), /PostgreSQL/)
  } finally {
    await runtime.stop()
  }
})

test('optional HTTPS adapter reads a bounded normalized dataset and fails closed on unverified sources', async () => {
  assert.equal(snapshotSource({ BIST_FUNDAMENTAL_SOURCE_URL: 'http://provider.example/snapshot' }).status, 'SOURCE_NOT_CONFIGURED')
  assert.equal(snapshotSource({ BIST_FUNDAMENTAL_SOURCE_URL: 'https://provider.example/snapshot' }).status, 'LICENSE_UNVERIFIED')
  const data = fixtureDataset()
  const env = {
    BIST_FUNDAMENTAL_SOURCE_URL: 'https://provider.example/snapshot',
    BIST_FUNDAMENTAL_USAGE_REFERENCE: 'https://provider.example/terms',
    BIST_FUNDAMENTAL_TOKEN: 'test-token',
  }
  const provider = snapshotSource(env, async (target, init) => {
    const url = new URL(target.toString())
    assert.equal(url.pathname, '/snapshot')
    assert.equal(url.searchParams.get('symbol'), data.subject.symbol)
    assert.equal(url.searchParams.get('asOf'), asOf)
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-token')
    assert.equal(init?.redirect, 'error')
    return Response.json(data)
  })
  assert.equal(provider.status, 'CONFIGURED')
  if (provider.status !== 'CONFIGURED') return
  assert.equal((await provider.load(data.subject.symbol, asOf)).subject.reports[0].source, 'KAP')
  await assert.rejects(provider.load('../invalid', asOf), { status: 'SCHEMA_ERROR' })
  data.subject.reports[0].url = 'https://unvalidated.example/report'
  await assert.rejects(provider.load(data.subject.symbol, asOf), { status: 'SCHEMA_ERROR' })
  const forbidden = snapshotSource(env, async () => new Response(null, { status: 403 }))
  if (forbidden.status !== 'CONFIGURED') throw new Error('Adapter setup failed')
  await assert.rejects(forbidden.load(data.subject.symbol, asOf), { status: 'SOURCE_UNAVAILABLE' })
})

const database = process.env.BIST_TEST_DATABASE_URL
test('HTTP assessment archives the exact normalized KAP and technical snapshots, independent of subsequent changes',
  { skip: !database }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'memobot-fundamental-test-'))
    const store = technicalStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    const runtime = startFundamentalRuntime({ DATABASE_URL: database, BIST_FUNDAMENTAL_SNAPSHOT_DIR: directory })
    const symbol = `FT${randomUUID().slice(0, 8).toUpperCase()}`
    const data = fixtureDataset(symbol)
    const filename = join(directory, `${symbol}.json`)
    const server = createServer((request, response) => {
      void serveFundamentals(request, response, runtime).then((handled) => {
        if (!handled) response.writeHead(404).end()
      })
    })
    const firstTechnical: TechnicalRun = {
      id: randomUUID(), symbol, scope: { universe: 'bist100', watchlist: [] }, selection: initialStrategySelection(),
      decidedAt: '2026-11-20T13:15:00.000Z', ruleVersion: 'technical-test', decisions: [],
    }
    const laterTechnical = {
      ...firstTechnical, id: randomUUID(), decidedAt: '2026-11-21T13:15:00.000Z',
      technical_score: 52.125, technical_reason: 'Teknik Ajanın saklanan gerekçesi.',
    }
    const revisionCutoff = '2026-11-21T14:30:00.000Z'
    try {
      await writeFile(filename, JSON.stringify(data))
      await Promise.all([store.append('test', firstTechnical, {}), store.append('test', laterTechnical, {})])
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const addr = server.address() as AddressInfo
      const endpoint = `http://127.0.0.1:${addr.port}${fundamentalPath}`
      const get = async (id?: string) => {
        const response = await fetch(`${endpoint}?symbol=${symbol}${id ? `&run=${id}` : ''}`)
        assert.equal(response.status, 200)
        return await response.json() as FundamentalPageData
      }
      const run = (body: object) => fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, ...body }),
      })
      assert.equal((await get()).canRecord, true)
      assert.equal((await run({ asOf, technicalRunId: laterTechnical.id })).status, 404)
      assert.equal((await run({ asOf: '9999-01-01T00:00:00Z' })).status, 400)
      assert.equal((await fetch(endpoint, { method: 'HEAD' })).status, 400)
      const response = await run({ asOf })
      assert.equal(response.status, 201)
      const first = await response.json() as FundamentalRun
      assert.equal(first.fundamental.status, 'READY')
      assert.equal(first.fundamental.coverage, 100)
      assert.equal(first.technical.runId, firstTechnical.id)
      assert.equal(first.combined.technical_score, null)
      assert.equal(first.combined.combined_score, null)
      assert.equal(first.combined.label, null)

      const correction = structuredClone(data.subject.reports[0])
      correction.updatedAt = '2026-11-21T14:00:00.000Z'
      correction.rows[0].incomeYtd.grossProfit += 20
      data.subject.reports.push(correction)
      await writeFile(filename, JSON.stringify(data))
      const secondResponse = await run({ asOf: revisionCutoff, holding: true })
      assert.equal(secondResponse.status, 201)
      const second = await secondResponse.json() as FundamentalRun
      assert.equal(second.fundamental.report?.updatedAt, correction.updatedAt)
      assert.equal(second.technical.technical_score, laterTechnical.technical_score)
      assert.equal(second.technical.reason, laterTechnical.technical_reason)
      assert.notEqual(second.fundamental.indicators[3].raw, first.fundamental.indicators[3].raw)
      assert.notEqual(second.combined.combined_score, null)
      assert.equal((await get()).history.length, 2)
      const archived = (await get(first.id)).run
      assert.deepEqual(archived, first)
      const evidence = await cleanup.query(
        'SELECT evidence FROM memobot_bist_fundamental_runs WHERE id = $1', [first.id],
      )
      assert.equal(evidence.rows[0].evidence.reports.subject.reports[0].rows[0].incomeYtd.revenue, 300_000)
      assert.deepEqual(evidence.rows[0].evidence.technical, firstTechnical)
      assert.equal((await fetch(`${endpoint}?symbol=OTHER&run=${first.id}`)).status, 404)
      await rm(filename)
      const unavailable = await run({ asOf })
      assert.equal(unavailable.status, 201)
      assert.equal((await unavailable.json() as FundamentalRun).fundamental.source, 'SOURCE_UNAVAILABLE')
      assert.deepEqual((await get(first.id)).run, first)
    } finally {
      if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      await cleanup.query('DELETE FROM memobot_bist_fundamental_runs WHERE symbol = $1', [symbol])
      await cleanup.query('DELETE FROM memobot_bist_technical_runs WHERE id = ANY($1::uuid[])', [[firstTechnical.id, laterTechnical.id]])
      await Promise.all([runtime.stop(), store.close(), cleanup.end(), rm(directory, { recursive: true, force: true })])
    }
  })
