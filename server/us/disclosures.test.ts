import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { startUsDisclosures, usDisclosureSchema } from './disclosures.ts'
import { secRecentDisclosures, startSec } from './sec.ts'

const cik = '0000320193'
const accession = '0000320193-26-000123'
const observedAt = '2026-12-04T15:05:02.000Z'
const recent = {
  accessionNumber: [accession, '0000320193-26-000124', '0000320193-26-000125'],
  form: ['8-K', '4', '10-Q'],
  filingDate: ['2026-12-04', '2026-12-04', '2026-12-05'],
  acceptanceDateTime: ['2026-12-04T08:00:00.000Z', '', ''],
  items: ['2.02, 4.02, 2.02, invalid', '', ''],
}

test('SEC disclosure parsing keeps selected forms and prioritizes important 8-K items', () => {
  const rows = secRecentDisclosures({ cik, filings: { recent } }, observedAt)
  assert.equal(rows?.length, 1)
  assert.deepEqual(rows?.[0].items, ['2.02', '4.02'])
  assert.equal(rows?.[0].important, true)
  assert.equal(rows?.[0].headline, 'Önceki finansallara güven bildirimi')
  assert.match(rows?.[0].url ?? '', /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\//)
})

test('scan context uses first local observation even when SEC filing metadata is older', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(usDisclosureSchema)
    const disclosures = startUsDisclosures(() => db, startSec(() => undefined))
    const filings = secRecentDisclosures({ cik, filings: { recent } }, observedAt)!
    const firstSeen = Date.parse('2026-12-04T15:05:10.000Z')
    disclosures.write(cik, { filings, observedAt }, firstSeen)
    assert.deepEqual(disclosures.view(cik, firstSeen - 1).filings, [])
    assert.equal(disclosures.view(cik, firstSeen).filings[0].seenAt, new Date(firstSeen).toISOString())
    disclosures.write(cik, { filings, observedAt: '2026-12-04T16:05:11.000Z' }, firstSeen + 3_601_000)
    assert.equal(disclosures.view(cik, firstSeen + 3_601_000).filings[0].seenAt, new Date(firstSeen).toISOString())
  } finally { db.close() }
})
