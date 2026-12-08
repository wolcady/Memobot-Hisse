import type { UsOptionContract,UsOptionDirectionEvidence,UsOptionEventGate,UsOptionMarketContext,UsOptionGreeksEvidence,UsOptionVolatilityEvidence,UsOptionLiquidityEvidence,UsOptionScoreEvidence,UsOptionSettings } from '../../shared/us-market.ts'
import { eventGateFresh } from './option-events.ts'
import { optionGreeksVersion } from './option-greeks.ts'
import { optionVolatilityVersion } from './option-volatility.ts'
import { optionLiquidityVersion } from './option-liquidity.ts'
import { optionMarketVersion } from './option-market.ts'

export const optionScoreVersion='option-score-v1'
export const optionScoreThreshold=70
export const optionScoreWeights={technical:25,greeks:20,volatility:20,liquidity:15,market:10,rewardRisk:10} as const
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const clamp=(x:number)=>Math.max(0,Math.min(1,x))
const round=(x:number)=>Math.round(x*100)/100
type Input={symbol:string;contract:UsOptionContract;direction:UsOptionDirectionEvidence;event?:UsOptionEventGate;market?:UsOptionMarketContext;greeks?:UsOptionGreeksEvidence;volatility?:UsOptionVolatilityEvidence;liquidity?:UsOptionLiquidityEvidence;chainComplete:boolean;settings:UsOptionSettings;now:number}
export function evaluateOptionScore(input:Input):UsOptionScoreEvidence{
 const {contract:c,direction:d,event,market:m,greeks:g,volatility:v,liquidity:l,settings,now}=input
 const base={version:optionScoreVersion,evaluatedAt:new Date(now).toISOString(),threshold:optionScoreThreshold}
 const reasons:string[]=[],missing:string[]=[]
 const veto=(reason:string)=>reasons.push(reason)
 if(!input.chainComplete)veto('CHAIN_INCOMPLETE')
 if(!event||!eventGateFresh(event,input.symbol,now))veto('EVENT_GATE')
 if(!m||m.version!==optionMarketVersion||m.asOf!==d.candleEnd||!finite(m.score)||m.state==='INSUFFICIENT'||m.volatility==='UNKNOWN'||m.volatility==='EXTREME'||d.marketGate?.status!=='PASS'||d.marketGate.side!==d.side||d.marketGate.contextVersion!==m.version)veto('MARKET_GATE')
 if(c.side!==d.side||!d.primaryStrategy||!d.strategies.includes(d.primaryStrategy)||!finite(d.volumeRatio)||d.volumeRatio<1||!finite(d.momentum3Percent)||!finite(d.underlyingRewardRisk)||d.underlyingRewardRisk<1.5)veto('DIRECTION_GATE')
 if(!g||g.version!==optionGreeksVersion||g.quoteAt!==c.quoteAt||g.delta!==c.delta||!finite(g.delta)||!finite(g.deltaChange)||g.deltaChange<0||!finite(g.favorablePremiumChange)||!finite(g.adversePremiumChange))veto('GREEKS_GATE')
 if(!v||v.version!==optionVolatilityVersion||v.contractIv!==c.impliedVolatility||!finite(v.contractIv)||v.contractIv<=0)veto('IV_GATE')
 if(!l||l.version!==optionLiquidityVersion||l.multiplier!==100||l.deliverableShares!==100||!finite(l.liquidityScore)||l.liquidityScore<0||l.liquidityScore>100||!finite(l.spreadCostUsd)||l.spreadCostUsd<0||l.indicative!==(settings.feed==='indicative'))veto('LIQUIDITY_GATE')
 const bid=c.bid,ask=c.ask
 let premiumRR:number|null=null
 if(finite(bid)&&finite(ask)&&ask>=bid&&bid>0&&finite(settings.stopPercent)&&finite(settings.targetPercent)){
  const stop=Number((ask*(1-settings.stopPercent/100)).toFixed(4)),target=Number((ask*(1+settings.targetPercent/100)).toFixed(4))
  // Conservative planning metric: deduct one observed full spread from target and add it to loss.
  const spread=ask-bid,risk=ask-stop+spread,reward=target-ask-spread
  if(stop>0&&stop<bid&&risk>0&&reward>0)premiumRR=reward/risk
 }
 if(premiumRR===null||premiumRR<1)veto('PREMIUM_REWARD_RISK')
 const underRR=finite(d.underlyingRewardRisk)?d.underlyingRewardRisk:null
 if(reasons.length||!m||!g||!v||!l||premiumRR===null||underRR===null)return {...base,status:'VETO',total:null,components:null,missing,reasons,premiumRewardRisk:premiumRR,underlyingRewardRisk:underRR}
 const sign=d.side==='CALL'?1:-1
 const directionMomentum=d.confirmation==='MEAN_REVERSION'?0.5:clamp(sign*d.momentum3Percent/2)
 const technical=12+5*clamp((d.volumeRatio-1)/1)+5*directionMomentum+3*clamp((new Set(d.strategies).size-1)/2)
 const greeks=12*clamp(1-Math.abs(Math.abs(g.delta)-0.5)/0.25)+8*clamp(1-g.deltaChange/0.5)
 let volatility=0
 const ratio=v.ivHv20
 if(ratio===null||!finite(ratio)||ratio<0)missing.push('IV_HV20')
 else volatility+=12*clamp((2.5-ratio)/1.5)
 const rank=v.context.ivRank,percentile=v.context.ivPercentile
 if(rank===null||!finite(rank)||rank<0||rank>100)missing.push('IV_RANK')
 else volatility+=4*(1-rank/100)
 if(percentile===null||!finite(percentile)||percentile<0||percentile>100)missing.push('IV_PERCENTILE')
 else volatility+=4*(1-percentile/100)
 const liquidity=15*l.liquidityScore/100
 const market=10*clamp((sign*m.score!+100)/200)
 const rewardRisk=5*clamp(underRR/3)+5*clamp(premiumRR/3)
 const components={technical:round(technical),greeks:round(greeks),volatility:round(volatility),liquidity:round(liquidity),market:round(market),rewardRisk:round(rewardRisk)}
 const total=round(Object.values(components).reduce((a,b)=>a+b,0))
 if(missing.length)reasons.push('Eksik volatilite alt göstergeleri puan almadı.')
 if(v.crushRisk==='ELEVATED')reasons.push('Yüksek IV / volatilite düşüşü riski.')
 if(total<optionScoreThreshold)reasons.push('Nihai puan öneri eşiğinin altında.')
 return {...base,total,status:total>=optionScoreThreshold?'QUALIFIED':'BELOW_THRESHOLD',components,missing,reasons,premiumRewardRisk:premiumRR,underlyingRewardRisk:underRR}
}
export function summarizeOptionScores(scores:ReadonlyMap<string,UsOptionScoreEvidence>){
 const entries=[...scores].map(([symbol,score])=>({symbol,score}))
 return {version:optionScoreVersion,threshold:optionScoreThreshold,evaluated:entries.length,
 qualified:entries.filter(x=>x.score.status==='QUALIFIED').length,vetoed:entries.filter(x=>x.score.status==='VETO').length,
 belowThreshold:entries.filter(x=>x.score.status==='BELOW_THRESHOLD').length,
 best:entries.sort((a,b)=>(b.score.total??-1)-(a.score.total??-1)||a.symbol.localeCompare(b.symbol)).slice(0,5)}
}
