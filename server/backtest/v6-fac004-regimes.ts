import {createHash} from 'node:crypto'
import type {Engine} from './v6-val002-pit.ts'
export const REGIME_VERSION='fac004.v1'
export type RegimeBar={seq:number;at:number;knownAt:number;high:number;low:number;close:number}
export type RegimeInput={engine:Engine;market:string;symbol:string;feed:string;currency:string;interval:'1d'|'1w'|'15m';priceBasis:'RAW'|'PIT_ADJUSTED';bars:readonly RegimeBar[];asOf:number;expectedSeq:number;sourceHash:string}
export type Gaussian2={id:string;weight:number;meanReturn:number;meanVol:number;varReturn:number;cov:number;varVol:number}
export type Gaussian1={id:string;mean:number;variance:number}
export type RegimeParams={gmm:readonly Gaussian2[];hmm:{states:readonly Gaussian2[];initial:readonly number[];transition:readonly (readonly number[])[]};markov:{states:readonly Gaussian1[];initial:readonly number[];transition:readonly (readonly number[])[]};confidence:number;adxPeriod?:number;adxTrendThreshold?:number;volatilityWindow?:number}
type ProbResult={state:string;confidence:number|null;probabilities:Readonly<Record<string,number>>;status:'OK'|'UNKNOWN'}
const finite=Number.isFinite
function need(ok:unknown,msg:string):asserts ok{if(!ok)throw new Error(msg)}
function normalizeLogs(logs:readonly number[],ids:readonly string[]):ProbResult {
 const max=Math.max(...logs);if(!finite(max))return {state:'UNKNOWN',confidence:null,probabilities:Object.freeze({}),status:'UNKNOWN'}
 const ex=logs.map(x=>Math.exp(Math.max(-745,x-max))),sum=ex.reduce((a,b)=>a+b,0)
 if(!finite(sum)||sum<=0)return {state:'UNKNOWN',confidence:null,probabilities:Object.freeze({}),status:'UNKNOWN'}
 const p=ex.map(x=>x/sum);let k=0;for(let i=1;i<p.length;i++)if(p[i]!>p[k]!)k=i
 return {state:ids[k]!,confidence:p[k]!,probabilities:Object.freeze(Object.fromEntries(ids.map((id,i)=>[id,p[i]!]))),status:'OK'}
}
function matrix(states:number,initial:readonly number[],trans:readonly (readonly number[])[]){
 need(states>=2&&states<=8&&initial.length===states&&trans.length===states,'state matrix shape')
 const checkVector=(v:readonly number[])=>v.every(x=>finite(x)&&x>=0)&&Math.abs(v.reduce((a,b)=>a+b,0)-1)<1e-10
 need(checkVector(initial),'initial probabilities')
 for(const row of trans)need(row.length===states&&checkVector(row),'transition probabilities')
}
function checkGaussians2(g:readonly Gaussian2[],mixture:boolean){
 need(g.length>=2&&g.length<=8,'2d state count')
 const ids=new Set<string>();let sw=0
 for(const x of g){
  need(x.id.length>0&&!ids.has(x.id),'duplicate state id');ids.add(x.id)
  need([x.weight,x.meanReturn,x.meanVol,x.varReturn,x.cov,x.varVol].every(finite)&&x.weight>0&&x.varReturn>0&&x.varVol>0&&x.varReturn*x.varVol-x.cov*x.cov>0,'2d covariance/weight')
  sw+=x.weight
 }
 if(mixture)need(Math.abs(sw-1)<1e-10,'mixture weights')
}
function checkGaussians1(g:readonly Gaussian1[]){
 need(g.length>=2&&g.length<=8,'1d state count')
 const ids=new Set<string>()
 for(const x of g){need(x.id.length>0&&!ids.has(x.id),'duplicate state id');ids.add(x.id);need(finite(x.mean)&&finite(x.variance)&&x.variance>0,'1d variance')}
}
function logGaussian2(x:Gaussian2,r:number,v:number):number{
 const det=x.varReturn*x.varVol-x.cov*x.cov,dr=r-x.meanReturn,dv=v-x.meanVol
 const q=(x.varVol*dr*dr-2*x.cov*dr*dv+x.varReturn*dv*dv)/det
 return -Math.log(2*Math.PI)-.5*Math.log(det)-.5*q
}
function log2(x:Gaussian2,r:number,v:number):number{return Math.log(x.weight)+logGaussian2(x,r,v)}
function log1(x:Gaussian1,r:number):number{return -.5*Math.log(2*Math.PI*x.variance)-.5*(r-x.mean)**2/x.variance}
function logsum(a:readonly number[]):number{const m=Math.max(...a);if(m===-Infinity)return -Infinity;return m+Math.log(a.reduce((s,x)=>s+Math.exp(Math.max(-745,x-m)),0))}
function causalFilter(observations:readonly number[][],states:readonly Gaussian2[],initial:readonly number[],transition:readonly (readonly number[])[]):ProbResult{
 let logP=initial.map(x=>Math.log(x))
 for(const [r,v] of observations){
  const predicted=states.map((_,j)=>logsum(states.map((__,i)=>logP[i]!+Math.log(transition[i]![j]!))))
  logP=states.map((s,j)=>predicted[j]!+logGaussian2(s,r,v))
  const z=logsum(logP);logP=logP.map(x=>x-z)
 }
 return normalizeLogs(logP,states.map(x=>x.id))
}
function markovFilter(observations:readonly number[],states:readonly Gaussian1[],initial:readonly number[],transition:readonly (readonly number[])[]):ProbResult{
 let logP=initial.map(x=>Math.log(x))
 for(const r of observations){
  const predicted=states.map((_,j)=>logsum(states.map((__,i)=>logP[i]!+Math.log(transition[i]![j]!))))
  logP=states.map((s,j)=>predicted[j]!+log1(s,r));const z=logsum(logP);logP=logP.map(x=>x-z)
 }
 return normalizeLogs(logP,states.map(x=>x.id))
}
function quantile(a:readonly number[],q:number):number{const x=[...a].sort((u,v)=>u-v),p=(x.length-1)*q,lo=Math.floor(p),hi=Math.ceil(p);return x[lo]!+(x[hi]!-x[lo]!)*(p-lo)}
function adx(bars:readonly RegimeBar[],period:number,threshold:number){
 if(bars.length<period*2+1)return {regime:'UNKNOWN',adx:null,plusDi:null,minusDi:null,status:'INSUFFICIENT'}
 const tr:number[]=[],plus:number[]=[],minus:number[]=[]
 for(let i=1;i<bars.length;i++){
  const p=bars[i-1]!,c=bars[i]!,up=c.high-p.high,down=p.low-c.low
  tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)))
  plus.push(up>down&&up>0?up:0);minus.push(down>up&&down>0?down:0)
 }
 let st=tr.slice(0,period).reduce((a,b)=>a+b,0),sp=plus.slice(0,period).reduce((a,b)=>a+b,0),sm=minus.slice(0,period).reduce((a,b)=>a+b,0)
 const dx:number[]=[]
 const calc=()=>{const p=st>0?100*sp/st:0,m=st>0?100*sm/st:0;return {p,m,dx:p+m>0?100*Math.abs(p-m)/(p+m):0}}
 dx.push(calc().dx)
 for(let i=period;i<tr.length;i++){st=st-st/period+tr[i]!;sp=sp-sp/period+plus[i]!;sm=sm-sm/period+minus[i]!;dx.push(calc().dx)}
 let value=dx.slice(0,period).reduce((a,b)=>a+b,0)/period
 for(const d of dx.slice(period))value=(value*(period-1)+d)/period
 const q=calc(),regime=value<threshold?'RANGE':q.p>q.m?'TREND_UP':'TREND_DOWN'
 return {regime,adx:value,plusDi:q.p,minusDi:q.m,status:'OK'}
}
function validate(input:RegimeInput):RegimeBar[]{
 need(['BIST','US','OPT'].includes(input.engine)&&[input.market,input.symbol,input.feed,input.currency].every(x=>typeof x==='string'&&x.length>0&&x.length<=128),'identity')
 need(['1d','1w','15m'].includes(input.interval)&&['RAW','PIT_ADJUSTED'].includes(input.priceBasis),'basis')
 need(Number.isSafeInteger(input.asOf)&&Number.isSafeInteger(input.expectedSeq)&&input.asOf>=0&&input.expectedSeq>=0&&input.bars.length<=10000&&/^[0-9a-f]{64}$/.test(input.sourceHash),'snapshot')
 let seq=-1,at=-1;const e:RegimeBar[]=[]
 for(const b of input.bars){
  need(Number.isSafeInteger(b.seq)&&Number.isSafeInteger(b.at)&&Number.isSafeInteger(b.knownAt)&&b.seq>seq&&b.at>at,'bar chronology');seq=b.seq;at=b.at
  if(b.at>input.asOf||b.knownAt>input.asOf||b.seq>input.expectedSeq)continue
  need([b.high,b.low,b.close].every(finite)&&b.low>0&&b.high>=b.low&&b.close>=b.low&&b.close<=b.high,'OHLC')
  e.push(b)
 }
 const out:RegimeBar[]=[];let next=input.expectedSeq
 for(let i=e.length-1;i>=0&&out.length<10000;i--){if(e[i]!.seq!==next)break;out.unshift(e[i]!);next--}
 return out
}
export function classifyRegime(input:RegimeInput,p:RegimeParams){
 need(finite(p.confidence)&&p.confidence>=0&&p.confidence<=1,'confidence')
 const period=p.adxPeriod??14,threshold=p.adxTrendThreshold??25,w=p.volatilityWindow??22
 need(Number.isSafeInteger(period)&&period>=2&&period<=50&&finite(threshold)&&threshold>=0&&threshold<=100,'ADX config')
 need(Number.isSafeInteger(w)&&w>=5&&w<=100,'volatility window')
 checkGaussians2(p.gmm,true);checkGaussians2(p.hmm.states,false);matrix(p.hmm.states.length,p.hmm.initial,p.hmm.transition)
 checkGaussians1(p.markov.states);matrix(p.markov.states.length,p.markov.initial,p.markov.transition)
 const bars=validate(input),ret=bars.slice(1).map((b,i)=>Math.log(b.close/bars[i]!.close))
 const rv=ret.map((_,i)=>i+1<w?null:Math.sqrt(ret.slice(i+1-w,i+1).reduce((s,x)=>s+x*x,0)))
 const obs=ret.flatMap((r,i)=>rv[i]===null?[]:[[r,rv[i]!] as number[]])
 let gmm:ProbResult={state:'UNKNOWN',confidence:null,probabilities:Object.freeze({}),status:'UNKNOWN'}
 let hmm=gmm,markov=gmm
 if(obs.length){const [r,v]=obs.at(-1)!;gmm=normalizeLogs(p.gmm.map(s=>log2(s,r!,v!)),p.gmm.map(s=>s.id))}
 if(obs.length>=22){hmm=causalFilter(obs,p.hmm.states,p.hmm.initial,p.hmm.transition);markov=markovFilter(ret.slice(-(obs.length)),p.markov.states,p.markov.initial,p.markov.transition)}
 const apply=(x:ProbResult):ProbResult=>x.status!=='OK'||x.confidence!<p.confidence?{...x,state:'UNKNOWN',status:'UNKNOWN'}:x
 gmm=apply(gmm);hmm=apply(hmm);markov=apply(markov)
 const adxResult=adx(bars,period,threshold)
 const validRv=rv.filter((x):x is number=>x!==null).slice(-252)
 let vol:{regime:string;value:number|null;low:number|null;high:number|null;sample:number;status:string}={regime:'UNKNOWN',value:rv.at(-1)??null,low:null,high:null,sample:validRv.length,status:'INSUFFICIENT'}
 if(validRv.length>=30){
  const low=quantile(validRv,1/3),high=quantile(validRv,2/3),value=validRv.at(-1)!
  vol={regime:value<=low?'LOW':value>=high?'HIGH':'NORMAL',value,low,high,sample:validRv.length,status:'OK'}
 }
 const identity={engine:input.engine,market:input.market,symbol:input.symbol,feed:input.feed,currency:input.currency,interval:input.interval,priceBasis:input.priceBasis,asOf:input.asOf,expectedSeq:input.expectedSeq,sourceHash:input.sourceHash}
 const result={version:REGIME_VERSION,identity,filteredOnly:true,smoothingUsed:false,gmm,hmm,markov,adx:adxResult,volatility:vol}
 return Object.freeze({...result,hash:createHash('sha256').update(JSON.stringify({identity,result,p})).digest('hex')})
}
