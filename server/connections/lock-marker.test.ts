import { strict as assert } from 'node:assert'
import test from 'node:test'
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectionStore } from './store.ts'

/**
 * Kilit isaretcisi yarisinin testi.
 *
 * V6-DEBT-0002: Windows CI'da ~%13 oraninda connections.test.ts:37 "500 !== 200" ile dusuyordu ve
 * kok nedeni hic bulunamamisti. Sebep: save() kilit isaretcisini 'wx' ile tek denemede aciyordu.
 * Windows'ta silinmis bir dosya tum tanitici kapanana kadar dizin girdisinde kalabildigi icin
 * ARDISIK iki kayit bile EEXIST alabiliyor; hata runtime.ts'te genel bir 500'e donusuyor ve sebebi
 * atiliyordu. Linux'ta unlink aninda oldugu icin bu dizi hic tekrarlanmadi.
 *
 * Bu testler isaretciyi ELLE birakarak ayni durumu platformdan bagimsiz uretir.
 */

async function temporaryStore() {
  const directory = await mkdtemp(join(tmpdir(), 'memobot-lock-'))
  const store = connectionStore({ MEMOBOT_CONNECTIONS_DIR: directory })
  return { directory, store, marker: join(directory, 'connections.v1.lock') }
}

test('ardisik kayitlar birbirini kilitlemez', async () => {
  const { directory, store } = await temporaryStore()
  try {
    await store.load()
    await store.save({ TELEGRAM_CHAT_ID: '1' })
    // Eski kodda ikinci kayit, birincinin isaretcisi dizin girdisinde kalirsa EEXIST aliyordu.
    await store.save({ TELEGRAM_CHAT_ID: '2' })
    await store.save({ TELEGRAM_CHAT_ID: '3' })
    const values = await store.load()
    assert.equal(values.TELEGRAM_CHAT_ID, '3')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('kayit bittiginde isaretci geride kalmaz', async () => {
  const { directory, store, marker } = await temporaryStore()
  try {
    await store.load()
    await store.save({ TELEGRAM_CHAT_ID: '1' })
    await assert.rejects(() => stat(marker), /ENOENT/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('taze bir isaretci varsa kayit sinirli bekler ve acik sebeple durur', async () => {
  const { directory, store, marker } = await temporaryStore()
  try {
    await store.load()
    // Gercekten kaydeden baska bir pencereyi taklit eder.
    await writeFile(marker, '', { flag: 'wx', mode: 0o600 })
    const started = Date.now()
    await assert.rejects(() => store.save({ TELEGRAM_CHAT_ID: '1' }), /baska bir pencere/)
    // Sinirli bekleme: sonsuza kadar asili kalmaz, cagiran durumu ogrenir.
    const waited = Date.now() - started
    assert.ok(waited >= 1_500, 'beklenenden kisa bekledi: ' + waited)
    assert.ok(waited < 8_000, 'beklenenden uzun bekledi: ' + waited)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('isaretci bekleme icinde kalkarsa kayit tamamlanir', async () => {
  const { directory, store, marker } = await temporaryStore()
  try {
    await store.load()
    await writeFile(marker, '', { flag: 'wx', mode: 0o600 })
    // Windows'un geciken silmesi: isaretci kisa sure sonra gercekten kalkiyor.
    setTimeout(() => { void rm(marker, { force: true }) }, 150)
    await store.save({ TELEGRAM_CHAT_ID: '7' })
    assert.equal((await store.load()).TELEGRAM_CHAT_ID, '7')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('coken bir kosudan kalan bayat isaretci devralinir', async () => {
  const { directory, store, marker } = await temporaryStore()
  try {
    await store.load()
    await writeFile(marker, '', { flag: 'wx', mode: 0o600 })
    // 30 saniyeden eski bir isaretci canli bir kilit degildir; aksi halde cokme sonrasi
    // ayarlar kalici olarak kaydedilemez hale gelirdi.
    const old = new Date(Date.now() - 120_000)
    await utimes(marker, old, old)
    await store.save({ TELEGRAM_CHAT_ID: '9' })
    assert.equal((await store.load()).TELEGRAM_CHAT_ID, '9')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('kayitli deger dosyada duz metin durmaz', async () => {
  const { directory, store } = await temporaryStore()
  try {
    await store.load()
    const token = '123456:abcdefghijklmnopqrstuvwxyz123456'
    await store.save({ TELEGRAM_BOT_TOKEN: token })
    const raw = await readFile(join(directory, 'connections.v1.enc'))
    assert.ok(!raw.includes(Buffer.from(token)), 'anahtar dosyada duz metin bulundu')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
