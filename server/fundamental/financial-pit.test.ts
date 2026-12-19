import test from 'node:test'
import assert from 'node:assert/strict'
import { FinancialPit,amount,quarterFlow } from './financial-pit.ts'
import type {Filing,Period,Basis} from './financial-pit.ts'
const p:Period={fiscalYear:2026,quarter:2,start:'2026-01-01',end:'2026-06-30'}
const q:Period={...p,quarter:1,end:'2026-03-31'}
const prior:Period={...p,fiscalYear:2025,start:'2025-01-01',end:'2025-06-30'}
const basis:Basis={standard:'TMS29',date:p.end}
const at=(d:string)=>d+'T12:00:00.000Z'
const f=(n=1):Filing=>({instrumentId:'asset-1',sourceId:'fixture',mode:'SYNTHETIC',seriesId:'report-1',revision:n,
 disclosureId:String(n),disclosureUrl:'https://example.invalid/report/'+n,previousDisclosureId:n===1?null:String(n-1),
 publishedAt:at(n===1?'2026-08-01':'2026-08-15'),availableAt:at(n===1?'2026-08-01':'2026-08-15'),observedAt:at(n===1?'2026-08-02':'2026-08-16'),
 period:p,scope:'CONSOLIDATED',currency:'TRY',unit:1000,basis,taxonomy:'fixture-v1',status:'FILED',
 rows:[{period:p,kind:'CURRENT',basis,fields:{BALANCE:{assets:500,missing:null},INCOME:{revenue:n===1?120:130,profit:-3},CASH_FLOW:{operating:30}}},
 {period:q,kind:'COMPARATIVE',basis,fields:{INCOME:{revenue:50},CASH_FLOW:{operating:12}}},
 {period:prior,kind:'COMPARATIVE',basis,fields:{INCOME:{revenue:100}}}]})
