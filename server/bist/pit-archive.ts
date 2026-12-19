/** BDA-005 offline archive reference. Existing Node SQLite; never opens a configured runtime database. */
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
export type Kind='PRICE'|'UNIVERSE'|'ACTION'|'CALENDAR'|'FX'|'FINANCIAL'
export type Entry={
 source:string; stream:string; kind:Kind; key:string; revision:number
 effectiveAt:string; availableAt:string|null; observedAt:string
 provenance:string; mode:'SYNTHETIC'; payload:string
}
export type Page={source:string;stream:string;batchId:string;from:string|null;next:string;expectedKeys:string[];entries:Entry[]}
type Policy={source:string;stream:string;maxAgeMs:number;maxRows:number;maxBytes:number}
type Result={status:'COMMITTED'|'REPLAY'|'QUARANTINED';reason:string|null}
const check=(ok:unknown,code:string)=>{if(!ok)throw new Error('ARCHIVE:'+code)}
const key=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9_.:@+\-]{1,160}$/.test(s)
const stamp=(s:string)=>{const n=Date.parse(s);check(typeof s==='string'&&Number.isFinite(n)&&new Date(n).toISOString()===s,'TIME');return n}
const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')
const packed=(e:Entry)=>JSON.stringify([e.source,e.stream,e.kind,e.key,e.revision,e.effectiveAt,e.availableAt,e.observedAt,e.provenance,e.mode,e.payload])
const pageHash=(p:Page)=>digest(JSON.stringify([p.source,p.stream,p.batchId,p.from,p.next,[...p.expectedKeys].sort(),p.entries.map(packed).sort()]))
const kinds=['PRICE','UNIVERSE','ACTION','CALENDAR','FX','FINANCIAL']
export class PitArchive {
 private db:DatabaseSync
 private policies:Map<string,Policy>
 constructor(path:string,policies:readonly Policy[]){
  // Dedicated file path must be deliberately provided by caller. No production adapter or defaults.
  check(typeof path==='string'&&path.length>0,'PATH')
  this.policies=new Map()
  for(const p of policies){
   check(key(p.source)&&key(p.stream)&&Number.isSafeInteger(p.maxAgeMs)&&p.maxAgeMs>=0&&
     Number.isSafeInteger(p.maxRows)&&p.maxRows>0&&p.maxRows<=10000&&Number.isSafeInteger(p.maxBytes)&&p.maxBytes>0&&p.maxBytes<=32*1024*1024,'POLICY')
   const k=JSON.stringify([p.source,p.stream]);check(!this.policies.has(k),'DUPLICATE_POLICY');this.policies.set(k,{...p})
  }
  this.db=new DatabaseSync(path)
  try { this.db.exec(`
   PRAGMA busy_timeout=1000;
   CREATE TABLE IF NOT EXISTS archive_bda005_cursor(source TEXT,stream TEXT,cursor TEXT NOT NULL,PRIMARY KEY(source,stream));
   CREATE TABLE IF NOT EXISTS archive_bda005_records(source TEXT,stream TEXT,kind TEXT,k TEXT,revision INTEGER,body TEXT NOT NULL,hash TEXT NOT NULL,
     PRIMARY KEY(source,stream,kind,k,revision));
   CREATE TABLE IF NOT EXISTS archive_bda005_batches(source TEXT,stream TEXT,id TEXT,hash TEXT NOT NULL,PRIMARY KEY(source,stream,id));
   CREATE TABLE IF NOT EXISTS archive_bda005_quarantine(source TEXT,stream TEXT,id TEXT,hash TEXT,reason TEXT NOT NULL,body TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(source,stream,id,hash));
  `) } catch(e){this.db.close();throw e}
 }
 close(){this.db.close()}
 private policy(source:string,stream:string){const p=this.policies.get(JSON.stringify([source,stream]));check(p,'SOURCE_POLICY_UNKNOWN');return p!}
 cursor(source:string,stream:string){
  this.policy(source,stream)
  return (this.db.prepare('SELECT cursor FROM archive_bda005_cursor WHERE source=? AND stream=?').get(source,stream)?.cursor as string|undefined)??null
 }
 private decode(body:string,hash:string):Entry{
  check(digest(body)===hash,'CHECKSUM_MISMATCH')
  const [source,stream,kind,k,revision,effectiveAt,availableAt,observedAt,provenance,mode,payload]=JSON.parse(body)
  return {source,stream,kind,key:k,revision,effectiveAt,availableAt,observedAt,provenance,mode,payload}
 }
 /** Caller-supplied semantic validator is mandatory; fixture only. Checkpoint advances atomically with a complete page. */
 ingest(p:Page,cutoff:string,validate:(entry:Entry)=>boolean):Result{
  const policy=this.policy(p.source,p.stream);stamp(cutoff)
  check(typeof validate==='function'&&key(p.batchId)&&key(p.next)&&(p.from===null||key(p.from))&&p.from!==p.next&&Array.isArray(p.entries)&&Array.isArray(p.expectedKeys),'PAGE')
  check(p.entries.length<=policy.maxRows&&p.expectedKeys.length<=policy.maxRows,'ROW_LIMIT')
  const body=JSON.stringify(p);check(Buffer.byteLength(body)<=policy.maxBytes,'BYTE_LIMIT')
  const hash=pageHash(p)
  this.db.exec('BEGIN IMMEDIATE')
  try{
   const committed=this.db.prepare('SELECT hash FROM archive_bda005_batches WHERE source=? AND stream=? AND id=?').get(p.source,p.stream,p.batchId)
   if(committed?.hash===hash){this.db.exec('COMMIT');return {status:'REPLAY',reason:null}}
   const quarantine=(reason:string):Result=>{
    this.db.prepare('INSERT OR IGNORE INTO archive_bda005_quarantine(source,stream,id,hash,reason,body) VALUES(?,?,?,?,?,?)').run(p.source,p.stream,p.batchId,hash,reason,body)
    this.db.exec('COMMIT');return {status:'QUARANTINED',reason}
   }
   if(committed)return quarantine('BATCH_ID_CONFLICT')
   if(this.cursor(p.source,p.stream)!==p.from)return quarantine('CURSOR_MISMATCH')
   const expected=new Set(p.expectedKeys)
   if(!expected.size||expected.size!==p.expectedKeys.length||[...expected].some(k=>!key(k)))return quarantine('UNVERIFIED_COVERAGE')
   const seen=new Set<string>(),pending:Entry[]=[];const byVersion=new Map<string,Entry>()
   const rows=[...p.entries].sort((a,b)=>a.revision-b.revision)
   for(const e of rows){
    let okay=false
    try{
     const a=e.availableAt===null?null:stamp(e.availableAt),o=stamp(e.observedAt),t=stamp(e.effectiveAt)
     okay=e.mode==='SYNTHETIC'&&e.source===p.source&&e.stream===p.stream&&kinds.includes(e.kind)&&key(e.key)&&key(e.provenance)&&
       Number.isSafeInteger(e.revision)&&e.revision>=1&&a!==null&&t<=a&&a<=o&&o<=stamp(cutoff)&&typeof e.payload==='string'&&
       JSON.parse(e.payload)!==undefined&&validate(structuredClone(e))===true
    }catch{okay=false}
    if(!okay)return quarantine('ENTRY_UNVERIFIED')
    // Coverage identity includes kind and revision, so unexpected versions cannot silently satisfy missing keys.
    const slot=e.kind+':'+e.key+':'+e.revision
    if(!expected.has(slot)||seen.has(slot))return quarantine('DUPLICATE_OR_UNEXPECTED')
    seen.add(slot)
    const raw=packed(e),h=digest(raw)
    const existing=this.db.prepare('SELECT body,hash FROM archive_bda005_records WHERE source=? AND stream=? AND kind=? AND k=? AND revision=?').get(e.source,e.stream,e.kind,e.key,e.revision)
    if(existing){
     if(digest(String(existing.body))!==existing.hash||existing.hash!==h)return quarantine('RECORD_CONFLICT_OR_CORRUPTION')
     continue
    }
    const prev=byVersion.get(JSON.stringify([e.kind,e.key,e.revision-1]))
    const stored=e.revision>1?this.db.prepare('SELECT body,hash FROM archive_bda005_records WHERE source=? AND stream=? AND kind=? AND k=? AND revision=?').get(e.source,e.stream,e.kind,e.key,e.revision-1):undefined
    if(e.revision>1&&!prev&&!stored)return quarantine('REVISION_GAP')
    let prior:Entry|undefined
    try{prior=prev??(stored?this.decode(String(stored.body),String(stored.hash)):undefined)}catch{return quarantine('RECORD_CONFLICT_OR_CORRUPTION')}
    if(prior&&(prior.effectiveAt!==e.effectiveAt||prior.observedAt>e.observedAt||prior.availableAt!>e.availableAt!))return quarantine('REVISION_CHRONOLOGY')
    pending.push(e);byVersion.set(JSON.stringify([e.kind,e.key,e.revision]),e)
   }
   if(seen.size!==expected.size)return quarantine('MISSING_EXPECTED')
   const put=this.db.prepare('INSERT INTO archive_bda005_records VALUES(?,?,?,?,?,?,?)')
   for(const e of pending){const raw=packed(e);put.run(e.source,e.stream,e.kind,e.key,e.revision,raw,digest(raw))}
   this.db.prepare('INSERT INTO archive_bda005_batches VALUES(?,?,?,?)').run(p.source,p.stream,p.batchId,hash)
   this.db.prepare('INSERT INTO archive_bda005_cursor VALUES(?,?,?) ON CONFLICT(source,stream) DO UPDATE SET cursor=excluded.cursor').run(p.source,p.stream,p.next)
   // Only a repaired identical coverage manifest may clear a missing-page quarantine; other conflicts stay blocked.
   for(const q of this.db.prepare('SELECT hash,body FROM archive_bda005_quarantine WHERE source=? AND stream=? AND id=? AND reason=? AND resolved=0').all(p.source,p.stream,p.batchId,'MISSING_EXPECTED')){
    const old=JSON.parse(String(q.body)) as Page
    if(old.from===p.from&&old.next===p.next&&JSON.stringify([...old.expectedKeys].sort())===JSON.stringify([...p.expectedKeys].sort()))
     this.db.prepare('UPDATE archive_bda005_quarantine SET resolved=1 WHERE source=? AND stream=? AND id=? AND hash=?').run(p.source,p.stream,p.batchId,q.hash!)
   }
   this.db.exec('COMMIT');return {status:'COMMITTED',reason:null}
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 read(source:string,stream:string,kind:Kind,k:string,cutoff:string){
  const policy=this.policy(source,stream),now=stamp(cutoff);check(key(k)&&kinds.includes(kind),'QUERY')
  if(this.db.prepare('SELECT 1 FROM archive_bda005_quarantine WHERE source=? AND stream=? AND resolved=0 LIMIT 1').get(source,stream))return {status:'QUARANTINED',entry:null} as const
  const rows=this.db.prepare('SELECT body,hash FROM archive_bda005_records WHERE source=? AND stream=? AND kind=? AND k=? ORDER BY revision DESC').all(source,stream,kind,k)
  const entries=rows.map(r=>this.decode(String(r.body),String(r.hash)))
  const e=entries.find(x=>x.effectiveAt<=cutoff&&x.availableAt!==null&&x.availableAt<=cutoff&&x.observedAt<=cutoff)
  if(!e)return {status:'UNKNOWN',entry:null} as const
  if(now-stamp(e.effectiveAt)>policy.maxAgeMs)return {status:'STALE',entry:null} as const
  return {status:'READY',entry:e} as const
 }
 stats(){return {records:Number(this.db.prepare('SELECT count(*) AS n FROM archive_bda005_records').get()?.n),quarantined:Number(this.db.prepare('SELECT count(*) AS n FROM archive_bda005_quarantine').get()?.n)}}
}
/** One in-flight acquisition per stream in one owner process; independent streams stay separate. */
export class SingleFlight {
 private pending=new Map<string,Promise<unknown>>()
 run<T>(id:string,load:()=>Promise<T>):Promise<T>{
  check(key(id),'FLIGHT_KEY')
  const existing=this.pending.get(id);if(existing)return existing as Promise<T>
  const p=Promise.resolve().then(load);this.pending.set(id,p)
  const clear=()=>{if(this.pending.get(id)===p)this.pending.delete(id)}
  void p.then(clear,clear);return p
 }
}
