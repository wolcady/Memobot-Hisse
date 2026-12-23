/**
 * V6-ORC-001 — Independent per-engine score/EV/regime/strategy-weight envelope (Phase 19, V6-ORC).
 *
 * Master Plan V1.1 p.38 (and the task-register acceptance text): "BIST, ABD hisse, opsiyon ayrı
 * skor/EV/rejim/strateji ağırlıkları; ortak kod yalnız tip, kaynak, risk sözleşmesi ve telemetry."
 * ("BIST, US equity, option separate score/EV/regime/strategy weights; shared code only type,
 * source, risk contract and telemetry.") The phase acceptance is "Veto önceliği ve deterministik
 * fallback; veri karışımı ve double counting 0" (veto priority and deterministic fallback; zero
 * data mixing and zero double counting).
 *
 * This module does NOT compute a score, EV, regime or strategy weight for any engine. Each engine
 * keeps its own, completely independent scoring logic — BIST scan scoring (server/monitor /
 * server/bist), US equity decisioning (server/us/decision-v2.ts), option scoring
 * (server/us/option-score.ts) and whatever ORC-002's ensemble later adds on top — with no shared
 * scoring or weighting code between them. Sharing that logic would be exactly the "veri karışımı"
 * (data mixing) the phase acceptance forbids. What IS shared, and all that is shared here, is:
 *
 *  - a common *type* for packaging one engine's already-computed output (EngineScoreEnvelope)
 *  - the existing trade-data classification (trade-data-privacy.ts TradeDataClass) as the common
 *    *source* field, so an envelope's provenance is always expressed the same way EXE-006 already
 *    established for order/fill data
 *  - the existing risk-budget engine identifier (risk-budget.ts RiskBudgetEngine) as the common
 *    engine identity, so this contract and the risk/budget layer can never name a different set of
 *    engines
 *  - a small *telemetry* summary shape for cross-engine observability (ORC-006's decision trail
 *    feeds on this)
 *
 * `buildEngineScoreEnvelope` is a pure packaging/validation function: it rejects a malformed or
 * incomplete payload but never invents or derives a score, EV, regime or strategy weight — those
 * values are supplied by the caller from that engine's own module. `assertNoCrossEngineMixing` is
 * the concrete, testable mechanism behind "double counting 0": it rejects a duplicate
 * (engine, instrumentId, computedAt) tuple, which can only mean the same computation was counted
 * twice, while leaving independent same-instrument envelopes from genuinely different engines
 * untouched. Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no
 * risk-gate change, no activation — ORC-003 is where a veto/EV decision actually consumes this.
 */

import { riskBudgetEngines } from './risk-budget.ts'
import type { RiskBudgetEngine } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'

export type EngineId = RiskBudgetEngine // 'BIST' | 'US_EQUITY' | 'US_OPTIONS'

const VALID_DATA_CLASSES: readonly TradeDataClass[] = ['SIMULATED', 'INDICATIVE', 'PAPER', 'REAL', 'UNKNOWN']

function isValidEngine(x: unknown): x is EngineId {
  return typeof x === 'string' && (riskBudgetEngines as readonly string[]).includes(x)
}

export interface EngineStrategyWeight {
  strategyId: string
  /** Engine-defined units (e.g. a normalized [0,1] share, or raw ensemble weight); not normalized across engines. */
  weight: number
}

export interface EngineScoreEnvelope {
  engine: EngineId
  instrumentId: string
  /** ISO-8601 timestamp the engine computed this score at (not when it is packaged). */
  computedAt: string
  score: number
  /** Cost-adjusted expected value in the engine's own units; engine-defined, never normalized or compared across engines by this module. */
  ev: number
  /**
   * Engine-owned regime label. Intentionally a free string, not a shared enum: each engine's
   * regime taxonomy is its own (BIST technical/price-zone regime, US factor/market regime, option
   * IV regime, ...) and forcing one shared enum here would itself be the kind of cross-engine
   * coupling the phase acceptance forbids.
   */
  regimeLabel: string
  strategyWeights: EngineStrategyWeight[]
  dataClass: TradeDataClass
  /** The exact commit/model SHA that produced this score, for ORC-006's audit replay; null if not tracked. */
  modelSha: string | null
}

