/**
 * V6-OPS-001 — Hedef PC kaynak ve latency ölçümü (Master Plan s.41), V6-OPS fazının ilk görevi
 *
 * Plan kapsamı birebir: "Hedef PC'de yeni yerel bileşen CPU/RSS/P95, RAM, VRAM, disk,
 * worker/native thread, rate-limit ve canlı gecikme ölçümü; eski laptop/özel çift bot yük testi
 * şart değil; gerçek değerler ölçüm yoksa UNKNOWN."
 *
 * Bu modül hiçbir şey ÖLÇMEZ. Ölçümün kendisi yalnız gerçek hedef PC'de yapılabilir ve bu
 * oturumdan üretilemez; `docs/v6/RESOURCE_BASELINE.md`'nin bütün satırları hâlâ UNKNOWN.
 * Modülün yaptığı, o ölçüm geldiğinde kabul edilebilir sayılmasının koşullarını ve ölçüm
 * gelmeden aktivasyonun imkânsızlığını yapısal değişmez hâline getirmektir:
 *
 * - `assertNoValueWithoutMeasurement` — "gerçek değerler ölçüm yoksa UNKNOWN": UNKNOWN bir
 *   ölçüm hiçbir sayısal değer taşıyamaz. Uydurma 0 kabul edilmez (V6-UIX-001'in
 *   `assertNoPlaceholderForUnknownField` disiplininin kaynak ölçümündeki karşılığı).
 *
 * - `assertCiRunnerIsNotHostMeasurement` — RESOURCE_BASELINE.md'nin kendi cümlesi: "CI runner
 *   değerleri gerçek PC ölçümü sayılmaz." Bir ölçüm kaydının kaynağı CI_RUNNER ya da
 *   LEGACY_LAPTOP ise hedef-host ölçümü olarak geçemez; yalnız TARGET_HOST sayılır. Bu, bu
 *   projenin en kolay ihlal edilebilecek kuralıdır: CI'da ölçülen bir sayı gerçek bir ölçüm
 *   gibi görünür.
 *
 * - `assertWithinBudget` — RESOURCE_BASELINE.md'nin bütçe tablosu birebir sabitlenir
 *   (canlı RAM ≤4 GiB, araştırma RAM ≤8 GiB, toplam RAM ≤12 GiB, ağır işçi/native thread ≤4,
 *   GPU VRAM ≤3 GiB, sıcak disk ≤150 GB). Bütçeler bu modülün girdisi değildir; çağıran
 *   değiştiremez. "İşlemci artışı ölçülmüş hız artışı veya otomatik işçi artırma yetkisi
 *   değildir" — bütçe 20C/28T CPU ile de aynı kalır.
 *
 * - `assertNoActivationWithoutMeasurement` — "ölçülmeyen yerel bileşen etkinleştirilmez"
 *   kuralının somut mekanizması: bir bileşen yalnız kendi zorunlu metriklerinin TAMAMI gerçek
 *   hedef hostta ölçülmüş, bütçe içinde ve canlı karar gecikmesi referansı korunmuşken
 *   aktivasyona uygun sayılabilir. Tek bir UNKNOWN metrik bile aktivasyonu kapatır.
 *
 * - `activationEligible` hiçbir zaman çağıranın girdisi değildir; `buildHostMeasurementSnapshot`
 *   onu yalnız yukarıdaki koşullardan türetir (V6-UIX-003'ün `activationEligible: false` ve
 *   V6-REP-003/005/006'nın sabit-false güvenlik alanlarıyla aynı disiplin).
 *
 * V6-XPH-0001 / V6-RISK-0011 bu görevi hedefliyor ve yalnız gerçek fiziksel ölçümle kapanabilir
 * (retest_plan: "Fiziksel specs, CPU package power/sıcaklık/throttling, CPU/RAM/VRAM/disk/
 * worker/latency ölçümü, CLD kaynak sınıflandırması") — bu modül o ölçümün yerine geçmez,
 * geldiğinde nasıl kabul edileceğini tanımlar ve gelmediği sürece aktivasyonu yapısal olarak
 * engeller.
 *
 * Hiçbir runtime/order/risk-gate/aktivasyon değişikliği yok; hiçbir yerel bileşen
 * etkinleştirilmez; Paper Only, 0 TL.
 */

// --- Ölçüm kaynağı: CI runner gerçek ölçüm değildir -------------------------------------------

/**
 * Bir ölçümün nereden geldiği. RESOURCE_BASELINE.md yalnız TARGET_HOST'u gerçek ölçüm sayar;
 * CI_RUNNER açıkça reddedilir, LEGACY_LAPTOP ise 08.12.2026 kullanıcı kararıyla zorunlu
 * olmaktan çıkarılmıştır (ve gerçek hedef ölçümünün yerine geçmez).
 */
export type MeasurementSource = 'TARGET_HOST' | 'CI_RUNNER' | 'LEGACY_LAPTOP' | 'SYNTHETIC'

/** Yalnız bu kaynak gerçek hedef-host ölçümü sayılır. */
export const hostMeasurementSource: MeasurementSource = 'TARGET_HOST'

