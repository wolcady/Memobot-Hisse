import test from 'node:test'
import assert from 'node:assert/strict'
import {planBatches, coverageLabel,digestPayload,FixtureCache,FixtureStream,RetryCircuit} from './uda-006-lineage.ts'
import type {Request,Lineage} from './uda-006-lineage.ts'
const start='2026-01-02T14:30:00.000Z',end='2026-01-02T14:31:00.000Z',asOf='2026-01-02T14:32:00.000Z'
const r:Request={feed:'iex',instrumentId:'AAPL',timeframe:'1Min',basis:'RAW',start,end,asOf,mode:'SYNTHETIC'}
const row:Lineage={source:'ALPACA',feed:r.feed,instrumentId:r.instrumentId,timeframe:r.timeframe,basis:r.basis,start,end,availableAt:end,observedAt:asOf,evidenceId:'fixture-1',mode:'SYNTHETIC',transport:'BATCH',payload:'fixture',digest:digestPayload('fixture')}
const cache=()=>new FixtureCache(5,60000)
test('batch slices and dedupes exact requests',()=>assert.deepEqual(planBatches([r,r,{...r,instrumentId:'MSFT'}],1).map(x=>x.length),[1,1]))
test('batch separation by feed and basis',()=>assert.equal(planBatches([r,{...r,feed:'sip'},{...r,basis:'ALL_ADJUSTED'}],10).length,3))
test('IEX is visibly IEX only',()=>assert.equal(coverageLabel('iex'),'IEX_ONLY'))
test('observed paths fail closed',()=>{assert.throws(()=>planBatches([{...r,mode:'OBSERVED'}],1),/OBSERVED_DISABLED/);assert.throws(()=>cache().put(r,{...row,mode:'OBSERVED'}),/IDENTITY/)})
test('invalid clock and future window rejected',()=>{assert.throws(()=>planBatches([{...r,asOf:end.slice(0,-1)}],1),/UTC/);assert.throws(()=>planBatches([{...r,asOf:start}],1),/WINDOW/)})
test('cache feed, basis, cutoff and TTL isolated',()=>{const c=cache();c.put(r,row);assert.deepEqual(c.get(r,asOf),row);assert.equal(c.get({...r,feed:'sip'},asOf),null);assert.equal(c.get({...r,basis:'ALL_ADJUSTED'},asOf),null);assert.equal(c.get(r,'2026-01-02T14:33:00.000Z'),null);assert.equal(c.get(r,end),null)})
test('cache digest and PIT enforced',()=>{assert.throws(()=>cache().put(r,{...row,payload:'modified'}),/LINEAGE/);assert.throws(()=>cache().put(r,{...row,observedAt:'2026-01-02T14:33:00.000Z'}),/PIT/)})
test('cache rejects conflicting evidence and stays quarantined',()=>{const c=cache();c.put(r,row);c.put(r,row);assert.throws(()=>c.put(r,{...row,evidenceId:'other'}),/CONFLICT/);assert.equal(c.get(r,asOf),null);assert.throws(()=>c.put(r,row),/CONFLICT/)})
test('cache bounded and immutable copies',()=>{const c=new FixtureCache(1,60000);c.put(r,row);const v=c.get(r,asOf);assert.ok(v);v.payload='changed';assert.equal(c.get(r,asOf)?.payload,'fixture');assert.throws(()=>c.put({...r,feed:'sip'},{...row,feed:'sip'}),/CACHE_FULL/)})
test('retry honors provider delay beyond cap and single flight',()=>{const c=new RetryCircuit(2,100,500,1000);assert.equal(c.begin(0),true);assert.equal(c.begin(0),false);c.fail(0,'RATE_LIMIT',2000);assert.equal(c.begin(1999),false);assert.equal(c.begin(2000),true);c.fail(2000,'TRANSIENT');assert.equal(c.begin(2999),false);assert.equal(c.begin(3000),true);c.success(3000);assert.equal(c.state().failures,0)})
test('auth and invalid response latch off',()=>{for(const kind of ['AUTH','INVALID'] as const){const c=new RetryCircuit(2,100,500,1000);c.begin(0);c.fail(0,kind);assert.equal(c.begin(99999),false)}})
test('stream duplicate, gap and resync veto',()=>{const s=new FixtureStream(r,0),v={...row,transport:'STREAM'} as const;assert.equal(s.accept(r,v,1),'ACCEPTED');assert.equal(s.accept(r,v,1),'DUPLICATE');assert.equal(s.accept(r,v,3),'RESYNC_REQUIRED');assert.equal(s.accept(r,v,2),'RESYNC_REQUIRED')})
test('stream mismatch and conflicting duplicate',()=>{const s=new FixtureStream(r,0),v={...row,transport:'STREAM'} as const;assert.throws(()=>s.accept({...r,feed:'sip'},{...v,feed:'sip'},1),/STREAM_IDENTITY/);assert.equal(s.accept(r,v,1),'ACCEPTED');assert.equal(s.accept(r,{...v,evidenceId:'other'},1),'RESYNC_REQUIRED')})
