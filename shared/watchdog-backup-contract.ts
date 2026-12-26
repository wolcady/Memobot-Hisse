/**
 * V6-OPS-004 — Bekçi ve backup (Master Plan s.41)
 *
 * Plan satırı: "Watchdog health, güvenli update, broker açık emir/pozisyon, hisse dışı asset,
 * ledger, migration, graceful shutdown, rollback ve DB backup restore."
 *
 * V5'in çalışan bekçisi (`scripts/watchdog.mjs`, `server/watchdog.ts`) HİÇ DEĞİŞTİRİLMEDİ. Bu
 * modül onun kendi kurallarını yapısal değişmez hâline getirir — V6-REP-005'in V5 Gmail
 * otomasyonuna uyguladığı disiplinin aynısı. Hiçbir süreç başlatmaz, hiçbir yedek almaz, hiçbir
 * geri yükleme yapmaz, hiçbir broker'a bağlanmaz.
 *
 * V6-XPH-0014 (MEDIUM, non-blocking) "Gerçek V5 backup/restore ve broker mutabakatı kanıtı yok"
 * — kabul: "Gerçek hedefte onaylı consistent backup, manifest ve ayrı restore; SQLite WAL,
 * PostgreSQL, DPAPI, schema/hash, broker reconciliation ve rollback doğrulanır." retest_plan
 * OPS-004 ve REL-004'te "isolated restore, tamper/partial/disk-full/version mismatch and
 * fail-closed broker reconciliation" ister. Tamper/partial/version-mismatch senaryoları burada
 * yapısal olarak kanıtlanır; gerçek hedefte onaylı backup ve gerçek broker mutabakatı REL-004'te
 * kalır.
 */

import { type QuotaView } from './resource-optimization-contract.ts'
import { type RestoredArtifact, assertRestoredBytesMatch } from './interruption-fallback-contract.ts'

export { type QuotaView, type RestoredArtifact, assertRestoredBytesMatch }

/** Bu modül hiçbir yedek almaz. Sabit `false`. */
export const backupPerformed = false as const
/** Bu modül hiçbir geri yükleme yapmaz. Sabit `false`. */
export const restorePerformed = false as const
/** Bu modül hiçbir broker'a bağlanmaz. Sabit `false`. */
export const brokerReconciled = false as const

// ---------------------------------------------------------------------------
// Bekçi — V5'in kendi kuralları, birebir
// ---------------------------------------------------------------------------

/** `scripts/watchdog.mjs`'in kendi sekiz fazı; türetilmez, birebir sabittir. */
export type WatchdogPhase =
  | 'STARTING' | 'RUNNING' | 'VALIDATING' | 'INSTALLING'
  | 'STOPPED' | 'ERROR' | 'CHECK_ERROR' | 'FAILED'

/** V5'in ölçülmüş sabitleri. Bu modül bunları değiştirmez, yalnız zorunlu kılar. */
export const WATCHDOG_LIMITS = Object.freeze({
  /** `child.on('exit')` → `nextStart = Date.now() + 10000`. */
  RESTART_BACKOFF_MS: 10_000,
  /** `child.on('error')` → `nextStart = Date.now() + 30000`. */
  SPAWN_ERROR_BACKOFF_MS: 30_000,
  /** `ready(ms = 60000)`. */
  READINESS_WINDOW_MS: 60_000,
  /** `stopChild`: IPC durdurma sonrası beklenen süre. */
  GRACEFUL_STOP_MS: 90_000,
  /** Zorlamalı kill sonrası 20 × 500 ms. */
  FORCED_KILL_GRACE_MS: 10_000,
})

const ORIGIN_PATTERN = /^(https:\/\/github\.com\/|git@github\.com:)wolcady\/memobot-hisse(?:\.git)?$/i
const SHA_PATTERN = /^[0-9a-f]{40}$/

export interface SupervisorLock {
  /** Kilidi tutan süreç. */
  ownerPid: number
  /** O sürecin hâlâ yaşayıp yaşamadığı; çağıran ölçer, bu modül tahmin etmez. */
  ownerAlive: boolean
  /** Kilidi devralmaya çalışan süreç. */
  claimantPid: number
}

