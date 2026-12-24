/**
 * V6-OPS-006 — Pasif izleme ve recovery (Master Plan s.41)
 *
 * Plan satırı: "Normal 7/24 pasif izleme; ayrı çift bot soak/stres testi zorunlu değil. Ağ
 * kopuşu, crash, restart, disk dolu, lease ve backpressure güvenlik testleri; yeni yerel
 * bileşenler ölçülmeden etkinleşmez."
 *
 * Bu modül hiçbir şeyi izlemez, hiçbir süreci kurtarmaz, hiçbir worker'ı durdurmaz ve hiçbir
 * bileşeni etkinleştirmez. Yaptığı tek şey, pasif izlemenin NE OLMADIĞINI yapısal hale
 * getirmektir: izleme bir aktivasyon kapısı değildir, sağlıklı görünmek sağlıklı olmak değildir
 * ve baskı altında iş biriktirmek değil düşürmek gerekir.
 *
 * V6-XPH-0006'nın (MEDIUM, non-blocking) retest_plan'i bu görevi adlandırır: "Synthetic
 * saturation/cancel/churn/child worker tests; OPS-001 confirmed target measurement and OPS-006
 * passive monitoring; no dedicated dual-bot stress test." Sentetik doygunluk/iptal/çalkantı
 * senaryoları burada yapısal hale gelir; OPS-001'in gerçek hedef ölçümü V6-XPH-0043 ile
 * V6-REL-004'e taşınmıştır ve orada kalır.
 *
 * Yeniden kullanılan, yeniden hesaplanmayan kaynaklar: `RESOURCE_BUDGETS` V6-OPS-001'den;
 * `LeaseState`, `WorkerBudgetView`, `assertWorkerBudgetBounded`, `assertQueueAgeBounded`
 * V6-OPS-002'den; `ResumeAttempt`, `assertIdempotentResume`, `InterruptionCause` V6-OPS-003'ten;
 * `WatchdogPhase`, `WATCHDOG_LIMITS` V6-OPS-004'ten.
 */

import { RESOURCE_BUDGETS } from './host-measurement-contract.ts'
import {
  type LeaseState,
  type WorkerBudgetView,
  assertWorkerBudgetBounded,
  assertQueueAgeBounded,
} from './resource-optimization-contract.ts'
import {
  type InterruptionCause,
  type ResumeAttempt,
  assertIdempotentResume,
} from './interruption-fallback-contract.ts'
import { type WatchdogPhase, WATCHDOG_LIMITS } from './watchdog-backup-contract.ts'

export {
  type LeaseState, type WorkerBudgetView, type InterruptionCause,
  type ResumeAttempt, type WatchdogPhase, WATCHDOG_LIMITS,
}

/** Bu modül hiçbir şeyi etkinleştirmez. Sabit `false`. */
export const monitoringActivatesNothing = true as const
/** Bu modül hiçbir kurtarma yürütmez. Sabit `false`. */
export const recoveryExecuted = false as const
/** "ayrı çift bot soak/stres testi zorunlu değil" — bu modül böyle bir test yürütmez. */
export const dualBotSoakTestRun = false as const

// ---------------------------------------------------------------------------
// Pasif izleme — gözlem, kapı değil
// ---------------------------------------------------------------------------

export type ObservationState = 'OBSERVED' | 'DEGRADED' | 'UNREACHABLE' | 'NOT_OBSERVED'

export interface MonitorSample {
  componentId: string
  state: ObservationState
  /** OBSERVED ya da DEGRADED iken zorunlu; diğer durumlarda null olmak zorundadır. */
  observedAt: string | null
  /** Bu gözlemin bir aktivasyon gerekçesi olarak kullanılıp kullanılmadığı. */
  usedAsActivationEvidence: boolean
}

/**
 * "yeni yerel bileşenler ölçülmeden etkinleşmez" — pasif izlemenin en kolay suistimali, uzun
 * süre sorunsuz görünen bir bileşeni "demek ki hazır" diye etkinleştirmektir.
 *
 * Gözlem, ölçüm değildir: bir bileşenin aylarca hata vermemesi onun kaynak bütçesine sığdığını
 * göstermez. Bu yüzden hiçbir izleme örneği aktivasyon kanıtı olarak işaretlenemez; aktivasyon
 * yalnız V6-OPS-001'in `assertNoActivationWithoutMeasurement` kapısından geçer.
 *
 * Ayrıca UNREACHABLE ve NOT_OBSERVED durumları zaman damgası taşıyamaz: ulaşılamayan bir
 * bileşenin "en son şu an görüldü" demesi, görülmediği gerçeğini gizler.
 */
