/** ODA-003: isolated synthetic point-in-time option chain. No provider/runtime adapter. */
export type Feed = 'SYNTHETIC' | 'INDICATIVE_REQUESTED' | 'OPRA' | 'UNSPECIFIED'
export type Stamp = { eventAt:string; availableAt:string|null; observedAt:string; sourceId:string; eventId:string }
export type Scope = { underlyingId:string; root:string; from:string; through:string; minStrikeMilli:number; maxStrikeMilli:number }
export type Contract = { id:string; symbol:string; underlyingId:string; listed:Stamp; delisted:Stamp|null; expiry:string; strikeMilli:number; right:'CALL'|'PUT'; multiplier:number|null; deliverable:'STANDARD'|'ADJUSTED'|'UNKNOWN' }
export type Quote = Stamp & { contractId:string; feed:Feed; bid:number; ask:number; bidSize:number|null; askSize:number|null }
export type OpenInterest = Stamp & { contractId:string; feed:Feed; sessionDate:string; count:number }
export type Session = { date:string; state:'OPEN'|'CLOSED'|'UNKNOWN'; openUtc:string|null; closeUtc:string|null; priorSessionDate:string|null; evidence:Stamp }
export type Event = { id:string; underlyingId:string; scheduledAt:string; evidence:Stamp }
export type Chain = { feed:Feed; scope:Scope; stamp:Stamp; terminal:boolean; expectedIds:string[]|null; rosterIncludesDelisted:boolean; contracts:Contract[]; quotes:Quote[]; openInterest:OpenInterest[]; session:Session; events:Event[]; eventCoverage:'COMPLETE'|'UNKNOWN' }
export type Query = { feed:Feed; scope:Scope; asOf:string; maxQuoteAgeMs:number; maxSnapshotAgeMs:number; eventThrough:string }
const utc=(s:string)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s
const date=(s:string)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&utc(s+'T00:00:00.000Z')
const id=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(s)
const nat=(n:number|null):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
const positive=(n:number)=>Number.isFinite(n)&&n>0
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const nyDate=(s:string)=>ny.format(new Date(s))
const visible=(s:Stamp,at:string)=>!!s&&id(s.sourceId)&&id(s.eventId)&&utc(s.eventAt)&&s.availableAt!==null&&utc(s.availableAt)&&utc(s.observedAt)&&s.eventAt<=s.availableAt&&s.availableAt<=s.observedAt&&s.observedAt<=at
const old=(s:string,at:string,max:number)=>Date.parse(at)-Date.parse(s)>max
function identity(symbol:string){
 const m=/^([A-Z0-9.]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol)
 if(!m)return null
 const expiry='20'+m[2]+'-'+m[3]+'-'+m[4],strikeMilli=Number(m[6])
 return date(expiry)&&strikeMilli>0?{root:m[1],expiry,strikeMilli,right:m[5]==='C'?'CALL':'PUT'}:null
}
function validScope(s:Scope){return id(s.underlyingId)&&/^[A-Z0-9.]{1,6}$/.test(s.root)&&date(s.from)&&date(s.through)&&s.from<=s.through&&nat(s.minStrikeMilli)&&s.minStrikeMilli>0&&nat(s.maxStrikeMilli)&&s.maxStrikeMilli>=s.minStrikeMilli}
function sameScope(a:Scope,b:Scope){return a.underlyingId===b.underlyingId&&a.root===b.root&&a.from===b.from&&a.through===b.through&&a.minStrikeMilli===b.minStrikeMilli&&a.maxStrikeMilli===b.maxStrikeMilli}
export function evaluatePitChain(chain:Chain,q:Query){
 const rejected:{id:string;reason:string}[]=[], eligible:{contract:Contract;quote:Quote;oi:OpenInterest}[]=[], warnings:string[]=[]
 const fail=(reason:string)=>({status:'VETO' as const,reason,eligible:[],rejected,warnings,events:[] as Event[]})
 // The observed feed labels are representable but never eligible in this offline contract.
 if(q.feed!=='SYNTHETIC'||chain.feed!=='SYNTHETIC')return fail('OBSERVED_DISABLED')
 if(!utc(q.asOf)||!utc(q.eventThrough)||q.eventThrough<q.asOf||!validScope(q.scope)||!validScope(chain.scope)||!sameScope(q.scope,chain.scope)||!positive(q.maxQuoteAgeMs)||!positive(q.maxSnapshotAgeMs))return fail('QUERY')
 if(!visible(chain.stamp,q.asOf)||old(chain.stamp.eventAt,q.asOf,q.maxSnapshotAgeMs))return fail('SNAPSHOT_TIME')
 if(chain.terminal!==true||chain.rosterIncludesDelisted!==true||!Array.isArray(chain.expectedIds)||chain.expectedIds.length>20000||chain.contracts.length>20000||chain.quotes.length>20000||chain.openInterest.length>20000||chain.events.length>20000)return fail('ROSTER_INCOMPLETE')
 const expected=new Set(chain.expectedIds), roster=new Set(chain.contracts.map(c=>c.id))
 if(expected.size!==chain.expectedIds.length||roster.size!==chain.contracts.length||expected.size!==roster.size||[...expected].some(k=>!id(k)||!roster.has(k)))return fail('ROSTER_MISMATCH')
 const s=chain.session
 if(!visible(s.evidence,q.asOf)||!date(s.date)||s.date!==nyDate(q.asOf)||s.state!=='OPEN'||!s.openUtc||!s.closeUtc||!utc(s.openUtc)||!utc(s.closeUtc)||nyDate(s.openUtc)!==s.date||nyDate(s.closeUtc)!==s.date||!(s.openUtc<=q.asOf&&q.asOf<s.closeUtc)||!s.priorSessionDate||!date(s.priorSessionDate)||s.priorSessionDate>=s.date)return fail('SESSION_UNKNOWN_OR_CLOSED')
 if(chain.eventCoverage!=='COMPLETE')return fail('EVENT_COVERAGE')
 const events:Event[]=[],eventIds=new Set<string>()
 for(const e of chain.events){
  if(!id(e.id)||eventIds.has(e.id)||e.underlyingId!==q.scope.underlyingId||!utc(e.scheduledAt)||!visible(e.evidence,q.asOf))return fail('EVENT_INVALID_OR_FUTURE_KNOWLEDGE')
  eventIds.add(e.id);if(e.scheduledAt>=q.asOf&&e.scheduledAt<=q.eventThrough)events.push(e)
 }
 const quotes=new Map<string,Quote>(),oi=new Map<string,OpenInterest>()
 for(const x of chain.quotes){if(x.feed!==chain.feed||!roster.has(x.contractId)||quotes.has(x.contractId))return fail('QUOTE_CONFLICT_OR_FEED');quotes.set(x.contractId,x)}
 for(const x of chain.openInterest){if(x.feed!==chain.feed||!roster.has(x.contractId)||oi.has(x.contractId))return fail('OI_CONFLICT_OR_FEED');oi.set(x.contractId,x)}
 const symbols=new Set<string>()
 for(const c of chain.contracts){
  const ident=identity(c.symbol)
  if(!ident||symbols.has(c.symbol)||!id(c.id)||c.underlyingId!==q.scope.underlyingId||ident.root!==q.scope.root||ident.expiry!==c.expiry||ident.strikeMilli!==c.strikeMilli||ident.right!==c.right||c.expiry<q.scope.from||c.expiry>q.scope.through||c.strikeMilli<q.scope.minStrikeMilli||c.strikeMilli>q.scope.maxStrikeMilli)return fail('IDENTITY_OR_SCOPE')
  symbols.add(c.symbol)
  if(!visible(c.listed,q.asOf)||c.listed.eventAt>chain.stamp.eventAt)return fail('LISTING_UNKNOWN')
  // Do not infer absence of delisting from an unavailable lifecycle record.
  if(c.delisted&&!visible(c.delisted,q.asOf))return fail('DELISTING_UNKNOWN')
  if(c.delisted&&c.delisted.eventAt<c.listed.eventAt)return fail('LIFECYCLE_CONFLICT')
  const reject=(reason:string)=>rejected.push({id:c.id,reason})
  if(c.delisted||c.expiry<s.date){reject('DELISTED_OR_EXPIRED');continue}
  if(c.deliverable!=='STANDARD'||c.multiplier!==100){reject('DELIVERABLE_UNKNOWN_OR_NONSTANDARD');continue}
  const quote=quotes.get(c.id),interest=oi.get(c.id)
  if(!quote||!visible(quote,q.asOf)||quote.eventAt>chain.stamp.eventAt||quote.eventAt<c.listed.eventAt||quote.eventAt<s.openUtc||quote.eventAt>=s.closeUtc||old(quote.eventAt,q.asOf,q.maxQuoteAgeMs)||!positive(quote.bid)||!positive(quote.ask)||quote.ask<quote.bid||!nat(quote.bidSize)||!nat(quote.askSize)||quote.bidSize===0||quote.askSize===0){reject('QUOTE_MISSING_STALE_OR_ILLIQUID');continue}
  // OI belongs to the previous confirmed trading session, not the current quote day.
  if(!interest||!visible(interest,q.asOf)||interest.sessionDate!==s.priorSessionDate||nyDate(interest.eventAt)!==interest.sessionDate||!nat(interest.count)){reject('OI_UNKNOWN_OR_WRONG_SESSION');continue}
  if(interest.count===0){reject('ZERO_OI');continue}
  eligible.push({contract:structuredClone(c),quote:structuredClone(quote),oi:structuredClone(interest)})
 }
 if(rejected.some(r=>r.reason!=='DELISTED_OR_EXPIRED'))warnings.push('ACTIVE_CONTRACT_DATA_INCOMPLETE')
 // Whole-chain veto for incomplete active data; retain per-candidate reject reasons.
 if(warnings.length){for(const r of eligible)rejected.push({id:r.contract.id,reason:'CHAIN_VETO'});return fail('ACTIVE_DATA_INCOMPLETE')}
 if(!eligible.length)return fail('NO_ELIGIBLE_CONTRACT')
 return {status:'FIXTURE_ONLY' as const,reason:null,eligible:eligible.sort((a,b)=>a.contract.expiry.localeCompare(b.contract.expiry)||a.contract.strikeMilli-b.contract.strikeMilli||a.contract.id.localeCompare(b.contract.id)),rejected,warnings,events:structuredClone(events)}
}
