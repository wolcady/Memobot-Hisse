import { createHash } from 'node:crypto'
import type {
  UsOptionContract, UsOptionGreeksEvidence, UsOptionVolatilityEvidence, UsOptionLiquidityEvidence, UsOptionScoreEvidence, UsOptionDecision, UsOptionDirectionEvidence, UsOptionFeed, UsOptionModel, UsOptionRecommendation, UsOptionSettings, UsScanReport, UsTechnicalSignal, UsOptionStrategyId,
} from '../../shared/us-market.ts'

import { optionSetupDirection } from './option-setups.ts'
import { gateOptionMarket } from './option-market.ts'
import { parseOptionRisk } from './option-risk.ts'
import { parseOptionExit,exitPolicyKey,newOptionExitPlan,decideOptionExit } from './option-exit.ts'

const dayMs = 86_400_000
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const strategyVersion = 'option-cohort-v8'
type Side = UsOptionContract['side']
type Record = UsOptionRecommendation
type Quote = { at: string; bid: number; ask: number }
type ScanRow = UsScanReport['results'][number]
type Direction = { side: Side; signal: Pick<UsTechnicalSignal,'version'|'reason'> & { strategy: UsTechnicalSignal['strategy'] | UsOptionStrategyId }; price: number; invalidation: number; evidence: UsOptionDirectionEvidence }
export const optionDirectionVersion = 'option-direction-v1'

export class UsOptionInputError extends Error {}

export function parseUsOptionSettings(input: unknown): UsOptionSettings {
  const value = input as Partial<UsOptionSettings> | null
  const ranges = [
    ['minDays', 3, 60], ['maxDays', 3, 90], ['maxSpreadPercent', 1, 30],
    ['stopPercent', 5, 80], ['targetPercent', 10, 200],
  ] as const
  if (!value || typeof value.automatic !== 'boolean' || (value.feed !== 'indicative' && value.feed !== 'opra')) {
    throw new UsOptionInputError('Geçerli opsiyon akışı ve çalışma biçimi seç.')
  }
  for (const [key, min, max] of ranges) {
    const number = value[key]
    if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
      throw new UsOptionInputError('Vade, spread veya sanal risk ayarı desteklenen aralığın dışında.')
    }
  }
  const { minDays, maxDays, maxSpreadPercent, stopPercent, targetPercent } = value as UsOptionSettings
  if (minDays > maxDays || targetPercent < stopPercent || stopPercent <= maxSpreadPercent) {
    throw new UsOptionInputError('Vade aralığını ve prim planını kontrol et. Stop yüzdesi spread sınırını aşmalı ve hedef stop kadar büyük olmalı.')
  }
  let risk:UsOptionSettings['risk']
  try { risk=parseOptionRisk(value.risk) } catch(error){throw new UsOptionInputError(error instanceof Error?error.message:'Risk ayarları geçersiz.')}
  let exit:NonNullable<UsOptionSettings['exit']>
  try{exit=parseOptionExit(value.exit)}catch(error){throw new UsOptionInputError(error instanceof Error?error.message:'Çıkış ayarları geçersiz.')}
  if(minDays<=exit.exitBeforeExpiryDays)throw new UsOptionInputError('Asgari giriş vadesi, vade öncesi çıkış gününden büyük olmalı.')
  return { minDays, maxDays, maxSpreadPercent, stopPercent, targetPercent, automatic: value.automatic, feed: value.feed, risk,exit }
}

export const optionWait = (reason: string): UsOptionDecision => ({ action: 'BEKLE', reason, recommendation: null })

