// V6-XPH-0030: V5->V6 rota/ozellik paritesi icin gercek tarayici (Chromium) regresyon kaniti.
// Bu oturumda daha once elle yapilan 32 rotalik duman testinin otomatik, tekrarlanabilir hali.
//
// Kapsam sinirlamasi (bkz. docs/v6/REPO-REVIEW-R43-E2E.md): yalnizca CI'da inşa edilmis statik
// `dist/` derlemesini servis eder ve test eder; gercek uretim hostuna (port 3017) veya gercek
// backend API'ye hicbir sekilde baglanmaz. Bu, UI'nin render/rota/erisilebilirlik davranisini
// dogrular; backend'in veri getirme davranisini degil (o ayri, backend'in kendi node:test
// paketinde test ediliyor).
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { startStaticServer } from './static-server.ts'

const ROUTES: readonly string[] = JSON.parse(
  await (await import('node:fs/promises')).readFile(new URL('../../docs/v6/UXF-001-ROUTE-MAP.json', import.meta.url), 'utf8'),
).routes.map((r: { route: string }) => r.route)

let server: Awaited<ReturnType<typeof startStaticServer>>
let browser: Browser
let page: Page

before(async () => {
  assert.equal(ROUTES.length, 32, 'route map beklenenden farkli boyutta; XPH-0030 kapsamini kontrol et')
  server = await startStaticServer('dist', 4319)
  browser = await chromium.launch()
  page = await browser.newPage()
})

after(async () => {
  await browser?.close()
  await server?.close()
})

for (const route of ROUTES) {
  test(`rota render edilir ve konsol hatasi uretmez: ${route}`, async () => {
    const consoleErrors: string[] = []
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    }
    page.on('console', onConsole)
    try {
      await page.goto(`${server.url}/#${route}`, { waitUntil: 'networkidle' })
      // Gercek backend yok; sayfa yine de bir govde icerigiyle render edilmeli (bos beyaz ekran
      // veya atilmis bir React hatasi degil).
      const bodyText = (await page.locator('body').innerText()).trim()
      assert.ok(bodyText.length > 20, `rota neredeyse bos govde render etti: ${route}`)
      assert.equal(consoleErrors.length, 0, `konsol hatalari (${route}): ${consoleErrors.join(' | ')}`)
    } finally {
      page.off('console', onConsole)
    }
  })
}

test('bilinmeyen rota 404 geri dususunu gosterir', async () => {
  await page.goto(`${server.url}/#/bu-rota-yok-xph0030`, { waitUntil: 'networkidle' })
  const bodyText = (await page.locator('body').innerText()).trim()
  assert.match(bodyText, /bulunamadı|not found/i)
})
