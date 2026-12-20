import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { spawnSync } from 'node:child_process'
import { fixture, start, executePart, checkpoint, restore, finish, compareExisting } from './v6-val001-replay.ts'

const full=()=>finish(executePart(start(),0,fixture.length))
test('VAL-001 actual V5 replay matches three synthetic trade fills, decision time and fee/slippage',()=>{
  const s=full(), comparable=compareExisting(s)
  assert.equal(comparable.length,3)
  assert.equal(s.decisions.length,4)
  assert.equal(s.decisions[2]!.buy,false)
  assert.equal(s.fills.length,6)
  assert.deepEqual(comparable.map(x=>[x.entry,x.exit]),[[10.2,11],[10.5,9.9],[10.9,11.3]])
  assert.ok(comparable[0]!.netPercent>0 && comparable[1]!.netPercent<0)
  assert.ok(s.drawdown>0 && s.maxExposure>0)
})
test('VAL-001 every cut preserves open lot, pending order, RNG, feature, cash, equity, PnL and risk',()=>{
  const expected=full()
  for(let cut=1;cut<fixture.length;cut++){
    const first=executePart(start(),0,cut)
    const recovered=restore(checkpoint(first,100,200),101)
    assert.deepEqual(finish(executePart(recovered,cut,fixture.length)),expected)
  }
})
test('VAL-001 one bar per partition with atomic disk checkpoint and fresh deserialization',()=>{
  const dir=mkdtempSync(join(tmpdir(),'v6-val001-'))
  try {
    const file=join(dir,'state.json'), temp=file+'.tmp'
    let s=start()
    for(let i=0;i<fixture.length;i++){
      s=executePart(s,i,i+1)
      writeFileSync(temp,checkpoint(s,100,200),'utf8')
      renameSync(temp,file)
      s=restore(readFileSync(file,'utf8'),101)
    }
    assert.deepEqual(finish(s),full())
  } finally {rmSync(dir,{recursive:true,force:true})}
})
test('VAL-001 interrupted child and new-process scientific resume',()=>{
  const dir=mkdtempSync(join(tmpdir(),'v6-val001-child-'))
  try {
    const file=join(dir,'state.json')
    const moduleUrl=new URL('./v6-val001-replay.ts',import.meta.url).href
    const prefix='import {start,executePart,checkpoint,restore,finish,fixture} from '+JSON.stringify(moduleUrl)+'; import {writeFileSync,readFileSync} from "node:fs";'
    const first=spawnSync(process.execPath,['--input-type=module','-e',prefix+
      'writeFileSync(process.argv[1],checkpoint(executePart(start(),0,2),100,200));process.exit(71)',file],{encoding:'utf8',timeout:5000})
    assert.equal(first.status,71,first.stderr)
    const second=spawnSync(process.execPath,['--input-type=module','-e',prefix+
      'const s=restore(readFileSync(process.argv[1],"utf8"),101);console.log(JSON.stringify(finish(executePart(s,s.cursor,fixture.length))))',file],{encoding:'utf8',timeout:5000})
    assert.equal(second.status,0,second.stderr)
    assert.deepEqual(JSON.parse(second.stdout),full())
  } finally {rmSync(dir,{recursive:true,force:true})}
})
test('VAL-001 duplicate, gap, incomplete, corruption and expired checkpoints vetoed',()=>{
  const s=executePart(start(),0,2)
  assert.ok(s.lot)
  assert.throws(()=>executePart(s,0,3),/partition/)
  assert.throws(()=>executePart(s,3,4),/partition/)
  assert.throws(()=>finish(s),/incomplete/)
  const ck=checkpoint(s,100,200)
  assert.throws(()=>restore(ck,200),/expiry/)
  assert.throws(()=>restore(ck,99),/expiry/)
  const e=JSON.parse(ck);e.payload=e.payload.replace('"cursor":2','"cursor":3')
  assert.throws(()=>restore(JSON.stringify(e),101),/integrity/)
  assert.throws(()=>restore(ck.slice(0,-4),101))
})
test('VAL-001 bounded CPU fixture timing, no throughput or production claim',()=>{
  const begin=performance.now()
  for(let i=0;i<100;i++) compareExisting(full())
  const ms=performance.now()-begin
  assert.ok(Number.isFinite(ms))
  console.log(JSON.stringify({scope:'synthetic only',rounds:100,barsPerRound:fixture.length,wallMs:ms}))
})
