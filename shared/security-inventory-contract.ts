/**
 * V6-OPS-005 — Güvenlik (Master Plan s.41)
 *
 * Plan satırı: "Secret scanning, dependency/SBOM, erişim sınırı, model supply-chain, public
 * log/artifact taraması ve egress/izin testleri."
 *
 * Bu modül hiçbir envanter toplamaz, hiçbir secret okumaz, hiçbir veri dışarı göndermez ve hiçbir
 * bağımlılığı değiştirmez. Yaptığı tek şey, güvenlik kabulünü YAPISAL hale getirmektir.
 *
 * V6-XPH-0022 (HIGH, blocking) "Gerçek hedef runtime bağımlılık ve güvenlik kanıtı" — OPS-005
 * maddesi: "local read-only inventory, lock mismatch and unsafe egress negative cases, authorized
 * audit, exact verified evidence."
 *
 * Yeniden kullanılan, yeniden hesaplanmayan kaynaklar: `MeasurementSource` V6-OPS-001'den;
 * `docs/v6/SEC-006-PUBLIC-POLICY.json`'un izinli (6) / yasaklı (8) içerik sınıfları, yedi yüzeyi,
 * beş gerekçe kodu ve `default: DENY` kuralı birebir; `TradeDataClass` V6-EXE-006'dan.
 *
 * V6-REP-004 zaten içerik × public issue eksenini kapatmıştı. Bu modülün eklediği eksen
 * içerik × YÜZEY'dir — SEC-006'nın kendi kapsamı ("NEW_V6_PUBLIC_RESEARCH_AND_CLOUD_EGRESS")
 * tam olarak budur.
 */

import { type MeasurementSource } from './host-measurement-contract.ts'
import { type TradeDataClass } from './trade-data-privacy.ts'

export { type MeasurementSource, type TradeDataClass }

/** Bu modül hiçbir envanter toplamaz. Sabit `false`. */
export const inventoryCollected = false as const
/** Bu modül hiçbir veri dışarı göndermez. Sabit `false`. */
export const egressPerformed = false as const
/** Bu modül hiçbir secret okumaz. Sabit `false`. */
export const secretsRead = false as const

// ---------------------------------------------------------------------------
// SEC-006 sözlükleri — birebir, türetilmeden
// ---------------------------------------------------------------------------

export type PublicContentClass =
  | 'REVIEWED_CODE' | 'SYNTHETIC_FIXTURE' | 'SYNTHETIC_RESULT'
  | 'PERMITTED_AGGREGATE' | 'PERMITTED_MANIFEST' | 'VERIFIED_MODEL_CANDIDATE'
  | 'PRIVATE_ACCOUNT' | 'PRIVATE_TRADES' | 'CREDENTIAL' | 'RUNTIME_CONFIG'
  | 'DATABASE' | 'BACKUP' | 'RAW_MARKET_DATA' | 'UNKNOWN'

export const ALLOWED_PUBLIC_CONTENT: readonly PublicContentClass[] = Object.freeze([
  'REVIEWED_CODE', 'SYNTHETIC_FIXTURE', 'SYNTHETIC_RESULT',
  'PERMITTED_AGGREGATE', 'PERMITTED_MANIFEST', 'VERIFIED_MODEL_CANDIDATE',
])

export const DENIED_PUBLIC_CONTENT: readonly PublicContentClass[] = Object.freeze([
  'PRIVATE_ACCOUNT', 'PRIVATE_TRADES', 'CREDENTIAL', 'RUNTIME_CONFIG',
  'DATABASE', 'BACKUP', 'RAW_MARKET_DATA', 'UNKNOWN',
])

/** Politikanın kendi yedi yüzeyi: veri bu noktalardan dışarı sızabilir. */
export type EgressSurface = 'REPOSITORY' | 'RUNNER_INPUT' | 'LOG' | 'CACHE' | 'CHECKPOINT' | 'ARTIFACT' | 'RELEASE'

const EGRESS_SURFACES: readonly EgressSurface[] = Object.freeze([
  'REPOSITORY', 'RUNNER_INPUT', 'LOG', 'CACHE', 'CHECKPOINT', 'ARTIFACT', 'RELEASE',
])

export type BlockReason =
  | 'BLOCKED_PRIVATE_DATA' | 'BLOCKED_LICENSE' | 'BLOCKED_FREE_DATA' | 'BLOCKED_APPROVAL' | 'BLOCKED_SECURITY'

// ---------------------------------------------------------------------------
// V6-XPH-0022 — yerel salt-okunur envanter
// ---------------------------------------------------------------------------

export interface PythonEnvironmentView {
  name: string
  pythonVersion: string
  packageCount: number
  /** `scripts/v6-python-requirements.py`'nin o manifest için PASS verip vermediği. */
  manifestVerified: boolean
}

