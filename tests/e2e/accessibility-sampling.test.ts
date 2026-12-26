// V6-XPH-0031: WCAG 2.2 AA'nin tamamini degil (o gercek ekran okuyucu + manuel inceleme ister,
// retest_plan'i boyle adlandiriyor), yalnizca "erisilebilir isim/rol" orneklemesini otomatiklestirir
// -- bu oturumda built-in browser'da elle yapilan read_page(filter:interactive) kontrolunun gercek
// Chromium erisilebilirlik agaci uzerinden calisan, tekrarlanabilir hali. Kapsam sinirlamasi
// docs/v6/REPO-REVIEW-R43-E2E.md'de: yalnizca statik build, gercek hosta baglanti yok.
//
// Not: `page.accessibility.snapshot()` (eski CDP tabanli API) playwright 1.66'da kaldirilmis
// (`Cannot read properties of undefined (reading 'snapshot')`); onun yerine guncel
// `locator.ariaSnapshot()` (YAML benzeri erisilebilirlik agaci metni) kullanilir.
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { startStaticServer } from './static-server.ts'

// Bu sayfalar, bu oturumda daha once elle orneklenen ayni sayfalar (portfoy, risk-kill-switch,
// ayarlar) + ana sayfa.
const SAMPLED_ROUTES = ['/', '/portfoy', '/risk-kill-switch', '/ayarlar'] as const
const INTERACTIVE_ROLES = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider'])

let server: Awaited<ReturnType<typeof startStaticServer>>
let browser: Browser
let page: Page

before(async () => {
  server = await startStaticServer('dist', 4320)
  browser = await chromium.launch()
  page = await browser.newPage()
})

after(async () => {
  await browser?.close()
  await server?.close()
})

// `ariaSnapshot()` satirlari: "  - button \"Kaydet\" [disabled]" ya da isimsizse "  - button".
const LINE = /^\s*-\s*([a-zA-Z][a-zA-Z0-9]*)(?:\s+"([^"]*)")?/

function parseInteractive(ariaYaml: string): { role: string; name: string }[] {
  const out: { role: string; name: string }[] = []
  for (const line of ariaYaml.split('\n')) {
    const m = LINE.exec(line)
    if (!m) continue
    const [, role, name] = m
    if (INTERACTIVE_ROLES.has(role)) out.push({ role, name: (name ?? '').trim() })
  }
  return out
}

for (const route of SAMPLED_ROUTES) {
  test(`erisilebilir isim orneklemesi: ${route}`, async () => {
    await page.goto(`${server.url}/#${route}`, { waitUntil: 'networkidle' })
    const ariaYaml = await page.locator('body').ariaSnapshot()
    const interactive = parseInteractive(ariaYaml)
    assert.ok(interactive.length > 0, `sayfada hic etkilesimli kontrol bulunamadi: ${route}`)
    const unnamed = interactive.filter(el => el.name.length === 0)
    assert.equal(unnamed.length, 0,
      `isimsiz etkilesimli kontrol(ler) (${route}): ${unnamed.map(e => e.role).join(', ')}`)
  })
}
