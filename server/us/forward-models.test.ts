import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UsForwardCohort, UsForwardRecord } from '../../shared/us-market.ts'
import { assessUsForwardModel, fitUsForwardModel, forwardModelExamples } from './forward-models.ts'

const cohort = {
  strategy: 'ALPHA_V2', strategyVersion: 'alpha', decisionVersion: 'decision', policyVersion: 'policy',
  ruleVersion: 'forward', feed: 'iex',
} satisfies UsForwardCohort
const freezeAt = Date.parse('2026-12-06T18:00:00.000Z')

function decision(session: string, index: number, score: number, netR: number): UsForwardRecord {
  const { ruleVersion, ...identity } = cohort
  const id = session + '/' + index
  const status = netR > 0 ? 'TARGET' : 'STOP'
  const publishedAt = session + 'T15:10:00.000Z'
  const entryAt = session + 'T15:15:00.000Z'
  const exitAt = session + 'T15:30:00.000Z'
  const outcomeObservedAt = session + 'T15:31:00.000Z'
  return {
    ...identity, id, symbol: 'ABC', exchange: 'NYSE', scanId: id, session, score, status, publishedAt,
    entry: 100, stop: 99, target: 102, firstBar: Date.parse(entryAt),
    regular: { open: Date.parse(session + 'T14:30:00Z'), close: Date.parse(session + 'T21:00:00Z') },
    coverage: 'TIMELY', resolvedAt: outcomeObservedAt,
    rule: { version: ruleVersion, commissionBps: 2, slippageBps: 5, maxHoldBars: 12 },
    outcome: { id, symbol: 'ABC', session, at: publishedAt, strategy: cohort.strategy, version: cohort.strategyVersion,
      status, entryAt, exitAt, outcomeObservedAt, fillEntry: 100, fillExit: netR > 0 ? 102 : 99,
      netPercent: netR, netR, benchmarkPercent: null, ambiguous: false, detail: '' },
  }
}

const dates = ['11-02', '11-03', '11-04', '11-05', '11-06', '11-09', '11-10', '11-11', '11-12', '11-13']
const training = dates.flatMap(date => [decision('2026-' + date, 0, 65, -1), decision('2026-' + date, 1, 85, 1.8),
  decision('2026-' + date, 2, 85, 1.8)])

test('freeze rejects insufficient history and observations that arrived after the cutoff', () => {
  const unresolved = { ...training[0], resolvedAt: '2026-12-06T18:01:00.000Z' }
  assert.throws(() => fitUsForwardModel(cohort, [unresolved, ...training.slice(1)], freezeAt), /30/)
  assert.equal(forwardModelExamples([{ ...training[0], coverage: 'LATE' }], freezeAt).length, 0)
  const model = fitUsForwardModel(cohort, training, freezeAt)
  assert.equal(model.evaluateFrom, '2026-12-07')
  assert.equal(model.trainingSessions, 10)
  assert.equal(model.buckets[1].probability, model.baselineProbability)
  assert.ok(model.buckets[0].shadowPoints < 0)
  assert.ok(model.buckets[2].shadowPoints > 0)
})

test('held-out evaluation counts future sessions only and waits for the fixed window', () => {
  const model = fitUsForwardModel(cohort, training, freezeAt)
  const future = ['12-07', '12-08', '12-09', '12-10', '12-11', '12-14', '12-15', '12-16', '12-17', '12-18'].flatMap(date =>
    [decision('2026-' + date, 0, 65, -1), decision('2026-' + date, 1, 85, 1.8), decision('2026-' + date, 2, 85, 1.8)])
  const mixed = [...training, ...future, { ...future[0], resolvedAt: '2027-02-22T15:30:00.000Z' }]
  const partial = assessUsForwardModel(model, mixed, Date.parse('2026-12-12T18:00:00.000Z'))
  assert.equal(partial.state, 'COLLECTING')
  assert.equal(partial.sample, 15)
  const completed = assessUsForwardModel(model, mixed, Date.parse('2027-02-22T18:00:00.000Z'))
  assert.equal(completed.sample, 30)
  assert.equal(completed.sessions, 10)
  assert.equal(completed.state, 'IMPROVED')
  assert.ok(completed.pairedSessionGain! > 0)
})

test('model fitting rejects duplicated, old or cross-cohort evidence', () => {
  assert.throws(() => fitUsForwardModel(cohort, [...training.slice(0, 29), training[0]], freezeAt), /30/)
  assert.throws(() => fitUsForwardModel(cohort, [{ ...training[0], feed: 'sip' }, ...training.slice(1)], freezeAt), /30/)
  assert.throws(() => fitUsForwardModel(cohort, [decision('2026-08-01', 0, 65, -1), ...training.slice(1)], freezeAt), /30/)
  const model = fitUsForwardModel(cohort, training, freezeAt)
  const next = decision('2026-12-07', 0, 85, 1)
  const now = Date.parse('2026-12-08T18:00:00Z')
  assert.equal(assessUsForwardModel(model, [next, next], now).sample, 0)
  assert.equal(assessUsForwardModel(model, [{ ...next, feed: 'sip' }], now).sample, 0)
  assert.equal(assessUsForwardModel(model, [next], now).sample, 1)
})
