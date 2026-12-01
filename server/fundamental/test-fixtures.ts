import type { FundamentalProfile } from '../../shared/fundamental.ts'
import { iso, localDay, shiftDay } from '../bist/calendar.ts'
import type { FiscalPeriod } from './reports.ts'

export const fixtureCutoff = '2026-11-20T14:30:00.000Z'
const quarterEnds = ['03-31', '06-30', '09-30', '12-31']

function period(ordinal: number): FiscalPeriod {
  const fiscalYear = Math.floor(ordinal / 4)
  const quarter = ordinal % 4 + 1 as FiscalPeriod['quarter']
  return { fiscalYear, quarter, periodEnd: `${fiscalYear}-${quarterEnds[quarter - 1]}` }
}

function fiscalRow(period: FiscalPeriod, anchor: FiscalPeriod, variant: number) {
  const { fiscalYear, quarter } = period
  const year = fiscalYear - 2026
  const revenue = (100 + year * 6 + variant * (year + 8) / 2) * quarter
  const parentEquity = 100 + quarter * 3 + year * 5 + variant
  const earnings = (2 + year * 0.15 + variant * 0.04) * quarter
  return {
    period, kind: period === anchor ? 'CURRENT' as const : 'COMPARATIVE' as const, basisDate: anchor.periodEnd as string | null,
    incomeYtd: {
      revenue, grossProfit: revenue * (.35 + variant * .01), ebit: revenue * (.20 + variant * .01),
      parentNetProfit: revenue * (.12 + variant * .003), ebitda: revenue * (.24 + variant * .01),
      taxExpense: revenue * .03, pretaxProfit: revenue * .15, interestExpense: revenue * (.04 + variant * .001),
      netFeeIncome: revenue * .33, netInterestIncome: revenue * .19, bankOperatingExpenses: revenue * .22,
      bankOperatingIncome: revenue * .45, loanImpairment: revenue * .08, grossWrittenPremium: revenue * .9,
      earnedPremium: revenue * .75, claimsIncurred: revenue * .38, insuranceExpense: revenue * .17,
      insuranceInvestmentIncome: revenue * .07, rentalIncome: revenue * .23, netPropertyOperatingIncome: revenue * .15,
      ffo: revenue * .16, affo: revenue * .14, portfolioIncome: revenue * .20,
    },
    cashYtd: { operatingCashFlow: revenue * (.21 + variant * .001), capex: revenue * .08, holdingOperatingCashFlow: revenue * .10 },
    balance: {
      parentEquity, totalEquity: parentEquity + 4, shortInterestDebt: 20 + variant, longInterestDebt: 40 + variant,
      cash: 15, currentAssets: 65 + variant * 4 + quarter, currentLiabilities: 40 + variant,
      minorityInterest: 4, interestEarningAssets: 600 + year * 2, totalAssets: 800 + year * 2, grossLoans: 330 + variant * 2,
      nonPerformingLoans: 15 + variant, nplProvisions: 12, regulatoryCapital: 120, riskWeightedAssets: 400,
      deposits: 350, insuranceInvestedAssets: 110 + quarter, solvencyCapital: 130, solvencyRequiredCapital: 60,
      netAssetValue: 290 + quarter, propertyFairValue: 410 + quarter, portfolioValue: parentEquity * 3,
      holdingInterestDebt: 14 + variant, holdingCash: 5,
    },
    eps: {
      dilutedYtd: { value: earnings, basis: 'adjusted', weightedShares: 50_000 },
      basicYtd: { value: earnings + quarter * .1, basis: 'adjusted', weightedShares: 48_000 },
    },
    propertyArea: { occupied: 83_000 + variant * 100, leasable: 90_000 },
  }
}

export function fixtureCompany(symbol: string, cutoff = fixtureCutoff, variant = 0, profile: FundamentalProfile | 'unsupported' = 'industrial') {
  const reports = Array.from({ length: 28 }, (_, i) => {
    const ordinal = 2026 * 4 + 2 - i
    const anchor = period(ordinal)
    const publishedAt = shiftDay(anchor.periodEnd, 30) + 'T14:00:00.000Z'
    return {
      symbol, id: `${symbol}-${ordinal}`, disclosureId: String(ordinal), source: 'KAP', currency: 'TRY',
      comparisonBasis: 'COMPANY_FILING', url: `https://kap.org.tr/tr/Bildirim/${ordinal}`, period: anchor,
      statementType: 'CONSOLIDATED', unit: 'THOUSAND_TRY', publishedAt, updatedAt: publishedAt,
      basis: { standard: 'TMS29', date: anchor.periodEnd as string | null },
      rows: [fiscalRow(anchor, anchor, variant),
        ...Array.from({ length: 8 }, (_, offset) => fiscalRow(period(ordinal - offset - 1), anchor, variant))],
      audit: { opinion: 'CLEAN', materialGoingConcern: false, materialRestatement: false },
    }
  })
  const points = [{ time: cutoff, basis: reports[0].basis }, ...reports.map((report) => ({ time: report.publishedAt, basis: report.basis }))]
  return {
    symbol, market: 'BIST', assetType: 'equity', profile,
    classifiedAt: '2010-07-01T00:00:00.000Z',
    subsector: variant <= 2 ? 'Alt grup' : 'Diğer alt grup', sector: 'Geniş grup', bistGroup: 'BIST test grubu',
    reports,
    quotes: points.map(({ time }, i) => ({
      priceAt: iso(Date.parse(time) - 60_000), availableAt: time, price: 50 + variant + i * .1,
      marketCap: 250_000 + variant * 12_000 - i * 800, shareBasis: 'adjusted', currency: 'TRY', verified: true,
      source: 'Test kapanış fiyatı', url: 'https://example.org/close',
    })),
    dividends: points.map(({ time, basis }) => {
      const through = localDay(Date.parse(time))
      return {
        from: `${Number(through.slice(0, 4)) - 1}${through.slice(4)}`, through, availableAt: time, complete: true, currency: 'TRY', basis,
        cashTotal: 18_000 + variant * 500, cashPerShare: .60 + variant * .03, shareBasis: 'adjusted',
        url: 'https://kap.org.tr/tr/Bildirim/80',
      }
    }),
  }
}

export function fixtureDataset(symbol = 'FNDTEST', cutoff = fixtureCutoff, profile: FundamentalProfile | 'unsupported' = 'industrial') {
  return {
    subject: fixtureCompany(symbol, cutoff, 0, profile),
    peers: Array.from({ length: 6 }, (_, i) => fixtureCompany(`PEER${i}`, cutoff, i + 1, profile)),
  }
}
