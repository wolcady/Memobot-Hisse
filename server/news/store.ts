import { isDeepStrictEqual } from 'node:util'
import type { PoolClient } from 'pg'
import type { NewsEvent, NewsReason, NewsScope, NewsSourceStatus } from '../../shared/news.ts'
import { localDay } from '../bist/calendar.ts'
import { openPostgres } from '../postgres.ts'
import type { Validators } from './provider.ts'

export interface NewsState {
  status: NewsSourceStatus
  cursor?: string
  validators?: Validators
  completedSince?: string
  pendingSince?: string
  reuseSinceUntil?: number
  cycleStartedAt?: string
  batchReasons?: NewsReason[]
  failures: number
  nextAt: number
  quotaDay?: string
  requests: number
  lastRequestAt?: number
}

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_news_events (
    source_id text NOT NULL,
    event_id text NOT NULL,
    published_at timestamptz,
    first_seen_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (source_id, event_id)
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_news_recent
    ON memobot_bist_news_events (source_id, published_at DESC NULLS LAST, first_seen_at DESC);
  CREATE TABLE IF NOT EXISTS memobot_bist_news_event_versions (
    source_id text NOT NULL,
    event_id text NOT NULL,
    observed_at timestamptz NOT NULL,
    published_at timestamptz,
    payload jsonb NOT NULL,
    PRIMARY KEY (source_id, event_id, observed_at)
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_news_versions_published
    ON memobot_bist_news_event_versions (source_id, published_at, observed_at);
  INSERT INTO memobot_bist_news_event_versions (source_id, event_id, observed_at, published_at, payload)
  SELECT event.source_id, event.event_id, (event.payload->>'lastSeenAt')::timestamptz, event.published_at, event.payload
  FROM memobot_bist_news_events AS event
  WHERE NOT EXISTS (
    SELECT 1 FROM memobot_bist_news_event_versions AS version
    WHERE version.source_id = event.source_id AND version.event_id = event.event_id
  )
  ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS memobot_bist_news_state (
    source_id text PRIMARY KEY,
    state jsonb NOT NULL
  );
`

export function mergeEvent(existing: NewsEvent | undefined, incoming: NewsEvent): NewsEvent {
  if (!existing) return incoming
  if (existing.updatedAt && (!incoming.updatedAt || incoming.updatedAt < existing.updatedAt)) {
    return { ...existing, lastSeenAt: incoming.lastSeenAt }
  }
  return {
    ...incoming,
    publishedAt: existing.publishedAt ?? incoming.publishedAt,
    firstSeenAt: existing.firstSeenAt,
    receivedAt: existing.receivedAt,
    relatedIds: [...new Set([...existing.relatedIds, ...incoming.relatedIds])],
  }
}

export function newsStore(database: string) {
  const pool = openPostgres(database)
  let migration: Promise<void> | undefined

  async function transaction<T>(client: PoolClient, work: () => Promise<T>) {
    await client.query('BEGIN')
    try {
      const result = await work()
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }

  function ready() {
    migration ??= (async () => {
      const client = await pool.connect()
      try {
        await transaction(client, async () => {
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-news-schema', 0))")
          await client.query(schema)
        })
      } finally {
        client.release()
      }
    })().catch((error) => {
      migration = undefined
      throw error
    })
    return migration
  }

  async function locked<T>(source: string, work: (session: NewsSession) => Promise<T>) {
    await ready()
    const client = await pool.connect()
    const lock = `memobot-bist-news:${source}`
    let held = false
    let failed = false
    try {
      const acquired = await client.query<{ held: boolean }>(
        'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS held', [lock],
      )
      held = acquired.rows[0].held
      if (!held) return undefined
      async function checkpoint(state: NewsState) {
        await client.query(`
          INSERT INTO memobot_bist_news_state (source_id, state) VALUES ($1, $2)
          ON CONFLICT (source_id) DO UPDATE SET state = EXCLUDED.state
        `, [source, state])
      }
      return await work({
        async load() {
          const result = await client.query<{ state: NewsState }>(
            'SELECT state FROM memobot_bist_news_state WHERE source_id = $1', [source],
          )
          return result.rows[0]?.state
        },
        checkpoint,
        async commit(state, events) {
          await transaction(client, async () => {
            if (events.length) {
              const ids = events.map(({ id }) => id)
              const previous = await client.query<{ event_id: string; payload: NewsEvent }>(
                'SELECT event_id, payload FROM memobot_bist_news_events WHERE source_id = $1 AND event_id = ANY($2)',
                [source, ids],
              )
              const byId = new Map(previous.rows.map(({ event_id, payload }) => [event_id, payload]))
              const records = events.map((event) => mergeEvent(byId.get(event.id), event))
              const versions = records.filter((record) => {
                const old = byId.get(record.id)
                return !old || !isDeepStrictEqual(JSON.parse(JSON.stringify(record)), { ...old, lastSeenAt: record.lastSeenAt })
              })
              if (versions.length) {
                await client.query(`
                  INSERT INTO memobot_bist_news_event_versions (source_id, event_id, observed_at, published_at, payload)
                  SELECT $1, event->>'id', (event->>'lastSeenAt')::timestamptz, (event->>'publishedAt')::timestamptz, event
                  FROM jsonb_array_elements($2::jsonb) AS event
                  ON CONFLICT DO NOTHING
                `, [source, JSON.stringify(versions)])
              }
              await client.query(`
                INSERT INTO memobot_bist_news_events (source_id, event_id, published_at, first_seen_at, payload)
                SELECT $1, event->>'id', (event->>'publishedAt')::timestamptz, (event->>'firstSeenAt')::timestamptz, event
                FROM jsonb_array_elements($2::jsonb) AS event
                ON CONFLICT (source_id, event_id) DO UPDATE
                  SET published_at = EXCLUDED.published_at, payload = EXCLUDED.payload
              `, [source, JSON.stringify(records)])
            }
            await checkpoint(state)
          })
        },
      })
    } finally {
      if (held) {
        try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lock]) }
        catch { failed = true }
      }
      client.release(failed)
    }
  }

  return {
    locked,
    async close() { await pool.end() },
    async statuses(sources: string[]) {
      await ready()
      const result = await pool.query<{ status: NewsSourceStatus }>(
        "SELECT state->'status' AS status FROM memobot_bist_news_state WHERE source_id = ANY($1)", [sources],
      )
      return new Map(result.rows.map(({ status }) => [status.id, status]))
    },
    async decisionEvents(sources: string[], symbol: string, from: string, cutoff: string) {
      await ready()
      const limit = 250
      const result = await pool.query<{ payload: NewsEvent }>(`
        WITH versions AS (
          SELECT DISTINCT ON (source_id, event_id) source_id, event_id, published_at, payload
          FROM memobot_bist_news_event_versions
          WHERE source_id = ANY($1::text[]) AND published_at BETWEEN $3 AND $4 AND observed_at <= $4
          ORDER BY source_id, event_id, observed_at DESC
        )
        SELECT payload FROM versions
        WHERE payload->'issuers' @> jsonb_build_array(jsonb_build_object('symbol', $2::text))
        ORDER BY published_at DESC, source_id, event_id LIMIT $5
      `, [sources, symbol, from, cutoff, limit + 1])
      return { events: result.rows.slice(0, limit).map(({ payload }) => payload), truncated: result.rows.length > limit }
    },
    async feed(sources: string[], scope: NewsScope, now = Date.now()) {
      await ready()
      const result = await pool.query<{ events: NewsEvent[]; new_today: number }>(`
        WITH scoped AS MATERIALIZED (
          SELECT payload, published_at, first_seen_at FROM memobot_bist_news_events AS news
          WHERE source_id = ANY($1::text[])
            AND ($2::text IS NULL AND $3::text = 'all' OR EXISTS (
              SELECT 1 FROM jsonb_array_elements(news.payload->'issuers') AS issuer
              WHERE CASE
                WHEN $2::text IS NOT NULL THEN issuer->>'symbol' = $2
                WHEN $3::text = 'watchlist' THEN issuer->>'symbol' = ANY($4::text[])
                WHEN $3::text = 'bist30' THEN issuer->'indices' ? 'BIST30'
                WHEN $3::text = 'bist100' THEN issuer->'indices' ? 'BIST100'
                ELSE false
              END
            ))
        )
        SELECT COALESCE((
          SELECT jsonb_agg(payload ORDER BY published_at DESC NULLS LAST, first_seen_at DESC)
          FROM (SELECT * FROM scoped ORDER BY published_at DESC NULLS LAST, first_seen_at DESC LIMIT 50) AS recent
        ), '[]'::jsonb) AS events, (
          SELECT count(*)::int FROM scoped
          WHERE payload->>'revision' = 'original' AND jsonb_array_length(payload->'issuers') > 0
            AND first_seen_at >= ($5::date::timestamp AT TIME ZONE 'Europe/Istanbul')
            AND published_at >= ($5::date::timestamp AT TIME ZONE 'Europe/Istanbul')
            AND first_seen_at < (($5::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')
            AND published_at < (($5::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')
        ) AS new_today
      `, [sources, scope.symbol ?? null, scope.universe, scope.watchlist, localDay(now)])
      return { events: result.rows[0].events, newToday: result.rows[0].new_today }
    },
  }
}

export interface NewsSession {
  load(): Promise<NewsState | undefined>
  checkpoint(state: NewsState): Promise<void>
  commit(state: NewsState, events: NewsEvent[]): Promise<void>
}
