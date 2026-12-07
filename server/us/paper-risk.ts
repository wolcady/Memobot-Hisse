import { usDecisionSignals, usPaperLimits } from '../../shared/us-market.ts'
import type { UsAsset, UsPaperLimits, UsPaperPortfolio, UsPaperPreflight, UsScanReport } from '../../shared/us-market.ts'

type Limit = keyof UsPaperLimits
type ScanRow = UsScanReport['results'][number]
type Quote = { bid: number; ask: number; at: string }
const maxValues: UsPaperLimits = {
  maxPositionUsd: 1_000_000, maxTradeRiskUsd: 100_000, maxExposureUsd: 10_000_000,
  maxSectorUsd: 5_000_000, maxDayLossUsd: 500_000, maxSpreadPercent: 5, minRewardRisk: 20,
  minDollarVolumeUsd: 1_000_000_000,
}

export class UsPaperRiskInputError extends Error {}

export function parseUsPaperLimits(input: unknown): UsPaperLimits {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new UsPaperRiskInputError('PAPER risk limitleri geçersiz.')
  const values = input as Record<string, unknown>
  const limits = {} as UsPaperLimits
  for (const key of Object.keys(usPaperLimits) as Limit[]) {
    const value = values[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > maxValues[key]) {
      throw new UsPaperRiskInputError(usPaperLimits[key] + ' için geçerli bir değer gir.')
    }
    limits[key] = value
  }
  if (limits.maxSectorUsd > limits.maxExposureUsd || limits.maxPositionUsd > limits.maxSectorUsd ||
    limits.maxTradeRiskUsd > limits.maxPositionUsd) {
    throw new UsPaperRiskInputError('Limit sırası işlem riski, işlem tutarı, sektör ve toplam maruziyet olmalı.')
  }
  return limits
}

function roundPrice(price: number, up: boolean) {
  const factor = price >= 1 ? 100 : 10000
  return (up ? Math.ceil(price * factor - 1e-8) : Math.floor(price * factor + 1e-8)) / factor
}

