/**
 * V6-REP-004 — Run bağlantı ve ilerleme (Master Plan s.40)
 *
 * Plan kapsamı birebir: "GitHub run/commit/model/experiment bağlantıları; ilerleme hesaplaması
 * görev CI vs gölge/aktivasyon ayrı; özel işlem sonucu public issue'da yok."
 *
 * Bu modül üç şeyi yapar, hiçbirini kendisi hesaplamaz:
 *
 * 1. BAĞLANTILAR — zaten üretilmiş GitHub kimliklerini (commit SHA, run id, model id, deney id)
 *    paketler ve yapısal olarak doğrular. Bir run referansı kendi commit referansı olmadan
 *    duramaz: bağlantısız bir run iddiası sicilde iz bırakmaz.
 *
 * 2. İLERLEME AYRIMI — bu görevin asıl kuralı. Bir görevin CI'ının geçmiş ve DONE kabul edilmiş
 *    olması, o işin gölgede çalıştığı ya da canlıya alındığı anlamına ASLA gelmez. Üç boyut
 *    (CI kabulü, gölge, aktivasyon) ayrı sayaçlardır; `computeProgressTotals` bunları birbirine
 *    hiçbir koşulda eklemez. Gölge kendi kanıt referansını, aktivasyon ise V6-RSK'nin zaten
 *    hesaplamış olduğu `releaseActivationGate` sonucunu taşımak zorundadır — bu modül o kapıyı
 *    yeniden çalıştırmaz, yalnız ALLOWED sonucunu kanıt olarak kabul eder (V6-ORC-006'nın
 *    `compareDecisionTrailProvenance` disipliniyle aynı: zaten üretilmiş kararı görüntüler).
 *
 * 3. PUBLIC GİZLİLİK — docs/v6/SEC-006-PUBLIC-POLICY.json'un sabit izinli/yasaklı içerik
 *    sözlüğü birebir yeniden kullanılır. Bir public issue öğesi yasaklı bir sınıf taşıyamaz ve
 *    gerçekleşmiş işlem sonucu (REAL/PAPER) ya da sınıflandırılmamış (UNKNOWN) veri taşıyamaz;
 *    yalnız sentetik/indikatif içerik public yüzeye çıkabilir. Varsayılan DENY, fail-closed.
 *
 * Hiçbir runtime/order/risk-gate/aktivasyon değişikliği yok; bu modül hiçbir GitHub API'sine
 * bağlanmaz, hiçbir issue yazmaz, hiçbir aktivasyon yetkisi vermez.
 */

import type { TradeDataClass } from './trade-data-privacy.ts'
import type { ReleaseActivationResult } from './trade-data-privacy.ts'
import type { ModelStatus } from './model-registry-contract.ts'
import type { ExperimentCompleteness } from './champion-challenger-contract.ts'
import type { LearningEngine } from './learning-event-contract.ts'

export type { TradeDataClass, ReleaseActivationResult, ModelStatus, ExperimentCompleteness, LearningEngine }

// --- 1. GitHub bağlantıları ----------------------------------------------------------------

/** Sicil şemasının kendi commit_sha kalıbı (docs/v6/schemas/register.schema.json) birebir. */
const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/

/** GitHub Actions'ın kendi conclusion değerleri; bu modül yeni bir sonuç türü icat etmez. */
export type RunConclusion =
  | 'success'
  | 'failure'
  | 'cancelled'
  | 'timed_out'
  | 'skipped'
  | 'neutral'
  | 'action_required'

export interface CommitLink {
  taskId: string
  commitSha: string
}

export interface RunLink {
  taskId: string
  runId: number
  conclusion: RunConclusion
  /** Bu run'ın doğruladığı commit; CommitLink ile eşleşmek zorundadır. */
  headSha: string
}

export interface ModelLink {
  engine: LearningEngine
  modelId: string
  status: ModelStatus
}

export interface ExperimentLink {
  engine: LearningEngine
  experimentId: string
  completeness: ExperimentCompleteness
}

export function assertCommitLinksWellFormed(links: readonly CommitLink[]): void {
  const seen = new Set<string>()
  for (const link of links) {
    if (!link.taskId.trim()) throw new Error('commit link requires a taskId')
    if (!COMMIT_SHA_PATTERN.test(link.commitSha)) {
      throw new Error(`commit link ${link.taskId} carries a malformed commitSha`)
    }
    const key = `${link.taskId}::${link.commitSha}`
    if (seen.has(key)) throw new Error(`duplicate commit link for ${key}`)
    seen.add(key)
  }
}

