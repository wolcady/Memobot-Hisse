import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { bist100PilotSymbols as members } from '../../shared/bist100.ts'
import type { BorsapyCatalog } from '../../shared/borsapy.ts'
import type { OpportunityMetric } from '../../shared/opportunities.ts'
import { startOpportunities } from './opportunities.ts'

const afterClose = Date.parse('2026-11-27T16:05:00Z')
const catalog: BorsapyCatalog = { status: 'READY', members, all: [], referenceDate: '2026-11-27', listSource: 'borsapy' }
const metrics: OpportunityMetric[] = members.map(symbol => ({ symbol, close: 98, previousClose: 99, priorHigh: 100, volumeRatio: 1 }))
Object.assign(metrics[0], { close: 101, volumeRatio: 1.5 })
Object.assign(metrics[1], { close: 100, volumeRatio: 3 })
Object.assign(metrics[2], { close: 102, volumeRatio: 1.49 })
Object.assign(metrics[3], { close: 99, volumeRatio: 4 })

function measurements(rows: OpportunityMetric[] = metrics) {
  return { status: 'READY' as const, checked: 100, fetchedAt: new Date(afterClose).toISOString(), periods: {
    daily: { date: '2026-11-27', metrics: rows }, weekly: { date: '2026-11-27', metrics: rows },
  } }
}
function storage(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'memobot-firsatlar-'))
  const file = join(dir, 'report.sqlite')
  t.after(() => { if (existsSync(file)) unlinkSync(file); rmdirSync(dir) })
  return file
}

test('screens actual threshold boundaries, coalesces a refresh and reads the saved lists after restart', async t => {
  const file = storage(t)
  let calls = 0
  let now = afterClose
  const runtime = startOpportunities(async () => { calls++; return { list: catalog, raw: measurements() } }, file, () => now)
  assert.deepEqual(runtime.latest(), { status: 'EMPTY', report: null })
  assert.equal(calls, 0)
  const [one, two] = await Promise.all([runtime.refresh(), runtime.refresh()])
  assert.equal(one.status, 'READY')
  assert.deepEqual(one, two)
  assert.equal(calls, 1)
  for (const period of ['daily', 'weekly'] as const) {
    const result = one.report!.periods[period]
    assert.equal(result.covered, 100)
    assert.deepEqual(result.missing, [])
    assert.deepEqual(result.rows.map(r => [r.symbol, r.signals]), [
      [members[0], ['breakout', 'volume']], [members[1], ['volume']], [members[2], ['breakout']],
    ])
  }
  now = Date.parse('2026-11-30T14:00:00Z')
  const restarted = startOpportunities(async () => { throw new Error('GET must never scan') }, file, () => now)
  assert.deepEqual(restarted.latest(), one)
  now = Date.parse('2026-11-30T16:00:00Z')
  assert.equal(restarted.latest().status, 'STALE')
  assert.equal(restarted.latest().report?.periods.daily.date, '2026-11-27')
})

test('retains a complete saved scan on a partial retry or remote failure', async t => {
  const file = storage(t)
  const load = (rows: OpportunityMetric[]) => startOpportunities(async () => ({
    list: catalog, raw: measurements(rows),
  }), file, () => afterClose)
  const saved = await load(metrics).refresh()
  const partial = await load(metrics.slice(5)).refresh()
  assert.equal(partial.status, 'PARTIAL')
  assert.equal(partial.retained, true)
  assert.deepEqual(partial.report, saved.report)
  const unavailable = startOpportunities(async () => ({ list: catalog, raw: { status: 'RATE_LIMITED' } }), file, () => afterClose)
  assert.deepEqual(await unavailable.refresh(), { status: 'RATE_LIMITED', report: saved.report, retained: true })
})

test('a refresh started before the next close stays stale if it finishes after the cutoff', async t => {
  const now = Date.parse('2026-11-30T15:31:00Z')
  const file = storage(t)
  const raw = { ...measurements(), sampledAt: '2026-11-30T15:29:00Z', fetchedAt: new Date(now).toISOString() }
  const runtime = startOpportunities(async () => ({ list: catalog, raw }), file, () => now)
  const result = await runtime.refresh()
  assert.equal(result.status, 'STALE')
  assert.equal(runtime.latest().report?.sampledAt, '2026-11-30T15:29:00.000Z')
  assert.equal(runtime.latest().status, 'STALE')
})

test('distinguishes a real empty candidate list from missing or malformed observations', async t => {
  const file = storage(t)
  const raw = measurements(metrics.slice(3, 9))
  raw.periods.weekly.metrics = []
  const runtime = startOpportunities(async () => ({ list: catalog, raw }), file, () => afterClose)
  const initial = await runtime.refresh()
  assert.equal(initial.status, 'PARTIAL')
  assert.equal(initial.report?.periods.daily.covered, 6)
  assert.equal(initial.report?.periods.daily.rows.length, 0)
  assert.equal(initial.report?.periods.weekly.missing.length, 100)
  raw.periods.daily.metrics.push(raw.periods.daily.metrics[0])
  const invalid = await runtime.refresh()
  assert.equal(invalid.status, 'SCHEMA_ERROR')
  assert.deepEqual(invalid.report, initial.report)
  raw.periods.daily.metrics = []
  assert.equal((await runtime.refresh()).status, 'NO_DATA')
})
