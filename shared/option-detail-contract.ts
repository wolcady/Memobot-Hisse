/**
 * V6-UIX-003 — Option screens: underlying, chain, IV surface, Greeks, EV distribution, contract
 * detail, virtual/PAPER separation, risk and exit (Phase 20, V6-UIX). Third task of the phase.
 *
 * Master Plan V1.1 p.39 names this task "Opsiyon ekranları"; the Notion task record's own scope
 * line spells out the card groups: "dayanak, zincir, IV surface, Greeks, EV dağılımı, sözleşme
 * detayı, sanal/PAPER ayrı, risk ve exit" (underlying, chain, IV surface, Greeks, EV distribution,
 * contract detail, virtual/PAPER separation, risk and exit). docs/v6/UXF-005-CHART-MANUAL.md's
 * `options_detail` chart group already targets this task: "underlying vs contract OHLC,
 * expiry/strike/right, multiplier, OPRA/indicative split, IV/Greeks/chain, no invented quote or
 * PAPER enable."
 *
 * This module only packages and validates those already-specified per-card views into one
 * immutable option-detail snapshot; it computes no price, Greek, IV, or EV value of its own.
 * Scope is US_OPTIONS only (the counterpart stock_detail/model_chart scope is V6-UIX-002).
 * Reuses already-accepted types rather than re-defining them: `OptionRight`/`ExerciseStyle`/
 * `OptionGreeksPerShare` from shared/option-risk-exposure.ts (V6-RSK), `UsOptionFeed` (OPRA vs
 * indicative) from shared/us-market.ts, `ReliabilityGate` from V6-UIX-002's
 * stock-detail-contract.ts, and `FieldState`/`assertNoPlaceholderForUnknownField` from
 * V6-UIX-001's control-center-contract.ts.
 *
 * Hard invariants, each traceable to the task's own scope text:
 *  - `activationEligible` is never an input field and is always `false` on the built snapshot --
 *    the concrete form of "no invented quote or PAPER enable" (same discipline as V6-EXE-001's
 *    `CandidateSignal.activationEligible: false` and V6-EXE-003's PAPER preflight, which never
 *    flips an "enabled" switch itself).
 *  - `assertUnderlyingContractConsistency`: "underlying vs contract" -- every per-card record that
 *    names an underlying must match the snapshot root's underlying symbol (the options counterpart
 *    of V6-UIX-002's `assertNoCrossSymbolMixing`).
 *  - `assertNoCrossLedgerMixing`: "sanal/PAPER ayrı" (virtual vs PAPER kept separate) -- no ledger
 *    record may be duplicated or merged across VIRTUAL_MODEL and PAPER_BROKER_VERIFIED for the same
 *    contract (the options counterpart of V6-UIX-001's `assertNoCrossEngineLedgerMixing`).
 *  - `assertNoPlaceholderForUnknownField` (reused): a field whose state is not
 *    AVAILABLE/EMPTY/DEMO carries null, never a fabricated quote, Greek, or EV number.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation, no broker/provider call. No new repository dependency.
 */

import { type RiskBudgetEngine } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'
import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'
import type { ReliabilityGate } from './stock-detail-contract.ts'
import type { OptionRight, ExerciseStyle, OptionGreeksPerShare } from './option-risk-exposure.ts'
import type { UsOptionFeed } from './us-market.ts'

export { type FieldState, type ReliabilityGate, type OptionRight, type ExerciseStyle, type OptionGreeksPerShare, type UsOptionFeed }

/** UXF-005 routes options_detail (this task) for US options only; BIST/US_EQUITY is V6-UIX-002. */
export type OptionDetailEngine = Extract<RiskBudgetEngine, 'US_OPTIONS'>

function assertState(state: unknown, label: string): void {
  const validStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']
  if (typeof state !== 'string' || !validStates.includes(state as FieldState)) throw new Error(`invalid ${label} state`)
}

function assertRight(right: unknown, label: string): void {
  if (right !== 'CALL' && right !== 'PUT') throw new Error(`invalid ${label} right`)
}

function assertFeed(feed: unknown, label: string): void {
  if (feed !== 'opra' && feed !== 'indicative') throw new Error(`invalid ${label} feed`)
}

export interface UnderlyingView {
  state: FieldState
  instrumentId: string
  source: string | null
  currency: string | null
  asOf: string | null
  lastPrice: number | null
}

export interface ContractDetailView {
  state: FieldState
  underlying: string
  contractId: string
  right: OptionRight
  expiry: string | null
  strike: number | null
  multiplier: number | null
  exerciseStyle: ExerciseStyle | null
  feed: UsOptionFeed
  bid: number | null
  ask: number | null
  quoteAt: string | null
}

export interface ChainEntryView {
  state: FieldState
  underlying: string
  contractId: string
  right: OptionRight
  expiry: string | null
  strike: number | null
  feed: UsOptionFeed
  bid: number | null
  ask: number | null
  impliedVolatility: number | null
}

