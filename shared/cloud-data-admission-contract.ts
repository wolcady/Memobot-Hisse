/**
 * V6-REL-001 — Bulut veri kabul ve yayın sınırı sözleşmesi.
 *
 * İki bulgu aynı kapının iki yüzüdür:
 *   V6-XPH-0020 — public araştırma **girdisi** yalnız açıkça izinli, kaynak sicilli, sentetik ya da
 *                 yeniden dağıtım/cloud hakkı doğrulanmış içerik olabilir; UNKNOWN ve özel veri
 *                 fail-closed, izinli ücretsiz yol yoksa BLOCKED_PRIVATE_DATA / BLOCKED_FREE_DATA /
 *                 BLOCKED_LICENSE.
 *   V6-XPH-0021 — log, cache, checkpoint ve artifact dahil her **dışa aktarım** aynı sınıflandırma
 *                 ve izin kapısından geçer; yalnız izinli manifest/sonuç; yerel model adayı hash ve
 *                 doğrulama ile, otomatik aktivasyon yok.
 *
 * Çıkış ekseni V6-OPS-005'te zaten kuruldu ve burada **yeniden hesaplanmaz**: yedi yüzey, default
 * DENY, UNKNOWN'ın yasaklı sınıf olması ve gerçekleşmiş işlem verisinin hiçbir yüzeyden çıkamaması
 * `evaluateEgress` içindedir. Bu modül onu çağırır, kopyalamaz. Eklediği şey giriş eksenidir:
 * bir araştırma girdisinin kaynak kimliği, sicil durumu ve işlem-başına hakları.
 *
 * Hiçbir hak değerlendirmesi burada yapılmaz. `server/us/uda-005-macro.ts`'deki `permitted()`
 * zaten varsayılan-ret çalışıp ALLOW verdict, boş olmayan evidence ve geçerli son kullanma şartı
 * koşuyor; bu modül o fonksiyonun **zaten verdiği** verdict kayıtlarını alır ve birleştirir
 * (V6-ORC-006'nın `compareDecisionTrailProvenance` disiplini).
 *
 * Bu modül hiçbir şey aktarmaz, hiçbir araştırma başlatmaz ve hiçbir model etkinleştirmez.
 */

import {
  type PublicContentClass,
  type EgressSurface,
  type BlockReason,
  type TradeDataClass,
  evaluateEgress,
} from './security-inventory-contract.ts'

export type { PublicContentClass, EgressSurface, BlockReason, TradeDataClass }

/** Bu modül bir aktarım yapmaz. Çağıran ne verirse versin sabit kalır. */
export const transferPerformed = false as const
/** Araştırma çalıştırma yetkisi bu modülden doğmaz. */
export const researchAuthorized = false as const
/** Model adayı yayını aktivasyon değildir. */
export const modelActivated = false as const

const SHA256 = /^[0-9a-f]{64}$/

/** Girdinin kökeni. CLD-002 yalnız bu ikisini tanır. */
export type ResearchInputOrigin = 'GENERATED_SYNTHETIC' | 'PROVIDER_DERIVED_AGGREGATE'

/** SEC-004 işlem-başına haklar: biri ALLOW olsa diğeri olmayabilir. */
export type SourceOperation = 'ACQUIRE' | 'RETAIN' | 'CLOUD' | 'REDISTRIBUTE'

const REQUIRED_OPERATIONS: readonly SourceOperation[] = Object.freeze([
  'ACQUIRE', 'RETAIN', 'CLOUD', 'REDISTRIBUTE',
])

/**
 * `permitted()`'ın zaten ürettiği karar. Burada yeniden hesaplanmaz, yalnız okunur.
 * `UNKNOWN`, ALLOW'un yokluğu değil kendi başına bir durumdur: bilinmeyen hak, hak değildir.
 */
export interface SourceRightsVerdict {
  sourceId: string
  operation: SourceOperation
  verdict: 'ALLOW' | 'DENY' | 'UNKNOWN'
  /** ALLOW iddiasının dayanağı; boş olamaz. */
  evidenceRef: string | null
  /** ISO zaman damgası; geçmişte kalmış bir ALLOW artık ALLOW değildir. */
  expiresAt: string | null
}

export type DatasetRegisterState = 'REGISTERED' | 'CI_PASSED' | 'DONE' | 'PENDING' | 'ABSENT'

const ACCEPTED_REGISTER_STATES: readonly DatasetRegisterState[] = Object.freeze([
  'REGISTERED', 'CI_PASSED', 'DONE',
])

export interface DatasetIdentity {
  datasetId: string | null
  engineId: string | null
  /** Türetilmiş girdide tam olarak bir kayıtlı kaynak; çok kaynaklı soy CLD-004'e kadar reddedilir. */
  sourceIds: readonly string[]
  payloadDigest: string | null
  registerState: DatasetRegisterState
}

