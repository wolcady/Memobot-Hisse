import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertV5CombinedReportUnmodified, assertGmailMailboxEligible, assertGmailMessageCompatible,
  assertDeliveryHistoryIdempotent, assertArchiveRetainsOneRowPerDay,
  assertUsOnlyHolidayConsistent, assertOrderScopeDisclosed, assertFrozenFixtureUnchanged,
  buildGmailCompatibilitySnapshot, reportAttachmentNames, expectedMessageId, expectedSubject,
  reportDigest, v5CombinedReportType, v5CombinedSchemaVersion, gmailImapHost, localOrderWindow,
  jsonAttachmentContentType, markdownAttachmentContentType,
  type GmailReportMessage, type DailyDeliveryHistory, type ArchiveRow,
  type UsHolidayDeclaration, type OrderScopeDisclosure, type SessionCoverage,
  type GmailCompatibilitySnapshotInput,
} from '../../shared/gmail-compatibility-contract.ts'

const DAY = '2026-12-24'

function coverage(overrides: Partial<SessionCoverage> = {}): SessionCoverage {
  return { status: 'FULL', totalSessions: 1, missingSessions: 0, reason: null, ...overrides }
}

function gmailMessage(day = DAY): GmailReportMessage {
  const names = reportAttachmentNames(day)
  return {
    subject: expectedSubject(day),
    messageId: expectedMessageId(day),
    attachments: [
      { filename: names.json, contentType: jsonAttachmentContentType },
      { filename: names.markdown, contentType: markdownAttachmentContentType },
    ],
  }
}

// --- V5 birleşik rapor kimliği (schema 3) ---------------------------------------------------

test('assertV5CombinedReportUnmodified accepts the exact V5 combined identity', () => {
  assert.equal(v5CombinedReportType, 'memobot_bist_us_daily_v1')
  assert.equal(v5CombinedSchemaVersion, 3)
  assert.doesNotThrow(() => assertV5CombinedReportUnmodified({
    report_type: v5CombinedReportType, schema_version: v5CombinedSchemaVersion, BIST: {}, US: {},
  }))
})

test('assertV5CombinedReportUnmodified rejects a changed report_type', () => {
  assert.throws(
    () => assertV5CombinedReportUnmodified({ report_type: 'memobot_bist_daily_v1', schema_version: 3 }),
    /combined report_type changed/,
  )
})

test('assertV5CombinedReportUnmodified rejects a changed schema_version', () => {
  assert.throws(
    () => assertV5CombinedReportUnmodified({ report_type: v5CombinedReportType, schema_version: 2 }),
    /combined schema_version changed/,
  )
})

// --- Gmail posta kutusu ---------------------------------------------------------------------

test('assertGmailMailboxEligible accepts the imap.gmail.com host with a gmail.com user', () => {
  assert.equal(gmailImapHost, 'imap.gmail.com')
  assert.doesNotThrow(() => assertGmailMailboxEligible({ host: 'imap.gmail.com', user: 'owner@gmail.com' }))
  assert.doesNotThrow(() => assertGmailMailboxEligible({ host: 'IMAP.Gmail.COM', user: 'Owner.Name@Gmail.com' }))
})

test('assertGmailMailboxEligible rejects a non-Gmail host', () => {
  assert.throws(() => assertGmailMailboxEligible({ host: 'imap.example.com', user: 'owner@gmail.com' }), /requires imap.gmail.com/)
})

test('assertGmailMailboxEligible rejects a non-gmail.com user', () => {
  assert.throws(() => assertGmailMailboxEligible({ host: gmailImapHost, user: 'owner@example.com' }), /requires a gmail.com mailbox/)
})

// --- Gmail mesaj uyumluluğu -------------------------------------------------------------------

test('assertGmailMessageCompatible accepts the exact V5 message contract', () => {
  assert.doesNotThrow(() => assertGmailMessageCompatible(gmailMessage(), DAY))
})

test('assertGmailMessageCompatible builds the same deterministic messageId for the same day', () => {
  assert.equal(expectedMessageId(DAY), expectedMessageId(DAY))
  assert.equal(expectedMessageId(DAY), '<memobot-hisse-2026-12-24@memobot.local>')
  assert.notEqual(expectedMessageId(DAY), expectedMessageId('2026-12-25'))
})

test('assertGmailMessageCompatible rejects a non-deterministic messageId', () => {
  const message = { ...gmailMessage(), messageId: '<memobot-hisse-2026-12-24-retry@memobot.local>' }
  assert.throws(() => assertGmailMessageCompatible(message, DAY), /messageId must be deterministic/)
})

