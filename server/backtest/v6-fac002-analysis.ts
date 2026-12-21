import {createHash} from 'node:crypto'
import type {Engine} from './v6-val002-pit.ts'

export const ANALYSIS_VERSION='fac002.v1'
export type HorizonLabel={value:number|null;knownAt:number}
export type FactorRow={engine:Engine;market:string;feed:string;interval:'1d'|'1w'|'15m';currency:string;priceBasis:'RAW'|'PIT_ADJUSTED';symbol:string;sector:string|null;factorId:string;asOf:number;knownAt:number;value:number|null;forward:Readonly<Record<number,HorizonLabel>>}
export type AnalysisOptions={lowerQuantile?:number;upperQuantile?:number;neutralizeMarket?:boolean;neutralizeSector?:boolean;topN?:number;sourceHash:string}
type Transformed={symbol:string;sector:string|null;raw:number|null;winsorized:number|null;standardized:number|null;status:'OK'|'MISSING'|'MISSING_SECTOR'|'CONSTANT'}
type Metric={value:number|null;status:'OK'|'INSUFFICIENT'|'CONSTANT'}
const finite=(x:number)=>Number.isFinite(x)
const safeTime=(x:number)=>Number.isSafeInteger(x)&&x>=0
function need(ok:unknown,message:string):asserts ok {if(!ok) throw new Error(message)}
function quantile(values:readonly number[],q:number):number {
  const a=[...values].sort((x,y)=>x-y), p=(a.length-1)*q, lo=Math.floor(p), hi=Math.ceil(p)
  return a[lo]!+(a[hi]!-a[lo]!)*(p-lo)
}
function mean(a:readonly number[]):number{return a.reduce((s,x)=>s+x,0)/a.length}
function sd(a:readonly number[]):number {
  if(a.length<2)return 0
  const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1))
}
function pearson(x:readonly number[],y:readonly number[]):Metric {
  if(x.length<3)return {value:null,status:'INSUFFICIENT'}
  const mx=mean(x),my=mean(y), dx=x.map(v=>v-mx),dy=y.map(v=>v-my)
  const xx=dx.reduce((s,v)=>s+v*v,0), yy=dy.reduce((s,v)=>s+v*v,0)
  if(xx===0||yy===0)return {value:null,status:'CONSTANT'}
  const xy=dx.reduce((s,v,i)=>s+v*dy[i]!,0)
  return {value:xy/Math.sqrt(xx*yy),status:'OK'}
}
function ranks(a:readonly number[]):number[] {
  const order=a.map((v,i)=>({v,i})).sort((x,y)=>x.v-y.v||x.i-y.i), out=Array(a.length)
  for(let i=0;i<order.length;){
    let j=i+1;while(j<order.length&&order[j]!.v===order[i]!.v)j++
    const rank=((i+1)+j)/2
    for(let k=i;k<j;k++)out[order[k]!.i]=rank
    i=j
  }
  return out
}
function metricOf(a:readonly number[]):Metric {
  if(a.length<2)return {value:null,status:'INSUFFICIENT'}
  const m=mean(a),s=sd(a)
  if(s===0)return {value:null,status:'CONSTANT'}
  return {value:m/s,status:'OK'}
}
function namespace(r:FactorRow):string {
  return JSON.stringify([r.engine,r.market,r.feed,r.interval,r.currency,r.priceBasis,r.factorId])
}
function transform(rows:readonly FactorRow[], options:Required<Omit<AnalysisOptions,'sourceHash'>>):Transformed[] {
  const symbols=new Set<string>()
  for(const r of rows){
    need(['BIST','US','OPT'].includes(r.engine),'engine')
    need([r.market,r.feed,r.currency,r.symbol,r.factorId].every(s=>typeof s==='string'&&s.length>0&&s.length<=128),'identity')
    need(['1d','1w','15m'].includes(r.interval)&&['RAW','PIT_ADJUSTED'].includes(r.priceBasis),'basis')
    need(safeTime(r.asOf)&&safeTime(r.knownAt)&&r.knownAt<=r.asOf,'feature PIT')
    need(!symbols.has(r.symbol),'duplicate symbol');symbols.add(r.symbol)
    need(r.value===null||finite(r.value),'factor value')
    for(const [h,l] of Object.entries(r.forward)){
      need(Number.isSafeInteger(Number(h))&&Number(h)>0,'horizon')
      need(safeTime(l.knownAt)&&l.knownAt>r.asOf,'forward label chronology')
      need(l.value===null||finite(l.value),'forward label')
    }
  }
  const valid=rows.filter(r=>r.value!==null).map(r=>r.value!)
  if(valid.length<3)return rows.map(r=>({symbol:r.symbol,sector:r.sector,raw:r.value,winsorized:r.value,standardized:null,status:'MISSING'}))
  const low=quantile(valid,options.lowerQuantile), high=quantile(valid,options.upperQuantile)
  const clipped=new Map<string,number>()
  for(const r of rows)if(r.value!==null)clipped.set(r.symbol,Math.max(low,Math.min(high,r.value)))
  const usable=rows.filter(r=>clipped.has(r.symbol)&&!(options.neutralizeSector&&(!r.sector||r.sector.trim()==='')))
  const residual=new Map<string,number>()
  if(options.neutralizeSector){
    const groups=new Map<string,FactorRow[]>()
    for(const r of usable){const k=r.sector!;groups.set(k,[...(groups.get(k)??[]),r])}
    for(const group of groups.values()){
      const center=mean(group.map(r=>clipped.get(r.symbol)!))
      for(const r of group)residual.set(r.symbol,clipped.get(r.symbol)!-center)
    }
  }else{
    const center=options.neutralizeMarket?mean(usable.map(r=>clipped.get(r.symbol)!)):0
    for(const r of usable)residual.set(r.symbol,clipped.get(r.symbol)!-center)
  }
  const vals=usable.map(r=>residual.get(r.symbol)!)
  const center=mean(vals), spread=sd(vals)
  return rows.map(r=>{
    if(r.value===null)return {symbol:r.symbol,sector:r.sector,raw:null,winsorized:null,standardized:null,status:'MISSING'}
    if(options.neutralizeSector&&(!r.sector||r.sector.trim()===''))return {symbol:r.symbol,sector:r.sector,raw:r.value,winsorized:clipped.get(r.symbol)!,standardized:null,status:'MISSING_SECTOR'}
    const w=clipped.get(r.symbol)!,v=residual.get(r.symbol)
    return {symbol:r.symbol,sector:r.sector,raw:r.value,winsorized:w,standardized:v===undefined?null:spread===0?0:(v-center)/spread,status:v===undefined?'MISSING':spread===0?'CONSTANT':'OK'}
  })
}