/** Independent directional gate. A stock exit alone is never a bearish setup. */
export function optionDirectionV1(row: ScanRow | undefined, scan: UsScanReport | undefined, now: number):
  { choice: Direction; reason?: never } | { choice?: never; reason: string } {
  const stamp = Date.parse(row?.barEnd ?? '')
  const published = Date.parse(scan?.publishedAt ?? scan?.at ?? '')
  const chart = row?.chart
  if (!row || !scan || !chart || chart.length < 22 || row.reason || row.barEnd !== scan.marketBarEnd ||
    !Number.isFinite(stamp) || !Number.isFinite(published) || published < stamp || published > now ||
    now - stamp > 18 * 60_000 || now < stamp || marketDate.format(stamp) !== marketDate.format(now)) {
    return { reason: 'Güncel ve doğrulanmış en az 22 dayanak mumu yok.' }
  }
  if (row.regime === 'VERİ_EKSİK') return { reason: 'Dayanak piyasa rejimi doğrulanamadı.' }
  const bars = chart.slice(-60)
  if (bars.some((bar,i) => ![bar.open,bar.high,bar.low,bar.close,bar.volume].every(Number.isFinite) ||
    bar.low <= 0 || bar.high < Math.max(bar.open,bar.close) || bar.low > Math.min(bar.open,bar.close) ||
    bar.volume < 0 || !Number.isFinite(Date.parse(bar.at)) || !Number.isFinite(Date.parse(bar.end)) ||
    Date.parse(bar.end) - Date.parse(bar.at) !== 900_000 || Date.parse(bar.end)>stamp ||
    (i>0 && Date.parse(bar.at)<Date.parse(bars[i-1].end)))) {
    return { reason: 'Dayanak OHLCV veya mum sırası geçersiz.' }
  }
  const latest=bars.at(-1)!
  if (Date.parse(latest.end)!==stamp) return {reason:'Dayanak grafiği son doğrulanmış kapanışla eşleşmiyor.'}
  const active=row.signals.filter(signal=>signal.available===true &&
    (!signal.applicability || signal.applicability==='APPLICABLE') &&
    signal.direction!=='BEKLE' && signal.candleClosedAt===row.barEnd &&
    scan.settings.strategies.includes(signal.strategy))
  if(!active.length)return {reason:'Opsiyona uygun güncel teknik tetik yok.'}
  if(new Set(active.map(signal=>signal.direction)).size!==1)return {reason:'AL ve SAT tetikleri çelişiyor.'}
  const side:Side=active[0].direction==='AL'?'CALL':'PUT'
  const sign=side==='CALL'?1:-1
  if((side==='CALL'&&row.regime==='RİSKLİ')||(side==='PUT'&&row.regime==='ALIM_LEHİNE')){
    return {reason:'Piyasa rejimi opsiyon yönüne karşı; yeni öneri veto edildi.'}
  }
  const prior=bars.slice(-21,-1)
  if(prior.some(bar=>bar.volume<=0))return {reason:'Önceki 20 mum hacmi doğrulanamadı.'}
  const volumeRatio=latest.volume/(prior.reduce((sum,bar)=>sum+bar.volume,0)/20)
  if(!Number.isFinite(volumeRatio)||volumeRatio<1)return {reason:'Dayanak hacim teyidi yetersiz.'}
  const price=latest.close
  const closes=bars.map(bar=>bar.close)
  const ema=(period:number)=>{
    let value=closes.slice(0,period).reduce((sum,close)=>sum+close,0)/period
    for(const close of closes.slice(period))value+=(close-value)*2/(period+1)
    return value
  }
  const ema8=ema(8),ema21=ema(21)
  const momentum3Percent=(price/closes[closes.length-4]-1)*100
  const previous5=bars.slice(-6,-1)
  const breakout=side==='CALL'?price>Math.max(...previous5.map(bar=>bar.high)):price<Math.min(...previous5.map(bar=>bar.low))
  const trend=sign*(price-ema8)>0&&sign*(ema8-ema21)>0
  if(sign*(price-latest.open)<=0||sign*momentum3Percent<=0||(!trend&&!breakout)){
    return {reason:'Bağımsız yön teyidi yok: kapanış, momentum ve trend/kırılım aynı yönde olmalı.'}
  }
  // No invented target: use recorded strategy levels or observed 20-bar barriers.
  // A bearish exit's long stop is ignored if it lies below the underlying.
  const valid=(value:number|null|undefined,direction:number):value is number=>
    typeof value==='number'&&Number.isFinite(value)&&value>0&&direction*(value-price)>=0.01-1e-8
  const structuralStop=side==='CALL'?row.support:row.resistance
  const structuralTarget=side==='CALL'?row.resistance:row.support
  const plans=active.flatMap(signal=>{
    const stop=[signal.stop,structuralStop].find(value=>valid(value,-sign))
    const targets=[signal.target,structuralTarget].filter(value=>valid(value,sign))
    if(stop===undefined||!targets.length)return []
    const target=side==='CALL'?Math.min(...targets):Math.max(...targets)
    const rewardRisk=Math.abs(target-price)/Math.abs(stop-price)
    return Number.isFinite(rewardRisk)&&rewardRisk>=1.5?[{signal,stop,target,rewardRisk}]:[]
  }).sort((a,b)=>b.rewardRisk-a.rewardRisk||(b.signal.score??-1)-(a.signal.score??-1)||a.signal.strategy.localeCompare(b.signal.strategy))
  const selected=plans[0]
  if(!selected)return {reason:'Dayanak yönü için geçerli stop, gözlenen hedef ve en az 1,5 kâr/risk oranı yok.'}
  const evidence:UsOptionDirectionEvidence={version:optionDirectionVersion,side,candleEnd:row.barEnd!,regime:row.regime,
    volumeRatio,ema8,ema21,momentum3Percent,confirmation:trend?'TREND':'BREAKOUT',
    strategies:[...new Set(active.map(signal=>signal.strategy))],invalidation:selected.stop,
    underlyingTarget:selected.target,underlyingRewardRisk:selected.rewardRisk}
  return {choice:{side,signal:{...selected.signal,reason:'Bağımsız '+side+' yönü: '+(trend?'trend':'kırılım')+', kapanış, momentum ve hacim teyidi.'},
    price,invalidation:selected.stop,evidence}}
}

