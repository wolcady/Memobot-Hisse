import assert from 'node:assert/strict'
import test from 'node:test'
import type { MonitorCandidate, MonitorReport, SignalStrategy } from '../../shared/monitor.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { recommendationMemory } from './recommendation-memory.ts'

function candidate(symbol: string, day: string, strategy?: SignalStrategy): MonitorCandidate {
  const publishedAt = day + 'T09:00:00Z'
  return {
    symbol, name: symbol, publishedAt, signal_id: day + '/' + symbol, primaryStrategy: strategy,
    combinedScore: 75, fundamentalScore: 75, technicalScore: 75, fundamentalQuarter: '2026/09',
    price: 100, priceAt: publishedAt, reasons: [], entry: 100, stop: 95, target: 110,
  }
}

function journal(value: MonitorCandidate, status: SignalJournalRow['status'] = 'CANDIDATE'): SignalJournalRow {
  return {
    signal_id: value.signal_id!, day: value.publishedAt.slice(0, 10), candidate: value,
    primaryStrategy: value.primaryStrategy ?? null, supportingStrategies: [], legacyStrategyLabels: [],
    status, outcome: null, trade: null,
  }
}

function report(at: string, entries: MonitorCandidate[], exits: MonitorReport['exits'] = [], active = entries): MonitorReport {
  return {
    id: at, kind: 'OPPORTUNITY', sessionDate: at.slice(0, 10), publishedAt: at, dataAt: null,
    coverage: { total: 2, technical: 2, fundamentals: 2, evaluated: 2, missing: [] },
    entries, exits, candidates: active, activeCount: active.length, outcomes: [],
  }
}

const strategy = (id: string, closedAt: string): SignalStrategy =>
  ({ strategy_id: id, strategy_version: 'bist-swing-1', timeframe: '1d', candleClosedAt: closedAt })
const remove = (value: MonitorCandidate, at: string) => ({ symbol: value.symbol, name: value.name, reason: 'Puan düştü', at })

test('same signal hides duplicates while preserving a removal and return', () => {
  const early = candidate('GARAN', '2026-12-01')
  const laterRetest = { ...early, entry: 104 }
  const removalAt = '2026-12-01T09:15:00Z'
  const returnAt = '2026-12-01T09:30:00Z'
  const result = recommendationMemory([journal(early)], [
    report(early.publishedAt, [early]), report(removalAt, [], [remove(early, removalAt)]),
    report(returnAt, [laterRetest]), report('2026-12-01T10:00:00Z', [laterRetest]),
  ], [laterRetest])
  assert.equal(result.length, 1)
  assert.equal(result[0].entry, early.entry)
  assert.equal(result[0].listed, true)
  assert.deepEqual(result[0].events.map(({ type }) => type), ['EXIT', 'RETURN'])
})

test('reentries link the preceding decision, and newly available closing evidence identifies a fresh setup', () => {
  const first = candidate('ENERY', '2026-12-01', strategy('S04', '2026-11-30T15:00:00Z'))
  const repeat = candidate('ENERY', '2026-12-02', first.primaryStrategy)
  const fresh = candidate('ENERY', '2026-12-03', strategy('S04', '2026-12-02T15:00:00Z'))
  const exitAt = '2026-12-01T12:00:00Z'
  const rows = recommendationMemory([journal(first, 'NO_TRIGGER'), journal(repeat, 'OPEN'), journal(fresh)], [
    report(first.publishedAt, [first]), report(exitAt, [], [remove(first, exitAt)]),
    report(repeat.publishedAt, [repeat]), report(fresh.publishedAt, [fresh]),
  ], [fresh])
  assert.deepEqual(rows.map(row => row.kind), ['NEW_SETUP', 'REENTRY', 'FIRST'])
  assert.equal(rows[1].previous?.status, 'NO_TRIGGER')
  assert.equal(rows[1].previous?.exit?.reason, 'Puan düştü')
  assert.equal(rows[1].tracking, true)
  assert.equal(rows[1].listed, false)
  assert.ok(rows[0].newEvidence[0].endsWith('yeni kapanış tetiği'))
})