export function usPaperPreflight(input: {
  asset: UsAsset
  scan: UsScanReport
  row: ScanRow
  currentPolicyVersion: string
  portfolio: UsPaperPortfolio
  sectorOf: (symbol: string) => string | undefined
  quote: Quote
  limits: UsPaperLimits
  now: number
}): UsPaperPreflight {
  const { asset, scan, row, currentPolicyVersion, portfolio, sectorOf, quote, limits, now } = input
  const at = new Date(now).toISOString()
  const blocked = (...reasons: string[]): UsPaperPreflight => ({ symbol: asset.symbol, at, scanId: scan.id, status: 'BLOCKED', reasons, plan: null })
  const age = (stamp: string) => now - Date.parse(stamp)
  const recent = (stamp: string, max: number) => Number.isFinite(age(stamp)) && age(stamp) >= -5000 && age(stamp) <= max
  if (row.symbol !== asset.symbol || row.exchange !== asset.exchange || !asset.paperTradable) return blocked('Varlık PAPER işlemine uygun değil.')
  if (scan.policyVersion !== currentPolicyVersion) return blocked('Temel filtre sürümü değişti. Yeni tarama gerekli.')
  if (!row.barEnd || row.barEnd !== scan.marketBarEnd || !recent(row.barEnd, 17 * 60_000) ||
    !recent(scan.at, 3 * 60_000)) return blocked('Emir için tarama veya kapanış zamanı güncel değil.')
  if (row.regime !== 'ALIM_LEHİNE' && row.regime !== 'NÖTR') return blocked('Piyasa rejimi yeni alımı veto ediyor.')
  if (typeof row.averageDollarVolume !== 'number' || !Number.isFinite(row.averageDollarVolume) ||
    !Number.isFinite(limits.minDollarVolumeUsd) || row.averageDollarVolume < limits.minDollarVolumeUsd) {
    return blocked('Ortalama işlem tutarı likidite eşiğini karşılamıyor.')
  }
  if (row.reason) return blocked('Tarama veri kalitesi doğrulanamadı.')
  if (!row.decision) return blocked('PAPER için güncel Karar V2 kaydı gerekli.')
  if (row.decision.direction !== 'AL') return blocked(row.decision.reason)
  if (!row.decision.episode || !row.decision.plan) return blocked('Yeni veya devam eden kurulumun kayıt zinciri doğrulanamadı.')
  const signals = usDecisionSignals(row)
  const buys = signals.filter(signal => signal.direction === 'AL')
  if (buys.length === 0 || signals.some(signal => signal.direction === 'SAT')) return blocked('Teyitli ve çelişkisiz AL tetiği yok.')
  const signal = buys.filter(item => item.entry != null && item.stop != null && item.target != null)
    .sort((left, right) => (right.score ?? -1) - (left.score ?? -1))[0]
  const { account, positions, orders } = portfolio
  if (!signal || signal.entry === null || signal.stop === null || signal.target === null) {
    return blocked('Giriş, zarar kes ve kâr al birlikte doğrulanamadı.')
  }
  if (account.blocked || !account.session.open || !recent(account.session.at, 30_000) ||
    !Number.isFinite(Date.parse(account.session.nextClose)) || Date.parse(account.session.nextClose) - now < 120_000) {
    return blocked('PAPER hesabı veya kalan normal seans süresi yeni girişe uygun değil.')
  }
  if (portfolio.orderLimitReached || portfolio.hasOtherAssets) return blocked('Hisse portföyünün tam maruziyeti doğrulanamadı.')
  const spread = (quote.ask - quote.bid) * 100 / ((quote.ask + quote.bid) / 2)
  if (!recent(quote.at, 30_000) || !Number.isFinite(spread) || quote.bid <= 0 || quote.ask < quote.bid || spread > limits.maxSpreadPercent) {
    return blocked('Kotasyon eski, geçersiz veya alış-satış farkı limitin üzerinde.')
  }
  if (positions.some(position => position.symbol === asset.symbol) ||
    orders.some(order => order.symbol === asset.symbol || order.side === 'buy')) {
    return blocked('Aynı sembolde pozisyon veya hesapta açık alış emri var.')
  }
  if (account.equityUsd === null || account.priorEquityUsd === null || !Number.isFinite(account.equityUsd) || !Number.isFinite(account.priorEquityUsd) || account.priorEquityUsd <= 0 ||
    account.priorEquityUsd - account.equityUsd >= limits.maxDayLossUsd) {
    return blocked('Günlük kayıp sınırı aşıldı veya özsermaye doğrulanamadı.')
  }
  const sector = sectorOf(asset.symbol)
  if (!sector) return blocked('Adayın sektörü doğrulanamadı.')
  let total = 0
  let sectorTotal = 0
  for (const position of positions) {
    const grouping = sectorOf(position.symbol)
    if (!grouping || position.side !== 'long' || position.marketValueUsd === null || !Number.isFinite(position.marketValueUsd) || position.marketValueUsd < 0) {
      return blocked('Açık pozisyonların sektör dağılımı doğrulanamadı.')
    }
    total += position.marketValueUsd
    if (grouping === sector) sectorTotal += position.marketValueUsd
  }
  const cash = Math.min(account.cashUsd ?? 0, account.buyingPowerUsd ?? 0)
  const limit = roundPrice(Math.min(quote.ask, signal.entry), false)
  const stop = roundPrice(signal.stop, false)
  const target = roundPrice(signal.target, true)
  const risk = limit - stop
  if (!(stop > 0 && risk >= 0.01 - 1e-8 && quote.bid - stop >= 0.01 - 1e-8 &&
    quote.ask < target && (target - limit) / risk >= limits.minRewardRisk)) {
    return blocked('Kotasyon ve işlem seviyeleri asgari kâr/risk oranını karşılamıyor.')
  }
  const allowance = Math.min(cash, limits.maxPositionUsd, limits.maxExposureUsd - total, limits.maxSectorUsd - sectorTotal)
  const qty = Math.floor(Math.min(allowance / limit, limits.maxTradeRiskUsd / risk))
  if (!Number.isSafeInteger(qty) || qty < 1) return blocked('Nakit veya risk limitleri bir payı karşılamıyor.')
  return { symbol: asset.symbol, at, scanId: scan.id, status: 'READY', reasons: [], decisionEpisodeId: row.decision?.episode?.id,
    plan: { qty, limit, stop, target, exposureUsd: qty * limit, plannedRiskUsd: qty * risk,
      strategy: signal.strategy, strategyVersion: signal.version } }
}
