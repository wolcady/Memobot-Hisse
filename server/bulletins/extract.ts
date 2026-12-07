import { simpleParser } from 'mailparser'
import type { ParsedMail } from 'mailparser'
import { analyzeBulletin } from './analysis.ts'
import type { BulletinAnalysis, BulletinDocument, BulletinOpinion, BulletinPoint } from '../../shared/bulletins.ts'
import type { Sender } from './config.ts'

const maxPdfBytes = 4 * 1024 * 1024
const maxDocumentText = 500_000
const relevant = /\b(BIST[\s-]?(?:30|100)?|XU100|ENDEKS|PIYASA|FED|TCMB|ENFLASYON|FAIZ|DOLAR|USD|EURO|PETROL|ALTIN|BILANCO|KAR|BEKLENTI|HEDEF|DIRENC|DESTEK|FOMC|ISTIHDAM|BUYUME|TAVSIYE|SERMAYE|ACIKLAMA)(?:\b|[A-Z]{1,6}\b)/
const boilerplate = /\b(YATIRIM TAVSIYESI DEGILDIR|YATIRIM DANISMANLIGI|YASAL UYARI|TUM HAKLARI SAKLIDIR|ABONELIKTEN CIK|KISISEL VERI|E-POSTA ABONELIGI|BU MESAJ|BU RAPORUN HICBIR|GIZLILIK BILDIRIMI)\b/
const direct = /^(?:BIST:\s*)?\$?([A-Z][A-Z0-9]{1,15})(?:\.(?:IS|E))?(?:\s*[:|–—-]\s*|\s+)(?:(?:TAVSIYE|ONERI)\s*[:–—-]\s*)?(GUCLU AL|AL|GUCLU SAT(?:\/YUKSEK RISK)?|SAT\/CIKIS|SAT|AZALT|TUT|BEKLE|NOTR)[.!]?$/
const linkPattern = /https:\/\/[^\s<>"'\])]{1,1000}/gi

export const fold = (value: string) =>
  value.normalize('NFKC').toLocaleUpperCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '')

export function cleanText(text: string) {
  return text.normalize('NFKC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, ' ')
}

export function isBulletinSubject(subject: string, source: Sender) {
  const value = fold(subject.trim())
  if (/^(?:RE|FW|FWD|YNT|ILT|CEVAP)\s*:/.test(value)) return false
  if (source.subject) return value.includes(fold(source.subject))
  return /\bBULTEN/.test(value) && /\b(GUNLUK|SABAH)\b/.test(value)
}

export function explicitOpinion(point: string): { symbol: string; opinion: BulletinOpinion } | undefined {
  const match = direct.exec(fold(point.trim()))
  if (!match) return undefined
  const [, symbol, value] = match
  const opinion = value === 'GUCLU AL' ? 'GÜÇLÜ AL' : value === 'AL' ? 'AL'
    : value.startsWith('GUCLU SAT') ? 'GÜÇLÜ SAT'
    : value === 'SAT' || value === 'SAT/CIKIS' || value === 'AZALT' ? 'SAT/ÇIKIŞ' : 'BEKLE'
  return { symbol, opinion }
}

export function mentionsSymbol(text: string, symbol: string) {
  return /^[A-Z0-9]{1,16}$/.test(symbol) &&
    new RegExp('(?:^|[^A-Z0-9])' + symbol + '(?=$|[^A-Z0-9])').test(fold(text))
}

function indicatorTablePoints(text: string, origin: string): BulletinPoint[] {
  const sections = fold(text).split(/HISSE\s+GOSTERGE\s+ANALIZLERI\s*\(\s*(AL|SAT)\s+VERENLER\s*\)/)
  const points: BulletinPoint[] = []
  for (let index = 1; index < sections.length; index += 2) {
    const buy = sections[index] === 'AL'
    const body = sections[index + 1]
    const header = /\bSINYAL\s+TOPLAM\s+PUAN\b/.exec(body)
    if (!header || header.index > 1200) continue
    const rows = body.slice(header.index + header[0].length).trimStart()
    const row = /([A-Z][A-Z0-9]{1,15})(?:\s+(?:AL|SAT|AA|AS|-)){12}\s+([+-]?\d{1,3}(?:[.,]\d{1,2})?)(?=\s|$)\s*/y
    for (let count = 0; count < 100; count++) {
      const match = row.exec(rows)
      if (!match) break
      const total = Number(match[2].replace(',', '.'))
      if ((buy && total > 0) || (!buy && total < 0)) {
        points.push({ text: match[0].trim().replace(/\s+/g, ' '), origin,
          tableOpinion: { symbol: match[1], opinion: buy ? 'AL' : 'SAT/ÇIKIŞ' } })
      }
    }
  }
  return points
}

function pointsFrom(text: string, origin: string) {
  const content = cleanText(text.slice(0, 175_000))
  const points = indicatorTablePoints(content, origin).map(point => ({ point, rank: 4 }))
  for (const raw of content.split(/\r?\n|(?<=[.!?])\s+(?=[A-ZÇĞİÖŞÜ])/u)) {
    const line = raw.replace(linkPattern, '').trim()
    const value = fold(line)
    const opinion = explicitOpinion(line)
    if (boilerplate.test(value) || (!opinion && (!relevant.test(value) || line.length < 25))) continue
    const short = opinion ? line : line.replace(/[ \t]+/g, ' ')
    const text = short.length > 300 ? short.slice(0, 297) + '…' : short
    points.push({ point: { text, origin }, rank: opinion ? 4 : /[%₺]|\d[.,]\d/.test(text) ? 3 : 2 })
  }
  return points
}

async function pdfText(bytes: Buffer, signal: AbortSignal) {
  if (bytes.length > maxPdfBytes || !bytes.subarray(0, 1024).includes('%PDF-')) return { text: '', truncated: false }
  const { getDocumentProxy } = await import('unpdf')
  signal.throwIfAborted()
  const document = await getDocumentProxy(new Uint8Array(bytes), {
    disableFontFace: true, enableXfa: false, useSystemFonts: false, verbosity: 0,
  })
  try {
    const pages: string[] = []
    const limit = Math.min(100, document.numPages)
    let length = 0
    for (let number = 1; number <= limit && length < maxDocumentText; number++) {
      signal.throwIfAborted()
      const page = await document.getPage(number)
      const content = await page.getTextContent()
      let previousY: number | undefined
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        const y = item.transform[5]
        text += (previousY !== undefined && Math.abs(previousY - y) > 2 ? '\n' : ' ') + item.str
        if (item.hasEOL) text += '\n'
        previousY = y
      }
      pages.push(text)
      length += text.length + 1
    }
    const text = pages.join('\n')
    return { text, truncated: pages.length < document.numPages || text.length > maxDocumentText }
  } finally {
    await document.loadingTask.destroy()
  }
}

