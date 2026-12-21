import {createHash} from 'node:crypto'
import type {Engine} from './v6-val002-pit.ts'

export const FACTOR_VERSION = 'fac001.v1'
export type Bar = {seq:number; at:number; knownAt:number; open:number; high:number; low:number; close:number; volume:number}
export type Series = {engine:Engine; symbol:string; feed:string; currency:string; interval:'1d'|'1w'|'15m'; priceBasis:'RAW'|'PIT_ADJUSTED'; bars:readonly Bar[]}
export type Financial = {periodEnd:number; knownAt:number; currency:string; equity:number; assets:number; debt:number; netIncome:number; revenue:number; priorComparableRevenue:number; shares:number}
export type Input = {series:Series; benchmark?:Series; financials?:readonly Financial[]; asOf:number; expectedSeq:number; sourceHash:string}
export const FACTORS = ['momentum20','reversal1','qualityEquityAssets','valueBookPrice','profitabilityROA','growthRevenue','liquidityNotional20','volumeRelative20','beta20','volatility20','technicalSma20Gap'] as const
type Factor = typeof FACTORS[number]
type Status = 'OK'|'MISSING'|'NOT_APPLICABLE'
type Value = Readonly<{value:number|null; status:Status}>
const missing:Value=Object.freeze({value:null,status:'MISSING'})
const na:Value=Object.freeze({value:null,status:'NOT_APPLICABLE'})
const put=(n:number):Value=>Number.isFinite(n)?Object.freeze({value:n,status:'OK'}):missing
const mean=(x:readonly number[])=>x.reduce((a,b)=>a+b,0)/x.length
const valid=(n:number)=>Number.isFinite(n)
const int=(n:number)=>Number.isSafeInteger(n)&&n>=0
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function check(ok:unknown,msg:string):asserts ok {if(!ok) throw new Error(msg)}
function identity(s:Series) {
  check(['BIST','US','OPT'].includes(s.engine)&&[s.symbol,s.feed,s.currency].every(x=>typeof x==='string'&&x.length>0&&x.length<=128)&&['1d','1w','15m'].includes(s.interval)&&['RAW','PIT_ADJUSTED'].includes(s.priceBasis),'series identity')
}
function window(s:Series,asOf:number,expectedSeq:number):Bar[] {
  identity(s)
  check(s.bars.length<=10000,'bar bound')
  const out:Bar[]=[]
  let last=-1,seq=-1
  for(const b of s.bars){
    check(int(b.at)&&int(b.seq)&&int(b.knownAt)&&b.knownAt>=b.at&&b.at>last&&b.seq>seq,'bar chronology')
    last=b.at;seq=b.seq
    if(b.at>asOf||b.knownAt>asOf||b.seq>expectedSeq) continue
    check([b.open,b.high,b.low,b.close,b.volume].every(valid)&&b.low>0&&b.high>=Math.max(b.open,b.close,b.low)&&b.low<=Math.min(b.open,b.close)&&b.volume>=0,'invalid OHLCV')
    out.push({seq:b.seq,at:b.at,knownAt:b.knownAt,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})
  }
  // No bridging missing/late expected sessions. Only the contiguous tail is eligible.
  const tail:Bar[]=[]
  let next=expectedSeq
  for(let i=out.length-1;i>=0&&tail.length<21;i--){
    const b=out[i]!
    if(b.seq!==next) break
    tail.unshift(b);next--
  }
  return tail
}
function financial(s:Series, input:readonly Financial[], asOf:number):Financial|undefined {
  check(input.length<=10000,'financial bound')
  const seen=new Set<string>()
  let result:Financial|undefined
  for(const f of input){
    check(int(f.periodEnd)&&int(f.knownAt)&&f.knownAt>=f.periodEnd,'financial chronology')
    if(f.knownAt>asOf||f.periodEnd>asOf) continue
    const k=f.periodEnd+':'+f.knownAt
    check(!seen.has(k),'duplicate financial vintage');seen.add(k)
    if(!result||f.periodEnd>result.periodEnd||(f.periodEnd===result.periodEnd&&f.knownAt>result.knownAt)) result=f
  }
  if(!result||result.currency!==s.currency) return undefined
  return result
}
const returns=(b:readonly Bar[])=>b.slice(1).map((v,i)=>v.close/b[i]!.close-1)
export function factors(input:Input) {
  const {series:s,asOf,expectedSeq,sourceHash}=input
  check(int(asOf)&&int(expectedSeq)&&/^[0-9a-f]{64}$/.test(sourceHash),'snapshot identity')
  if(input.benchmark){const q=input.benchmark; identity(q);check(q.engine===s.engine&&q.feed===s.feed&&q.currency===s.currency&&q.interval===s.interval&&q.priceBasis===s.priceBasis&&q.symbol!==s.symbol,'benchmark cohort')}
  const b=window(s,asOf,expectedSeq)
  const values=Object.fromEntries(FACTORS.map(k=>[k,missing])) as Record<Factor,Value>
  const last=b.at(-1)
  const f=s.engine==='OPT'?undefined:financial(s,input.financials??[],asOf)
  if(s.engine==='OPT') for(const k of ['qualityEquityAssets','valueBookPrice','profitabilityROA','growthRevenue'] as const) values[k]=na
  else if(f){
    if(f.assets>0&&valid(f.assets)){
      values.qualityEquityAssets=put(f.equity/f.assets)
      values.profitabilityROA=put(f.netIncome/f.assets)
    }
    // Price-to-book needs actual contemporaneous raw price and comparable share count.
    if(last&&s.priceBasis==='RAW'&&f.shares>0&&valid(f.shares)&&f.equity>0) values.valueBookPrice=put(f.equity/f.shares/last.close)
    if(f.priorComparableRevenue>0&&valid(f.priorComparableRevenue)) values.growthRevenue=put(f.revenue/f.priorComparableRevenue-1)
  }
  if(last&&b.length>=2) values.reversal1=put(1-last.close/b.at(-2)!.close)
  if(last&&b.length>=20){
    const recent=b.slice(-20)
    values.technicalSma20Gap=put(last.close/mean(recent.map(x=>x.close))-1)
    // Option volume is contracts: multiplier is not assumed. Adjusted prices are not notional.
    if(s.engine==='OPT') values.liquidityNotional20=na
    else if(s.priceBasis==='RAW') values.liquidityNotional20=put(mean(recent.map(x=>x.close*x.volume)))
  }
  if(last&&b.length===21){
    values.momentum20=put(last.close/b[0]!.close-1)
    const previousVolume=mean(b.slice(0,20).map(x=>x.volume))
    if(previousVolume>0) values.volumeRelative20=put(last.volume/previousVolume)
    const r=returns(b), m=mean(r)
    values.volatility20=put(Math.sqrt(r.reduce((a,x)=>a+(x-m)**2,0)/19))
    if(input.benchmark){
      const q=input.benchmark
      const bb=window(q,asOf,expectedSeq)
      if(bb.length===21&&bb.every((x,i)=>x.seq===b[i]!.seq&&x.at===b[i]!.at)){
        const z=returns(bb), mz=mean(z), denominator=z.reduce((a,x)=>a+(x-mz)**2,0)
        if(denominator>0) values.beta20=put(r.reduce((a,x,i)=>a+(x-m)*(z[i]!-mz),0)/denominator)
      }
    }
  }
  if(s.engine==='OPT') values.liquidityNotional20=na
  const coverage={ok:FACTORS.filter(k=>values[k].status==='OK').length,missing:FACTORS.filter(k=>values[k].status==='MISSING').length,notApplicable:FACTORS.filter(k=>values[k].status==='NOT_APPLICABLE').length}
  const body={version:FACTOR_VERSION,modelNamespace:JSON.stringify([s.engine,s.feed,s.interval,s.currency,s.priceBasis]),engine:s.engine,symbol:s.symbol,feed:s.feed,currency:s.currency,interval:s.interval,priceBasis:s.priceBasis,asOf,expectedSeq,sourceHash,values:Object.freeze(values),coverage:Object.freeze(coverage)}
  return Object.freeze({...body,hash:sha(body)})
}
