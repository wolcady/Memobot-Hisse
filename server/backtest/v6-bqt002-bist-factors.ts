import {createHash} from 'node:crypto'
import {BistPit} from '../bist/pit-universe.ts'
import {FinancialPit,amount,type Filing} from '../fundamental/financial-pit.ts'
import {factors,type Series,type Financial} from './v6-fac001-factors.ts'
import {analyzeFactor,type FactorRow} from './v6-fac002-analysis.ts'
import {buildBistMarketSnapshot,type BistMarketInput} from './v6-bqt001-bist-market.ts'

const VERSION='bqt002.v1'
const KEYS=['value','quality','momentum','liquidity','earningsRevision','regimeExposure'] as const
type Key=typeof KEYS[number]
type Known<T>={knownAt:number;sourceHash:string;value:T}
type Forecast={targetEnd:number;eps:number;currency:'TRY';basisId:string;sourceId:string}
type Member={
 instrumentId:string; raw:Series; adjusted?:Series; sourceHash:string
 sector?:Known<string>; baseline?:Known<{fundamental:number;technical:number;combined:number}>
 financial?:{filings:readonly Filing[];mode:Filing['mode'];sourceId:string;scope:Filing['scope'];sourceHash:string}
 forecasts?:readonly Known<Forecast>[]
}
export type BistFactorInput={asOf:number;expectedSeq:number;feed:string;sourceHash:string;universe:BistPit;index?:string;members:readonly Member[];benchmark?:Series;market?:BistMarketInput}
const finite=Number.isFinite
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function need(ok:unknown,msg:string):asserts ok{if(!ok)throw new Error('BQT002: '+msg)}
const time=(n:number)=>Number.isSafeInteger(n)&&n>=0
const digest=(s:string)=>/^[0-9a-f]{64}$/.test(s)
function known<T>(row:Known<T>|undefined,asOf:number):T|null{
 if(!row)return null
 need(time(row.knownAt)&&digest(row.sourceHash),'PIT metadata')
 return row.knownAt<=asOf?row.value:null
}
function financial(m:Member,cutoff:string):Financial[]{
 if(!m.financial)return []
 const f=m.financial
 need(digest(f.sourceHash)&&f.filings.length<=100,'financial lineage/bound')
 need(f.filings.every(x=>x.instrumentId===m.instrumentId&&x.sourceId===f.sourceId&&x.scope===f.scope),'financial cohort')
 const archive=new FinancialPit(f.filings,f.mode)
 const latest=archive.archive().filter(x=>x.publishedAt<=cutoff&&x.observedAt<=cutoff).sort((a,b)=>b.period.end.localeCompare(a.period.end))[0]
 if(!latest)return []
 const selected=archive.asOf(m.instrumentId,f.sourceId,f.scope,latest.period,cutoff)
 if(selected.status!=='READY'||selected.filing.currency!=='TRY')return []
 const x=selected.filing, get=(section:'BALANCE'|'INCOME',field:string)=>amount(x,x.period,section,field)??NaN
 // Canonical normalized fields must be mapped by the upstream BDA adapter; no guesses.
 // Shares count is a count (not a currency amount), so undo the statement unit multiplier.
 return [{periodEnd:Date.parse(x.period.end),knownAt:Date.parse(x.observedAt),currency:x.currency,equity:get('BALANCE','equity'),assets:get('BALANCE','assets'),debt:get('BALANCE','debt'),netIncome:get('INCOME','netIncome'),revenue:get('INCOME','revenue'),priorComparableRevenue:NaN,shares:get('BALANCE','shares')/x.unit}]
}
function revision(rows:readonly Known<Forecast>[],asOf:number):number|null{
 need(rows.length<=100,'forecast bound')
 const latest=rows.filter(r=>known(r,asOf)!==null).sort((a,b)=>b.knownAt-a.knownAt)
 for(const r of latest){const x=r.value;need(time(x.targetEnd)&&finite(x.eps)&&x.currency==='TRY'&&!!x.basisId&&!!x.sourceId,'forecast contract')}
 const a=latest[0];if(!a||a.value.targetEnd<=asOf)return null
 const same=latest.filter(r=>r.value.targetEnd===a.value.targetEnd&&r.value.sourceId===a.value.sourceId&&r.value.basisId===a.value.basisId)
 need(new Set(same.map(x=>x.knownAt)).size===same.length,'duplicate forecast vintage')
 const b=same[1];if(!b||b.value.eps===0)return null
 const v=(a.value.eps-b.value.eps)/Math.abs(b.value.eps)
 return finite(v)?v:null
}
function series(s:Series,symbol:string,feed:string,basis:Series['priceBasis']){
 need(s.engine==='BIST'&&s.symbol===symbol&&s.currency==='TRY'&&s.interval==='1d'&&s.feed===feed&&s.priceBasis===basis,'series cohort')
}
export function buildBistFactors(input:BistFactorInput){
 const {asOf,expectedSeq,feed,sourceHash}=input
 need(time(asOf)&&time(expectedSeq)&&digest(sourceHash)&&!!feed,'snapshot identity')
 need(input.members.length<=2000&&input.members.reduce((n,m)=>n+m.raw.bars.length+(m.adjusted?.bars.length??0),0)<=400000,'member/bar bound')
 const cutoff=new Date(asOf).toISOString(),universe=input.universe.universe({effectiveAt:cutoff,knownAt:cutoff},input.index)
 need(universe.members.length<=2000,'universe bound')
 const byId=new Map(input.members.map(m=>[m.instrumentId,m]));need(byId.size===input.members.length,'duplicate instrument')
 const eligible=new Set(universe.members.map(m=>m.instrumentId))
 need(input.members.every(m=>eligible.has(m.instrumentId)),'non-PIT member')
 if(input.benchmark)series(input.benchmark,'XU100',feed,'PIT_ADJUSTED')
 const marketMomentum=input.benchmark?factors({series:input.benchmark,asOf,expectedSeq,sourceHash}).values.momentum20.value:null
 const market=input.market?(need(input.market.asOf===asOf&&input.market.horizon===20,'market snapshot cohort'),buildBistMarketSnapshot(input.market)):null
 const regime=market?.regime as {adx?:{status:string;regime:string}}|undefined
 const lastMarketBar=input.market?.indexBars.bist100.filter(b=>b.at<=asOf&&b.knownAt<=asOf).at(-1)
 const direction=lastMarketBar?.seq===expectedSeq&&regime?.adx?.status==='OK'?(regime.adx.regime==='TREND_UP'?1:regime.adx.regime==='TREND_DOWN'?-1:regime.adx.regime==='RANGE'?0:null):null
 const rows=universe.members.map(u=>{
  const m=byId.get(u.instrumentId)
  const raw=Object.fromEntries(KEYS.map(k=>[k,null])) as Record<Key,number|null>
  const empty={instrumentId:u.instrumentId,symbol:u.symbol,sector:null as string|null,legacy:null as {fundamental:number;technical:number;combined:number}|null,raw,marketBeta:null as number|null,marketAdjustedMomentum:null as number|null,lineage:null as unknown}
  if(!m)return empty
  need(digest(m.sourceHash),'member lineage')
  series(m.raw,u.symbol,feed,'RAW')
  const sector=known(m.sector,asOf),legacy=known(m.baseline,asOf)
  need(sector===null||typeof sector==='string'&&sector.trim().length>0&&sector.length<=128,'sector')
  if(legacy)need([legacy.fundamental,legacy.technical,legacy.combined].every(x=>finite(x)&&x>=0&&x<=100),'legacy score')
  const base=factors({series:m.raw,asOf,expectedSeq,sourceHash:m.sourceHash,financials:financial(m,cutoff)})
  raw.value=base.values.valueBookPrice.value;raw.quality=base.values.qualityEquityAssets.value
  raw.liquidity=base.values.liquidityNotional20.value
  let beta:number|null=null,adjustedHash:string|null=null
  if(m.adjusted){
   series(m.adjusted,u.symbol,feed,'PIT_ADJUSTED')
   const a=factors({series:m.adjusted,benchmark:input.benchmark,asOf,expectedSeq,sourceHash:m.sourceHash})
   raw.momentum=a.values.momentum20.value;beta=a.values.beta20.value;adjustedHash=a.hash
   // Directional beta exposure is a research feature, not a learned regime weight.
   if(direction!==null&&beta!==null&&finite(direction*beta))raw.regimeExposure=direction*beta
  }
  raw.earningsRevision=revision(m.forecasts??[],asOf)
  const residual=beta!==null&&raw.momentum!==null&&marketMomentum!==null?raw.momentum-beta*marketMomentum:null
  return {...empty,sector,legacy,marketBeta:beta,marketAdjustedMomentum:residual!==null&&finite(residual)?residual:null,lineage:{sourceHash:m.sourceHash,raw:base.hash,adjusted:adjustedHash,financial:m.financial?.sourceHash??null,sector:sector===null?null:m.sector?.sourceHash,baseline:legacy===null?null:m.baseline?.sourceHash,forecasts:(m.forecasts??[]).filter(r=>r.knownAt<=asOf).map(r=>r.sourceHash).sort()}}
 })
 // Market cross-section centering and sector residuals reuse FAC-002. The market beta
 // remains explicit for downstream beta/portfolio neutrality, not a claim of zero beta.
 const out=rows.map(r=>({...r,standardized:Object.fromEntries(KEYS.map(k=>[k,null])) as Record<Key,number|null>}))
 for(const key of KEYS){
  const value=(r:typeof rows[number])=>key==='momentum'?r.marketAdjustedMomentum:r.raw[key]
  const counts=new Map<string,number>()
  for(const r of rows)if(r.sector&&value(r)!==null)counts.set(r.sector,(counts.get(r.sector)??0)+1)
  const data:FactorRow[]=rows.map(r=>({engine:'BIST',market:'BIST',feed,interval:'1d',currency:'TRY',priceBasis:key==='momentum'||key==='regimeExposure'?'PIT_ADJUSTED':'RAW',symbol:r.symbol,sector:r.sector&&counts.get(r.sector)!>=2?r.sector:null,factorId:key,asOf,knownAt:asOf,value:value(r),forward:{}}))
  if(!data.length)continue
  const result=analyzeFactor(data,{sourceHash,neutralizeMarket:true,neutralizeSector:true})
  result.snapshots[0].rows.forEach((r,i)=>{if(r.status==='OK'&&finite(r.standardized!))out[i].standardized[key]=r.standardized})
 }
 const coverage=Object.fromEntries(KEYS.map(k=>[k,{raw:out.filter(r=>r.raw[k]!==null).length,standardized:out.filter(r=>r.standardized[k]!==null).length}]))
 const body={version:VERSION,engine:'BIST',asOf,expectedSeq,feed,sourceHash,universe:{coverage:universe.coverage,survivorshipRisk:universe.survivorshipRisk,unresolved:universe.unresolved,index:input.index??null},marketHash:market?.hash??null,marketMomentum,regimeDirection:direction,rows:out,coverage,limitations:{scientific:'NOT_ESTABLISHED',rights:'UNKNOWN',portfolioBetaNeutral:'NOT_ESTABLISHED',execution:'PAPER_ONLY_NO_ORDERS'}}
 return {...body,hash:hash(body)}
}