/**
 * "Bekçi zaten çalışıyor veya kilit kontrolü gerekli." — V5'in tek-örnek kuralı.
 *
 * Yaşayan bir sahibin kilidi hiçbir koşulda devralınamaz; iki bekçi aynı anda aynı botu
 * yönetirse çift başlatma ve çift kapatma mümkün olur. Kilit yalnız sahibi ölmüşse devralınır.
 * Geçersiz bir pid de devralma gerekçesi değildir: kimin tuttuğu bilinmeyen bir kilit, serbest
 * kilit değildir — V5 bu durumda da insan kontrolü ister.
 */
export function assertSingleSupervisorInstance(lock: SupervisorLock): void {
  if (!Number.isInteger(lock.ownerPid) || lock.ownerPid <= 0) {
    throw new Error('lock owner pid is not usable; manual lock inspection is required')
  }
  if (!Number.isInteger(lock.claimantPid) || lock.claimantPid <= 0) {
    throw new Error('claimant pid is not usable')
  }
  if (lock.ownerAlive && lock.ownerPid !== lock.claimantPid) {
    throw new Error('a live supervisor already owns the lock; a second watchdog may not start')
  }
}

export interface StateWrite {
  targetPath: string
  /** V5: `path + '.' + randomUUID() + '.tmp'`, `flag: 'wx'`, sonra `renameSync`. */
  temporaryPath: string | null
  exclusiveCreate: boolean
  renamedIntoPlace: boolean
}

/**
 * V5 durum dosyalarını asla yerinde yazmaz: geçici dosyaya `wx` ile yazar ve `rename` ile
 * yerine koyar. Bu, yarıda kesilen bir yazımın hiçbir zaman yarım bir `state.json` bırakmamasını
 * sağlar — V6-OPS-003'ün "atomik olarak commit edilmemiş manifest bir checkpoint değildir"
 * kuralının bekçi tarafındaki karşılığı.
 */
export function assertAtomicStateWrite(write: StateWrite): void {
  if (!write.targetPath) throw new Error('state write names no target')
  if (!write.temporaryPath) throw new Error('state write is in place; it must go through a temporary file')
  if (write.temporaryPath === write.targetPath) throw new Error('temporary path equals the target path')
  if (!write.exclusiveCreate) throw new Error('temporary file was not created exclusively')
  if (!write.renamedIntoPlace) throw new Error('temporary file was never renamed into place')
}

/** "Beklenmeyen GitHub origin." — bekçi yalnız bu deponun kopyasını yönetir. */
export function assertOriginPinned(origin: string): void {
  if (!ORIGIN_PATTERN.test(origin)) throw new Error(`unexpected GitHub origin: ${origin}`)
}

export interface UpdatePreconditions {
  /** `git status --porcelain --untracked-files=normal` boş mu. */
  workingTreeClean: boolean
  /** `git branch --show-current`. */
  branch: string
  targetSha: string
  /** `/api/watchdog/health` yanıtının `updateSafe` alanı. */
  updateSafe: boolean
}

/**
 * "güvenli update" — V5'in `clean()` kuralı: çalışma ağacı temiz VE dal `main`.
 *
 * Buna ek olarak hedef SHA 40-hex olmak zorundadır (V5'in `sha()` kontrolü) ve `updateSafe`
 * runtime'ın kendi onayıdır — bekçi bunu varsaymaz, sorar. Dördünden biri eksikse güncelleme
 * yapılmaz; kirli bir ağaç üzerine çekilen güncelleme yerel değişikliği sessizce gömer.
 */
export function assertUpdateOnlyWhenClean(preconditions: UpdatePreconditions): void {
  if (!preconditions.workingTreeClean) throw new Error('working tree is not clean; update refused')
  if (preconditions.branch !== 'main') {
    throw new Error(`update only runs on main; current branch is ${preconditions.branch || '(none)'}`)
  }
  if (!SHA_PATTERN.test(preconditions.targetSha)) throw new Error('update target is not a 40-hex commit sha')
  if (!preconditions.updateSafe) throw new Error('runtime did not report updateSafe; update refused')
}