export interface ResearchInputRequest {
  origin: ResearchInputOrigin
  contentClass: PublicContentClass
  /** İşlem verisi taşınıyorsa sınıfı; taşınmıyorsa null. */
  tradeDataClass: TradeDataClass | null
  identity: DatasetIdentity
  /** Kaynağın işlem-başına hak kararları. */
  rights: readonly SourceRightsVerdict[]
  /** SEC-005: ücretsiz yolun doğrulanmış olması. Doğrulanmamışsa ücretli yola düşülmez. */
  zeroCostVerified: boolean
  /** SEC-006 `approved_publications` boş olduğu sürece null olmalıdır. */
  approvalRef: string | null
  /** Değerlendirme anı; hak son kullanma tarihleri buna göre okunur. */
  asOf: string
}

export interface AdmissionDecision {
  admitted: boolean
  reason: BlockReason | null
}

function nonEmpty(value: string | null): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function time(value: string | null): number {
  if (!nonEmpty(value)) return Number.NaN
  return Date.parse(value as string)
}

/**
 * Giriş kapısı. Fail-closed: tanınmayan köken, eksik kimlik, bilinmeyen hak ya da doğrulanmamış
 * ücretsiz yol kabul değildir. Karar hiçbir zaman izne varsayılan olarak düşmez.
 *
 * Sıra kasıtlıdır: önce içerik sınıfı ve işlem verisi (çıkış ekseniyle aynı kural, `evaluateEgress`
 * üzerinden), sonra köken tutarlılığı, sonra kimlik, sonra haklar, en sonda maliyet ve onay. Böylece
 * özel veri taşıyan bir istek, hakları eksik olduğu için değil, özel veri olduğu için reddedilir ve
 * ret nedeni yanıltıcı olmaz.
 */
export function evaluateResearchInputAdmission(request: ResearchInputRequest): AdmissionDecision {
  // Girdi de bir yüzeydir: RUNNER_INPUT. Sınıf ve işlem verisi kuralları çıkıştakiyle birebir aynı
  // olmalı, yoksa dışarı çıkamayan bir veri içeri girebilirdi.
  const surfaceDecision = evaluateEgress({
    surface: 'RUNNER_INPUT',
    contentClass: request.contentClass,
    tradeDataClass: request.tradeDataClass,
    // Onay referansı aşağıda ayrıca ele alınır; burada null geçilir ki ret nedeni karışmasın.
    approvalRef: null,
  })
  if (!surfaceDecision.allowed) {
    return { admitted: false, reason: surfaceDecision.reason }
  }

  const { origin, identity } = request

  if (origin === 'GENERATED_SYNTHETIC') {
    // CLD-002: üretilmiş sentetik girdi açıkça boş sağlayıcı kimliği ve dataset ID taşımaz.
    // Sağlayıcıdan türemiş bir veriyi "sentetik" diye etiketlemek tam olarak bu kapının
    // engellemek için var olduğu şeydir.
    if (identity.sourceIds.length > 0 || nonEmpty(identity.datasetId)) {
      return { admitted: false, reason: 'BLOCKED_SECURITY' }
    }
    if (request.contentClass !== 'SYNTHETIC_FIXTURE' && request.contentClass !== 'SYNTHETIC_RESULT') {
      return { admitted: false, reason: 'BLOCKED_SECURITY' }
    }
    if (request.approvalRef !== null) {
      return { admitted: false, reason: 'BLOCKED_APPROVAL' }
    }
    return { admitted: true, reason: null }
  }

  if (origin !== 'PROVIDER_DERIVED_AGGREGATE') {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }

  // Sağlayıcıdan türemiş girdi yalnız izinli toplulaştırma olarak geçebilir; ham sonuç değil.
  if (request.contentClass !== 'PERMITTED_AGGREGATE') {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }
  // Tam olarak bir kaynak: çok kaynaklı soy CLD-004 manifestine kadar reddedilir.
  if (identity.sourceIds.length !== 1 || !nonEmpty(identity.sourceIds[0] ?? null)) {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }
  if (!nonEmpty(identity.datasetId) || !nonEmpty(identity.engineId)) {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }
  if (!nonEmpty(identity.payloadDigest) || !SHA256.test(identity.payloadDigest as string)) {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }
  if (!ACCEPTED_REGISTER_STATES.includes(identity.registerState)) {
    return { admitted: false, reason: 'BLOCKED_LICENSE' }
  }

  const sourceId = identity.sourceIds[0] as string
  const asOf = time(request.asOf)
  if (!Number.isFinite(asOf)) {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }

  // Dört işlemin dördü de ayrı ayrı ALLOW olmalı. Edinme hakkı bulut hakkı değildir; bulut hakkı
  // da yeniden dağıtım hakkı değildir. Eksik olan madde, bilinmeyen madde ile aynı sonucu verir.
  for (const operation of REQUIRED_OPERATIONS) {
    const rows = request.rights.filter((r) => r.sourceId === sourceId && r.operation === operation)
    if (rows.length === 0) {
      return { admitted: false, reason: 'BLOCKED_LICENSE' }
    }
    for (const row of rows) {
      if (row.verdict !== 'ALLOW') {
        return { admitted: false, reason: 'BLOCKED_LICENSE' }
      }
      if (!nonEmpty(row.evidenceRef)) {
        return { admitted: false, reason: 'BLOCKED_LICENSE' }
      }
      const expiry = time(row.expiresAt)
      if (!Number.isFinite(expiry) || expiry <= asOf) {
        return { admitted: false, reason: 'BLOCKED_LICENSE' }
      }
    }
  }

  // Başka bir kaynağın hak kaydının bu girdiyi geçirmesi mümkün olmamalı.
  if (request.rights.some((r) => r.sourceId !== sourceId)) {
    return { admitted: false, reason: 'BLOCKED_SECURITY' }
  }

  if (!request.zeroCostVerified) {
    return { admitted: false, reason: 'BLOCKED_FREE_DATA' }
  }
  if (request.approvalRef !== null) {
    return { admitted: false, reason: 'BLOCKED_APPROVAL' }
  }
  return { admitted: true, reason: null }
}