test('assertGmailMessageCompatible rejects a changed subject', () => {
  const message = { ...gmailMessage(), subject: 'MemoBot Hisse Raporu' }
  assert.throws(() => assertGmailMessageCompatible(message, DAY), /subject changed/)
})

test('assertGmailMessageCompatible rejects a third attachment', () => {
  const message = gmailMessage()
  message.attachments.push({ filename: 'extra.csv', contentType: 'text/csv' })
  assert.throws(() => assertGmailMessageCompatible(message, DAY), /exactly 2 attachments, got 3/)
})

test('assertGmailMessageCompatible rejects a renamed json attachment', () => {
  const message = gmailMessage()
  message.attachments[0].filename = 'report.json'
  assert.throws(() => assertGmailMessageCompatible(message, DAY), /missing attachment memobot_hisse_gunluk_2026-12-24\.json/)
})

test('assertGmailMessageCompatible rejects a changed markdown contentType', () => {
  const message = gmailMessage()
  message.attachments[1].contentType = 'text/plain'
  assert.throws(() => assertGmailMessageCompatible(message, DAY), /markdown attachment contentType changed/)
})

// --- V6-XPH-0004 senaryo 4: aynı gün tekrar gönderim idempotency -----------------------------

test('assertDeliveryHistoryIdempotent accepts the normal PENDING -> SENDING -> SENT path', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
      { attempt: 2, observedAt: '2026-12-24T18:30:05Z', state: 'SENDING' },
      { attempt: 3, observedAt: '2026-12-24T18:30:12Z', state: 'SENT' },
    ],
  }
  assert.doesNotThrow(() => assertDeliveryHistoryIdempotent(history))
})

test('assertDeliveryHistoryIdempotent accepts WAITING -> PENDING -> SENDING -> SENT (US close awaited)', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:10:00Z', state: 'WAITING' },
      { attempt: 2, observedAt: '2026-12-24T23:05:00Z', state: 'PENDING' },
      { attempt: 3, observedAt: '2026-12-24T23:05:04Z', state: 'SENDING' },
      { attempt: 4, observedAt: '2026-12-24T23:05:09Z', state: 'SENT' },
    ],
  }
  assert.doesNotThrow(() => assertDeliveryHistoryIdempotent(history))
})

test('assertDeliveryHistoryIdempotent accepts a RETRY after a failed send, then SENT', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
      { attempt: 2, observedAt: '2026-12-24T18:30:05Z', state: 'SENDING' },
      { attempt: 3, observedAt: '2026-12-24T18:32:00Z', state: 'RETRY' },
      { attempt: 4, observedAt: '2026-12-24T18:37:00Z', state: 'SENDING' },
      { attempt: 5, observedAt: '2026-12-24T18:37:08Z', state: 'SENT' },
    ],
  }
  assert.doesNotThrow(() => assertDeliveryHistoryIdempotent(history))
})

test('assertDeliveryHistoryIdempotent rejects a same-day resend after SENT', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
      { attempt: 2, observedAt: '2026-12-24T18:30:05Z', state: 'SENDING' },
      { attempt: 3, observedAt: '2026-12-24T18:30:12Z', state: 'SENT' },
      { attempt: 4, observedAt: '2026-12-24T19:00:00Z', state: 'SENDING' },
    ],
  }
  assert.throws(() => assertDeliveryHistoryIdempotent(history), /same-day resend blocked: no attempt may follow SENT/)
})

test('assertDeliveryHistoryIdempotent rejects re-entering PENDING after SENT', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
      { attempt: 2, observedAt: '2026-12-24T18:30:12Z', state: 'SENT' },
      { attempt: 3, observedAt: '2026-12-24T19:00:00Z', state: 'PENDING' },
    ],
  }
  assert.throws(() => assertDeliveryHistoryIdempotent(history), /no attempt may follow SENT/)
})

test('assertDeliveryHistoryIdempotent rejects claiming SENDING directly from WAITING', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:10:00Z', state: 'WAITING' },
      { attempt: 2, observedAt: '2026-12-24T18:11:00Z', state: 'SENDING' },
    ],
  }
  assert.throws(() => assertDeliveryHistoryIdempotent(history), /SENDING may only be claimed from PENDING or RETRY, not WAITING/)
})

test('assertDeliveryHistoryIdempotent rejects a history that begins in SENDING', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [{ attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'SENDING' }],
  }
  assert.throws(() => assertDeliveryHistoryIdempotent(history), /cannot begin in SENDING/)
})

