/** ODA-004 synthetic decision evidence only; no provider, persistence, execution or observed replay. */
import { createHash } from 'node:crypto'
import { evaluatePitChain } from './oda-003-pit-chain.ts'
import type { Chain, Query, Stamp, Contract, Quote, OpenInterest } from './oda-003-pit-chain.ts'

export type Underlying = Stamp & { underlyingId:string; feed:'SYNTHETIC'; price:number }
export type Analytics = Stamp & { contractId:string; feed:'SYNTHETIC'; underlyingEventId:string; underlyingSourceId:string; quoteEventId:string; quoteSourceId:string; model:string; iv:number|null; delta:number|null; gamma:number|null; theta:number|null; vega:number|null; rho:number|null }
export type ArchiveInput = { decisionId:string; chain:Chain; query:Query; underlying:Underlying|null; analytics:Analytics[]; maxAnalyticsAgeMs:number; maxUnderlyingAgeMs:number }
const id=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(v)
const utc=(v:string)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const visible=(s:Stamp|undefined|null,at:string)=>!!s&&id(s.sourceId)&&id(s.eventId)&&utc(s.eventAt)&&s.availableAt!==null&&utc(s.availableAt)&&utc(s.observedAt)&&s.eventAt<=s.availableAt&&s.availableAt<=s.observedAt&&s.observedAt<=at
const positive=(v:number)=>Number.isFinite(v)&&v>0
const fresh=(at:string,cutoff:string,ms:number)=>Date.parse(cutoff)-Date.parse(at)<=ms
const sortId=(a:string,b:string)=>a<b?-1:a>b?1:0
// Canonical JSON for this version: sorted object keys, preserved array order, finite numbers only.
function canonical(v:unknown):string{
 if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v)
 if(typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v)
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']'
 if(typeof v==='object'&&v!==null&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)){
  const obj=v as Record<string,unknown>
  return '{'+Object.keys(obj).sort(sortId).map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}'
 }
 throw Error('NON_CANONICAL_INPUT')
}
const hash=(v:unknown)=>createHash('sha256').update(canonical(v),'utf8').digest('hex')
const clone=<T>(v:T):T=>JSON.parse(canonical(v)) as T
const validAnalytics=(a:Analytics)=>positive(a.iv??0)&&typeof a.delta==='number'&&Number.isFinite(a.delta)&&a.delta>=-1&&a.delta<=1&&typeof a.gamma==='number'&&Number.isFinite(a.gamma)&&a.gamma>=0&&typeof a.vega==='number'&&Number.isFinite(a.vega)&&a.vega>=0&&typeof a.theta==='number'&&Number.isFinite(a.theta)&&typeof a.rho==='number'&&Number.isFinite(a.rho)&&id(a.model)
type Candidate = { id:string; status:'ELIGIBLE'|'REJECTED'; reasons:string[]; contracts:Contract[]; quotes:Quote[]; openInterest:OpenInterest[]; analytics:Analytics[] }
function group<T>(rows:readonly T[],key:(v:T)=>string){const m=new Map<string,T[]>();for(const r of rows){const k=key(r),a=m.get(k)??[];a.push(r);m.set(k,a)}return m}
function sorted<T>(rows:T[]){return [...rows].sort((a,b)=>sortId(canonical(a),canonical(b)))}
export function buildDecisionEvidence(input:ArchiveInput){
 const {decisionId,chain,query,underlying,analytics,maxAnalyticsAgeMs,maxUnderlyingAgeMs}=input
 if(!id(decisionId)||!utc(query.asOf)||!utc(query.eventThrough)||!positive(maxAnalyticsAgeMs)||!positive(maxUnderlyingAgeMs))throw Error('INVALID_ARCHIVE_SCOPE')
 // No observed payload is serialised, not even a failed candidate or digest.
 if(chain.feed!=='SYNTHETIC'||query.feed!=='SYNTHETIC'||chain.quotes.some(q=>q.feed!=='SYNTHETIC')||chain.openInterest.some(o=>o.feed!=='SYNTHETIC')||(underlying&&underlying.feed!=='SYNTHETIC')||analytics.some(a=>a.feed!=='SYNTHETIC'))throw Error('OBSERVED_ARCHIVE_DISABLED')
 const lists=[chain.expectedIds??[],chain.contracts,chain.quotes,chain.openInterest,chain.events,analytics]
 if(lists.some(a=>a.length>20000))throw Error('ARCHIVE_INPUT_LIMIT')
 const allIds=[...new Set([...chain.expectedIds??[],...chain.contracts.map(r=>r.id),...chain.quotes.map(r=>r.contractId),...chain.openInterest.map(r=>r.contractId),...analytics.map(r=>r.contractId)])].sort(sortId)
 if(allIds.length>20000||allIds.some(k=>!id(k)))throw Error('ARCHIVE_ID_LIMIT_OR_INVALID')
 const chainResult=evaluatePitChain(chain,query)
 const cs=group(chain.contracts,r=>r.id),qs=group(chain.quotes,r=>r.contractId),os=group(chain.openInterest,r=>r.contractId),as=group(analytics,r=>r.contractId)
 const expected=new Set(chain.expectedIds??[]),eligible=new Set(chainResult.eligible.map(r=>r.contract.id)),rejected=group(chainResult.rejected,r=>r.id)
 const uKnown=visible(underlying,query.asOf)&&underlying?.underlyingId===query.scope.underlyingId
 const uValid=uKnown&&underlying!==null&&positive(underlying.price)&&fresh(underlying.eventAt,query.asOf,maxUnderlyingAgeMs)
 const candidates:Candidate[]=allIds.map<Candidate>(k=>{
  const contracts=cs.get(k)??[],quotes=qs.get(k)??[],oi=os.get(k)??[],av=as.get(k)??[]
  const knownContracts=contracts.filter(c=>visible(c.listed,query.asOf)).map(c=>({...c,delisted:visible(c.delisted,query.asOf)?c.delisted:null}))
  const knownQuotes=quotes.filter(q=>visible(q,query.asOf)),knownOi=oi.filter(o=>visible(o,query.asOf)),knownAnalytics=av.filter(a=>visible(a,query.asOf))
  const reasons=new Set((rejected.get(k)??[]).map(r=>r.reason))
  if(!expected.has(k))reasons.add('UNEXPECTED_CANDIDATE')
  if(!contracts.length)reasons.add('MISSING_CONTRACT')
  if(contracts.length>1)reasons.add('DUPLICATE_CONTRACT')
  if(!eligible.has(k))reasons.add(chainResult.reason??'CHAIN_REJECTED')
  if(!uValid)reasons.add('UNDERLYING_UNKNOWN_STALE_OR_INVALID')
  const q=knownQuotes[0],a=knownAnalytics[0]
  if(av.length!==1||knownAnalytics.length!==1||!a||!validAnalytics(a)||!fresh(a.eventAt,query.asOf,maxAnalyticsAgeMs)||!underlying||!q||knownQuotes.length!==1||a.underlyingEventId!==underlying.eventId||a.underlyingSourceId!==underlying.sourceId||a.quoteEventId!==q.eventId||a.quoteSourceId!==q.sourceId||a.eventAt<underlying.eventAt||a.eventAt<q.eventAt)reasons.add('ANALYTICS_UNKNOWN_STALE_INVALID_OR_UNLINKED')
  return {id:k,status:reasons.size?'REJECTED':'ELIGIBLE',reasons:[...reasons].sort(sortId),contracts:sorted(knownContracts),quotes:sorted(knownQuotes),openInterest:sorted(knownOi),analytics:sorted(knownAnalytics)}
 })
 // No selection cap or silent overflow: incomplete/over-cap inputs fail closed.
 const coverage={basis:'CALLER_ASSERTED_SYNTHETIC' as const,expectedIds:chain.expectedIds===null?null:[...chain.expectedIds].sort(sortId),receivedIds:chain.contracts.map(c=>c.id).sort(sortId),terminal:chain.terminal,rosterIncludesDelisted:chain.rosterIncludesDelisted,eventCoverage:chain.eventCoverage,chainStatus:chainResult.status,chainReason:chainResult.reason,eligibleCount:candidates.filter(c=>c.status==='ELIGIBLE').length,rejectedCount:candidates.filter(c=>c.status==='REJECTED').length}
 const body={schema:'oda004.synthetic.v1' as const,decisionId,feed:'SYNTHETIC' as const,query:clone(query),maxAnalyticsAgeMs,maxUnderlyingAgeMs,coverage,coverageHash:hash(coverage),snapshot:visible(chain.stamp,query.asOf)?clone(chain.stamp):null,session:visible(chain.session.evidence,query.asOf)?clone(chain.session):null,events:sorted(chain.events.filter(e=>visible(e.evidence,query.asOf))),underlying:uKnown?clone(underlying):null,candidates,warning:chainResult.warnings,observedReplayAllowed:false as const}
 const snapshotHash=hash(body)
 if(Buffer.byteLength(canonical(body),'utf8')>8_000_000)throw Error('ARCHIVE_BYTE_LIMIT')
 return clone({...body,snapshotHash})
}
export type DecisionEvidence=ReturnType<typeof buildDecisionEvidence>
export function verifyDecisionEvidence(e:DecisionEvidence):boolean{
 try{const {snapshotHash,...body}=e;return e.schema==='oda004.synthetic.v1'&&e.feed==='SYNTHETIC'&&e.observedReplayAllowed===false&&e.coverageHash===hash(e.coverage)&&snapshotHash===hash(body)}catch{return false}
}
/** Bounded in-memory fixture archive. Same decision ID cannot be overwritten. */
export class SyntheticDecisionArchive{
 private readonly records=new Map<string,string>()
 private bytes=0
 private readonly maxRecords:number
 private readonly maxBytes:number
 constructor(maxRecords=100,maxBytes=16_000_000){if(!Number.isSafeInteger(maxRecords)||maxRecords<1||!Number.isSafeInteger(maxBytes)||maxBytes<1)throw Error('ARCHIVE_LIMIT');this.maxRecords=maxRecords;this.maxBytes=maxBytes}
 append(input:ArchiveInput){
  const e=buildDecisionEvidence(input),s=canonical(e),prior=this.records.get(e.decisionId)
  if(prior!==undefined){if(prior!==s)throw Error('DECISION_IMMUTABLE_CONFLICT');return e.snapshotHash}
  const size=Buffer.byteLength(s,'utf8')
  if(this.records.size>=this.maxRecords||this.bytes+size>this.maxBytes)throw Error('ARCHIVE_CAPACITY')
  this.records.set(e.decisionId,s);this.bytes+=size;return e.snapshotHash
 }
 get(decisionId:string):DecisionEvidence|null{
  const s=this.records.get(decisionId);if(s===undefined)return null
  const e=JSON.parse(s) as DecisionEvidence;if(!verifyDecisionEvidence(e))throw Error('ARCHIVE_INTEGRITY');return e
 }
}