/** Production direction uses the independent option strategy catalogue. */
export function optionDirection(row: ScanRow | undefined, scan: UsScanReport | undefined, now: number):
  { choice: Direction; reason?: never } | { choice?: never; reason: string } {
  const result=optionSetupDirection(row,scan,now)
  if (!result.choice || !row || !scan) return {reason:result.reason ?? 'Opsiyon yönü bulunamadı.'}
  const gate=gateOptionMarket(scan,row,result.choice.side,now,result.choice.evidence.primaryStrategy==='OPT_MEAN_REVERSION')
  if(gate.status==='BLOCKED')return {reason:gate.reasons.join(' ')}
  return {choice:{...result.choice,evidence:{...result.choice.evidence,marketGate:gate}}}
}

type Cohort = { feed: UsOptionFeed; side: Side; version: string; days: number; delta: number; stop: number; target: number }
function cohort(record: Record): Cohort {
  return { feed: record.optionFeed, side: record.contract.side, version: (record.directionEvidence?.version ?? 'legacy') + '+' + (record.directionEvidence?.marketGate?.contextVersion ?? 'no-market') + '+' + (record.greeksEvidence?.version??'no-greeks') + '+' + (record.volatilityEvidence?.version??'no-iv') + '+' + (record.liquidityEvidence?.version??'no-liquidity') + '+' + (record.scoreEvidence?.version??'no-score') + '+' + exitPolicyKey(record.exitPlan?.policy) + '/' + record.strategyVersion,
    days: record.days, delta: Math.abs(record.contract.delta ?? 0), stop: record.settings.stopPercent, target: record.settings.targetPercent }
}
const sameBase = (left: Cohort, right: Cohort) => left.feed === right.feed && left.side === right.side && left.stop === right.stop && left.target === right.target && left.version.split('/')[0] === right.version.split('/')[0]
const sameCohort = (left: Cohort, right: Cohort) => sameBase(left, right) && left.version === right.version &&
  (left.days <= 28) === (right.days <= 28) && (left.delta < 0.5) === (right.delta < 0.5)

function rate(rows: readonly Record[], features: Cohort) {
  const base = rows.filter(row => sameBase(cohort(row), features))
  const group = base.filter(row => sameCohort(cohort(row), features))
  const baseline = (base.filter(row => row.status === 'TARGET').length + 2) / (base.length + 4)
  const model = (group.filter(row => row.status === 'TARGET').length + 8 * baseline) / (group.length + 8)
  const returns = group.flatMap(row => row.returnPercent === null ? [] : [row.returnPercent])
  return { baseline, model, sample: group.length,
    win: returns.length ? returns.filter(value => value > 0).length / returns.length * 100 : null,
    mean: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null }
}

