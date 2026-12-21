import {createHash} from 'node:crypto'

export type CandidateDirection='LONG'|'SHORT'
export type DailyCandidateBar={date:string;symbol:string;feed:'US_DAILY';currency:'USD';interval:'1d';benchmark:'SPY';priceBasis:string;universeHash:string;direction:CandidateDirection;score:number;close:number;high:number;low:number;adv20Usd:number;spreadBps:number;knownAt:string;sourceHash:string}
export type OutcomeBar={date:string;symbol:string;high:number;low:number;knownAt:string;sourceHash:string}
export type OptionsContext={direction:CandidateDirection;horizonSessions:number;eventContext:string|null}
export type PortfolioConfig={asOf:string;horizonSessions:number;riskBudgetUsd:number;maxGrossNotionalUsd:number;maxNameNotionalUsd:number;minAdv20Usd:number;stopPct:number;targetPct:number;slippageBaseBps:number;impactCoefficient:number}
const finite=Number.isFinite
const digest=(s:string)=>/^[a-f0-9]{64}$/.test(s)
const dateOk=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function req(x:unknown,m:string):asserts x{if(!x)throw Error('UQT005: '+m)}
function validateConfig(c:PortfolioConfig){
 req(dateOk(c.asOf)&&Number.isSafeInteger(c.horizonSessions)&&c.horizonSessions>0,'config date/horizon')
 req(finite(c.riskBudgetUsd)&&c.riskBudgetUsd>0&&finite(c.maxGrossNotionalUsd)&&c.maxGrossNotionalUsd>0&&finite(c.maxNameNotionalUsd)&&c.maxNameNotionalUsd>0,'risk/notional caps')
 req(finite(c.minAdv20Usd)&&c.minAdv20Usd>0&&finite(c.stopPct)&&c.stopPct>0&&c.stopPct<1&&finite(c.targetPct)&&c.targetPct>0&&finite(c.slippageBaseBps)&&c.slippageBaseBps>=0&&finite(c.impactCoefficient)&&c.impactCoefficient>=0,'liquidity/exit assumptions')
}
function validateRows(rows:readonly DailyCandidateBar[],c:PortfolioConfig){
 req(rows.length>0,'empty candidate set');const seen=new Set<string>()
 for(const r of rows){
  req(r.symbol.length>0&&r.feed==='US_DAILY'&&r.currency==='USD'&&r.interval==='1d'&&r.benchmark==='SPY'&&r.priceBasis.length>0&&digest(r.universeHash),'US cohort')
  req(dateOk(r.date)&&r.date===c.asOf&&dateOk(r.knownAt)&&r.knownAt<=r.date,'PIT candidate input')
  req(r.direction==='LONG'||r.direction==='SHORT','direction')
  req(finite(r.score)&&finite(r.close)&&finite(r.high)&&finite(r.low)&&finite(r.adv20Usd)&&finite(r.spreadBps),'non-finite input')
  req(r.close>0&&r.low>0&&r.high>=r.close&&r.low<=r.close&&r.adv20Usd>=0&&r.spreadBps>=0&&digest(r.sourceHash),'price/liquidity/source')
  const key=r.symbol+'|'+r.date;req(!seen.has(key),'duplicate candidate');seen.add(key)
 }
}
export type PortfolioCandidate={symbol:string;entryDate:string;direction:CandidateDirection;score:number;entryReference:number;shares:number;notionalUsd:number;riskUsd:number;stopPrice:number;targetPrice:number;estimatedLimitPrice:number;estimatedSlippageBps:number;allocationStatus:'ALLOCATED'|'VETOED';reason:string|null;optionsContext:OptionsContext|null}
export function buildPortfolioCandidates(rows:readonly DailyCandidateBar[],c:PortfolioConfig,optionsContext?:OptionsContext|null){
 validateConfig(c);validateRows(rows,c)
 if(optionsContext)req((optionsContext.direction==='LONG'||optionsContext.direction==='SHORT')&&Number.isSafeInteger(optionsContext.horizonSessions)&&optionsContext.horizonSessions>0,'options context')
 const ranked=[...rows].sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol))
 let usedGross=0,usedRisk=0
 const candidates:PortfolioCandidate[]=ranked.map(r=>{
  let reason:string|null=null
  if(r.adv20Usd<c.minAdv20Usd)reason='BELOW_MIN_ADV20'
  else if(usedGross>=c.maxGrossNotionalUsd)reason='GROSS_NOTIONAL_CAP'
  else if(usedRisk>=c.riskBudgetUsd)reason='RISK_BUDGET_CAP'
  const perName=Math.min(c.maxNameNotionalUsd,c.maxGrossNotionalUsd-usedGross)
  const riskCapacity=Math.max(0,c.riskBudgetUsd-usedRisk)
  const notional=Math.min(perName,r.adv20Usd*0.01,riskCapacity/c.stopPct)
  if(!reason&&notional<=0)reason='ZERO_CAPACITY'
  const allocated=reason===null,shares=allocated?Math.floor(notional/r.close):0,actual=shares*r.close,risk=actual*c.stopPct
  if(allocated){usedGross+=actual;usedRisk+=risk}
  const sign=r.direction==='LONG'?1:-1
  const impact=c.impactCoefficient*Math.sqrt(actual/Math.max(r.adv20Usd,1))
  const slippage=c.slippageBaseBps+r.spreadBps/2+impact
  const limit=r.close*(1-sign*slippage/10000)
  return {symbol:r.symbol,entryDate:r.date,direction:r.direction,score:r.score,entryReference:r.close,shares,notionalUsd:actual,riskUsd:risk,stopPrice:r.close*(1-sign*c.stopPct),targetPrice:r.close*(1+sign*c.targetPct),estimatedLimitPrice:limit,estimatedSlippageBps:slippage,allocationStatus:allocated?'ALLOCATED':'VETOED',reason,optionsContext:optionsContext??null}
 })
 return {hash:hash({rows,c,optionsContext:optionsContext??null}),asOf:c.asOf,candidates,grossNotionalUsd:usedGross,riskBudgetUsedUsd:usedRisk,lockedOos:'NOT_READ_NOT_CONSUMED' as const,ordersEnabled:false,brokerCalls:0,activated:false}
}
export type CandidateOutcome={symbol:string;entryDate:string;horizonSessions:number;maxFavorableExcursionPct:number|null;maxAdverseExcursionPct:number|null;stopTouched:boolean;targetTouched:boolean;barrierPath:'NO_BARRIER'|'STOP_ONLY'|'TARGET_ONLY'|'BOTH_SAME_BAR_AMBIGUOUS';fillOrder:'UNKNOWN_NOT_SIMULATED';barsObserved:number}
export function evaluateCandidateOutcomes(candidates:readonly PortfolioCandidate[],bars:readonly OutcomeBar[],horizonSessions:number){
 req(Number.isSafeInteger(horizonSessions)&&horizonSessions>0,'outcome horizon')
 const out:CandidateOutcome[]=[]
 for(const c of candidates.filter(x=>x.allocationStatus==='ALLOCATED')){
  const path=bars.filter(b=>b.symbol===c.symbol&&b.date>c.entryDate).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,horizonSessions)
  let prev=c.entryDate,mfe=0,mae=0,barrier:CandidateOutcome['barrierPath']='NO_BARRIER'
  for(const b of path){
   req(dateOk(b.date)&&b.date>prev&&dateOk(b.knownAt)&&b.knownAt<=b.date&&digest(b.sourceHash)&&finite(b.high)&&finite(b.low)&&b.high>=b.low&&b.low>0,'PIT outcome bar');prev=b.date
   const sign=c.direction==='LONG'?1:-1
   mfe=Math.max(mfe,sign===1?(b.high/c.entryReference-1)*100:(c.entryReference/b.low-1)*100)
   mae=Math.min(mae,sign===1?(b.low/c.entryReference-1)*100:(c.entryReference/b.high-1)*100)
   if(barrier==='NO_BARRIER'){
    const stopHit=c.direction==='LONG'?b.low<=c.stopPrice:b.high>=c.stopPrice
    const targetHit=c.direction==='LONG'?b.high>=c.targetPrice:b.low<=c.targetPrice
    if(stopHit&&targetHit)barrier='BOTH_SAME_BAR_AMBIGUOUS'
    else if(stopHit)barrier='STOP_ONLY'
    else if(targetHit)barrier='TARGET_ONLY'
   }
  }
  out.push({symbol:c.symbol,entryDate:c.entryDate,horizonSessions,maxFavorableExcursionPct:path.length?mfe:null,maxAdverseExcursionPct:path.length?mae:null,stopTouched:barrier==='STOP_ONLY'||barrier==='BOTH_SAME_BAR_AMBIGUOUS',targetTouched:barrier==='TARGET_ONLY'||barrier==='BOTH_SAME_BAR_AMBIGUOUS',barrierPath:barrier,fillOrder:'UNKNOWN_NOT_SIMULATED',barsObserved:path.length})
 }
 return {outcomes:out,fillSimulation:false,lockedOos:'NOT_READ_NOT_CONSUMED' as const}
}
