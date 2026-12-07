import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bar } from '../strategy/data.ts'
import { sessionPulse, usMarketPulse, usSectorProxy, sectorParticipation, sectorEtfs, usMarketContextPreview } from './market-pulse.ts'

const first = '2026-12-04T14:45:00.000Z'
const second = '2026-12-04T15:00:00.000Z'
const bar: Bar = { start: '2026-12-04T14:30:00.000Z', end: first, sourceAt: first, receivedAt: first,
  delaySeconds: 0, open: 100, close: 101, low: 99, high: 102, volume: 200, session: '2026-12-04', sessionSize: 26, sessionIndex: 0 }
const following = { ...bar, start: first, end: second, sourceAt: second, receivedAt: second, open: 101, close: 102, sessionIndex: 1 }

test('sector breadth excludes partial or stale sessions', () => {
  const market = usMarketPulse(new Map([['XLK', [bar, following]], ['XLB', [following]], ['IWM', [bar]]]), second)
  assert.equal(market.rising, 1)
  assert.equal(market.missing, 10)
  assert.equal(market.smallCapsPercent, null)
  assert.equal(market.sectors.find(row => row.symbol === 'XLB')?.changePercent, null)
  assert.equal(sessionPulse([bar, following], second).dollarVolume, 40_600)
  assert.equal(usSectorProxy('3674'), 'XLK')
  assert.equal(usSectorProxy('9999'), undefined)
})


test('sector pulse rejects duplicate slots and preserves missing volume', () => {
  const third = { ...following, start: second, end: '2026-12-04T15:15:00.000Z', sessionIndex: 2 }
  assert.equal(sessionPulse([bar, bar, third], third.end).changePercent, null)
  assert.equal(sessionPulse([bar, { ...following, start: bar.start }], second).changePercent, null)
  const missingVolume = sessionPulse([bar, { ...following, volume: null }], second)
  assert.equal(missingVolume.changePercent, sessionPulse([bar, following], second).changePercent)
  assert.equal(missingVolume.volume, null)
  assert.equal(missingVolume.dollarVolume, null)
})

test('sector participation remains diagnostic and rejects insufficient coverage', () => {
  const sparse = usMarketPulse(new Map([['XLK', [bar, following]]]), second)
  assert.equal(sectorParticipation(sparse).state, 'INSUFFICIENT')
  assert.equal(sectorParticipation(sparse).netBreadthPercent, null)
  const full = usMarketPulse(new Map(sectorEtfs.map(symbol => [symbol, [bar, following]])), second)
  assert.equal(sectorParticipation(full).state, 'POSITIVE')
  assert.equal(sectorParticipation(full).netBreadthPercent, 100)
})

test('market context shadow score requires aligned observations and never substitutes missing data', () => {
  const pulse = usMarketPulse(new Map([...sectorEtfs, 'IWM'].map(symbol => [symbol, [bar, following]])), second)
  const input = { regime: 'ALIM_LEHİNE' as const, pulse, marketBarEnd: second, sectorChange: 2, relativePoints: 1 }
  assert.equal(usMarketContextPreview(input).score, 100)
  assert.equal(usMarketContextPreview(input).state, 'RISK_ON')
  assert.equal(usMarketContextPreview({ ...input, relativePoints: null }).state, 'INSUFFICIENT')
  assert.equal(usMarketContextPreview({ ...input, marketBarEnd: first }).score, null)
  assert.equal(usMarketContextPreview({ ...input, regime: 'VERİ_EKSİK' }).score, null)
})