export function assertRunLinksWellFormed(links: readonly RunLink[]): void {
  const seen = new Set<number>()
  for (const link of links) {
    if (!link.taskId.trim()) throw new Error('run link requires a taskId')
    if (!Number.isInteger(link.runId) || link.runId < 1) {
      throw new Error(`run link ${link.taskId} carries a non-positive runId`)
    }
    if (!COMMIT_SHA_PATTERN.test(link.headSha)) {
      throw new Error(`run link ${link.runId} carries a malformed headSha`)
    }
    if (seen.has(link.runId)) throw new Error(`duplicate run link for run ${link.runId}`)
    seen.add(link.runId)
  }
}

/**
 * "run/commit bağlantıları": bir run referansı, doğruladığı commit'in kendi referansı sicilde
 * yokken duramaz. Bağlantısız bir run, hangi koda ait olduğu belirsiz bir CI iddiasıdır.
 */
export function assertEveryRunLinkHasCommitLink(
  runs: readonly RunLink[],
  commits: readonly CommitLink[],
): void {
  const known = new Set(commits.map((c) => `${c.taskId}::${c.commitSha}`))
  for (const run of runs) {
    const key = `${run.taskId}::${run.headSha}`
    if (!known.has(key)) {
      throw new Error(`run ${run.runId} references an unlinked commit for ${run.taskId}`)
    }
  }
}

export function assertNoDuplicateModelLinks(links: readonly ModelLink[]): void {
  const seen = new Set<string>()
  for (const link of links) {
    if (!link.modelId.trim()) throw new Error('model link requires a modelId')
    const key = `${link.engine}::${link.modelId}`
    if (seen.has(key)) throw new Error(`duplicate model link for ${key}`)
    seen.add(key)
  }
}

export function assertNoDuplicateExperimentLinks(links: readonly ExperimentLink[]): void {
  const seen = new Set<string>()
  for (const link of links) {
    if (!link.experimentId.trim()) throw new Error('experiment link requires an experimentId')
    const key = `${link.engine}::${link.experimentId}`
    if (seen.has(key)) throw new Error(`duplicate experiment link for ${key}`)
    seen.add(key)
  }
}

// --- 2. İlerleme: görev CI vs gölge/aktivasyon ayrımı ---------------------------------------

/** Bir görevin yalnız CI/kabul ekseni. Burada aktivasyonu anlatan hiçbir değer yoktur. */
export type TaskCiState = 'NOT_STARTED' | 'CI_PENDING' | 'CI_PASSED' | 'ACCEPTED_DONE'

/** Bir görevin tamamen ayrı dağıtım ekseni. CI ekseninden hiçbir değer buraya geçemez. */
export type DeploymentState = 'NOT_DEPLOYED' | 'SHADOW' | 'ACTIVATED'

export interface TaskProgressEntry {
  taskId: string
  ciState: TaskCiState
  deploymentState: DeploymentState
  /** Yalnız SHADOW için zorunlu; gölge çalışmanın kendi kanıt referansı. */
  shadowEvidenceRef: string | null
  /**
   * Yalnız ACTIVATED için zorunlu: V6-RSK'nin `releaseActivationGate`'inin zaten ürettiği
   * sonuç. Bu modül kapıyı yeniden çalıştırmaz; ALLOWED olmayan bir sonuç aktivasyon kanıtı
   * sayılmaz.
   */
  activationGate: ReleaseActivationResult | null
}

/**
 * Bu görevin somut mekanizması: dağıtım durumu kendi ayrı kanıtını taşımak zorundadır.
 * CI'ın geçmiş olması gölge ya da aktivasyon kanıtı DEĞİLDİR; NOT_DEPLOYED ise hiçbir
 * dağıtım kanıtı taşıyamaz (sessiz iddia yok). V6-UIX-004'ün "sahte başarı yok" ve
 * V6-REP-003'ün "sahte alarm yok" kurallarının ilerleme yüzeyindeki karşılığı.
 */