export type MeasurementStatus = 'MEASURED' | 'UNKNOWN'

/** RESOURCE_BASELINE.md'nin bütçe tablosundaki ölçütler, birebir. */
export type ResourceMetricId =
  | 'LIVE_RAM_GIB'
  | 'RESEARCH_RAM_GIB'
  | 'TOTAL_RAM_GIB'
  | 'HEAVY_WORKERS'
  | 'CPU_P95_PERCENT'
  | 'GPU_VRAM_GIB'
  | 'HOT_DISK_GB'
  | 'LIVE_DECISION_LATENCY_MS'

/**
 * RESOURCE_BASELINE.md'nin kendi hedefleri. Sayısal üst sınırı olmayan iki ölçüt (CPU P95 ve
 * canlı karar gecikmesi) `null` taşır: bunlar sabit bir eşikle değil, "ölç ve canlı gecikmeyi
 * koru" / "referans korunacak" kuralıyla değerlendirilir, bu yüzden kendi referans
 * karşılaştırmalarını gerektirirler.
 */
export const RESOURCE_BUDGETS: Readonly<Record<ResourceMetricId, number | null>> = Object.freeze({
  LIVE_RAM_GIB: 4,
  RESEARCH_RAM_GIB: 8,
  TOTAL_RAM_GIB: 12,
  HEAVY_WORKERS: 4,
  CPU_P95_PERCENT: null,
  GPU_VRAM_GIB: 3,
  HOT_DISK_GB: 150,
  LIVE_DECISION_LATENCY_MS: null,
})

export interface ResourceMeasurement {
  metric: ResourceMetricId
  status: MeasurementStatus
  /** MEASURED dışındaki her durumda null olmak zorundadır. */
  value: number | null
  source: MeasurementSource
  /** MEASURED olduğunda zorunlu: ölçümün ne zaman alındığı. */
  observedAt: string | null
}

/**
 * "gerçek değerler ölçüm yoksa UNKNOWN": UNKNOWN bir ölçüm hiçbir sayısal değer ve zaman damgası
 * taşıyamaz; MEASURED bir ölçüm ikisini de taşımak zorundadır.
 */
export function assertNoValueWithoutMeasurement(measurement: ResourceMeasurement): void {
  const { metric, status, value, observedAt } = measurement
  if (status === 'UNKNOWN') {
    if (value !== null) {
      throw new Error(`${metric}: an UNKNOWN measurement can never carry a value`)
    }
    if (observedAt !== null) {
      throw new Error(`${metric}: an UNKNOWN measurement can never carry an observedAt`)
    }
    return
  }
  if (value === null || !Number.isFinite(value)) {
    throw new Error(`${metric}: a MEASURED measurement requires a finite value`)
  }
  if (value < 0) throw new Error(`${metric}: a measured value can never be negative`)
  if (!observedAt || !Number.isFinite(Date.parse(observedAt))) {
    throw new Error(`${metric}: a MEASURED measurement requires a valid observedAt`)
  }
}

/**
 * RESOURCE_BASELINE.md: "CI runner değerleri gerçek PC ölçümü sayılmaz." Bir ölçüm hedef-host
 * ölçümü olarak ancak kaynağı TARGET_HOST iken sayılabilir.
 */
export function assertCiRunnerIsNotHostMeasurement(measurement: ResourceMeasurement): void {
  if (measurement.status !== 'MEASURED') return
  if (measurement.source !== hostMeasurementSource) {
    throw new Error(
      `${measurement.metric}: a ${measurement.source} value is never a target-host measurement`,
    )
  }
}

/** Bütçesi olan bir metrik ölçüldüğünde üst sınırı aşamaz. */
export function assertWithinBudget(measurement: ResourceMeasurement): void {
  if (measurement.status !== 'MEASURED' || measurement.value === null) return
  const budget = RESOURCE_BUDGETS[measurement.metric]
  if (budget === null) return
  if (measurement.value > budget) {
    throw new Error(
      `${measurement.metric}: measured ${measurement.value} exceeds the fixed budget ${budget}`,
    )
  }
}

// --- Canlı karar gecikmesi: referans korunacak --------------------------------------------------

export interface LatencyReference {
  /** Korunması gereken referans gecikme. */
  referenceMs: number
  /** Ölçülen gecikme; ölçüm yoksa null. */
  measuredMs: number | null
  status: MeasurementStatus
  source: MeasurementSource
}

/**
 * "Canlı karar gecikmesi: referans korunacak" — ölçülen gecikme referansı aşıyorsa canlı yol
 * korunmamış demektir ve hiçbir bileşen aktive edilemez. Ölçüm yoksa korunduğu varsayılamaz.
 */
export function assertLatencyReferencePreserved(latency: LatencyReference): boolean {
  if (!Number.isFinite(latency.referenceMs) || latency.referenceMs <= 0) {
    throw new Error('latency reference must be a positive, finite number of milliseconds')
  }
  if (latency.status === 'UNKNOWN') {
    if (latency.measuredMs !== null) {
      throw new Error('an UNKNOWN latency measurement can never carry a measured value')
    }
    return false
  }
  if (latency.measuredMs === null || !Number.isFinite(latency.measuredMs)) {
    throw new Error('a MEASURED latency requires a finite measuredMs')
  }
  if (latency.source !== hostMeasurementSource) {
    throw new Error(`a ${latency.source} latency value is never a target-host measurement`)
  }
  return latency.measuredMs <= latency.referenceMs
}

