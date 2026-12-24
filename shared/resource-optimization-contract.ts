/**
 * V6-OPS-002 — Kaynak optimizasyonu (Master Plan s.41)
 *
 * Görev kapsamı: "Ortak lease, batch/thread/memory guard, CPU fallback; dinamik VRAM fizibilite ve
 * ayrı onay." Ayrıntı: docs/v6/CLOUD_BACKTEST_PROTOCOL.md.
 *
 * Bu modül hiçbir kaynağı tahsis etmez, hiçbir job başlatmaz, hiçbir lease almaz ve hiçbir ayarı
 * değiştirmez. Yaptığı tek şey, kaynak kabulünü YAPISAL hale getirmektir: bir işin çalıştırılmaya
 * kabul edilebilmesi için hangi ölçüm ve güvencelerin bulunması gerektiğini, hangi iddiaların
 * kanıtsız sayılacağını ve hangi birleşimlerin fail-closed reddedileceğini tanımlar.
 *
 * Üç gelen bulgunun kabul maddeleri burada karşılanır:
 *
 *  - V6-XPH-0016 (HIGH, blocking) "Hosted runner kapasitesi ve süre bütçesi" — kabul: "Gerçek
 *    CPU/RAM/disk preflight, 60–120 dk hedef/6 saat hard limit, soft deadline/upload rezervi."
 *  - V6-XPH-0006 (MEDIUM) "Strategy queue does not establish total worker/native thread budget or
 *    bounded queue age" — kabul: sınırlı kuyruk/yaş, süreç sahipliği, native thread bütçesi.
 *  - V6-XPH-0018 (MEDIUM) "GPU kaynak paylaşımı ve ağır yerel sınıf değerlendirmesi" — kabul:
 *    "Mevcut limitlerde lease/VRAM guard, CPU fallback, benchmark; dinamik paylaşım fizibilitesi
 *    ayrı onay."
 *
 * Hiçbir değer yeniden hesaplanmaz. Bütçeler V6-OPS-001'in `host-measurement-contract.ts`
 * dosyasındaki `RESOURCE_BUDGETS`'ten, süreç kapsamı ve kota alanları V6-UIX-004'ün
 * `cloud-resource-contract.ts` dosyasından olduğu gibi devralınır.
 */

import {
  type MeasurementSource,
  type MeasurementStatus,
  type ResourceMeasurement,
  RESOURCE_BUDGETS,
  assertNoValueWithoutMeasurement,
} from './host-measurement-contract.ts'

import { type ProcessScope } from './cloud-resource-contract.ts'

export { type MeasurementSource, type MeasurementStatus, type ResourceMeasurement, type ProcessScope }

/**
 * Bu modül hiçbir optimizasyonu uygulamaz. Sabit `false`; çağıran geçersiz kılamaz.
 * V6-OPS-001'in `componentsActivated: 0` disiplininin bu görevdeki karşılığı.
 */
export const optimizationApplied = false as const

/**
 * "dinamik VRAM yalnız OPS-002 fizibilite adayı, ayrı onay" (CLOUD_BACKTEST_PROTOCOL.md).
 * Fizibilite değerlendirmesi onay DEĞİLDİR; sabit `false`.
 */
export const dynamicVramApproved = false as const

/** "ücretli runner ... yok" (CLD-005). Sabit `false`. */
export const paidRunnerApproved = false as const

// ---------------------------------------------------------------------------
// V6-XPH-0016 — hosted runner kapasitesi
// ---------------------------------------------------------------------------

/**
 * CLOUD_BACKTEST_PROTOCOL.md'nin 09.12.2026 tarihli kayıtlı referansı. Bunlar REFERANS değerlerdir,
 * ÖLÇÜM değildir: protokol "Gerçek kullanılabilir CPU/RAM/disk ve image overhead her job başlangıcında
 * ölçülür" der. `assertRunnerCapacityMeasured` bu ayrımı zorunlu kılar.
 */