/** Fail-closed sarmalayıcı: reddedilen bir girdi sessizce araştırmaya giremez. */
export function assertResearchInputAdmitted(request: ResearchInputRequest): void {
  const decision = evaluateResearchInputAdmission(request)
  if (!decision.admitted) {
    throw new Error(`research input refused: ${decision.reason}`)
  }
}

export interface ModelCandidatePublication {
  surface: EgressSurface
  contentClass: PublicContentClass
  artifactDigest: string | null
  /** Doğrulamanın kendisi değil, kaydı. Boşsa aday doğrulanmamıştır. */
  verificationEvidenceRef: string | null
  /** Çağıran aktivasyon istese bile bu modül onu vermez; istek reddedilir. */
  activationRequested: boolean
}

/**
 * "hash ve doğrulama ile yerel model adayı, otomatik aktivasyon yok".
 *
 * Model adayı yayını izinli sınıflar arasındadır (`VERIFIED_MODEL_CANDIDATE`) ama sınıfın adındaki
 * "VERIFIED" kendiliğinden doğru olmaz: digest ve doğrulama kaydı aranır. Aktivasyon isteği taşıyan
 * bir yayın reddedilir — yayın ile etkinleştirme ayrı kapılardır ve ikincisi burada değildir.
 */
export function assertModelCandidatePublishable(publication: ModelCandidatePublication): void {
  if (publication.contentClass !== 'VERIFIED_MODEL_CANDIDATE') {
    throw new Error('model candidate must be published as VERIFIED_MODEL_CANDIDATE')
  }
  if (publication.activationRequested) {
    throw new Error('publication is not activation: activationRequested must be false')
  }
  if (!nonEmpty(publication.artifactDigest) || !SHA256.test(publication.artifactDigest as string)) {
    throw new Error('model candidate requires a sha256 artifact digest')
  }
  if (!nonEmpty(publication.verificationEvidenceRef)) {
    throw new Error('model candidate requires a verification evidence reference')
  }
  // Yüzey kuralı yine çıkış kapısının kendisinden gelir.
  const decision = evaluateEgress({
    surface: publication.surface,
    contentClass: publication.contentClass,
    tradeDataClass: null,
    approvalRef: null,
  })
  if (!decision.allowed) {
    throw new Error(`model candidate egress refused on ${publication.surface}: ${decision.reason}`)
  }
}

export interface CloudDataAdmissionSnapshot {
  readonly transferPerformed: false
  readonly researchAuthorized: false
  readonly modelActivated: false
  /** Kabul edilen girdi sayısı; reddedilenler sayılmaz. */
  admittedInputs: number
  /** Reddedilen her istek için neden; sessiz ret yok. */
  refusals: readonly BlockReason[]
}

export interface CloudDataAdmissionSnapshotInput {
  requests: readonly ResearchInputRequest[]
}

/**
 * Kayıt amaçlı özet. Hiçbir isteği onaylamaz, yalnız kararları sayar; `transferPerformed`,
 * `researchAuthorized` ve `modelActivated` çağırandan gelmez, sabittir.
 */
export function buildCloudDataAdmissionSnapshot(
  input: CloudDataAdmissionSnapshotInput,
): CloudDataAdmissionSnapshot {
  const decisions = input.requests.map((r) => evaluateResearchInputAdmission(r))
  return {
    transferPerformed,
    researchAuthorized,
    modelActivated,
    admittedInputs: decisions.filter((d) => d.admitted).length,
    refusals: Object.freeze(
      decisions.filter((d) => !d.admitted).map((d) => d.reason as BlockReason),
    ),
  }
}