export interface HealthProbe {
  supervisorSecretPresented: boolean
  supervisorSecretMatches: boolean
  ready: boolean
  checkUpdateRequested: boolean
  updateSafe: boolean
}

/**
 * `/api/watchdog/health` yalnız doğru supervisor secret ile yanıt verir (aksi 403) ve
 * `updateSafe` yalnız hazır VE açıkça sorulmuşken true olabilir; `safe()` hata verirse
 * `.catch(() => false)` ile false'a düşer.
 *
 * Yani "güncelleme güvenli" hiçbir zaman varsayılan değildir — sorulmamışsa, hazır değilse ya da
 * kontrol hata verdiyse cevap false'tur. Bu modül aynı kuralı dışarıdan da zorunlu kılar:
 * secret'sız bir yanıt sağlık kanıtı sayılmaz.
 */
export function assertHealthProbeTrustworthy(probe: HealthProbe): void {
  if (!probe.supervisorSecretPresented || !probe.supervisorSecretMatches) {
    throw new Error('health response without a matching supervisor secret is not evidence')
  }
  if (probe.updateSafe && !probe.ready) throw new Error('updateSafe cannot be true while the runtime is not ready')
  if (probe.updateSafe && !probe.checkUpdateRequested) {
    throw new Error('updateSafe cannot be true when the update check was not requested')
  }
}

export type RestartReason = 'CHILD_EXIT' | 'SPAWN_ERROR'

export interface RestartAttempt {
  reason: RestartReason
  /** Önceki denemeden bu yana geçen süre (ms). */
  elapsedSinceLastMs: number
}

/**
 * V5 yeniden başlatmayı geciktirir: normal çıkışta 10 sn, spawn hatasında 30 sn. Bu gecikme
 * olmadan çökme döngüsü saniyede onlarca süreç doğurur — bu oturumda birebir yaşandı, `dist`
 * eksikken bekçi aynı hatayı ~45 kez tekrarladı. Kural bu yüzden yapısaldır.
 */
export function assertRestartBackoffRespected(attempt: RestartAttempt): void {
  const floor = attempt.reason === 'SPAWN_ERROR'
    ? WATCHDOG_LIMITS.SPAWN_ERROR_BACKOFF_MS
    : WATCHDOG_LIMITS.RESTART_BACKOFF_MS
  if (!Number.isFinite(attempt.elapsedSinceLastMs) || attempt.elapsedSinceLastMs < 0) {
    throw new Error('restart interval is not a usable duration')
  }
  if (attempt.elapsedSinceLastMs < floor) {
    throw new Error(`restart after ${attempt.elapsedSinceLastMs} ms violates the ${floor} ms backoff`)
  }
}

export interface ShutdownAttempt {
  /** IPC `{ type: 'watchdog-stop' }` gönderildi mi. */
  gracefulSignalSent: boolean
  /** Nazik kapanış için beklenen süre (ms). */
  waitedMs: number
  stillRunning: boolean
  /** `stopChild(force)` çağrısının force bayrağı. */
  force: boolean
  killIssued: boolean
}

/**
 * "graceful shutdown" — V5'in en sert kuralı: 90 saniye beklenir ve süreç hâlâ ayaktaysa,
 * `force` verilmedikçe **kill edilmez, hata fırlatılır** ("Güvenli kapanış tamamlanmadı.").
 *
 * Canlı bir bot süreci kendi kapanış işini bitirmeden öldürülmez; bu, yarım yazılmış defter ve
 * açık broker emri bırakmamanın tek güvencesidir. Zorlamalı kill bile sınırsız değildir, ardından
 * 10 sn'lik bir pencere daha vardır.
 */
