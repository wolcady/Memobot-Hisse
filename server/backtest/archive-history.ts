import type { DatabaseSync } from 'node:sqlite'
import type { UsStockFeed } from '../../shared/us-market.ts'
import { bistArchiveAdjustments, bistDailySeries, type BistAdjustment } from '../bist/price-archive.ts'
import { usDailySeries, type UsPriceAdjustment } from '../us/price-archive.ts'
import type { EquitySeries, MarketHistory, PriceRow, Session } from './history.ts'

// Bu dosya, backtest'in canli-akis sozlesmesini (history.ts#bistHistory / BistCandle) hic
// kullanmiyor: us_price_daily / bist_price_daily arsivleri o sozlesmenin beklediği alanlari
// (provider, quality, delaySeconds, publishedAt, corporateActionsVerified) hic tasimiyor, bunlari
// uydurmak "yalan veri" olurdu. Bunun yerine MarketHistory'yi dogrudan, arsivin gercekten
// bildigini dogru etiketleyerek kuruyoruz: BIST tarafinda adjustment=null (bedelsiz/ruchan
// kapsanmadigi icin dogrulanmis sayilmiyor), ABD tarafinda saglayicinin kendi esasi metin olarak
// (dogrulama iddiasi olmadan).

function buildCalendar(days: Set<string>, from: string, through: string,
  openClock: string, closeClock: string, reference: string) {
  const sessions: Session[] = [...days].filter(day => day >= from && day <= through).sort()
    .map((date) => ({ date, openAt: `${date}T${openClock}`, closeAt: `${date}T${closeClock}` }))
  return { reference, from, through, sessions }
}

export function bistArchiveHistory(
  db: DatabaseSync, symbols: readonly string[], from: string, through: string, cutoff: string,
  options: { source: string; reference?: string },
): MarketHistory {
  const reference = options.reference ?? 'https://www.borsaistanbul.com/en/sayfa/929/opening-and-closing-dates-and-times'
  const equities = new Map<string, EquitySeries>()
  const days = new Set<string>()
  const basesUsed = new Set<BistAdjustment>()
  let updatedAt: string | null = null
  for (const symbol of symbols) {
    // Arsivde hangi esas gercekten mevcutsa onu kullan -- indirme calismasi varsayilan olarak
    // 'raw' yazabilir, sabit 'split' aramak gercek veriyi sessizce atlardi (bos sonuc, hata degil).
    const available = bistArchiveAdjustments(db, symbol)
    const basis: BistAdjustment | undefined = available.includes('split') ? 'split' :
      available.includes('raw') ? 'raw' : undefined
    if (!basis) continue
    basesUsed.add(basis)
    const bars = bistDailySeries(db, symbol, { source: options.source, adjustment: basis, knownBy: cutoff })
      .filter((bar) => bar.day >= from && bar.day <= through)
    const rows = new Map<string, PriceRow>()
    for (const bar of bars) {
      rows.set(bar.day, { date: bar.day, open: bar.open, close: bar.close, availableAt: bar.observedAt })
      days.add(bar.day)
      if (!updatedAt || bar.observedAt > updatedAt) updatedAt = bar.observedAt
    }
    if (rows.size) equities.set(symbol, { adjustment: null, rows, noTrade: new Set() })
  }
  return {
    source: { name: options.source, version: `archive-${[...basesUsed].sort().join('+') || 'none'}`, updatedAt, reference },
    calendar: buildCalendar(days, from, through, '10:00:00+03:00', '18:00:00+03:00', reference),
    universe: null, equities, indexes: new Map(),
    warnings: [
      `Fiyat esasi: ${[...basesUsed].sort().join(', ') || 'yok'} (arsivde hangisi mevcutsa o kullanildi; ` +
        'raw ise bolunme/temettu etkisi fiyatta duzeltilmemis olabilir). Bedelsiz (BONUS) ve ruchan (RIGHTS) ' +
        'sermaye artislari arsivde izlenmiyor (kapsam PARTIAL) -- bu yuzden adjustment dogrulanmis sayilmiyor (null).',
      'Takvim, arsivde en az bir sembolun gercekten gozlendigi gunlerden turetildi; resmi borsa ' +
        'tatil takvimiyle bagimsiz dogrulanmadi.',
    ],
  }
}

export function usArchiveHistory(
  db: DatabaseSync, symbols: readonly string[], from: string, through: string, cutoff: string,
  options: { feed: UsStockFeed; adjustment: UsPriceAdjustment; reference?: string },
): MarketHistory {
  const reference = options.reference ?? 'https://docs.alpaca.markets/docs/historical-api'
  const equities = new Map<string, EquitySeries>()
  const days = new Set<string>()
  let updatedAt: string | null = null
  for (const symbol of symbols) {
    const bars = usDailySeries(db, symbol, { feed: options.feed, adjustment: options.adjustment, knownBy: cutoff })
      .filter((bar) => bar.day >= from && bar.day <= through)
    const rows = new Map<string, PriceRow>()
    for (const bar of bars) {
      rows.set(bar.day, { date: bar.day, open: bar.open, close: bar.close, availableAt: bar.observedAt })
      days.add(bar.day)
      if (!updatedAt || bar.observedAt > updatedAt) updatedAt = bar.observedAt
    }
    if (rows.size) equities.set(symbol, {
      adjustment: options.adjustment === 'raw' ? null : `Alpaca saglayici-tarafi duzeltme: ${options.adjustment}`,
      rows, noTrade: new Set(),
    })
  }
  return {
    source: { name: `alpaca:${options.feed}`, version: `archive-${options.adjustment}`, updatedAt, reference },
    calendar: buildCalendar(days, from, through, '14:30:00Z', '21:00:00Z', reference),
    universe: null, equities, indexes: new Map(),
    warnings: [
      'ABD takvimi arsivde gozlenen gunlerden turetildi, NYSE/NASDAQ resmi tatil takvimiyle ' +
        'bagimsiz dogrulanmadi; seans saatleri nominaldir (DST uygulanmadi, yalnizca gun bazli eslestirme icin).',
    ],
  }
}
