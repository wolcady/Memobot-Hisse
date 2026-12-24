/**
 * V6-OPS-003 — Kesinti ve fallback (Master Plan s.41)
 *
 * Görev kapsamı: "GitHub kesinti/kota/dataset hatası, artifact hash, stale model ve clock skew;
 * yeni işlem veto veya doğrulanmış eski modele fallback." Kabul: "Kesinti/kota/retention/
 * checkpoint/artifact hatasında fail closed." Ayrıntı: docs/v6/CLOUD_BACKTEST_PROTOCOL.md.
 *
 * Bu modül hiçbir işi yeniden başlatmaz, hiçbir checkpoint yazmaz, hiçbir modeli geri almaz ve
 * hiçbir emri veto etmez. Yaptığı tek şey, kesinti sonrası davranışı YAPISAL hale getirmektir:
 * hangi durumda devam edilebileceğini, hangi durumda yeni işlemin veto edileceğini, hangi eski
 * modele düşülebileceğini ve hangi birleşimlerin fail-closed reddedileceğini tanımlar.
 *
 * İki gelen bulgunun kabul maddeleri burada karşılanır:
 *
 *  - V6-XPH-0015 (HIGH, blocking) "Kesintide checkpoint ve tam parça bütünlüğü" — kabul:
 *    "Manifest, atomik checksum, idempotent resume, eksik/çift/uyumsuz partition reddi."
 *    OPS-003 maddesi: gerçek yetkili kalıcı depolama/retention, checkpoint kurtarma, baytlar ve
 *    özgün bütünlük/retest zorunlu; VAL-001/002 paritesi korunur.
 *  - V6-XPH-0029 (HIGH, blocking) "Ücretsiz bulut hesap kotası, bütçe ve ortak rezervasyon
 *    kapısı" — OPS-003 maddesi: taze güvenilir hesap bütçesi, kota, depolama retention'ı, fiili
 *    ortak rezervasyon/mutabakat/izleme/durdurma ve SEC-006 bayta bağlı güvenilir egress zorunlu;
 *    gerçek egress yetkisi yok.
 *
 * Hiçbir değer yeniden hesaplanmaz: iş durumu V6-UIX-004'ün `cloud-resource-contract.ts`
 * dosyasından, lease ve kota disiplini V6-OPS-002'nin `resource-optimization-contract.ts`
 * dosyasından devralınır.
 */

import { type CloudJobState } from './cloud-resource-contract.ts'
import {
  type LeaseState,
  type QuotaStatus,
  type QuotaView,
  assertQuotaFailClosed,
} from './resource-optimization-contract.ts'

export { type CloudJobState, type LeaseState, type QuotaStatus, type QuotaView }

/** Bu modül hiçbir kurtarma uygulamaz. Sabit `false`; çağıran geçersiz kılamaz. */
export const recoveryPerformed = false as const

/** "gerçek egress yetkisi yok" (V6-XPH-0029 OPS-003 maddesi). Sabit `false`. */
export const realEgressAuthorized = false as const

/** "no paid fallback or keepalive" — ücretli kaçış yolu ve yapay canlı tutma yok. */
export const paidFallbackApproved = false as const

// ---------------------------------------------------------------------------
// V6-XPH-0015 — manifest, atomik checksum, partition bütünlüğü
// ---------------------------------------------------------------------------

export interface PartitionRecord {
  /** Parça sırası; 0'dan başlar ve kesintisiz olmak zorundadır. */
  index: number
  /** Parçanın kendi içeriğinin sha256'sı. Çağıran hesaplar; bu modül yeniden hesaplamaz. */
  sha256: string
  byteLength: number
}