export function assertGracefulShutdownBeforeKill(attempt: ShutdownAttempt): void {
  if (!attempt.gracefulSignalSent) throw new Error('shutdown was attempted without the graceful stop signal')
  if (!Number.isFinite(attempt.waitedMs) || attempt.waitedMs < 0) throw new Error('shutdown wait is not a usable duration')
  if (attempt.killIssued) {
    if (attempt.waitedMs < WATCHDOG_LIMITS.GRACEFUL_STOP_MS) {
      throw new Error(`kill issued after only ${attempt.waitedMs} ms; the graceful window is ${WATCHDOG_LIMITS.GRACEFUL_STOP_MS} ms`)
    }
    if (!attempt.force) throw new Error('kill issued without force; an unforced shutdown must fail instead of killing')
  }
  if (!attempt.killIssued && attempt.stillRunning && attempt.waitedMs >= WATCHDOG_LIMITS.GRACEFUL_STOP_MS && attempt.force) {
    throw new Error('forced shutdown passed the graceful window but never issued the kill')
  }
}

// ---------------------------------------------------------------------------
// V6-XPH-0014 — backup, restore, rollback
// ---------------------------------------------------------------------------

/**
 * Bulgunun kendi kabul metninin saydığı depolama sınıfları, artı `SQLITE_FILE`.
 *
 * `SQLITE_FILE`: projenin gerçek çalışma biçimi. `node:sqlite`'ın `DatabaseSync`'i varsayılan
 * olarak klasik rollback-journal modunda çalışır (`journal_mode=delete`); hiçbir server
 * modülü `PRAGMA journal_mode=WAL` ayarlamaz (doğrulandı: scripts/v6-backup-restore.mjs'in
 * geliştirilmesi sırasında tüm server/*.ts taranmış, WAL referansı bulunamamıştır). Bu yüzden
 * `SQLITE_WAL` bu projenin hiçbir veritabanı için doğru sınıflandırma değildir; `SQLITE_FILE`
 * `VACUUM INTO` ile alınan tutarlı tek-dosya anlık görüntüyü adlandırır ve `walCheckpointed`
 * için (WAL dışı her motor gibi) `null` taşır — checkpoint kavramı bu motora uygulanmaz.
 */
export type BackupEngine = 'SQLITE_WAL' | 'SQLITE_FILE' | 'POSTGRESQL' | 'DPAPI_BLOB'

export interface BackupManifest {
  engine: BackupEngine
  schemaVersion: number
  sha256: string
  byteLength: number
  createdAt: string
  /** SQLite WAL için: yedek alınırken WAL checkpoint'i tamamlandı mı. */
  walCheckpointed: boolean | null
  /** Yedeğin tutarlı bir anlık görüntüden alındığı; canlı yazım sırasında kopyalanmış değil. */
  consistentSnapshot: boolean
}

/**
 * "onaylı consistent backup, manifest" — manifestsiz bir dosya yedek değildir.
 *
 * SQLite WAL için `walCheckpointed` zorunludur: WAL checkpoint'i yapılmadan kopyalanan bir
 * veritabanı, en son işlemleri içermeyebilir ve tutarsızdır. Diğer motorlar için alan `null`
 * olmalıdır — onlara ait olmayan bir bayrağı doldurmak, doldurulmuş olduğu izlenimi verir.
 * `consistentSnapshot` false ise yedek hiçbir koşulda kabul edilmez.
 */
export function assertBackupManifestComplete(manifest: BackupManifest): void {
  if (!/^[0-9a-f]{64}$/.test(manifest.sha256)) throw new Error('backup digest is not a sha256')
  if (!Number.isInteger(manifest.byteLength) || manifest.byteLength <= 0) {
    throw new Error('backup declares no usable byte length')
  }
  if (!Number.isInteger(manifest.schemaVersion) || manifest.schemaVersion <= 0) {
    throw new Error('backup declares no usable schema version')
  }
  if (!manifest.createdAt) throw new Error('backup declares no creation time')
  if (!manifest.consistentSnapshot) throw new Error('backup was not taken from a consistent snapshot')
  if (manifest.engine === 'SQLITE_WAL') {
    if (manifest.walCheckpointed !== true) throw new Error('SQLite WAL backup was not checkpointed')
  } else if (manifest.walCheckpointed !== null) {
    throw new Error(`walCheckpointed must be null for ${manifest.engine}`)
  }
}