test('assertDeliveryHistoryIdempotent rejects out-of-order attempt numbers', () => {
  const history: DailyDeliveryHistory = {
    day: DAY,
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
      { attempt: 3, observedAt: '2026-12-24T18:30:05Z', state: 'SENDING' },
    ],
  }
  assert.throws(() => assertDeliveryHistoryIdempotent(history), /strictly increasing/)
})

test('assertDeliveryHistoryIdempotent rejects an empty history', () => {
  assert.throws(() => assertDeliveryHistoryIdempotent({ day: DAY, attempts: [] }), /requires at least one attempt/)
})

// --- Arşiv -------------------------------------------------------------------------------------

test('assertArchiveRetainsOneRowPerDay accepts one row per day', () => {
  const rows: ArchiveRow[] = [
    { day: '2026-12-23', reportDigest: reportDigest('a') },
    { day: '2026-12-24', reportDigest: reportDigest('b') },
  ]
  assert.doesNotThrow(() => assertArchiveRetainsOneRowPerDay(rows))
})

test('assertArchiveRetainsOneRowPerDay rejects a second row for the same day (INSERT OR IGNORE)', () => {
  const rows: ArchiveRow[] = [
    { day: DAY, reportDigest: reportDigest('a') },
    { day: DAY, reportDigest: reportDigest('b') },
  ]
  assert.throws(() => assertArchiveRetainsOneRowPerDay(rows), /archive already holds a row for 2026-12-24/)
})

test('assertArchiveRetainsOneRowPerDay rejects a row with no digest', () => {
  assert.throws(() => assertArchiveRetainsOneRowPerDay([{ day: DAY, reportDigest: '  ' }]), /requires a reportDigest/)
})

// --- V6-XPH-0004 senaryo 1: US-only holiday ---------------------------------------------------

function usHoliday(overrides: Partial<UsHolidayDeclaration> = {}): UsHolidayDeclaration {
  return {
    bistCoverage: coverage({ status: 'FULL' }),
    usCoverage: coverage({ status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: 'Christmas Day' }),
    usSectionState: 'HOLIDAY',
    usTradeRecordCount: 0,
    ...overrides,
  }
}

test('assertUsOnlyHolidayConsistent accepts a BIST session open while the US is on holiday', () => {
  assert.doesNotThrow(() => assertUsOnlyHolidayConsistent(usHoliday()))
})

test('assertUsOnlyHolidayConsistent accepts a partial BIST session with a US holiday', () => {
  const declaration = usHoliday({ bistCoverage: coverage({ status: 'PARTIAL', missingSessions: 1, reason: 'half day' }) })
  assert.doesNotThrow(() => assertUsOnlyHolidayConsistent(declaration))
})

test('assertUsOnlyHolidayConsistent rejects a US holiday silently downgraded to UNAVAILABLE', () => {
  assert.throws(
    () => assertUsOnlyHolidayConsistent(usHoliday({ usSectionState: 'UNAVAILABLE' })),
    /US holiday must be declared as HOLIDAY in the combined report, not UNAVAILABLE/,
  )
})

test('assertUsOnlyHolidayConsistent rejects trade records on a US holiday (missing is never zero-success)', () => {
  assert.throws(
    () => assertUsOnlyHolidayConsistent(usHoliday({ usTradeRecordCount: 3 })),
    /a US holiday session can never carry trade records/,
  )
})

test('assertUsOnlyHolidayConsistent rejects a US holiday with no declared reason', () => {
  const declaration = usHoliday({ usCoverage: coverage({ status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: null }) })
  assert.throws(() => assertUsOnlyHolidayConsistent(declaration), /requires its reason/)
})

test('assertUsOnlyHolidayConsistent rejects a US-only holiday claim when BIST coverage is UNKNOWN', () => {
  const declaration = usHoliday({ bistCoverage: coverage({ status: 'UNKNOWN', totalSessions: null, missingSessions: null }) })
  assert.throws(() => assertUsOnlyHolidayConsistent(declaration), /requires a declared BIST session, not UNKNOWN/)
})

test('assertUsOnlyHolidayConsistent allows a both-markets holiday (not a US-only holiday)', () => {
  const declaration = usHoliday({ bistCoverage: coverage({ status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: 'resmi tatil' }) })
  assert.doesNotThrow(() => assertUsOnlyHolidayConsistent(declaration))
})

