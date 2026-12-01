import type { PoolClient } from 'pg'
import type { BacktestConfig, BacktestPageData, BacktestRef, BacktestRun } from '../../shared/backtest.ts'
import type { BistCandle } from '../../shared/bist.ts'
import type { DecisionRun } from '../../shared/decision.ts'
import type { FundamentalRun } from '../../shared/fundamental.ts'
import type { NewsEvent } from '../../shared/news.ts'
import type { StrategyDecision, TechnicalRun } from '../../shared/strategy.ts'
import { openPostgres } from '../postgres.ts'
import type { Bar } from '../strategy/data.ts'

export interface ArchiveInputs {
  combined: { snapshot: DecisionRun; sector: string | null; cvd: Bar[] | null; cvdDecision: StrategyDecision | null;
    fundamentalCategories?: FundamentalRun['fundamental']['categories'] | null; technicalRecordedAt?: string | null }[]
  technical: { snapshot: TechnicalRun; cvd: Bar[] | null }[]
  fundamental: { snapshot: FundamentalRun; sector: string | null }[]
  news: { snapshot: NewsEvent; observedAt: string }[]
  truncated: boolean
}

export const archiveLimit = 3000
export const observationPageSize = 40
const cvdCondition = `snapshot->'decisions' @> '[{"id":"S10","status":"READY"}]'::jsonb`

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_backtests (
    id uuid PRIMARY KEY,
    recorded_at timestamptz NOT NULL,
    payload jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_backtest_latest
    ON memobot_bist_backtests (recorded_at DESC, id DESC)
`

export function backtestStore(database: string) {
  const pool = openPostgres(database)
  let migration: Promise<void> | undefined
  const ready = () => migration ??= (async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-backtests-schema', 0))")
      await client.query(schema)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })().catch((error) => {
    migration = undefined
    throw error
  })

  return {
    ready,
    async inputs(config: BacktestConfig, symbols: string[], cutoff: string): Promise<ArchiveInputs> {
      return inSnapshot(async (client) => {
        const tables = (await client.query<{
          combined: boolean; technical: boolean; fundamental: boolean; news: boolean
        }>(`
          SELECT to_regclass('memobot_bist_decision_runs') IS NOT NULL AS combined,
            to_regclass('memobot_bist_technical_runs') IS NOT NULL AS technical,
            to_regclass('memobot_bist_fundamental_runs') IS NOT NULL AS fundamental,
            to_regclass('memobot_bist_news_event_versions') IS NOT NULL AS news
        `)).rows[0]
        const params = [symbols, config.from, config.through, cutoff, archiveLimit + 1]
        const range = (column: string) => `${column} >= ($2::date::timestamp AT TIME ZONE 'Europe/Istanbul')
          AND ${column} < (($3::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul') AND ${column} <= $4::timestamptz`
        // The archive dates above determine the sample. Outcome-price timestamps never select a decision.
        const combined = tables.combined ? (await client.query<ArchiveInputs['combined'][number]>(`
          SELECT d.payload AS snapshot,
            COALESCE(${tables.fundamental ? "f.evidence#>>'{reports,subject,sector}', " : ''}d.evidence#>>'{fundamental,fundamental,subsector}') AS sector,
            d.evidence#>'{fundamental,fundamental,categories}' AS "fundamentalCategories",
            d.evidence#>>'{technical,recordedAt}' AS "technicalRecordedAt",
            ${tables.technical ? `CASE WHEN t.${cvdCondition} THEN t.candle_inputs->'15m' END AS cvd,
              (SELECT value FROM jsonb_array_elements(t.snapshot->'decisions') WHERE value->>'id' = 'S10' LIMIT 1)` : 'NULL::jsonb AS cvd, NULL::jsonb'}
              AS "cvdDecision"
          FROM memobot_bist_decision_runs AS d
          ${tables.technical ? "LEFT JOIN memobot_bist_technical_runs AS t ON t.id = (d.payload#>>'{technical,id}')::uuid" : ''}
          ${tables.fundamental ? "LEFT JOIN memobot_bist_fundamental_runs AS f ON f.id = (d.payload#>>'{fundamental,id}')::uuid" : ''}
          WHERE d.symbol = ANY($1::text[]) AND ${range('d.recorded_at')} AND d.frame = $6
          ORDER BY d.recorded_at, d.id LIMIT $5
        `,
        [...params, config.frame])).rows : []
        const technical = tables.technical && config.scope === 'technical' ? (await client.query<ArchiveInputs['technical'][number]>(`
          SELECT snapshot, CASE WHEN ${cvdCondition} AND $6::text = '15m' THEN candle_inputs->'15m' END AS cvd
          FROM memobot_bist_technical_runs
          WHERE symbol = ANY($1::text[]) AND decided_at <= $4::timestamptz
            AND decided_at >= (($2::date - 1)::timestamp AT TIME ZONE 'Europe/Istanbul')
            AND ${range("COALESCE((snapshot->>'recordedAt')::timestamptz, decided_at)")}
          ORDER BY COALESCE((snapshot->>'recordedAt')::timestamptz, decided_at), id LIMIT $5
        `, [...params, config.frame])).rows : []
        const fundamental = tables.fundamental ? (await client.query<ArchiveInputs['fundamental'][number]>(`
          SELECT payload AS snapshot, evidence#>>'{reports,subject,sector}' AS sector
          FROM memobot_bist_fundamental_runs
          WHERE symbol = ANY($1::text[]) AND ${range('recorded_at')}
          ORDER BY recorded_at, id LIMIT $5
        `, params)).rows : []
        const news = tables.news ? (await client.query<ArchiveInputs['news'][number]>(`
          WITH first_observation AS (
            SELECT DISTINCT ON (source_id, event_id) source_id, event_id, observed_at, payload
            FROM memobot_bist_news_event_versions
            WHERE observed_at <= $4::timestamptz AND published_at IS NOT NULL
              AND EXISTS (SELECT 1 FROM jsonb_array_elements(payload->'issuers') AS issuer
                WHERE issuer->>'symbol' = ANY($1::text[]))
            ORDER BY source_id, event_id, observed_at
          )
          SELECT payload AS snapshot, payload->>'lastSeenAt' AS "observedAt"
          FROM first_observation WHERE ${range('observed_at')}
          ORDER BY observed_at, source_id, event_id LIMIT $5
        `, params)).rows : []
        const truncated = { combined, technical, fundamental, news }[config.scope].length > archiveLimit
        return { combined: combined.slice(0, archiveLimit), technical: technical.slice(0, archiveLimit),
          fundamental: fundamental.slice(0, archiveLimit), news: news.slice(0, archiveLimit), truncated }
      })
    },
    async prices(provider: string, symbols: string[], from: string, through: string, cutoff: string) {
      const exists = (await pool.query<{ exists: boolean }>("SELECT to_regclass('memobot_bist_candles') IS NOT NULL AS exists")).rows[0].exists
      if (!exists) return []
      const rows = (await pool.query<{ payload: BistCandle }>(`
        SELECT payload FROM memobot_bist_candles
        WHERE timeframe = '1d' AND provider = $1 AND symbol = ANY($2::text[])
          AND starts_at >= ($3::date::timestamp AT TIME ZONE 'Europe/Istanbul')
          AND starts_at < (($4::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')
          AND payload->>'receivedAt' <= $5
        ORDER BY symbol, starts_at
      `, [provider, symbols, from, through, cutoff])).rows
      return rows.map(({ payload }) => payload)
    },
    async append(run: BacktestRun) {
      await ready()
      await pool.query('INSERT INTO memobot_bist_backtests (id, recorded_at, payload) VALUES ($1, $2, $3)',
        [run.id, run.recordedAt, run])
    },
    async read(id: string, offset: number): Promise<Pick<BacktestPageData, 'run' | 'totalObservations'>> {
      await ready()
      const result = await pool.query<{ run: BacktestRun; count: number }>(`
        SELECT jsonb_set(payload, '{observations}', COALESCE((SELECT jsonb_agg(item ORDER BY position) FROM
          (SELECT item, position FROM jsonb_array_elements(payload->'observations') WITH ORDINALITY AS obs(item, position)
           ORDER BY position OFFSET $2 LIMIT $3) AS page), '[]'::jsonb)) AS run,
          jsonb_array_length(payload->'observations') AS count FROM memobot_bist_backtests WHERE id = $1
      `, [id, offset, observationPageSize])
      return { run: result.rows[0]?.run ?? null, totalObservations: result.rows[0]?.count ?? 0 }
    },
    async list() {
      await ready()
      const result = await pool.query<BacktestPageData['history'][number]>(`
        SELECT id, payload->>'recordedAt' AS "recordedAt", payload->>'status' AS status,
          payload#>>'{config,scope}' AS scope, payload#>>'{config,from}' AS "from", payload#>>'{config,through}' AS through
        FROM memobot_bist_backtests ORDER BY recorded_at DESC, id DESC LIMIT 20
      `)
      return result.rows
    },
    async evidence(id: string, key: string) {
      await ready()
      const result = await pool.query<{ observation: BacktestRun['observations'][number] }>(`
        SELECT item AS observation FROM memobot_bist_backtests
        CROSS JOIN LATERAL jsonb_array_elements(payload->'observations') AS item
        WHERE id = $1 AND item->>'key' = $2 LIMIT 1
      `, [id, key])
      const observation = result.rows[0]?.observation
      if (!observation) return null
      return { observation, snapshot: await originalSnapshot(observation.ref) }
    },
    async close() { await pool.end() },
  }

  async function inSnapshot<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect()
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async function originalSnapshot(ref: BacktestRef): Promise<unknown> {
    const query = {
      combined: { table: 'memobot_bist_decision_runs', column: 'payload' },
      technical: { table: 'memobot_bist_technical_runs', column: 'snapshot' },
      fundamental: { table: 'memobot_bist_fundamental_runs', column: 'payload' },
      news: { table: 'memobot_bist_news_event_versions', column: 'payload' },
    }[ref.scope]
    const exists = (await pool.query<{ exists: boolean }>('SELECT to_regclass($1) IS NOT NULL AS exists', [query.table])).rows[0].exists
    if (!exists) return null
    const match = ref.scope === 'news' ? 'source_id = $1 AND event_id = $2 AND observed_at = $3' : 'id = $1'
    const params = ref.scope === 'news' ? [ref.sourceId, ref.id, ref.observedAt] : [ref.id]
    const result = await pool.query<{ snapshot: unknown }>(`SELECT ${query.column} AS snapshot FROM ${query.table} WHERE ${match}`, params)
    return result.rows[0]?.snapshot ?? null
  }
}
