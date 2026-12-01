import { openPostgres } from '../postgres.ts'
import type { BistAgentStatus, BistCandle, Timeframe } from '../../shared/bist.ts'
import type { Slot } from './calendar.ts'

export interface SeriesSummary {
  count: number
  latest: BistCandle
  lastReceivedAt: string
  corporateUnverified: boolean
  corporateUnadjusted: boolean
}

export interface Quota {
  day: string
  calls: number
  lastAt: number
  retryAt?: string
}

export interface Coverage {
  missing: number
  latestMissing: boolean
}

export interface BistStore {
  withLock<T>(provider: string, work: () => Promise<T>): Promise<T | undefined>
  status(provider: string): Promise<BistAgentStatus | undefined>
  saveStatus(provider: string, status: BistAgentStatus): Promise<void>
  summary(provider: string, symbols: string[]): Promise<Map<string, SeriesSummary>>
  read(provider: string, timeframe: Timeframe, symbols: string[], from: string): Promise<BistCandle[]>
  coverage(provider: string, timeframe: Timeframe, symbols: string[], expected: Slot[]): Promise<Map<string, Coverage>>
  write(rows: BistCandle[]): Promise<number>
  quota(provider: string): Promise<Quota | undefined>
  saveQuota(provider: string, quota: Quota): Promise<void>
}

export const seriesKey = (symbol: string, timeframe: Timeframe) => `${symbol}:${timeframe}`

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_candles (
    provider text NOT NULL,
    symbol text NOT NULL,
    timeframe text NOT NULL CHECK (timeframe IN ('15m', '1d', '1w')),
    starts_at timestamptz NOT NULL,
    payload jsonb NOT NULL CHECK (payload->>'closed' = 'true'),
    PRIMARY KEY (provider, symbol, timeframe, starts_at)
  );
  CREATE TABLE IF NOT EXISTS memobot_bist_agent_state (
    provider text PRIMARY KEY,
    status jsonb,
    quota jsonb
  );