export interface CheckpointManifest {
  runId: string
  /** Beklenen toplam parça sayısı. Parça listesinden TÜRETİLMEZ; bağımsız beyandır. */
  expectedPartitions: number
  partitions: readonly PartitionRecord[]
  /** Manifestin kendi atomik checksum'ı: tüm parça digest'lerinin bağlayıcı özeti. */
  manifestSha256: string
  /** Yazımın atomik tamamlandığı an. Yarım yazılmış manifest bu alanı taşıyamaz. */
  committedAt: string | null
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/

/**
 * "Manifest, atomik checksum, eksik/çift/uyumsuz partition reddi" — bulgunun kabul metninin
 * dört maddesinden üçü burada.
 *
 * Reddedilenler: atomik olarak commit edilmemiş manifest (yarım yazım, `committedAt` null),
 * beyan edilen sayıyla eşleşmeyen parça sayısı (EKSİK ya da FAZLA), tekrar eden index (ÇİFT),
 * boşluklu index dizisi (eksik parça), geçersiz digest biçimi ve pozitif olmayan bayt uzunluğu.
 *
 * `expectedPartitions` bilerek bağımsız bir beyandır: parça listesinden türetilseydi "eksik
 * parça" kavramı tanımsız olurdu — liste neyse o kabul edilirdi.
 */
export function assertManifestIntegrity(manifest: CheckpointManifest): void {
  if (!manifest.runId) throw new Error('manifest has no run id')
  if (!manifest.committedAt) {
    throw new Error('manifest was not atomically committed; a partial write is not a checkpoint')
  }
  if (!SHA256_PATTERN.test(manifest.manifestSha256)) throw new Error('manifest checksum is not a sha256 digest')
  if (!Number.isInteger(manifest.expectedPartitions) || manifest.expectedPartitions <= 0) {
    throw new Error('manifest declares no usable partition count')
  }
  if (manifest.partitions.length !== manifest.expectedPartitions) {
    throw new Error(
      `partition count ${manifest.partitions.length} does not match the declared ${manifest.expectedPartitions}`,
    )
  }
  const seen = new Set<number>()
  for (const partition of manifest.partitions) {
    if (!Number.isInteger(partition.index) || partition.index < 0) {
      throw new Error('partition carries an invalid index')
    }
    if (seen.has(partition.index)) throw new Error(`duplicate partition index ${partition.index}`)
    seen.add(partition.index)
    if (!SHA256_PATTERN.test(partition.sha256)) {
      throw new Error(`partition ${partition.index} checksum is not a sha256 digest`)
    }
    if (!Number.isInteger(partition.byteLength) || partition.byteLength <= 0) {
      throw new Error(`partition ${partition.index} declares no usable byte length`)
    }
  }
  for (let i = 0; i < manifest.expectedPartitions; i += 1) {
    if (!seen.has(i)) throw new Error(`missing partition index ${i}`)
  }
}

export interface RestoredArtifact {
  /** Kalıcı depolamadan geri okunan baytların digest'i. */
  restoredSha256: string
  restoredByteLength: number
  /** Depolamanın kendi bildirdiği digest (ör. GitHub artifact API'sinin sha256 alanı). */
  storageReportedSha256: string | null
  /** Retention bitiş zamanı. Süresi dolmuş bir artifact geri yükleme kanıtı olamaz. */
  expiresAt: string | null
  expired: boolean
}

/**
 * "gerçek yetkili kalıcı depolama/retention, checkpoint kurtarma, baytlar ve özgün bütünlük"
 * (XPH-0015'in OPS-003 maddesi) — geri yüklemenin kanıt sayılma koşulu.
 *
 * Geri okunan baytların digest'i beklenenle birebir eşleşmek zorundadır; depolama kendi
 * digest'ini bildiriyorsa o da eşleşmelidir (iki bağımsız tanığın çelişmesi, sessizce
 * geçiştirilecek bir ayrıntı değil, bütünlük ihlalidir). Süresi dolmuş ya da bitiş zamanı
 * olmayan bir artifact geri yükleme kanıtı olamaz: retention'ı bilinmeyen depolama, kalıcı
 * depolama değildir.
 */
export function assertRestoredBytesMatch(expected: PartitionRecord, restored: RestoredArtifact): void {
  if (restored.expired) throw new Error('restored artifact has expired; it is not recovery evidence')
  if (!restored.expiresAt) throw new Error('restored artifact declares no retention expiry')
  if (!SHA256_PATTERN.test(restored.restoredSha256)) throw new Error('restored digest is not a sha256 digest')
  if (restored.restoredSha256 !== expected.sha256) {
    throw new Error('restored bytes do not match the manifest digest')
  }
  if (restored.restoredByteLength !== expected.byteLength) {
    throw new Error('restored byte length does not match the manifest')
  }
  if (restored.storageReportedSha256 !== null && restored.storageReportedSha256 !== restored.restoredSha256) {
    throw new Error('storage-reported digest contradicts the restored bytes')
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0015 — idempotent resume
// ---------------------------------------------------------------------------

export type ResumeOutcome = 'RESUMED' | 'RESTARTED' | 'BLOCKED'

export interface ResumeAttempt {
  attempt: number
  outcome: ResumeOutcome
  /** Bu denemede tamamlanmış sayılan parça index'leri. */
  completedPartitions: readonly number[]
}

/**
 * "idempotent resume" — aynı checkpoint'ten iki kez devam etmek, işi iki kez yapmamalı.
 *
 * Tamamlanmış parça kümesi denemeler arasında yalnız BÜYÜYEBİLİR: bir denemede tamamlanmış
 * sayılan parça, sonraki denemede tamamlanmamışa dönemez (bu, işin yeniden yapıldığı ya da
 * ilerlemenin kaybolduğu anlamına gelir). Tek istisna RESTARTED'tır: bozuk checkpoint sonrası
 * bilinçli sıfırdan başlama, boş bir kümeyle başlamak zorundadır — sessizce kısmi ilerleme
 * taşıyan bir "restart" ne resume ne restart'tır. BLOCKED terminaldir; sonrasında deneme gelemez.
 */
export function assertIdempotentResume(attempts: readonly ResumeAttempt[]): void {
  if (attempts.length === 0) throw new Error('resume history is empty')
  let previous = new Set<number>()
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i] as ResumeAttempt
    if (attempt.attempt !== i + 1) throw new Error(`resume attempt ${attempt.attempt} is out of order`)
    if (i > 0 && (attempts[i - 1] as ResumeAttempt).outcome === 'BLOCKED') {
      throw new Error('a blocked resume is terminal; no further attempt may follow')
    }
    const current = new Set(attempt.completedPartitions)
    if (current.size !== attempt.completedPartitions.length) {
      throw new Error(`resume attempt ${attempt.attempt} double-counts a partition`)
    }
    if (attempt.outcome === 'RESTARTED') {
      if (current.size !== 0) throw new Error(`restart at attempt ${attempt.attempt} carries partial progress`)
    } else {
      for (const index of previous) {
        if (!current.has(index)) {
          throw new Error(`resume attempt ${attempt.attempt} lost completed partition ${index}`)
        }
      }
    }
    previous = current
  }
}

// ---------------------------------------------------------------------------
// Kesinti sınıfları ve fail-closed değerlendirme
// ---------------------------------------------------------------------------

/** Master Plan s.41'in saydığı kesinti kaynakları, birebir. */
export type InterruptionCause =
  | 'GITHUB_OUTAGE'
  | 'QUOTA_EXCEEDED'
  | 'DATASET_ERROR'
  | 'ARTIFACT_HASH_MISMATCH'
  | 'STALE_MODEL'
  | 'CLOCK_SKEW'
  | 'RETENTION_EXPIRED'
  | 'CHECKPOINT_CORRUPT'

/** Plan satırının iki izinli sonucu: yeni işlem vetosu ya da doğrulanmış eski modele fallback. */
export type InterruptionAction = 'VETO_NEW_TRADES' | 'FALLBACK_VERIFIED_MODEL' | 'CONTINUE'

export interface ModelFallbackCandidate {
  modelId: string
  /** Modelin kendi doğrulanmış kabul kanıtı. Doğrulanmamış bir model fallback hedefi olamaz. */
  verifiedEvidenceRef: string | null
  /** Modelin eğitildiği/kabul edildiği an. */
  verifiedAt: string | null
  /** Kaynak bayrağı: bu aday bir kesintiden etkilenmiş çalışmadan gelmiş olamaz. */
  producedByInterruptedRun: boolean
}

/**
 * "doğrulanmış eski modele fallback" — anahtar kelime DOĞRULANMIŞ.
 *
 * Bir fallback adayı kendi doğrulanmış kanıt referansını ve doğrulama zamanını taşımak
 * zorundadır; kesintiye uğramış bir çalışmadan çıkmış aday hiçbir koşulda hedef olamaz — aksi
 * hâlde kesintinin bozduğu şeye geri düşülmüş olur. Bu, V6-LRN-004'ün champion-challenger
 * disiplininin kesinti tarafındaki karşılığıdır.
 */
export function assertFallbackModelVerified(candidate: ModelFallbackCandidate): void {
  if (!candidate.modelId) throw new Error('fallback candidate has no model id')
  if (candidate.producedByInterruptedRun) {
    throw new Error(`fallback candidate ${candidate.modelId} came from an interrupted run`)
  }
  if (!candidate.verifiedEvidenceRef) {
    throw new Error(`fallback candidate ${candidate.modelId} carries no verified evidence`)
  }
  if (!candidate.verifiedAt) {
    throw new Error(`fallback candidate ${candidate.modelId} carries no verification time`)
  }
}

export interface ClockSkewObservation {
  /** Yerel saat ile güvenilir kaynak arasındaki fark (ms). İşaretli: negatif de olabilir. */
  skewMs: number | null
  /** Kabul edilen üst sınır (ms). Çağıran verir; gizli sabit yok. */
  toleranceMs: number
  source: string | null
}

/**
 * "clock skew" — ölçülmemiş saat kayması, kabul edilebilir saat kayması değildir.
 *
 * `skewMs` null ise (ölçüm yok) fail-closed reddedilir; bu, V6-OPS-001'in
 * `assertNoValueWithoutMeasurement` disiplininin zaman tarafındaki karşılığıdır. Kaynağı
 * adlandırılmamış bir kayma ölçümü de kanıt sayılmaz: neye göre kaydığı bilinmeyen bir saat,
 * ölçülmüş sayılmaz.
 */
export function assertClockSkewWithinTolerance(observation: ClockSkewObservation): void {
  if (!Number.isFinite(observation.toleranceMs) || observation.toleranceMs <= 0) {
    throw new Error('clock skew tolerance must be positive')
  }
  if (observation.skewMs === null) {
    throw new Error('clock skew is not measured; fail closed')
  }
  if (!Number.isFinite(observation.skewMs)) throw new Error('clock skew measurement is not a finite number')
  if (!observation.source) throw new Error('clock skew measurement names no reference source')
  if (Math.abs(observation.skewMs) > observation.toleranceMs) {
    throw new Error(`clock skew ${observation.skewMs} ms exceeds the ${observation.toleranceMs} ms tolerance`)
  }
}

export interface InterruptionAssessment {
  cause: InterruptionCause
  jobState: CloudJobState
  /** Kota görünümü; V6-OPS-002'nin fail-closed kuralı yeniden uygulanır. */
  quota: QuotaView
  /** Paylaşılan lease'in kesinti anındaki durumu. */
  leaseState: LeaseState
  manifest: CheckpointManifest | null
  clockSkew: ClockSkewObservation
  fallbackCandidate: ModelFallbackCandidate | null
}

export interface InterruptionDecision {
  action: InterruptionAction
  /** Reddedilen her koşul ayrı ayrı; ilk hatada durulmaz. */
  blockingReasons: readonly string[]
  /** Türetilir: CONTINUE yalnız hiçbir engelleyici neden yokken mümkündür. */
  mayContinue: boolean
}

/**
 * "Kesinti/kota/retention/checkpoint/artifact hatasında fail closed" — görevin kendi kabul metni.
 *
 * Değerlendirme hiçbir koşulda CONTINUE'ya varsayılan olarak düşmez: her engelleyici koşul
 * toplanır ve bir tane bile varsa sonuç ya VETO_NEW_TRADES ya da doğrulanmış bir aday varsa
 * FALLBACK_VERIFIED_MODEL olur. Doğrulanmış aday yoksa veto edilir — "doğrulanmamış modele
 * düşmektense yeni işlem açma" kuralı yapısal hale gelir.
 *
 * Bu fonksiyon hiçbir emri veto etmez ve hiçbir modeli geri almaz; yalnız hangi sonucun gerekli
 * olduğunu söyler.
 */
export function evaluateInterruption(assessment: InterruptionAssessment): InterruptionDecision {
  const blockingReasons: string[] = []
  const record = (label: string, check: () => void): void => {
    try {
      check()
    } catch (error) {
      blockingReasons.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // Kesinti nedeninin kendisi her zaman engelleyicidir; sınıfı kayda geçer.
  blockingReasons.push(`cause: ${assessment.cause}`)

  record('quota', () => assertQuotaFailClosed(assessment.quota))
  record('clock skew', () => assertClockSkewWithinTolerance(assessment.clockSkew))
  record('manifest', () => {
    if (!assessment.manifest) throw new Error('no checkpoint manifest is present')
    assertManifestIntegrity(assessment.manifest)
  })
  record('lease', () => {
    if (assessment.leaseState === 'HELD') {
      throw new Error('a lease is still held across the interruption; it must be released or revoked first')
    }
  })

  let action: InterruptionAction = 'VETO_NEW_TRADES'
  if (blockingReasons.length === 1 && blockingReasons[0] === `cause: ${assessment.cause}`) {
    // Yalnız kesinti nedeni var, başka hiçbir ihlal yok: doğrulanmış adaya düşülebilir.
    if (assessment.fallbackCandidate) {
      try {
        assertFallbackModelVerified(assessment.fallbackCandidate)
        action = 'FALLBACK_VERIFIED_MODEL'
      } catch (error) {
        blockingReasons.push(`fallback: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  } else if (assessment.fallbackCandidate) {
    try {
      assertFallbackModelVerified(assessment.fallbackCandidate)
    } catch (error) {
      blockingReasons.push(`fallback: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return { action, blockingReasons, mayContinue: false }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface InterruptionFallbackSnapshot {
  generatedAt: string
  decision: InterruptionDecision
  /** Türetilir, beyan edilmez. */
  manifestIntact: boolean
  /** Sabit `false`; bu modül hiçbir kurtarma uygulamaz. */
  recoveryPerformed: false
  /** Sabit `false`; gerçek egress yetkisi yoktur. */
  realEgressAuthorized: false
  /** Sabit `0`; bu modül hiçbir emri veto etmez, yalnız gerekliliğini bildirir. */
  tradesVetoed: 0
}

export function buildInterruptionFallbackSnapshot(input: {
  generatedAt: string
  assessment: InterruptionAssessment
}): InterruptionFallbackSnapshot {
  if (!input.generatedAt) throw new Error('snapshot requires a generation time')
  const decision = evaluateInterruption(input.assessment)
  let manifestIntact = false
  if (input.assessment.manifest) {
    try {
      assertManifestIntegrity(input.assessment.manifest)
      manifestIntact = true
    } catch {
      manifestIntact = false
    }
  }
  return {
    generatedAt: input.generatedAt,
    decision,
    manifestIntact,
    recoveryPerformed: false,
    realEgressAuthorized: false,
    tradesVetoed: 0,
  }
}
