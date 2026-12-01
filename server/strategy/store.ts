import type { AnalysisFrame, TechnicalRun, TechnicalRunSummary } from '../../shared/strategy.ts'
import type { DecisionFrame } from '../../shared/bist.ts'
import { openPostgres } from '../postgres.ts'
import type { Bar } from './data.ts'

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_technical_runs (
    id uuid PRIMARY KEY,
    scope_key text NOT NULL,
    symbol text NOT NULL,
    decided_at timestamptz NOT NULL,
    snapshot jsonb NOT NULL,
    candle_inputs jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_technical_scope
    ON memobot_bist_technical_runs (scope_key, symbol, decided_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS memobot_bist_technical_asof
    ON memobot_bist_technical_runs (symbol, decided_at DESC, id DESC)
`

export function technicalStore(url: string) {
  const pool = openPostgres(url)
  let migration: Promise<void> | undefined
  const ready = () => migration ??= (async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-technical-schema', 0))")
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
    async append(scopeKey: string, run: TechnicalRun, inputs: Partial<Record<AnalysisFrame, Bar[]>>) {
      await ready()
      await pool.query(`
        INSERT INTO memobot_bist_technical_runs (id, scope_key, symbol, decided_at, snapshot, candle_inputs)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [run.id, scopeKey, run.symbol, run.decidedAt, run, inputs])
    },
    async read(scopeKey: string, symbol: string, id?: string) {
      await ready()
      const result = await pool.query<{ snapshot: TechnicalRun }>(`
        SELECT snapshot FROM memobot_bist_technical_runs
        WHERE scope_key = $1 AND symbol = $2 AND ($3::uuid IS NULL OR id = $3)
        ORDER BY decided_at DESC, id DESC LIMIT 1
      `, [scopeKey, symbol, id ?? null])
      return result.rows[0]?.snapshot ?? null
    },
    async findAsOf(symbol: string, cutoff: string, id?: string, frame?: DecisionFrame) {
      await ready()
      const result = await pool.query<{ snapshot: TechnicalRun }>(`
        SELECT snapshot FROM memobot_bist_technical_runs
        WHERE symbol = $1 AND decided_at <= $2 AND ($3::uuid IS NULL OR id = $3)
        ORDER BY CASE
          WHEN $4::text IS NULL THEN true
          WHEN snapshot ? 'technical_frame' THEN snapshot->>'technical_frame' = $4
          ELSE snapshot->'decisions' @> jsonb_build_array(jsonb_build_object('frame', $4, 'status', 'READY'))
        END DESC NULLS LAST, decided_at DESC, id DESC LIMIT 1
      `, [symbol, cutoff, id ?? null, frame ?? null])
      return result.rows[0]?.snapshot ?? null
    },
    async history(scopeKey: string, symbol: string) {
      await ready()
      const result = await pool.query<TechnicalRunSummary>(`
        SELECT id, snapshot->>'decidedAt' AS "decidedAt"
        FROM memobot_bist_technical_runs
        WHERE scope_key = $1 AND symbol = $2
        ORDER BY decided_at DESC, id DESC LIMIT 20
      `, [scopeKey, symbol])
      return result.rows
    },
    async close() { await pool.end() },
  }
}
