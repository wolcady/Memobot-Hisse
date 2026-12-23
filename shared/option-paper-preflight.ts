/**
 * V6-EXE-003 — US option PAPER passive broker preflight adapter.
 *
 * Pure, deterministic, in-memory contract. No broker, provider, order or runtime call: this is
 * read-only gating on data the caller already fetched (account snapshot, a single quoted option
 * contract, position state). It never submits, cancels or reconciles an order, and it never flips
 * any "enabled" switch elsewhere in the system — activation remains a separate, explicit, owner
 * approved step.
 *
 * Checks, composed in one pass and fails closed on the first unmet condition:
 *  - account authority / buying power: account not blocked; for an opening (buy) plan, available
 *    cash/buying power and the position-premium budget both cover the quoted premium
 *  - OPRA fresh quote: only the 'opra' feed is accepted here (an 'indicative' quote is never used
 *    to size or price a PAPER order); bid/ask must be present, sane and recently observed
 *  - position_intent: derived from the requested side and whether a prior filled opening leg for
 *    this exact contract is known to the caller — never guessed. 'buy' with no prior entry is
 *    buy_to_open; 'sell' requires a prior entry and is sell_to_close. Any other combination
 *    (duplicate open, exit with no entry) is blocked, not defaulted.
 *  - session: the account's own reported session must be open, recently observed and leave enough
 *    time before the next close for a new entry to be meaningfully managed intraday.
 *  - DTE: contract expiration must fall inside the caller-supplied [minDays, maxDays] policy band.
 *  - broker contract: the option symbol must parse as a well-formed OCC-style identity consistent
 *    with the caller-supplied expiration; a symbol the broker adapter cannot itself parse is never
 *    treated as tradable here.
 *  - limit preflight: quantity within [1, maxContracts]; spread within maxSpreadPercent; for an
 *    opening plan, total premium within maxPositionPremiumPercent of referenceCapitalUsd.
 *
 * READY carries a priced plan (symbol, side, qty, limit, premiumUsd, dte, positionIntent) for the
 * caller to pass on to the existing option-paper.ts payload/submit path, itself still gated behind
 * its own explicit `enabled` flag. BLOCKED never carries a plan.
 */
import type { UsOptionFeed } from './us-market.ts'

export type OptionPositionIntent = 'buy_to_open' | 'sell_to_close'

export interface OptionPaperPreflightAccount {
  blocked: boolean
  cashUsd: number | null
  buyingPowerUsd: number | null
  session: { open: boolean; at: string; nextOpen: string; nextClose: string }
}

export interface OptionPaperPreflightContract {
  symbol: string
  feed: UsOptionFeed
  bid: number | null
  ask: number | null
  quoteAt: string | null
  expiration: string
}

export interface OptionPaperPreflightLimits {
  minDays: number
  maxDays: number
  maxSpreadPercent: number
  maxContracts: number
  maxPositionPremiumPercent: number
  referenceCapitalUsd: number
}

export interface OptionPaperPreflightInput {
  now: number
  account: OptionPaperPreflightAccount
  contract: OptionPaperPreflightContract
  side: 'buy' | 'sell'
  qty: number
  /** true only if the caller has verified a prior FILLED buy_to_open leg for this exact contract and account. */
  hasOpenEntry: boolean
  limits: OptionPaperPreflightLimits
}

export interface OptionPaperPreflightPlan {
  symbol: string
  side: 'buy' | 'sell'
  positionIntent: OptionPositionIntent
  qty: number
  limit: number
  premiumUsd: number
  dte: number
}

export interface OptionPaperPreflightResult {
  at: string
  status: 'READY' | 'BLOCKED'
  reasons: string[]
  plan: OptionPaperPreflightPlan | null
}

const occSymbol = /^([A-Z0-9.]{1,6})(\d{6})([CP])(\d{8})$/
const dayMs = 86_400_000

function roundCents(price: number): number {
  return Math.round(price * 100) / 100
}

/** Resolves the OCC-style identity, requiring it to agree with the caller-supplied expiration. */
function brokerContract(symbol: string, expiration: string): boolean {
  const parts = occSymbol.exec(symbol)
  if (!parts) return false
  const derived = '20' + parts[2].slice(0, 2) + '-' + parts[2].slice(2, 4) + '-' + parts[2].slice(4)
  const at = Date.parse(derived)
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== derived) return false
  return derived === expiration
}