export function assertMonitoringIsNotActivationEvidence(sample: MonitorSample): void {
  if (!sample.componentId) throw new Error('monitor sample names no component')
  if (sample.usedAsActivationEvidence) {
    throw new Error(`${sample.componentId}: passive observation is not activation evidence`)
  }
  const observable = sample.state === 'OBSERVED' || sample.state === 'DEGRADED'
  if (observable && !sample.observedAt) {
    throw new Error(`${sample.componentId}: an observed sample carries no timestamp`)
  }
  if (!observable && sample.observedAt) {
    throw new Error(`${sample.componentId}: a ${sample.state} sample may not carry an observation time`)
  }
}

/**
 * "Normal 7/24 pasif izleme" — izlemenin kendisi bütçeyi yememelidir.
 *
 * İzleme örnekleme aralığı pozitif olmak zorundadır ve izleyicinin kendisi ağır worker sayılamaz:
 * bütçeyi tüketen bir izleyici, izlediği şeyin kaynağını çalar. `RESOURCE_BUDGETS.HEAVY_WORKERS`
 * yalnız gerçek iş için ayrılmıştır.
 */
export function assertMonitoringOverheadBounded(intervalMs: number, monitorHeavyWorkers: number): void {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new Error('monitoring interval must be a positive number of milliseconds')
  }
  if (!Number.isInteger(monitorHeavyWorkers) || monitorHeavyWorkers < 0) {
    throw new Error('monitor heavy worker count is not usable')
  }
  if (monitorHeavyWorkers > 0) {
    throw new Error('passive monitoring may not consume a heavy worker slot')
  }
}

// ---------------------------------------------------------------------------
// Backpressure — baskı altında biriktirme, düşür
// ---------------------------------------------------------------------------

export type BackpressureAction = 'SHED' | 'SHRINK_BATCH' | 'DEFER' | 'CONTINUE'

export interface BackpressureSignal {
  /** Kuyruktaki iş sayısı. */
  queueDepth: number
  /** Kuyruk için kabul edilen üst sınır. */
  queueDepthLimit: number
  /** En eski işin yaşı (saniye). */
  oldestAgeSeconds: number
  maxAgeSeconds: number
  action: BackpressureAction
}

/**
 * "backpressure güvenlik testleri" — sınır aşıldığında CONTINUE demek, backpressure'ın yokluğudur.
 *
 * Kuyruk derinliği ya da en eski işin yaşı sınırı aştığında eylem SHED, SHRINK_BATCH ya da DEFER
 * olmak zorundadır; CONTINUE yalnız her iki ölçüt de sınırın içindeyken geçerlidir. Tersi de
 * doğrudur: sınır içindeyken iş düşürmek (SHED) gereksiz kayıptır ve sessizce veri kaybettirir,
 * bu yüzden reddedilir.
 */
