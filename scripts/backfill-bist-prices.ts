/**
 * BIST gecmis fiyat ve sermaye islemlerini arsive indirir.
 *
 * Lisans: V6-ADR-0077 sahip beyanli izin (kisisel, ticari olmayan arastirma). Dogrulanmis saglayici
 * yetkisi DEGILDIR; yeniden dagitim ve public yayin kapsam disidir. Indirilen ham veri repo/CI
 * loglarina yazilmaz -- bu betik yalniz sayim ve durum basar, fiyat basmaz.
 *
 * ABD tarafindaki esdegeri gibi bilerek HTTP ucu degil, komut satiri girisidir (V6-XPH-0034).
 *
 * Kullanim:
 *   node scripts/backfill-bist-prices.ts --symbols THYAO,ASELS --since 2016-01-01
 *   node scripts/backfill-bist-prices.ts --symbols THYAO --since 2016-01-01 --adjustment split
 *   node scripts/backfill-bist-prices.ts --span
 */
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { pythonWorker } from '../server/bist/borsapy.ts'
import {
  bistActionCoverage, bistArchiveSpan, bistPriceArchiveSchema, isBistAdjustment, type BistAdjustment,
} from '../server/bist/price-archive.ts'
import { runBistPriceBackfill, type ArchiveReader } from '../server/bist/price-backfill.ts'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf('--' + name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const has = (name: string) => process.argv.includes('--' + name)

async function main(): Promise<number> {
  const file = arg('database') ?? resolve('runtime', 'monitor.sqlite')
  const db = new DatabaseSync(file)
  // Ayni gerekce: canli bot monitor.sqlite'a kendi tarama dongusunde yaziyor olabilir; onun
  // baglantisi bekliyor, bu CLI busy_timeout olmadan aninda cokerdi (US tarafinda gercekten
  // gozlendi). Toplu indirme canli yazmadan daha uzun surebilir, pencere ona gore genis tutuldu.
  db.exec('PRAGMA busy_timeout=15000;')
  db.exec(bistPriceArchiveSchema)

  const adjustment = (arg('adjustment') ?? 'raw') as BistAdjustment
  if (!isBistAdjustment(adjustment)) { console.error('--adjustment raw veya split olmali'); return 2 }
  const source = arg('source') ?? 'borsapy'

  if (has('span')) {
    console.log(JSON.stringify({
      database: file,
      span: bistArchiveSpan(db, { source, adjustment }),
      actionCoverage: bistActionCoverage(db, source),
    }, null, 2))
    return 0
  }

  const symbols = (arg('symbols') ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
  const since = arg('since')
  if (!symbols.length) { console.error('--symbols THYAO,ASELS gerekli'); return 2 }
  if (!since) { console.error('--since YYYY-MM-DD gerekli'); return 2 }

  const worker = pythonWorker(process.env)
  const read: ArchiveReader = (request, signal) => worker(request as never, signal) as never

  const outcome = await runBistPriceBackfill(db, read,
    { symbols, since, adjustment, includeActions: !has('no-actions') },
    { gapMs: Number(arg('gap-ms') ?? 1000), source })

  // Yalniz sayim ve durum; hicbir fiyat degeri basilmaz.
  console.log(JSON.stringify({
    database: file, source, adjustment, since,
    requestedSymbols: outcome.requestedSymbols,
    insertedBars: outcome.insertedBars, alreadyPresentBars: outcome.alreadyPresentBars,
    insertedActions: outcome.insertedActions,
    rejected: outcome.rejected,
    emptySymbols: outcome.emptySymbols,
    failures: outcome.failures,
    span: outcome.span,
    actionCoverage: outcome.actionCoverage,
  }, null, 2))

  return outcome.failures.length ? 1 : 0
}

main().then(code => process.exit(code)).catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(4)
})