export function optionPaperPreflight(input: OptionPaperPreflightInput): OptionPaperPreflightResult {
  const { now, account, contract, side, qty, hasOpenEntry, limits } = input
  const at = Number.isFinite(now) ? new Date(now).toISOString() : 'INVALID'
  const blocked = (...reasons: string[]): OptionPaperPreflightResult => ({ at, status: 'BLOCKED', reasons, plan: null })

  if (!Number.isFinite(now)) return blocked('Zaman geçersiz.')
  const age = (stamp: string | null) => (stamp === null ? Infinity : now - Date.parse(stamp))
  const recent = (stamp: string | null, max: number) => {
    const value = age(stamp)
    return Number.isFinite(value) && value >= -5000 && value <= max
  }

  if (!limits || !Number.isFinite(limits.minDays) || !Number.isFinite(limits.maxDays) || limits.minDays < 0 ||
    limits.maxDays < limits.minDays || !Number.isFinite(limits.maxSpreadPercent) || limits.maxSpreadPercent <= 0 ||
    !Number.isSafeInteger(limits.maxContracts) || limits.maxContracts < 1 ||
    !Number.isFinite(limits.maxPositionPremiumPercent) || limits.maxPositionPremiumPercent <= 0 ||
    !Number.isFinite(limits.referenceCapitalUsd) || limits.referenceCapitalUsd <= 0) {
    return blocked('Opsiyon PAPER limitleri geçersiz.')
  }

  if (side !== 'buy' && side !== 'sell') return blocked('Yön geçersiz.')
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > limits.maxContracts) return blocked('Adet limit dışında.')

  if (!account || account.blocked) return blocked('PAPER hesabı yeni emre kapalı.')
  if (!account.session || !account.session.open || !recent(account.session.at, 30_000) ||
    !Number.isFinite(Date.parse(account.session.nextClose)) || Date.parse(account.session.nextClose) - now < 120_000) {
    return blocked('Seans kapalı veya kalan süre yeni emre yetersiz.')
  }

  if (!contract || contract.feed !== 'opra') return blocked('OPRA olmayan veya bilinmeyen kotasyon kaynağı ile emir hazırlanamaz.')
  if (contract.bid === null || contract.ask === null || !Number.isFinite(contract.bid) || !Number.isFinite(contract.ask) ||
    contract.bid <= 0 || contract.ask < contract.bid || !recent(contract.quoteAt, 30_000)) {
    return blocked('Kotasyon eski, eksik veya geçersiz.')
  }
  const mid = (contract.bid + contract.ask) / 2
  const spread = (contract.ask - contract.bid) * 100 / mid
  if (!Number.isFinite(spread) || spread > limits.maxSpreadPercent) return blocked('Alış-satış farkı limitin üzerinde.')

  if (!brokerContract(contract.symbol, contract.expiration)) return blocked('Broker sözleşme kimliği doğrulanamadı.')
  const dte = (Date.parse(contract.expiration) - Date.parse(at.slice(0, 10))) / dayMs
  if (!Number.isFinite(dte) || dte < limits.minDays || dte > limits.maxDays) return blocked('Vadeye kalan gün (DTE) politika bandı dışında.')

  let positionIntent: OptionPositionIntent
  if (side === 'buy') {
    if (hasOpenEntry) return blocked('Bu sözleşmede zaten doğrulanmamış açık giriş var; ikinci giriş hazırlanamaz.')
    positionIntent = 'buy_to_open'
  } else {
    if (!hasOpenEntry) return blocked('Doğrulanmış açık giriş olmadan çıkış hazırlanamaz.')
    positionIntent = 'sell_to_close'
  }

  const limit = roundCents(side === 'buy' ? contract.ask : contract.bid)
  if (!(limit > 0)) return blocked('Limit fiyat geçersiz.')
  const premiumUsd = roundCents(limit * 100 * qty)

  if (positionIntent === 'buy_to_open') {
    const cash = Math.min(account.cashUsd ?? 0, account.buyingPowerUsd ?? 0)
    if (!Number.isFinite(cash) || cash < premiumUsd) return blocked('Nakit veya alım gücü prim tutarını karşılamıyor.')
    const budget = limits.referenceCapitalUsd * limits.maxPositionPremiumPercent / 100
    if (premiumUsd > budget) return blocked('Prim tutarı pozisyon başına izinli bütçeyi aşıyor.')
  }

  return { at, status: 'READY', reasons: [], plan: { symbol: contract.symbol, side, positionIntent, qty, limit, premiumUsd, dte } }
}