export interface RestoreAttempt {
  manifest: BackupManifest
  restored: RestoredArtifact
  /** Geri yüklemenin yazıldığı yol. */
  restoreTargetPath: string
  /** Canlı veritabanının yolu. */
  livePath: string
  /** Hedef şemanın beklediği sürüm. */
  expectedSchemaVersion: number
  /** Geri yükleme sırasında diskte kalan boş alan (bayt). */
  freeBytesAtTarget: number | null
}

/**
 * "ayrı restore" ve retest_plan'in dört olumsuz senaryosu: isolated restore, tamper, partial,
 * disk-full, version mismatch.
 *
 * - **isolated**: geri yükleme hedefi canlı veritabanının üzerine yazamaz. Bir doğrulama
 *   koşusunun canlıyı ezmesi, yedeğin kendisinden daha büyük bir risktir.
 * - **tamper / partial**: baytlar ve uzunluk manifestle birebir eşleşmek zorunda
 *   (`assertRestoredBytesMatch`, V6-OPS-003'ten yeniden kullanılır — aynı kural iki kez yazılmaz).
 * - **disk-full**: hedefte yedeğin boyutu kadar yer olduğu ölçülmek zorunda; ölçülmemiş boş alan
 *   (`null`) fail-closed reddedilir, çünkü yarıda kalan bir geri yükleme yarım bir veritabanıdır.
 * - **version mismatch**: şema sürümü beklenenden farklıysa geri yükleme yapılmaz.
 */
export function assertRestoreIsSafe(attempt: RestoreAttempt): void {
  assertBackupManifestComplete(attempt.manifest)
  if (!attempt.restoreTargetPath) throw new Error('restore names no target path')
  if (!attempt.livePath) throw new Error('restore names no live path to protect')
  if (attempt.restoreTargetPath === attempt.livePath) {
    throw new Error('restore target is the live database; an isolated target is required')
  }
  if (attempt.manifest.schemaVersion !== attempt.expectedSchemaVersion) {
    throw new Error(
      `schema version mismatch: backup is ${attempt.manifest.schemaVersion}, target expects ${attempt.expectedSchemaVersion}`,
    )
  }
  if (attempt.freeBytesAtTarget === null) {
    throw new Error('free space at the restore target is not measured; fail closed')
  }
  if (!Number.isFinite(attempt.freeBytesAtTarget) || attempt.freeBytesAtTarget < 0) {
    throw new Error('free space measurement is not usable')
  }
  if (attempt.freeBytesAtTarget < attempt.manifest.byteLength) {
    throw new Error('not enough free space at the restore target')
  }
  assertRestoredBytesMatch(
    { index: 0, sha256: attempt.manifest.sha256, byteLength: attempt.manifest.byteLength },
    attempt.restored,
  )
}

// ---------------------------------------------------------------------------
// Broker mutabakatı — fail-closed
// ---------------------------------------------------------------------------

export type ReconciliationStatus = 'MATCHED' | 'MISMATCHED' | 'UNKNOWN'

export interface BrokerReconciliation {
  status: ReconciliationStatus
  /** Yerel deftere göre açık emir sayısı. */
  localOpenOrders: number | null
  /** Broker'ın bildirdiği açık emir sayısı. */
  brokerOpenOrders: number | null
  localPositions: number | null
  brokerPositions: number | null
  /** Hisse dışı varlıklar ayrı sayılır; hisse mutabakatına karıştırılamaz. */
  nonEquityAssetsSeen: number | null
  observedAt: string | null
}

/**
 * "broker açık emir/pozisyon" ve retest_plan'in "fail-closed broker reconciliation" maddesi.
 *
 * UNKNOWN mutabakat, mutabakat değildir: broker'a ulaşılamadıysa ya da sayılar okunamadıysa
 * sonuç bloke edilir — "ulaşamadım, demek ki açık emir yok" çıkarımı tam olarak bu kuralın
 * engellediği şeydir. MATCHED iddiası dört sayının da okunmuş ve açık emir/pozisyon sayılarının
 * birebir eşleşmiş olmasını gerektirir. Hisse dışı varlıklar ayrı bir sayaçtır ve eşleşme
 * hesabına katılmaz; karıştırılırsa bir fazlalık diğerini maskeleyebilir.
 */
