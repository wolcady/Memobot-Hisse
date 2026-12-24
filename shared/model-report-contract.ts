/**
 * V6-REP-006 — Model raporu (Master Plan s.40), V6-REP fazının son görevi
 *
 * Plan kapsamı birebir: "Model raporları net EV, güven aralığı, örneklem, drift, karar ve neden;
 * yanlış başarı iddiası ve simülasyon/gerçek karışımı yok."
 *
 * Bu modül V6-LRN-004'ün (champion-challenger-contract.ts) ve V6-PRB-002/003/005'in zaten
 * ürettiği değerleri yalnız paketler ve raporlanabilirliğini doğrular — hiçbir metrik, EV,
 * kalibrasyon skoru, drift sınıflandırması veya promotion/rollback kararını yeniden hesaplamaz
 * (V6-ORC-006'nın `compareDecisionTrailProvenance` disiplini).
 *
 * Beş zorunlu alan ve iki sert yasak:
 *
 * - **net EV**: `CandidateMetrics.netEvAfterCosts` (PRB-003'ün maliyet-düzeltilmiş net EV'si)
 *   yeniden kullanılır; `ModelEvStatus` ABSTAIN olduğunda hiçbir sayısal EV taşınamaz.
 * - **güven aralığı**: `assertConfidenceIntervalWellFormed` — seviye (0,1) aralığında,
 *   lower ≤ point ≤ upper, hepsi sonlu. Yer tutucu aralık yok.
 * - **örneklem**: `assertSampleEvidenceConsistent` — `sufficient` çağıranın serbest boolean'ı
 *   değildir; yalnız `observationCount >= minimumRequired` karşılaştırmasıyla birebir uyuşmak
 *   zorundadır. `assertNoClaimWithoutSample`: yetersiz örneklemde güven aralığı ya da sayısal
 *   EV iddiası taşınamaz — rapor çekimser kalmak zorundadır.
 * - **drift**: `DriftStatus` (PRB-005) yeniden kullanılır.
 * - **karar ve neden**: `PromotionResult`/`RollbackResult` (ikisi de `decision` + `reasons[]`
 *   taşır) yeniden kullanılır; `assertEveryDecisionCarriesReason` nedensiz bir kararı reddeder.
 *
 * - **yanlış başarı iddiası yok**: `assertNoFalseSuccessClaim` — SUCCESS_CLAIMED yalnız yedi
 *   koşulun tamamı sağlandığında mümkündür (gerçek yetkili veri, tamamlanmış deney, yeterli
 *   örneklem, READY EV, DRIFT_HIGH olmayan drift, PROMOTE kararı ve güven aralığının alt
 *   sınırının sıfırdan büyük olması). Sıfırı içeren bir aralık başarı değildir. Bu, V6-UIX-004'ün
 *   "sahte başarı yok" ve V6-UIX-005'in `assertNoFakeBacktestFinality` disiplininin model
 *   raporundaki karşılığıdır.
 * - **simülasyon/gerçek karışımı yok**: `assertNoProvenanceMixing` — bir raporun tüm bölümleri
 *   tek bir `DataProvenance` paylaşmak zorundadır; REAL_AUTHORIZED_SNAPSHOT ile
 *   SYNTHETIC_OR_UNAVAILABLE aynı raporda birleştirilemez. Sentetik bir rapor hiçbir koşulda
 *   başarı iddia edemez.
 *
 * Hiçbir runtime/order/risk-gate/model-aktivasyon değişikliği yok; bu modül hiçbir modeli
 * terfi ettirmez, yalnız zaten verilmiş kararı raporlanabilir hale getirir. Paper Only, 0 TL.
 */

import type {
  DataProvenance, DriftStatus, CandidateMetrics, ExperimentCompleteness,
  PromotionResult, RollbackResult,
} from './champion-challenger-contract.ts'
import type { LearningEngine } from './learning-event-contract.ts'
import type { ModelStatus } from './model-registry-contract.ts'

export type {
  DataProvenance, DriftStatus, CandidateMetrics, ExperimentCompleteness,
  PromotionResult, RollbackResult, LearningEngine, ModelStatus,
}

// --- net EV ----------------------------------------------------------------------------------

/** V6-PRB-003'ün kendi çekimser kalma davranışı; yetersiz sonuçta sayısal EV üretilmez. */
export type ModelEvStatus = 'READY' | 'ABSTAIN_INSUFFICIENT_OUTCOMES'

export interface ModelEvSummary {
  status: ModelEvStatus
  /** READY dışındaki her durumda null olmak zorundadır. */
  netEvAfterCostsMinor: number | null
}