test('assertUsOnlyHolidayConsistent ignores non-holiday US coverage', () => {
  const declaration = usHoliday({ usCoverage: coverage({ status: 'FULL' }), usSectionState: 'OK', usTradeRecordCount: 12 })
  assert.doesNotThrow(() => assertUsOnlyHolidayConsistent(declaration))
})

// --- V6-XPH-0004 senaryo 2: >50 orders ----------------------------------------------------------

function orderScope(overrides: Partial<OrderScopeDisclosure> = {}): OrderScopeDisclosure {
  return { localOrderCount: 12, includedOrderCount: 12, scopeNote: null, returnScope: 'GROSS_ONLY', ...overrides }
}

test('assertOrderScopeDisclosed accepts a full scope below the 50-order window', () => {
  assert.equal(localOrderWindow, 50)
  assert.doesNotThrow(() => assertOrderScopeDisclosed(orderScope()))
})

test('assertOrderScopeDisclosed accepts exactly 50 orders with no truncation note', () => {
  assert.doesNotThrow(() => assertOrderScopeDisclosed(orderScope({ localOrderCount: 50, includedOrderCount: 50 })))
})

test('assertOrderScopeDisclosed accepts a truncated >50 scope that declares its note', () => {
  const disclosure = orderScope({
    localOrderCount: 137,
    includedOrderCount: 50,
    scopeNote: 'latest 50 local orders; gross USD, not net account PnL',
  })
  assert.doesNotThrow(() => assertOrderScopeDisclosed(disclosure))
})

test('assertOrderScopeDisclosed rejects a truncated >50 scope with no declared note', () => {
  const disclosure = orderScope({ localOrderCount: 137, includedOrderCount: 50, scopeNote: null })
  assert.throws(() => assertOrderScopeDisclosed(disclosure), /truncated order scope \(137 > 50\) must declare its scopeNote/)
})

test('assertOrderScopeDisclosed rejects a >50 scope that silently claims full coverage', () => {
  const disclosure = orderScope({ localOrderCount: 137, includedOrderCount: 137, scopeNote: 'all orders' })
  assert.throws(() => assertOrderScopeDisclosed(disclosure), /can never exceed the 50-order window/)
})

test('assertOrderScopeDisclosed rejects includedOrderCount above localOrderCount', () => {
  assert.throws(() => assertOrderScopeDisclosed(orderScope({ localOrderCount: 10, includedOrderCount: 11 })), /can never exceed localOrderCount/)
})

test('assertOrderScopeDisclosed rejects a NET return scope for the local PAPER order window', () => {
  assert.throws(() => assertOrderScopeDisclosed(orderScope({ returnScope: 'NET' })), /gross USD, never net account PnL/)
})

// --- V6-XPH-0004 senaryo 3: frozen historical fixture -------------------------------------------

test('assertFrozenFixtureUnchanged accepts a byte-identical frozen historical fixture', () => {
  const frozen = JSON.stringify({
    report_type: v5CombinedReportType, schema_version: v5CombinedSchemaVersion,
    day: '2026-11-28', timezone: 'Europe/Istanbul',
    BIST: { report_type: 'memobot_bist_daily_v1', schema_version: 2, day: '2026-11-28' },
    US: { day: '2026-11-28', state: 'HOLIDAY' },
    OPTIONS: { day: '2026-11-28', state: 'HOLIDAY', currency: 'USD' },
  }, null, 2)
  assert.doesNotThrow(() => assertFrozenFixtureUnchanged(frozen, frozen))
})

test('assertFrozenFixtureUnchanged rejects any drift from the frozen fixture', () => {
  const frozen = JSON.stringify({ report_type: v5CombinedReportType, schema_version: 3, day: '2026-11-28' }, null, 2)
  const produced = JSON.stringify({ report_type: v5CombinedReportType, schema_version: 3, day: '2026-11-29' }, null, 2)
  assert.throws(() => assertFrozenFixtureUnchanged(frozen, produced), /frozen historical fixture digest mismatch/)
})

test('reportDigest is deterministic and differs on any byte change', () => {
  assert.equal(reportDigest('abc'), reportDigest('abc'))
  assert.notEqual(reportDigest('abc'), reportDigest('abd'))
  assert.match(reportDigest('abc'), /^[0-9a-f]{64}$/)
})

// --- Snapshot ------------------------------------------------------------------------------------

