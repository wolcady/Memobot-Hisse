import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOptionCalendar } from './option-events.ts'
import { assessEventIvRisk } from './event-iv-risk.ts'

const now = Date.parse('2025-11-24T15:32:00.000Z')
const clean = parseOptionCalendar([], [], now)

test('earnings on or before expiry is surfaced as event risk without inferring event time', () => {
  const before = parseOptionCalendar([{ symbol: 'ACME', date: '2025-11-25' }], [], now)
  const onExpiry = parseOptionCalendar([{ symbol: 'ACME', date: '2025-11-26' }], [], now)
  for (const calendar of [before, onExpiry]) {
    const result = assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-26', calendar,
      ivCrushRisk: 'NOT_ELEVATED', now })
    assert.equal(result.earningsExposure, 'EVENT_BEFORE_OR_ON_EXPIRY')
    assert.equal(result.status, 'RISK_PRESENT')
    assert.equal(result.clearanceAllowed, false)
  }
})

test('calendar horizon shorter than option expiry remains unknown even when no event was returned', () => {
  const result = assessEventIvRisk({ symbol: 'ACME', expiry: '2025-12-19', calendar: clean,
    ivCrushRisk: 'NOT_ELEVATED', now })
  assert.equal(result.earningsExposure, 'UNKNOWN')
  assert.equal(result.status, 'UNKNOWN')
  assert.deepEqual(result.reasons, ['TAKVİM_KAPSAMI_VADEYE_YETMİYOR'])
})

test('a covered window with no matching event is only an unflagged window; unknown IV history stays unknown', () => {
  const result = assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-26', calendar: clean,
    ivCrushRisk: 'NOT_ELEVATED', now })
  assert.equal(result.earningsExposure, 'NO_MATCHING_EVENT_IN_COVERED_WINDOW')
  assert.equal(result.status, 'NO_FLAG_IN_COVERED_WINDOW')
  const unknownIv = assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-26', calendar: clean,
    ivCrushRisk: 'UNKNOWN', now })
  assert.equal(unknownIv.status, 'UNKNOWN')
})

test('elevated crush risk and stale calendars remain visible; invalid and expired inputs fail closed', () => {
  assert.equal(assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-26', calendar: clean,
    ivCrushRisk: 'ELEVATED', now }).status, 'RISK_PRESENT')
  assert.equal(assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-26', calendar: clean,
    ivCrushRisk: 'NOT_ELEVATED', now: now + 2 * 3600000 + 1 }).status, 'UNKNOWN')
  assert.throws(() => assessEventIvRisk({ symbol: 'ACME', expiry: '2025-11-23', calendar: clean,
    ivCrushRisk: 'UNKNOWN', now }))
  assert.throws(() => assessEventIvRisk({ symbol: 'bad symbol', expiry: '2025-11-26', calendar: clean,
    ivCrushRisk: 'UNKNOWN', now }))
})
