import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { startEodPrices } from './server/bist/eod-prices.ts'

const localAddress = '127.0.0.1'
const verifyEodKey = process.argv.includes('--verify-eod-key')
const verifyBulletins = process.argv.includes('--verify-bulletin-mailbox')
process.chdir(fileURLToPath(new URL('.', import.meta.url)))

function freePort(preferred) {
  return new Promise((resolve, reject) => {
    const check = createServer()
    check.once('error', reject)
    check.listen({ host: localAddress, port: preferred, exclusive: true }, () => {
      const address = check.address()
      check.close((error) => {
        if (error) reject(error)
        else resolve(address.port)
      })
    })
  })
}

async function verifyDailyAccess() {
  const result = await startEodPrices(process.env).read('THYAO')
  if (result.status === 'READY' && result.rows.length) {
    console.log(`EODHD, THYAO için günlük veri döndürdü. Son kayıt ${result.rows[0].date}.`)
    return
  }
  const messages = {
    SOURCE_NOT_CONFIGURED: 'Anahtar boş.',
    ACCESS_UNVERIFIED: 'Anahtar biçimi geçersiz.',
    ACCESS_DENIED: 'EODHD isteği reddetti. Anahtarı ve hesabın BIST günlük veri yetkisini kontrol et.',
    RATE_LIMITED: 'EODHD istek sınırına ulaşıldı. Daha sonra tekrar dene.',
    SOURCE_UNAVAILABLE: 'EODHD ile bağlantı kurulamadı.',
    NO_DATA: 'THYAO için günlük kayıt dönmedi.',
    SCHEMA_ERROR: 'EODHD yanıtındaki günlük fiyatlar doğrulanamadı.',
    STALE: 'THYAO için gelen son kayıt bir haftadan eski.',
  }
  console.error(messages[result.status] ?? 'THYAO günlük fiyat erişimi doğrulanamadı.')
  process.exitCode = 1
}

async function verifyBulletinMailbox() {
  const { startBulletins } = await import('./server/bulletins/runtime.ts')
  const runtime = startBulletins(process.env, localAddress)
  try {
    await runtime.ready()
    const { status, bulletins } = runtime.feed()
    if (status === 'READY' || status === 'EMPTY') {
      console.log(status === 'EMPTY'
        ? 'Gmail bağlantısı kuruldu. Son 7 günde gönderen ve konu koşullarıyla eşleşen bülten bulunamadı.'
        : 'Gmail bağlantısı kuruldu. Eşleşen bülten göndereni sayısı ' + bulletins.length + '.')
      return
    }
    console.error(status === 'AUTH_FAILED' ? 'Gmail girişi reddedildi. Uygulama parolasını kontrol et.'
      : status === 'CONFIG_ERROR' || status === 'NOT_CONFIGURED' ? 'Gmail veya gönderen ayarları eksik ya da geçersiz.'
        : 'Gmail posta kutusuna ulaşılamadı. İnternet bağlantısını ve klasör adını kontrol et.')
    process.exitCode = 1
  } finally {
    await runtime.stop()
  }
}

async function monitorReady(address) {
  try {
    const response = await fetch(address + 'api/bist/monitor', { signal: AbortSignal.timeout(1000) })
    const status = response.ok ? await response.json() : null
    return status?.source === 'borsapy' && typeof status.status === 'string' && Array.isArray(status.reports)
  } catch {
    return false
  }
}

function showMonitor(address) {
  const homePage = address + '#/'
  console.log('MemoBot Hisse · ' + homePage)
  if (process.platform !== 'win32' || process.argv.includes('--no-browser')) return
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(_API_KEY|_TOKEN|_PASSWORD|^DATABASE_URL)$/i.test(key)))
  const browser = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Start-Process '" + homePage + "'"],
    { env, stdio: 'ignore', windowsHide: true })
  browser.once('error', () => console.log('Tarayıcıda bu adresi aç ' + homePage))
  browser.once('exit', (code) => {
    if (code !== 0) console.log('Tarayıcıda bu adresi aç ' + homePage)
  })
  browser.unref()
}

async function start() {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const preferred = Number(process.env.PORT ?? '3017')
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535) throw new Error('PORT 1–65535 aralığında olmalı.')
  let port
  try {
    port = await freePort(preferred)
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    const running = `http://${localAddress}:${preferred}/`
    if (await monitorReady(running)) {
      showMonitor(running)
      if (process.platform === 'win32' && process.stdin.isTTY && !process.argv.includes('--no-browser')) {
        console.log('MemoBot Hisse zaten çalışıyor.')
        const prompt = createInterface({ input: process.stdin, output: process.stdout })
        try {
          await prompt.question('Bu pencereyi kapatmak için Enter tuşuna bas.')
        } finally {
          prompt.close()
        }
      }
      return
    }
    port = await freePort(0)
  }

  process.env.HOST = localAddress
  process.env.PORT = String(port)
  const address = `http://${localAddress}:${port}/`
  await import('./server/main.ts')

  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    if (await monitorReady(address)) {
      showMonitor(address)
      console.log('Kapatmak için Ctrl+C tuşlarına bas.')
      return
    }
    await wait(200)
  }
  throw new Error('Uygulamanın yerel bağlantısı doğrulanamadı.')
}

try {
  if (verifyEodKey) await verifyDailyAccess()
  else if (verifyBulletins) await verifyBulletinMailbox()
  else await start()
} catch (error) {
  console.error(verifyEodKey ? 'Fiyat erişimi kontrol edilemedi.' : verifyBulletins ? 'Gmail bağlantısı kontrol edilemedi.'
    : 'Memobot Hisse başlatılamadı. ' + error.message)
  process.exit(1)
}
