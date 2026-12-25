import type { DatabaseSync } from 'node:sqlite'
import {
  bistActionCoverage, bistArchiveSpan, recordBistCorporateActions, recordBistDailyBars,
  type BistActionInput, type BistAdjustment, type BistBarInput,
} from './price-archive.ts'

/**
 * BIST gecmis fiyat ve sermaye islemi indirmesi.
 *
 * Lisans: V6-ADR-0077 ile sahip beyanli izin var (kisisel, ticari olmayan arastirma). Bu izin
 * DOGRULANMIS saglayici yetkisi degildir ve yeniden dagitim ile public yayini KAPSAMAZ -- indirilen
 * ham veri repo/CI loglarina yazilmaz.
 *
 * Istege bagli ve acik cagrilidir; hicbir zamanlayici baslatmaz. Canli taramanin veri yolunu
 * yavaslatmamasi icin boyle.
 */

/** Okuyucuya tek sembollik bir istek gonderen kopru. Toplu okuma bilerek YOK: borsapy'nin kendi
 *  gecmis cagrisi sembol basina; sahte bir toplu arayuz, sira disi hata dagilimini gizlerdi. */
export type ArchiveReader = (request: {
  view: 'archive-history' | 'archive-actions'
  symbol: string
  since: string
  adjust?: boolean
}, signal?: AbortSignal) => Promise<{
  status: string
  bars?: BistBarInput[]
  actions?: BistActionInput[]
}>

export interface BistBackfillPlan {
  symbols: readonly string[]
  /** ISO gun. Kaynak sinirina dair bir iddia yok: borsapy'nin ne kadar geriye gittigi olculmedi. */
  since: string
  adjustment: BistAdjustment
  /** Sermaye islemleri de cekilsin mi. Varsayilan evet: bolunme bilgisi olmadan ham seri
   *  yorumlanamaz, iki tarafi ayri zamanlarda cekmek tutarsiz bir cift birakir. */
  includeActions?: boolean
}

export interface BistBackfillOutcome {
  requestedSymbols: number
  insertedBars: number
  alreadyPresentBars: number
  insertedActions: number
  rejected: Record<string, number>
  /** Veri donmeyen semboller, durumuyla. Bos donus hata degildir ama 'indirildi' de sayilmaz. */
  emptySymbols: { symbol: string; status: string }[]
  failures: { symbol: string; stage: 'history' | 'actions'; reason: string }[]
  span: ReturnType<typeof bistArchiveSpan>
  actionCoverage: ReturnType<typeof bistActionCoverage>
}

export function assertBistPlanValid(plan: BistBackfillPlan): void {
  if (!plan.symbols.length) throw new Error('backfill plan names no symbols')
  if (new Set(plan.symbols).size !== plan.symbols.length) throw new Error('backfill plan repeats a symbol')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.since)) throw new Error('backfill plan has an unparseable day')
  if (!Number.isSafeInteger(Date.parse(plan.since + 'T00:00:00Z'))) throw new Error('backfill plan has an unparseable day')
  if (plan.adjustment !== 'raw' && plan.adjustment !== 'split') throw new Error('unknown adjustment basis')
}

/**
 * Indirmeyi yurutur. observedAt her sembol icin cagri aninda alinir: cubugun ne zaman BILINDIGI
 * budur, kendi seans gunu degil. Bir sembolun cokmesi digerlerini durdurmaz ve write-once oldugu
 * icin tekrar calistirmak eksigi tamamlar, var olani bozmaz.
 */
export async function runBistPriceBackfill(
  db: DatabaseSync,
  read: ArchiveReader,
  plan: BistBackfillPlan,
  options: { now?: () => number; sleep?: (ms: number) => Promise<void>; gapMs?: number; source?: string } = {}
): Promise<BistBackfillOutcome> {
  assertBistPlanValid(plan)
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  // Kaynagin kota siniri olculmedi; bu yuzden gecikme muhafazakar ve cagiran tarafindan degistirilebilir.
  const gap = options.gapMs ?? 1_000
  const source = options.source ?? 'borsapy'
  const withActions = plan.includeActions !== false

  const outcome: BistBackfillOutcome = {
    requestedSymbols: plan.symbols.length, insertedBars: 0, alreadyPresentBars: 0, insertedActions: 0,
    rejected: {}, emptySymbols: [], failures: [],
    span: bistArchiveSpan(db), actionCoverage: bistActionCoverage(db, source),
  }
  const collect = (rejected: Record<string, number>) => {
    for (const [reason, count] of Object.entries(rejected)) {
      outcome.rejected[reason] = (outcome.rejected[reason] ?? 0) + count
    }
  }

  for (let index = 0; index < plan.symbols.length; index += 1) {
    const symbol = plan.symbols[index]
    if (index > 0) await sleep(gap)

    try {
      const response = await read({ view: 'archive-history', symbol, since: plan.since, adjust: plan.adjustment === 'split' })
      const rows = response.bars ?? []
      if (response.status !== 'READY' || !rows.length) {
        outcome.emptySymbols.push({ symbol, status: response.status })
      } else {
        const written = recordBistDailyBars(db, rows, {
          source, adjustment: plan.adjustment, observedAt: new Date(now()).toISOString(),
        })
        outcome.insertedBars += written.inserted
        outcome.alreadyPresentBars += written.alreadyPresent
        collect(written.rejected)
      }
    } catch (error) {
      outcome.failures.push({ symbol, stage: 'history', reason: error instanceof Error ? error.message : String(error) })
    }

    if (!withActions) continue
    try {
      const response = await read({ view: 'archive-actions', symbol, since: plan.since })
      const actions = response.actions ?? []
      if (actions.length) {
        const written = recordBistCorporateActions(db, actions, { source, observedAt: new Date(now()).toISOString() })
        outcome.insertedActions += written.inserted
        collect(written.rejected)
      }
    } catch (error) {
      outcome.failures.push({ symbol, stage: 'actions', reason: error instanceof Error ? error.message : String(error) })
    }
  }

  outcome.span = bistArchiveSpan(db, { source, adjustment: plan.adjustment })
  outcome.actionCoverage = bistActionCoverage(db, source)
  return outcome
}
