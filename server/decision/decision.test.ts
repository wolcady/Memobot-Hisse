import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecisionFrame } from '../../shared/bist.ts'
import type { DecisionBulletins } from '../../shared/bulletins.ts'
import { marketSnapshot } from '../bist/decision-market.ts'
import { evaluateDecision } from './evaluate.ts'
import type { DecisionEvidence, DecisionRequest } from './evaluate.ts'
import { cutoff, testFundamental, testMarket, testNews, testNewsSnapshot, testRequest, testTechnical } from './test-fixtures.ts'

const symbol = 'DTEST'
const recordedAt = '2026-11-26T12:00:03.000Z'
const fund = testFundamental(symbol)
function sample(f = 82, t = 80, frame: DecisionFrame = '1d', exit = false): DecisionEvidence {
  const technical = testTechnical(symbol, t, frame, cutoff, exit)
  return {
    market: technical.market_snapshots![frame], technical,
    fundamental: { ...fund, fundamental: { ...fund.fundamental, fundamental_score: f } }, news: testNewsSnapshot([]),
  }
}
const evaluate = (evidence: DecisionEvidence, request: DecisionRequest = testRequest()) => evaluateDecision(request, evidence, recordedAt)

test('only Osmanlı contributes bulletin context and its opinion does not override the label', () => {
  const mail = {
    subject: 'Günlük Bülten', receivedAt: '2026-11-26T09:00:00.000Z', observedAt: '2026-11-26T09:01:00.000Z',
    opinion: 'SAT/ÇIKIŞ' as const, authenticated: true, points: [{ text: 'DTEST: SAT', origin: 'PDF eki' }],
  }
  const bulletins: DecisionBulletins = {
    affectedLabel: false, items: [{ ...mail, id: 'o', source: 'osmanli' }, { ...mail, id: 'i', source: 'info', points: [{ text: 'DTEST: ESKİ İNFO ALINTISI', origin: 'PDF eki' }] }],
  }
  const run = evaluate({ ...sample(80, 80), bulletins })
  assert.equal(run.label, 'GÜÇLÜ AL')
  assert.equal(run.rule, evaluate(sample(80, 80)).rule)
  assert.equal(run.combined_score, 80)
  assert.deepEqual(run.bulletins, { affectedLabel: false, items: [bulletins.items[0]] })
  assert.match(run.explanation, /Osmanlı Yatırım bülteni — “DTEST: SAT”/)
  assert.doesNotMatch(run.explanation, /İnfo Yatırım|ESKİ İNFO ALINTISI/)
  assert.equal(bulletins.items.length, 2)
  const future = { ...bulletins, items: [{ ...bulletins.items[0], observedAt: '2026-11-26T12:01:00.000Z' }, bulletins.items[1]] }
  assert.deepEqual(evaluate({ ...sample(80, 80), bulletins: future }).bulletins?.items, [])
  assert.equal(evaluate({ ...sample(80, 80), bulletins, fundamental: null }).label, 'DEĞERLENDİRİLEMİYOR')
})

