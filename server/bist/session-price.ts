/** BDA-003 offline, point-in-time session contract. No runtime provider access. */
export type Segment = { start: string; end: string; kind: 'CONTINUOUS' | 'AUCTION' }
export type Day = {
  date: string; state: 'FULL' | 'HALF' | 'CLOSED' | 'UNKNOWN'
  source: string; revision: string; availableAt: string; observedAt: string
  segments: Segment[]; finalAt: string | null
}
export type Bar = {
  instrumentId: string; source: string; basis: 'RAW' | 'PIT_ADJUSTED'; currency: 'TRY'
  start: string; end: string; availableAt: string; observedAt: string; closed: boolean
  open: number; high: number; low: number; close: number; volume: number
}
export type Label = 'START' | 'END' | 'UNKNOWN'
type Feed = { source: string; label: Label; delayMs: number; evidence: string }
export type Fx = { source: string; basis: 'BUY' | 'SELL' | 'MID'; date: string; effectiveAt: string; availableAt: string; observedAt: string; tryPerUsd: number }
const M = 60_000, SLOT = 15 * M
const requireThat = (ok: unknown, code: string) => { if (!ok) throw new Error(code) }
function time(s: string) {
  const n = Date.parse(s)
  requireThat(typeof s === 'string' && Number.isFinite(n) && new Date(n).toISOString() === s, 'INVALID_UTC')
  return n
}
const iso = (n: number) => new Date(n).toISOString()
const ist = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' })
const local = (n: number) => ist.format(n)
function dayDate(d: string) {
  requireThat(/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && iso(Date.parse(d)).slice(0,10) === d, 'INVALID_DAY')
  return Date.parse(d)
}
const nonempty = (s: string) => typeof s === 'string' && s.trim().length > 0
function knowledge(available: string, observed: string, cutoff: string) {
  return time(available) <= time(observed) && time(observed) <= time(cutoff)
}
function verifyDay(d: Day, asOf: string) {
  dayDate(d.date)
  requireThat(nonempty(d.source) && nonempty(d.revision) && knowledge(d.availableAt,d.observedAt,asOf) &&
    ['FULL','HALF','CLOSED','UNKNOWN'].includes(d.state) && d.state !== 'UNKNOWN', 'CALENDAR_UNVERIFIED')
  if (d.state === 'CLOSED') {
    requireThat(!d.segments.length && d.finalAt === null, 'CLOSED_DAY_HAS_SESSION')
    return
  }
  requireThat(d.finalAt !== null && d.segments.some(s => s.kind === 'CONTINUOUS'), 'CALENDAR_UNVERIFIED')
  let previous = -Infinity
  for (const s of d.segments) {
    const a=time(s.start), b=time(s.end)
    requireThat(a>=previous && b>a && local(a)===d.date && local(b-1)===d.date &&
      (s.kind==='AUCTION' || (s.kind==='CONTINUOUS' && (b-a)%SLOT===0)), 'INVALID_SEGMENT')
    previous=b
  }
  requireThat(d.finalAt !== null && time(d.finalAt)>=previous && local(time(d.finalAt))===d.date, 'INVALID_FINAL')
}
/** Never infer feed label from number of rows. Auction/mixed intervals stay separate from continuous bars. */
export function classifyLabel(at: string, feed: Feed, d: Day, asOf: string) {
  verifyDay(d,asOf)
  const t=time(at)
  if (!nonempty(feed.evidence) || !['START','END'].includes(feed.label)) return { status:'UNKNOWN_LABEL' } as const
  const a=feed.label==='START'?t:t-SLOT, b=a+SLOT
  for (const s of d.segments) {
    const x=time(s.start), y=time(s.end)
    if (s.kind==='CONTINUOUS' && a>=x && b<=y && (a-x)%SLOT===0)
      return { status:'CONTINUOUS',start:iso(a),end:iso(b) } as const
  }
  if (d.segments.some(s=>s.kind==='AUCTION' && a<time(s.end) && b>time(s.start)))
    return { status:'AUCTION_OR_MIXED',start:iso(a),end:iso(b) } as const
  return { status:'OFF_GRID',start:iso(a),end:iso(b) } as const
}
function verifyBar(b: Bar, feed: Feed, asOf: string) {
  requireThat(nonempty(feed.source) && nonempty(feed.evidence) && Number.isSafeInteger(feed.delayMs) && feed.delayMs>=0 &&
    nonempty(b.instrumentId) && b.source===feed.source && ['RAW','PIT_ADJUSTED'].includes(b.basis) && b.currency==='TRY' &&
    b.closed===true && time(b.start)<time(b.end) && time(b.end)+feed.delayMs<=time(b.availableAt) &&
    knowledge(b.availableAt,b.observedAt,asOf), 'BAR_NOT_KNOWN_OR_CLOSED')
  requireThat([b.open,b.high,b.low,b.close].every(n=>Number.isFinite(n)&&n>0) &&
    b.high>=Math.max(b.open,b.close) && b.low<=Math.min(b.open,b.close) &&
    Number.isSafeInteger(b.volume)&&b.volume>=0, 'INVALID_OHLCV')
}
function merge(rows: Bar[], feed: Feed, asOf: string): Bar {
  requireThat(rows.length>0, 'MISSING_BAR')
  const first=rows[0], last=rows[rows.length-1]
  let volume=0, high=-Infinity,low=Infinity,available=first.availableAt,observed=first.observedAt
  for (const b of rows) {
    verifyBar(b,feed,asOf)
    requireThat(b.instrumentId===first.instrumentId && b.basis===first.basis, 'MIXED_SERIES')
    volume+=b.volume; high=Math.max(high,b.high);low=Math.min(low,b.low)
    if (b.availableAt>available) available=b.availableAt
    if (b.observedAt>observed) observed=b.observedAt
  }
  requireThat(Number.isSafeInteger(volume),'INVALID_VOLUME')
  return {...first,end:last.end,close:last.close,high,low,volume,availableAt:available,observedAt:observed}
}
export function intraday(d: Day, rows: Bar[], feed: Feed, frame: 15|30|60|240, asOf: string) {
  verifyDay(d,asOf)
  requireThat([15,30,60,240].includes(frame) && ['START','END'].includes(feed.label) && nonempty(feed.evidence),'UNVERIFIED_FEED')
  const map=new Map<string,Bar>()
  for (const b of rows) {
    verifyBar(b,feed,asOf)
    const label=feed.label==='START'?b.start:b.end
    const c=classifyLabel(label,feed,d,asOf)
    requireThat(c.status==='CONTINUOUS' && c.start===b.start && c.end===b.end && !map.has(b.start),'DUPLICATE_OR_OFF_GRID')
    map.set(b.start,b)
  }
  requireThat(rows.every(b=>b.instrumentId===rows[0].instrumentId&&b.basis===rows[0].basis),'MIXED_SERIES')
  const result: {start:string;end:string;status:'READY'|'MISSING'|'NOT_DUE'|'SHORT_SEGMENT';bar:Bar|null}[]=[]
  for (const seg of d.segments.filter(s=>s.kind==='CONTINUOUS')) {
    const end=time(seg.end)
    for(let a=time(seg.start);a<end;a+=frame*M) {
      const b=Math.min(a+frame*M,end), bounds={start:iso(a),end:iso(b)}
      if(b-a!==frame*M) {result.push({...bounds,status:'SHORT_SEGMENT',bar:null});continue}
      if(b+feed.delayMs>time(asOf)) {result.push({...bounds,status:'NOT_DUE',bar:null});continue}
      const parts:Bar[]=[]
      for(let s=a;s<b;s+=SLOT) {const row=map.get(iso(s));if(row) parts.push(row)}
      result.push(parts.length===frame/15?{...bounds,status:'READY',bar:merge(parts,feed,asOf)}:{...bounds,status:'MISSING',bar:null})
    }
  }
  return result
}
/** Native finalized daily price includes auction basis; never reconstruct official close from continuous-only bars. */
export function daily(d:Day,row:Bar,feed:Feed,asOf:string) {
  verifyDay(d,asOf);verifyBar(row,feed,asOf)
  requireThat(d.state!=='CLOSED'&&d.finalAt!==null&&row.end===d.finalAt&&row.start===d.segments[0]?.start,'DAILY_SESSION_MISMATCH')
  return {...row}
}
/** Monday-Sunday explicit calendar, no partial-week guessing or silent holiday omission. */
export function weekly(days:Day[],rows:Bar[],feed:Feed,asOf:string) {
  requireThat(days.length===7 && new Date(dayDate(days[0].date)).getUTCDay()===1,'INCOMPLETE_WEEK_CALENDAR')
  const map=new Map<string,Bar>()
  for(const b of rows) {const date=local(time(b.end)-1);requireThat(!map.has(date),'DUPLICATE_DAY');map.set(date,b)}
  const selected:Bar[]=[]
  for(let i=0;i<7;i++){
    const d=days[i]
    requireThat(dayDate(d.date)===dayDate(days[0].date)+i*86_400_000,'INCOMPLETE_WEEK_CALENDAR')
    verifyDay(d,asOf)
    const row=map.get(d.date)
    if(d.state==='CLOSED'){requireThat(!row,'BAR_ON_CLOSED_DAY');continue}
    requireThat(row!==undefined,'MISSING_DAILY_BAR')
    if(row){selected.push(daily(d,row,feed,asOf));map.delete(d.date)}
  }
  requireThat(map.size===0,'OUTSIDE_WEEK')
  return selected.length?merge(selected,feed,asOf):null
}
/** Rate is TRY for 1 USD. Explicit source/basis and maximum age; no future or unbounded carry. */
export function usdClose(bar:Bar, quotes:Fx[], priceFeed:Feed, source:string,basis:Fx['basis'], maxAgeMs:number,asOf:string) {
  verifyBar(bar,priceFeed,asOf)
  requireThat(nonempty(source)&&['BUY','SELL','MID'].includes(basis)&&Number.isSafeInteger(maxAgeMs)&&maxAgeMs>=0,'INVALID_FX_POLICY')
  const cutoff=time(bar.end), seen=new Set<string>()
  const eligible=quotes.filter(q=>{
    if(q.source!==source||q.basis!==basis)return false
    dayDate(q.date)
    const e=time(q.effectiveAt),a=time(q.availableAt),o=time(q.observedAt)
    requireThat(e<=a&&a<=o&&local(e)===q.date&&Number.isFinite(q.tryPerUsd)&&q.tryPerUsd>0,'INVALID_FX')
    if(e>cutoff||a>cutoff||o>cutoff||o>time(asOf))return false
    requireThat(!seen.has(q.effectiveAt),'AMBIGUOUS_FX_REVISION');seen.add(q.effectiveAt)
    return true
  }).sort((a,b)=>b.effectiveAt.localeCompare(a.effectiveAt))
  const quote=eligible[0]
  if(!quote||cutoff-time(quote.effectiveAt)>maxAgeMs)return {status:'FX_UNAVAILABLE',usd:null} as const
  const usd=bar.close/quote.tryPerUsd
  requireThat(Number.isFinite(usd)&&usd>0,'INVALID_FX_RESULT')
  return {status:'READY',usd,quote:{...quote}} as const
}
