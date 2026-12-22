import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import { newSourceStatus } from '../../shared/news.ts'
import { assessNews, issuerDirectory, normalizeEvent } from './normalize.ts'
import { backoff, NewsFailure, newsProvider, parseSources } from './provider.ts'
import { startNewsRuntime } from './runtime.ts'
import { mergeEvent, newsStore } from './store.ts'

const source = {
  id: 'test-kap', name: 'Test KAP', kind: 'kap' as const, linkHosts: ['fixture.example.test'],
  delaySeconds: 300,
}
const directory = issuerDirectory({ issuers: [
  { companyName: 'Test payı', symbol: 'ORNEK', kapIssuerId: 'test-a', isin: 'TREORNE00010',
    currency: 'TRY', market: 'BIST', assetType: 'equity', active: true, indices: ['BIST100'] },
  { companyName: 'Test bağlı ortaklık', symbol: 'YAN', kapIssuerId: 'test-b', isin: 'TREORNE00028',
    currency: 'TRY', market: 'BIST', assetType: 'equity', active: true, indices: ['BIST30', 'BIST100'] },
] })
const time = '2026-11-26T01:00:00.000Z'
const publishedAt = '2026-11-25T22:55:00.000Z'
const raw = {
  id: 'source-identifier-1', kapDisclosureId: '101', title: 'Test finansal açıklaması', category: 'financial',
  originalCategory: 'Kaynağın orijinal kategorisi', subcategory: 'Finansal tablo',
  url: 'https://fixture.example.test/public/101', issuers: [{ symbol: 'ORNEK', kapIssuerId: 'test-a' }],
  publishedAt, availableAt: '2026-11-25T23:00:00.000Z',
}

test('classifies explicit source facts, preserves official category and stays unsure for titles or speculation', () => {
  const item = normalizeEvent({ ...raw, content: 'Net kâr arttı. Faaliyetler geçici olarak durduruldu.' }, source, directory, time)
  assert.equal(item.id, '101')
  assert.equal(item.direction, 'karma')
  assert.equal(item.quality, 'SOURCE_DELAYED')
  assert.equal(item.originalCategory, raw.originalCategory)
  assert.equal(item.issuers[0].symbol, 'ORNEK')
  assert.equal(item.issuers.length, 1)
  assert.equal(item.publishedAt, publishedAt)
  assert.match(item.summary, /geçici olarak/)
  assert.equal(normalizeEvent({ ...raw, title: 'Net kâr arttı' }, source, directory, time).direction, 'belirsiz')
  assert.equal(assessNews('Net kâr arttı. İddia gerçeği yansıtmamaktadır.', 'financial').direction, 'belirsiz')
  assert.equal(assessNews('Genel kurul toplantı tarihi açıklandı.', 'governance').direction, 'nötr')
})

test('derives bounded news features without retaining the raw disclosure body', () => {
  const item = normalizeEvent({ ...raw, content: 'Net kâr arttı.' }, source, directory, time)
  assert.equal(Object.hasOwn(item, 'content'), false)
  assert.equal(item.publishedAt, publishedAt)
  assert.equal(item.availableAt, '2026-11-25T23:00:00.000Z')
  assert.equal(item.receivedAt, time)
  assert.equal(item.firstSeenAt, time)
  assert.equal(item.direction, 'olumlu')
})

test('keeps ambiguous issuers unassigned and rejects links outside the source allowlist', () => {
  const conflict = normalizeEvent({ ...raw, issuers: [{ symbol: 'ORNEK', kapIssuerId: 'test-b' }],
    publishedAt: '2026-11-27T01:00:00Z', revision: 'correction', relatedIds: ['99', '99', '101'] }, source, directory, time)
  assert.equal(conflict.quality, 'UNMATCHED_ISSUER')
  assert.equal(conflict.publishedAt, null)
  assert.equal(conflict.issuers.length, 0)
  assert.deepEqual(conflict.relatedIds, ['99'])
  assert.ok(conflict.reasons.includes('PUBLICATION_UNVERIFIED'))
  assert.equal(normalizeEvent({ ...raw, issuers: [{ companyName: 'Test payı' }] }, source, directory, time).issuers.length, 0)
  assert.throws(() => normalizeEvent({ ...raw, url: 'https://untrusted.example.test/101' }, source, directory, time), /invalid link/)
  assert.throws(() => normalizeEvent({ ...raw, url: raw.url + '?api_key=fixture' }, source, directory, time), /invalid link/)
})

test('requires source permission, KAP contract and credentials before enabling collection', async () => {
  const kap = {
    ...source, url: 'https://fixture.example.test/api', requestsPerDay: 100, intervalMs: 60_000,
    contractReference: 'https://fixture.example.test/contract', tokenEnv: 'BIST_NEWS_TOKEN_KAP',
  }
  const configured = { ...kap, usageReference: 'https://fixture.example.test/terms' }
  assert.equal(parseSources({ BIST_NEWS_SOURCES: JSON.stringify([kap]) })[0].quality, 'LICENSE_UNVERIFIED')
  assert.equal(parseSources({ BIST_NEWS_SOURCES: JSON.stringify([configured]) })[0].quality, 'SOURCE_NOT_CONFIGURED')
  const env = { BIST_NEWS_SOURCES: JSON.stringify([configured]), BIST_NEWS_TOKEN_KAP: 'example only' }
  assert.ok(parseSources(env)[0].source)
  const runtime = startNewsRuntime(env)
  const feed = await runtime.feed({ universe: 'all', watchlist: [] })
  assert.equal(feed.sources[0].quality, 'STORAGE_UNAVAILABLE')
  assert.equal(feed.events.length, 0)
  await runtime.stop()
})