export function assertDeploymentStateHasOwnEvidence(entry: TaskProgressEntry): void {
  switch (entry.deploymentState) {
    case 'NOT_DEPLOYED':
      if (entry.shadowEvidenceRef !== null) {
        throw new Error(`${entry.taskId}: NOT_DEPLOYED must not carry shadow evidence`)
      }
      if (entry.activationGate !== null) {
        throw new Error(`${entry.taskId}: NOT_DEPLOYED must not carry an activation gate result`)
      }
      return
    case 'SHADOW':
      if (!entry.shadowEvidenceRef?.trim()) {
        throw new Error(`${entry.taskId}: SHADOW requires its own shadowEvidenceRef`)
      }
      if (entry.activationGate !== null) {
        throw new Error(`${entry.taskId}: SHADOW must not carry an activation gate result`)
      }
      return
    case 'ACTIVATED':
      if (!entry.activationGate) {
        throw new Error(`${entry.taskId}: ACTIVATED requires an activation gate result`)
      }
      if (entry.activationGate.decision !== 'ALLOWED') {
        throw new Error(
          `${entry.taskId}: ACTIVATED requires an ALLOWED activation gate, not ${entry.activationGate.decision}`,
        )
      }
      return
    default: {
      const never: never = entry.deploymentState
      throw new Error(`unknown deployment state ${String(never)}`)
    }
  }
}

/** Kabul edilmemiş bir görev gölgede çalışıyor ya da canlıda sayılamaz. */
export function assertDeploymentNeverExceedsCi(entry: TaskProgressEntry): void {
  if (entry.deploymentState !== 'NOT_DEPLOYED' && entry.ciState !== 'ACCEPTED_DONE') {
    throw new Error(
      `${entry.taskId}: ${entry.deploymentState} requires ACCEPTED_DONE CI state, not ${entry.ciState}`,
    )
  }
}

export interface ProgressTotals {
  /** Görev CI ekseni: kabul edilmiş görev sayısı. Aktivasyonla ilgisi yoktur. */
  ciAccepted: number
  /** Ayrı eksen: gölgede çalışan görev sayısı. */
  shadow: number
  /** Ayrı eksen: canlıya alınmış görev sayısı. */
  activated: number
  total: number
}

/**
 * Üç sayaç tamamen ayrı tutulur: `ciAccepted` asla `shadow`/`activated`'ı içermez diye
 * toplanmaz, `activated` da bir "ilerleme yüzdesi" içinde CI kabulüyle karıştırılmaz.
 * Planın "ilerleme hesaplaması görev CI vs gölge/aktivasyon ayrı" şartı budur.
 */
export function computeProgressTotals(entries: readonly TaskProgressEntry[]): ProgressTotals {
  const seen = new Set<string>()
  for (const entry of entries) {
    if (!entry.taskId.trim()) throw new Error('progress entry requires a taskId')
    if (seen.has(entry.taskId)) throw new Error(`duplicate progress entry for ${entry.taskId}`)
    seen.add(entry.taskId)
    assertDeploymentStateHasOwnEvidence(entry)
    assertDeploymentNeverExceedsCi(entry)
  }
  return {
    ciAccepted: entries.filter((e) => e.ciState === 'ACCEPTED_DONE').length,
    shadow: entries.filter((e) => e.deploymentState === 'SHADOW').length,
    activated: entries.filter((e) => e.deploymentState === 'ACTIVATED').length,
    total: entries.length,
  }
}

// --- 3. Public issue gizliliği ---------------------------------------------------------------

/** docs/v6/SEC-006-PUBLIC-POLICY.json `allowed_public_content` birebir. */
export const ALLOWED_PUBLIC_CONTENT = [
  'REVIEWED_CODE',
  'SYNTHETIC_FIXTURE',
  'SYNTHETIC_RESULT',
  'PERMITTED_AGGREGATE',
  'PERMITTED_MANIFEST',
  'VERIFIED_MODEL_CANDIDATE',
] as const

/** docs/v6/SEC-006-PUBLIC-POLICY.json `denied_public_content` birebir. */
export const DENIED_PUBLIC_CONTENT = [
  'PRIVATE_ACCOUNT',
  'PRIVATE_TRADES',
  'CREDENTIAL',
  'RUNTIME_CONFIG',
  'DATABASE',
  'BACKUP',
  'RAW_MARKET_DATA',
  'UNKNOWN',
] as const

