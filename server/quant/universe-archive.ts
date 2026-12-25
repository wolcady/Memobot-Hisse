/**
 * Endeks üyeliği gözlem arşivi.
 *
 * Neden var: `BistPit` survivorship-bias'sız bir evren istiyor — hangi hissenin hangi endekste, hangi
 * tarih aralığında bulunduğu. Arşivde yalnız **bugünkü** üye listesi vardı, geçmişi yoktu. Geçmişi
 * olmayan bir evrenle kurulan backtest, bugün endekste olan hisseleri geçmişe yansıtır ve hayatta
 * kalanları seçmiş olur; sonuç sistematik olarak iyimser çıkar.
 *
 * Temel veri vintage arşiviyle aynı kısıt geçerli: **ancak ileriye doğru birikir.** Geçmiş üyelik
 * değişimleri hiçbir kaynaktan geri alınamaz, bu yüzden kayıt bugün başlamazsa o gün de kaybedilir.
 *
 * Bu arşiv `BistPit`'i tek başına doyurmaz ve bu açıkça kayıtlıdır: `Listing` kayıtları ISIN ister ve
 * katalog ISIN vermiyor; sermaye işlemleri (bölünme, bedelsiz, temettü, rüçhan) hiçbir kaynakta yok.
 * Onlar ayrı ve çözülmemiş boşluklar; burada üyelik tarafı biriktiriliyor, tamamı değil.
 */

import type { DatabaseSync } from 'node:sqlite'

export const universeArchiveSchema = `
  CREATE TABLE IF NOT EXISTS research_universe_observations (
    day TEXT NOT NULL,
    symbol TEXT NOT NULL,
    index_name TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    PRIMARY KEY (day, symbol, index_name)
  );
  CREATE INDEX IF NOT EXISTS research_universe_observations_lookup
    ON research_universe_observations (symbol, index_name, day)
`

const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const symbolPattern = /^[A-Z0-9]{1,16}$/
// Endeks adlari alt cizgi icerebilir (BIST_ALL); sembol deseni onu reddederdi.
const indexPattern = /^[A-Z0-9_]{1,16}$/

export interface UniverseWriteResult { written: number; skipped: number; reasons: Record<string, number> }

/**
 * Bir günün üyelik gözlemini yazar. Gün başına bir kez: aynı gün yeniden yazılmaz, çünkü bir günün
 * neye benzediği sonradan değiştirilebilseydi geçmiş yeniden yazılabilir olurdu.
 */
export function recordUniverseObservation(
  db: DatabaseSync,
  input: { day: string; observedAt: string; rows: Iterable<{ symbol: string; indexes: readonly string[] }> },
): UniverseWriteResult {
  db.exec(universeArchiveSchema)
  const result: UniverseWriteResult = { written: 0, skipped: 0, reasons: {} }
  const skip = (reason: string) => { result.skipped++; result.reasons[reason] = (result.reasons[reason] ?? 0) + 1 }
  if (!dayPattern.test(input.day)) { skip('BAD_DAY'); return result }
  if (!Number.isFinite(Date.parse(input.observedAt))) { skip('BAD_OBSERVED_AT'); return result }
  const insert = db.prepare(`INSERT INTO research_universe_observations (day, symbol, index_name, observed_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(day, symbol, index_name) DO NOTHING`)
  for (const row of input.rows) {
    const symbol = row.symbol?.trim().toUpperCase() ?? ''
    if (!symbolPattern.test(symbol)) { skip('BAD_SYMBOL'); continue }
    // Endeks listesi bos olan sembol de kaydedilir: "hicbir endekste degildi" da bir gozlemdir ve
    // sonradan "o gun BIST100'deydi" diye varsayilmasini engeller.
    const indexes = row.indexes?.length ? row.indexes : ['BIST_ALL']
    for (const raw of indexes) {
      const index = raw?.trim().toUpperCase() ?? ''
      if (!indexPattern.test(index)) { skip('BAD_INDEX'); continue }
      if (insert.run(input.day, symbol, index, input.observedAt).changes) result.written++
      else skip('ALREADY_RECORDED')
    }
  }
  return result
}

export interface MembershipInterval { symbol: string; index: string; from: string; until: string | null; observedDays: number }

/**
 * Gözlemlerden üyelik aralıkları türetir.
 *
 * Aralık yalnız **gözlenmiş günlerden** kurulur. Gözlemsiz bir gün boşluk sayılır ve aralığı böler;
 * köprülenmez. Köprülemek, o gün veri yokken üyeliğin sürdüğünü varsaymak olurdu — arşivin var olma
 * sebebine aykırı. `until` null ise üyelik son gözlenen güne kadar sürüyor demektir, "hâlâ sürüyor"
 * demek değildir.
 */
export function membershipIntervals(db: DatabaseSync, options: { symbol?: string; index?: string } = {}): MembershipInterval[] {
  db.exec(universeArchiveSchema)
  const where: string[] = []
  const args: string[] = []
  if (options.symbol) { where.push('symbol = ?'); args.push(options.symbol.toUpperCase()) }
  if (options.index) { where.push('index_name = ?'); args.push(options.index.toUpperCase()) }
  const rows = db.prepare(`SELECT symbol, index_name, day FROM research_universe_observations
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY symbol, index_name, day`)
    .all(...args) as { symbol: string; index_name: string; day: string }[]

  // Gozlenen gunler ARSIVIN TAMAMINDAN alinir, filtrelenmis satirlardan degil. Filtrelenmis kumeden
  // turetilseydi tek sembole bakmak o sembolun bosluklarini gorunmez yapardi: eksik gunler kumede hic
  // olmadigi icin kalan gunler bitisik gorunurdu. Yani filtre, tam da gizlememesi gereken seyi gizlerdi.
  const observedDays = (db.prepare('SELECT DISTINCT day FROM research_universe_observations ORDER BY day')
    .all() as { day: string }[]).map(r => r.day)
  const dayIndex = new Map(observedDays.map((d, i) => [d, i]))

  const out: MembershipInterval[] = []
  let current: (MembershipInterval & { lastIndex: number }) | null = null
  const flush = () => { if (current) { const { lastIndex: _drop, ...rest } = current; out.push(rest); current = null } }
  for (const row of rows) {
    const position = dayIndex.get(row.day)!
    if (current && current.symbol === row.symbol && current.index === row.index_name && position === current.lastIndex + 1) {
      current.lastIndex = position
      current.until = row.day
      current.observedDays++
      continue
    }
    flush()
    current = { symbol: row.symbol, index: row.index_name, from: row.day, until: row.day, observedDays: 1, lastIndex: position }
  }
  flush()
  return out
}

/** Arşivin ne kadar geriye gittiği; bir backtest'in hangi tarihten itibaren dürüst olduğunu söyler. */
export function universeArchiveSpan(db: DatabaseSync): { firstDay: string | null; lastDay: string | null; days: number } {
  db.exec(universeArchiveSchema)
  const row = db.prepare(`SELECT MIN(day) AS first, MAX(day) AS last, COUNT(DISTINCT day) AS days
    FROM research_universe_observations`).get() as { first: string | null; last: string | null; days: number }
  return { firstDay: row?.first ?? null, lastDay: row?.last ?? null, days: Number(row?.days ?? 0) }
}