`

export function postgresStore(url: string): BistStore & {
  close(): Promise<void>
  recent(provider: string, symbol: string): Promise<BistCandle[]>
} {
  const pool = openPostgres(url)
  let initialized = false

  return {
    async close() { await pool.end() },
    async recent(provider, symbol) {
      const result = await pool.query<{ payload: BistCandle }>(`
        SELECT candle.payload
        FROM (VALUES ('15m', 12800), ('1d', 640), ('1w', 640)) AS frames(timeframe, max_rows)
        CROSS JOIN LATERAL (
          SELECT payload, starts_at FROM memobot_bist_candles
          WHERE provider = $1 AND symbol = $2 AND timeframe = frames.timeframe
          ORDER BY starts_at DESC LIMIT frames.max_rows
        ) AS candle
        ORDER BY frames.timeframe, candle.starts_at
      `, [provider, symbol])
      return result.rows.map(({ payload }) => payload)
    },
    async withLock(provider, work) {
      const client = await pool.connect()
      let locked = false
      let failed = false
      const key = `memobot-bist:${provider}`
      try {
        if (!initialized) {
          await client.query('BEGIN')
          try {
            await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-schema', 0))")
            await client.query(schema)
            await client.query('COMMIT')
            initialized = true
          } catch (error) {
            await client.query('ROLLBACK')
            throw error
          }
        }
        const result = await client.query<{ locked: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [key],
        )
        locked = result.rows[0].locked
        return locked ? await work() : undefined
      } finally {
        if (locked) {
          try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]) }
          catch { failed = true }
        }
        client.release(failed)
      }
    },
    async status(provider) {
      const result = await pool.query<{ status: BistAgentStatus | null }>(
        'SELECT status FROM memobot_bist_agent_state WHERE provider = $1', [provider],
      )
      return result.rows[0]?.status ?? undefined
    },
    async saveStatus(provider, status) {
      await pool.query(`
        INSERT INTO memobot_bist_agent_state (provider, status) VALUES ($1, $2)
        ON CONFLICT (provider) DO UPDATE SET status = EXCLUDED.status
      `, [provider, status])
    },
    async quota(provider) {
      const result = await pool.query<{ quota: Quota | null }>(
        'SELECT quota FROM memobot_bist_agent_state WHERE provider = $1', [provider],
      )
      return result.rows[0]?.quota ?? undefined
    },
    async saveQuota(provider, quota) {
      await pool.query(`
        INSERT INTO memobot_bist_agent_state (provider, quota) VALUES ($1, $2)
        ON CONFLICT (provider) DO UPDATE SET quota = EXCLUDED.quota
      `, [provider, quota])
    },
    async summary(provider, symbols) {
      const result = await pool.query<{
        symbol: string; timeframe: Timeframe; count: number; latest: BistCandle; last_received_at: string;
        corporate_unverified: boolean; corporate_unadjusted: boolean;
      }>(`
        SELECT DISTINCT ON (symbol, timeframe)
          symbol, timeframe, payload AS latest,
          (count(*) OVER series)::int AS count,
          max(payload->>'receivedAt') OVER series AS last_received_at,
          bool_or(payload->'reasons' ? 'CORPORATE_ACTION_UNVERIFIED') OVER series AS corporate_unverified,
          bool_or(payload->'reasons' ? 'CORPORATE_ACTION_UNADJUSTED') OVER series AS corporate_unadjusted
        FROM memobot_bist_candles
        WHERE provider = $1 AND symbol = ANY($2::text[])
        WINDOW series AS (PARTITION BY symbol, timeframe)
        ORDER BY symbol, timeframe, starts_at DESC
      `, [provider, symbols])
      return new Map(result.rows.map((row) => [seriesKey(row.symbol, row.timeframe), {
        count: row.count, latest: row.latest, lastReceivedAt: row.last_received_at,
        corporateUnverified: row.corporate_unverified, corporateUnadjusted: row.corporate_unadjusted,
      }]))
    },
    async read(provider, timeframe, symbols, from) {
      const result = await pool.query<{ payload: BistCandle }>(`
        SELECT payload FROM memobot_bist_candles
        WHERE provider = $1 AND timeframe = $2 AND symbol = ANY($3::text[]) AND starts_at >= $4::timestamptz
      `, [provider, timeframe, symbols, from])
      return result.rows.map(({ payload }) => payload)
    },
    async coverage(provider, timeframe, symbols, expected) {
      if (!expected.length) return new Map()
      const result = await pool.query<{ symbol: string; missing: number; latest_missing: boolean }>(`
        WITH slots AS (
          SELECT start_at, end_at, max(start_at) OVER () = start_at AS latest
          FROM jsonb_to_recordset($4::jsonb) AS slot(start_at timestamptz, end_at timestamptz)
        )
        SELECT scope.symbol, (count(*) FILTER (WHERE candle.starts_at IS NULL))::int AS missing,
               bool_or(slots.latest AND candle.starts_at IS NULL) AS latest_missing
        FROM unnest($3::text[]) AS scope(symbol)
        CROSS JOIN slots
        LEFT JOIN memobot_bist_candles AS candle
          ON candle.provider = $1 AND candle.timeframe = $2 AND candle.symbol = scope.symbol
          AND candle.starts_at = slots.start_at AND (candle.payload->>'end')::timestamptz = slots.end_at
        GROUP BY scope.symbol
      `, [provider, timeframe, symbols, JSON.stringify(expected.map(({ start, end }) => ({ start_at: start, end_at: end })))])
      return new Map(result.rows.map((row) => [row.symbol, { missing: row.missing, latestMissing: row.latest_missing }]))
    },
    async write(rows) {
      if (!rows.length) return 0
      const result = await pool.query(`
        INSERT INTO memobot_bist_candles AS old (provider, symbol, timeframe, starts_at, payload)
        SELECT c->>'provider', c->'instrument'->>'symbol', c->>'timeframe', (c->>'start')::timestamptz, c
        FROM jsonb_array_elements($1::jsonb) AS c
        ON CONFLICT (provider, symbol, timeframe, starts_at) DO UPDATE SET payload = EXCLUDED.payload
        WHERE
          (old.payload->>'origin' = 'aggregate' AND EXCLUDED.payload->>'origin' = 'native')
          OR (
            old.payload->>'origin' = EXCLUDED.payload->>'origin'
            AND old.payload->>'sourceAt' <= EXCLUDED.payload->>'sourceAt'
            AND old.payload - ARRAY['receivedAt', 'delaySeconds'] IS DISTINCT FROM
                EXCLUDED.payload - ARRAY['receivedAt', 'delaySeconds']
          )
      `, [JSON.stringify(rows)])
      return result.rowCount ?? 0
    },
  }
}