test('uses recorded F/T unchanged and applies exact decision thresholds and priority', () => {
  const strong = evaluate(sample(80, 80))
  assert.equal(strong.combined_score, 80)
  assert.equal(strong.label, 'GÜÇLÜ AL')
  assert.equal(evaluate(sample(80, 79.999)).label, 'AL')
  assert.equal(evaluate(sample(71, 56)).label, 'AL')
  assert.equal(evaluate(sample(80, 55)).rule, 'DIVERGENCE')
  assert.equal(evaluate(sample(74, 48)).label, 'NÖTR')
  const sell = evaluate(sample(60, 20))
  assert.equal(sell.combined_score, 44)
  assert.equal(sell.label, 'SAT/ÇIKIŞ')
  assert.equal(sell.disagreement, 40)
  assert.match(sell.explanation, /Elde varsa çıkış değerlendir/)
  assert.equal(evaluate(sample(29.8, 29.8)).label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
  const zero = evaluate(sample(0, 0))
  assert.equal(zero.fundamental_score, 0)
  assert.equal(zero.technical_score, 0)
  assert.equal(zero.combined_score, 0)
  assert.ok(evaluate(sample(82, 70.123)).technical_score === 70.123)
  assert.equal(evaluate(sample(82, 80, '1w'), testRequest(symbol, '1w')).label, 'GÜÇLÜ AL')
})

test('uses only aligned exit signals for held positions and explains directional conflicts', () => {
  const evidence = sample(85, 81, '1d', true)
  const held = evaluate(evidence, { ...testRequest(), holding: true })
  assert.equal(held.rule, 'HELD_EXIT')
  assert.match(held.explanation, /EMA Trend Kırılımı/)
  assert.equal(evaluate(evidence).rule, 'AGENT_CONFLICT')
  assert.equal(held.technical?.signals.supporting.length, 1)
  assert.equal(held.technical?.signals.opposing.length, 1)
  const unusable = held.technical?.signals.unavailable ?? []
  assert.equal(unusable.find((item) => item.id === 'S08')?.status, 'NOT_APPLICABLE')
  assert.equal(unusable.find((item) => item.id === 'S11')?.status, 'NOT_APPLICABLE')
  assert.equal(unusable.find((item) => item.id === 'S10')?.status, 'DATA_UNAVAILABLE')
  const direction = sample(85, 81)
  direction.technical!.technical_direction = 'SAT/ÇIKIŞ'
  assert.equal(evaluate(direction, { ...testRequest(), holding: true }).rule, 'HELD_EXIT')
})

test('missing or insufficient F/T remains partial even when a serious news risk is present', () => {
  const missing = sample()
  delete missing.technical!.technical_score
  missing.news = testNewsSnapshot()
  const first = evaluate(missing)
  assert.equal(first.status, 'INSUFFICIENT_DATA')
  assert.equal(first.label, 'DEĞERLENDİRİLEMİYOR')
  assert.equal(first.fundamental_score, 82)
  assert.equal(first.technical_score, null)
  assert.equal(first.combined_score, null)
  assert.equal(first.news.items[0].effect, 'HIGH_RISK')
  assert.equal(first.news.affectedLabel, false)
  assert.match(first.explanation, /technical_score/)
  const missingF = evaluate({ ...sample(0, 0), fundamental: null })
  assert.equal(missingF.fundamental_score, null)
  assert.equal(missingF.technical_score, 0)
  assert.equal(missingF.combined_score, null)
  const low = sample()
  low.fundamental!.fundamental = { ...low.fundamental!.fundamental, coverage: 74.99 }
  assert.equal(evaluate(low).status, 'INSUFFICIENT_DATA')
  low.fundamental!.fundamental = { ...low.fundamental!.fundamental, coverage: 100, profile: null, status: 'SECTOR_PROFILE_REQUIRED' }
  assert.match(evaluate(low).issues[0], /sektör profili/)
})

test('rejects early builds, stale reports, market gaps, inconsistent providers and crossed intervals', () => {
  for (const quality of ['STALE', 'PARTIAL', 'SCHEMA_ERROR', 'LICENSE_UNVERIFIED'] as const) {
    const withQuality = sample()
    withQuality.market = { ...withQuality.market!, quality }
    const result = evaluate(withQuality)
    assert.equal(result.status, 'INSUFFICIENT_DATA')
    assert.equal(result.combined_score, null)
    assert.ok(result.issues.some((issue) => issue.includes(quality)))
  }
  const data = sample()
  const old = { ...data.fundamental!.fundamental.report!, periodEnd: '2026-03-31' }
  data.fundamental!.fundamental = { ...data.fundamental!.fundamental, report: old }
  assert.match(evaluate(data).issues[0], /dönem sonu 185 günden eski/)
  const later = sample()
  later.fundamental!.recordedAt = '2026-11-26T13:00:00.000Z'
  assert.equal(evaluate(later).fundamental_score, null)
  const futureReport = sample()
  const report = futureReport.fundamental!.fundamental.report!
  futureReport.fundamental!.fundamental = { ...futureReport.fundamental!.fundamental,
    report: { ...report, updatedAt: '2026-11-26T13:00:00.000Z' } }
  assert.equal(evaluate(futureReport).fundamental_score, null)
  const crossed = { ...sample(), market: sample(82, 80, '1w').market }
  assert.equal(evaluate(crossed).market, null)
  const different = sample()
  different.technical!.decisions[3].provider = 'other-market'
  assert.match(evaluate(different).issues[0], /eşleşen Teknik Ajan/)
  const futurePrice = sample()
  futurePrice.technical!.decisions[3].candleClosedAt = '2026-11-27T10:15:00.000Z'
  assert.equal(evaluate(futurePrice).technical?.signals.supporting.length, 0)
  const stale = evaluate(sample(), { ...testRequest(), analysis_as_of: '2026-11-27T11:00:00.000Z' })
  assert.ok(stale.issues.some((issue) => issue.includes('eski, eksik')))
})

test('market evidence counts verified per-symbol gaps independently from market-wide statistics', () => {
  const { status, context, rows, snapshots } = testMarket(symbol)
  assert.equal(snapshots['1d'].quality, 'EOD_ONLY')
  assert.equal(snapshots['1d'].missingCandles, 0)
  const latest = snapshots['1d'].candle!
  const stale = marketSnapshot(symbol, '1d', cutoff, status, context, rows.filter((row) => row !== latest))
  assert.equal(stale.missingCandles, 1)
  assert.equal(stale.quality, 'STALE')
  const broken = marketSnapshot(symbol, '1d', cutoff, status, context, rows.map((row) => row === latest
    ? { ...row, high: row.low - 1 } : row))
  assert.equal(broken.invalidCandles, 1)
  assert.equal(broken.quality, 'SCHEMA_ERROR')
  assert.equal(marketSnapshot('OTHER', '1d', cutoff, status, context, rows).reasons.includes('UNCOVERED_SYMBOL'), true)
})

test('uses official tagged news for restrictions and keeps sentiments out of numeric scores', () => {
  const input = sample()
  const baseline = evaluate(input)
  const halt = testNews(symbol, { id: 'trade', category: 'trading', content: 'Payların işlem sırası durduruldu.' })
  const positive = testNews(symbol, { id: 'positive', category: 'financial', content: 'Net kâr arttı.' })
  const rumor = testNews(symbol, { id: 'rumor', title: 'Şirket temerrüde düştü', content: 'Temerrüt iddia edildi.' })
  input.news = testNewsSnapshot([halt, positive, rumor])
  const blocked = evaluate(input)
  assert.equal(blocked.label, 'NÖTR')
  assert.equal(blocked.rule, 'BUY_BLOCKED')
  assert.equal(blocked.news.affectedLabel, true)
  assert.equal(blocked.combined_score, baseline.combined_score)
  assert.deepEqual(blocked.news.items.map((item) => item.effect), ['BLOCK_BUY', 'CONTEXT', 'CONTEXT'])
  const reopen = testNews(symbol, { id: 'reopen', category: 'trading', relatedIds: [halt.id],
    publishedAt: '2026-11-26T11:15:00.000Z', content: 'Payların işlem sırası yeniden açıldı.' }, '2026-11-26T11:30:00.000Z')
  input.news = testNewsSnapshot([halt, reopen])
  assert.equal(evaluate(input).label, 'GÜÇLÜ AL')
  assert.equal(evaluate(input).news.items[0].effect, 'SUPERSEDED')

  for (const content of ['Bağımsız denetçi olumsuz görüş bildirdi.', 'İşletmenin sürekliliğine ilişkin önemli belirsizlik bulunmaktadır.',
    'Şirket temerrüde düştü. Net kâr arttı.', 'Finansal tablolarında ciddi usulsüzlük tespit edildi.']) {
    input.news = testNewsSnapshot([testNews(symbol, { content })])
    assert.equal(evaluate(input).rule, 'CRITICAL_RISK', content)
    assert.equal(evaluate(input).news.affectedLabel, true)
  }
  input.news = testNewsSnapshot([testNews(symbol, { id: input.fundamental!.fundamental.report!.disclosureId,
    category: 'financial', content: 'Net kâr arttı.' })])
  const reflects = evaluate(input)
  assert.equal(reflects.news.items[0].effect, 'ALREADY_REFLECTED')
  assert.equal(reflects.news.affectedLabel, false)
  assert.equal(reflects.label, baseline.label)
  input.fundamental!.fundamental.risks = [{ id: 'AUDIT_OPINION', message: 'Olumsuz görüş.', severity: 'CRITICAL',
    verifiedSerious: true, effect: 'LABEL' }]
  input.news = testNewsSnapshot([testNews(symbol, { id: input.fundamental!.fundamental.report!.disclosureId })])
  const reflectedRisk = evaluate(input)
  assert.equal(reflectedRisk.rule, 'CRITICAL_RISK')
  assert.equal(reflectedRisk.news.items[0].effect, 'ALREADY_REFLECTED')
  assert.equal(reflectedRisk.news.affectedLabel, false)
})

test('excludes future updates, cancellations, and events first observed after the cutoff', () => {
  const input = sample()
  const risk = testNews(symbol)
  const next = '2026-11-26T13:30:00.000Z'
  const cancellation = testNews(symbol, { id: 'cancel', revision: 'cancellation', relatedIds: [risk.id],
    publishedAt: next, content: 'Önceki bildirim iptal edilmiştir.' }, next)
  const late = testNews(symbol, { id: 'late', content: 'Şirket temerrüde düştü.' }, next)
  input.news = testNewsSnapshot([risk, cancellation, late])
  const before = evaluate(input)
  assert.equal(before.news.items.length, 1)
  assert.equal(before.label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
  input.news = testNewsSnapshot([risk, cancellation])
  const after = evaluate(input, { ...testRequest(), analysis_as_of: next })
  assert.equal(after.news.items.length, 2)
  assert.equal(after.news.items.find((item) => item.event.id === risk.id)?.effect, 'SUPERSEDED')
  assert.equal(after.label, 'GÜÇLÜ AL')
})
