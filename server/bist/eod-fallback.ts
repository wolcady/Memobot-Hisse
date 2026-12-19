/** BDA-006 fixture-only eligibility; never calls a provider or places orders. */
import { daily,intraday,weekly,usdClose } from './session-price.ts'
import type { Bar,Day,Fx } from './session-price.ts'
import type { PitArchive,Entry } from './pit-archive.ts'
export type Frame='15m'|'1d'|'1w'
type FeedPolicy={source:string;stream:string;label:'START'|'END'|'UNKNOWN';delayMs:number;maxAgeMs:number;evidence:string;authorization:'SYNTHETIC_ONLY'|'UNKNOWN'}
type Payload={bar:Bar;native:boolean;finalized:boolean;coverageComplete:boolean;corporateActionsVerified:boolean}
type Failure='EOD_CONFLICT'|'NO_DATA'|'NOT_DUE'|'STALE'|'QUARANTINED'|'UNVERIFIED'|'CALENDAR_UNKNOWN'|'FX_UNAVAILABLE'
type Quality='DELAYED_INTRADAY'|'EOD_ONLY'|'WEEKLY_EOD'|'UNAVAILABLE'
type Input={instrumentId:string;frame:Frame;asOf:string;days:Day[];primary:FeedPolicy;eod:FeedPolicy;basis:Bar['basis'];eodReference?:FeedPolicy;fx?:{quotes:Fx[];source:string;basis:Fx['basis'];maxAgeMs:number}}
type ReadStore=Pick<PitArchive,'read'>
type Evidence={source:string;stream:string;key:string;revision:number;provenance:string}
type Selected={bar:Bar;feed:FeedPolicy;frame:Frame;lineage:Evidence[];reconciliation:'NOT_APPLICABLE'|'SINGLE_SOURCE'|'MATCHED'}
type Outcome={selected:Selected|null;reason:Failure|null}
const M=60_000, DAY=86_400_000
const timestamp=(s:string)=>{const n=Date.parse(s);if(typeof s!=='string'||!Number.isFinite(n)||new Date(n).toISOString()!==s)throw Error('TIME');return n}
const iso=(n:number)=>new Date(n).toISOString()
const text=(s:string)=>typeof s==='string'&&s.trim().length>0
const dayNumber=(d:string)=>{const n=Date.parse(d);if(!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(n)||iso(n).slice(0,10)!==d)throw Error('DATE');return n}
const ist=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
const fail=(reason:Failure):Outcome=>({selected:null,reason})
const safeId=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9_.+-]{1,80}$/.test(s)
export const fallbackKey=(id:string,frame:'15m'|'1d',end:string)=>id+':'+frame+':'+end
function policyOK(p:FeedPolicy,frame:'15m'|'1d'){
 return p.authorization==='SYNTHETIC_ONLY'&&safeId(p.source)&&safeId(p.stream)&&text(p.evidence)&&
 Number.isSafeInteger(p.delayMs)&&p.delayMs>=0&&p.delayMs<=DAY&&(frame!=='15m'||p.delayMs>=15*M&&['START','END'].includes(p.label))&&
 Number.isSafeInteger(p.maxAgeMs)&&p.maxAgeMs>=0
}
function validateCalendar(i:Input){
 if(!Array.isArray(i.days)||i.days.length<1||i.days.length>32||i.days.at(-1)?.date!==ist.format(timestamp(i.asOf)))throw Error('CALENDAR_RANGE')
 for(let j=0;j<i.days.length;j++){
  const d=i.days[j];if(j&&dayNumber(d.date)!==dayNumber(i.days[j-1].date)+DAY)throw Error('CALENDAR_GAP')
  // Reuse BDA-003 validator independently of a provider label. No data or acquisition.
  intraday(d,[],{source:'calendar',label:'START',delayMs:0,evidence:'calendar validation'},15,i.asOf)
 }
}
function readOne(store:ReadStore,i:Input,p:FeedPolicy,frame:'15m'|'1d',d:Day,start:string,end:string):Outcome{
 if(!policyOK(p,frame))return fail('UNVERIFIED')
 const cutoff=timestamp(i.asOf)
 if(timestamp(end)+p.delayMs>cutoff)return fail('NOT_DUE')
 const key=fallbackKey(i.instrumentId,frame,end)
 try{
  const r=store.read(p.source,p.stream,'PRICE',key,i.asOf)
  if(r.status==='QUARANTINED')return fail('QUARANTINED')
  if(r.status==='STALE')return fail('STALE')
  if(r.status!=='READY'||!r.entry)return fail('NO_DATA')
  const e:Entry=r.entry, v=JSON.parse(e.payload) as Payload,b=v.bar
  if(e.mode!=='SYNTHETIC'||e.source!==p.source||e.stream!==p.stream||e.kind!=='PRICE'||e.key!==key||
   !Number.isSafeInteger(e.revision)||e.revision<1||!text(e.provenance)||
   e.effectiveAt!==end||e.availableAt!==b.availableAt||e.observedAt!==b.observedAt||
   b.instrumentId!==i.instrumentId||b.basis!==i.basis||b.source!==p.source||b.start!==start||b.end!==end||
   v.native!==true||v.finalized!==true||v.coverageComplete!==true||v.corporateActionsVerified!==true)return fail('UNVERIFIED')
  let verified:Bar
  if(frame==='1d')verified=daily(d,b,p,i.asOf)
  else{
   const slot=intraday(d,[b],p,15,i.asOf).find(x=>x.start===start&&x.end===end)
   if(slot?.status!=='READY'||!slot.bar)return fail('UNVERIFIED')
   verified=slot.bar
  }
  if(cutoff-timestamp(end)>p.maxAgeMs)return fail('STALE')
  return {selected:{bar:verified,feed:{...p},frame,reconciliation:frame==='1d'?'SINGLE_SOURCE':'NOT_APPLICABLE',lineage:[{source:e.source,stream:e.stream,key:e.key,revision:e.revision,provenance:e.provenance}]},reason:null}
 }catch{return fail('UNVERIFIED')}
}
function primary(store:ReadStore,i:Input):Outcome{
 if(!policyOK(i.primary,'15m'))return fail('UNVERIFIED')
 // Select the latest due slot, not the latest row received. Never skip a missing slot.
 for(const d of [...i.days].reverse()){
  const slots=intraday(d,[],i.primary,15,i.asOf).filter(x=>x.status==='MISSING')
  const s=slots.at(-1);if(s)return readOne(store,i,i.primary,'15m',d,s.start,s.end)
 }
 return fail('NOT_DUE')
}
function readDaily(store:ReadStore,i:Input,d:Day):Outcome{
 const r=readOne(store,i,i.eod,'1d',d,d.segments[0].start,d.finalAt!)
 if(!r.selected||!i.eodReference)return r
 const p=i.eodReference
 if(p.source===i.eod.source||!policyOK(p,'1d'))return fail('UNVERIFIED')
 const ref=readOne(store,i,p,'1d',d,d.segments[0].start,d.finalAt!)
 if(!ref.selected)return ref
 const a=r.selected.bar,b=ref.selected.bar
 // Exact comparator, no silently chosen tolerance, no blending or alternate basis.
 if(a.start!==b.start||a.end!==b.end||a.basis!==b.basis||a.currency!==b.currency||
  a.open!==b.open||a.high!==b.high||a.low!==b.low||a.close!==b.close||a.volume!==b.volume)return fail('EOD_CONFLICT')
 return {selected:{...r.selected,reconciliation:'MATCHED',lineage:[...r.selected.lineage,...ref.selected.lineage]},reason:null}
}
function eod(store:ReadStore,i:Input):Outcome{
 if(!policyOK(i.eod,'1d'))return fail('UNVERIFIED')
 // A completed session whose official EOD is not yet available is NOT_DUE,
 // never silently substitute an older finalized daily candle.
 const d=[...i.days].reverse().find(x=>x.finalAt!==null&&timestamp(x.finalAt)<=timestamp(i.asOf))
 if(!d||!d.finalAt)return fail('NOT_DUE')
 return readDaily(store,i,d)
}
function weeklyEod(store:ReadStore,i:Input):Outcome{
 if(!policyOK(i.eod,'1d'))return fail('UNVERIFIED')
 const today=dayNumber(i.days.at(-1)!.date),weekday=new Date(today).getUTCDay()
 const sunday=today-(weekday||7)*DAY
 const days=i.days.filter(d=>dayNumber(d.date)>=sunday-6*DAY&&dayNumber(d.date)<=sunday)
 if(days.length!==7)return fail('CALENDAR_UNKNOWN')
 const selected:Selected[]=[]
 for(const d of days){
  if(d.state==='CLOSED')continue
  const r=readDaily(store,i,d)
  if(!r.selected)return r
  selected.push(r.selected)
 }
 try{
  const b=weekly(days,selected.map(x=>x.bar),i.eod,i.asOf)
  if(!b)return fail('NO_DATA')
  return {selected:{bar:b,feed:{...i.eod},frame:'1w',reconciliation:i.eodReference?'MATCHED':'SINGLE_SOURCE',lineage:selected.flatMap(x=>x.lineage)},reason:null}
 }catch{return fail('UNVERIFIED')}
}
/** A synthetic decision contract, not a runtime decision or authorization boundary. */
export function evaluateFallback(store:ReadStore,i:Input){
 const base={requestedFrame:i.frame,mode:'SYNTHETIC' as const,live:false as const,executionAllowed:false as const}
 const denied=(reason:Failure,primaryReason:Failure|null=null)=>({...base,quality:'UNAVAILABLE' as Quality,reason,primaryReason,
  bar:null,usedFrame:null,fixtureSignalEligible:false,source:null,sourceAt:null,availableAt:null,observedAt:null,nominalDelayMs:null,publicationDelayMs:null,observedDelayMs:null,ageMs:null,lineage:[] as Evidence[],reconciliation:null,usd:null})
 try{
  if(!safeId(i.instrumentId)||!['15m','1d','1w'].includes(i.frame)||!['RAW','PIT_ADJUSTED'].includes(i.basis))return denied('UNVERIFIED')
  try{validateCalendar(i)}catch{return denied('CALENDAR_UNKNOWN')}
  let result=i.frame==='15m'?primary(store,i):i.frame==='1d'?eod(store,i):weeklyEod(store,i)
  let primaryReason:Failure|null=null
  if(i.frame==='15m'&&!result.selected){
   primaryReason=result.reason
   // Integrity, ambiguous feed and entitlement failures cannot be bypassed.
   if(result.reason!=='NO_DATA'&&result.reason!=='STALE'&&result.reason!=='NOT_DUE')return denied(result.reason!,primaryReason)
   result=eod(store,i)
  }
  if(!result.selected)return denied(result.reason!,primaryReason)
  const s=result.selected,b=s.bar
  // A requested USD output is a further eligibility gate, not hidden conversion.
  let usd:number|null=null
  if(i.fx){
   try{
    const x=usdClose(b,i.fx.quotes,s.feed,i.fx.source,i.fx.basis,i.fx.maxAgeMs,i.asOf)
    if(x.status!=='READY')return denied('FX_UNAVAILABLE',primaryReason)
    usd=x.usd
   }catch{return denied('FX_UNAVAILABLE',primaryReason)}
  }
  return {...base,quality:(s.frame==='15m'?'DELAYED_INTRADAY':s.frame==='1d'?'EOD_ONLY':'WEEKLY_EOD') as Quality,
   reason:null,primaryReason,bar:{...b},usedFrame:s.frame,fixtureSignalEligible:s.frame===i.frame,
   source:s.feed.source,sourceAt:b.end,availableAt:b.availableAt,observedAt:b.observedAt,
   nominalDelayMs:s.feed.delayMs,publicationDelayMs:timestamp(b.availableAt)-timestamp(b.end),
   observedDelayMs:timestamp(b.observedAt)-timestamp(b.end),ageMs:timestamp(i.asOf)-timestamp(b.end),
   lineage:s.lineage,reconciliation:s.reconciliation,usd}
 }catch{return denied('UNVERIFIED')}
}
