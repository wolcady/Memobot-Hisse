/**
 * Tüm BIST evreninin parçalı taraması.
 *
 * Master Plan V6-BDA-002 tüm hisse evrenini istiyor; çalışan tarama ise BIST-100 ile sınırlı.
 * Sebebi kapasite değil: borsapy katalogu `members` (100) ile birlikte `all` alanını da döndürüyor
 * ve `all` hiçbir yerde tüketilmiyordu. 25.12.2026 hedef host ölçümünde `all` 575 sembol, yani
 * 475 sembol çekilip atılıyordu.
 *
 * Bu modül mevcut BIST-100 fırsat raporuna **dokunmaz**. `server/bist/opportunities.ts` kabul
 * edilmiş bir V5 çıktısıdır ve doğrulayıcısı `members.length === 100` şartını taşır; oraya 575
 * sembol vermek o çıktının şeklini bozardı. Bunun yerine evren taraması ayrı bir yol olarak durur
 * ve sinyal eşleştirmeyi yeniden yazmaz: `validMetric` ve `matchSignals` aynı modülden kullanılır.
 *
 * Parçalama zorunludur ve boyutu tahminle değil ölçümle belirlenir — aşağıya bakınız.
 */

import { validMetric, matchSignals, type MeasuredPeriod } from './opportunities.ts'
import type { OpportunityMetric, OpportunityRow } from '../../shared/opportunities.ts'
import type { BorsapyStatus } from '../../shared/borsapy.ts'

/**
 * 25.12.2026, hedef hostta ölçüldü: 100 sembol, `sampledAt` 06:37:56.521Z → `fetchedAt`
 * 06:39:52.741Z = 116 sn. Kaydı docs/v6/RESOURCE_BASELINE.md içindedir.
 */
export const MEASURED_SECONDS_PER_SYMBOL = 1.16

/** `server/bist/borsapy.ts` batch görünümleri için child süreç zaman aşımı. */
export const BATCH_TIMEOUT_MS = 240_000

/**
 * Zaman aşımının güvenle kullanılabilecek payı. Ölçüm tek bir koşudan geldiği için sembol başına
 * süre değişebilir; parçayı tavanın tamamına yaymak ilk yavaş günde timeout üretirdi.
 */
export const TIMEOUT_SAFETY_FRACTION = 0.6

/**
 * Ölçümden türetilen üst sınır: 240.000 ms × 0,6 ÷ 1,16 sn ≈ 124 sembol. Yuvarlanmış hâli 120.
 * 575 sembol bu boyutta 5 parça eder; tek parçada ~667 sn gerekirdi ve kesin timeout olurdu.
 */
export const UNIVERSE_CHUNK_SIZE = 120

/** Bir parçanın zaman aşımına güvenlik payıyla sığdığını doğrular. */
export function assertChunkFitsTimeout(
  size: number,
  secondsPerSymbol = MEASURED_SECONDS_PER_SYMBOL,
  timeoutMs = BATCH_TIMEOUT_MS,
  fraction = TIMEOUT_SAFETY_FRACTION,
): void {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Parça boyutu pozitif tam sayı olmalı.')
  if (!(secondsPerSymbol > 0) || !(timeoutMs > 0) || !(fraction > 0) || fraction > 1) {
    throw new Error('Geçersiz zaman aşımı bütçesi.')
  }
  const budgetSeconds = (timeoutMs / 1000) * fraction
  if (size * secondsPerSymbol > budgetSeconds) {
    throw new Error(`Parça zaman aşımına sığmıyor: ${size} sembol × ${secondsPerSymbol} sn > ${budgetSeconds} sn.`)
  }
}

/** Sembolleri sabit boyutlu, sıralı ve tekrarsız parçalara böler. */
export function chunkSymbols(symbols: readonly string[], size = UNIVERSE_CHUNK_SIZE): string[][] {
  assertChunkFitsTimeout(size)
  if (new Set(symbols).size !== symbols.length) throw new Error('Evrende tekrarlanan sembol var.')
  const chunks: string[][] = []
  for (let i = 0; i < symbols.length; i += size) chunks.push(symbols.slice(i, i + size))
  return chunks
}

export type ChunkOutcome = 'READY' | 'FAILED' | 'NOT_RUN'

export interface UniverseChunkResult {
  index: number
  symbols: number
  outcome: ChunkOutcome
  /** Sağlayıcının kendi durumu; NOT_RUN parçalarda null. */
  status: BorsapyStatus | null
  /** Yalnız READY parçalarda ölçülen sembol sayısı. */
  checked: number
}