export interface RuntimeInventory {
  source: MeasurementSource
  os: string | null
  nodeVersion: string | null
  npmVersion: string | null
  pythonEnvironments: readonly PythonEnvironmentView[]
  /** Envanterin alındığı koşunun herhangi bir paket kurup kurmadığı. */
  installedDuringCollection: boolean
  observedAt: string | null
}

/**
 * "local read-only inventory" — anahtar kelime READ-ONLY.
 *
 * Paket kuran bir koşudan çıkan liste envanter değildir: o liste, ortamın kurulumdan ÖNCEKİ
 * hâlini değil, koşunun kendi ürettiği hâli anlatır; "hedefte zaten ne vardı" sorusunu
 * cevaplamaz. Bu ayrım bu projede somut olarak yaşandı — bekçinin ilk çalıştırılması
 * `requirements-us-research.txt`'ten ~130 paket kurdu, dolayısıyla o koşunun paket listesi
 * geçerli bir salt-okunur envanter kanıtı DEĞİLDİR.
 *
 * Ayrıca kaynak `TARGET_HOST` olmak zorundadır: CI runner envanteri hedef envanteri sayılmaz
 * (V6-OPS-001'in `assertCiRunnerIsNotHostMeasurement` kuralının bağımlılık tarafındaki karşılığı).
 */
