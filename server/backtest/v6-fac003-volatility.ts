import {createHash} from 'node:crypto'
import type {Engine} from './v6-val002-pit.ts'
export const VOLATILITY_VERSION='fac003.v1'
export type VolBar={seq:number;at:number;knownAt:number;open:number;high:number;low:number;close:number}
export type VolInput={engine:Engine;market:string;symbol:string;feed:string;currency:string;interval:'1d'|'1w'|'15m';priceBasis:'RAW'|'PIT_ADJUSTED';bars:readonly VolBar[];asOf:number;expectedSeq:number;sourceHash:string}
export type GarchParams={omega:number;alpha:number;beta:number}
export type GjRParams={omega:number;alpha:number;gamma:number;beta:number}
export type EgarchParams={omega:number;alpha:number;gamma:number;beta:number}
export type HarParams={intercept:number;daily:number;weekly:number;monthly:number}
export type VolParams={ewmaLambda:number;garch:GarchParams;gjr:GjRParams;egarch:EgarchParams;har:HarParams;atrPeriod?:number}
type Estimate={value:number|null;status:'OK'|'INSUFFICIENT'|'INVALID'}
const finite=Number.isFinite
function need(ok:unknown,message:string):asserts ok {if(!ok)throw new Error(message)}
const mean=(a:readonly number[])=>a.reduce((s,x)=>s+x,0)/a.length
function variance(a:readonly number[]):number {if(a.length<2)return NaN;const m=mean(a);return a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1)}
function ok(value:number):Estimate{return finite(value)&&value>0?{value,status:'OK'}:{value:null,status:'INVALID'}}
function missing(status:'INSUFFICIENT'|'INVALID'='INSUFFICIENT'):Estimate{return {value:null,status}}
function params(p:GarchParams|GjRParams|EgarchParams,kind:'garch'|'gjr'|'egarch') {
  need([p.omega,p.alpha,p.beta].every(finite)&&p.alpha>=0,'volatility parameters')
  if(kind==='garch')need(p.omega>0&&p.beta>=0&&p.alpha+p.beta<1,'GARCH persistence')
  if(kind==='gjr'){
    const q=p as GjRParams
    need(q.omega>0&&q.beta>=0&&q.gamma>=0&&q.alpha+q.beta+q.gamma/2<1,'GJR persistence')
  }
  if(kind==='egarch'){
    const q=p as EgarchParams
    need(Math.abs(q.beta)<1&&finite(q.gamma)&&Math.abs(q.gamma)<2,'EGARCH persistence/leverage')
  }
}
function contiguous(input:VolInput):VolBar[] {
  need(['BIST','US','OPT'].includes(input.engine),'engine')
  need([input.market,input.symbol,input.feed,input.currency].every(x=>typeof x==='string'&&x.length>0&&x.length<=128),'identity')
  need(['1d','1w','15m'].includes(input.interval)&&['RAW','PIT_ADJUSTED'].includes(input.priceBasis),'basis')
  need(Number.isSafeInteger(input.asOf)&&input.asOf>=0&&Number.isSafeInteger(input.expectedSeq)&&input.expectedSeq>=0,'snapshot')
  need(input.bars.length<=10000&&/^[0-9a-f]{64}$/.test(input.sourceHash),'input bound/hash')
  let at=-1,seq=-1
  const eligible:VolBar[]=[]
  for(const b of input.bars){
    need(Number.isSafeInteger(b.seq)&&b.seq>=0&&Number.isSafeInteger(b.at)&&Number.isSafeInteger(b.knownAt)&&b.at>at&&b.seq>seq,'chronology')
    at=b.at;seq=b.seq
    if(b.at>input.asOf||b.knownAt>input.asOf||b.seq>input.expectedSeq)continue
    need([b.open,b.high,b.low,b.close].every(finite)&&b.low>0&&b.high>=Math.max(b.open,b.close,b.low)&&b.low<=Math.min(b.open,b.close),'OHLC')
    eligible.push(b)
  }
  const tail:VolBar[]=[]
  let expected=input.expectedSeq
  for(let i=eligible.length-1;i>=0&&tail.length<10000;i--){
    const b=eligible[i]!
    if(b.seq!==expected)break
    tail.unshift(b);expected--
  }
  return tail
}
const estimate=(fn:()=>number,min:number,n:number):Estimate=>n<min?missing():ok(fn())
function modelForecast(r:readonly number[],omega:number,alpha:number,beta:number,kind:'garch'|'gjr'|'egarch',gamma=0):Estimate {
  if(r.length<22)return missing()
  params(kind==='gjr'?{omega,alpha,gamma,beta}:kind==='egarch'?{omega,alpha,gamma,beta}:{omega,alpha,beta},kind)
  const m=mean(r),e=r.map(x=>x-m),initial=variance(e.slice(0,22))
  if(!finite(initial)||initial<=0)return missing('INVALID')
  let h=initial,logH=Math.log(initial)
  const ez=Math.sqrt(2/Math.PI)
  for(const x of e){
    if(kind==='egarch'){
      const z=x/Math.sqrt(Math.exp(Math.max(-700,Math.min(700,logH))))
      logH=omega+beta*logH+alpha*(Math.abs(z)-ez)+gamma*z
      if(!finite(logH)||logH>700||logH< -700)return missing('INVALID')
      h=Math.exp(logH)
    }else{
      h=omega+alpha*x*x+beta*h+(kind==='gjr'&&x<0?gamma*x*x:0)
      if(!finite(h)||h<=0)return missing('INVALID')
    }
  }
  // h is the next-bar conditional variance after observing the final return.
  return ok(h)
}
export function volatility(input:VolInput,p:VolParams) {
  need(finite(p.ewmaLambda)&&p.ewmaLambda>0&&p.ewmaLambda<1,'EWMA lambda')
  params(p.garch,'garch');params(p.gjr,'gjr');params(p.egarch,'egarch')
  need([p.har.intercept,p.har.daily,p.har.weekly,p.har.monthly].every(finite),'HAR coefficients')
  const atrPeriod=p.atrPeriod??14;need(Number.isSafeInteger(atrPeriod)&&atrPeriod>=2&&atrPeriod<=252,'ATR period')
  const bars=contiguous(input)
  const returns=bars.slice(1).map((b,i)=>Math.log(b.close/bars[i]!.close))
  const squared=returns.map(x=>x*x)
  const rolling5=estimate(()=>Math.sqrt(variance(returns.slice(-5))),5,returns.length)
  const rolling22=estimate(()=>Math.sqrt(variance(returns.slice(-22))),22,returns.length)
  let ewma:Estimate=missing()
  if(returns.length>=22){
    let h=variance(returns.slice(0,22));const m=mean(returns)
    if(finite(h)&&h>0){for(const r of returns){const e=r-m;h=p.ewmaLambda*h+(1-p.ewmaLambda)*e*e}ewma=ok(h)}
    else ewma=missing('INVALID')
  }
  const garch=modelForecast(returns,p.garch.omega,p.garch.alpha,p.garch.beta,'garch')
  const gjr=modelForecast(returns,p.gjr.omega,p.gjr.alpha,p.gjr.beta,'gjr',p.gjr.gamma)
  const egarch=modelForecast(returns,p.egarch.omega,p.egarch.alpha,p.egarch.beta,'egarch',p.egarch.gamma)
  let har:Estimate=missing()
  if(squared.length>=22){
    const daily=squared.at(-1)!,weekly=mean(squared.slice(-5)),monthly=mean(squared.slice(-22))
    har=ok(p.har.intercept+p.har.daily*daily+p.har.weekly*weekly+p.har.monthly*monthly)
  }
  let atr:Estimate=missing()
  if(bars.length>=atrPeriod+1){
    const trueRanges=bars.slice(1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-bars[i]!.close),Math.abs(b.low-bars[i]!.close)))
    const value=mean(trueRanges.slice(-atrPeriod))/bars.at(-1)!.close
    atr=finite(value)&&value>0?{value,status:'OK'}:missing('INVALID')
  }
  const estimates={rollingStd5:rolling5,rollingStd22:rolling22,ewmaVariance:ewma,garchVariance:garch,egarchVariance:egarch,gjrVariance:gjr,harRvVariance:har,atrPercent:atr}
  const identity={engine:input.engine,market:input.market,symbol:input.symbol,feed:input.feed,currency:input.currency,interval:input.interval,priceBasis:input.priceBasis,asOf:input.asOf,expectedSeq:input.expectedSeq,sourceHash:input.sourceHash}
  const result={version:VOLATILITY_VERSION,identity,units:{rollingStd:'log-return per bar; not annualized',variance:'log-return squared per bar; next-bar forecast for conditional models',atrPercent:'range divided by latest close; not a variance forecast'},estimates}
  return Object.freeze({...result,hash:createHash('sha256').update(JSON.stringify({identity,estimates,params:p})).digest('hex')})
}