export interface UniverseScanResult {
  /** Evrendeki toplam sembol. */
  total: number
  /** Gerçekten ölçülen sembol sayısı; başarısız parçalar buraya girmez. */
  covered: number
  /** Ölçülemeyen sembol sayısı. `covered + uncovered === total` her zaman doğrudur. */
  uncovered: number
  chunks: UniverseChunkResult[]
  /** Sinyal eşleşen satırlar; yalnız ölçülen sembollerden gelir. */
  rows: OpportunityRow[]
  /** Tüm parçalar READY ise true. Kısmi kapsama asla tam sayılmaz. */
  complete: boolean
  startedAt: string
  finishedAt: string
}

export interface UniverseScanInput {
  /** Katalogdan gelen tam evren (`all`). */
  universe: readonly string[]
  /** Bir parçayı ölçen çağrı; mevcut `opportunities` görünümüne karşılık gelir. */
  run: (symbols: string[]) => Promise<{ status: BorsapyStatus; checked?: number; periods?: Record<string, MeasuredPeriod> }>
  /** Hangi dönem okunacak; varsayılan günlük. */
  period?: string
  chunkSize?: number
  clock?: () => number
}

/**
 * Evreni parça parça tarar ve sonucu dürüstçe birleştirir.
 *
 * Fail-closed davranış: bir parça başarısız olursa o parçanın sembolleri **kapsanmamış** sayılır,
 * boş sayılmaz. Kısmi kapsama hiçbir koşulda `complete` döndürmez — "sahte başarı yok" kuralının
 * bu yoldaki karşılığı. Bir parçanın hatası sonraki parçaları durdurmaz; her parça kendi sonucunu
 * taşır, böylece tek bir geçici hata tüm taramayı çöpe atmaz.
 *
 * Parçalar **sırayla** çalışır ve bu zorunludur, tercih değil: `borsapy.ts`'deki `query` bir toplu
 * sorguyu, bekleyen anahtarlardan biri `scan/` ile başlıyorsa BUSY ile reddeder. Paralel çağrılar
 * birbirini bloke ederdi. Ayrıca rate limiter kaynak başınadır ve tüm toplu fiyat sorguları aynı
 * `prices` kaynağını paylaşır: bir parça sınıra çarparsa kalan parçalar 5 dakika boyunca anında
 * reddedilir. Bu koruma kasıtlıdır; tarama sağlayıcıyı zorlamaya devam etmez, sonucu dürüstçe
 * sıfır kapsama olarak bildirir.
 */
export async function scanUniverse(input: UniverseScanInput): Promise<UniverseScanResult> {
  const clock = input.clock ?? Date.now
  const period = input.period ?? 'daily'
  const startedAt = new Date(clock()).toISOString()
  const chunks = chunkSymbols(input.universe, input.chunkSize ?? UNIVERSE_CHUNK_SIZE)
  const allowed = new Set(input.universe)
  const results: UniverseChunkResult[] = []
  const rows: OpportunityRow[] = []
  const seen = new Set<string>()
  let covered = 0

  for (const [index, symbols] of chunks.entries()) {
    let outcome: ChunkOutcome = 'FAILED'
    let status: BorsapyStatus | null = null
    let checked = 0
    try {
      const result = await input.run(symbols)
      status = result.status
      if (result.status === 'READY') {
        const measured = result.periods?.[period]
        const metrics: OpportunityMetric[] = Array.isArray(measured?.metrics) ? measured.metrics : []
        // Ölçülen sembol sayısı parçadan büyük olamaz; olursa sağlayıcı kapsam dışına taşmıştır.
        const reported = typeof result.checked === 'number' && Number.isSafeInteger(result.checked) ? result.checked : -1
        if (reported < 0 || reported > symbols.length) throw new Error('Parça ölçüm sayısı tutarsız.')
        for (const metric of metrics) {
          if (!validMetric(metric)) throw new Error('Hisse ölçümleri doğrulanamadı.')
          // Bir parça kendi dışındaki sembolü raporlayamaz ve aynı sembol iki kez gelemez.
          if (!symbols.includes(metric.symbol) || !allowed.has(metric.symbol) || seen.has(metric.symbol)) {
            throw new Error('Parça kapsamı dışında sembol.')
          }
          seen.add(metric.symbol)
          const signals = matchSignals(metric)
          if (signals.length) rows.push({ ...metric, signals })
        }
        checked = reported
        covered += reported
        outcome = 'READY'
      }
    } catch {
      outcome = 'FAILED'
      checked = 0
    }
    results.push({ index, symbols: symbols.length, outcome, status, checked })
  }

  rows.sort((a, b) => b.signals.length - a.signals.length || b.volumeRatio - a.volumeRatio ||
    a.symbol.localeCompare(b.symbol))

  const total = input.universe.length
  return {
    total,
    covered,
    uncovered: total - covered,
    chunks: results,
    rows,
    complete: results.length > 0 && results.every((chunk) => chunk.outcome === 'READY') && covered === total,
    startedAt,
    finishedAt: new Date(clock()).toISOString(),
  }
}