export interface IvSurfacePointView {
  state: FieldState
  underlying: string
  expiry: string | null
  strike: number | null
  impliedVolatility: number | null
}

export interface GreeksView {
  state: FieldState
  underlying: string
  contractId: string
  greeksAt: string | null
  /** Null unless state is AVAILABLE/DEMO -- never a fabricated Greek. */
  greeks: OptionGreeksPerShare | null
}

export interface EvDistributionBin {
  bucket: string
  probability: number | null
  evUsd: number | null
}

export interface EvDistributionView {
  state: FieldState
  underlying: string
  contractId: string
  bins: EvDistributionBin[]
  sampleSize: number | null
  reliabilityGate: ReliabilityGate
}

/** "sanal/PAPER ayrı": options are never a user-confirmed manual ledger (that is BIST-only, V6-UIX-001). */
export type OptionLedgerType = 'VIRTUAL_MODEL' | 'PAPER_BROKER_VERIFIED'

export interface OptionLedgerView {
  state: FieldState
  underlying: string
  contractId: string
  ledgerType: OptionLedgerType
  tradeDataClass: TradeDataClass
  quantity: number | null
  markPremiumUsdPerShare: number | null
}

export interface OptionRiskView {
  state: FieldState
  underlying: string
  regimeLabel: string | null
  maxLossUsd: number | null
  correlatedPremiumUsd: number | null
  vetoActive: boolean | null
  vetoReason: string | null
}

export interface OptionExitView {
  state: FieldState
  underlying: string
  contractId: string
  plannedStopLossUsd: number | null
  dteRemaining: number | null
  exitPolicy: string | null
  invalidation: string | null
}

export interface OptionDetailSnapshot {
  generatedAt: string
  underlying: UnderlyingView
  engine: OptionDetailEngine
  tradeDataClass: TradeDataClass
  contract: ContractDetailView
  chain: ChainEntryView[]
  ivSurface: IvSurfacePointView[]
  greeks: GreeksView
  evDistribution: EvDistributionView
  ledger: OptionLedgerView[]
  risk: OptionRiskView
  exit: OptionExitView
  /** Always false. Never a caller-supplied field: this contract never flips an activation switch. */
  activationEligible: false
}

export type OptionDetailSnapshotInput = Omit<OptionDetailSnapshot, 'generatedAt' | 'activationEligible'> & { generatedAt: string }

/**
 * "Underlying vs contract": every per-card record naming an underlying must match the snapshot
 * root's own underlying symbol. The options counterpart of V6-UIX-002's cross-symbol guard.
 */
export function assertUnderlyingContractConsistency(rootUnderlying: string, records: Array<{ underlying: string }>): void {
  if (typeof rootUnderlying !== 'string' || rootUnderlying.length === 0) throw new Error('invalid underlying')
  for (const r of records) {
    if (r.underlying !== rootUnderlying) throw new Error(`underlying mismatch: expected ${rootUnderlying}, got ${r.underlying}`)
  }
}

/**
 * "Sanal/PAPER ayrı" (virtual vs PAPER kept separate): no ledger record may be duplicated or
 * merged across ledger types for the same contract -- the options counterpart of V6-UIX-001's
 * `assertNoCrossEngineLedgerMixing`.
 */
export function assertNoCrossLedgerMixing(ledger: OptionLedgerView[]): void {
  const seen = new Set<string>()
  for (const r of ledger) {
    const key = `${r.contractId}:${r.ledgerType}`
    if (seen.has(key)) throw new Error(`cross-ledger mixing: duplicate ledger record for ${key}`)
    seen.add(key)
  }
}

function validateUnderlying(v: UnderlyingView): void {
  assertState(v.state, 'underlying')
  if (typeof v.instrumentId !== 'string' || v.instrumentId.length === 0) throw new Error('invalid underlying.instrumentId')
  assertNoPlaceholderForUnknownField('underlying', v.state, [v.lastPrice, v.currency])
}

function validateContractDetail(v: ContractDetailView): void {
  assertState(v.state, 'contract')
  assertRight(v.right, 'contract')
  assertFeed(v.feed, 'contract')
  assertNoPlaceholderForUnknownField('contract', v.state, [v.strike, v.multiplier, v.bid, v.ask, v.quoteAt, v.exerciseStyle, v.expiry])
}

function validateChainEntry(v: ChainEntryView): void {
  assertState(v.state, 'chain')
  assertRight(v.right, 'chain')
  assertFeed(v.feed, 'chain')
  assertNoPlaceholderForUnknownField('chain', v.state, [v.strike, v.bid, v.ask, v.impliedVolatility, v.expiry])
}

function validateIvPoint(v: IvSurfacePointView): void {
  assertState(v.state, 'ivSurface')
  assertNoPlaceholderForUnknownField('ivSurface', v.state, [v.strike, v.impliedVolatility, v.expiry])
}

