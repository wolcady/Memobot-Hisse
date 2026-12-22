import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareNewsOverlayToNoNews, type NewsOosObservation } from './no-news-oos.ts'

const day = (n: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + n * 86_400_000).toISOString()
const base: NewsOosObservation[] = [
  { candidateId: 'a', partition: 'locked-oos', decisionAt: day(0), outcomeAt: day(1), coverageComplete: true,
    state: 'veto', newsAvailableAt: day(0), forwardNetReturn: 0.05 },
  { candidateId: 'b', partition: 'locked-oos', decisionAt: day(0), outcomeAt: day(1), coverageComplete: true,
    state: 'veto', newsAvailableAt: day(0), forwardNetReturn: -0.03 },
  { candidateId: 'c', partition: 'locked-oos', decisionAt: day(0), outcomeAt: day(1), coverageComplete: true,
    state: 'pass', newsAvailableAt: day(0), forwardNetReturn: 0.02 },
  { candidateId: 'd', partition: 'locked-oos', decisionAt: day(0), outcomeAt: day(1), coverageComplete: true,
    state: 'no-news', forwardNetReturn: -0.01 },
]

test('compares paired news veto overlay with the same no-news candidate set', () => {
  const result = compareNewsOverlayToNoNews(base)
  assert.equal(result.control.candidates, 4)
  assert.equal(result.newsOverlay.vetoed, 2)
  assert.equal(result.falseVetoes, 1)
  assert.equal(result.lossesAvoided, 1)
  assert.equal(result.profitableOpportunities, 2)
  assert.equal(result.missedOpportunityRate, 0.5)
  assert.equal(result.vetoPrecision, 0.5)
  assert.ok(Math.abs(result.control.netReturn - 0.03) < 1e-12)
  assert.ok(Math.abs(result.newsOverlay.netReturn - 0.01) < 1e-12)
  assert.ok(Math.abs(result.incrementalNetReturn + 0.02) < 1e-12)
})

test('rejects non-OOS rows, incomplete coverage, duplicates, and leaked news timestamps', () => {
  assert.throws(() => compareNewsOverlayToNoNews([{ ...base[0], partition: 'train' } as never]), /non-comparable/)
  assert.throws(() => compareNewsOverlayToNoNews([{ ...base[0], coverageComplete: false } as never]), /non-comparable/)
  assert.throws(() => compareNewsOverlayToNoNews([base[0], base[0]]), /non-comparable/)
  assert.throws(() => compareNewsOverlayToNoNews([{ ...base[0], newsAvailableAt: day(1) }]), /available by/)
  assert.throws(() => compareNewsOverlayToNoNews([{ ...base[3], newsAvailableAt: day(0) }]), /no-news row/)
})

test('uses null rates when the relevant denominator is zero', () => {
  const result = compareNewsOverlayToNoNews([{ ...base[0], forwardNetReturn: 0 }])
  assert.equal(result.missedOpportunityRate, null)
  assert.equal(result.vetoPrecision, 0)
})
