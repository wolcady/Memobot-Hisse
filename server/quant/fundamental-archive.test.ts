import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { FundamentalSnapshot } from '../monitor/source.ts'
import { latestKnownVintage, ratiosOf, recordFundamentalVintages } from './fundamental-archive.ts'

const NOW = () => Date.parse('2026-12-25T13:00:00.000Z')

const snap = (over: Partial<FundamentalSnapshot> = {}): FundamentalSnapshot => ({
  periodEnd: '2026-09-30', observedAt: '2026-11-10T08:00:00.000Z', finance: false,
  profit: 1200, equity: 8000, roe: 0.15, roa: 0.06, equityRatio: 0.4,
  operatingCash: 900, revenueGrowth: 23.5, profitGrowth: 11, netProfitMargin: 8.2, ...over,
})

const db = () => new DatabaseSync(':memory:')

test('a vintage is written once and never rewritten', () => {
  const d = db()
  assert.equal(recordFundamentalVintages(d, [['AAA', snap()]], NOW).written, 1)
  const again = recordFundamentalVintages(d, [['AAA', snap({ profit: 999 })]], NOW)
  assert.equal(again.written, 0)
  assert.equal(again.reasons.ALREADY_RECORDED, 1)
  // Degismezlik onemli: bir vintage yeniden yazilabilseydi gecmiste neyin bilindigi degisirdi.
  assert.equal(latestKnownVintage(d, 'AAA', new Date(NOW()))!.snapshot.profit, 1200)
  d.close()
})

test('a corrected statement arrives as its own row, not as an overwrite', () => {
  const d = db()
  recordFundamentalVintages(d, [['AAA', snap()]], NOW)
  const corrected = snap({ observedAt: '2026-11-20T08:00:00.000Z', profit: 1100 })
  assert.equal(recordFundamentalVintages(d, [['AAA', corrected]], NOW).written, 1)
  // Kesme duzeltmeden once: eski deger gorulur.
  const before = latestKnownVintage(d, 'AAA', new Date('2026-11-15T00:00:00.000Z'))!
  assert.equal(before.snapshot.profit, 1200)
  // Kesme sonrasinda: duzeltilmis deger.
  const after = latestKnownVintage(d, 'AAA', new Date('2026-12-01T00:00:00.000Z'))!
  assert.equal(after.snapshot.profit, 1100)
  d.close()
})

test('a vintage known only after the cutoff is invisible — the point of the archive', () => {
  const d = db()
  recordFundamentalVintages(d, [['AAA', snap({ observedAt: '2026-12-20T08:00:00.000Z' })]], NOW)
  assert.equal(latestKnownVintage(d, 'AAA', new Date('2026-12-01T00:00:00.000Z')), null)
  assert.ok(latestKnownVintage(d, 'AAA', new Date('2026-12-25T00:00:00.000Z')))
  d.close()
})

test('a newer period wins over an older one, and a correction wins within a period', () => {
  const d = db()
  recordFundamentalVintages(d, [
    ['AAA', snap({ periodEnd: '2026-06-30', observedAt: '2026-08-10T08:00:00.000Z', profit: 500 })],
    ['AAA', snap({ periodEnd: '2026-09-30', observedAt: '2026-11-10T08:00:00.000Z', profit: 1200 })],
    ['AAA', snap({ periodEnd: '2026-09-30', observedAt: '2026-11-25T08:00:00.000Z', profit: 1250 })],
  ], NOW)
  const latest = latestKnownVintage(d, 'AAA', new Date(NOW()))!
  assert.equal(latest.periodEnd, '2026-09-30')
  assert.equal(latest.snapshot.profit, 1250)
  d.close()
})

test('a statement known before its own period end is impossible and is skipped', () => {
  const d = db()
  const out = recordFundamentalVintages(d, [
    ['AAA', snap({ periodEnd: '2026-09-30', observedAt: '2026-08-01T08:00:00.000Z' })],
  ], NOW)
  assert.equal(out.written, 0)
  assert.equal(out.reasons.OBSERVED_BEFORE_PERIOD_END, 1)
  assert.equal(latestKnownVintage(d, 'AAA', new Date(NOW())), null)
  d.close()
})

test('malformed rows are counted by reason rather than dropped silently', () => {
  const d = db()
  const out = recordFundamentalVintages(d, [
    ['', snap()],
    ['BBB', snap({ periodEnd: 'bozuk' })],
    ['CCC', snap({ observedAt: 'bozuk' })],
  ], NOW)
  assert.equal(out.written, 0)
  assert.equal(out.skipped, 3)
  assert.deepEqual(Object.keys(out.reasons).sort(), ['BAD_OBSERVED_AT', 'BAD_PERIOD_END', 'NO_SYMBOL'])
  d.close()
})

test('ratios are carried, not recomputed, and book-to-price stays unavailable', () => {
  const d = db()
  recordFundamentalVintages(d, [['AAA', snap()]], NOW)
  const r = ratiosOf(latestKnownVintage(d, 'AAA', new Date(NOW()))!)
  assert.equal(r.equityToAssets, 0.4)
  assert.equal(r.returnOnAssets, 0.06)
  assert.equal(r.revenueGrowthPercent, 23.5)
  assert.equal(r.equity, 8000)
  assert.equal(r.netIncome, 1200)
  // Pay sayisi hicbir kaynakta yok; yaklasik bir sayiyla uretmek uydurma olurdu.
  assert.equal(r.bookToPrice, null)
  d.close()
})

test('a missing ratio stays null rather than becoming zero', () => {
  const d = db()
  recordFundamentalVintages(d, [['AAA', snap({ roa: null, revenueGrowth: undefined, equityRatio: Number.NaN })]], NOW)
  const r = ratiosOf(latestKnownVintage(d, 'AAA', new Date(NOW()))!)
  assert.equal(r.returnOnAssets, null)
  assert.equal(r.revenueGrowthPercent, null)
  assert.equal(r.equityToAssets, null, 'NaN sıfıra düşmemeli')
  d.close()
})

test('many symbols are written in one pass', () => {
  const d = db()
  const rows: [string, FundamentalSnapshot][] = Array.from({ length: 120 }, (_, i) => ['S' + i, snap()])
  assert.equal(recordFundamentalVintages(d, rows, NOW).written, 120)
  assert.ok(latestKnownVintage(d, 'S42', new Date(NOW())))
  d.close()
})