export const RUNNER_REFERENCE = Object.freeze({
  PUBLIC_X64_LINUX: Object.freeze({ vcpu: 4, ramGiB: 16, diskGB: 14, gpu: false }),
  PRIVATE_X64_LINUX: Object.freeze({ vcpu: 2, ramGiB: 8, diskGB: 14, gpu: false }),
})

export type RunnerClass = 'PUBLIC_X64_LINUX' | 'PRIVATE_X64_LINUX' | 'UNKNOWN'

/** "Hosted job en çok 6 saat" — dış hard limit, hedef değil. */
export const HARD_LIMIT_MINUTES = 360 as const
/** "V1.1 60–120 dk job timeout hedefi". */
export const TARGET_TIMEOUT_MIN_MINUTES = 60 as const
export const TARGET_TIMEOUT_MAX_MINUTES = 120 as const

export interface RunnerPreflight {
  runnerClass: RunnerClass
  /** Her biri kendi ölçümünü taşır; referans değer ölçüm yerine geçemez. */
  cpu: ResourceMeasurement
  ram: ResourceMeasurement
  disk: ResourceMeasurement
  /** Image overhead de ölçülür; protokol bunu ayrıca adlandırır. */
  imageOverheadGB: ResourceMeasurement
}

/**
 * "Gerçek CPU/RAM/disk preflight" — XPH-0016'nın kabul metninin ilk maddesi.
 *
 * Bir preflight'ın kabul sayılabilmesi için dört ölçümün de MEASURED olması ve kaynağının
 * `CI_RUNNER` olması gerekir. Kayıtlı referans değerler (RUNNER_REFERENCE) hiçbir koşulda ölçüm
 * yerine geçmez: `SYNTHETIC` ya da `TARGET_HOST` kaynaklı bir değer runner preflight'ı sayılmaz.
 * Bu, V6-OPS-001'deki `assertCiRunnerIsNotHostMeasurement` kuralının tam tersi yönüdür — iki
 * ölçüm evreni birbirinin yerine kullanılamaz.
 *
 * `runnerClass === 'UNKNOWN'` iken preflight kabul edilemez: hangi kapasite sınıfında olduğunu
 * bilmeyen bir iş, bütçesini de bilemez.
 */
