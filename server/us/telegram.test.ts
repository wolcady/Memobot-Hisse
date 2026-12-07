import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { UsScanReport } from '../../shared/us-market.ts'
import { startUsNotices, usNoticeSchema } from './telegram.ts'

test('Tekrarlanan sinyal tek Telegram kuyruğu oluşturur ve belirsiz gönderim tekrarlanmaz', async () => {
  const database = new DatabaseSync(':memory:')
  database.exec(usNoticeSchema)
  try {
    let attempts = 0
    const notices = startUsNotices(() => database, {
      target: () => 'test-chat',
      send: async () => 'sent',
      notify: async text => {
        attempts++
        assert.match(text, /ACME/)
        assert.match(text, /örnek yetersiz/)
        return { uncertain: true, retryAfterMs: 0 }
      },
    })
    assert.equal(notices.save({ signals: true, paper: false, options: false }), true)
    const at = '2025-11-28T15:30:00Z'
    const report: UsScanReport = {
      id: 'first', at, marketBarEnd: at, policyVersion: 'p1', eligible: 1,
      settings: { feed: 'iex', maxSymbols: 1, strategies: ['EMA_V2'], automatic: false },
      results: [{
        symbol: 'ACME', exchange: 'NYSE', barEnd: at, regime: 'NÖTR', support: 9, resistance: 14,
        signals: [{ strategy: 'EMA_V2', version: 'v2', direction: 'AL', score: 75, reason: 'Kapanış teyidi', entry: 10, stop: 9, target: 14 }],
      }],
    }
    notices.signals(report, [])
    notices.signals({ ...report, id: 'second' }, [])
    const noHistory = async () => { throw new Error('No test history') }
    await notices.send(noHistory, new AbortController().signal)
    await notices.send(noHistory, new AbortController().signal)
    assert.equal(attempts, 1)
    assert.deepEqual(notices.view().records.map(row => row.state), ['Teslim belirsiz'])
  } finally {
    database.close()
  }
})

test('Telegram eski kapanışı atlar ve gönderim hatasında belirsiz teslimi tekrar etmez', async () => {
  const database = new DatabaseSync(':memory:')
  database.exec(usNoticeSchema)
  try {
    let attempts = 0
    const notices = startUsNotices(() => database, {
      target: () => 'test-chat', send: async () => 'sent',
      notify: async () => { attempts++; throw new Error('Network interrupted') },
    })
    notices.save({ signals: true, paper: false, options: false })
    const at = '2025-11-28T15:30:00Z'
    const report: UsScanReport = {
      id: 'test', at, marketBarEnd: at, policyVersion: 'p1', eligible: 1,
      settings: { feed: 'iex', maxSymbols: 1, strategies: ['EMA_V2'], automatic: false },
      results: [{ symbol: 'ACME', exchange: 'NYSE', barEnd: at, regime: 'NÖTR', support: 9, resistance: 14,
        signals: [{ strategy: 'EMA_V2', version: 'v2', direction: 'AL', score: 75, reason: 'Teyit', entry: 10, stop: 9, target: 14 }] }],
    }
    notices.signals({ ...report, marketBarEnd: '2025-11-28T15:45:00Z' }, [])
    assert.equal(notices.view().records.length, 0)
    notices.signals(report, [])
    const noHistory = async () => { throw new Error('No test history') }
    await notices.send(noHistory, new AbortController().signal)
    await notices.send(noHistory, new AbortController().signal)
    assert.equal(attempts, 1)
    assert.equal(notices.view().records[0].state, 'Teslim belirsiz')
  } finally { database.close() }
})
