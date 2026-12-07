import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import type { Bar, Frames } from './data.ts'
import { check, evaluate, unavailable } from './rules.ts'
import type { RuleEvaluation } from './rules.ts'

type Profile = 'intraday' | 'hourly' | 'daily' | 'weekly'
type Candle = [string, number, number, number, number, number | null]
type Scalar = string | number | boolean | null
export interface EmaV2BatchInput {
  view: 'ema-v2'
  asOf: string
  profile: Profile
  higherProfile: Profile
  series: Record<string, { main: Candle[]; higher: Candle[] }>
}

export interface EmaV2Summary extends Record<string, Scalar | undefined> {
  status: 'OK' | 'NO_CLOSED_BAR'
  bar_close_time?: string | null
  ready?: boolean
  signal: 'BUY' | 'SELL' | 'NONE'
  veto_reason?: string
  final_score: number
  grade?: string
  action: string
  stop_loss_price?: number | null
  exit_long?: boolean
  exit_short?: boolean
}

export const emaV2History = 260
export const emaV2EvidenceVersion = 'ema-trend-breakout-v2'
const profiles: Record<AnalysisFrame, Profile> = {
  '15m': 'intraday', '30m': 'hourly', '1h': 'hourly', '4h': 'hourly', '1d': 'daily', '1w': 'weekly',
}
const upperFrames: Partial<Record<AnalysisFrame, AnalysisFrame>> = { '15m': '1h', '1h': '1d', '4h': '1d', '1d': '1w' }
const slowPeriods: Record<Profile, number> = { intraday: 21, hourly: 50, daily: 200, weekly: 50 }
export const emaV2Minimum = (frame: AnalysisFrame) => Math.max(200, slowPeriods[profiles[frame]] + 5)
export const emaV2Parameters = (frame: AnalysisFrame) => ({
  hızlıEMA: { intraday: 9, hourly: 20, daily: 50, weekly: 20 }[profiles[frame]],
  yavaşEMA: slowPeriods[profiles[frame]], ATR: 14, ADX: 14, RSI: 14, RVOL: 20,
  makroEMA: 200, stopATR: 1.5, genişStopATR: 2.5, tamRiskPuan: 80, yarımRiskPuan: 60,
})

export function emaV2Higher(frames: Frames, frame: AnalysisFrame): { frame: AnalysisFrame; bars: Bar[] } | undefined {
  const higher = upperFrames[frame]
  const end = frames[frame].bars.at(-1)?.end
  if (!higher || !end || frames[higher].failure) return
  const bars = frames[higher].bars.filter(bar => bar.end <= end)
  if (bars.length > slowPeriods[profiles[higher]]) return { frame: higher, bars }
}

const candle = ({ end, open, high, low, close, volume }: Bar): Candle => [end, open, high, low, close, volume]
const metrics = {
  ema_fast: 'Hızlı EMA', ema_slow: 'Yavaş EMA', ema_slow_slope: 'Yavaş EMA eğimi (ATR)',
  ema_spread: 'EMA açıklığı (ATR)', ema_spread_expanding: 'EMA açıklığı genişliyor',
  atr: 'ATR', adx: 'ADX', rsi: 'RSI', rvol: 'RVOL', ema_200: 'Makro EMA', htf_trend: 'Gecikmeli üst mum yönü',
  volume_mode: 'Hacim kullanıldı', signal: 'Tetik', ema_score: 'EMA puanı', adx_score: 'ADX puanı',
  rsi_score: 'RSI puanı', rvol_score: 'RVOL puanı', structure_score: 'Yapısal puan',
  raw_score: 'Ham puan', penalty: 'Uyumsuzluk cezası', final_score: 'Nihai puan',
  grade: 'Derece', action: 'Aksiyon', risk_multiplier: 'Risk çarpanı', veto_reason: 'Veto',
  stop_distance_atr: 'Stop uzaklığı (ATR)', exit_long: 'Long çıkışı', exit_short: 'Short çıkışı',
}
const indicatorValue = (value: Scalar | undefined) => typeof value === 'boolean' ? (value ? 'Evet' : 'Hayır') : value ?? null

export const emaV2Unavailable = () => unavailable('EMA V2 puanlama motoru sonuç döndürmedi.')

function toRule(summary: EmaV2Summary | undefined, bar: Bar, holding: boolean): RuleEvaluation {
  if (!summary || summary.status !== 'OK' || Date.parse(summary.bar_close_time ?? '') !== Date.parse(bar.end)) return emaV2Unavailable()
  if (!summary.ready && !(holding && summary.exit_long)) return unavailable('Son kapanışta EMA V2 göstergeleri için geçerli geçmiş yok.')
  const flip = summary.signal !== 'NONE'
  const accepted = flip && (summary.action === 'EXECUTE_FULL' || summary.action === 'EXECUTE_HALF_OR_PULLBACK')
  const exit = holding && summary.exit_long
  const side = exit ? 'down' : accepted && summary.signal === 'SELL' ? 'down' :
    accepted && summary.signal === 'BUY' && !holding ? 'up' : undefined
  const details = exit ? 'Kapanış yavaş EMA altına indi veya hızlı EMA yavaş EMA’yı aşağı kesti.' :
    !flip ? 'Son kapanışta EMA V2 kırılımı yok.' :
    summary.veto_reason ? `EMA V2 dönüşü veto edildi (${summary.veto_reason}).` :
    `EMA V2 ${summary.signal === 'BUY' ? 'AL' : 'SAT'} · ${summary.final_score}/100 · ${summary.grade}.`
  const stop = summary.stop_loss_price ?? undefined
  return evaluate(Object.fromEntries(Object.entries(metrics).map(([key, label]) => [label, indicatorValue(summary[key])])), [
    check('EMA kırılımı ve yapısal teyit', flip),
    check('En az 60 puan ve veto yok', accepted),
    check('Açık long için ters kesişim', Boolean(exit)),
  ], details, side, stop === undefined || exit ? undefined :
    { stop, invalidation: stop, ...(side === 'up' && { entry: bar.close }) })
}

export async function evaluateEmaV2Batch(worker: BorsapyWorker, inputs: ReadonlyMap<string, Frames>,
  asOf: string, frame: AnalysisFrame, holding = false, signal?: AbortSignal) {
  const reports = new Map<string, RuleEvaluation>()
  const series: EmaV2BatchInput['series'] = {}
  for (const [symbol, frames] of inputs) {
    const main = frames[frame]
    if (main.failure || main.bars.length < emaV2Minimum(frame)) {
      reports.set(symbol, unavailable(main.failure ?? `EMA V2 için en az ${emaV2Minimum(frame)} kapanmış mum gerekiyor.`))
    } else {
      series[symbol] = { main: main.bars.map(candle), higher: emaV2Higher(frames, frame)?.bars.map(candle) ?? [] }
    }
  }
  if (Object.keys(series).length) {
    const higher = upperFrames[frame]
    const output = await worker({ view: 'ema-v2', asOf, profile: profiles[frame], higherProfile: higher ? profiles[higher] : 'weekly', series }, signal)
    signal?.throwIfAborted()
    if (output.status === 'READY') {
      for (const symbol of Object.keys(series)) {
        reports.set(symbol, toRule(output.emaV2?.[symbol], inputs.get(symbol)![frame].bars.at(-1)!, holding))
      }
    }
  }
  return reports
}