export function assertRunnerCapacityMeasured(preflight: RunnerPreflight): void {
  if (preflight.runnerClass === 'UNKNOWN') throw new Error('runner class UNKNOWN; preflight cannot be accepted')
  const entries: readonly (readonly [string, ResourceMeasurement])[] = [
    ['cpu', preflight.cpu],
    ['ram', preflight.ram],
    ['disk', preflight.disk],
    ['imageOverheadGB', preflight.imageOverheadGB],
  ]
  for (const [label, measurement] of entries) {
    assertNoValueWithoutMeasurement(measurement)
    if (measurement.status !== 'MEASURED') throw new Error(`runner ${label} not measured`)
    if (measurement.source !== 'CI_RUNNER') {
      throw new Error(`runner ${label} source ${measurement.source} is not a runner measurement`)
    }
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0016 — süre bütçesi, soft deadline ve upload rezervi
// ---------------------------------------------------------------------------

/** "Süre tahmini init/data/compute/checkpoint/upload dahil" — beşi de zorunlu. */
export type DurationPhase = 'INIT' | 'DATA' | 'COMPUTE' | 'CHECKPOINT' | 'UPLOAD'

const durationPhases: readonly DurationPhase[] = ['INIT', 'DATA', 'COMPUTE', 'CHECKPOINT', 'UPLOAD']

export interface DurationEstimate {
  phase: DurationPhase
  minutes: number
  /** Protokolün istediği "belirsizlik payı". */
  uncertaintyMinutes: number
}

export interface TimeBudget {
  /** İşe atanan job timeout'u (dakika). */
  jobTimeoutMinutes: number
  /** Ölçümle belirlenen güvenli soft deadline (dakika). */
  softDeadlineMinutes: number
  /** Ölçümle belirlenen artifact yükleme payı. UNKNOWN ise iş kabul edilemez. */
  uploadReserve: ResourceMeasurement
  estimates: readonly DurationEstimate[]
}

/**
 * "6 saat hedef değil dış hard limit": job timeout'u hard limite eşitlenemez ya da üstüne
 * çıkarılamaz, ve 60–120 dk hedef aralığının dışına taşamaz. Hard limite dayanan bir iş,
 * limite ulaştığında "sonlandırılır ve başarısız olur" — yani hard limit bir bütçe değildir.
 */
export function assertHardLimitIsNotATarget(budget: TimeBudget): void {
  if (!Number.isFinite(budget.jobTimeoutMinutes) || budget.jobTimeoutMinutes <= 0) {
    throw new Error('job timeout must be a positive number of minutes')
  }
  if (budget.jobTimeoutMinutes >= HARD_LIMIT_MINUTES) {
    throw new Error('job timeout may not reach the 6 hour hard limit; it is not a target')
  }
  if (budget.jobTimeoutMinutes > TARGET_TIMEOUT_MAX_MINUTES) {
    throw new Error('job timeout exceeds the 60-120 minute target window')
  }
  if (budget.jobTimeoutMinutes < TARGET_TIMEOUT_MIN_MINUTES) {
    throw new Error('job timeout is below the 60-120 minute target window')
  }
}

/**
 * "Süre tahmini init/data/compute/checkpoint/upload dahil": beş fazın tamamı bulunmak zorundadır,
 * hiçbiri tekrarlanamaz ve her biri belirsizlik payı taşımak zorundadır. Eksik faz, süreyi olduğundan
 * kısa gösteren sessiz bir tahmin üretir — fail-closed reddedilir.
 */
export function assertDurationEstimateComplete(budget: TimeBudget): void {
  const seen = new Set<DurationPhase>()
  for (const estimate of budget.estimates) {
    if (!durationPhases.includes(estimate.phase)) throw new Error(`unknown duration phase ${estimate.phase}`)
    if (seen.has(estimate.phase)) throw new Error(`duplicate duration phase ${estimate.phase}`)
    seen.add(estimate.phase)
    if (!Number.isFinite(estimate.minutes) || estimate.minutes < 0) {
      throw new Error(`duration phase ${estimate.phase} has an invalid estimate`)
    }
    if (!Number.isFinite(estimate.uncertaintyMinutes) || estimate.uncertaintyMinutes < 0) {
      throw new Error(`duration phase ${estimate.phase} carries no uncertainty margin`)
    }
  }
  for (const phase of durationPhases) {
    if (!seen.has(phase)) throw new Error(`duration estimate is missing phase ${phase}`)
  }
}

/**
 * "güvenli soft deadline ve artifact yükleme payı ölçümle belirlenir" — XPH-0016'nın kabul
 * metninin üçüncü maddesi.
 *
 * Upload rezervi ölçülmemişse iş kabul edilemez (tahmini bir pay, pay değildir). Soft deadline,
 * job timeout'undan en az rezerv kadar önce olmak zorundadır: aksi hâlde iş hesaplamayı bitirir
 * ama artifact'ı yükleyemeden sonlandırılır; bu, V6-UIX-004'ün `assertNoFakeCloudSuccess`
 * kuralının süre tarafındaki karşılığıdır — yüklenememiş sonuç, sonuç değildir.
 *
 * Ayrıca en kötü hâl (tahmin + belirsizlik payı toplamı) soft deadline'ı aşamaz: belirsizlik payı
 * hesaba katılmayan bir soft deadline, ortalamada tutup uçlarda kaybeder.
 */
export function assertSoftDeadlineLeavesUploadReserve(budget: TimeBudget): void {
  assertNoValueWithoutMeasurement(budget.uploadReserve)
  if (budget.uploadReserve.status !== 'MEASURED' || budget.uploadReserve.value === null) {
    throw new Error('upload reserve is not measured; job cannot be admitted')
  }
  if (budget.uploadReserve.value <= 0) throw new Error('upload reserve must be positive')
  if (!Number.isFinite(budget.softDeadlineMinutes) || budget.softDeadlineMinutes <= 0) {
    throw new Error('soft deadline must be a positive number of minutes')
  }
  if (budget.softDeadlineMinutes + budget.uploadReserve.value > budget.jobTimeoutMinutes) {
    throw new Error('soft deadline does not leave the measured upload reserve before the job timeout')
  }
  const worstCase = budget.estimates.reduce((total, e) => total + e.minutes + e.uncertaintyMinutes, 0)
  if (worstCase > budget.softDeadlineMinutes) {
    throw new Error('worst-case duration estimate exceeds the soft deadline')
  }
}

// ---------------------------------------------------------------------------
// Ortak atomik lease — iki bot arasında paylaşılan kapasite
// ---------------------------------------------------------------------------

export type LeaseState = 'UNHELD' | 'HELD' | 'RELEASED' | 'REVOKED' | 'EXPIRED'

/** Paylaşılan kaynak sınıfları. İki bot (Hisse ve Kripto) aynı fiziksel hostu paylaşır. */
export type SharedResource = 'GPU_VRAM' | 'HEAVY_WORKER_SLOT' | 'HOT_DISK'

export interface Lease {
  resource: SharedResource
  state: LeaseState
  /** HELD iken zorunlu: lease'i kimin tuttuğu. Sessiz sahiplik yok. */
  holder: string | null
  acquiredAt: string | null
  /** HELD iken zorunlu: süresiz lease, geri alınamayan lease demektir. */
  expiresAt: string | null
}

/**
 * "Ortak lease" — atomiklik burada yapısal hale gelir.
 *
 * Bir kaynak sınıfı için aynı anda en fazla BİR tane HELD lease bulunabilir. İki bot aynı kaynağı
 * aynı anda tutuyor görünüyorsa bu bir çifte tahsistir ve reddedilir. HELD bir lease sahibini,
 * alınma zamanını ve bitiş zamanını taşımak zorundadır; bitiş zamanı alınma zamanından sonra
 * olmalıdır. HELD olmayan bir lease ise sahip ya da zaman taşıyamaz — serbest bir kaynağın
 * sahibi yoktur.
 */
export function assertLeaseAtomic(leases: readonly Lease[]): void {
  const held = new Map<SharedResource, string>()
  for (const lease of leases) {
    if (lease.state === 'HELD') {
      if (!lease.holder) throw new Error(`held lease on ${lease.resource} has no holder`)
      if (!lease.acquiredAt || !lease.expiresAt) {
        throw new Error(`held lease on ${lease.resource} has no acquisition or expiry time`)
      }
      if (Date.parse(lease.expiresAt) <= Date.parse(lease.acquiredAt)) {
        throw new Error(`held lease on ${lease.resource} expires before it was acquired`)
      }
      const existing = held.get(lease.resource)
      if (existing !== undefined) {
        throw new Error(`double grant on ${lease.resource}: held by both ${existing} and ${lease.holder}`)
      }
      held.set(lease.resource, lease.holder)
    } else if (lease.state === 'UNHELD') {
      if (lease.holder || lease.acquiredAt || lease.expiresAt) {
        throw new Error(`unheld lease on ${lease.resource} carries holder or timing`)
      }
    }
  }
}

const leaseTransitions: Readonly<Record<LeaseState, readonly LeaseState[]>> = Object.freeze({
  UNHELD: ['HELD'],
  HELD: ['RELEASED', 'REVOKED', 'EXPIRED'],
  RELEASED: ['UNHELD'],
  REVOKED: ['UNHELD'],
  EXPIRED: ['UNHELD'],
})

/**
 * Lease yaşam döngüsü: bir lease yalnız UNHELD'den alınabilir ve yalnız RELEASED/REVOKED/EXPIRED
 * ile biter; biten bir lease doğrudan yeniden HELD olamaz, önce UNHELD'e dönmek zorundadır.
 * "iptal" ve "geri alma" (REVOKED) bu yüzden ayrı birer terminal durumdur: geri alınmış bir
 * lease'in sessizce sürmesi mümkün değildir.
 */
export function assertLeaseHistoryConsistent(history: readonly LeaseState[]): void {
  if (history.length === 0) throw new Error('lease history is empty')
  if (history[0] !== 'UNHELD') throw new Error('lease history must start UNHELD')
  for (let i = 1; i < history.length; i += 1) {
    const previous = history[i - 1] as LeaseState
    const next = history[i] as LeaseState
    if (!leaseTransitions[previous].includes(next)) {
      throw new Error(`invalid lease transition ${previous} -> ${next}`)
    }
  }
}

// ---------------------------------------------------------------------------
// Kota — fail-closed
// ---------------------------------------------------------------------------

export type QuotaStatus = 'WITHIN_QUOTA' | 'EXHAUSTED' | 'UNKNOWN'

export interface QuotaView {
  status: QuotaStatus
  /** WITHIN_QUOTA iken zorunlu; diğer her durumda null. */
  remainingMinutes: number | null
  observedAt: string | null
}

/**
 * "kota aşma ... yok" ve "ücretsiz kota/entitlement değişebilir" — kota fail-closed okunur.
 *
 * Bilinmeyen kota, yeterli kota değildir: UNKNOWN ya da EXHAUSTED iken iş kabul edilemez.
 * WITHIN_QUOTA iddiası kendi kalan süresini ve gözlem zamanını taşımak zorundadır; kalan süresi
 * olmayan bir "kota var" iddiası kanıtsızdır. Ücretli runner hiçbir koşulda çıkış yolu değildir.
 */
export function assertQuotaFailClosed(quota: QuotaView): void {
  if (quota.status === 'UNKNOWN') throw new Error('quota UNKNOWN; fail closed, job cannot be admitted')
  if (quota.status === 'EXHAUSTED') throw new Error('quota exhausted; no paid fallback is approved')
  if (quota.remainingMinutes === null || !Number.isFinite(quota.remainingMinutes)) {
    throw new Error('within-quota claim carries no remaining minutes')
  }
  if (quota.remainingMinutes <= 0) throw new Error('within-quota claim contradicts its own remaining minutes')
  if (!quota.observedAt) throw new Error('within-quota claim carries no observation time')
}

// ---------------------------------------------------------------------------
// Guard'lar — timeout / OOM / disk
// ---------------------------------------------------------------------------

export type GuardId = 'TIMEOUT' | 'OOM' | 'DISK'

/** Beyan edilmiş bir guard, uygulanmış bir guard değildir. */
export type GuardState = 'ENFORCED' | 'DECLARED_ONLY' | 'ABSENT'

export interface Guard {
  id: GuardId
  state: GuardState
  /** ENFORCED iken zorunlu: guard'ın hangi eşikte devreye girdiği. */
  threshold: number | null
  /** ENFORCED iken zorunlu: uygulamanın nerede kanıtlandığı. */
  evidenceRef: string | null
}

const guardIds: readonly GuardId[] = ['TIMEOUT', 'OOM', 'DISK']

/**
 * "timeout/OOM/disk guard" — XPH-0016'nın retest_plan'inin ("timeout/OOM/disk enforcement ...
 * mandatory") doğrudan karşılığı.
 *
 * Üç guard'ın da bulunması ve ENFORCED olması şarttır. `DECLARED_ONLY` kasıtlı olarak ayrı bir
 * durumdur: plan kaydı guard değildir. ENFORCED bir guard eşiğini ve kanıt referansını taşımak
 * zorundadır; eşiksiz bir guard hiçbir zaman devreye girmez, kanıtsız bir guard ise yalnız bir
 * iddiadır.
 */
export function assertGuardsEnforced(guards: readonly Guard[]): void {
  const byId = new Map<GuardId, Guard>()
  for (const guard of guards) {
    if (!guardIds.includes(guard.id)) throw new Error(`unknown guard ${guard.id}`)
    if (byId.has(guard.id)) throw new Error(`duplicate guard ${guard.id}`)
    byId.set(guard.id, guard)
  }
  for (const id of guardIds) {
    const guard = byId.get(id)
    if (!guard) throw new Error(`guard ${id} is absent`)
    if (guard.state !== 'ENFORCED') throw new Error(`guard ${id} is ${guard.state}, not ENFORCED`)
    if (guard.threshold === null || !Number.isFinite(guard.threshold) || guard.threshold <= 0) {
      throw new Error(`enforced guard ${id} carries no usable threshold`)
    }
    if (!guard.evidenceRef) throw new Error(`enforced guard ${id} carries no evidence reference`)
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0006 — worker / native thread bütçesi ve sınırlı kuyruk yaşı
// ---------------------------------------------------------------------------

export interface WorkerBudgetView {
  scope: ProcessScope
  /** Bu kapsamdaki ağır worker sayısı. */
  heavyWorkers: number
  /** Protokolün ayrıca adlandırdığı native thread bütçesi. */
  nativeThreadLimit: number | null
  /** Süreç sahipliği: XPH-0006 "process ownership" der; sahipsiz worker sayılamaz. */
  ownerProcess: string | null
}

/**
 * "total worker/native thread budget" — XPH-0006'nın başlığındaki eksiklik.
 *
 * Bütçe TOPLAM üzerinden okunur: LIVE ve RESEARCH kapsamlarının ağır worker toplamı
 * `RESOURCE_BUDGETS.HEAVY_WORKERS` (4) değerini aşamaz. Kapsam başına ayrı ayrı bakmak, bulgunun
 * tam olarak işaret ettiği boşluktur — ikisi de kendi başına sınır içindeyken toplam sınırı
 * aşabilir. Her kapsam kendi sahip sürecini ve native thread sınırını beyan etmek zorundadır;
 * `null` bir thread sınırı "sınırsız" demektir ve kabul edilmez.
 */
export function assertWorkerBudgetBounded(views: readonly WorkerBudgetView[]): void {
  const budget = RESOURCE_BUDGETS.HEAVY_WORKERS
  if (budget === null) throw new Error('heavy worker budget is not defined')
  const seen = new Set<ProcessScope>()
  let total = 0
  for (const view of views) {
    if (seen.has(view.scope)) throw new Error(`duplicate worker budget scope ${view.scope}`)
    seen.add(view.scope)
    if (!Number.isInteger(view.heavyWorkers) || view.heavyWorkers < 0) {
      throw new Error(`invalid heavy worker count for ${view.scope}`)
    }
    if (!view.ownerProcess) throw new Error(`worker budget for ${view.scope} declares no owning process`)
    if (view.nativeThreadLimit === null) {
      throw new Error(`worker budget for ${view.scope} declares no native thread limit`)
    }
    if (!Number.isInteger(view.nativeThreadLimit) || view.nativeThreadLimit <= 0) {
      throw new Error(`invalid native thread limit for ${view.scope}`)
    }
    total += view.heavyWorkers
  }
  if (total > budget) throw new Error(`total heavy workers ${total} exceed the budget of ${budget}`)
}

export interface QueueItemView {
  id: string
  /** Kuyrukta bekleme süresi (saniye). */
  ageSeconds: number
}

/**
 * "bounded queue age" — sınırsız yaşlanan bir kuyruk, iptal edilmiş sayılmayan ama hiçbir zaman
 * çalışmayan işler üretir. Üst sınır pozitif olmak zorundadır ve hiçbir öğe onu aşamaz; aşan öğe
 * sessizce beklemeye devam edemez.
 */
export function assertQueueAgeBounded(items: readonly QueueItemView[], maxAgeSeconds: number): void {
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new Error('queue age bound must be a positive number of seconds')
  }
  const ids = new Set<string>()
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`duplicate queue item ${item.id}`)
    ids.add(item.id)
    if (!Number.isFinite(item.ageSeconds) || item.ageSeconds < 0) {
      throw new Error(`queue item ${item.id} has an invalid age`)
    }
    if (item.ageSeconds > maxAgeSeconds) {
      throw new Error(`queue item ${item.id} exceeds the bounded queue age`)
    }
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0018 — GPU paylaşımı ve CPU fallback
// ---------------------------------------------------------------------------

export interface VramRequest {
  holder: string
  requestedGiB: number
}

/**
 * "Mevcut limitlerde lease/VRAM guard" ve "dinamik ... ayrı onay".
 *
 * Tek bir talep de, eşzamanlı taleplerin toplamı da `RESOURCE_BUDGETS.GPU_VRAM_GIB` (3 GiB)
 * sınırını aşamaz. Sınırın üstüne çıkmak "dinamik VRAM ödünç alma"dır ve `dynamicVramApproved`
 * sabit `false` olduğu için hiçbir çağıran tarafından açılamaz — protokol bunu yalnız fizibilite
 * adayı sayar ve ayrı açık onaya bağlar.
 */
export function assertNoDynamicVramBorrowing(requests: readonly VramRequest[]): void {
  const budget = RESOURCE_BUDGETS.GPU_VRAM_GIB
  if (budget === null) throw new Error('GPU VRAM budget is not defined')
  let total = 0
  for (const request of requests) {
    if (!Number.isFinite(request.requestedGiB) || request.requestedGiB < 0) {
      throw new Error(`invalid VRAM request from ${request.holder}`)
    }
    if (request.requestedGiB > budget) {
      throw new Error(`VRAM request from ${request.holder} exceeds the ${budget} GiB budget`)
    }
    total += request.requestedGiB
  }
  if (total > budget) {
    throw new Error(`concurrent VRAM requests total ${total} GiB and exceed the ${budget} GiB budget`)
  }
}

export type FallbackKind = 'CPU_WITHIN_BUDGET' | 'HEAVY_LOCAL' | 'PAID_RUNNER' | 'NONE'

export interface FallbackDecision {
  /** Başarısız olan bulut işinin kimliği. */
  jobId: string
  kind: FallbackKind
  /** CPU_WITHIN_BUDGET iken zorunlu: hangi bütçe içinde kalındığı. */
  withinBudgetRef: string | null
}

/**
 * "ücretli runner, otomatik ağır yerel fallback ... yok" (CLD-005) ve "Ağır cloud işin otomatik
 * yerel fallback'i yok" (ADR-0005 bölümü).
 *
 * Başarısız bir bulut işi kendiliğinden ağır bir yerel işe dönüşemez: `HEAVY_LOCAL` ve
 * `PAID_RUNNER` reddedilir. İzinli tek fallback, zaten onaylı yerel bütçe içinde kalan CPU
 * fallback'idir ve hangi bütçeye dayandığını göstermek zorundadır. `NONE` — yani işi ertelemek ya
 * da parçalamak — her zaman geçerli bir sonuçtur; protokol "Bütçe yetersizse parçala veya ertele"
 * der.
 */
export function assertNoAutomaticHeavyLocalFallback(decision: FallbackDecision): void {
  if (decision.kind === 'HEAVY_LOCAL') {
    throw new Error(`job ${decision.jobId}: automatic heavy local fallback is not approved`)
  }
  if (decision.kind === 'PAID_RUNNER') {
    throw new Error(`job ${decision.jobId}: paid runner fallback is not approved`)
  }
  if (decision.kind === 'CPU_WITHIN_BUDGET' && !decision.withinBudgetRef) {
    throw new Error(`job ${decision.jobId}: CPU fallback claims no budget reference`)
  }
  if (decision.kind === 'NONE' && decision.withinBudgetRef) {
    throw new Error(`job ${decision.jobId}: no fallback was taken but a budget reference is attached`)
  }
}

// ---------------------------------------------------------------------------
// Kabul kapısı — fail-closed, her engelleyici neden raporlanır
// ---------------------------------------------------------------------------

export interface JobAdmissionInput {
  preflight: RunnerPreflight
  budget: TimeBudget
  quota: QuotaView
  guards: readonly Guard[]
  leases: readonly Lease[]
  workers: readonly WorkerBudgetView[]
}

export interface JobAdmissionResult {
  admitted: boolean
  /** Reddedilen her koşul ayrı ayrı raporlanır; ilk hatada durulmaz. */
  blockingReasons: readonly string[]
}

/**
 * V6-OPS-001'in `assertNoActivationWithoutMeasurement` kalıbının bulut tarafındaki karşılığı:
 * fail-closed ve açıklayıcı. Bir iş yalnız altı koşulun tamamı sağlandığında kabul edilir ve
 * koşullardan biri bile sağlanmazsa gerekçelerin TAMAMI döndürülür — tek bir gerekçeyi düzeltip
 * tekrar denemek yerine eksiğin bütününü görmek içindir.
 *
 * Bu fonksiyon hiçbir işi çalıştırmaz; yalnızca kabul edilebilir olup olmadığını söyler.
 */
export function evaluateJobAdmission(input: JobAdmissionInput): JobAdmissionResult {
  const blockingReasons: string[] = []
  const checks: readonly (readonly [string, () => void])[] = [
    ['runner preflight', () => assertRunnerCapacityMeasured(input.preflight)],
    ['time budget', () => assertHardLimitIsNotATarget(input.budget)],
    ['duration estimate', () => assertDurationEstimateComplete(input.budget)],
    ['upload reserve', () => assertSoftDeadlineLeavesUploadReserve(input.budget)],
    ['quota', () => assertQuotaFailClosed(input.quota)],
    ['guards', () => assertGuardsEnforced(input.guards)],
    ['lease', () => assertLeaseAtomic(input.leases)],
    ['worker budget', () => assertWorkerBudgetBounded(input.workers)],
  ]
  for (const [label, check] of checks) {
    try {
      check()
    } catch (error) {
      blockingReasons.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { admitted: blockingReasons.length === 0, blockingReasons }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface ResourceOptimizationSnapshot {
  generatedAt: string
  admission: JobAdmissionResult
  /** Türetilir, beyan edilmez. */
  runnerMeasured: boolean
  /** Sabit `false`; bu modül hiçbir optimizasyonu uygulamaz. */
  optimizationApplied: false
  /** Sabit `false`; dinamik VRAM ödünç alma ayrı onaya bağlıdır. */
  dynamicVramApproved: false
  /** Sabit `0`; bu modül hiçbir lease almaz. */
  leasesAcquired: 0
}

export interface ResourceOptimizationSnapshotInput {
  generatedAt: string
  admission: JobAdmissionInput
}

export function buildResourceOptimizationSnapshot(
  input: ResourceOptimizationSnapshotInput,
): ResourceOptimizationSnapshot {
  if (!input.generatedAt) throw new Error('snapshot requires a generation time')
  const admission = evaluateJobAdmission(input.admission)
  let runnerMeasured = true
  try {
    assertRunnerCapacityMeasured(input.admission.preflight)
  } catch {
    runnerMeasured = false
  }
  return {
    generatedAt: input.generatedAt,
    admission,
    runnerMeasured,
    optimizationApplied: false,
    dynamicVramApproved: false,
    leasesAcquired: 0,
  }
}
