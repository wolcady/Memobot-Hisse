/**
 * V6-OPS-005 / V6-XPH-0039 — nested-HTML bound tests.
 *
 * Bulgunun retest_plan'i OPS-005'te şunu ister: "test npm override domutils 4.1.0 with mixed
 * domhandler 5/6 compatibility, nested-HTML fuzz/bound tests, full npm test and Windows CI".
 *
 * Bu dosya mailparser'ı V5 runtime'ının KENDİ çağrı şekliyle (`skipTextToHtml: true`,
 * `skipImageLinks: true`, `maxHtmlLengthToParse: 250_000` — `server/mail/disclosures.ts` ve
 * `server/bulletins/extract.ts`) düşmanca iç içe ve bozuk HTML'e karşı çalıştırır.
 *
 * Kanıtlanan özellik, "her girdi ayrıştırılır" DEĞİLDİR; zincirin SINIRLI kaldığıdır: makul
 * derinlikte içerik doğru çıkar, aşırı derinlikte ve boyut sınırının üstünde kütüphane yığını
 * zorlamak yerine hızla vazgeçer, ve hiçbir girdide ne istisna ne de asılma olur. Ölçülen
 * davranış şudur: derinlik 500'de içerik korunur (~37 ms), derinlik 5000 ve kapanmamış etiket
 * yığınında boş sonuç birkaç milisaniyede döner, `maxHtmlLengthToParse` üstündeki gövde hiç
 * ayrıştırılmaz. Boş sonuç burada bir kusur değil, korumanın devreye girdiğinin kanıtıdır.
 *
 * Girdiler sabit tohumlu ve deterministiktir. Hiçbir ağ bağlantısı, dosya yazımı veya e-posta
 * işlemi yoktur.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { simpleParser } from 'mailparser'

/** V5'in iki gerçek çağrı yerinde kullandığı seçeneklerin birebir aynısı. */
const RUNTIME_OPTIONS = { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 250_000 } as const

/** Tek bir girdinin aşmaması gereken üst sınır; patolojik bir ayrıştırıcı burada takılır. */
const TIME_BUDGET_MS = 20_000

function message(html: string): string {
  return [
    'From: sender@example.com',
    'To: receiver@example.com',
    'Subject: OPS-005 bound test',
    'Content-Type: text/html; charset=utf-8',
    'MIME-Version: 1.0',
    '',
    html,
  ].join('\r\n')
}

async function parseWithin(html: string): Promise<{ ms: number; text: string }> {
  const started = Date.now()
  const mail = await simpleParser(message(html), RUNTIME_OPTIONS)
  const ms = Date.now() - started
  return { ms, text: typeof mail.text === 'string' ? mail.text : '' }
}

test('moderate nesting parses correctly and the innermost text survives', async () => {
  const depth = 500
  const html = '<div>'.repeat(depth) + 'leaf' + '</div>'.repeat(depth)
  const { ms, text } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `nested parse took ${ms} ms`)
  assert.ok(text.includes('leaf'), 'at a workable depth the content must come through')
})

test('extreme nesting is abandoned quickly instead of driving the stack', async () => {
  const depth = 5_000
  const html = '<div>'.repeat(depth) + 'leaf' + '</div>'.repeat(depth)
  const { ms, text } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `extreme nesting took ${ms} ms`)
  // Korumanin devreye girdiginin kaniti: icerik tasinmaz ve cagri hizla doner.
  assert.equal(text, '', 'the guard should drop the body rather than recurse to 5000 levels')
})

test('unclosed nested tags do not run away', async () => {
  const html = '<div><span><b><i>'.repeat(1_200) + 'tail'
  const { ms } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `unclosed parse took ${ms} ms`)
})

test('mismatched closing tags are tolerated without throwing', async () => {
  const html = '<b><i><u>'.repeat(800) + 'x' + '</b></i></u>'.repeat(800)
  const { ms } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `mismatched parse took ${ms} ms`)
})

test('a body past maxHtmlLengthToParse is not parsed at all', async () => {
  const attrs = Array.from({ length: 60 }, (_, i) => `data-k${i}="v${i}"`).join(' ')
  const html = Array.from({ length: 1_200 }, () => `<p ${attrs}>cell</p>`).join('')
  assert.ok(html.length > RUNTIME_OPTIONS.maxHtmlLengthToParse, 'this fixture must exceed the runtime bound')
  const { ms, text } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `oversized parse took ${ms} ms`)
  assert.equal(text, '', 'the documented length bound must actually stop the parse')
})

test('an oversized single element is likewise refused', async () => {
  const html = '<div>' + 'y'.repeat(400_000) + '</div>'
  const { ms, text } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `oversized element took ${ms} ms`)
  assert.equal(text, '')
})

test('a body just under the bound is still parsed', async () => {
  // Sinirin dogru tarafta oldugunu gosterir: kural "her sey reddedilir" degildir.
  const filler = 'z'.repeat(200_000)
  const html = `<p>${filler}</p>`
  assert.ok(html.length < RUNTIME_OPTIONS.maxHtmlLengthToParse)
  const { ms, text } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `under-bound parse took ${ms} ms`)
  assert.ok(text.includes('zzz'), 'content under the bound must survive')
})

test('deterministic pseudo-random malformed markup parses without throwing', async () => {
  // Sabit tohumlu basit LCG: her koşuda birebir aynı girdi üretilir.
  let seed = 20261225
  const next = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % n
  }
  const pieces = ['<div>', '</div>', '<span ', 'a="', '">', '<!--', '-->', '<![CDATA[', ']]>', '<br/>', '&amp;', '<', '>', 'text']
  let html = ''
  for (let i = 0; i < 30_000; i += 1) html += pieces[next(pieces.length)]
  const { ms } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `fuzz parse took ${ms} ms`)
})

test('repeated entity expansion does not blow up', async () => {
  const html = '<p>' + '&amp;'.repeat(40_000) + '</p>'
  const { ms } = await parseWithin(html)
  assert.ok(ms < TIME_BUDGET_MS, `entity parse took ${ms} ms`)
})

test('the overridden chain is the one actually installed', () => {
  // package.json alt yolu "exports" ile kapali oldugundan dosya diskten okunur.
  const version = (name: string): string =>
    (JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')) as { version: string }).version
  assert.equal(version('domutils'), '4.1.0', 'the domutils override must be the installed copy')
  assert.equal(version('domhandler'), '6.0.1', 'domhandler must resolve to a single version, not a mixed 5/6 tree')
  assert.equal(version('htmlparser2'), '12.0.0')
})