export function analyzeFactor(rows:readonly FactorRow[],options:AnalysisOptions) {
  need(rows.length>0&&rows.length<=10000,'row bound')
  need(/^[0-9a-f]{64}$/.test(options.sourceHash),'source hash')
  const lower=options.lowerQuantile??0.01,upper=options.upperQuantile??0.99
  need(finite(lower)&&finite(upper)&&lower>=0&&upper<=1&&lower<upper,'quantiles')
  const config={lowerQuantile:lower,upperQuantile:upper,neutralizeMarket:options.neutralizeMarket??true,neutralizeSector:options.neutralizeSector??true,topN:options.topN??10}
  need(Number.isSafeInteger(config.topN)&&config.topN>0,'topN')
  const keys=new Set(rows.map(namespace));need(keys.size===1,'mixed namespace')
  const dates=[...new Set(rows.map(r=>r.asOf))].sort((a,b)=>a-b)
  const snapshots=dates.map(asOf=>{
    const cross=rows.filter(r=>r.asOf===asOf)
    const transformed=transform(cross,config)
    const labels=[...new Set(cross.flatMap(r=>Object.keys(r.forward).map(Number)))].sort((a,b)=>a-b)
    const bySymbol=new Map(cross.map(r=>[r.symbol,r]))
    const metrics=labels.map(h=>{
      const pairs=transformed.flatMap(t=>{
        const label=bySymbol.get(t.symbol)!.forward[h]
        return t.standardized!==null&&label?.value!==null&&label?.value!==undefined?[{x:t.standardized,y:label.value}]:[]
      })
      return {horizon:h,n:pairs.length,ic:pearson(pairs.map(p=>p.x),pairs.map(p=>p.y)),rankIc:pearson(ranks(pairs.map(p=>p.x)),ranks(pairs.map(p=>p.y)))}
    })
    return {asOf,n:cross.length,coverage:{ok:transformed.filter(t=>t.status==='OK').length,missing:transformed.filter(t=>t.status==='MISSING').length,missingSector:transformed.filter(t=>t.status==='MISSING_SECTOR').length,constant:transformed.filter(t=>t.status==='CONSTANT').length},rows:transformed,metrics}
  })
  const horizons=[...new Set(snapshots.flatMap(s=>s.metrics.map(m=>m.horizon)))].sort((a,b)=>a-b)
  const decay=horizons.map(h=>{
    const ms=snapshots.flatMap(s=>s.metrics.filter(m=>m.horizon===h))
    const ic=ms.flatMap(m=>m.ic.value===null?[]:[m.ic.value]),rank=ms.flatMap(m=>m.rankIc.value===null?[]:[m.rankIc.value])
    return {horizon:h,dates:ic.length,meanIc:ic.length?mean(ic):null,meanRankIc:rank.length?mean(rank):null,icir:metricOf(ic),rankIcir:metricOf(rank)}
  })
  const turnover=snapshots.slice(1).map((current,i)=>{
    const prev=snapshots[i]!
    const select=(s:typeof current)=>new Set(s.rows.filter(r=>r.status==='OK'&&r.standardized!==null).sort((a,b)=>b.standardized!-a.standardized!||a.symbol.localeCompare(b.symbol)).slice(0,config.topN).map(r=>r.symbol))
    const a=select(prev),b=select(current),overlap=[...a].filter(x=>b.has(x)).length,denom=Math.max(a.size,b.size)
    return {from:prev.asOf,to:current.asOf,topN:config.topN,previous:a.size,current:b.size,overlap,replacementRate:denom?1-overlap/denom:null,status:denom?'OK':'INSUFFICIENT'}
  })
  const identityRows=rows.map(r=>({engine:r.engine,market:r.market,feed:r.feed,interval:r.interval,currency:r.currency,priceBasis:r.priceBasis,factorId:r.factorId,symbol:r.symbol,sector:r.sector,asOf:r.asOf,knownAt:r.knownAt,value:r.value,forward:r.forward}))
  const result={version:ANALYSIS_VERSION,namespace:[...keys][0],sourceHash:options.sourceHash,config,snapshots,decay,turnover}
  return Object.freeze({...result,hash:createHash('sha256').update(JSON.stringify({result,identityRows})).digest('hex')})
}
