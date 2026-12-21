import type {FactQuery,SecPitArchive} from '../us/uda-004-sec-pit.ts'
import type {FactorRow} from './v6-fac002-analysis.ts'
import {analyzeFactor} from './v6-fac002-analysis.ts'
import type {Series} from './v6-fac001-factors.ts'

export const UQT002_VERSION='uqt002.v1'
export type UsMetric='valueBookPrice'|'qualityEquityAssets'|'profitabilityROA'|'momentum20'|'reversal1'|'earningsDrift20'
export type UsMember={instrumentId:string;symbol:string;sector:string|null;series:Series;benchmark:Series;legacyV5Score:number|null;facts:Partial<Record<'equity'|'assets'|'netIncome'|'shares',FactQuery>>;earnings?:{announcedAt:number;knownAt:number;consensusKnownAt:number;bars:readonly {at:number;knownAt:number;close:number}[];benchmarkBars:readonly {at:number;knownAt:number;close:number}[]}}
type Value={value:number|null;status:'OK'|'MISSING'}
const missing:Value={value:null,status:'MISSING'}
function amount(a:SecPitArchive,q:FactQuery|undefined,asOf:string):number|null {if(!q)return null;const r=a.select({...q,asOf});return r.status==='READY'&&Number.isFinite(r.fact.value)?r.fact.value:null}
function put(n:number|null):Value{return n!==null&&Number.isFinite(n)?{value:n,status:'OK'}:missing}
export function scoreUsFactors(x:{archive:SecPitArchive;members:readonly UsMember[];asOf:number;asOfIso:string;feed:string;sourceHash:string}){
 const {archive,members,asOf,asOfIso,feed,sourceHash}=x
 if(!Number.isSafeInteger(asOf)||members.length<2||new Set(members.map(m=>m.instrumentId)).size!==members.length)throw new Error('UQT002_INVALID_UNIVERSE')
 const rows:FactorRow[]=[],legacy:Record<string,number|null>={}
 for(const m of members){
  const s=m.series;if(s.engine!=='US'||s.feed!==feed||s.interval!=='1d'||s.currency!=='USD'||m.benchmark.engine!=='US'||m.benchmark.feed!==feed||m.benchmark.currency!=='USD')throw new Error('UQT002_COHORT_MISMATCH')
  const equity=amount(archive,m.facts.equity,asOfIso),assets=amount(archive,m.facts.assets,asOfIso),income=amount(archive,m.facts.netIncome,asOfIso),shares=amount(archive,m.facts.shares,asOfIso)
  const bars=s.bars.filter(b=>b.at<=asOf&&b.knownAt<=asOf),last=bars.at(-1)
  const values:Record<UsMetric,Value>={valueBookPrice:missing,qualityEquityAssets:missing,profitabilityROA:missing,momentum20:missing,reversal1:missing,earningsDrift20:missing}
  if(equity!==null&&assets!==null&&assets>0){values.qualityEquityAssets=put(equity/assets);if(income!==null)values.profitabilityROA=put(income/assets)}
  if(equity!==null&&shares!==null&&shares>0&&last&&s.priceBasis==='RAW')values.valueBookPrice=put(equity/shares/last.close)
  if(bars.length>=21){values.momentum20=put(last!.close/bars.at(-21)!.close-1);values.reversal1=put(1-last!.close/bars.at(-2)!.close)}
  const e=m.earnings
  if(e&&e.announcedAt<=asOf&&e.knownAt<=asOf&&e.consensusKnownAt<e.announcedAt){
   const a=e.bars.filter(b=>b.at>=e.announcedAt&&b.at<=asOf&&b.knownAt<=asOf),b=e.benchmarkBars.filter(q=>q.at>=e.announcedAt&&q.at<=asOf&&q.knownAt<=asOf)
   if(a.length>=21&&b.length>=21&&a.slice(-21).every((q,i)=>q.at===b.slice(-21)[i]!.at))values.earningsDrift20=put(a.at(-1)!.close/a.at(-21)!.close-1-(b.at(-1)!.close/b.at(-21)!.close-1))
  }
  legacy[m.symbol]=m.legacyV5Score
  for(const k of Object.keys(values) as UsMetric[])rows.push({engine:'US',market:'US',feed,interval:'1d',currency:'USD',priceBasis:s.priceBasis,symbol:m.symbol,sector:m.sector,factorId:k,asOf,knownAt:asOf,value:values[k].value,forward:{}})
 }
 const analyses=Object.fromEntries((['valueBookPrice','qualityEquityAssets','profitabilityROA','momentum20','reversal1','earningsDrift20'] as UsMetric[]).map(k=>[k,analyzeFactor(rows.filter(r=>r.factorId===k),{sourceHash,neutralizeMarket:true,neutralizeSector:true})]))
 return Object.freeze({version:UQT002_VERSION,asOf,feed,sourceHash,legacyV5Baseline:Object.freeze(legacy),analyses:Object.freeze(analyses),activation:'DISABLED' as const,orders:'DISABLED' as const})
}
