// V6-XPH-0031: WCAG 2.2 A/AA uygunluk degerlendirmesinin OTOMATIKLESTIRILEBILIR kismi.
//
// Bu dosya axe-core (Deque resmi @axe-core/playwright entegrasyonu, bkz. AUD-001
// docs/v6/REPO-REVIEW-R57-AXE.md) ile her rotada gercek DOM taramasi yapar: kontrast,
// isimlendirme, ARIA kullanimi, form etiketleri, landmark/baslik yapisi gibi ~90 otomatik
// kuralin WCAG 2.0/2.1/2.2 A ve AA alt kumesini kapsar.
//
// ONEMLI KAPSAM SINIRLAMASI (retest_plan'in tam istedigini KARSILAMAZ, bkz.
// CROSS_PHASE_REGISTER.json V6-XPH-0031 evidence notu):
//  - axe-core otomatik kurallari WCAG A/AA kriterlerinin tahmini %30-50'sini kapsar
//    (sektor standardi, Deque'in kendi beyanı); gercek ekran okuyucu (NVDA/VoiceOver/
//    TalkBack) ile manuel gezinme, anlamli sira, "multiple ways", context-sensitive help
//    gibi kriterler bu taramada YOKTUR ve bu ortamda (headless CI) yapilamaz.
//  - Uygulamada yalniz 2 tema var (dark/light, bkz. src/components/Shell.tsx useTheme) —
//    retest_plan'in "five themes" ifadesi uygulamanin mevcut durumuyla UYUSMUYOR; bu
//    tarama var olan 2 temanin ikisini de kapsar, var olmayan 3 temayi UYDURMAZ.
//  - Klavye/odak: axe-core "foot-trap" gibi bazi kurallari statik olarak kontrol eder
//    ama gercek Tab-sirasi/odak-tuzagi gezinmesini SIMULE ETMEZ (bu hala acik).
//
// Bu tarama, var olan ariaSnapshot orneklemesinin (4 rota, yalniz erisilebilir isim)
// yerini almaz — onu genisletir: 32 rotanin tamami + 2 tema + 4 genislik + reduced-motion.
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { startStaticServer } from './static-server.ts'

const ROUTES: readonly string[] = JSON.parse(
  await (await import('node:fs/promises')).readFile(new URL('../../docs/v6/UXF-001-ROUTE-MAP.json', import.meta.url), 'utf8'),
).routes.map((r: { route: string }) => r.route)

// UIX-007/XPH-0031 retest_plan'in adlandirdigi dort genislik (320/390/820/1440).
const WIDTHS = [320, 390, 820, 1440] as const
const THEMES = ['dark', 'light'] as const
// Tam 32 rota taramasini makul CI suresinde tutmak icin rota-capraz-tema/genislik matrisi
// kucuk bir ornekleme kumesine sinirlanir (accessibility-sampling.test.ts ile ayni set).
const SAMPLED_ROUTES = ['/', '/portfoy', '/risk-kill-switch', '/ayarlar'] as const

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

let server: Awaited<ReturnType<typeof startStaticServer>>
let browser: Browser

before(async () => {
  assert.equal(ROUTES.length, 32, 'route map beklenenden farkli boyutta; XPH-0030/0031 kapsamini kontrol et')
  server = await startStaticServer('dist', 4321)
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  await server?.close()
})

async function newThemedPage(ctx: BrowserContext, theme: 'dark' | 'light'): Promise<Page> {
  const page = await ctx.newPage()
  // Shell.tsx: useTheme() -> readSetting('memobot-theme'), localStorage anahtari.
  await page.addInitScript((t) => { try { window.localStorage.setItem('memobot-theme', t) } catch { /* yok say */ } }, theme)
  return page
}

function formatViolations(route: string, violations: { id: string; impact?: string | null; nodes: { target: string[]; failureSummary?: string | null }[]; help: string }[]): string {
  return violations
    .map((v) => {
      const targets = v.nodes.map((n) => `    - ${n.target.join(' ')}${n.failureSummary ? ` (${n.failureSummary.replace(/\n/g, ' ')})` : ''}`).join('\n')
      return `  [${v.impact ?? 'bilinmiyor'}] ${v.id} (${v.nodes.length} node) -- ${v.help}\n${targets}`
    })
    .join('\n')
}

// 1) TAM KAPSAM: 32 rotanin tamami, varsayilan tema (dark), masaustu genislik (1440).
for (const route of ROUTES) {
  test(`axe WCAG A/AA taramasi (dark, 1440px): ${route}`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await newThemedPage(ctx, 'dark')
    try {
      await page.goto(`${server.url}/#${route}`, { waitUntil: 'networkidle' })
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
      assert.equal(results.violations.length, 0,
        `axe ihlalleri (${route}):\n${formatViolations(route, results.violations)}`)
    } finally {
      await ctx.close()
    }
  })
}

// 2) ORNEKLEME: 4 rota x 2 tema x 4 genislik -- tema ve responsive genislik kapsamini
//    otomatik tarafta genisletir (retest_plan: "theme", "320/390/820/1440 widths").
for (const route of SAMPLED_ROUTES) {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`axe WCAG A/AA taramasi (${theme}, ${width}px): ${route}`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height: Math.max(640, Math.round(width * 1.3)) } })
        const page = await newThemedPage(ctx, theme)
        try {
          await page.goto(`${server.url}/#${route}`, { waitUntil: 'networkidle' })
          const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
          assert.equal(results.violations.length, 0,
            `axe ihlalleri (${route}, ${theme}, ${width}px):\n${formatViolations(route, results.violations)}`)
        } finally {
          await ctx.close()
        }
      })
    }
  }
}

// 3) REDUCED MOTION: retest_plan'in adlandirdigi "reduced motion" durumu -- prefers-reduced-motion
//    emulate edilerek ayni 4 ornekleme rotasinda ek bir otomatik tarama.
for (const route of SAMPLED_ROUTES) {
  test(`axe WCAG A/AA taramasi (prefers-reduced-motion): ${route}`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    const page = await newThemedPage(ctx, 'dark')
    try {
      await page.goto(`${server.url}/#${route}`, { waitUntil: 'networkidle' })
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
      assert.equal(results.violations.length, 0,
        `axe ihlalleri (${route}, reduced-motion):\n${formatViolations(route, results.violations)}`)
    } finally {
      await ctx.close()
    }
  })
}
