/**
 * ABD gunluk fiyat gecmisini arsive indirir.
 *
 * Bilerek bir HTTP ucu DEGIL, komut satiri girisidir: bir uc, uzaktan tetiklenebilir yeni bir yazma
 * yuzeyi acardi ve V6-XPH-0034 zaten tam olarak uzaktan-yazma kapsami uzerine acik bir bulgudur.
 * Bu betik hedef hostta, sahibi tarafindan, elle calistirilir.
 *
 * Kimlik bilgileri sifreli baglanti deposundan okunur (Windows'ta DPAPI). Anahtarlar hicbir kosulda
 * yazdirilmaz, loglanmaz veya ciktiya konmaz -- proje kurali: ham runtime verileri ve anahtarlar
 * repo/CI loglarina yazilmaz.
 *
 * Kullanim:
 *   node scripts/backfill-us-prices.ts --symbols AAPL,MSFT --start 2016-01-01 --end 2026-12-24
 *   node scripts/backfill-us-prices.ts --symbols AAPL --start 2016-01-01 --end 2026-12-24 --adjustment raw
 *   node scripts/backfill-us-prices.ts --span            (yalniz arsivin mevcut kapsamini olcer)
 */
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { startConnections } from '../server/connections/runtime.ts'
import { alpacaPaperClient } from '../server/us/alpaca.ts'
import { usArchiveSpan, usPriceArchiveSchema, isUsPriceAdjustment } from '../server/us/price-archive.ts'
import { runUsPriceBackfill, earliestAvailableDay } from '../server/us/price-backfill.ts'
import type { UsPriceAdjustment } from '../server/us/price-archive.ts'
import type { UsStockFeed } from '../shared/us-market.ts'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf('--' + name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const has = (name: string) => process.argv.includes('--' + name)

async function main(): Promise<number> {
  const file = arg('database') ?? resolve('runtime', 'us-market.sqlite')
  const db = new DatabaseSync(file)
  // Canli bot ayni dosyaya (us-market.sqlite) kendi tarama dongusunde yaziyor olabilir; onun
  // kendi baglantisi (server/us/runtime.ts) PRAGMA busy_timeout=3000 koyup bekliyor, bu CLI
  // koymazsa aninda "database is locked" ile coker. Canli yazma bu betikten daha uzun surebilecek
  // bir toplu indirme oldugu icin daha genis bir pencere veriliyor.
  db.exec('PRAGMA busy_timeout=15000;')
  db.exec(usPriceArchiveSchema)

  const feed = (arg('feed') ?? 'iex') as UsStockFeed
  if (feed !== 'iex' && feed !== 'sip') { console.error('--feed iex veya sip olmali'); return 2 }

  // Varsayilan 'raw': duzeltilmis seri gecmis cubuklari bugun bilinen sermaye islemlerine gore
  // yeniden yazar, yani bir backtest 2016 cubugunda 2024 bolunmesini gorur. Varsayilan olarak
  // duzeltmesiz inmek, sessiz ileriye bakmanin onune gecer. Esas arsivde anahtarin parcasidir,
  // yani iki esas karismaz; ama hangisini indirdiginizi bilmek gerekir.
  const adjustment = (arg('adjustment') ?? 'raw') as UsPriceAdjustment
  if (!isUsPriceAdjustment(adjustment)) { console.error('--adjustment raw|split|dividend|all olmali'); return 2 }

  if (has('span')) {
    console.log(JSON.stringify({ database: file, span: usArchiveSpan(db, { feed, adjustment }) }, null, 2))
    return 0
  }

  const symbols = (arg('symbols') ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
  const start = arg('start') ?? earliestAvailableDay
  const end = arg('end')
  if (!symbols.length) { console.error('--symbols AAPL,MSFT gerekli'); return 2 }
  if (!end) { console.error('--end YYYY-MM-DD gerekli'); return 2 }

  const connections = await startConnections(process.env)
  const access = connections.paperCredentials()
  if (!access) {
    // Anahtarin kendisi degil, yoklugu bildirilir.
    console.error('Alpaca PAPER baglantisi kayitli degil. Ayarlar → Baglantilar bolumunden kaydedin.')
    return 3
  }

  const outcome = await runUsPriceBackfill(db, alpacaPaperClient(access),
    { symbols, start, end, feed, adjustment })

  console.log(JSON.stringify({
    database: file, feed, adjustment, start, end,
    requestedSymbols: outcome.requestedSymbols, batches: outcome.batches,
    inserted: outcome.inserted, alreadyPresent: outcome.alreadyPresent,
    rejected: outcome.rejected,
    emptySymbols: outcome.emptySymbols,
    failedBatches: outcome.failedBatches.map(f => ({ count: f.symbols.length, reason: f.reason })),
    span: outcome.span,
  }, null, 2))

  // Basarisiz parti varsa cikis kodu bunu soyler; kismi indirme sessizce basarili sayilmaz.
  return outcome.failedBatches.length ? 1 : 0
}

main().then(code => process.exit(code)).catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(4)
})