const create=(rows:Filing[])=>new FinancialPit(rows,'SYNTHETIC')
const read=(pit:FinancialPit,d:string)=>pit.asOf('asset-1','fixture','CONSOLIDATED',p,at(d))
test('period end is not publication or receipt; only known revision returned',()=>{
 const x=create([f(2),f()])
 assert.equal(read(x,'2026-06-30').status,'UNKNOWN')
 assert.equal(read(x,'2026-08-01').status,'UNKNOWN')
 assert.equal(read(x,'2026-08-02').filing?.revision,1)
 assert.equal(read(x,'2026-08-15').filing?.revision,1)
 assert.equal(read(x,'2026-08-16').filing?.revision,2)
})
test('as-of old revision immutable even if input/output mutated',()=>{
 const row=f(),x=create([row,f(2)])
 row.rows[0].fields.INCOME!.revenue=999
 const old=read(x,'2026-08-12').filing!
 assert.equal(amount(old,p,'INCOME','revenue'),120000)
 old.rows[0].fields.INCOME!.revenue=0
 assert.equal(amount(read(x,'2026-08-12').filing!,p,'INCOME','revenue'),120000)
})
test('missing availability never silently falls back to old report',()=>{
 const unknown={...f(2),availableAt:null}
 assert.equal(read(create([f(),unknown]),'2026-08-16').status,'UNKNOWN_AVAILABILITY')
 assert.equal(read(create([{...f(),availableAt:null},f(2)]),'2026-08-16').status,'UNKNOWN_AVAILABILITY')
})
test('known withdrawal invalidates filing only from knowledge time',()=>{
 const withdrawn:Filing={...f(2),status:'WITHDRAWN',rows:[]}
 const x=create([f(),withdrawn])
 assert.equal(read(x,'2026-08-15').status,'READY')
 assert.equal(read(x,'2026-08-16').status,'WITHDRAWN')
})
test('duplicate, missing original, predecessor and conflicting series veto',()=>{
 assert.throws(()=>create([f(),f()]),/DUPLICATE/)
 assert.throws(()=>create([f(2)]),/MISSING_ORIGINAL/)
 assert.throws(()=>create([f(),{...f(2),previousDisclosureId:'bad'}]),/REVISION_CHAIN/)
 assert.throws(()=>create([f(),{...f(2),seriesId:'other'}]),/AMBIGUOUS_SERIES/)
 assert.throws(()=>create([f(),{...f(2),observedAt:at('2026-08-01')}]),/CHRONOLOGY/)
})
test('scope, source, identity and exact fiscal period query distinct',()=>{
 const x=create([f()])
 for(const [id,source,scope,period] of [['bad','fixture','CONSOLIDATED',p],['asset-1','other','CONSOLIDATED',p],['asset-1','fixture','STANDALONE',p],['asset-1','fixture','CONSOLIDATED',q]] as const)
  assert.equal(x.asOf(id,source,scope,period,at('2026-09-01')).status,'UNKNOWN')
})
test('comparative restatement is not a historical filing',()=>{
 const x=create([f()])
 assert.equal(amount(read(x,'2026-08-03').filing!,prior,'INCOME','revenue'),100000)
 assert.equal(x.asOf('asset-1','fixture','CONSOLIDATED',prior,at('2026-09-01')).status,'UNKNOWN')
})
test('wrong purchasing power date or nominal mix rejected',()=>{
 const row=f();row.rows[1].basis={standard:'TMS29',date:q.end}
 assert.throws(()=>create([row]),/ROW_CONTEXT/)
 const row2=f();row2.rows[1].basis={standard:'NOMINAL',date:null}
 assert.throws(()=>create([row2]),/ROW_CONTEXT/)
})
test('unit normalization, negative result, null and zero separate',()=>{
 const row=f();row.rows[0].fields.BALANCE!.cash=0
 const x=read(create([row]),'2026-08-03').filing!
 assert.equal(amount(x,p,'BALANCE','assets'),500000)
 assert.equal(amount(x,p,'INCOME','profit'),-3000)
 assert.equal(amount(x,p,'BALANCE','cash'),0)
 assert.equal(amount(x,p,'BALANCE','missing'),null)
 assert.equal(amount(x,p,'BALANCE','notReported'),null)
})
test('quarterly flows from same filing, basis and fiscal year; no missing imputation',()=>{
 const row=read(create([f()]),'2026-08-03').filing!
 assert.equal(quarterFlow(row,p,'INCOME','revenue'),70000)
 assert.equal(quarterFlow(row,p,'CASH_FLOW','operating'),18000)
 assert.equal(quarterFlow(row,q,'INCOME','revenue'),50000)
 assert.equal(quarterFlow(row,p,'INCOME','profit'),null)
})
test('currency and scope preserved, no implicit currency conversion',()=>{
 const row=f();row.currency='USD';row.scope='STANDALONE'
 const x=create([row]).asOf('asset-1','fixture','STANDALONE',p,at('2026-09-01')).filing!
 assert.equal(x.currency,'USD');assert.equal(amount(x,p,'INCOME','revenue'),120000)
})
test('unsafe amount, publication time, malformed date and unsafe URL rejected',()=>{
 const row=f();row.rows[0].fields.INCOME!.revenue=Number.MAX_SAFE_INTEGER
 assert.throws(()=>create([row]),/AMOUNT/)
 assert.throws(()=>create([{...f(),availableAt:at('2026-07-01')}]),/AVAILABILITY/)
 assert.throws(()=>create([{...f(),period:{...p,end:'2026-06-31'}}]),/DATE/)
 assert.throws(()=>create([{...f(),disclosureUrl:'https://example.invalid/x?token=x'}]),/DISCLOSURE/)
})
test('fixture separation and official KAP event identity',()=>{
 assert.throws(()=>new FinancialPit([f()]),/IDENTITY/)
 const row={...f(),mode:'OFFICIAL' as const,disclosureUrl:'https://www.kap.org.tr/tr/Bildirim/1'}
 assert.equal(new FinancialPit([row]).asOf('asset-1','fixture','CONSOLIDATED',p,at('2026-08-03')).status,'READY')
 assert.throws(()=>new FinancialPit([{...row,disclosureUrl:'https://kap.org.tr/tr/Bildirim/2'}]),/DISCLOSURE/)
})

test('archive roundtrip retains both revisions and comparative rows without mutation',()=>{
 const x=create([f(2),f()]),copy=x.archive();assert.equal(copy.length,2)
 const restored=create(JSON.parse(JSON.stringify(copy)))
 assert.equal(read(restored,'2026-08-02').filing?.revision,1)
 assert.equal(read(restored,'2026-08-16').filing?.revision,2)
 copy[0].rows.length=0;assert.equal(x.archive()[0].rows.length,3)
})
