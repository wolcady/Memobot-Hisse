import type { StrategyCondition, StrategySelection, TechnicalLevels } from '../../shared/strategy.ts'
import type { Bar } from './data.ts'
import { crossedDown, crossedUp } from './indicators.ts'
import type { RuleSettings } from './settings.ts'

export type Side = 'up' | 'down'
export interface Range {
  low: number
  high: number
}
export interface Zone extends Range {
  side: Side
  formed: number
}

export interface RuleEvaluation {
  side?: Side
  indicators: Record<string, string | number | null>
  conditions: StrategyCondition[]
  levels?: TechnicalLevels
  explanation: string
  failure?: string
}

export interface RuleInput {
  bars: Bar[]
  higher: Bar[]
  selection: StrategySelection
  settings?: RuleSettings
  supertrend?: RuleEvaluation
}

export type Rule = (context: RuleInput) => RuleEvaluation
export const sides: Side[] = ['up', 'down']
export const check = (label: string, passed: boolean): StrategyCondition => ({ label, passed })
export const body = (bar: Bar) => Math.abs(bar.close - bar.open)
export const directional = (bar: Bar, side: Side) => side === 'up' ? bar.close > bar.open : bar.close < bar.open
export const intersects = (bar: Range, zone: Range) => bar.low <= zone.high && bar.high >= zone.low
export const midpoint = (zone: Range) => (zone.low + zone.high) / 2
export const beyond = (value: number, level: number, side: Side) => side === 'up' ? value > level : value < level
export const zoneFar = (zone: Zone) => zone.side === 'up' ? zone.low : zone.high
export const zoneNear = (zone: Zone) => zone.side === 'up' ? zone.high : zone.low
export const signed = (value: number, side: Side) => side === 'up' ? value : -value
export const stopBeyond = (level: number, buffer: number, side: Side) => level - signed(buffer, side)
export const atExtreme = (bar: Bar, side: Side) => bar.high > bar.low &&
  (side === 'up' ? bar.high - bar.close : bar.close - bar.low) <= (bar.high - bar.low) * 0.25

export function crosses(previous: number, current: number, level: number, side: Side) {
  return side === 'up' ? crossedUp(previous, current, level, level) : crossedDown(previous, current, level, level)
}

export function trendMatches(fast: number | null | undefined, slow: number | null | undefined, side: Side) {
  return fast != null && slow != null && beyond(fast, slow, side)
}

export function evaluate(
  indicators: RuleEvaluation['indicators'], conditions: StrategyCondition[], explanation: string,
  side?: Side, levels?: TechnicalLevels,
): RuleEvaluation {
  if (side === 'up' && levels?.stop !== undefined &&
    (!Number.isFinite(levels.stop) || levels.stop <= 0 || (levels.entry !== undefined && levels.stop >= levels.entry))) {
    return { indicators, conditions: [...conditions, check('Hesaplanan stop pozitif ve girişin altında', false)],
      explanation: 'Hesaplanan stop fiyatı geçerli aralıkta olmadığı için giriş teyit edilmedi.' }
  }
  const filtered = levels && Object.fromEntries(Object.entries(levels).filter(([, value]) =>
    typeof value !== 'number' || (Number.isFinite(value) && value > 0)))
  return { indicators, conditions, explanation, side, levels: filtered }
}

export function unavailable(reason: string): RuleEvaluation {
  return { indicators: {}, conditions: [], explanation: reason, failure: reason }
}

export function candidateLevels(bar: Bar, zone: Zone, stop: number, multiple?: number): TechnicalLevels {
  return zone.side === 'up' ? {
    entry: bar.close, invalidation: zone.low, stop,
    ...(multiple && stop > 0 && bar.close > stop ? { target: bar.close + (bar.close - stop) * multiple } : {}),
  } : { invalidation: zone.high }
}

export function gapAt(bars: Bar[], i: number): Zone | undefined {
  if (i < 2) return undefined
  const first = bars[i - 2]
  const last = bars[i]
  if (first.high < last.low) return { low: first.high, high: last.low, side: 'up', formed: i }
  if (first.low > last.high) return { low: last.high, high: first.low, side: 'down', formed: i }
}

export function lastOpposite(bars: Bar[], until: number, from: number, side: Side) {
  const opposite = side === 'up' ? 'down' : 'up'
  for (let i = until - 1; i >= Math.max(0, from); i--) {
    if (directional(bars[i], opposite)) return bars[i]
  }
}

export function selectSide(up: boolean, down: boolean): Side | undefined {
  return up === down ? undefined : up ? 'up' : 'down'
}
