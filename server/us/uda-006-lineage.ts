// UDA-006 fixture-only batch/stream coordination. No network or runtime integration.
import { createHash } from 'node:crypto'

export type Feed = 'iex' | 'sip'
export type Series = { feed: Feed; instrumentId: string; timeframe: string; basis: string }
export type Request = Series & { start: string; end: string; asOf: string; mode: 'SYNTHETIC' | 'OBSERVED' }
export type Lineage = { source: 'ALPACA'; feed: Feed; instrumentId: string; timeframe: string; basis: string;
  start: string; end: string; availableAt: string; observedAt: string; evidenceId: string; mode: 'SYNTHETIC' | 'OBSERVED';
  transport: 'BATCH' | 'STREAM'; payload: string; digest: string }
function check(ok: unknown, msg: string): asserts ok { if (!ok) throw new Error('UDA006:' + msg) }
function time(s: string) {
  const n = Date.parse(s)
  check(Number.isFinite(n) && new Date(n).toISOString() === s, 'UTC')
  return n
}
function token(s: string) { return typeof s === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(s) }
function seriesKey(s: Series) {
  check(['iex','sip'].includes(s.feed) && token(s.instrumentId) && token(s.timeframe) && token(s.basis), 'SERIES')
  return JSON.stringify([s.feed,s.instrumentId,s.timeframe,s.basis])
}
function requestKey(r: Request) {
  check(time(r.start) < time(r.end) && time(r.end) <= time(r.asOf), 'WINDOW')
  check(r.mode === 'SYNTHETIC', 'OBSERVED_DISABLED')
  return JSON.stringify([seriesKey(r),r.start,r.end,r.asOf,r.mode])
}
export function coverageLabel(feed: Feed) {
  check(feed === 'iex' || feed === 'sip','FEED')
  return feed === 'iex' ? 'IEX_ONLY' : 'SIP_FEED'
}
export function planBatches(requests: readonly Request[], maxItems: number) {
  check(Number.isSafeInteger(maxItems)&&maxItems>0&&maxItems<=1000&&requests.length<=10000,'BATCH_LIMIT')
  const groups = new Map<string, Request[]>(), seen = new Set<string>()
  for (const request of requests) {
    const key = requestKey(request)
    if (seen.has(key)) continue
    seen.add(key)
    const group = JSON.stringify([request.feed,request.timeframe,request.basis,request.start,request.end,request.asOf,request.mode])
    const list = groups.get(group) ?? []
    list.push({...request}); groups.set(group,list)
  }
  return [...groups.values()].flatMap(list => {
    const chunks: Request[][]=[]
    for(let i=0;i<list.length;i+=maxItems) chunks.push(list.slice(i,i+maxItems))
    return chunks
  })
}
export function digestPayload(payload: string) { return createHash('sha256').update(payload,'utf8').digest('hex') }
function checkRecord(r: Request, row: Lineage) {
  requestKey(r)
  check(row.source==='ALPACA'&&row.mode==='SYNTHETIC'&&seriesKey(row)===seriesKey(r),'IDENTITY')
  check(row.start===r.start&&row.end===r.end&&time(row.end)<=time(row.availableAt)&&
    time(row.availableAt)<=time(row.observedAt)&&time(row.observedAt)<=time(r.asOf),'PIT')
  check(token(row.evidenceId)&&['BATCH','STREAM'].includes(row.transport)&&typeof row.payload==='string'&&
    Buffer.byteLength(row.payload,'utf8')<=65536&&row.digest===digestPayload(row.payload),'LINEAGE')
}
export class FixtureCache {
  readonly #rows = new Map<string,{row:Lineage; expires:number}>()
  readonly #conflicts = new Set<string>()
  readonly #capacity: number
  readonly #ttl: number
  constructor(capacity: number, ttlMs: number) {
    check(Number.isSafeInteger(capacity)&&capacity>0&&capacity<=1000&&Number.isSafeInteger(ttlMs)&&ttlMs>0&&ttlMs<=86400000,'CACHE_LIMIT')
    this.#capacity=capacity;this.#ttl=ttlMs
  }
  put(r: Request,row: Lineage) {
    checkRecord(r,row)
    const key=requestKey(r), prior=this.#rows.get(key)
    check(!this.#conflicts.has(key),'CONFLICT')
    if(prior && JSON.stringify(prior.row)!==JSON.stringify(row)) {
      this.#rows.delete(key)
      this.#conflicts.add(key)
      throw new Error('UDA006:CONFLICT')
    }
    if(prior)return
    // Conflicts remain quarantined; once budget is exhausted, fail closed.
    check(this.#rows.size+this.#conflicts.size<this.#capacity,'CACHE_FULL')
    this.#rows.set(key,{row:{...row},expires:time(row.observedAt)+this.#ttl})
  }
  get(r: Request, now: string) {
    const key=requestKey(r), at=time(now), hit=this.#rows.get(key)
    if(this.#conflicts.has(key)||!hit||at<time(r.asOf)||at>=hit.expires)return null
    return {...hit.row}
  }
}
type Failure = 'TRANSIENT' | 'RATE_LIMIT' | 'AUTH' | 'INVALID'
export class RetryCircuit {
  #failures=0; #notBefore=0; #blocked=false; #active=false; #clock=0
  readonly #threshold:number;readonly #base:number;readonly #cap:number;readonly #cooldown:number
  constructor(threshold:number,baseMs:number,capMs:number,cooldownMs:number) {
    check([threshold,baseMs,capMs,cooldownMs].every(x=>Number.isSafeInteger(x)&&x>0)&&threshold<=10&&baseMs<=capMs&&capMs<=86400000&&cooldownMs<=86400000,'RETRY_CONFIG')
    this.#threshold=threshold;this.#base=baseMs;this.#cap=capMs;this.#cooldown=cooldownMs
  }
  #at(now:number){check(Number.isSafeInteger(now)&&now>=this.#clock&&now<=Number.MAX_SAFE_INTEGER-172800000,'CLOCK');this.#clock=now}
  begin(now:number) {
    this.#at(now)
    if(this.#blocked||this.#active||now<this.#notBefore)return false
    this.#active=true;return true
  }
  fail(now:number,kind:Failure,retryAfterMs=0) {
    this.#at(now);check(this.#active&&['TRANSIENT','RATE_LIMIT','AUTH','INVALID'].includes(kind),'ATTEMPT')
    check(Number.isSafeInteger(retryAfterMs)&&retryAfterMs>=0&&retryAfterMs<=Number.MAX_SAFE_INTEGER-now,'RETRY_AFTER')
    this.#active=false
    if(kind==='AUTH'||kind==='INVALID'){this.#blocked=true;return}
    this.#failures=Math.min(this.#threshold,this.#failures+1)
    const delay=Math.min(this.#cap,this.#base*2**(this.#failures-1))
    this.#notBefore=now+Math.max(delay,retryAfterMs,this.#failures>=this.#threshold?this.#cooldown:0)
  }
  success(now:number) {this.#at(now);check(this.#active,'ATTEMPT');this.#active=false;this.#failures=0;this.#notBefore=now}
  state(){return {failures:this.#failures,notBefore:this.#notBefore,blocked:this.#blocked,active:this.#active}}
}
export class FixtureStream {
  readonly #key:string; #sequence:number; #lastDigest:string|null=null;#gap=false
  constructor(series:Series,baselineSequence:number) {
    this.#key=seriesKey(series);check(Number.isSafeInteger(baselineSequence)&&baselineSequence>=0,'SEQUENCE')
    this.#sequence=baselineSequence
  }
  accept(r:Request,row:Lineage,sequence:number) {
    checkRecord(r,row);check(seriesKey(r)===this.#key&&row.transport==='STREAM','STREAM_IDENTITY')
    check(Number.isSafeInteger(sequence)&&sequence>0,'SEQUENCE')
    if(this.#gap)return 'RESYNC_REQUIRED'
    const fingerprint=digestPayload(JSON.stringify(row))
    if(sequence===this.#sequence&&fingerprint===this.#lastDigest)return 'DUPLICATE'
    if(sequence!==this.#sequence+1){this.#gap=true;return 'RESYNC_REQUIRED'}
    this.#sequence=sequence;this.#lastDigest=fingerprint;return 'ACCEPTED'
  }
  state(){return {sequence:this.#sequence,gap:this.#gap}}
}