function baseInput(overrides: Partial<GmailCompatibilitySnapshotInput> = {}): GmailCompatibilitySnapshotInput {
  return {
    day: DAY,
    mailbox: { host: gmailImapHost, user: 'owner@gmail.com' },
    message: gmailMessage(),
    combinedReport: { report_type: v5CombinedReportType, schema_version: v5CombinedSchemaVersion, BIST: {}, US: {} },
    delivery: {
      day: DAY,
      attempts: [
        { attempt: 1, observedAt: '2026-12-24T18:30:00Z', state: 'PENDING' },
        { attempt: 2, observedAt: '2026-12-24T18:30:05Z', state: 'SENDING' },
        { attempt: 3, observedAt: '2026-12-24T18:30:12Z', state: 'SENT' },
      ],
    },
    archive: [{ day: DAY, reportDigest: reportDigest('report') }],
    usHoliday: usHoliday(),
    orderScope: orderScope(),
    ...overrides,
  }
}

test('buildGmailCompatibilitySnapshot builds a valid snapshot and never sends mail', () => {
  const snap = buildGmailCompatibilitySnapshot(baseInput())
  assert.equal(snap.actualMailSent, false)
  assert.equal(snap.day, DAY)
})

test('buildGmailCompatibilitySnapshot ignores a caller attempt to set actualMailSent', () => {
  const snap = buildGmailCompatibilitySnapshot({ ...baseInput(), actualMailSent: true } as never)
  assert.equal(snap.actualMailSent, false)
})

test('buildGmailCompatibilitySnapshot rejects a delivery history for a different day', () => {
  const input = baseInput({ delivery: { day: '2026-12-23', attempts: [{ attempt: 1, observedAt: '2026-12-23T18:00:00Z', state: 'PENDING' }] } })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /delivery history day must match/)
})

test('buildGmailCompatibilitySnapshot propagates the same-day resend rule', () => {
  const input = baseInput()
  input.delivery.attempts.push({ attempt: 4, observedAt: '2026-12-24T19:00:00Z', state: 'SENDING' })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /same-day resend blocked/)
})

test('buildGmailCompatibilitySnapshot propagates the Gmail mailbox gate', () => {
  const input = baseInput({ mailbox: { host: 'imap.example.com', user: 'owner@gmail.com' } })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /requires imap.gmail.com/)
})

test('buildGmailCompatibilitySnapshot propagates the V5 combined identity rule', () => {
  const input = baseInput({ combinedReport: { report_type: v5CombinedReportType, schema_version: 4 } })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /combined schema_version changed/)
})

test('buildGmailCompatibilitySnapshot propagates the US-only holiday rule', () => {
  const input = baseInput({ usHoliday: usHoliday({ usTradeRecordCount: 2 }) })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /can never carry trade records/)
})

test('buildGmailCompatibilitySnapshot propagates the >50 order scope rule', () => {
  const input = baseInput({ orderScope: orderScope({ localOrderCount: 99, includedOrderCount: 50, scopeNote: null }) })
  assert.throws(() => buildGmailCompatibilitySnapshot(input), /must declare its scopeNote/)
})

test('buildGmailCompatibilitySnapshot accepts the full synthetic V6-XPH-0004 scenario set in one snapshot', () => {
  const input = baseInput({
    usHoliday: usHoliday(),
    orderScope: orderScope({
      localOrderCount: 137,
      includedOrderCount: 50,
      scopeNote: 'latest 50 local orders; gross USD, not net account PnL',
    }),
  })
  const snap = buildGmailCompatibilitySnapshot(input)
  assert.equal(snap.usHoliday.usSectionState, 'HOLIDAY')
  assert.equal(snap.orderScope.includedOrderCount, 50)
  assert.equal(snap.delivery.attempts.at(-1)?.state, 'SENT')
  assert.equal(snap.archive.length, 1)
  assert.equal(snap.actualMailSent, false)
})

test('buildGmailCompatibilitySnapshot returns a deep copy (mutating input after build does not affect the result)', () => {
  const input = baseInput()
  const snap = buildGmailCompatibilitySnapshot(input)
  input.message.attachments[0].filename = 'mutated.json'
  input.delivery.attempts[0].state = 'RETRY'
  input.archive[0].day = '1999-01-01'
  input.usHoliday.usCoverage.status = 'FULL'
  assert.equal(snap.message.attachments[0].filename, reportAttachmentNames(DAY).json)
  assert.equal(snap.delivery.attempts[0].state, 'PENDING')
  assert.equal(snap.archive[0].day, DAY)
  assert.equal(snap.usHoliday.usCoverage.status, 'HOLIDAY')
})
