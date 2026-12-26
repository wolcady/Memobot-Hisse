#!/usr/bin/env node
// V6-XPH-0014 — gercek, calisan yedekleme + izole geri yukleme araci.
//
// WAL mod degil: node:sqlite'in DatabaseSync'i varsayilan olarak klasik rollback-journal
// modunda calisiyor (journal_mode=delete) ve projede hicbir yerde PRAGMA journal_mode=WAL
// ayarlanmamis (grep ile dogrulandi). Bu yuzden shared/watchdog-backup-contract.ts'nin
// BackupEngine birligine 'SQLITE_FILE' eklendi (WAL olmayan, VACUUM INTO ile alinan tutarli
// tek-dosya anlik goruntu); walCheckpointed bu motor icin null kalir (checkpoint kavrami yok).
//
// Canli veritabanina SIFIR yazma: her SQLite dosyasi { readOnly: true } ile acilir ve yalnizca
// VACUUM INTO calistirilir (SQLite'in kendi tutarli anlik goruntu mekanizmasi; kaynagi
// degistirmez). DPAPI baglanti dosyalari (.enc/.key) zaten sifreli blob'lar; duz fs kopyasi.
//
// Geri yukleme HER ZAMAN izole bir hedefe yazar (canli yolun UZERINE asla yazilmaz) ve
// shared/watchdog-backup-contract.ts'nin assertRestoreIsSafe + assertBackupManifestComplete
// kurallarindan gecmek zorundadir: sha256/boyut birebir, serbest alan olculmus ve yeterli,
// sema surumu eslesmis, tutarli anlik goruntu true olmadan reddedilir.
//
// Kullanim:
//   node scripts/v6-backup-restore.mjs backup   [--runtime-dir <dir>] [--out <dir>]
//   node scripts/v6-backup-restore.mjs restore  --manifest <backup-dir>/backup-manifest.json --out <dir>
//   node scripts/v6-backup-restore.mjs --self-test   (sentetik fixture, hic gercek dosyaya dokunmaz)
//
// Cikis kodu 0 = basari, 1 = fail-closed red (hicbir sey sessizce kabul edilmez).

import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, statfsSync, writeFileSync,
} from 'node:fs'
import * as nodeOs from 'node:os'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  assertBackupManifestComplete,
  assertRestoreIsSafe,
} from '../shared/watchdog-backup-contract.ts'

/** Bu aracin kendi manifest-sema surumu. Uygulama DB'leri hicbir yerde PRAGMA user_version
 * kullanmiyor (grep ile dogrulandi); bu deger bir uygulama sema surumu DEGIL, yalniz bu
 * aracin kendi ciktisinin surumudur -- restore sirasinda "version mismatch" senaryosunu
 * gercek anlamli bir kontrole baglamak icin var: eski/uyumsuz bir araç ciktisi reddedilir. */
export const BACKUP_TOOL_SCHEMA_VERSION = 1

/** Yerel dosya sisteminde "retention" kavrami yok (CLD-007'nin bulut artifact retention'inin
 * aksine); assertRestoredBytesMatch bir expiresAt bekliyor. Bunu durust bicimde "hic suresi
 * dolmaz" olarak modelliyoruz -- sahte bir bulut retention tarihi uydurmuyoruz. */
const NEVER_EXPIRES = '9999-12-31T23:59:59.000Z'

function connectionsDirectory(env = process.env) {
  const windows = process.platform === 'win32'
  return env.MEMOBOT_CONNECTIONS_DIR || (windows
    ? join(env.LOCALAPPDATA || homedir(), 'Memobot-Hisse')
    : join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'memobot-hisse'))
}

function discoverSources(runtimeDir) {
  const sources = []
  if (existsSync(runtimeDir)) {
    for (const name of readdirSync(runtimeDir)) {
      if (name.endsWith('.sqlite')) sources.push({ path: join(runtimeDir, name), kind: 'SQLITE_FILE' })
    }
  }
  const connDir = connectionsDirectory()
  for (const name of ['connections.v1.enc', 'connections.v1.key']) {
    const path = join(connDir, name)
    if (existsSync(path)) sources.push({ path, kind: 'DPAPI_BLOB' })
  }
  return sources
}

