import type { UsFundamental, UsSecDisclosure } from '../../shared/us-market.ts'

interface Fact {
  start?: string
  end: string
  val: number
  accn: string
  filed: string
  form: string
}

type SecFacts = { cik: number | string; facts?: Record<string, Record<string, { units?: Record<string, Fact[]> }>> }
type Tickers = Record<string, { cik_str: number | string; ticker: string }>

function normalizedCik(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(number) && number > 0 && number <= 9_999_999_999 ? number : null
}
type Company = {
  cik?: string | number; sic?: string; sicDescription?: string
  filings?: { recent?: { accessionNumber?: unknown[]; form?: unknown[]; filingDate?: unknown[]; acceptanceDateTime?: unknown[]; items?: unknown[] } }
}
type ProfileSnapshot = { sic?: string; sicDescription?: string; observedAt: string; filings: UsSecDisclosure[] | undefined }
const dayMs = 86_400_000
const dayFormat = /^\d{4}-\d{2}-\d{2}$/
const accessionFormat = /^\d{10}-\d{2}-\d{6}$/
const annualForms = new Set(['10-K', '20-F', '40-F', '10-K/A', '20-F/A', '40-F/A'])
const currentForms = new Set([...annualForms, '10-Q', '10-Q/A', '6-K', '6-K/A'])
const disclosureForms = new Set([...currentForms, '8-K', '8-K/A'])
const headlineByItem: Record<string, string> = {
  '1.03': 'İflas veya kayyım bildirimi', '3.01': 'Kotasyon koşulları bildirimi', '4.02': 'Önceki finansallara güven bildirimi',
  '2.02': 'Finansal sonuç bildirimi', '2.01': 'Varlık alımı veya satışı', '1.01': 'Önemli sözleşme',
  '4.01': 'Denetçi değişikliği', '5.02': 'Yönetim değişikliği', '7.01': 'Kamuya bilgi açıklaması',
}
const importantItems = new Set(['1.03', '3.01', '4.02'])
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })

export function secRecentDisclosures(document: Company, observedAt: string): UsSecDisclosure[] | undefined {
  const recent = document.filings?.recent
  if (!recent || !Array.isArray(recent.accessionNumber) || !Array.isArray(recent.form) || !Array.isArray(recent.filingDate) ||
    recent.form.length !== recent.accessionNumber.length || recent.filingDate.length !== recent.accessionNumber.length) return undefined
  const cik = normalizedCik(document.cik)
  const observed = Date.parse(observedAt)
  if (cik === null || !Number.isFinite(observed)) return undefined
  const since = marketDate.format(observed - 30 * dayMs)
  const cutoff = marketDate.format(observed)
  const rows = new Map<string, UsSecDisclosure>()
  for (const [index, accession] of recent.accessionNumber.entries()) {
    const form = recent.form[index]
    const filed = recent.filingDate[index]
    if (typeof accession !== 'string' || !accessionFormat.test(accession) || rows.has(accession) ||
      typeof form !== 'string' || !disclosureForms.has(form) || typeof filed !== 'string' ||
      !dayFormat.test(filed) || !Number.isFinite(Date.parse(filed)) || filed < since || filed > cutoff) continue
    const itemRow = recent.items?.[index]
    const items = /^8-K(?:\/A)?$/.test(form) && typeof itemRow === 'string' ?
      [...new Set(itemRow.split(',').map(value => value.trim()).filter(value => /^\d\.\d{2}$/.test(value)))] : []
    const accepted = recent.acceptanceDateTime?.[index]
    const acceptedSource = typeof accepted === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(accepted) && accepted.length <= 40 ? accepted : null
    const headlineItem = Object.keys(headlineByItem).find(item => items.includes(item))
    const headline = headlineItem ? headlineByItem[headlineItem] : annualForms.has(form) ? 'Yıllık finansal rapor' :
      form.startsWith('10-Q') ? 'Çeyreklik finansal rapor' : 'Şirket bildirimi'
    rows.set(accession, { accession, form, filed, acceptedSource, items, headline, important: items.some(item => importantItems.has(item)),
      url: 'https://www.sec.gov/Archives/edgar/data/' + cik + '/' + accession.replaceAll('-', '') + '/' + accession + '-index.htm' })
  }
  return [...rows.values()]
}

export class SecRequestError extends Error {
  readonly unavailable: boolean
  constructor(message: string, unavailable = false) {
    super(message)
    this.unavailable = unavailable
  }
}