function validateGreeks(v: GreeksView): void {
  assertState(v.state, 'greeks')
  const allowsValue = v.state === 'AVAILABLE' || v.state === 'EMPTY' || v.state === 'DEMO'
  if (!allowsValue) {
    if (v.greeks !== null || v.greeksAt !== null) throw new Error('placeholder violation: greeks state is not AVAILABLE/EMPTY/DEMO but carries a value')
  }
  if (v.state === 'AVAILABLE' && v.greeks === null) throw new Error('greeks: AVAILABLE state requires a greeks object')
  if (v.greeks !== null) {
    for (const k of ['delta', 'gamma', 'thetaUsdPerSharePerDay', 'vegaUsdPerSharePerVolatility'] as const) {
      if (typeof v.greeks[k] !== 'number' || !Number.isFinite(v.greeks[k])) throw new Error(`invalid greeks.${k}`)
    }
  }
}

function validateEvDistribution(v: EvDistributionView): void {
  assertState(v.state, 'evDistribution')
  const validGates: readonly ReliabilityGate[] = ['PASS', 'FAIL', 'UNKNOWN']
  if (!validGates.includes(v.reliabilityGate)) throw new Error('invalid evDistribution.reliabilityGate')
  if (!Array.isArray(v.bins)) throw new Error('invalid evDistribution.bins')
  for (const b of v.bins) {
    if (typeof b.bucket !== 'string' || b.bucket.length === 0) throw new Error('invalid evDistribution bin.bucket')
  }
  assertNoPlaceholderForUnknownField('evDistribution', v.state, [v.sampleSize])
}

function validateLedger(v: OptionLedgerView): void {
  assertState(v.state, 'ledger')
  const validLedgers: readonly OptionLedgerType[] = ['VIRTUAL_MODEL', 'PAPER_BROKER_VERIFIED']
  if (!validLedgers.includes(v.ledgerType)) throw new Error('invalid ledger.ledgerType')
  assertNoPlaceholderForUnknownField('ledger', v.state, [v.quantity, v.markPremiumUsdPerShare])
}

function validateRisk(v: OptionRiskView): void {
  assertState(v.state, 'risk')
  assertNoPlaceholderForUnknownField('risk', v.state, [v.regimeLabel, v.maxLossUsd, v.correlatedPremiumUsd, v.vetoActive, v.vetoReason])
}

function validateExit(v: OptionExitView): void {
  assertState(v.state, 'exit')
  assertNoPlaceholderForUnknownField('exit', v.state, [v.plannedStopLossUsd, v.dteRemaining, v.exitPolicy, v.invalidation])
}

/**
 * Packages the eight option-screen card groups (underlying, contract detail, chain, IV surface,
 * Greeks, EV distribution, virtual/PAPER ledger, risk, exit) into one immutable option-detail
 * snapshot. Pure validation and packaging only -- never computes a price, Greek, IV, or EV value
 * itself. Throws on the first structural, cross-underlying, or cross-ledger violation.
 * `activationEligible` is always returned `false`.
 */
export function buildOptionDetailSnapshot(input: OptionDetailSnapshotInput): OptionDetailSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (input.engine !== 'US_OPTIONS') throw new Error('invalid engine')
  if (!Array.isArray(input.chain)) throw new Error('invalid chain')
  if (!Array.isArray(input.ivSurface)) throw new Error('invalid ivSurface')
  if (!Array.isArray(input.ledger)) throw new Error('invalid ledger')

  validateUnderlying(input.underlying)
  validateContractDetail(input.contract)
  input.chain.forEach(validateChainEntry)
  input.ivSurface.forEach(validateIvPoint)
  validateGreeks(input.greeks)
  validateEvDistribution(input.evDistribution)
  input.ledger.forEach(validateLedger)
  validateRisk(input.risk)
  validateExit(input.exit)

  assertUnderlyingContractConsistency(input.underlying.instrumentId, [
    input.contract,
    ...input.chain,
    ...input.ivSurface,
    input.greeks,
    input.evDistribution,
    ...input.ledger,
    input.risk,
    input.exit,
  ])
  assertNoCrossLedgerMixing(input.ledger)

  return {
    generatedAt: input.generatedAt,
    underlying: { ...input.underlying },
    engine: input.engine,
    tradeDataClass: input.tradeDataClass,
    contract: { ...input.contract },
    chain: input.chain.map(c => ({ ...c })),
    ivSurface: input.ivSurface.map(p => ({ ...p })),
    greeks: { ...input.greeks, greeks: input.greeks.greeks === null ? null : { ...input.greeks.greeks } },
    evDistribution: { ...input.evDistribution, bins: input.evDistribution.bins.map(b => ({ ...b })) },
    ledger: input.ledger.map(l => ({ ...l })),
    risk: { ...input.risk },
    exit: { ...input.exit },
    activationEligible: false,
  }
}
