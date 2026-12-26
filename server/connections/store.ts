import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connectionGroups, newsTokenName } from '../../shared/connections.ts'

export type ConnectionValues = Record<string, string | null>
export type ConnectionEnvironment = Record<string, string | undefined>

const keys = new Set(Object.values(connectionGroups).flatMap(({ fields }) => fields.map(({ key }) => key)))
const retiredConnectionFields = new Set([
  'BIST_BULLETIN_INFO_FROM', 'BIST_BULLETIN_INFO_SUBJECT', 'BIST_BULLETIN_INFO_PDF_HOST',
  'BIST_DATACEDAR_API_KEY', 'BIST_EODHD_API_KEY', 'MATRIKS_IQ_PORT',
])
const appId = Buffer.from('Memobot Hisse connections v1')
const maxStored = 256_000

function isMissing(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

function isAlreadyPresent(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')
}

/**
 * Kilit isaretcisi icin sinirli bekleme ve bayat isaretci devralma.
 *
 * Windows'ta silinmis bir dosya, tum tanitici kapanana kadar dizin girdisinde kalabilir; bu yuzden
 * ARDISIK iki kayit bile 'wx' ile EEXIST alabilir. Eski kod tek denemede vazgeciyordu ve hata
 * runtime.ts:109'da genel bir 500'e donusuyordu, gercek sebep hicbir yere yazilmadan. Windows CI'da
 * yillardir gorulen ~%13 kararsizlik (V6-DEBT-0002, connections.test.ts:37 500 !== 200) buydu;
 * Linux'ta unlink aninda oldugu icin hic tekrarlanmadi.
 *
 * Bekleme sinirli: baska bir pencere gercekten kaydediyorsa cagiran bunu ogrenmeli, sonsuza kadar
 * beklememeli. Coken bir kosudan kalan isaretci ise canli bir kilit degildir ve devralinir.
 */
const markerWaitMs = 2_000
const staleMarkerMs = 30_000

async function markerAgeMs(marker: string): Promise<number | null> {
  try { return Date.now() - (await stat(marker)).mtimeMs } catch { return null }
}

async function acquireMarker(marker: string): Promise<void> {
  const deadline = Date.now() + markerWaitMs
  for (;;) {
    try {
      await writeFile(marker, '', { flag: 'wx', mode: 0o600 })
      return
    } catch (error) {
      if (!isAlreadyPresent(error)) throw error
      const age = await markerAgeMs(marker)
      // Coken kosudan kalan isaretci; canli kilit degil.
      if (age !== null && age > staleMarkerMs) {
        await rm(marker, { force: true }).catch(() => {})
        continue
      }
      if (Date.now() >= deadline) {
        throw new Error('Ayarlar su anda baska bir pencere tarafindan kaydediliyor. Birazdan tekrar deneyin.')
      }
      await new Promise<void>(resolve => setTimeout(resolve, 25))
    }
  }
}

/**
 * V6-XPH-0013 kok neden: tek deneme, sabit 10 saniye zaman asimi. PowerShell'in soguk baslangici
 * (ilk .NET System.Security derlemesi JIT'i, yuklu bir CI runner'da antivirus/Defender taramasi)
 * bu payi ozellikle paylasimli runner'larda ara sira asabilir; bu DPAPI'nin kendisinin bozuk oldugu
 * anlamina gelmez, tek seferlik bir sureç baslatma gecikmesidir. protectWindowsOnce saf/yan etkisiz
 * bir kripto cagrisi oldugundan (ayni veriyi tekrar sifrelemek/cozmek guvenlidir), bir kere basarisiz
 * olursa kisa bir bekleme sonrasi bir kez daha denenir; ikinci denemede de basarisiz olursa gercek
 * bir DPAPI hatasi oldugu kabul edilip hata yukseltilir -- sessizce yutulmaz.
 */
function protectWindowsOnce(data: Buffer, decrypt: boolean) {
  const operation = decrypt ? 'Unprotect' : 'Protect'
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    "$entropy=[Text.Encoding]::UTF8.GetBytes('Memobot Hisse connections v1'); " +
    '$protected=[Security.Cryptography.ProtectedData]::' + operation +
    '($data,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Console]::Write([Convert]::ToBase64String($protected))'

  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let output = ''
    const timeout = setTimeout(() => child.kill(), 15_000)
    child.stdout.setEncoding('ascii').on('data', (chunk: string) => {
      output += chunk
      if (output.length > maxStored * 2) child.kill()
    })
    child.once('error', () => { clearTimeout(timeout); reject(new Error('DPAPI')) })
    child.once('close', (code) => {
      clearTimeout(timeout)
      if (code !== 0 || !/^[A-Za-z0-9+/]+=*$/.test(output.trim())) reject(new Error('DPAPI'))
      else resolve(Buffer.from(output.trim(), 'base64'))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(data.toString('base64'))
  })
}

async function protectWindows(data: Buffer, decrypt: boolean) {
  try {
    return await protectWindowsOnce(data, decrypt)
  } catch {
    await new Promise<void>(resolve => setTimeout(resolve, 250))
    return protectWindowsOnce(data, decrypt)
  }
}

export function connectionStore(env: ConnectionEnvironment) {
  const windows = process.platform === 'win32'
  const directory = env.MEMOBOT_CONNECTIONS_DIR || (windows
    ? join(env.LOCALAPPDATA || homedir(), 'Memobot-Hisse')
    : join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'memobot-hisse'))
  const path = join(directory, 'connections.v1.enc')
  const keyPath = join(directory, 'connections.v1.key')
  let lastValue: Buffer | null = null

  async function localKey(create: boolean) {
    try {
      const value = await readFile(keyPath)
      if (value.length !== 32) throw new Error('Invalid storage key')
      return value
    } catch (error) {
      if (!create || !isMissing(error)) throw error
      const value = randomBytes(32)
      await writeFile(keyPath, value, { flag: 'wx', mode: 0o600 })
      return value
    }
  }

  async function encrypt(data: Buffer) {
    if (windows) return protectWindows(data, false)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', await localKey(true), nonce).setAAD(appId)
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted])
  }

  async function decrypt(data: Buffer) {
    if (windows) return protectWindows(data, true)
    if (data.length < 29) throw new Error('Invalid storage')
    const decipher = createDecipheriv('aes-256-gcm', await localKey(false), data.subarray(0, 12))
      .setAAD(appId).setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()])
  }

  async function read() {
    try {
      const value = await readFile(path)
      if (!value.length || value.length > maxStored) throw new Error('Invalid storage')
      return value
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  return {
    async load(): Promise<ConnectionValues> {
      const saved = await read()
      if (!saved) return {}
      const value = JSON.parse((await decrypt(saved)).toString('utf8')) as { version?: unknown; values?: unknown }
      if (value?.version !== 1 || !value.values || typeof value.values !== 'object' || Array.isArray(value.values)) {
        throw new Error('Invalid storage')
      }
      const values: ConnectionValues = {}
      for (const [key, item] of Object.entries(value.values)) {
        if (retiredConnectionFields.has(key)) continue
        if ((!keys.has(key) && !newsTokenName.test(key)) || (item !== null && typeof item !== 'string')) {
          throw new Error('Invalid storage')
        }
        values[key] = item
      }
      lastValue = saved
      return values
    },
    async save(values: ConnectionValues) {
      const text = Buffer.from(JSON.stringify({ version: 1, values }), 'utf8')
      if (text.length > maxStored - 4096) throw new Error('Settings too large')
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const marker = join(directory, 'connections.v1.lock')
      const temporary = join(directory, 'connections-' + randomBytes(10).toString('hex') + '.tmp')
      await acquireMarker(marker)
      try {
        const current = await read()
        if ((current === null) !== (lastValue === null) || (current && lastValue && !current.equals(lastValue))) {
          throw new Error('Settings changed')
        }
        const encrypted = await encrypt(text)
        await writeFile(temporary, encrypted, { flag: 'wx', mode: 0o600 })
        await rename(temporary, path)
        lastValue = encrypted
      } finally {
        await rm(temporary, { force: true }).catch(() => {})
        await rm(marker, { force: true }).catch(() => {})
      }
    },
  }
}
