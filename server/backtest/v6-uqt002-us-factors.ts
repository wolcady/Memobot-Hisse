import type {FactQuery, PitResult, SecPitArchive} from '../us/uda-004-sec-pit.ts'
import type {FactorRow} from './v6-fac002-analysis.ts'
import {analyzeFactor} from './v6-fac002-analysis.ts'
import type {Series} from './v6-fac001-factors.ts'

export const UQT002_VERSION='uqt002.v1'
export type UsMetric='valueBookPrice'|'qualityEquityAssets'|'profitabilityROA'|'momentum20'|'reversal1'|'earningsDrift20'
export type UsMember={
 instrumentId:string;symbol:string;sector:string|null;series:Series;benchmark:Series;legacyV5Score:number|null;
 facts:Partial<Record<'equity'|'assets'|'netIncome'|'shares',FactQuery>>;
 earnings?:{announcedAt:number;knownAt:number;consensusKnownAt:number;consensusSurprise:number;
  bars:readonly {at:number;knownAt:number;close:number}[];benchmarkBars:readonly {at:number;knownAt:number;close:number}[]}
}
type Value={value:number|null;status:'OK'|'MISSING'}
const missing:Value={value:null,status:'MISSING'}
function select(a:SecPitArchive,q:FactQuery|undefined,asOf:string):PitResult|undefined{
 if(!q)return undefined
 return a.select({...q,asOf})
}
function value(r:PitResult|undefined):number|null {
 return r?.status==='READY'&&Number.isFinite(r.fact.value)?r.fact.value:null
}
function sameAccession(a:PitResult|undefined,b:PitResult|undefined):boolean{
 return a?.status==='READY'&&b?.status==='READY'&&a.fact.accession===b.fact.accession&&
  a.filing.cik===b.filing.cik&&a.filing.reportDate===b.filing.reportDate&&a.filing.form===b.filing.form&&a.filing.filed===b.filing.filed
}
function put(n:number|null):Value{return n!==null&&Number.isFinite(n)?{value:n,status:'OK'}:missing}
function ranks(values:number[]):number[]{
 const order=values.map((value,index)=>({value,index})).sort((a,b)=>a.value-b.value||a.index-b.index),out=Array(values.length)
 for(let i=0;i<order.length;){let j=i+1;while(j<order.length&&order[j]!.value===order[i]!.value)j++;const rank=((i+1)+j)/2;for(let k=i;k<j;k++)out[order[k]!.index]=rank;i=j}
 return out
}
function rankAgreement(a:number[],b:number[]){
 if(a.length<3)return {n:a.length,spearman:null,status:'INSUFFICIENT' as const}
 const x=ranks(a),y=ranks(b),mx=x.reduce((s,v)=>s+v,0)/x.length,my=y.reduce((s,v)=>s+v,0)/y.length
 const dx=x.map(v=>v-mx),dy=y.map(v=>v-my),xx=dx.reduce((s,v)=>s+v*v,0),yy=dy.reduce((s,v)=>s+v*v,0)
 if(xx===0||yy===0)return {n:a.length,spearman:null,status:'CONSTANT' as const}
 return {n:a.length,spearman:dx.reduce((s,v,i)=>s+v*dy[i]!,0)/Math.sqrt(xx*yy),status:'OK' as const}
}
type EventBar={at:number;knownAt:number;close:number}
function eventWindow(bars:readonly EventBar[],eventAt:number,asOf:number):EventBar[]|null{
 if(bars.length>10000)return null
 let previous=-1
 for(const b of bars){
  if(!Number.isSafeInteger(b.at)||!Number.isSafeInteger(b.knownAt)||b.knownAt<b.at||b.at<=previous||!Number.isFinite(b.close)||b.close<=0)return null
  previous=b.at
 }
 const eligible=bars.filter(b=>b.at>=eventAt&&b.at<=asOf&&b.knownAt<=asOf)
 return eligible.length>=21?eligible.slice(-21):null
}
export function scoreUsFactors(x:{archive:SecPitArchive;members:readonly UsMember[];asOf:number;asOfIso:string;feed:string;sourceHash:string}){
 const {archive,members,asOf,asOfIso,feed,sourceHash}=x
 if(!Number.isSafeInteger(asOf)||Date.parse(asOfIso)!==asOf)throw new Error('UQT002_CUTOFF_MISMATCH')
 if(members.length<2||new Set(members.map(m=>m.instrumentId)).size!==members.length||new Set(members.map(m=>m.symbol)).size!==members.length)throw new Error('UQT002_INVALID_UNIVERSE')
 if(new Set(members.map(m=>m.series.priceBasis)).size!==1||new Set(members.map(m=>m.benchmark.symbol)).size!==1)throw new Error('UQT002_BENCHMARK_COHORT')
 const rows:FactorRow[]=[],legacy:Record<string,number|null>={}
 for(const m of members){
  const s=m.series,bm=m.benchmark
  if(s.engine!=='US'||s.feed!==feed||s.interval!=='1d'||s.currency!=='USD'||bm.engine!=='US'||bm.feed!==feed||bm.interval!=='1d'||bm.currency!=='USD'||bm.symbol===s.symbol||bm.priceBasis!==s.priceBasis)throw new Error('UQT002_COHORT_MISMATCH')
  const eqR=select(archive,m.facts.equity,asOfIso),assetR=select(archive,m.facts.assets,asOfIso),incomeR=select(archive,m.facts.netIncome,asOfIso),sharesR=select(archive,m.facts.shares,asOfIso)
  const equity=value(eqR),assets=value(assetR),income=value(incomeR),shares=value(sharesR)
  const bars=s.bars.filter(b=>b.at<=asOf&&b.knownAt<=asOf&&Number.isFinite(b.close)&&b.close>0),last=bars.at(-1)
  const out:Record<UsMetric,Value>={valueBookPrice:missing,qualityEquityAssets:missing,profitabilityROA:missing,momentum20:missing,reversal1:missing,earningsDrift20:missing}
  if(equity!==null&&assets!==null&&assets>0&&sameAccession(eqR,assetR)&&eqR?.status==='READY'&&assetR?.status==='READY'&&eqR.fact.unit===assetR.fact.unit){
   out.qualityEquityAssets=put(equity/assets)
   if(income!==null&&sameAccession(eqR,incomeR)&&eqR?.status==='READY'&&incomeR?.status==='READY'&&eqR.fact.unit===incomeR.fact.unit)out.profitabilityROA=put(income/assets)
  }
  if(equity!==null&&shares!==null&&shares>0&&last&&s.priceBasis==='RAW'&&sameAccession(eqR,sharesR))out.valueBookPrice=put(equity/shares/last.close)
  if(bars.length>=21){out.momentum20=put(last!.close/bars.at(-21)!.close-1);out.reversal1=put(1-last!.close/bars.at(-2)!.close)}
  const e=m.earnings
  if(e&&e.announcedAt<=asOf&&e.knownAt<=asOf&&e.consensusKnownAt<e.announcedAt&&Number.isFinite(e.consensusSurprise)){
   const a=eventWindow(e.bars,e.announcedAt,asOf),z=eventWindow(e.benchmarkBars,e.announcedAt,asOf)
   if(a&&z&&a.every((q,i)=>q.at===z[i]!.at)){
    const r=a.at(-1)!.close/a[0]!.close-1,br=z.at(-1)!.close/z[0]!.close-1
    out.earningsDrift20=put(e.consensusSurprise*(r-br))
   }
  }
  legacy[m.symbol]=m.legacyV5Score
  for(const k of Object.keys(out) as UsMetric[])rows.push({engine:'US',market:'US',feed,interval:'1d',currency:'USD',priceBasis:s.priceBasis,symbol:m.symbol,sector:m.sector,factorId:k,asOf,knownAt:asOf,value:out[k].value,forward:{}})
 }
 const analyses=Object.fromEntries((['valueBookPrice','qualityEquityAssets','profitabilityROA','momentum20','reversal1','earningsDrift20'] as UsMetric[]).map(k=>[k,analyzeFactor(rows.filter(r=>r.factorId===k),{sourceHash,neutralizeMarket:true,neutralizeSector:true})]))
 const v5BaselineRankAgreement=Object.fromEntries((['valueBookPrice','qualityEquityAssets','profitabilityROA','momentum20','reversal1','earningsDrift20'] as UsMetric[]).map(k=>{
  const transformed=(analyses[k] as any).snapshots.flatMap((snapshot:any)=>snapshot.rows)
  const paired=transformed.filter((r:any)=>r.standardized!==null&&legacy[r.symbol]!==null&&Number.isFinite(legacy[r.symbol]))
  return [k,rankAgreement(paired.map((r:any)=>r.standardized),paired.map((r:any)=>legacy[r.symbol]!))]
 }))
 return Object.freeze({version:UQT002_VERSION,asOf,feed,sourceHash,legacyV5Baseline:Object.freeze(legacy),v5BaselineRankAgreement:Object.freeze(v5BaselineRankAgreement),analyses:Object.freeze(analyses),activation:'DISABLED' as const,orders:'DISABLED' as const})
}
