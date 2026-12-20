import test from 'node:test'
import assert from 'node:assert/strict'
import { auditRows,auditFamily,type Design,type Row,type Family,type Trial } from './v6-val004-leakage.ts'
const fixture=()=>{
  const d:Design={engine:'BIST',dates:[10,20,40,50],members:[{symbol:'EXIT',from:0,until:30,knownAt:0,exitKnownAt:30},{symbol:'LIVE',from:0,until:null,knownAt:0,exitKnownAt:null}],trainEnd:35,lockedAt:60,frozenAt:1,fittedIds:['a','b','c','d'],minClassCount:1}
  const rows:Row[]=[['a','EXIT',10,0],['b','EXIT',20,1],['c','LIVE',10,0],['d','LIVE',20,0],['e','LIVE',40,1],['f','LIVE',50,1]].map(([id,symbol,at,label])=>({id:id as string,engine:'BIST',symbol:symbol as string,at:at as number,knownAt:at as number,labelEnd:(at as number)+1,labelKnownAt:(at as number)+2,label:label as 0|1,split:(at as number)<35?'train':'validation'}))
  return {d,rows}
}
test('historic exit and train-only class balance',()=>{const {d,rows}=fixture();const x=auditRows(d,rows);assert.deepEqual(x.trainCounts,[3,1]);assert.deepEqual(x.validationCounts,[0,2]);assert.deepEqual(x.trainWeights,[2/3,2]);assert.equal(x.validationImbalanced,true);assert.equal(x.activationEligible,false)})
test('survivorship and duplicate omission veto',()=>{const {d,rows}=fixture();assert.throws(()=>auditRows(d,rows.filter(r=>r.symbol!=='EXIT')),/incomplete universe/);assert.throws(()=>auditRows(d,[...rows.slice(0,-1),rows[0]!]),/duplicate/)})
test('future feature veto',()=>{const {d,rows}=fixture();rows[0]!.knownAt=11;assert.throws(()=>auditRows(d,rows),/look-ahead/)})
test('late train and validation labels veto',()=>{const {d,rows}=fixture();rows[0]!.labelKnownAt=35;assert.throws(()=>auditRows(d,rows),/train\/validation/);rows[0]!.labelKnownAt=12;rows[5]!.labelKnownAt=60;assert.throws(()=>auditRows(d,rows),/locked OOS/)})
test('fit inputs cannot contain validation rows',()=>{const {d,rows}=fixture();assert.throws(()=>auditRows({...d,fittedIds:['a','b','c','e']},rows),/preprocessing/)})
test('training missing minority veto',()=>{const {d,rows}=fixture();rows[1]!.label=0;assert.throws(()=>auditRows(d,rows),/insufficient training/)})
test('declared membership must be PIT and nonoverlapping',()=>{const {d,rows}=fixture();assert.throws(()=>auditRows({...d,members:[...d.members,{symbol:'LATE',from:0,until:null,knownAt:1,exitKnownAt:null}]},rows),/membership PIT/);assert.throws(()=>auditRows({...d,members:[...d.members,d.members[0]!]},rows),/ambiguous/)})
test('engine isolation and locked calendar',()=>{const {d,rows}=fixture();for(const engine of ['US','OPT'] as const)assert.equal(auditRows({...d,engine},rows.map(r=>({...r,engine}))).engine,engine);assert.throws(()=>auditRows({...d,engine:'US'},rows),/universe observation/);assert.throws(()=>auditRows({...d,dates:[...d.dates,60]},rows),/locked OOS/)})
const f:Family={engine:'US',frozenAt:1,firstEvaluationAt:10,lockedAt:100,ids:['a','b','c','failed'],alpha:.05}
const trials:Trial[]=[{id:'a',status:'complete',split:'validation',p:.01,score:1,endedAt:20},{id:'b',status:'complete',split:'validation',p:.02,score:2,endedAt:20},{id:'c',status:'complete',split:'validation',p:.03,score:3,endedAt:20},{id:'failed',status:'failed',split:'validation',p:null,score:null,endedAt:20}]
test('Holm correction counts failed trials, monotonic and deterministic',()=>{const x=auditFamily(f,trials);assert.deepEqual(x.corrected.map(t=>t.adjustedP),[.04,.06,.06,1]);assert.equal(x.selected,'a');assert.deepEqual(x,auditFamily(f,[...trials].reverse()));assert.equal(x.activationEligible,false)})
test('cherry-picked, repeated or extra trials veto',()=>{assert.throws(()=>auditFamily(f,trials.slice(0,3)),/missing/);assert.throws(()=>auditFamily(f,[...trials.slice(0,3),trials[0]!]),/repeated/);assert.throws(()=>auditFamily(f,[...trials.slice(0,3),{...trials[3]!,id:'new'}]),/snooping/)})
test('OOS, late registration or invalid p veto',()=>{assert.throws(()=>auditFamily({...f,frozenAt:10},trials),/design/);assert.throws(()=>auditFamily(f,[{...trials[0]!,endedAt:100},...trials.slice(1)]),/OOS/);assert.throws(()=>auditFamily(f,[{...trials[0]!,p:NaN},...trials.slice(1)]),/evidence/)})
test('no candidate when no adjusted significance',()=>{assert.equal(auditFamily({...f,alpha:.001},trials).selected,null)})