function sha256Of(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function backupOne(source, outDir) {
  const name = basename(source.path)
  const destPath = join(outDir, name)
  if (existsSync(destPath)) throw new Error(`refusing to overwrite existing backup output ${destPath}`)
  if (source.kind === 'SQLITE_FILE') {
    const db = new DatabaseSync(source.path, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout=3000')
      db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`)
    } finally {
      db.close()
    }
  } else {
    copyFileSync(source.path, destPath)
  }
  const byteLength = statSync(destPath).size
  const manifest = {
    sourcePath: source.path,
    destFile: name,
    engine: source.kind,
    schemaVersion: BACKUP_TOOL_SCHEMA_VERSION,
    sha256: sha256Of(destPath),
    byteLength,
    createdAt: new Date().toISOString(),
    walCheckpointed: null,
    consistentSnapshot: true,
  }
  assertBackupManifestComplete(manifest)
  return manifest
}

export function runBackup({ runtimeDir, outDir }) {
  const sources = discoverSources(runtimeDir)
  mkdirSync(outDir, { recursive: true })
  const entries = sources.map(source => backupOne(source, outDir))
  const combined = { createdAt: new Date().toISOString(), toolSchemaVersion: BACKUP_TOOL_SCHEMA_VERSION, entries }
  writeFileSync(join(outDir, 'backup-manifest.json'), JSON.stringify(combined, null, 2) + '\n')
  return combined
}

function freeBytesAt(dir) {
  mkdirSync(dir, { recursive: true })
  const info = statfsSync(dir)
  return info.bavail * info.bsize
}

function restoreOne(entry, backupDir, restoreDir) {
  const backupFile = join(backupDir, entry.destFile)
  const restoreTargetPath = resolve(join(restoreDir, entry.destFile))
  const livePath = resolve(entry.sourcePath)
  if (restoreTargetPath === livePath) {
    throw new Error(`refusing restore: target ${restoreTargetPath} equals the live path`)
  }
  const freeBytesAtTarget = freeBytesAt(restoreDir)
  copyFileSync(backupFile, restoreTargetPath)
  const restoredByteLength = statSync(restoreTargetPath).size
  const restoredSha256 = sha256Of(restoreTargetPath)
  const attempt = {
    manifest: entry,
    restored: {
      restoredSha256,
      restoredByteLength,
      storageReportedSha256: entry.sha256,
      expiresAt: NEVER_EXPIRES,
      expired: false,
    },
    restoreTargetPath,
    livePath,
    expectedSchemaVersion: BACKUP_TOOL_SCHEMA_VERSION,
    freeBytesAtTarget,
  }
  assertRestoreIsSafe(attempt)
  if (entry.engine === 'SQLITE_FILE') {
    const db = new DatabaseSync(restoreTargetPath, { readOnly: true })
    try {
      const row = db.prepare('PRAGMA integrity_check').get()
      const result = row && row.integrity_check
      if (result !== 'ok') throw new Error(`restored database failed integrity_check: ${result}`)
    } finally {
      db.close()
    }
  }
  return { ...entry, restoreTargetPath, restoredSha256, restoredByteLength }
}

export function runRestore({ manifestPath, restoreDir }) {
  const backupDir = resolve(manifestPath, '..')
  const combined = JSON.parse(readFileSync(manifestPath, 'utf8'))
  mkdirSync(restoreDir, { recursive: true })
  const results = combined.entries.map(entry => restoreOne(entry, backupDir, restoreDir))
  return { restoreDir, results }
}

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a.startsWith('--')) { out[a.slice(2)] = argv[i + 1]; i += 1 } else out._.push(a)
  }
  return out
}

async function main() {
  const [, , command, ...rest] = process.argv
  const args = parseArgs(rest)
  if (command === 'backup') {
    const runtimeDir = resolve(args['runtime-dir'] || 'runtime')
    const outDir = resolve(args.out || join('backups', new Date().toISOString().replace(/[:.]/g, '-')))
    const combined = runBackup({ runtimeDir, outDir })
    console.log(`backup OK: ${combined.entries.length} dosya -> ${outDir}`)
    for (const e of combined.entries) console.log(`  ${e.destFile}  ${e.byteLength}B  sha256=${e.sha256}`)
    return
  }
  if (command === 'restore') {
    const manifestPath = resolve(args.manifest)
    const restoreDir = resolve(args.out)
    const { results } = runRestore({ manifestPath, restoreDir })
    console.log(`restore OK: ${results.length} dosya -> ${restoreDir} (izole, canli yol degil)`)
    for (const r of results) console.log(`  ${r.destFile}  sha256 dogrulandi`)
    return
  }
  if (command === '--self-test') {
    selfTest()
    return
  }
  console.error('kullanim: v6-backup-restore.mjs backup|restore|--self-test ...')
  process.exitCode = 1
}

/**
 * Sentetik fixture'larla tam dongu + dort fail-closed senaryo. Gercek host'a veya calisan bota
 * dokunmaz; `os.tmpdir()` altinda kendi izole dizinini kurar ve sonunda temizler.
 */
function selfTest() {
  const { mkdtempSync, rmSync, writeFileSync: write, copyFileSync: copy } = fs
  const os = nodeOs
  const root = mkdtempSync(join(os.tmpdir(), 'v6-xph0014-selftest-'))
  const runtimeDir = join(root, 'runtime')
  const connDir = join(root, 'conn')
  const outDir = join(root, 'backup')
  mkdirSync(runtimeDir, { recursive: true })
  mkdirSync(connDir, { recursive: true })
  process.env.MEMOBOT_CONNECTIONS_DIR = connDir
  let checks = 0
  function check(label, fn) {
    fn()
    checks += 1
    console.log(`  [${checks}] PASS -- ${label}`)
  }
  function expectThrow(label, fn) {
    try {
      fn()
      throw new Error(`expected ${label} to fail-close, but it succeeded`)
    } catch (error) {
      if (error.message.startsWith('expected ')) throw error
      checks += 1
      console.log(`  [${checks}] PASS (fail-closed as expected) -- ${label}: ${error.message}`)
    }
  }
  try {
    const db = new DatabaseSync(join(runtimeDir, 'sample.sqlite'))
    db.exec('CREATE TABLE t(x)'); db.exec('INSERT INTO t VALUES (1)')
    db.close()
    write(join(connDir, 'connections.v1.enc'), 'fixture')
    write(join(connDir, 'connections.v1.key'), 'fixture-key')

    let combined
    check('backup: discovers sqlite + DPAPI files and produces a valid manifest', () => {
      combined = runBackup({ runtimeDir, outDir })
      if (combined.entries.length !== 3) throw new Error(`expected 3 entries, got ${combined.entries.length}`)
    })

    check('restore: isolated target round-trips with verified sha256 + integrity_check', () => {
      const restoreDir = join(root, 'restore-ok')
      const { results } = runRestore({ manifestPath: join(outDir, 'backup-manifest.json'), restoreDir })
      if (results.length !== 3) throw new Error(`expected 3 restored files, got ${results.length}`)
    })

    expectThrow('restore onto the live path is rejected before any write', () => {
      runRestore({ manifestPath: join(outDir, 'backup-manifest.json'), restoreDir: runtimeDir })
    })

    expectThrow('tampered backup bytes are rejected by sha256 mismatch', () => {
      const tamperedDir = join(root, 'backup-tampered')
      mkdirSync(tamperedDir, { recursive: true })
      for (const e of combined.entries) copy(join(outDir, e.destFile), join(tamperedDir, e.destFile))
      const manifest = JSON.parse(fs.readFileSync(join(outDir, 'backup-manifest.json'), 'utf8'))
      write(join(tamperedDir, 'backup-manifest.json'), JSON.stringify(manifest))
      const fd = fs.openSync(join(tamperedDir, manifest.entries[0].destFile), 'r+')
      fs.writeSync(fd, Buffer.from([0, 0, 0, 0]), 0, 4, 20)
      fs.closeSync(fd)
      runRestore({ manifestPath: join(tamperedDir, 'backup-manifest.json'), restoreDir: join(root, 'restore-tampered') })
    })

    expectThrow('schema-version mismatch is rejected', () => {
      const badDir = join(root, 'backup-badversion')
      mkdirSync(badDir, { recursive: true })
      for (const e of combined.entries) copy(join(outDir, e.destFile), join(badDir, e.destFile))
      const manifest = JSON.parse(fs.readFileSync(join(outDir, 'backup-manifest.json'), 'utf8'))
      manifest.entries[0].schemaVersion = 999
      write(join(badDir, 'backup-manifest.json'), JSON.stringify(manifest))
      runRestore({ manifestPath: join(badDir, 'backup-manifest.json'), restoreDir: join(root, 'restore-badversion') })
    })

    console.log(JSON.stringify({ self_test: 'PASS', checks }))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// `file://${process.argv[1]}` breaks on Windows (backslashes, missing host/slash normalization),
// which silently skipped main() there -- a real bug caught by a failed host run, not this sandbox
// (Linux path separators happened to make the broken comparison pass). pathToFileURL is the
// correct, platform-safe way to compare "am I the entry module" on every OS.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('FAIL-CLOSED:', error.message)
    process.exitCode = 1
  })
}