export function assertEvSummaryConsistent(ev: ModelEvSummary): void {
  if (ev.status === 'READY') {
    if (ev.netEvAfterCostsMinor === null || !Number.isFinite(ev.netEvAfterCostsMinor)) {
      throw new Error('a READY EV summary requires a finite netEvAfterCostsMinor')
    }
    return
  }
  if (ev.netEvAfterCostsMinor !== null) {
    throw new Error('an abstaining EV summary can never carry a numeric net EV')
  }
}

// --- güven aralığı -----------------------------------------------------------------------------

export interface ConfidenceInterval {
  /** (0,1) aralığında, örn. 0.95. */
  level: number
  lower: number
  point: number
  upper: number
}

export function assertConfidenceIntervalWellFormed(ci: ConfidenceInterval): void {
  if (!Number.isFinite(ci.level) || ci.level <= 0 || ci.level >= 1) {
    throw new Error('confidence level must lie strictly between 0 and 1')
  }
  for (const [name, value] of [['lower', ci.lower], ['point', ci.point], ['upper', ci.upper]] as const) {
    if (!Number.isFinite(value)) throw new Error(`confidence interval ${name} must be finite`)
  }
  if (ci.lower > ci.point || ci.point > ci.upper) {
    throw new Error('confidence interval requires lower <= point <= upper')
  }
}

// --- örneklem -----------------------------------------------------------------------------------

export interface SampleEvidence {
  observationCount: number
  minimumRequired: number
  /** Çağıranın serbest boolean'ı değildir; karşılaştırmayla birebir uyuşmak zorundadır. */
  sufficient: boolean
}

export function assertSampleEvidenceConsistent(sample: SampleEvidence): void {
  if (!Number.isInteger(sample.observationCount) || sample.observationCount < 0) {
    throw new Error('observationCount must be a non-negative integer')
  }
  if (!Number.isInteger(sample.minimumRequired) || sample.minimumRequired < 1) {
    throw new Error('minimumRequired must be a positive integer')
  }
  const derived = sample.observationCount >= sample.minimumRequired
  if (sample.sufficient !== derived) {
    throw new Error(
      `sample sufficiency is derived, not declared: ${sample.observationCount} vs ${sample.minimumRequired} implies ${derived}`,
    )
  }
}

// --- karar ve neden -------------------------------------------------------------------------------

export interface ModelDecisionRecord {
  promotion: PromotionResult | null
  rollback: RollbackResult | null
}

/** Bir karar hiçbir zaman gerekçesiz raporlanamaz. */
export function assertEveryDecisionCarriesReason(record: ModelDecisionRecord): void {
  if (!record.promotion && !record.rollback) {
    throw new Error('a model report requires a promotion or a rollback decision')
  }
  for (const [name, result] of [['promotion', record.promotion], ['rollback', record.rollback]] as const) {
    if (!result) continue
    if (!result.decision) throw new Error(`${name} decision must be present`)
    if (!result.reasons.some((reason) => reason.trim().length > 0)) {
      throw new Error(`${name} decision ${result.decision} must carry at least one reason`)
    }
  }
}

// --- rapor bölümü ve iki sert yasak -----------------------------------------------------------------

export type ModelReportVerdict = 'SUCCESS_CLAIMED' | 'NO_CLAIM' | 'BLOCKED'

export interface ModelReportSection {
  engine: LearningEngine
  modelId: string
  modelStatus: ModelStatus
  provenance: DataProvenance
  metrics: CandidateMetrics
  completeness: ExperimentCompleteness
  ev: ModelEvSummary
  /** Yalnız yeterli örneklemde taşınabilir; aksi hâlde null. */
  netEvInterval: ConfidenceInterval | null
  sample: SampleEvidence
  driftStatus: DriftStatus
  decision: ModelDecisionRecord
  verdict: ModelReportVerdict
}

/**
 * "örneklem": yetersiz örneklemde ne güven aralığı ne de sayısal EV iddiası taşınabilir —
 * rapor çekimser kalmak zorundadır. Yeterli örneklemde EV READY ise aralık zorunludur
 * (sessizce atlanamaz).
 */
export function assertNoClaimWithoutSample(section: ModelReportSection): void {
  assertSampleEvidenceConsistent(section.sample)
  assertEvSummaryConsistent(section.ev)
  if (!section.sample.sufficient) {
    if (section.netEvInterval !== null) {
      throw new Error(
        `${section.modelId}: an insufficient sample can never carry a confidence interval`,
      )
    }
    if (section.ev.status === 'READY') {
      throw new Error(
        `${section.modelId}: an insufficient sample must abstain, not report a READY EV`,
      )
    }
    return
  }
  if (section.ev.status === 'READY' && section.netEvInterval === null) {
    throw new Error(`${section.modelId}: a READY EV on a sufficient sample requires its confidence interval`)
  }
  if (section.netEvInterval) assertConfidenceIntervalWellFormed(section.netEvInterval)
}