export function optionModel(records: readonly Record[], cutoff: string) {
  const counts = new Map<string, number>()
  for (const row of records) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  const completed = records.filter(row => counts.get(row.id) === 1 && Number.isFinite(Date.parse(row.at)) &&
    Number.isFinite(Date.parse(row.closedAt ?? '')) && Number.isFinite(Date.parse(cutoff)) && (row.status === 'TARGET' || row.status === 'STOP' || row.status === 'INVALIDATED' || row.status === 'TIME_EXIT' || row.status === 'EXPIRY_EXIT') && row.closedAt &&
    Date.parse(row.at) < Date.parse(row.closedAt) && Date.parse(row.closedAt) < Date.parse(cutoff)).sort((a, b) => a.closedAt!.localeCompare(b.closedAt!))
  let evaluated = 0
  let baseline = 0
  let score = 0
  for (const example of completed.slice(-Math.max(12, Math.floor(completed.length / 4)))) {
    const train = completed.filter(row => Date.parse(row.closedAt!) < Date.parse(example.at))
    const prediction = rate(train, cohort(example))
    if (train.length < 25 || prediction.sample < 8) continue
    const hit = Number(example.status === 'TARGET')
    baseline += (hit - prediction.baseline) ** 2
    score += (hit - prediction.model) ** 2
    evaluated++
  }
  const baselineBrier = evaluated ? baseline / evaluated : null
  const modelBrier = evaluated ? score / evaluated : null
  const active = evaluated >= 12 && baselineBrier !== null && modelBrier !== null && modelBrier + 0.005 < baselineBrier
  const model: UsOptionModel = {
    version: strategyVersion + '-' + createHash('sha256').update(JSON.stringify(completed.map(row => [row.id, row.status, row.closedAt]))).digest('hex').slice(0, 12),
    completed: completed.length, holdout: evaluated, baselineBrier, modelBrier, active,
  }
  return { model, predict: (features: Cohort) => rate(completed, features) }
}

export function optionQuoteAge(feed: UsOptionFeed) { return feed === 'opra' ? 90_000 : 20 * 60_000 }
export function optionDay(now: number, offset = 0) {
  return new Date(Date.parse(marketDate.format(now)) + offset * dayMs).toISOString().slice(0, 10)
}

export function selectOption(contracts: readonly UsOptionContract[], row: ScanRow, direction: Direction, scan: UsScanReport,
  settings: UsOptionSettings, history: readonly Record[], now: number, greekProfiles?:ReadonlyMap<string,UsOptionGreeksEvidence>, volatilityProfiles?:ReadonlyMap<string,UsOptionVolatilityEvidence>,liquidityProfiles?:ReadonlyMap<string,UsOptionLiquidityEvidence>,scoreProfiles?:ReadonlyMap<string,UsOptionScoreEvidence>): Record | null {
  const pickedAt = new Date(now).toISOString()
  const today = optionDay(now)
  const fitted = optionModel(history, pickedAt)
  const eligible = contracts.flatMap(contract => {
    const greek=greekProfiles?.get(contract.symbol)
    if(greekProfiles&&!greek)return []
    const volatility=volatilityProfiles?.get(contract.symbol)
    if(volatilityProfiles&&!volatility)return []
    const liquidity=liquidityProfiles?.get(contract.symbol)
    if(liquidityProfiles&&!liquidity)return []
    const score=scoreProfiles?.get(contract.symbol)
    if(scoreProfiles&&(!score||score.status!=='QUALIFIED'||score.total===null||!Number.isFinite(score.total)||score.total<score.threshold))return []
    const { bid, ask, delta, quoteAt } = contract
    const time = Date.parse(quoteAt ?? '')
    const days = (Date.parse(contract.expiration) - Date.parse(today)) / dayMs
    if (contract.side !== direction.side || !Number.isFinite(days) || days < settings.minDays || days > settings.maxDays ||
      bid === null || ask === null || !Number.isFinite(bid) || !Number.isFinite(ask) || !(bid > 0 && ask >= bid) || !Number.isFinite(time) || time > now || time < Date.parse(row.barEnd ?? '') ||
      now - time > optionQuoteAge(settings.feed) || optionDay(time) !== today || delta === null || !Number.isFinite(delta) ||
      !Number.isFinite(contract.strike) || contract.strike <= 0 ||
      (contract.side === 'CALL' ? delta <= 0 : delta >= 0) || Math.abs(delta) < 0.25 || Math.abs(delta) > 0.75) return []
    const spread = (ask - bid) / ((ask + bid) / 2) * 100
    const stop = Number((ask * (1 - settings.stopPercent / 100)).toFixed(4))
    const target = Number((ask * (1 + settings.targetPercent / 100)).toFixed(4))
    if (spread > settings.maxSpreadPercent || !(stop > 0 && stop < bid && target > ask)) return []
    const statistics = fitted.predict({ feed: settings.feed, side: contract.side, days, version: direction.evidence.version + '+' + (direction.evidence.marketGate?.contextVersion ?? 'no-market') + '+' + (greek?.version??'no-greeks') + '+' + (volatility?.version??'no-iv') + '+' + (liquidity?.version??'no-liquidity') + '+' + (score?.version??'no-score') + '+' + exitPolicyKey(settings.exit) + '/' + direction.signal.version,
      delta: Math.abs(delta), stop: settings.stopPercent, target: settings.targetPercent })
    const adjustment = fitted.model.active && statistics.sample >= 8 ? (statistics.model - statistics.baseline) * 0.4 : 0
    const quality = -(spread / 100) - Math.abs(Math.abs(delta) - 0.5) * 0.7 - (greek?.selectionPenalty??0) - (volatility?.selectionPenalty??0) - (liquidity?.selectionPenalty??0) + adjustment
    return [{ contract, days, spread, stop, target, entry: ask, statistics, quality,greek,volatility,liquidity,score }]
  }).sort((a, b) => scoreProfiles ? (b.score!.total!-a.score!.total! || a.spread-b.spread || Math.abs(a.days-30)-Math.abs(b.days-30) || a.contract.symbol.localeCompare(b.contract.symbol)) : (b.quality - a.quality || a.days - b.days || a.contract.symbol.localeCompare(b.contract.symbol)))
  const top = eligible[0]
  if (!top || !row.barEnd) return null
  return {
    id: 'uso-' + createHash('sha256').update([row.symbol, row.barEnd, direction.side, settings.feed].join('|')).digest('hex').slice(0, 32),
    symbol: row.symbol, exchange: row.exchange, scanId: scan.id, strategy: direction.signal.strategy,
    strategyVersion: direction.signal.version, directionEvidence:direction.evidence, greeksEvidence:top.greek, volatilityEvidence:top.volatility, liquidityEvidence:top.liquidity, scoreEvidence:top.score, at: pickedAt, signalAt: row.barEnd, stockFeed: scan.settings.feed,
    optionFeed: settings.feed, contract: top.contract, days: top.days, underlyingPrice: direction.price, invalidation: direction.invalidation,
    support: row.support, resistance: row.resistance, high52: null, low52: null, entry: top.entry, stop: top.stop, target: top.target,
    exitPlan:settings.exit?newOptionExitPlan({at:pickedAt,stop:top.stop},settings.exit):undefined,
    spreadPercent: top.spread, reason: direction.signal.reason, model: fitted.model, cohortSample: top.statistics.sample,
    targetFrequency: top.statistics.sample >= 8 ? top.statistics.model : null, settings, status: 'OPEN', closedAt: null,
    observedWinPercent: top.statistics.sample >= 8 ? top.statistics.win : null,
    observedMeanReturn: top.statistics.sample >= 8 ? top.statistics.mean : null,
    exitBid: null, returnPercent: null, underlyingExit: null, directionCorrect: null, history: [], chart: row.chart ?? [],
  }
}

