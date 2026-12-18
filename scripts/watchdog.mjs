import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, openSync, closeSync } from 'node:fs'
import { resolve, join, isAbsolute } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
if (existsSync('.env')) process.loadEnvFile('.env')
const dir = resolve('runtime', 'watchdog')
mkdirSync(dir, { recursive: true })
const port = Number(process.env.PORT ?? 3017)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PORT geçersiz.')
const statePath = join(dir, 'state.json'), approvalPath = join(dir, 'approval.json'), eventPath = join(dir, 'event.json')
const lockPath = join(dir, 'owner.pid')
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null } }
function write(path, value) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, JSON.stringify(value), { flag: 'wx' })
  renameSync(tmp, path)
}
function alive(pid) { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } }
let lock
try { lock = openSync(lockPath, 'wx') }
catch {
  const owner = Number(readFileSync(lockPath, 'utf8'))
  if (!Number.isInteger(owner) || owner <= 0 || alive(owner)) throw Error('Bekçi zaten çalışıyor veya kilit kontrolü gerekli.')
  rmSync(lockPath)
  lock = openSync(lockPath, 'wx')
}
writeFileSync(lock, String(process.pid))
closeSync(lock)
process.on('exit', () => { try { rmSync(lockPath) } catch {} })
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20000,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
const origin = git('remote', 'get-url', 'origin')
if (!/^(https:\/\/github\.com\/|git@github\.com:)wolcady\/memobot-hisse(?:\.git)?$/i.test(origin)) throw Error('Beklenmeyen GitHub origin.')
const current = () => git('rev-parse', 'HEAD')
const clean = () => !git('status', '--porcelain', '--untracked-files=normal') && git('branch', '--show-current') === 'main'
const secret = randomUUID()
let child, stopping = false, failures = 0, update = null, nextCheck = 0, nextStart = 0
let state = { running: true, phase: 'STARTING', current: current(), update: null, message: '', checkedAt: null }
function status(phase, message = '') {
  state = { ...state, phase, message, current: current(), update, updatedAt: new Date().toISOString() }
  write(statePath, state)
}
function event(message) { write(eventPath, { id: randomUUID(), message, at: new Date().toISOString() }) }
async function health(checkUpdate = false) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/api/watchdog/health', { headers: { 'x-memobot-supervisor': secret, 'x-memobot-check-update': checkUpdate ? '1' : '0' }, signal: AbortSignal.timeout(checkUpdate ? 30000 : 4000) })
    return res.ok ? await res.json() : null
  } catch { return null }
}
const pythonConfigPath = join(dir, 'python-environments.json')
const pythonExecutable = folder => join(folder, 'Scripts', 'python.exe')
const environments = [
  { key: 'BORSAPY_PYTHON', manifest: 'requirements-borsapy.txt', legacy: resolve('runtime/borsapy-venv'), imports: 'import borsapy, PIL, openpyxl, importlib.util; assert importlib.util.find_spec("tradingview_screener") is None; assert importlib.util.find_spec("borsapy.scanner") is None' },
  { key: 'MEMOBOT_US_RESEARCH_PYTHON', manifest: 'requirements-us-research.txt', legacy: resolve('runtime/us-research-venv'), imports: 'import openbb_sec, tradingagents, langchain_openai' },
]
function configuredPython() {
  const saved = read(pythonConfigPath) ?? {}
  const result = {}
  for (const item of environments) {
    const path = saved[item.key]?.path
    if (typeof path === 'string' && isAbsolute(path) && existsSync(path)) result[item.key] = path
  }
  return result
}
// Record installed distributions and interpreter version locally; never upload environment details.
function capturePython(path, source, hash, adopted = false) {
  const evidence = execFileSync(path, ['-I', '-c',
    'import sys,json,importlib.metadata as m; print(json.dumps({"python":sys.version.split()[0],"packages":sorted({(d.metadata["Name"] or "",d.version) for d in m.distributions() if d.metadata["Name"]})}))'],
    { cwd: source, encoding: 'utf8', timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const observed = JSON.parse(evidence)
  return { path: resolve(path), hash, adopted, python: observed.python, packages: observed.packages, verifiedAt: new Date().toISOString() }
}
async function verifyPython(path, item, manifest, source) {
  await run(path, ['-I', '-c', item.imports], source, 60000)
  await run(path, ['-I', '-c',
    'import sys; from pathlib import Path; from importlib.metadata import version; from pip._vendor.packaging.requirements import Requirement; reqs=[Requirement(line.strip()) for line in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines() if line.strip() and not line.lstrip().startswith("#")]; assert all(not r.url and r.specifier.contains(version(r.name), prereleases=True) for r in reqs if r.marker is None or r.marker.evaluate()), "Installed versions do not match requirements"',
    manifest], source, 60000)
}
async function preparePython(source, initial = false) {
  const previous = read(pythonConfigPath) ?? {}
  const next = {}
  for (const item of environments) {
    const manifest = join(source, item.manifest)
    if (!existsSync(manifest)) throw Error('Python gereksinim dosyası eksik: ' + item.manifest)
    const builder = item.key === 'BORSAPY_PYTHON' ? join(source, 'scripts', 'v6-bda-build-borsapy.py') : null
    const identity = createHash('sha256').update('python312-v2\n').update(readFileSync(manifest))
    if (builder) identity.update(readFileSync(builder))
    const hash = identity.digest('hex').slice(0, 24)
    const folder = join(dir, 'python-' + item.key.toLowerCase() + '-' + hash)
    const path = pythonExecutable(folder)
    const marker = join(folder, '.memobot-ready')
    const legacy = process.env[item.key]?.trim() || pythonExecutable(item.legacy)
    // A changed manifest does not require installation when the exact requirements
    // are already met by a functioning interpreter. Never upgrade it in place.
    const candidates = [...new Set([previous[item.key]?.path, initial ? legacy : undefined].filter(p => typeof p === 'string' && existsSync(p)))]
    for (const candidate of candidates) {
      try {
        await verifyPython(candidate, item, manifest, source)
        const snapshot = capturePython(candidate, source, hash, candidate === legacy || previous[item.key]?.adopted === true)
        next[item.key] = snapshot
        console.log('Dogrulanmis Python ortami: ' + item.key + ' / ' + snapshot.python + ' / ' + snapshot.packages.length + ' paket')
        break
      } catch { console.warn('Python ortamı yeni gereksinimleri karsilamiyor: ' + item.key) }
    }
    if (next[item.key]) continue
    try {
      if (!existsSync(marker) || !existsSync(path)) {
        // Do not touch the current environment or move a virtual environment.
        if (previous[item.key]?.path === path) throw Error('Etkin Python ortamı yeniden kurulum gerektiriyor; otomatik olarak silinmeyecek.')
        rmSync(folder, { recursive: true, force: true })
        const python = process.env.MEMOBOT_BOOTSTRAP_PYTHON?.trim() || 'py.exe'
        const prefix = python === 'py.exe' ? ['-3.12'] : []
        await run(python, [...prefix, '-c', 'import sys; assert sys.version_info[:2] == (3, 12), "Python 3.12 required"'], source, 60000)
        await run(python, [...prefix, '-m', 'venv', folder], source)
        const wheelArgs = []
        if (builder) {
          const wheelhouse = join(folder, 'wheelhouse')
          await run(path, [builder, '--wheelhouse', wheelhouse], source)
          wheelArgs.push(join(wheelhouse, 'borsapy-0.11.0+memobot.1-py3-none-any.whl'))
        }
        await run(path, ['-m', 'pip', 'install', '--disable-pip-version-check', ...wheelArgs, '-r', manifest], source)
        await run(path, ['-m', 'pip', 'check'], source)
        await verifyPython(path, item, manifest, source)
        writeFileSync(marker, hash)
      } else {
        await verifyPython(path, item, manifest, source)
      }
      next[item.key] = capturePython(path, source, hash)
    } catch (error) {
      if (item.key !== 'MEMOBOT_US_RESEARCH_PYTHON' || !initial) throw error
      console.warn('Opsiyonel ABD arastirma ortami kurulamadi; ana bot baslatilacak: ' + error.message)
      next[item.key] = { hash, unavailable: true }
    }
  }
  if (initial) write(pythonConfigPath, next)
  return next
}
function start() {
  if (child && child.exitCode === null && child.signalCode === null) return
  child = spawn(process.execPath, ['--env-file-if-exists=.env', 'server/main.ts'], {
    cwd: root, env: { ...process.env, ...configuredPython(), HOST: '127.0.0.1', PORT: String(port), MEMOBOT_WATCHDOG_SECRET: secret },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
  })
  child.on('error', () => { failures++; nextStart = Date.now() + 30000 })
  child.on('exit', () => { nextStart = Date.now() + 10000 })
}
async function ready(ms = 60000) {
  const until = Date.now() + ms
  while (Date.now() < until && child?.exitCode === null && child?.signalCode === null) {
    if ((await health())?.ready) return true
    await wait(1000)
  }
  return false
}
async function stopChild(force = false) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  if (child.connected) child.send({ type: 'watchdog-stop', secret })
  const until = Date.now() + 90000
  while (child.exitCode === null && child.signalCode === null && Date.now() < until) await wait(500)
  if (child.exitCode === null && child.signalCode === null) {
    if (!force) throw Error('Güvenli kapanış tamamlanmadı.')
    child.kill()
    for (let n = 0; n < 20 && child.exitCode === null && child.signalCode === null; n++) await wait(500)
    if (child.exitCode === null && child.signalCode === null) throw Error('Bot süreci kapanmadı.')
  }
}
function run(command, args, cwd, timeout = 900000, extraEnv = {}) {
  return new Promise((ok, fail) => {
    const npm = command === 'npm.cmd'
    // On Windows launch npm via its bundled JS entry; no shell interpretation of GitHub text.
    const npmJs = join(resolve(process.execPath, '..'), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    const executable = npm ? process.execPath : command
    const actual = npm ? [npmJs, ...args] : args
    if (npm && !existsSync(npmJs)) return fail(Error('Node kurulumunda npm-cli.js bulunamadı.'))
    const job = spawn(executable, actual, { cwd, stdio: 'inherit', windowsHide: true,
      env: { ...process.env, ...extraEnv, GIT_TERMINAL_PROMPT: '0' } })
    const timer = setTimeout(() => { job.kill(); fail(Error('Kurulum veya test zaman aşımı.')) }, timeout)
    job.once('error', error => { clearTimeout(timer); fail(error) })
    job.once('exit', code => { clearTimeout(timer); code === 0 ? ok() : fail(Error(command + ' başarısız (' + code + ')')) })
  })
}
function inspect() {
  const head = current()
  git('fetch', '--no-tags', 'origin', 'main')
  const target = git('rev-parse', 'FETCH_HEAD')
  state.checkedAt = new Date().toISOString()
  if (target === head) { update = null; return 'Yerel sürüm GitHub main ile güncel.' }
  let ahead = false
  try { git('merge-base', '--is-ancestor', target, head); ahead = true } catch {}
  if (ahead) { update = null; return 'Yerel sürüm GitHub main sürümünden ileride; güncelleme gerekmiyor.' }
  try { git('merge-base', '--is-ancestor', head, target) } catch { update = null; throw Error('main ile yerel geçmiş ayrışmış; otomatik güncelleme kapalı.') }
  if (!sha(target)) throw Error('Geçersiz sürüm.')
  update = { sha: target, base: head, notes: git('log', '--format=%s', '-20', head + '..' + target).split('\n').filter(Boolean) }
}
const journalPath = join(dir, 'transaction.json')
function rollback(tx) {
  // Only tracked code and staged dependency/build directories; runtime and .env are never reset.
  if (current() === tx.target) git('reset', '--keep', tx.base)
  for (const name of ['node_modules', 'dist']) {
    const backup = join(dir, tx.id + '-' + name)
    if (existsSync(backup)) {
      rmSync(resolve(name), { recursive: true, force: true })
      renameSync(backup, resolve(name))
    }
  }
  if (tx.python) write(pythonConfigPath, tx.python)
  else rmSync(pythonConfigPath, { force: true })
  rmSync(journalPath, { force: true })
}
async function apply(target) {
  if (!clean() || !update || update.sha !== target || current() !== update.base) throw Error('Çalışma ağacı temiz main değil veya onaylanan sürüm değişti.')
  const tx = { id: randomUUID(), base: current(), target, python: read(pythonConfigPath) }
  const stage = join(dir, 'stage-' + tx.id)
  let changed = false
  try {
    status('VALIDATING', 'Onaylanan sürüm ayrı çalışma alanında hazırlanıyor.')
    git('worktree', 'add', '--detach', stage, target)
    await run('npm.cmd', ['ci'], stage)
    const python = await preparePython(stage)
    const testEnv = Object.fromEntries(Object.entries(python).filter(([, value]) => typeof value.path === 'string').map(([key, value]) => [key, value.path]))
    await run('npm.cmd', ['test'], stage, 900000, testEnv)
    await run('npm.cmd', ['run', 'build'], stage, 900000, testEnv)
    if (!clean() || current() !== tx.base) throw Error('Yerel kod hazırlık sırasında değişti.')
    const safe = await health(true)
    if (!safe?.ready || !safe?.updateSafe) throw Error('PAPER otomasyonunu, açık hisse/opsiyon emirlerini ve opsiyon kayıt durumunu kontrol et; güncelleme ertelendi.')
    status('INSTALLING', 'Bot güvenli kapatılıyor.')
    await stopChild()
    write(journalPath, tx)
    changed = true
    for (const name of ['node_modules', 'dist']) {
      if (existsSync(resolve(name))) renameSync(resolve(name), join(dir, tx.id + '-' + name))
    }
    git('merge', '--ff-only', target)
    for (const name of ['node_modules', 'dist']) renameSync(join(stage, name), resolve(name))
    write(pythonConfigPath, python)
    start()
    if (!await ready()) throw Error('Yeni sürüm sağlık kontrolünden geçmedi.')
    rmSync(journalPath, { force: true })
    changed = false
    update = null
    status('RUNNING', 'Güncelleme tamamlandı.')
    event('MemoBot Hisse güncellendi: ' + target.slice(0, 8))
  } catch (error) {
    if (changed) {
      await stopChild()
      rollback(tx)
      start()
      if (!await ready()) throw Error('Geri dönüş sonrası bot açılmadı.')
    } else if (!child || child.exitCode !== null || child.signalCode !== null) start()
    throw error
  } finally {
    try { if (existsSync(stage)) git('worktree', 'remove', '--force', stage) } catch {}
  }
}
process.on('SIGINT', () => { stopping = true })
process.on('SIGTERM', () => { stopping = true })
const interrupted = read(journalPath)
if (interrupted) {
  if (!sha(interrupted.base) || !sha(interrupted.target) || !/^[0-9a-f-]{36}$/.test(interrupted.id)) throw Error('Güncelleme günlüğü geçersiz.')
  rollback(interrupted)
}
// Existing unmanaged service is not killed; require the user to stop it once before taking ownership.
try {
  const response = await fetch('http://127.0.0.1:' + port + '/', { signal: AbortSignal.timeout(2000) })
  if (response) throw Error('Port dolu; mevcut MemoBot sürecini kapat.')
} catch (error) { if (error.message === 'Port dolu; mevcut MemoBot sürecini kapat.') throw error }
status('VALIDATING', 'Python çalışma ortamları kontrol ediliyor.')
await preparePython(root, true)
start()
if (await ready()) status('RUNNING')
while (!stopping) {
  try {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      if (Date.now() >= nextStart) { start(); event('MemoBot Hisse süreci yeniden başlatıldı.'); if (await ready()) failures = 0 }
    } else if (!(await health())?.ready) {
      if (++failures >= 3) { await stopChild(true); start(); failures = 0; event('MemoBot Hisse sağlık kontrolü sonrası yeniden başlatıldı.') }
    } else failures = 0
    if (Date.now() >= nextCheck) {
      nextCheck = Date.now() + 300000
      try { const detail = inspect(); status(update ? 'AVAILABLE' : 'RUNNING', detail ?? '') }
      catch { status('CHECK_ERROR', 'GitHub kontrolü başarısız veya geçmiş ayrışmış.') }
    }
    const approval = read(approvalPath)
    if (approval) {
      rmSync(approvalPath, { force: true })
      if (sha(approval.sha) && approval.sha === update?.sha) {
        try { await apply(approval.sha) }
        catch (error) { status('FAILED', error.message); event('MemoBot Hisse güncellemesi tamamlanmadı; bekçi durumunu kontrol et.') }
      }
    }
  } catch (error) { status('ERROR', error.message) }
  await wait(10000)
}
await stopChild()
status('STOPPED')