function factsByPeriod(document: SecFacts, names: readonly string[], filedBefore: string, flow: boolean) {
  const rows = new Map<string, Fact>()
  for (const [taxonomy, taxonomyFacts] of Object.entries(document.facts ?? {})) {
    if (taxonomy !== 'us-gaap' && taxonomy !== 'ifrs-full') continue
    for (const name of names) {
      for (const item of taxonomyFacts[name]?.units?.USD ?? []) {
        // The companyfacts feed supplies a filing date, without a time of day.
        if (!annualForms.has(item.form) || !dayFormat.test(item.end) || !dayFormat.test(item.filed) ||
          item.end > item.filed || item.filed >= filedBefore || !accessionFormat.test(item.accn) || !Number.isFinite(item.val)) continue
        if (flow) {
          const days = item.start ? (Date.parse(item.end) - Date.parse(item.start)) / dayMs : NaN
          if (!(days >= 330 && days <= 400)) continue
        } else if (item.start) continue
        const previous = rows.get(item.end)
        if (!previous || item.filed > previous.filed) rows.set(item.end, item)
      }
    }
  }
  return rows
}

export function annualFundamental(symbol: string, document: SecFacts, cutoffDay: string, observedAt: string): UsFundamental {
  const revenue = factsByPeriod(document, ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'Revenue'], cutoffDay, true)
  const income = factsByPeriod(document, ['NetIncomeLoss', 'ProfitLoss'], cutoffDay, true)
  const cashFlow = factsByPeriod(document, ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'], cutoffDay, true)
  const cash = factsByPeriod(document, ['CashAndCashEquivalentsAtCarryingValue', 'CashAndCashEquivalents'], cutoffDay, false)
  const assets = factsByPeriod(document, ['Assets'], cutoffDay, false)
  const liabilities = factsByPeriod(document, ['Liabilities'], cutoffDay, false)
  const flowPeriods = new Set([...revenue.keys(), ...income.keys(), ...cashFlow.keys()])
  const end = [...(flowPeriods.size ? flowPeriods : assets.keys())].sort().at(-1)
  const earlierRevenue = end && [...revenue.keys()].filter(date => {
    const days = (Date.parse(end) - Date.parse(date)) / dayMs
    return days >= 330 && days <= 400
  }).sort().at(-1)
  const currentRevenue = end ? revenue.get(end) : undefined
  const priorRevenue = earlierRevenue ? revenue.get(earlierRevenue) : undefined
  const metrics = [income, cashFlow, cash, assets, liabilities].map(rows => end ? rows.get(end) : undefined)
  const extraSeries = {
    grossProfit: factsByPeriod(document, ['GrossProfit'], cutoffDay, true),
    operatingIncome: factsByPeriod(document, ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'], cutoffDay, true),
    equity: factsByPeriod(document, ['StockholdersEquity', 'Equity'], cutoffDay, false),
    currentAssets: factsByPeriod(document, ['AssetsCurrent', 'CurrentAssets'], cutoffDay, false),
    currentLiabilities: factsByPeriod(document, ['LiabilitiesCurrent', 'CurrentLiabilities'], cutoffDay, false),
    capitalExpenditure: factsByPeriod(document, ['PaymentsToAcquirePropertyPlantAndEquipment', 'PurchaseOfPropertyPlantAndEquipment'], cutoffDay, true),
    interestExpense: factsByPeriod(document, ['InterestExpense', 'InterestAndDebtExpense'], cutoffDay, true),
  }
  const previous = (series: Map<string, Fact>) => {
    if (!end) return undefined
    const date = [...series.keys()].filter(date => {
      const days = (Date.parse(end) - Date.parse(date)) / dayMs
      return days >= 330 && days <= 400
    }).sort().at(-1)
    return date ? series.get(date) : undefined
  }
  const extra = {
    grossProfit: end ? extraSeries.grossProfit.get(end) : undefined,
    operatingIncome: end ? extraSeries.operatingIncome.get(end) : undefined,
    equity: end ? extraSeries.equity.get(end) : undefined,
    currentAssets: end ? extraSeries.currentAssets.get(end) : undefined,
    currentLiabilities: end ? extraSeries.currentLiabilities.get(end) : undefined,
    capitalExpenditure: end ? extraSeries.capitalExpenditure.get(end) : undefined,
    interestExpense: end ? extraSeries.interestExpense.get(end) : undefined,
    priorAssets: previous(assets), priorEquity: previous(extraSeries.equity),
    priorNetIncome: previous(income), priorOperatingIncome: previous(extraSeries.operatingIncome),
    priorOperatingCashFlow: previous(cashFlow),
  }
  const sources = new Map<string, UsFundamental['sources'][number]>()
  for (const fact of [currentRevenue, priorRevenue, ...metrics, ...Object.values(extra)]) {
    if (!fact) continue
    sources.set(fact.accn, {
      filed: fact.filed, accession: fact.accn,
      url: 'https://www.sec.gov/Archives/edgar/data/' + normalizedCik(document.cik) + '/' + fact.accn.replaceAll('-', '') + '/' + fact.accn + '-index.html',
    })
  }
  return {
    symbol, cik: String(document.cik).padStart(10, '0'), fiscalEnd: end ?? null, observedAt,
    annual: {
      ...Object.fromEntries(Object.entries(extra).map(([key, fact]) => [key, fact?.val ?? null])),
      revenue: currentRevenue?.val ?? null,
      revenueGrowth: currentRevenue && priorRevenue && priorRevenue.val > 0 ? currentRevenue.val / priorRevenue.val - 1 : null,
      netIncome: metrics[0]?.val ?? null, operatingCashFlow: metrics[1]?.val ?? null,
      cashAndEquivalents: metrics[2]?.val ?? null, assets: metrics[3]?.val ?? null, liabilities: metrics[4]?.val ?? null,
    },
    sources: [...sources.values()].sort((left, right) => right.filed.localeCompare(left.filed)),
  }
}

export function startSec(contact: () => string | undefined, request: typeof fetch = fetch) {
  let tickers: { validUntil: number; lookup: Map<string, number | null> } | undefined
  const profiles = new Map<number, ProfileSnapshot>()
  const profileRequests = new Map<number, Promise<ProfileSnapshot>>()
  const dailyFiles = new Map<string, { until: number; issuers: Set<string> }>()
  let pending = Promise.resolve()
  let nextRequest = 0

  function get<T>(url: string, decode: (response: Response) => Promise<T> = response => response.json() as Promise<T>): Promise<T> {
    const task = pending.then(async () => {
      const email = contact()
      if (!email) throw new SecRequestError('Ayarlar → Bağlantılar bölümüne SEC iletişim e-postasını ekle.')
      const delay = nextRequest - Date.now()
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
      nextRequest = Date.now() + 250
      const endpoint = new URL(url).pathname
      try {
        const response = await request(url, {
          headers: { 'User-Agent': 'MemoBot Hisse ' + email },
          redirect: 'error', signal: AbortSignal.timeout(12_000),
        })
        if (response.status === 429) nextRequest = Date.now() + 60_000
        if (response.status === 404) throw new SecRequestError('SEC EDGAR şirket finansalı bulunamadı.', true)
        if (!response.ok) throw new SecRequestError('SEC HTTP ' + response.status + ' · ' + endpoint)
        try { return await decode(response) } catch { throw new SecRequestError('SEC yanıtı çözümlenemedi · ' + endpoint) }
      } catch (error) {
        if (error instanceof SecRequestError) throw error
        const cause = error instanceof Error && error.cause && typeof error.cause === 'object' && 'code' in error.cause ? String(error.cause.code) : ''
        const code = /^[A-Z0-9_]{1,60}$/.test(cause) ? ' · ' + cause : ''
        throw new SecRequestError('SEC bağlantı hatası · ' + endpoint + ' · ' + (error instanceof Error && error.name === 'TimeoutError' ? 'Zaman aşımı' : 'Ağ hatası') + code)
      }
    })
    pending = task.then(() => undefined, () => undefined)
    return task
  }
  function secTicker(symbol: string) { return symbol.toUpperCase().replace(/[./]/g, '-') }

  async function profile(cik: number, code: string, maxAge = 7 * dayMs) {
    const cached = profiles.get(cik)
    if (cached && Date.now() - Date.parse(cached.observedAt) < maxAge) return cached
    const existing = profileRequests.get(cik)
    if (existing) return existing
    const pendingProfile = get<Company>('https://data.sec.gov/submissions/CIK' + code + '.json').then(value => {
      if (!value || normalizedCik(value.cik) !== cik) throw new SecRequestError('SEC şirket bildirimlerinin kimliği doğrulanamadı.')
      const observedAt = new Date().toISOString()
      const snapshot = {
        sic: value.sic, sicDescription: value.sicDescription, observedAt,
        filings: secRecentDisclosures(value, observedAt),
      }
      profiles.set(cik, snapshot)
      return snapshot
    }).finally(() => { profileRequests.delete(cik) })
    profileRequests.set(cik, pendingProfile)
    return pendingProfile
  }
  function disclosureSnapshot(snapshot?: ProfileSnapshot) {
    return snapshot?.filings ? { observedAt: snapshot.observedAt, filings: snapshot.filings } : undefined
  }

  return {
    cachedDisclosures(cik: string) { return disclosureSnapshot(profiles.get(Number(cik))) },
    async disclosures(cik: string) {
      if (!/^\d{10}$/.test(cik) || Number(cik) <= 0) throw new SecRequestError('Geçerli SEC şirket kimliği gerekli.')
      const result = disclosureSnapshot(await profile(Number(cik), cik, 15 * 60_000))
      if (!result) throw new SecRequestError('SEC şirket bildirim listesi doğrulanamadı.')
      return result
    },
    async fundamental(symbol: string) {
      if (!tickers || Date.now() >= tickers.validUntil) {
        const input = await get<Tickers>('https://www.sec.gov/files/company_tickers.json')
        const lookup = new Map<string, number | null>()
        for (const row of Object.values(input ?? {})) {
          const issuerCik = normalizedCik(row?.cik_str)
          if (typeof row?.ticker !== 'string' || issuerCik === null) continue
          const key = secTicker(row.ticker)
          const previous = lookup.get(key)
          lookup.set(key, previous === undefined || previous === issuerCik ? issuerCik : null)
        }
        if (!lookup.size) throw new SecRequestError('SEC şirket kimlikleri doğrulanamadı.')
        tickers = { validUntil: Date.now() + dayMs, lookup }
      }
      const cik = tickers.lookup.get(secTicker(symbol))
      if (!cik) throw new SecRequestError('Sembol için tekil bir SEC şirket kimliği bulunamadı.', true)
      const code = String(cik).padStart(10, '0')
      const document = await get<SecFacts>('https://data.sec.gov/api/xbrl/companyfacts/CIK' + code + '.json')
      const returnedCik = normalizedCik(document?.cik)
      if (returnedCik !== cik) {
        throw new SecRequestError('SEC şirket kimliği doğrulanamadı · beklenen CIK ' + code +
          ' · gelen CIK ' + (returnedCik === null ? 'yok/geçersiz' : String(returnedCik).padStart(10, '0')), true)
      }
      const issuer = await profile(cik, code)
      const now = new Date()
      const row = annualFundamental(symbol, document, marketDate.format(now), now.toISOString())
      return {
        ...row,
        sic: typeof issuer.sic === 'string' && /^\d{4}$/.test(issuer.sic) ? issuer.sic : '',
        sicDescription: typeof issuer.sicDescription === 'string' ? issuer.sicDescription : undefined,
      }
    },
    async changedIssuers(from: string, now = Date.now()) {
      const yesterday = Date.parse(marketDate.format(now)) - dayMs
      const start = Date.parse(from)
      if (!dayFormat.test(from) || !Number.isFinite(start) || start < yesterday - 30 * dayMs) {
        throw new SecRequestError('Finansal bildirimler için en çok 31 günlük bir aralık seç.')
      }
      const latest = new Map<string, string>()
      for (let time = start; time <= yesterday; time += dayMs) {
        const at = new Date(time)
        if (at.getUTCDay() === 0 || at.getUTCDay() === 6) continue
        const date = at.toISOString().slice(0, 10)
        const quarter = Math.floor(at.getUTCMonth() / 3) + 1
        let entry = dailyFiles.get(date)
        if (!entry || entry.until < now) {
          const url = 'https://www.sec.gov/Archives/edgar/daily-index/' + at.getUTCFullYear() + '/QTR' + quarter + '/master.' +
            date.replaceAll('-', '') + '.idx'
          let text: string
          try { text = await get(url, response => response.text()) } catch (error) {
            if (error instanceof SecRequestError && error.unavailable) continue
            throw error
          }
          if (!text.includes('CIK|Company Name|Form Type|Date Filed|Filename')) {
            throw new SecRequestError('SEC bildirim dizini tanınamadı.')
          }
          const issuers = new Set<string>()
          for (const row of text.split(/\r?\n/)) {
            const [cik, , form, filed] = row.split('|')
            if (/^\d{1,10}$/.test(cik) && currentForms.has(form) && filed === date) issuers.add(cik.padStart(10, '0'))
          }
          entry = { until: now + 6 * 60 * 60_000, issuers }
          dailyFiles.set(date, entry)
          for (const [key, saved] of dailyFiles) if (saved.until < now) dailyFiles.delete(key)
        }
        for (const cik of entry.issuers) latest.set(cik, date)
      }
      return latest
    },
  }
}