/**
 * "yanlış başarı iddiası yok": SUCCESS_CLAIMED yedi koşulun tamamını gerektirir. Bunlardan biri
 * bile eksikse rapor NO_CLAIM ya da BLOCKED olmak zorundadır. Güven aralığının sıfırı içermesi
 * başarı değildir — pozitif görünen bir nokta tahmini tek başına iddia gerekçesi olamaz.
 */
export function assertNoFalseSuccessClaim(section: ModelReportSection): void {
  if (section.verdict !== 'SUCCESS_CLAIMED') return
  const id = section.modelId
  if (section.provenance !== 'REAL_AUTHORIZED_SNAPSHOT') {
    throw new Error(`${id}: a success claim requires REAL_AUTHORIZED_SNAPSHOT provenance`)
  }
  if (!section.completeness.finished || section.completeness.status !== 'complete') {
    throw new Error(`${id}: a success claim requires a finished, complete experiment`)
  }
  if (!section.sample.sufficient) {
    throw new Error(`${id}: a success claim requires a sufficient sample`)
  }
  if (section.ev.status !== 'READY') {
    throw new Error(`${id}: a success claim requires a READY EV, not ${section.ev.status}`)
  }
  if (section.driftStatus === 'DRIFT_HIGH') {
    throw new Error(`${id}: a success claim is never valid under DRIFT_HIGH`)
  }
  if (section.decision.promotion?.decision !== 'PROMOTE') {
    throw new Error(
      `${id}: a success claim requires a PROMOTE decision, not ${section.decision.promotion?.decision ?? 'none'}`,
    )
  }
  if (!section.netEvInterval) {
    throw new Error(`${id}: a success claim requires its net EV confidence interval`)
  }
  if (section.netEvInterval.lower <= 0) {
    throw new Error(
      `${id}: a confidence interval whose lower bound includes zero or less is not a success claim`,
    )
  }
}

/**
 * "simülasyon/gerçek karışımı yok": bir raporun tüm bölümleri tek bir provenance paylaşmak
 * zorundadır; gerçek yetkili anlık görüntü ile sentetik/erişilemez veri aynı raporda
 * birleştirilemez. Ayrıca aynı (engine, modelId) çifti bir raporda birden çok kez yer alamaz.
 */
export function assertNoProvenanceMixing(sections: readonly ModelReportSection[]): void {
  if (sections.length === 0) throw new Error('a model report requires at least one section')
  const provenances = new Set(sections.map((s) => s.provenance))
  if (provenances.size > 1) {
    throw new Error(
      `simulation and real data can never be mixed in one model report: ${[...provenances].sort().join(' + ')}`,
    )
  }
  const seen = new Set<string>()
  for (const section of sections) {
    if (!section.modelId.trim()) throw new Error('a model report section requires a modelId')
    const key = `${section.engine}::${section.modelId}`
    if (seen.has(key)) throw new Error(`duplicate model report section for ${key}`)
    seen.add(key)
  }
}

// --- Snapshot -------------------------------------------------------------------------------------

export interface ModelReportSnapshot {
  generatedAt: string
  /** Rapordaki tüm bölümlerin paylaştığı tek provenance; bölümlerden türetilir, girdi değildir. */
  provenance: DataProvenance
  /** Bu modül hiçbir modeli terfi ettirmez; her zaman false döner, çağıran geçersiz kılamaz. */
  modelActivationPerformed: false
  sections: ModelReportSection[]
  successClaimCount: number
}

export type ModelReportSnapshotInput = Omit<
  ModelReportSnapshot,
  'provenance' | 'modelActivationPerformed' | 'successClaimCount'
>

export function buildModelReportSnapshot(input: ModelReportSnapshotInput): ModelReportSnapshot {
  if (!Number.isFinite(Date.parse(input.generatedAt))) throw new Error('invalid generatedAt')
  assertNoProvenanceMixing(input.sections)
  for (const section of input.sections) {
    assertNoClaimWithoutSample(section)
    assertEveryDecisionCarriesReason(section.decision)
    assertNoFalseSuccessClaim(section)
  }
  return {
    generatedAt: input.generatedAt,
    provenance: input.sections[0].provenance,
    modelActivationPerformed: false,
    sections: input.sections.map((s) => ({
      ...s,
      metrics: { ...s.metrics },
      completeness: { ...s.completeness },
      ev: { ...s.ev },
      netEvInterval: s.netEvInterval ? { ...s.netEvInterval } : null,
      sample: { ...s.sample },
      decision: {
        promotion: s.decision.promotion
          ? { decision: s.decision.promotion.decision, reasons: [...s.decision.promotion.reasons] }
          : null,
        rollback: s.decision.rollback
          ? { decision: s.decision.rollback.decision, reasons: [...s.decision.rollback.reasons] }
          : null,
      },
    })),
    successClaimCount: input.sections.filter((s) => s.verdict === 'SUCCESS_CLAIMED').length,
  }
}