export function assertInventoryIsReadOnly(inventory: RuntimeInventory): void {
  if (inventory.installedDuringCollection) {
    throw new Error('inventory came from a run that installed packages; it is not read-only evidence')
  }
  if (inventory.source !== 'TARGET_HOST') {
    throw new Error(`inventory source ${inventory.source} is not the target host`)
  }
  if (!inventory.observedAt) throw new Error('inventory carries no observation time')
  if (!inventory.os || !inventory.nodeVersion || !inventory.npmVersion) {
    throw new Error('inventory is incomplete: os, node and npm versions are all required')
  }
  const names = new Set<string>()
  for (const env of inventory.pythonEnvironments) {
    if (!env.name) throw new Error('a python environment has no name')
    if (names.has(env.name)) throw new Error(`duplicate python environment ${env.name}`)
    names.add(env.name)
    if (!env.pythonVersion) throw new Error(`python environment ${env.name} reports no version`)
    if (!Number.isInteger(env.packageCount) || env.packageCount < 0) {
      throw new Error(`python environment ${env.name} reports an invalid package count`)
    }
    if (!env.manifestVerified) {
      throw new Error(`python environment ${env.name} did not pass its manifest verification`)
    }
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0022 — lock mismatch
// ---------------------------------------------------------------------------

export interface DependencyIdentity {
  ecosystem: 'npm' | 'PyPI'
  name: string
  version: string
}

/**
 * "lock mismatch ... negative cases" — kilit dosyası ile fiilen kurulu olan arasındaki her fark
 * bir tedarik zinciri sorusudur.
 *
 * Üç ayrı kusur ayrı ayrı adlandırılır: kurulu ama kilitte olmayan (kilitsiz paket), kilitte olup
 * farklı sürümde kurulu olan (sürüm kayması) ve kilitte olup hiç kurulmamış olan (eksik paket).
 * Hepsi reddedilir; "fazlası zarar etmez" burada geçerli değildir, çünkü kilitsiz bir paket
 * denetimden geçmemiş bir pakettir.
 */
export function assertInstalledMatchesLock(
  installed: readonly DependencyIdentity[],
  locked: readonly DependencyIdentity[],
): void {
  const key = (d: DependencyIdentity): string => `${d.ecosystem}:${d.name}`
  const lockMap = new Map(locked.map(d => [key(d), d.version]))
  const seen = new Set<string>()
  for (const dep of installed) {
    const k = key(dep)
    if (seen.has(k)) throw new Error(`duplicate installed identity ${k}`)
    seen.add(k)
    const lockedVersion = lockMap.get(k)
    if (lockedVersion === undefined) throw new Error(`installed package ${k} is not in the lockfile`)
    if (lockedVersion !== dep.version) {
      throw new Error(`version drift for ${k}: lockfile ${lockedVersion}, installed ${dep.version}`)
    }
  }
  for (const [k] of lockMap) {
    if (!seen.has(k)) throw new Error(`locked package ${k} is not installed`)
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0042 — commit-pinned arşiv ve PEP 610
// ---------------------------------------------------------------------------

const COMMIT_ARCHIVE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/archive\/[0-9a-f]{40}\.zip$/

export interface UrlRequirement {
  name: string
  url: string
  /** PEP 610 `direct_url.json`'un kaydettiği URL; kurulu değilse null. */
  recordedDirectUrl: string | null
  /** URL gereksinimi sürüm belirteci taşıyamaz. */
  specifier: string | null
}

/**
 * `scripts/v6-python-requirements.py`'nin kendi kuralı, yapısal hâle getirilmiş: bir URL
 * gereksinimi yalnız değiştirilemez bir GitHub commit arşivi olabilir (40-hex), sürüm belirteci
 * taşıyamaz ve ancak kurulu dağıtımın PEP 610 `direct_url.json` kaydı TAM OLARAK o URL ise
 * karşılanmış sayılır.
 *
 * Dal ya da etiket URL'si değiştirilebilir: bugün çeken ile yarın çeken aynı baytı almayabilir.
 * Commit arşivi bunu yapamaz. V5 bekçisi bu denetçiyi hedef hostta her manifest için çalıştırır;
 * bu modül aynı kuralı sözleşme düzeyinde tekrarlar, kodu değiştirmeden.
 */
export function assertUrlRequirementPinned(requirement: UrlRequirement): void {
  if (!requirement.name) throw new Error('URL requirement has no package name')
  if (!COMMIT_ARCHIVE.test(requirement.url)) {
    throw new Error(`URL requirement must be an immutable GitHub commit archive: ${requirement.url}`)
  }
  if (requirement.specifier) throw new Error('URL requirement may not carry a version specifier')
  if (requirement.recordedDirectUrl === null) {
    throw new Error(`${requirement.name} records no direct_url.json; a PyPI install does not satisfy a URL pin`)
  }
  if (requirement.recordedDirectUrl !== requirement.url) {
    throw new Error(`${requirement.name} direct_url.json does not match the pinned archive`)
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0022 — egress, SEC-006 default DENY
// ---------------------------------------------------------------------------

export interface EgressRequest {
  surface: EgressSurface
  contentClass: PublicContentClass
  /** İşlem verisi taşınıyorsa sınıfı; taşınmıyorsa null. */
  tradeDataClass: TradeDataClass | null
  /** Yayın onayı referansı; SEC-006 `approved_publications` boş olduğu sürece null olmalıdır. */
  approvalRef: string | null
}

export interface EgressDecision {
  allowed: boolean
  reason: BlockReason | null
}

/**
 * "unsafe egress negative cases" ve SEC-006'nın `default: DENY` kuralı.
 *
 * Karar hiçbir zaman izne varsayılan olarak düşmez: içerik sınıfı açıkça izinli listede değilse
 * reddedilir. `UNKNOWN` bilerek yasaklı listededir — sınıflandırılmamış veri, zararsız veri
 * değildir. Gerçekleşmiş işlem verisi (REAL/PAPER) hiçbir yüzeyden çıkamaz; yalnız
 * SIMULATED/INDICATIVE, izinli bir içerik sınıfı altında geçebilir (V6-REP-004'ün public issue
 * ekseninde kurduğu kuralın yüzey eksenindeki karşılığı).
 *
 * Bu fonksiyon hiçbir şey göndermez; yalnız gönderilebilir olup olmadığını söyler.
 */
export function evaluateEgress(request: EgressRequest): EgressDecision {
  if (!EGRESS_SURFACES.includes(request.surface)) {
    return { allowed: false, reason: 'BLOCKED_SECURITY' }
  }
  if (DENIED_PUBLIC_CONTENT.includes(request.contentClass)) {
    return { allowed: false, reason: 'BLOCKED_PRIVATE_DATA' }
  }
  if (!ALLOWED_PUBLIC_CONTENT.includes(request.contentClass)) {
    // Politikanın her iki listesinde de yoksa: tanınmayan sınıf, default DENY.
    return { allowed: false, reason: 'BLOCKED_SECURITY' }
  }
  if (request.tradeDataClass === 'REAL' || request.tradeDataClass === 'PAPER') {
    return { allowed: false, reason: 'BLOCKED_PRIVATE_DATA' }
  }
  if (request.tradeDataClass === 'UNKNOWN') {
    return { allowed: false, reason: 'BLOCKED_PRIVATE_DATA' }
  }
  if (request.approvalRef !== null) {
    // SEC-006 `approved_publications` boş; onay referansı taşıyan bir istek, var olmayan bir
    // onaya dayanıyor demektir.
    return { allowed: false, reason: 'BLOCKED_APPROVAL' }
  }
  return { allowed: true, reason: null }
}

/** Fail-closed sarmalayıcı: reddedilen bir egress sessizce geçemez. */
export function assertEgressAllowed(request: EgressRequest): void {
  const decision = evaluateEgress(request)
  if (!decision.allowed) {
    throw new Error(`egress refused on ${request.surface}: ${decision.reason}`)
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0039 / V6-XPH-0040 — advisory ve artık risk
// ---------------------------------------------------------------------------

export type AdvisoryResolution = 'FIXED_BY_PIN' | 'FIXED_BY_OVERRIDE' | 'RESIDUAL_ACCEPTED' | 'UNRESOLVED'

export interface AdvisoryRecord {
  advisoryId: string
  identity: DependencyIdentity
  resolution: AdvisoryResolution
  /** FIXED_* için: düzeltilmiş sürüm. */
  fixedVersion: string | null
  /** RESIDUAL_ACCEPTED için zorunlu: sahibin açık onayı. */
  ownerApprovalRef: string | null
  /** RESIDUAL_ACCEPTED için zorunlu: neden güvenli sayıldığının gerekçesi. */
  residualRationale: string | null
}

/**
 * Bir advisory üç yoldan biriyle kapanır: sürüm pinlemesi, override, ya da sahibin açıkça kabul
 * ettiği artık risk. Dördüncü bir yol yoktur — `UNRESOLVED` kabul edilmez.
 *
 * Artık riski kabul etmek, en gevşek yol olduğu için EN SIKI kanıtı ister: hem sahibin açık onay
 * referansı hem de neden güvenli sayıldığının gerekçesi. Gerekçesiz bir "kabul ediyorum", ileride
 * kimsenin neyi kabul ettiğini bilemeyeceği bir kayıttır. Düzeltme yollarında ise düzeltilmiş
 * sürüm adlandırılmak zorundadır; "düzeltildi" demek, nerede düzeltildiğini söylemeden kanıt
 * değildir.
 */
export function assertAdvisoryResolved(record: AdvisoryRecord): void {
  if (!record.advisoryId) throw new Error('advisory record has no identifier')
  if (record.resolution === 'UNRESOLVED') {
    throw new Error(`${record.advisoryId} is unresolved for ${record.identity.name}`)
  }
  if (record.resolution === 'RESIDUAL_ACCEPTED') {
    if (!record.ownerApprovalRef) {
      throw new Error(`${record.advisoryId} residual risk carries no owner approval`)
    }
    if (!record.residualRationale) {
      throw new Error(`${record.advisoryId} residual risk carries no rationale`)
    }
    if (record.fixedVersion !== null) {
      throw new Error(`${record.advisoryId} claims residual risk while naming a fixed version`)
    }
    return
  }
  if (!record.fixedVersion) {
    throw new Error(`${record.advisoryId} claims ${record.resolution} but names no fixed version`)
  }
  if (record.ownerApprovalRef !== null || record.residualRationale !== null) {
    throw new Error(`${record.advisoryId} is fixed; it may not also carry residual-risk fields`)
  }
}

/** Onaylı kimlik kümesi dışındaki bir bağımlılık denetimden geçmemiştir. */
export function assertDependencyIdentityApproved(
  identity: DependencyIdentity,
  approved: readonly DependencyIdentity[],
): void {
  const match = approved.find(a => a.ecosystem === identity.ecosystem && a.name === identity.name)
  if (!match) throw new Error(`${identity.ecosystem}:${identity.name} is not in the approved identity set`)
  if (match.version !== identity.version) {
    throw new Error(
      `${identity.ecosystem}:${identity.name} is approved at ${match.version} but present at ${identity.version}`,
    )
  }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface SecurityInventorySnapshot {
  generatedAt: string
  /** Türetilir, beyan edilmez. */
  inventoryAcceptable: boolean
  blockingReasons: readonly string[]
  inventoryCollected: false
  egressPerformed: false
  secretsRead: false
}

export interface SecurityInventorySnapshotInput {
  generatedAt: string
  inventory: RuntimeInventory
  installed: readonly DependencyIdentity[]
  locked: readonly DependencyIdentity[]
  advisories: readonly AdvisoryRecord[]
}

export function buildSecurityInventorySnapshot(
  input: SecurityInventorySnapshotInput,
): SecurityInventorySnapshot {
  if (!input.generatedAt) throw new Error('snapshot requires a generation time')
  const blockingReasons: string[] = []
  const record = (label: string, check: () => void): void => {
    try {
      check()
    } catch (error) {
      blockingReasons.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  record('inventory', () => assertInventoryIsReadOnly(input.inventory))
  record('lock', () => assertInstalledMatchesLock(input.installed, input.locked))
  for (const advisory of input.advisories) {
    record(`advisory ${advisory.advisoryId}`, () => assertAdvisoryResolved(advisory))
  }
  return {
    generatedAt: input.generatedAt,
    inventoryAcceptable: blockingReasons.length === 0,
    blockingReasons,
    inventoryCollected: false,
    egressPerformed: false,
    secretsRead: false,
  }
}
