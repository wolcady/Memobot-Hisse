import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {PitArchive,SingleFlight} from './pit-archive.ts'
import type {Entry,Page} from './pit-archive.ts'
const at=(d:string)=>d+'T12:00:00.000Z'
const recent=at('2026-12-18'),now=at('2026-12-19')
const policy={source:'fixture',stream:'bars',maxAgeMs:2*86400000,maxRows:2000,maxBytes:4*1024*1024}
const entry=(key='a',revision=1):Entry=>({source:'fixture',stream:'bars',kind:'PRICE',key,revision,effectiveAt:recent,availableAt:recent,observedAt:recent,provenance:'fixture-v1',mode:'SYNTHETIC',payload:JSON.stringify({close:100+revision})})
const slot=(e:Entry)=>e.kind+':'+e.key+':'+e.revision
const page=(entries:Entry[],from:string|null=null,next='c1',batchId='b1'):Page=>({source:'fixture',stream:'bars',batchId,from,next,expectedKeys:entries.map(slot),entries})
const verify=(e:Entry)=>JSON.parse(e.payload).close>0
const read=(a:PitArchive,key='a',cutoff=now)=>a.read('fixture','bars','PRICE',key,cutoff)
function withArchive(fn:(a:PitArchive,path:string)=>void){
 const dir=mkdtempSync(join(tmpdir(),'bda005-')),path=join(dir,'test.sqlite'),a=new PitArchive(path,[policy])
 try{fn(a,path)}finally{a.close();rmSync(dir,{recursive:true,force:true})}
}
test('durable page, cursor and idempotent replay survive reopening',()=>withArchive((a,path)=>{
 const p=page([entry()]);assert.equal(a.ingest(p,now,verify).status,'COMMITTED')
 const reader=new PitArchive(path,[policy])
 try{assert.equal(reader.cursor('fixture','bars'),'c1');assert.equal(read(reader).status,'READY')
 assert.equal(reader.ingest(p,now,verify).status,'REPLAY');assert.equal(reader.stats().records,1)}finally{reader.close()}
}))
test('missing expected record atomic quarantine and same manifest repair',()=>withArchive(a=>{
 const p=page([entry()]);p.expectedKeys.push(slot(entry('b')))
 assert.equal(a.ingest(p,now,verify).reason,'MISSING_EXPECTED')
 assert.deepEqual(a.stats(),{records:0,quarantined:1});assert.equal(a.cursor('fixture','bars'),null)
 assert.equal(read(a).status,'QUARANTINED')
 p.entries.push(entry('b'));assert.equal(a.ingest(p,now,verify).status,'COMMITTED')
 assert.equal(read(a).status,'READY');assert.deepEqual(a.stats(),{records:2,quarantined:1})
}))
test('duplicate, unexpected and stale cursor do not advance',()=>withArchive(a=>{
 const p=page([entry()]);p.entries.push(entry());assert.equal(a.ingest(p,now,verify).reason,'DUPLICATE_OR_UNEXPECTED')
 assert.equal(a.ingest(page([entry()],'wrong','c2','b2'),now,verify).reason,'CURSOR_MISMATCH')
 assert.equal(a.stats().records,0);assert.equal(a.cursor('fixture','bars'),null)
}))
test('duplicate existing logical record idempotent only if identical',()=>withArchive(a=>{
 a.ingest(page([entry()]),now,verify)
 assert.equal(a.ingest(page([entry()],'c1','c2','b2'),now,verify).status,'COMMITTED')
 const changed={...entry(),payload:'{"close":999}'}
 assert.equal(a.ingest(page([changed],'c2','c3','b3'),now,verify).reason,'RECORD_CONFLICT_OR_CORRUPTION')
 assert.equal(a.cursor('fixture','bars'),'c2');assert.equal(a.stats().records,1);assert.equal(read(a).status,'QUARANTINED')
}))
test('batch reuse with changed manifest fails closed',()=>withArchive(a=>{
 a.ingest(page([entry()]),now,verify)
 assert.equal(a.ingest(page([entry('b')]),now,verify).reason,'BATCH_ID_CONFLICT')
 assert.equal(a.stats().records,1)
}))
test('immutable revision history and as-of visibility',()=>withArchive(a=>{
 a.ingest(page([entry()]),now,verify)
 const next={...entry('a',2),availableAt:now,observedAt:now}
 assert.equal(a.ingest(page([next],'c1','c2','b2'),now,verify).status,'COMMITTED')
 assert.equal(read(a,'a',recent).entry?.revision,1);assert.equal(read(a).entry?.revision,2)
 assert.equal(a.stats().records,2)
}))
test('revision gap rejected',()=>withArchive(a=>{
 assert.equal(a.ingest(page([entry('a',2)]),now,verify).reason,'REVISION_GAP')
 assert.equal(a.stats().records,0)
}))
test('unknown/future availability and failed semantic validation not accepted',()=>withArchive(a=>{
 for(const [i,e] of [{...entry(),availableAt:null},{...entry(),observedAt:at('2026-12-20')},{...entry(),payload:'{"close":-1}'}].entries())
  assert.equal(a.ingest(page([e],null,'c'+i,'b'+i),now,verify).reason,'ENTRY_UNVERIFIED')
 assert.equal(a.stats().records,0)
}))
test('stale based on effective time, not fresh receipt; unknown source rejected',()=>withArchive(a=>{
 a.ingest(page([{...entry(),effectiveAt:at('2026-12-10')}]),now,verify)
 assert.equal(read(a).status,'STALE');assert.throws(()=>a.read('other','bars','PRICE','a',now),/SOURCE_POLICY_UNKNOWN/)
}))
test('checksum tamper veto on read',()=>withArchive((a,path)=>{
 a.ingest(page([entry()]),now,verify)
 const d=new DatabaseSync(path)
 try{d.exec("UPDATE archive_bda005_records SET body='tampered'")}finally{d.close()}
 assert.throws(()=>read(a),/CHECKSUM_MISMATCH/)
}))
test('all six synthetic domains kept separately, bounded 850-instrument batch',()=>withArchive(a=>{
 const items=Array.from({length:850},(_,i)=>entry('asset-'+i))
 for(const kind of ['UNIVERSE','ACTION','CALENDAR','FX','FINANCIAL'] as const)items.push({...entry(),kind})
 assert.equal(a.ingest(page(items),now,verify).status,'COMMITTED')
 assert.equal(a.stats().records,855)
 assert.equal(a.read('fixture','bars','FINANCIAL','a',now).status,'READY')
}))
test('input limits reject before transaction and cursor does not move',()=>withArchive(a=>{
 const p=page(Array.from({length:2001},(_,i)=>entry('x'+i)))
 assert.throws(()=>a.ingest(p,now,verify),/ROW_LIMIT/)
 assert.equal(a.cursor('fixture','bars'),null)
}))
test('one in-flight producer, multiple consumers, rejection clears lease',async()=>{
 const c=new SingleFlight();let calls=0
 const load=async()=>{calls++;return 5}
 assert.deepEqual(await Promise.all([c.run('s',load),c.run('s',load),c.run('s',load)]),[5,5,5]);assert.equal(calls,1)
 await assert.rejects(c.run('s',async()=>{throw Error('fail')}));assert.equal(await c.run('s',load),5);assert.equal(calls,2)
})

test('failed write rolls back every record and watermark; retry after failure succeeds',()=>withArchive((a,path)=>{
 const d=new DatabaseSync(path)
 try{d.exec("CREATE TRIGGER injected_failure BEFORE INSERT ON archive_bda005_records WHEN NEW.k='b' BEGIN SELECT RAISE(ABORT,'synthetic fault'); END;")
 const p=page([entry(),entry('b')]);assert.throws(()=>a.ingest(p,now,verify),/synthetic fault/)
 assert.equal(a.stats().records,0);assert.equal(a.cursor('fixture','bars'),null)
 d.exec('DROP TRIGGER injected_failure');assert.equal(a.ingest(p,now,verify).status,'COMMITTED');assert.equal(a.stats().records,2)
 }finally{d.close()}
}))