export interface EngineTelemetrySummary {
  engine: EngineId
  envelopeCount: number
  dataClasses: TradeDataClass[]
  latestComputedAt: string | null
}

export interface EngineScoreEnvelopeInput {
  engine: EngineId
  instrumentId: string
  computedAt: string
  score: number
  ev: number
  regimeLabel: string
  strategyWeights: EngineStrategyWeight[]
  dataClass: TradeDataClass
  modelSha?: string | null
}

/**
 * Packages one engine's already-computed score/EV/regime/strategy-weight output into the shared
 * envelope type. Pure validation only — never computes a score, EV, regime or weight itself, and
 * never reads the engine's own data; the caller owns that entirely.
 */
export function buildEngineScoreEnvelope(input: EngineScoreEnvelopeInput): EngineScoreEnvelope {
  if (!isValidEngine(input.engine)) throw new Error('invalid engine id')
  if (typeof input.instrumentId !== 'string' || input.instrumentId.trim().length === 0) {
    throw new Error('invalid instrumentId')
  }
  if (typeof input.computedAt !== 'string' || Number.isNaN(Date.parse(input.computedAt))) {
    throw new Error('invalid computedAt')
  }
  if (!Number.isFinite(input.score)) throw new Error('invalid score')
  if (!Number.isFinite(input.ev)) throw new Error('invalid ev')
  if (typeof input.regimeLabel !== 'string' || input.regimeLabel.trim().length === 0) {
    throw new Error('invalid regimeLabel')
  }
  if (!Array.isArray(input.strategyWeights)) throw new Error('invalid strategyWeights')
  for (const w of input.strategyWeights) {
    if (typeof w.strategyId !== 'string' || w.strategyId.trim().length === 0) throw new Error('invalid strategyId')
    if (!Number.isFinite(w.weight)) throw new Error('invalid strategy weight')
  }
  if (!VALID_DATA_CLASSES.includes(input.dataClass)) throw new Error('invalid dataClass')
  if (input.modelSha !== undefined && input.modelSha !== null && typeof input.modelSha !== 'string') {
    throw new Error('invalid modelSha')
  }
  return {
    engine: input.engine,
    instrumentId: input.instrumentId,
    computedAt: input.computedAt,
    score: input.score,
    ev: input.ev,
    regimeLabel: input.regimeLabel,
    strategyWeights: input.strategyWeights.map(w => ({ strategyId: w.strategyId, weight: w.weight })),
    dataClass: input.dataClass,
    modelSha: input.modelSha ?? null,
  }
}

/**
 * Rejects any set of envelopes containing a duplicate (engine, instrumentId, computedAt) tuple —
 * the concrete double-counting failure mode this contract exists to prevent. Independent
 * same-instrument envelopes from *different* engines (e.g. a BIST score and an unrelated
 * US_OPTIONS score that happen to share a ticker string) are fine and left untouched; this only
 * rejects an exact duplicate entry, which can only mean the same computation was packaged twice.
 */
export function assertNoCrossEngineMixing(envelopes: readonly EngineScoreEnvelope[]): void {
  const seen = new Set<string>()
  for (const e of envelopes) {
    const key = `${e.engine}:${e.instrumentId}:${e.computedAt}`
    if (seen.has(key)) throw new Error(`duplicate envelope detected (double counting): ${key}`)
    seen.add(key)
  }
}

/**
 * Builds a per-engine telemetry summary (ORC-006's decision trail consumes this). Every envelope
 * passed in must already belong to the given engine — this function never silently filters out or
 * merges a foreign-engine envelope; a mixed-engine input is a caller bug and throws.
 */
export function summarizeEngineTelemetry(engine: EngineId, envelopes: readonly EngineScoreEnvelope[]): EngineTelemetrySummary {
  for (const e of envelopes) {
    if (e.engine !== engine) throw new Error('summarizeEngineTelemetry received an envelope for a different engine')
  }
  let latest: string | null = null
  for (const e of envelopes) {
    if (latest === null || e.computedAt > latest) latest = e.computedAt
  }
  return {
    engine,
    envelopeCount: envelopes.length,
    dataClasses: Array.from(new Set(envelopes.map(e => e.dataClass))),
    latestComputedAt: latest,
  }
}
