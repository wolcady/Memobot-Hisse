import type { DecisionFrame } from '../../shared/bist.ts'
import type { DecisionPage, DecisionRun } from '../../shared/decision.ts'
import { openPostgres } from '../postgres.ts'
import type { DecisionEvidence } from './evaluate.ts'

const schema = `
  CREATE TABLE IF NOT EXISTS memobot_bist_decision_runs (
    id uuid PRIMARY KEY,
    symbol text NOT NULL,
    frame text NOT NULL CHECK (frame IN ('1d', '1w')),
    analysis_as_of timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    evidence jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS memobot_bist_decision_history
    ON memobot_bist_decision_runs (symbol, frame, recorded_at DESC, id DESC)
`

export function decisionStore(database: string) {
  const pool = openPostgres(database)
  let migration: Promise<void> | undefined
  const ready = () => migration ??= (async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('memobot-bist-decision-schema', 0))")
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
    async append(run: DecisionRun, evidence: DecisionEvidence) {
      await ready()
      await pool.query(`
        INSERT INTO memobot_bist_decision_runs (id, symbol, frame, analysis_as_of, recorded_at, payload, evidence)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [run.id, run.symbol, run.frame, run.analysis_as_of, run.recordedAt, run, evidence])
    },
    async read(symbol: string, frame: DecisionFrame, id?: string) {
      await ready()
      const result = await pool.query<{ payload: DecisionRun }>(`
        SELECT payload FROM memobot_bist_decision_runs
        WHERE symbol = $1 AND frame = $2 AND ($3::uuid IS NULL OR id = $3)
        ORDER BY recorded_at DESC, id DESC LIMIT 1
      `, [symbol, frame, id ?? null])
      return result.rows[0]?.payload ?? null
    },
    async history(symbol: string, frame: DecisionFrame) {
      await ready()
      const result = await pool.query<DecisionPage['history'][number]>(`
        SELECT id, payload->>'analysis_as_of' AS analysis_as_of, payload->>'recordedAt' AS "recordedAt", payload->>'label' AS label
        FROM memobot_bist_decision_runs
        WHERE symbol = $1 AND frame = $2
        ORDER BY recorded_at DESC, id DESC LIMIT 20
      `, [symbol, frame])
      return result.rows
    },
    async close() { await pool.end() },
  }
}
