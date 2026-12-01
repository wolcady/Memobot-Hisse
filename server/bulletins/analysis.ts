import type { BulletinAnalysis, BulletinIssuerTransaction, BulletinMarket } from '../../shared/bulletins.ts'

const normalize = (text: string) => text.normalize('NFKC').toLocaleUpperCase('tr-TR')
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/\|/g, ' ').replace(/\s+/g, ' ')

function borsaNumber(value: string, integer = false) {
  if (integer) {
    return /^\d+$|^\d{1,3}(?:,\d{3})+$|^\d{1,3}(?:\.\d{3})+$/.test(value) ? Number(value.replace(/[.,]/g, '')) : NaN
  }
  if (value.lastIndexOf(',') > value.lastIndexOf('.')) return Number(value.replace(/\./g, '').replace(',', '.'))
  return Number(value.replace(/,/g, ''))
}

function marketDirection(comment: string): BulletinMarket {
  let score = 0
  const reasons: string[] = []
  if (/\bGUNU\s+%?[+-]?[\d.,]+\s+DUSUSLE\b/.test(comment)) {
    score--
    reasons.push('Endeks günü düşüşle kapattı.')
  } else if (/\bGUNU\s+%?[+-]?[\d.,]+\s+YUKSELISLE\b/.test(comment)) {
    score++
    reasons.push('Endeks günü yükselişle kapattı.')
  }

  const breadth = /(\d+)\s+HISSENIN\s+FIYATI\s+YUKSELIRKEN\s*,?\s*(\d+)\s+HISSENIN\s+FIYATI\s+DUSMUSTUR/.exec(comment)
  if (breadth) {
    const [, up, down] = breadth
    score += Math.sign(Number(up) - Number(down))
    reasons.push(up + ' hisse yükseldi, ' + down + ' hisse düştü.')
  }

  let above = 0
  let below = 0
  const trend = comment.split(/(?<=\.)\s+|(?<=\.)\s*(?=[A-Z])/).filter(part =>
    /HAREKET (?:EDILDIGI|EDIYOR)|ISLEM GORUYOR/.test(part))
  for (const part of trend) {
    for (const match of part.matchAll(/(\d+(?:\s*,\s*\d+)*(?:\s+VE\s+\d+)?)\s*(?:GUNLUK\s+)?(?:HO|EMA|MA)\s+(UZERINDE|ALTINDA)/g)) {
      const count = (match[1].match(/\d+/g) ?? []).length
      if (match[2] === 'UZERINDE') above += count
      else below += count
    }
  }
  if (above || below) {
    score += Math.sign(above - below)
    reasons.push('Yorumdaki hareketli ortalamaların ' + above + ' üzerinde, ' + below + ' altında.')
  }

  const supportLost = /\bDESTEK\s+(?:SEVIYESI(?:NIN)?\s+)?ALTINDA\s+KAPANIS\s+(?:YAPTI|GERCEKLESTI)\b/.test(comment)
  const resistanceBroken = /\bDIRENC\s+(?:SEVIYESI(?:NIN)?\s+)?UZERINDE\s+KAPANIS\s+(?:YAPTI|GERCEKLESTI)\b/.test(comment)
  if (supportLost) { score--; reasons.push('Yorumda destek altında kapanış belirtiliyor.') }
  if (resistanceBroken) { score++; reasons.push('Yorumda direnç üzerinde kapanış belirtiliyor.') }
  const explicitPositive = /\b(?:GORUNUM|EGILIM)\s+(?:OLUMLU|POZITIF)(?:\.|,| OLARAK DEGERLENDIRILIYOR|$)/.test(comment)
  const explicitNegative = /\b(?:GORUNUM|EGILIM)\s+(?:OLUMSUZ|NEGATIF)(?:\.|,| OLARAK DEGERLENDIRILIYOR|$)/.test(comment)
  if (explicitPositive !== explicitNegative) {
    score += explicitPositive ? 1 : -1
    reasons.push(explicitPositive ? 'Bülten görünümü olumlu olarak nitelendiriyor.' : 'Bülten görünümü olumsuz olarak nitelendiriyor.')
  }
  if (!reasons.length) reasons.push('Yorumda açık yön gösteren bir kapanış veya eğilim ifadesi bulunmadı.')
  return { direction: score > 0 ? 'BUY' : score < 0 ? 'SELL' : 'NEUTRAL', reasons }
}

const commentaryHeading = /\bBIST\s*100\s+TEKNIK\s+ANALIZ\s+YORUMU\b/
const transactionsHeading = /\bGUNLUK\s+GERI\s+ALIM\s*\/\s*SATIM\s+ISLEMLERI\b/
const sectionEnd = /\b(?:HISSE\s+GOSTERGE\s+ANALIZLERI|GUNLUK\s+GERI\s+ALIM\s*\/\s*SATIM\s+ISLEMLERI|GUNLUK\s+BULTENIMIZDE)\b/
const marketLabels = ['BIST 100', 'USDTRY', 'EURTRY', 'EURUSD', 'FAİZ', 'ALTIN', 'BRENT']

export function analyzeBulletin(text: string): BulletinAnalysis {
  const body = normalize(text)
  const heading = commentaryHeading.exec(body)
  const beforeComment = heading ? body.slice(0, heading.index) : body
  const comment = heading ? body.slice(heading.index + heading[0].length).split(sectionEnd)[0] : ''
  const market = comment.trim() ? marketDirection(comment) : undefined

  const quotes = marketLabels.flatMap(label => {
    const name = normalize(label)
    const found = new RegExp('\\b' + name + '\\s+\\**([\\d.,]+)\\**\\s+([+−-]?[\\d.,]+)\\s*%').exec(beforeComment)
    if (!found) return []
    const value = borsaNumber(found[1])
    const change = borsaNumber(found[2].replace('−', '-'))
    return Number.isFinite(value) && Number.isFinite(change) ? [{ label, value, change }] : []
  })

  const transactions: BulletinIssuerTransaction[] = []
  const section = transactionsHeading.exec(body)
  const header = section && /KOD\s+TUR\s+ALINAN\s*\/\s*SATILAN\s+PAY\s+ORTALAMA\s+FIYAT/.exec(body.slice(section.index + section[0].length))
  if (section && header && header.index < 300) {
    const rows = body.slice(section.index + section[0].length + header.index + header[0].length)
      .replace(/^(?:\s*:?-{2,}:?)+/, '').trimStart()
    const row = /([A-Z][A-Z0-9]{1,15})\s+(ALIM|SATIM|SATIS)\s+([\d.,]+)\s+([\d.,]+)(?=\s|$)\s*/y
    for (let count = 0; count < 250; count++) {
      const match = row.exec(rows)
      if (!match) break
      const shares = borsaNumber(match[3], true)
      const price = borsaNumber(match[4])
      if (Number.isSafeInteger(shares) && shares > 0 && Number.isFinite(price) && price > 0) {
        transactions.push({ symbol: match[1], kind: match[2] === 'ALIM' ? 'BUYBACK' : 'SALE', shares, price })
      }
    }
  }

  return { market, quotes, transactions }
}