export function assertBrokerReconciliationFailClosed(reconciliation: BrokerReconciliation): void {
  if (reconciliation.status === 'UNKNOWN') {
    throw new Error('broker reconciliation is UNKNOWN; fail closed, no new activity')
  }
  if (!reconciliation.observedAt) throw new Error('broker reconciliation carries no observation time')
  const counts: readonly (readonly [string, number | null])[] = [
    ['localOpenOrders', reconciliation.localOpenOrders],
    ['brokerOpenOrders', reconciliation.brokerOpenOrders],
    ['localPositions', reconciliation.localPositions],
    ['brokerPositions', reconciliation.brokerPositions],
  ]
  for (const [label, value] of counts) {
    if (value === null) throw new Error(`broker reconciliation did not read ${label}`)
    if (!Number.isInteger(value) || value < 0) throw new Error(`broker reconciliation has an invalid ${label}`)
  }
  if (reconciliation.status === 'MATCHED') {
    if (reconciliation.localOpenOrders !== reconciliation.brokerOpenOrders) {
      throw new Error('reconciliation claims MATCHED but open order counts differ')
    }
    if (reconciliation.localPositions !== reconciliation.brokerPositions) {
      throw new Error('reconciliation claims MATCHED but position counts differ')
    }
  } else if (
    reconciliation.localOpenOrders === reconciliation.brokerOpenOrders
    && reconciliation.localPositions === reconciliation.brokerPositions
  ) {
    throw new Error('reconciliation claims MISMATCHED but every count agrees')
  }
}

export interface RollbackTarget {
  sha: string
  /** Bu sürümün daha önce doğrulanmış olduğu kanıtı. */
  verifiedEvidenceRef: string | null
  /** Geri dönülecek sürümün yedeğinin şema sürümü. */
  schemaVersion: number
  expectedSchemaVersion: number
}

/**
 * "rollback" — doğrulanmamış bir sürüme geri dönmek, ileri gitmekten güvenli değildir.
 *
 * Hedef 40-hex bir commit olmak, kendi doğrulama kanıtını taşımak ve şema sürümü hedefin
 * beklediğiyle eşleşmek zorundadır; eski koda dönüp yeni şemayı bırakmak sessiz bir bozulmadır.
 */
export function assertRollbackTargetVerified(target: RollbackTarget): void {
  if (!SHA_PATTERN.test(target.sha)) throw new Error('rollback target is not a 40-hex commit sha')
  if (!target.verifiedEvidenceRef) throw new Error('rollback target carries no verified evidence')
  if (target.schemaVersion !== target.expectedSchemaVersion) {
    throw new Error(
      `rollback schema mismatch: target is ${target.schemaVersion}, runtime expects ${target.expectedSchemaVersion}`,
    )
  }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface WatchdogBackupSnapshot {
  generatedAt: string
  phase: WatchdogPhase
  /** Türetilir: yalnız her kontrol geçerse true. */
  supervisorHealthy: boolean
  blockingReasons: readonly string[]
  backupPerformed: false
  restorePerformed: false
  brokerReconciled: false
}

export interface WatchdogBackupSnapshotInput {
  generatedAt: string
  phase: WatchdogPhase
  lock: SupervisorLock
  probe: HealthProbe
  origin: string
}

export function buildWatchdogBackupSnapshot(input: WatchdogBackupSnapshotInput): WatchdogBackupSnapshot {
  if (!input.generatedAt) throw new Error('snapshot requires a generation time')
  const blockingReasons: string[] = []
  const checks: readonly (readonly [string, () => void])[] = [
    ['lock', () => assertSingleSupervisorInstance(input.lock)],
    ['health', () => assertHealthProbeTrustworthy(input.probe)],
    ['origin', () => assertOriginPinned(input.origin)],
  ]
  for (const [label, check] of checks) {
    try {
      check()
    } catch (error) {
      blockingReasons.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return {
    generatedAt: input.generatedAt,
    phase: input.phase,
    supervisorHealthy: blockingReasons.length === 0 && input.probe.ready,
    blockingReasons,
    backupPerformed: false,
    restorePerformed: false,
    brokerReconciled: false,
  }
}
