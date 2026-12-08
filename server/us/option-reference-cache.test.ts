import assert from 'node:assert/strict'
import test from 'node:test'
import { optionReferenceCache } from './option-reference-cache.ts'
test('calendar cache coalesces concurrent identical reference requests and expires',async()=>{
 let now=1000,calls=0
 const get=optionReferenceCache<number>(2,100,()=>now)
 const fetch=async()=>++calls
 assert.deepEqual(await Promise.all([get('NYSE/day',fetch),get('NYSE/day',fetch)]),[1,1])
 assert.equal(await get('NYSE/day',fetch),1)
 assert.equal(await get('NASDAQ/day',fetch),2)
 now+=100
 assert.equal(await get('NYSE/day',fetch),3)
})
test('cache is bounded and failed reference requests are never cached',async()=>{
 const get=optionReferenceCache<number>(2,100,()=>1000)
 let calls=0
 const fetch=async()=>++calls
 await assert.rejects(get('bad',async()=>{throw Error('provider failure')}))
 assert.equal(await get('bad',fetch),1)
 await get('second',fetch);await get('third',fetch)
 assert.equal(await get('bad',fetch),4)
})
test('cache caps in-flight reference requests without bypassing the limit',async()=>{
 const get=optionReferenceCache<number>(1)
 let finish!:(value:number)=>void
 const a=get('one',()=>new Promise<number>(resolve=>{finish=resolve}))
 await assert.rejects(get('two',async()=>2),/capacity/)
 finish(1);assert.equal(await a,1)
 assert.equal(await get('two',async()=>2),2)
})
