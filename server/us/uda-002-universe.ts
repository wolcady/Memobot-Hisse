/** UDA-002 offline PIT universe and explicit NY market calendars. No provider or runtime activation. */
export type SourceMode = 'OFFICIAL' | 'SYNTHETIC'
export type Evidence = {sourceId:string; reference:string; eventId:string; kind:SourceMode}
type Version = {revision:number; availableAt:string|null; observedAt:string; evidence:Evidence; cancelled:boolean}
export type Venue = 'NYSE'|'NASDAQ'|'ARCA'|'AMEX'|'BATS'|'NYSEARCA'|'UNKNOWN'
export type Asset = {instrumentId:string; symbol:string; venue:Venue; kind:'STOCK'|'ETF'|'UNKNOWN'; status:'LISTED'|'DELISTED'|'UNKNOWN'}
export type Proxy = {indexId:string; instrumentId:string}
export type Snapshot = Version & {date:string; coverage:'COMPLETE'|'PARTIAL'|'UNKNOWN'; includesDelisted:boolean; assets:Asset[]; proxies:Proxy[]}
export type Exchange = Exclude<Venue,'UNKNOWN'|'NYSEARCA'>
export type CalendarDay = Version & {date:string; exchange:Exchange; state:'FULL'|'HALF'|'SPECIAL'|'CLOSED'|'UNKNOWN'; openUtc:string|null; closeUtc:string|null}
const venues:readonly Venue[]=['NYSE','NASDAQ','ARCA','AMEX','BATS','NYSEARCA','UNKNOWN']
const exchanges:readonly Exchange[]=['NYSE','NASDAQ','ARCA','AMEX','BATS']
const ensure=(ok:unknown,reason:string)=>{if(!ok)throw new Error('UDA002:'+reason)}
const id=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(v)
const ticker=(v:string)=>typeof v==='string'&&/^[A-Z][A-Z0-9./-]{0,19}$/.test(v)
function utc(s:string){
  ensure(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'INVALID_UTC')
  return Date.parse(s)
}
function date(s:string){
  ensure(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s,'INVALID_DATE')
  return s
}
const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export function nyParts(at:string){
  const parts=Object.fromEntries(formatter.formatToParts(utc(at)).map(p=>[p.type,p.value]))
  return {date:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute+':'+parts.second}
}
function evidence(v:Version,mode:SourceMode){
  ensure(Number.isSafeInteger(v.revision)&&v.revision>=1&&typeof v.cancelled==='boolean','VERSION')
  const observed=utc(v.observedAt)
  if(v.availableAt!==null)ensure(utc(v.availableAt)<=observed,'KNOWLEDGE')
  const e=v.evidence
  ensure(e?.kind===mode&&id(e.sourceId)&&id(e.eventId),'PROVENANCE')
  const u=new URL(e.reference)
  ensure(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash,'REFERENCE')
}
function groups<T extends Version>(rows:readonly T[],key:(r:T)=>string,verify:(r:T)=>void,mode:SourceMode){
  const m=new Map<string,T[]>()
  for(const r of structuredClone(rows)){
    evidence(r,mode);verify(r)
    const k=key(r),a=m.get(k)??[]
    a.push(r);m.set(k,a)
  }
  for(const a of m.values()){
    a.sort((x,y)=>x.revision-y.revision)
    for(let i=0;i<a.length;i++)ensure(a[i].revision===i+1&&(!i||a[i].observedAt>=a[i-1].observedAt),'REVISION_CHAIN')
  }
  return m
}
function visible<T extends Version>(rows:T[]|undefined,knownAt:string){
  utc(knownAt)
  const row=rows?.filter(r=>r.observedAt<=knownAt&&(r.availableAt===null||r.availableAt<=knownAt)).at(-1)
  return row&&!row.cancelled?row:undefined
}
function verifySnapshot(s:Snapshot){
  date(s.date)
  ensure(['COMPLETE','PARTIAL','UNKNOWN'].includes(s.coverage)&&typeof s.includesDelisted==='boolean','COVERAGE')
  ensure(s.coverage!=='COMPLETE'||(s.includesDelisted&&s.availableAt!==null),'UNPROVEN_COMPLETE')
  // A snapshot labels the day it actually describes. Future/fabricated observation may not
  // be used in a historical query; future-known calendar information is separate.
  ensure(s.date<=nyParts(s.observedAt).date,'FUTURE_SNAPSHOT')
  const ids=new Set<string>(),current=new Set<string>()
  for(const row of s.assets){
    ensure(id(row.instrumentId)&&ticker(row.symbol)&&venues.includes(row.venue)&&['STOCK','ETF','UNKNOWN'].includes(row.kind)&&['LISTED','DELISTED','UNKNOWN'].includes(row.status),'ASSET')
    ensure(!ids.has(row.instrumentId),'DUPLICATE_ID');ids.add(row.instrumentId)
    // Delisted symbols may be reused; only simultaneous listed identities conflict.
    if(row.status==='LISTED'){ensure(!current.has(row.symbol),'AMBIGUOUS_SYMBOL');current.add(row.symbol)}
  }
  const indexes=new Set<string>()
  for(const p of s.proxies){
    ensure(id(p.indexId)&&id(p.instrumentId)&&!indexes.has(p.indexId),'PROXY_ID');indexes.add(p.indexId)
    const asset=s.assets.find(a=>a.instrumentId===p.instrumentId)
    ensure(asset?.kind==='ETF'&&asset.status==='LISTED'&&asset.venue!=='UNKNOWN','INVALID_PROXY')
  }
}
function verifyDay(d:CalendarDay){
  date(d.date);ensure(exchanges.includes(d.exchange)&&['FULL','HALF','SPECIAL','CLOSED','UNKNOWN'].includes(d.state),'CALENDAR')
  if(d.state==='CLOSED'||d.state==='UNKNOWN'){ensure(d.openUtc===null&&d.closeUtc===null,'CLOSED_WITH_SESSION');return}
  ensure(d.openUtc!==null&&d.closeUtc!==null,'SESSION_MISSING')
  if(d.openUtc===null||d.closeUtc===null)return
  const open=utc(d.openUtc),close=utc(d.closeUtc),a=nyParts(d.openUtc),b=nyParts(d.closeUtc)
  ensure(open<close&&(close-open)%60000===0&&open%60000===0&&close%60000===0&&a.date===d.date&&b.date===d.date,'SESSION_BOUNDS')
  if(d.state==='FULL'||d.state==='HALF'){
    ensure(a.time==='09:30:00'&&b.time===(d.state==='FULL'?'16:00:00':'13:00:00'),'NY_LOCAL_CORE')
  }
}
export class UsPitUniverse{
  private snapshots
  private days
  constructor(snapshots:readonly Snapshot[],days:readonly CalendarDay[],mode:SourceMode='OFFICIAL'){
    ensure(mode==='OFFICIAL'||mode==='SYNTHETIC','MODE')
    this.snapshots=groups(snapshots,s=>s.date,verifySnapshot,mode)
    this.days=groups(days,d=>d.exchange+'|'+d.date,verifyDay,mode)
  }
  universe(dateKey:string,knownAt:string){
    date(dateKey)
    const point=nyParts(knownAt)
    ensure(dateKey<=point.date,'FUTURE_UNIVERSE')
    // Historical decisions must use a cutoff on that historical NY date, never later revisions.
    ensure(dateKey===point.date,'AS_OF_DATE_MISMATCH')
    const snap=visible(this.snapshots.get(dateKey),knownAt)
    if(!snap)return {coverage:'UNKNOWN' as const,survivorshipRisk:true,listed:[] as Asset[],delisted:[] as Asset[],unresolved:[] as Asset[],proxies:[] as Proxy[]}
    const unresolved=snap.assets.filter(a=>a.kind==='UNKNOWN'||a.status==='UNKNOWN'||a.venue==='UNKNOWN')
    const eligible=(a:Asset)=>a.kind!=='UNKNOWN'&&a.venue!=='UNKNOWN'&&(a.kind==='ETF'||a.venue==='NYSE'||a.venue==='NASDAQ')
    const sort=(rows:Asset[])=>rows.sort((a,b)=>a.instrumentId.localeCompare(b.instrumentId))
    const coverage=snap.coverage==='COMPLETE'&&unresolved.length?'PARTIAL':snap.coverage
    return structuredClone({coverage,survivorshipRisk:coverage!=='COMPLETE'||!snap.includesDelisted,listed:sort(snap.assets.filter(a=>a.status==='LISTED'&&eligible(a))),delisted:sort(snap.assets.filter(a=>a.status==='DELISTED'&&eligible(a))),unresolved:sort(unresolved),proxies:snap.proxies})
  }
  resolve(symbol:string,dateKey:string,knownAt:string){
    ensure(ticker(symbol),'TICKER')
    const u=this.universe(dateKey,knownAt),row=u.listed.find(a=>a.symbol===symbol)
    return {asset:row??null,status:row?'LISTED':u.coverage==='COMPLETE'?'ABSENT':'UNKNOWN'} as const
  }
  calendar(exchange:Exchange,dateKey:string,knownAt:string){
    date(dateKey);ensure(exchanges.includes(exchange),'EXCHANGE')
    const row=visible(this.days.get(exchange+'|'+dateKey),knownAt)
    if(!row||row.state==='UNKNOWN')return {state:'UNKNOWN' as const,openUtc:null,closeUtc:null,nominalMinutes:null}
    return {state:row.state,openUtc:row.openUtc,closeUtc:row.closeUtc,nominalMinutes:row.openUtc&&row.closeUtc?(utc(row.closeUtc)-utc(row.openUtc))/60000:0}
  }
  classifyCore(exchange:Exchange,dateKey:string,at:string,knownAt:string){
    const time=utc(at);ensure(time<=utc(knownAt),'FUTURE_EVENT')
    const d=this.calendar(exchange,dateKey,at) // classification uses only knowledge available at the event
    if(d.state==='UNKNOWN')return 'UNKNOWN' as const
    if(d.state==='CLOSED'||!d.openUtc||!d.closeUtc)return 'OUTSIDE_CORE' as const
    return time>=utc(d.openUtc)&&time<utc(d.closeUtc)?'CORE':'OUTSIDE_CORE'
  }
}
