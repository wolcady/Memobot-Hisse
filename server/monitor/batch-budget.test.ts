import assert from 'node:assert/strict'
import { test } from 'node:test'
import { financialBatches, dailyBatches, quoteBatches } from './borsapy.ts'
import { RESOURCE_BUDGETS } from '../../shared/host-measurement-contract.ts'

/**
 * Monitör döngüsünün kendi tick'i 14 dakikadır (server/monitor/runtime.ts:532). Aşama bütçeleri
 * o süreden pay edilir ve rapora da yer kalmak zorundadır. Bu dosya o payları ve işçi tavanını
 * sabitler: biri sessizce büyürse döngü taşar ya da kaynak sözleşmesi delinir.
 */
const TICK_MS = 14 * 60_000
const STAGES = [
  { name: 'financials', config: financialBatches },
  { name: 'daily', config: dailyBatches },
  { name: 'quotes', config: quoteBatches },
] as const

test('stage budgets leave room inside the 14-minute tick for the report', () => {
  const total = STAGES.reduce((sum, stage) => sum + stage.config.budget, 0)
  assert.ok(total < TICK_MS, `aşama bütçeleri toplamı ${total} ms, tick ${TICK_MS} ms`)
  // Rapor ve kayıt için en az bir dakika kalmalı.
  assert.ok(TICK_MS - total >= 60_000, `rapora kalan süre yetersiz: ${TICK_MS - total} ms`)
})

test('no stage exceeds the approved heavy worker budget', () => {
  const ceiling = RESOURCE_BUDGETS.HEAVY_WORKERS
  // Tavan sözleşmede sayısaldır; null olsaydı ölçülmemiş demek olurdu ve kıyas yapılamazdı.
  assert.equal(typeof ceiling, 'number')
  for (const { name, config } of STAGES) {
    assert.ok(config.parallel >= 1, name)
    assert.ok(config.parallel <= (ceiling as number),
      `${name} paralelliği ${config.parallel}, onaylı tavan ${ceiling}`)
  }
})

test('the daily stage can cover the whole universe within its own budget rounds', () => {
  // 25.12.2026 hedef host ölçümü: katalog `all` 575 sembol.
  const universe = 575
  const batches = Math.ceil(universe / dailyBatches.size)
  const rounds = Math.ceil(batches / dailyBatches.parallel)
  assert.equal(batches, 6)
  // İki işçiyle 3 tur gerekirdi; dört işçiyle 2. Tur sayısı büyürse bütçe yeniden gözden geçirilmeli.
  assert.ok(rounds <= 2, `tam evren için ${rounds} tur gerekiyor, bütçe buna göre ayarlanmalı`)
})

test('batch sizes stay positive and bounded', () => {
  for (const { name, config } of STAGES) {
    assert.ok(Number.isSafeInteger(config.size) && config.size > 0, name)
    assert.ok(Number.isSafeInteger(config.budget) && config.budget > 0, name)
  }
})