async function linkedPdf(url: URL, signal: AbortSignal) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    headers: { Accept: 'application/pdf' },
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error()
  }
  const chunks: Uint8Array[] = []
  const reader = response.body.getReader()
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxPdfBytes) throw new Error()
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return pdfText(Buffer.concat(chunks), signal)
}

export function gmailSenderAuthenticated(mail: ParsedMail, email: string) {
  const googleResult = mail.headerLines.find(({ key, line }) =>
    key === 'authentication-results' && /^authentication-results:\s*mx\.google\.com\s*;/i.test(line))
  const senderDomain = email.split('@')[1]
  const methods = googleResult ? googleResult.line.split(';').slice(1) : []
  const fromDomain = methods.filter(method => /^\s*dmarc=pass\b/i.test(method))
    .map(method => /\bheader\.from=([a-zA-Z0-9.-]+)/i.exec(method)?.[1].toLowerCase())
    .find(Boolean)
  const exactDkim = methods.some(method => /^\s*dkim=pass\b/i.test(method) &&
    [...method.matchAll(/\bheader\.(?:d|i)=@?([a-zA-Z0-9.-]+)(?=\s|$)/gi)]
      .some(match => match[1].toLowerCase() === senderDomain))
  return Boolean(fromDomain && (fromDomain === senderDomain ||
    (exactDkim && senderDomain.endsWith('.' + fromDomain))))
}

export async function bulletinText(source: Sender, raw: Buffer, signal: AbortSignal, gmail = false) {
  const mail = await simpleParser(raw, { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 250_000 })
  const authenticated = gmail && gmailSenderAuthenticated(mail, source.email)
  const plain = mail.text ?? ''
  const points: ReturnType<typeof pointsFrom> = []
  const fullText: BulletinDocument[] = []
  const analysis: BulletinAnalysis = { quotes: [], transactions: [] }
  function addDocument(text: string, origin: string, truncated = false) {
    if (!text.trim()) return
    const content = cleanText(text.slice(0, maxDocumentText))
    fullText.push({ text: content, origin, truncated: truncated || text.length > maxDocumentText })
    points.push(...pointsFrom(content, origin))
    const parsed = analyzeBulletin(content)
    analysis.market ??= parsed.market
    if (!analysis.quotes.length) analysis.quotes = parsed.quotes
    if (!analysis.transactions.length) analysis.transactions = parsed.transactions
  }
  addDocument(plain, 'E-posta metni')
  let documentError = false
  const documents = mail.attachments.filter((part) => part.contentType === 'application/pdf' ||
    part.filename?.toLowerCase().endsWith('.pdf')).slice(0, 2)
  for (const attachment of documents) {
    try {
      const document = await pdfText(attachment.content, signal)
      addDocument(document.text, 'PDF eki', document.truncated)
    } catch {
      signal.throwIfAborted()
      documentError = true
    }
  }
  const links = [...new Set([...plain.matchAll(linkPattern), ...(mail.html || '').slice(0, 250_000).matchAll(linkPattern)]
    .map(([link]) => link.replace(/&amp;/gi, '&')))].flatMap((link) => {
    try {
      const url = new URL(link)
      return url.pathname.toLowerCase().endsWith('.pdf') && !url.username && !url.password && !url.port ? [url] : []
    } catch { return [] }
  })
  if (!documents.length || !points.length) {
    for (const url of links.filter(({ hostname }) => hostname === source.pdfHost).slice(0, 2)) {
      try {
        const document = await linkedPdf(url, signal)
        addDocument(document.text, 'Bülten PDF bağlantısı', document.truncated)
      } catch {
        signal.throwIfAborted()
        documentError = true
      }
    }
  }
  const unique = new Map<string, BulletinPoint>()
  for (const { point } of points.sort((a, b) => b.rank - a.rank)) {
    const key = fold(point.text)
    if (!unique.has(key)) unique.set(key, point)
  }
  return {
    authenticated,
    analysis,
    documents: fullText,
    points: [...unique.values()].slice(0, 100),
    issue: unique.size || fullText.some(document => document.text.replace(linkPattern, '').trim().length > 0) ? undefined : documentError ? 'PARSE_ERROR' as const
      : links.some(({ hostname }) => hostname !== source.pdfHost) ? 'LINK_NOT_CONFIGURED' as const : 'NO_TEXT' as const,
  }
}