export type AllowedPublicContent = (typeof ALLOWED_PUBLIC_CONTENT)[number]
export type DeniedPublicContent = (typeof DENIED_PUBLIC_CONTENT)[number]
export type PublicContentClass = AllowedPublicContent | DeniedPublicContent

/** Gerçekleşmiş işlem sonucu sayılan veri sınıfları; public yüzeye hiçbiri çıkamaz. */
const EXECUTED_TRADE_CLASSES: readonly TradeDataClass[] = ['REAL', 'PAPER']

export interface PublicIssueItem {
  itemId: string
  contentClass: PublicContentClass
  /** Öğe hiçbir işlem verisi taşımıyorsa null; taşıyorsa sınıfı açıkça beyan edilmelidir. */
  tradeDataClass: TradeDataClass | null
}

/**
 * "özel işlem sonucu public issue'da yok" kuralının somut mekanizması. Fail-closed: yasaklı
 * içerik sınıfı, gerçekleşmiş işlem verisi (REAL/PAPER) ve sınıflandırılmamış (UNKNOWN) veri
 * reddedilir. Yalnız SIMULATED/INDICATIVE veri, izinli bir içerik sınıfı altında geçebilir.
 */
export function assertNoPrivateTradeResultInPublicIssue(items: readonly PublicIssueItem[]): void {
  const denied = new Set<string>(DENIED_PUBLIC_CONTENT)
  const allowed = new Set<string>(ALLOWED_PUBLIC_CONTENT)
  const seen = new Set<string>()
  for (const item of items) {
    if (!item.itemId.trim()) throw new Error('public issue item requires an itemId')
    if (seen.has(item.itemId)) throw new Error(`duplicate public issue item ${item.itemId}`)
    seen.add(item.itemId)
    if (denied.has(item.contentClass)) {
      throw new Error(`public issue item ${item.itemId} carries denied content ${item.contentClass}`)
    }
    if (!allowed.has(item.contentClass)) {
      throw new Error(`public issue item ${item.itemId} carries unknown content class`)
    }
    if (item.tradeDataClass === null) continue
    if (item.tradeDataClass === 'UNKNOWN') {
      throw new Error(`public issue item ${item.itemId} carries unclassified trade data`)
    }
    if (EXECUTED_TRADE_CLASSES.includes(item.tradeDataClass)) {
      throw new Error(
        `public issue item ${item.itemId} carries executed ${item.tradeDataClass} trade results`,
      )
    }
  }
}

// --- Snapshot ---------------------------------------------------------------------------------

export interface ProjectTrackingSnapshot {
  generatedAt: string
  commitLinks: CommitLink[]
  runLinks: RunLink[]
  modelLinks: ModelLink[]
  experimentLinks: ExperimentLink[]
  progress: TaskProgressEntry[]
  progressTotals: ProgressTotals
  publicIssueItems: PublicIssueItem[]
}

export type ProjectTrackingSnapshotInput = Omit<ProjectTrackingSnapshot, 'progressTotals'>

export function buildProjectTrackingSnapshot(
  input: ProjectTrackingSnapshotInput,
): ProjectTrackingSnapshot {
  if (!Number.isFinite(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  assertCommitLinksWellFormed(input.commitLinks)
  assertRunLinksWellFormed(input.runLinks)
  assertEveryRunLinkHasCommitLink(input.runLinks, input.commitLinks)
  assertNoDuplicateModelLinks(input.modelLinks)
  assertNoDuplicateExperimentLinks(input.experimentLinks)
  assertNoPrivateTradeResultInPublicIssue(input.publicIssueItems)
  const progressTotals = computeProgressTotals(input.progress)
  return {
    generatedAt: input.generatedAt,
    commitLinks: input.commitLinks.map((l) => ({ ...l })),
    runLinks: input.runLinks.map((l) => ({ ...l })),
    modelLinks: input.modelLinks.map((l) => ({ ...l })),
    experimentLinks: input.experimentLinks.map((l) => ({
      ...l,
      completeness: { ...l.completeness },
    })),
    progress: input.progress.map((e) => ({
      ...e,
      activationGate: e.activationGate
        ? { decision: e.activationGate.decision, reasons: [...e.activationGate.reasons] }
        : null,
    })),
    progressTotals,
    publicIssueItems: input.publicIssueItems.map((i) => ({ ...i })),
  }
}