test('sends conditional headers only for the same cursor, validates pagination and observes rate limits', async () => {
  const config = { ...source, url: new URL('https://fixture.example.test/api/'), requestsPerDay: 100,
    intervalMs: 60_000, spacingMs: 1000, historyDays: 7 }
  let reserved = 0
  const seen: (string | null)[] = []
  const provider = newsProvider(config, async () => { reserved++ }, async (url, init) => {
    const request = new URL(String(url))
    assert.equal(init?.redirect, 'error')
    const headers = new Headers(init?.headers)
    seen.push(headers.get('if-none-match'))
    switch (request.searchParams.get('cursor')) {
      case 'x': return new Response(null, { status: 304 })
      case 'y': return Response.json({ events: [], hasMore: true, nextCursor: 'y' })
      default: return new Response(null, { status: 429, headers: { 'Retry-After': '90' } })
    }
  })
  const response = await provider.events('x', time, { target: 'events?cursor=x', etag: '"fixture"' })
  assert.equal(response.unchanged, true)
  await assert.rejects(provider.events('y', time, response.validators), { message: 'SCHEMA_ERROR' })
  await assert.rejects(provider.events('z', time, response.validators), (error) => error instanceof NewsFailure &&
    error.quality === 'RATE_LIMITED' && Date.parse(error.retryAt ?? '') > Date.now() + 80_000)
  assert.equal(reserved, 3)
  assert.deepEqual(seen, ['"fixture"', null, null])
  assert.deepEqual([1, 2, 3, 10].map((int) => backoff(20_000, int)), [60_000, 120_000, 240_000, 3_600_000])
})

test('retains initial publication and receipt when duplicate events are revised', () => {
  const first = normalizeEvent(raw, source, directory, time)
  const retry = normalizeEvent({ ...raw, id: 'another provider id', publishedAt: time,
    updatedAt: '2026-11-26T02:00:00Z' }, source, directory, '2026-11-26T03:00:00.000Z')
  const merged = mergeEvent(first, retry)
  assert.equal(merged.id, first.id)
  assert.equal(merged.publishedAt, first.publishedAt)
  assert.equal(merged.firstSeenAt, first.firstSeenAt)
  assert.equal(merged.receivedAt, first.receivedAt)
  assert.equal(merged.lastSeenAt, retry.lastSeenAt)
  assert.equal(merged.updatedAt, '2026-11-26T02:00:00.000Z')
  assert.equal(mergeEvent(merged, first).updatedAt, merged.updatedAt)
})

const database = process.env.BIST_TEST_DATABASE_URL
test('PostgreSQL retains source-isolated history, revisions, cursor and Istanbul-day counts with scoped issuer filtering',
  { skip: !database }, async () => {
    const provider = { ...source, id: `test-${randomUUID()}` }
    const store = newsStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    try {
      const first = normalizeEvent(raw, provider, directory, time)
      const correction = normalizeEvent({ ...raw, kapDisclosureId: '102', revision: 'correction', relatedIds: ['101'] }, provider, directory, time)
      const unrelatedSameTitle = normalizeEvent({ ...raw, kapDisclosureId: '103', issuers: [{ symbol: 'YAN' }] }, provider, directory, time)
      const unknown = normalizeEvent({ ...raw, kapDisclosureId: '104', issuers: [{ companyName: 'unknown company' }] }, provider, directory, time)
      const status = { ...newSourceStatus(provider.id, provider.name, provider.kind, 'READY'), lastSuccessAt: time }
      await store.locked(provider.id, async (session) => {
        await session.commit({ status, nextAt: 0, failures: 0, requests: 0, cursor: 'next' }, [first, correction, unrelatedSameTitle, unknown])
      })
      await store.locked(provider.id, async (session) => {
        const state = await session.load()
        assert.equal(state?.cursor, 'next')
        await session.commit(state!, [normalizeEvent({ ...raw, updatedAt: '2026-11-26T02:00:00Z' },
          provider, directory, '2026-11-26T03:00:00.000Z')])
      })
      const all = await store.feed([provider.id], { universe: 'all', watchlist: [] }, Date.parse(time))
      assert.equal(all.events.length, 4)
      assert.equal(all.newToday, 2)
      assert.equal(all.events.find(({ id }) => id === '101')?.receivedAt, time)
      assert.equal(all.events.find(({ id }) => id === '101')?.lastSeenAt, '2026-11-26T03:00:00.000Z')
      assert.deepEqual(all.events.find(({ id }) => id === '102')?.relatedIds, ['101'])
      const scoped = await store.feed([provider.id], { universe: 'watchlist', watchlist: ['ORNEK'] }, Date.parse(time))
      assert.deepEqual(scoped.events.map(({ id }) => id).sort(), ['101', '102'])
      assert.equal(scoped.newToday, 1)
      const b30 = await store.feed([provider.id], { universe: 'bist30', watchlist: [] }, Date.parse(time))
      assert.deepEqual(b30.events.map(({ id }) => id), ['103'])
      assert.equal((await store.statuses([provider.id])).get(provider.id)?.lastSuccessAt, time)
    } finally {
      await cleanup.query('DELETE FROM memobot_bist_news_event_versions WHERE source_id = $1', [provider.id])
      await cleanup.query('DELETE FROM memobot_bist_news_events WHERE source_id = $1', [provider.id])
      await cleanup.query('DELETE FROM memobot_bist_news_state WHERE source_id = $1', [provider.id])
      await cleanup.end()
      await store.close()
    }
  })
