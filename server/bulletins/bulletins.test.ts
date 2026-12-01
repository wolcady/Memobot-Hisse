import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeBulletin } from './analysis.ts'
import { bulletinMailbox } from './config.ts'
import { bulletinText, explicitOpinion, isBulletinSubject } from './extract.ts'
import type { MailBulletin } from './mailbox.ts'
import { relevantBulletins, startBulletins } from './runtime.ts'

const sender = { id: 'osmanli' as const, email: 'bulletin@publisher.example' }
const checkedAt = '2026-11-27T08:05:00.000Z'
const headers = [
  'From: Research <bulletin@publisher.example>', 'Subject: Daily newsletter', 'MIME-Version: 1.0',
  'Authentication-Results: mx.google.com; dmarc=pass header.from=publisher.example',
]
const document: MailBulletin = {
  id: 'test-mail', source: 'osmanli', subject: 'Günlük Bülten',
  sentAt: '2026-11-27T07:00:00.000Z', receivedAt: '2026-11-27T07:05:00.000Z',
  observedAt: '2026-11-27T08:00:00.000Z', authenticated: true,
  points: [
    { text: 'THYAO: SAT', origin: 'E-posta metni' },
    { text: 'THYAO hissesi için hedef fiyat değerlendirmesi güncellendi.', origin: 'E-posta metni' },
  ],
}

function testPdf() {
  const stream = 'BT /F1 12 Tf 30 720 Td (BIST 100 endeksi %1.2 yukselis kaydetti.) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const position = pdf.length
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return position.toString().padStart(10, '0') + ' 00000 n \n'
  })
  return Buffer.from(pdf + 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n')
}

test('reads relevant HTML text and sender authentication without loading remote content', async () => {
  assert.equal(isBulletinSubject('27 Kasım Günlük Piyasa Bülteni', sender), true)
  assert.equal(isBulletinSubject('İLT: Günlük Bülten', sender), false)
  assert.equal(isBulletinSubject('Hesap ekstreniz', sender), false)
  const raw = Buffer.from([...headers, 'Content-Type: text/html; charset=utf-8', '',
    '<p>THYAO: SAT</p><p>BIST 100 endeksi %1,2 yükseliş kaydetti.</p>',
    '<p>Yasal uyarı, yatırım danışmanlığı kapsamında değildir.</p>',
    '<img src="https://unrequested.example/pixel"><a href="https://unrequested.example/Daily.pdf">PDF</a>',
  ].join('\r\n'))
  const result = await bulletinText(sender, raw, new AbortController().signal, true)
  assert.equal(result.authenticated, true)
  assert.deepEqual(result.points.map(({ text }) => text), ['THYAO: SAT', 'BIST 100 endeksi %1,2 yükseliş kaydetti.'])
  assert.equal(explicitOpinion('THYAO için SAT sinyali yok'), undefined)
  assert.deepEqual(explicitOpinion('THYAO: GÜÇLÜ AL'), { symbol: 'THYAO', opinion: 'GÜÇLÜ AL' })
})

test('extracts text from PDF attachments and handles link-only mail', async () => {
  const pdf = testPdf()
  const raw = Buffer.from([...headers, 'Content-Type: multipart/mixed; boundary="test"', '',
    '--test', 'Content-Type: text/plain', '', 'PDF ektedir.', '--test',
    'Content-Type: application/pdf; name=daily.pdf', 'Content-Disposition: attachment; filename=daily.pdf',
    'Content-Transfer-Encoding: base64', '', pdf.toString('base64'), '--test--', '',
  ].join('\r\n'))
  const signal = new AbortController().signal
  const result = await bulletinText(sender, raw, signal)
  assert.match(result.points[0].text, /BIST 100 endeksi/)
  assert.equal(result.points[0].origin, 'PDF eki')
  const link = Buffer.from([...headers, 'Content-Type: text/plain', '', 'https://publisher.example/daily.pdf'].join('\r\n'))
  assert.equal((await bulletinText(sender, link, signal)).issue, 'LINK_NOT_CONFIGURED')
})

test('uses only the latest matching bulletin known at decision time', () => {
  const legacy = { ...document, id: 'other', source: 'info', receivedAt: '2026-11-27T07:10:00.000Z' } as unknown as MailBulletin
  const future: MailBulletin = { ...document, id: 'later', observedAt: '2026-11-27T08:06:00.000Z' }
  const old: MailBulletin = { ...document, id: 'old', sentAt: '2026-11-26T09:00:00.000Z' }
  const snapshot = relevantBulletins([future, old, legacy, document], 'THYAO', checkedAt)
  assert.equal(snapshot.items.length, 1)
  assert.equal(snapshot.items[0].id, document.id)
  assert.equal(snapshot.items[0].opinion, 'SAT/ÇIKIŞ')
  assert.deepEqual(relevantBulletins([legacy], 'THYAO', checkedAt).items, [])
  assert.deepEqual(relevantBulletins([document], 'THYAOX', checkedAt).items, [])
  const conflicting = { ...document, points: [...document.points, { text: 'THYAO: AL', origin: 'PDF eki' }] }
  assert.equal(relevantBulletins([conflicting], 'THYAO', checkedAt).items[0].opinion, null)
})