export function observeOption(record: Record, quote: Quote | undefined, now: number, underlying?: Quote): Record {
  if (record.status !== 'OPEN') return record
  const seenAt = new Date(now).toISOString()
  if (optionDay(now) > record.contract.expiration) return { ...record, status: 'EXPIRED_UNMEASURED', closedAt: seenAt,
    ...(record.exitPlan?{exitPlan:{...record.exitPlan,updatedAt:seenAt,reason:'EXPIRY_UNMEASURED' as const}}:{}) }
  const time = Date.parse(quote?.at ?? '')
  const last = Date.parse(record.history.at(-1)?.at ?? record.at)
  if (!quote || !Number.isFinite(time) || time <= last || time > now || now - time > optionQuoteAge(record.optionFeed) || optionDay(time)!==optionDay(now) ||
    !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.bid < 0 || quote.ask <= 0 || quote.ask < quote.bid) return record
  const history = [...record.history.slice(-149), quote]
  const stockAt = Date.parse(underlying?.at ?? '')
  const aligned = underlying && Number.isFinite(underlying.bid) && Number.isFinite(underlying.ask) &&
    underlying.bid > 0 && underlying.ask >= underlying.bid && Number.isFinite(stockAt) && stockAt > Date.parse(record.at) && stockAt <= now &&
    Math.abs(stockAt - time) <= 120_000
  const stock = aligned ? (underlying.ask + underlying.bid) / 2 : null
  const invalidated = stock !== null && (record.contract.side === 'CALL' ? stock <= record.invalidation : stock >= record.invalidation)
  const decision=decideOptionExit(record,quote,now,invalidated)
  const exitPatch=decision.plan?{exitPlan:decision.plan}:{}
  return decision.status === 'OPEN' ? { ...record, ...exitPatch, history } : {
    ...record, ...exitPatch, history, status: decision.status, closedAt: seenAt, exitBid: quote.bid, returnPercent: (quote.bid / record.entry - 1) * 100,
    underlyingExit: stock, directionCorrect: stock === null ? null : record.contract.side === 'CALL'
      ? stock > record.underlyingPrice : stock < record.underlyingPrice,
  }
}

