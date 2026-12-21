import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {snapshot,walkForward,type Engine} from './v6-val002-pit.ts'
import {ExperimentJournal,type Spec,type Result} from './v6-val006-experiment.ts'
const h='a'.repeat(64),g='b'.repeat(64)
const make=(engine:Engine='BIST',name='exp',shift=0,source=h)=>{
  const s=snapshot(engine,source,1000+shift,Array.from({length:20},(_,i)=>({id:'r'+i,at:i*10+shift,featureKnownAt:i*10+shift,labelEnd:i*10+shift+1,labelKnownAt:i*10+shift+2,feature:i})))
  const p=walkForward(s,'anchored',6,3,15,2)
  const spec:Spec={id:name,engine,model:{id:'model',configHash:h},baseline:{id:'base',configHash:h},candidates:[{id:'a',configHash:h},{id:'b',configHash:g}],seed:42,codeSha:'c'.repeat(40),scenarios:[{id:'low',policyHash:h},{id:'stress',policyHash:g}],primaryScenario:'low',alpha:.05,embargoMs:0}
  return {s,p,spec}
}
const withRoot=(fn:(root:string)=>void)=>{const root=mkdtempSync(join(tmpdir(),'v6-val006-'));try{fn(root)}finally{rmSync(root,{recursive:true,force:true})}}
const record=(j:ExperimentJournal,f:ReturnType<typeof make>,fail=false)=>{
  for(const c of ['base','a','b'])for(const scenario of ['low','stress']){
    const failed=c==='b'&&scenario==='stress'
    const row:Result={candidate:c,scenario,status:failed?'failed':'complete',score:failed?null:c==='base'?1:c==='a'?(fail?0:3):10,p:failed?null:c==='base'?1:.0001,artifactHash:h,foldPlanHash:f.p.hash}
    j.record(f.spec.id,row)
  }
}
test('manifest, all results and failed experiment survive fresh instance',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);record(j,f);const reopened=new ExperimentJournal(root),x=reopened.inspect('exp');assert.equal(x.results.length,6);assert.equal(x.results.filter(r=>r.status==='failed').length,1);assert.equal(x.manifest.spec.seed,42);assert.equal(reopened.reserve('exp').selected,'a');assert.throws(()=>j.reserve('exp'),/consumed/)}))
test('complete family required; wrong fold and duplicate result veto',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);assert.throws(()=>j.reserve('exp'),/missing/);const r:Result={candidate:'a',scenario:'low',status:'complete',score:3,p:.001,artifactHash:h,foldPlanHash:f.p.hash};assert.throws(()=>j.record('exp',{...r,foldPlanHash:g}),/fold identity/);j.record('exp',r);assert.throws(()=>j.record('exp',r),/duplicate/)}))
test('baseline hurdle, all cost scenarios and Holm gate',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);record(j,f,true);assert.throws(()=>j.reserve('exp'),/eligible/)}))
test('snapshot and fold mutation veto',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);assert.throws(()=>j.register(f.spec,{...f.s,hash:g},f.p),/snapshot/);assert.throws(()=>j.register(f.spec,f.s,{...f.p,hash:g}),/fold manifest/)}))
test('holdout is spent before result, failed outcome does not refund',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);record(j,f);j.reserve('exp');j.finish('exp','failed',h);assert.throws(()=>j.finish('exp','complete',h),/finish state/);assert.throws(()=>j.reserve('exp'),/consumed/);assert.throws(()=>j.record('exp',{candidate:'a',scenario:'low',status:'complete',score:2,p:.01,artifactHash:h,foldPlanHash:f.p.hash}),/frozen/)}))
test('new alias and rehashed overlapping window cannot reopen, independent market can',()=>withRoot(root=>{const j=new ExperimentJournal(root);for(const f of [make(),make('BIST','alias',5,g),make('US','other')]){j.register(f.spec,f.s,f.p);record(j,f)}j.reserve('exp');assert.throws(()=>j.reserve('alias'),/overlapping/);assert.equal(j.reserve('other').selected,'a')}))
test('corruption and orphan lock fail closed',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);const path=join(root,'000001.json'),txt=readFileSync(path,'utf8');writeFileSync(path,txt.replace('model','wrong'));assert.throws(()=>j.inspect('exp'),/hash chain/);writeFileSync(path,txt);writeFileSync(join(root,'.lock'),'orphan');assert.throws(()=>j.inspect('exp'),/EEXIST/)}))
test('malformed trial and duplicate registration rejected',()=>withRoot(root=>{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);assert.throws(()=>j.register(f.spec,f.s,f.p),/duplicate/);assert.throws(()=>j.record('exp',{candidate:'a',scenario:'low',status:'failed',score:1,p:null,artifactHash:h,foldPlanHash:f.p.hash}),/validity/)}))
function child(root:string){return new Promise<number|null>((resolve,reject)=>{const module=new URL('./v6-val006-experiment.ts',import.meta.url).href;const code=`import {ExperimentJournal} from ${JSON.stringify(module)};try{new ExperimentJournal(process.argv[1]).reserve('exp')}catch{process.exitCode=2}`;const p=spawn(process.execPath,['--experimental-strip-types','--input-type=module','-e',code,root],{stdio:'ignore'});p.on('error',reject);p.on('exit',resolve)})}
test('two independent processes race for one reservation and restart cannot reuse',async()=>{const root=mkdtempSync(join(tmpdir(),'v6-val006-race-'));try{const f=make(),j=new ExperimentJournal(root);j.register(f.spec,f.s,f.p);record(j,f);const results=await Promise.all([child(root),child(root)]);assert.deepEqual(results.sort(),[0,2]);assert.equal(await child(root),2);assert.ok(j.inspect('exp').reserved)}finally{rmSync(root,{recursive:true,force:true})}})

test('previous locked timestamps cannot enter later tuning even in pre-registered experiment',()=>withRoot(root=>{
  const j=new ExperimentJournal(root),a=make(),b=make('BIST','future',40,g),c=make('BIST','later',50,g)
  j.register(a.spec,a.s,a.p);record(j,a);j.register(b.spec,b.s,b.p);j.reserve('exp')
  assert.throws(()=>record(j,b),/spent OOS cannot enter research/)
  assert.throws(()=>j.register(c.spec,c.s,c.p),/spent OOS cannot enter research/)
}))

test('prospective OOS already used in another experiment research is rejected',()=>withRoot(root=>{
  const j=new ExperimentJournal(root),a=make(),b=make('BIST','future',40,g)
  j.register(a.spec,a.s,a.p);record(j,a);j.register(b.spec,b.s,b.p);record(j,b)
  assert.throws(()=>j.reserve('exp'),/previously used for research/)
}))