test('mailbox is opt-in and its feed omits credentials and full message content', async () => {
  const legacy = { BIST_BULLETIN_INFO_FROM: 'legacy@example.org' }
  const mailbox = { BIST_BULLETIN_IMAP_HOST: 'imap.gmail.com', BIST_BULLETIN_IMAP_USER: 'fixture@example.org',
    BIST_BULLETIN_IMAP_PASSWORD: 'test secret here', ...legacy }
  assert.equal(bulletinMailbox(legacy), 'NOT_CONFIGURED')
  assert.equal(bulletinMailbox(mailbox), 'CONFIG_ERROR')
  const env = { ...mailbox, BIST_BULLETIN_OSMANLI_FROM: sender.email }
  const parsed = bulletinMailbox(env)
  assert.ok(typeof parsed !== 'string')
  assert.deepEqual(parsed.senders.map(({ id, email }) => ({ id, email })), [{ id: 'osmanli', email: sender.email }])
  let calls = 0
  const read = async () => { calls++; return [document] }
  const off = startBulletins({}, '127.0.0.1', read)
  const shared = startBulletins(env, '0.0.0.0', read)
  assert.equal(off.feed().status, 'NOT_CONFIGURED')
  assert.equal(shared.feed().status, 'LOCAL_ONLY')
  assert.equal(calls, 0)
  const configured = startBulletins(env, '127.0.0.1', read, () => Date.parse(checkedAt))
  try {
    await configured.ready()
    assert.equal(configured.feed().status, 'READY')
    assert.deepEqual(configured.feed().sources, ['osmanli'])
    assert.equal(configured.feed().bulletins[0].id, 'test-mail')
    assert.doesNotMatch(JSON.stringify(configured.feed()), /secret|fixture@example\.org/)
  } finally {
    await configured.stop()
  }
})


test('uses the authenticated table direction once per symbol and preserves strong opinions', async () => {
  const address = { ...sender, email: 'bulletin@research.publisher.example' }
  const raw = Buffer.from([
    'From: bulletin@research.publisher.example',
    'Authentication-Results: mx.google.com; dkim=pass header.i=@research.publisher.example; dmarc=pass header.from=publisher.example',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'HİSSE GÖSTERGE ANALİZLERİ (AL VERENLER)',
    'STO AA/AS MACD Sinyal Fiyat Sinyal Toplam Puan AAA AL - AL - AL - AL AA AL',
    'AL al al 35.25 BBB AL - SAT - AL - AL AA AL AL al SAT 29.75',
    '',
    'HİSSE GÖSTERGE ANALİZLERİ (SAT VERENLER)',
    'STO AA/AS MACD Sinyal Fiyat Sinyal Toplam Puan CCC sat AS AL - sat AS sat AS SAT SAT SAT SAT -20.25',
    '',
    'DDD: GÜÇLÜ AL',
    'EEE: GÜÇLÜ SAT',
    'FFF için SAT sinyali yok',
  ].join('\r\n'))
  const result = await bulletinText(address, raw, new AbortController().signal, true)
  assert.equal(result.authenticated, true)
  const read = (symbol: string) => relevantBulletins([{ ...document, ...result }], symbol, checkedAt).items[0]?.opinion
  assert.equal(read('AAA'), 'AL')
  assert.equal(read('BBB'), 'AL')
  assert.equal(read('CCC'), 'SAT/ÇIKIŞ')
  assert.equal(read('DDD'), 'GÜÇLÜ AL')
  assert.equal(read('EEE'), 'GÜÇLÜ SAT')
  assert.equal(read('FFF') ?? null, null)
  assert.equal(read('AAAX'), undefined)
  const unaligned = Buffer.from(raw.toString().replace('dkim=pass', 'dkim=fail'))
  assert.equal((await bulletinText(address, unaligned, new AbortController().signal, true)).authenticated, false)
})


test('reads market tiles and issuer transactions separately from the index commentary', () => {
  const parsed = analyzeBulletin([
    'BIST 100 10,944.9 -0.29% USDTRY 50.7935 0.04% FAİZ 42.7 0.35%',
    'BİST 100 Teknik Analiz Yorumu',
    'BİST 100 endeksi günü %0.29 düşüşle kapattı. 19 hissenin fiyatı yükselirken, 76 hissenin fiyatı düşmüştür.',
    '5 HO üzerinde, 14 ve 50 günlük HO altında hareket edildiği gözlenmektedir.',
    'Günlük Geri Alım/Satım İşlemleri',
    'Kod Tür Alınan/Satılan Pay Ortalama Fiyat AHGAZ Alım 480,000 43.26 TEST Satım 50.000 33,07',
  ].join('\n'))
  assert.equal(parsed.market?.direction, 'SELL')
  assert.match(parsed.market?.reasons.join(' ') ?? '', /1 üzerinde, 2 altında/)
  assert.deepEqual(parsed.quotes.map(row => row.value), [10944.9, 50.7935, 42.7])
  assert.deepEqual(parsed.transactions, [
    { symbol: 'AHGAZ', kind: 'BUYBACK', shares: 480_000, price: 43.26 },
    { symbol: 'TEST', kind: 'SALE', shares: 50_000, price: 33.07 },
  ])
  assert.equal(analyzeBulletin('BIST 100 Teknik Analiz Yorumu. Endeks günü %0,4 yükselişle kapattı.').market?.direction, 'BUY')
  assert.equal(analyzeBulletin('BIST 100 Teknik Analiz Yorumu. Yön net değil.').market?.direction, 'NEUTRAL')
  assert.equal(analyzeBulletin('ALTIN 3600 -5%').market, undefined)
})