export function assertBackpressureApplied(signal: BackpressureSignal): void {
  for (const [label, value] of [
    ['queueDepth', signal.queueDepth],
    ['queueDepthLimit', signal.queueDepthLimit],
    ['oldestAgeSeconds', signal.oldestAgeSeconds],
    ['maxAgeSeconds', signal.maxAgeSeconds],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label} is not a usable value`)
  }
  if (signal.queueDepthLimit <= 0) throw new Error('queue depth limit must be positive')
  if (signal.maxAgeSeconds <= 0) throw new Error('queue age limit must be positive')
  const overDepth = signal.queueDepth > signal.queueDepthLimit
  const overAge = signal.oldestAgeSeconds > signal.maxAgeSeconds
  if ((overDepth || overAge) && signal.action === 'CONTINUE') {
    throw new Error('backpressure threshold exceeded but the action is CONTINUE')
  }
  if (!overDepth && !overAge && signal.action === 'SHED') {
    throw new Error('work was shed while both thresholds were within limits')
  }
}

// ---------------------------------------------------------------------------
// XPH-0006 — doygunluk, iptal, çalkantı, çocuk worker
// ---------------------------------------------------------------------------

export interface WorkerChurnWindow {
  /** Pencere içinde başlatılan worker sayısı. */
  started: number
  /** Pencere içinde normal biten worker sayısı. */
  completed: number
  /** Pencere içinde iptal edilen worker sayısı. */
  cancelled: number
  /** Pencere sonunda hâlâ çalışan worker sayısı. */
  stillRunning: number
  /** Worker'ların doğurduğu çocuk süreçler; bütçeye onlar da dahildir. */
  childProcesses: number
  windowSeconds: number
}

/**
 * "saturation/cancel/churn/child worker" — bir pencerede açılan ve kapanan worker'ların defteri
 * tutmak zorundadır.
 *
 * Başlatılan sayı, biten + iptal edilen + hâlâ çalışan toplamına eşit olmalıdır; eşit değilse
 * kaybolmuş bir worker vardır ve kaybolmuş worker, sayılmayan kaynak demektir. Çocuk süreçler
 * ayrıca sayılır ve hâlâ çalışan worker'larla birlikte `RESOURCE_BUDGETS.HEAVY_WORKERS` sınırını
 * aşamaz — V6-XPH-0006'nın "total worker/native thread budget" eksikliği tam olarak bu toplamda
 * ortaya çıkar; çocuk süreçleri saymayan bir bütçe gerçek yükü göstermez.
 */
export function assertWorkerChurnAccounted(window: WorkerChurnWindow): void {
  for (const [label, value] of [
    ['started', window.started], ['completed', window.completed],
    ['cancelled', window.cancelled], ['stillRunning', window.stillRunning],
    ['childProcesses', window.childProcesses],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`${label} is not a usable count`)
  }
  if (!Number.isFinite(window.windowSeconds) || window.windowSeconds <= 0) {
    throw new Error('churn window must be a positive duration')
  }
  const accounted = window.completed + window.cancelled + window.stillRunning
  if (accounted !== window.started) {
    throw new Error(`worker churn does not balance: started ${window.started}, accounted ${accounted}`)
  }
  const budget = RESOURCE_BUDGETS.HEAVY_WORKERS
  if (budget === null) throw new Error('heavy worker budget is not defined')
  const concurrent = window.stillRunning + window.childProcesses
  if (concurrent > budget) {
    throw new Error(`running workers plus child processes (${concurrent}) exceed the budget of ${budget}`)
  }
}

/**
 * "cancel" — iptal edilmiş bir worker'ın kaynağı derhal serbest bırakılmalıdır.
 *
 * İptal edildiği hâlde lease'i tutmaya devam eden bir worker, diğer botu süresiz bekletir: iptal
 * bildirimi, kaynağın bırakıldığı anlamına gelmez; bırakıldığını lease durumu söyler.
 */
export function assertCancelledWorkerReleasedLease(cancelled: boolean, leaseState: LeaseState): void {
  if (cancelled && leaseState === 'HELD') {
    throw new Error('a cancelled worker still holds its lease')
  }
}

// ---------------------------------------------------------------------------
// Recovery senaryoları
// ---------------------------------------------------------------------------

export type RecoveryScenario = 'NETWORK_LOSS' | 'CRASH' | 'RESTART' | 'DISK_FULL' | 'LEASE_LOST' | 'BACKPRESSURE'

export interface RecoveryOutcome {
  scenario: RecoveryScenario
  /** Senaryonun sentetik olarak uygulandığı ve sonucun gözlendiği. */
  exercised: boolean
  /** Sistemin güvenli tarafta kalıp kalmadığı. */
  failedClosed: boolean
  /** Kurtarma sonrası bekçi fazı. */
  phase: WatchdogPhase
  evidenceRef: string | null
}

const RECOVERY_SCENARIOS: readonly RecoveryScenario[] = Object.freeze([
  'NETWORK_LOSS', 'CRASH', 'RESTART', 'DISK_FULL', 'LEASE_LOST', 'BACKPRESSURE',
])

/**
 * Plan satırının saydığı altı senaryonun tamamı uygulanmak ve fail-closed sonuçlanmak zorundadır.
 *
 * Uygulanmamış bir senaryo "sorun çıkmadı" diye geçilemez: hiç denenmemiş bir kurtarma yolu,
 * çalıştığı bilinmeyen bir kurtarma yoludur. Her sonuç kendi kanıt referansını taşımalıdır, ve
 * kurtarma sonrası faz RUNNING ise fail-closed olmayan bir sonuç kabul edilemez — sistemin
 * "çalışıyor" görünmesi, güvenli tarafta kaldığı anlamına gelmez.
 */
export function assertAllRecoveryScenariosExercised(outcomes: readonly RecoveryOutcome[]): void {
  const seen = new Map<RecoveryScenario, RecoveryOutcome>()
  for (const outcome of outcomes) {
    if (!RECOVERY_SCENARIOS.includes(outcome.scenario)) throw new Error(`unknown scenario ${outcome.scenario}`)
    if (seen.has(outcome.scenario)) throw new Error(`duplicate scenario ${outcome.scenario}`)
    seen.set(outcome.scenario, outcome)
  }
  for (const scenario of RECOVERY_SCENARIOS) {
    const outcome = seen.get(scenario)
    if (!outcome) throw new Error(`scenario ${scenario} was never exercised`)
    if (!outcome.exercised) throw new Error(`scenario ${scenario} is recorded but was not exercised`)
    if (!outcome.failedClosed) throw new Error(`scenario ${scenario} did not fail closed`)
    if (!outcome.evidenceRef) throw new Error(`scenario ${scenario} carries no evidence reference`)
  }
}

export interface ConnectivityView {
  /** Ölçülmüş bağlantı durumu; ölçülmediyse null. */
  reachable: boolean | null
  lastSuccessAt: string | null
  /** Bağlantı yokken yeni iş kabul edilip edilmediği. */
  admittedNewWork: boolean
}

/**
 * "ağ kopuşu" — ölçülmemiş bağlantı, var olan bağlantı değildir.
 *
 * `reachable` null ise (hiç ölçülmemiş) yeni iş kabul edilemez; ulaşılamıyorken de kabul
 * edilemez. "Son başarı" damgası bağlantının şu anda var olduğunu göstermez — geçmişteki bir
 * başarı, şimdiki bir bağlantı değildir.
 */
export function assertNoWorkAdmittedWithoutConnectivity(view: ConnectivityView): void {
  if (view.reachable === null && view.admittedNewWork) {
    throw new Error('connectivity is not measured; new work may not be admitted')
  }
  if (view.reachable === false && view.admittedNewWork) {
    throw new Error('network is unreachable; new work may not be admitted')
  }
  if (view.reachable === true && !view.lastSuccessAt) {
    throw new Error('a reachable claim carries no successful contact time')
  }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface PassiveMonitoringSnapshot {
  generatedAt: string
  /** Türetilir: yalnız altı senaryo da geçtiyse ve izleme hiçbir şeyi aktive etmiyorsa true. */
  recoveryVerified: boolean
  blockingReasons: readonly string[]
  recoveryExecuted: false
  dualBotSoakTestRun: false
  /** Sabit 0: bu modül hiçbir bileşeni etkinleştirmez. */
  componentsActivated: 0
}

export interface PassiveMonitoringSnapshotInput {
  generatedAt: string
  samples: readonly MonitorSample[]
  outcomes: readonly RecoveryOutcome[]
  workers: readonly WorkerBudgetView[]
  churn: WorkerChurnWindow
  connectivity: ConnectivityView
}

export function buildPassiveMonitoringSnapshot(
  input: PassiveMonitoringSnapshotInput,
): PassiveMonitoringSnapshot {
  if (!input.generatedAt) throw new Error('snapshot requires a generation time')
  const blockingReasons: string[] = []
  const record = (label: string, check: () => void): void => {
    try {
      check()
    } catch (error) {
      blockingReasons.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const sample of input.samples) {
    record(`monitor ${sample.componentId}`, () => assertMonitoringIsNotActivationEvidence(sample))
  }
  record('recovery', () => assertAllRecoveryScenariosExercised(input.outcomes))
  record('worker budget', () => assertWorkerBudgetBounded(input.workers))
  record('churn', () => assertWorkerChurnAccounted(input.churn))
  record('connectivity', () => assertNoWorkAdmittedWithoutConnectivity(input.connectivity))
  return {
    generatedAt: input.generatedAt,
    recoveryVerified: blockingReasons.length === 0,
    blockingReasons,
    recoveryExecuted: false,
    dualBotSoakTestRun: false,
    componentsActivated: 0,
  }
}

export { assertIdempotentResume, assertQueueAgeBounded }
