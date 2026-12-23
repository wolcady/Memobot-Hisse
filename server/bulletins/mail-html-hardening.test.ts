// Security regression for V6-XPH-0039: the mailparser -> html-to-text -> htmlparser2 -> domutils
// chain must stay on patched, mutually consistent DOM packages, and hostile HTML must not take
// down e-mail parsing. Golden outputs were captured from the pre-change dependency tree.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { simpleParser } from 'mailparser'

const appRequire = createRequire(import.meta.url)
const htmlToTextRequire = createRequire(appRequire.resolve('html-to-text'))
const parserRequire = createRequire(htmlToTextRequire.resolve('htmlparser2'))
const { convert } = htmlToTextRequire('html-to-text') as { convert: (html: string) => string }
const htmlparser2 = htmlToTextRequire('htmlparser2') as typeof import('htmlparser2')
const domutils = parserRequire('domutils') as typeof import('domutils')

function versionOf(resolved: string, name: string): string {
  let dir = dirname(resolved)
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string }
      if (pkg.name === name && pkg.version) return pkg.version
    } catch { /* keep walking up */ }
    dir = dirname(dir)
  }
  throw new Error('version not found for ' + name)
}
const atLeast = (v: string, min: number[]) => {
  const parts = v.split('.').map(Number)
  for (let i = 0; i < min.length; i++) if ((parts[i] ?? 0) !== min[i]!) return (parts[i] ?? 0) > min[i]!
  return true
}

test('DOM chain uses patched domutils and a single consistent domhandler generation', () => {
  const domutilsVersion = versionOf(parserRequire.resolve('domutils'), 'domutils')
  assert.ok(atLeast(domutilsVersion, [4, 1, 0]), 'domutils ' + domutilsVersion + ' is inside GHSA ranges (<= 4.0.2)')
  const handlerFromParser = versionOf(parserRequire.resolve('domhandler'), 'domhandler')
  const handlerFromConverter = versionOf(htmlToTextRequire.resolve('domhandler'), 'domhandler')
  const domutilsRequire = createRequire(parserRequire.resolve('domutils'))
  const handlerFromDomutils = versionOf(domutilsRequire.resolve('domhandler'), 'domhandler')
  assert.equal(handlerFromParser, handlerFromConverter)
  assert.equal(handlerFromParser, handlerFromDomutils)
})

test('advisory functions survive deeply nested documents without stack overflow', () => {
  const depth = 20_000
  const doc = htmlparser2.parseDocument('<div>'.repeat(depth) + 'x' + '</div>'.repeat(depth))
  assert.equal(domutils.textContent(doc), 'x')
  assert.equal(domutils.findOne(node => node.name === 'span', doc.children, true), null)
  assert.equal(domutils.existsOne(node => node.name === 'span', doc.children), false)
  assert.equal(domutils.getElementById('missing', doc.children), null)
})

test('subset removal and position comparison stay fast on long chains', () => {
  const depth = 6_000
  const doc = htmlparser2.parseDocument('<div>'.repeat(depth) + '</div>'.repeat(depth))
  const all = domutils.findAll(() => true, doc.children)
  assert.equal(all.length, depth)
  const started = performance.now()
  assert.equal(domutils.removeSubsets(all.slice()).length, 1)
  let sum = 0
  for (let i = 0; i < 200; i++) sum += domutils.compareDocumentPosition(all[all.length - 1 - i]!, all[all.length - 2 - i]!)
  assert.ok(sum > 0)
  // Vulnerable 3.2.2 needed ~0.5 s here on a fast machine; patched code needs a few ms.
  assert.ok(performance.now() - started < 2_000)
})

test('html-to-text output is unchanged from the pre-upgrade tree', () => {
  const samples = [
    '<p>Merhaba <b>dünya</b> &amp; ğüşıöç ĞÜŞİÖÇ &nbsp;son&#x2019;u</p>',
    '<ul><li>bir<ul><li>iki</li><li>üç</li></ul></li><li>dört</li></ul><ol start="3"><li>a</li><li>b</li></ol>',
    '<p>Bildirim: <a href="https://www.kap.org.tr/tr/bildirim/1234567">KAP 1234567</a></p><table><tr><th>Hisse</th><th>Fiyat</th></tr><tr><td>THYAO</td><td>312,50</td></tr></table>',
    '<div><img src="cid:logo" alt="Logo"><script>alert(1)</script><style>p{color:red}</style><p>görünür</p></div>',
  ]
  assert.deepEqual(samples.map(html => convert(html)), [
    'Merhaba dünya & ğüşıöç ĞÜŞİÖÇ \u00a0son’u',
    ' * bir\n   * iki\n   * üç\n * dört\n\n 3. a\n 4. b',
    'Bildirim: KAP 1234567 [https://www.kap.org.tr/tr/bildirim/1234567]\n\nHisseFiyatTHYAO312,50',
    'Logo [cid:logo]\n\ngörünür',
  ])
})

test('hostile nested HTML e-mail keeps headers and does not reject parsing', async () => {
  const html = '<div>'.repeat(5_000) + 'x' + '</div>'.repeat(5_000)
  const raw = Buffer.from(['From: bildirim@kap.org.tr', 'Subject: test', 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', html, ''].join('\r\n'))
  const mail = await simpleParser(raw, { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 250_000 })
  assert.equal(mail.subject, 'test')
  assert.equal(mail.text ?? '', '')
  assert.ok((mail.html || '').length > 0)
  assert.match(String((mail as { textConversionError?: Error }).textConversionError?.message), /nested deeper/)
})
