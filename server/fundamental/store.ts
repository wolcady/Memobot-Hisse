import type { FundamentalPageData, FundamentalRun } from '../../shared/fundamental.ts'
import type { TechnicalRun } from '../../shared/strategy.ts'
import { openPostgres } from '../postgres.ts'
import type { FundamentalDataset } from './reports.ts'

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_fundamental_runs (
    id uuid PRIMARY KEY,
    symbol text NOT NULL,
    as_of timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    evidence jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_fundamental_history
    ON memobot_bist_fundamental_runs (symbol, recorded_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS memobot_bist_fundamental_asof
    ON memobot_bist_fundamental_runs (symbol, as_of DESC, recorded_at DESC, id DESC)
`

export function fundamentalStore(url: string) {
  const pool = openPostgres(url)
  let migration: Promise<void> | undefined
  const ready = () => migration ??= (async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-fundamental-schema', 0))")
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
    async append(run: FundamentalRun, reports: FundamentalDataset | null, technical: TechnicalRun | null) {
      await ready()
      await pool.query(`
        INSERT INTO memobot_bist_fundamental_runs (id, symbol, as_of, recorded_at, payload, evidence)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [run.id, run.symbol, run.asOf, run.recordedAt, run, { reports, technical }])
    },
    async read(symbol: string, id?: string) {
      await ready()
      const result = await pool.query<{ payload: FundamentalRun }>(`
        SELECT payload FROM memobot_bist_fundamental_runs
        WHERE symbol = $1 AND ($2::uuid IS NULL OR id = $2)
        ORDER BY recorded_at DESC, id DESC LIMIT 1
      `, [symbol, id ?? null])
      return result.rows[0]?.payload ?? null
    },
    async findAsOf(symbol: string, cutoff: string, id?: string) {
      await ready()
      const result = await pool.query<{ payload: FundamentalRun }>(`
        SELECT payload FROM memobot_bist_fundamental_runs
        WHERE symbol = $1 AND as_of <= $2 AND recorded_at <= $2 AND ($3::uuid IS NULL OR id = $3)
        ORDER BY as_of DESC, recorded_at DESC, id DESC LIMIT 1
      `, [symbol, cutoff, id ?? null])
      return result.rows[0]?.payload ?? null
    },
    async history(symbol: string) {
      await ready()
      const result = await pool.query<FundamentalPageData['history'][number]>(`
        SELECT id, payload->>'asOf' AS "asOf", payload->>'recordedAt' AS "recordedAt"
        FROM memobot_bist_fundamental_runs
        WHERE symbol = $1 ORDER BY recorded_at DESC, id DESC LIMIT 20
      `, [symbol])
      return result.rows
    },
    async close() { await pool.end() },
  }
}