// --- Bileşen aktivasyon kapısı --------------------------------------------------------------------

export interface LocalComponentMeasurement {
  componentId: string
  /** Bu bileşenin aktivasyonu için ölçülmesi zorunlu metrikler. */
  requiredMetrics: ResourceMetricId[]
  measurements: ResourceMeasurement[]
  latency: LatencyReference
}

export interface ActivationGateResult {
  componentId: string
  /** Yalnız türetilir; hiçbir zaman çağıranın girdisi değildir. */
  activationEligible: boolean
  /** Aktivasyonu kapatan her bir gerekçe; uygun olduğunda boş. */
  blockingReasons: string[]
}

/**
 * "Ölçülmeyen yerel bileşen etkinleştirilmez" kuralının somut mekanizması. Bir bileşen yalnız
 * şu koşulların tamamı sağlandığında aktivasyona uygundur: her zorunlu metriği var, her biri
 * gerçek hedef hostta MEASURED, her biri bütçe içinde ve canlı karar gecikmesi referansı
 * ölçülmüş olarak korunmuş. Eksik, UNKNOWN, CI-kaynaklı ya da bütçe aşan tek bir metrik bile
 * aktivasyonu kapatır — fail-closed, hiçbir yolu varsayılan olarak uygun döndürmez.
 */
export function assertNoActivationWithoutMeasurement(
  component: LocalComponentMeasurement,
): ActivationGateResult {
  if (!component.componentId.trim()) throw new Error('a component requires a componentId')
  if (component.requiredMetrics.length === 0) {
    throw new Error(`${component.componentId}: at least one required metric must be declared`)
  }
  const reasons: string[] = []
  const byMetric = new Map<ResourceMetricId, ResourceMeasurement>()
  for (const measurement of component.measurements) {
    assertNoValueWithoutMeasurement(measurement)
    if (byMetric.has(measurement.metric)) {
      throw new Error(`${component.componentId}: duplicate measurement for ${measurement.metric}`)
    }
    byMetric.set(measurement.metric, measurement)
  }
  for (const metric of new Set(component.requiredMetrics)) {
    const measurement = byMetric.get(metric)
    if (!measurement) {
      reasons.push(`${metric}: no measurement recorded`)
      continue
    }
    if (measurement.status !== 'MEASURED') {
      reasons.push(`${metric}: UNKNOWN`)
      continue
    }
    if (measurement.source !== hostMeasurementSource) {
      reasons.push(`${metric}: ${measurement.source} is not a target-host measurement`)
      continue
    }
    const budget = RESOURCE_BUDGETS[metric]
    if (budget !== null && measurement.value !== null && measurement.value > budget) {
      reasons.push(`${metric}: ${measurement.value} exceeds budget ${budget}`)
    }
  }
  if (!assertLatencyReferencePreserved(component.latency)) {
    reasons.push(
      component.latency.status === 'UNKNOWN'
        ? 'LIVE_DECISION_LATENCY_MS: UNKNOWN'
        : 'LIVE_DECISION_LATENCY_MS: measured latency exceeds the preserved reference',
    )
  }
  return {
    componentId: component.componentId,
    activationEligible: reasons.length === 0,
    blockingReasons: reasons,
  }
}

// --- Snapshot --------------------------------------------------------------------------------------

export interface HostMeasurementSnapshot {
  generatedAt: string
  /**
   * Gerçek hedef host ölçümü bu oturumdan üretilemez; bu alan yalnız her bileşenin her zorunlu
   * metriğinin gerçekten hedef hostta ölçülmüş olmasından türetilir, çağıranın girdisi değildir.
   */
  targetHostMeasured: boolean
  components: ActivationGateResult[]
  /** Hiçbir bileşen aktive edilmez; bu modül bir aktivasyon yolu açmaz. */
  componentsActivated: 0
}

export interface HostMeasurementSnapshotInput {
  generatedAt: string
  components: LocalComponentMeasurement[]
}

export function buildHostMeasurementSnapshot(
  input: HostMeasurementSnapshotInput,
): HostMeasurementSnapshot {
  if (!Number.isFinite(Date.parse(input.generatedAt))) throw new Error('invalid generatedAt')
  if (input.components.length === 0) {
    throw new Error('a host measurement snapshot requires at least one component')
  }
  const seen = new Set<string>()
  const components: ActivationGateResult[] = []
  for (const component of input.components) {
    if (seen.has(component.componentId)) {
      throw new Error(`duplicate component ${component.componentId}`)
    }
    seen.add(component.componentId)
    components.push(assertNoActivationWithoutMeasurement(component))
  }
  return {
    generatedAt: input.generatedAt,
    targetHostMeasured: components.every((c) => c.activationEligible),
    components: components.map((c) => ({ ...c, blockingReasons: [...c.blockingReasons] })),
    componentsActivated: 0,
  }
}
