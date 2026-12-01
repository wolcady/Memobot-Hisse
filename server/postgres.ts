import pg from 'pg'

export function openPostgres(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 5000, statement_timeout: 15000 })
  // Lost idle connections are retried on the next scheduled operation.
  pool.on('error', () => {})
  return pool
}
