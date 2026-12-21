import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyRegime} from './v6-fac004-regimes.ts'
import type {Gaussian1,Gaussian2,RegimeInput,RegimeParams} from './v6-fac004-regimes.ts'
function fixture():RegimeInput{
 let close=100;const bars=[{seq:0,at:1,knownAt:1,high:101,low:99,close}]
 for(let i=0;i<79;i++){
  const r=i<18?Math.sin(i*1.4)*.001:.008+Math.sin(i*1.4)*.003
  const prior=close;close*=Math.exp(r)
  bars.push({seq:i+1,at:i+2,knownAt:i+2,high:close*1.01,low:prior*.99,close})
 }
 return {engine:'US',market:'US',symbol:'REG',feed:'synthetic',currency:'USD',interval:'1d',priceBasis:'RAW',bars,asOf:80,expectedSeq:79,sourceHash:'d'.repeat(64)}
}
const g=(id:string,weight:number,meanVol:number):Gaussian2=>({id,weight,meanReturn:.004,meanVol,varReturn:.0002,cov:0,varVol:.00002})
const m=(id:string,mean:number):Gaussian1=>({id,mean,variance:.0002})
const params:RegimeParams={gmm:[g('quiet',.5,.003),g('volatile',.5,.02)],hmm:{states:[g('calm',1,.003),g('stress',1,.02)],initial:[.5,.5],transition:[[.98,.02],[.05,.95]]},markov:{states:[m('down',-.004),m('up',.008)],initial:[.5,.5],transition:[[.95,.05],[.03,.97]]},confidence:.5,adxPeriod:5,adxTrendThreshold:20,volatilityWindow:22}
const sum=(p:Readonly<Record<string,number>>)=>Object.values(p).reduce((a,b)=>a+b,0)
test('fixed GMM gives normalized causal posterior and stable state IDs',()=>{const r=classifyRegime(fixture(),params);assert.equal(r.gmm.status,'OK');assert.ok(Math.abs(sum(r.gmm.probabilities)-1)<1e-12);assert.ok(['quiet','volatile'].includes(r.gmm.state));assert.equal(r.filteredOnly,true);assert.equal(r.smoothingUsed,false)})
test('HMM uses forward filtering with normalized probabilities',()=>{const r=classifyRegime(fixture(),params);assert.equal(r.hmm.status,'OK');assert.ok(Math.abs(sum(r.hmm.probabilities)-1)<1e-12);assert.ok(['calm','stress'].includes(r.hmm.state))})
test('Markov switching filtered probabilities remain normalized',()=>{const r=classifyRegime(fixture(),params);assert.equal(r.markov.status,'OK');assert.ok(Math.abs(sum(r.markov.probabilities)-1)<1e-12)})
test('Wilder directional movement reports strong upward trend',()=>{const r=classifyRegime(fixture(),params);assert.equal(r.adx.status,'OK');assert.equal(r.adx.regime,'TREND_UP');assert.ok(r.adx.adx!>=20&&r.adx.plusDi!>r.adx.minusDi!)})
test('rolling volatility regime uses trailing-only observations',()=>{const r=classifyRegime(fixture(),params);assert.equal(r.volatility.status,'OK');assert.equal(r.volatility.regime,'HIGH');assert.ok(r.volatility.value!>r.volatility.low!&&r.volatility.value!>=r.volatility.high!)})
test('future bars cannot change as-of state probabilities or hash',()=>{const input=fixture(),base=classifyRegime(input,params),last=input.bars.at(-1)!;const future={...last,seq:80,at:81,knownAt:81,high:last.high*2,low:last.low*2,close:last.close*2};assert.deepEqual(classifyRegime({...input,bars:[...input.bars,future]},params),base)})
test('low posterior confidence produces explicit UNKNOWN',()=>{const r=classifyRegime(fixture(),{...params,confidence:1});assert.equal(r.gmm.status,'UNKNOWN');assert.equal(r.hmm.status,'UNKNOWN');assert.equal(r.markov.status,'UNKNOWN')})
test('short history keeps probabilistic and deterministic regimes UNKNOWN',()=>{const input=fixture(),short={...input,bars:input.bars.slice(0,10),asOf:10,expectedSeq:9};const r=classifyRegime(short,params);assert.equal(r.hmm.status,'UNKNOWN');assert.equal(r.markov.status,'UNKNOWN');assert.equal(r.adx.status,'INSUFFICIENT');assert.equal(r.volatility.status,'INSUFFICIENT')})
test('sequence gaps break the contiguous historical suffix',()=>{const input=fixture(),r=classifyRegime({...input,bars:input.bars.filter(x=>x.seq!==78)},params);assert.equal(r.hmm.status,'UNKNOWN');assert.equal(r.volatility.status,'INSUFFICIENT')})
test('invalid transition matrices and covariance are rejected',()=>{assert.throws(()=>classifyRegime(fixture(),{...params,hmm:{...params.hmm,transition:[[.9,.2],[.1,.9]]}}),/transition/);assert.throws(()=>classifyRegime(fixture(),{...params,gmm:[g('a',.5,.003),{...g('b',.5,.02),cov:1}]}),/covariance/)})
test('markets and feed identity are not pooled and output is deterministic',()=>{const input=fixture(),a=classifyRegime(input,params);assert.deepEqual(a,classifyRegime(input,params));const b=classifyRegime({...input,engine:'BIST',market:'BIST',feed:'another',currency:'TRY'},params);assert.notEqual(a.identity.market,b.identity.market);assert.notEqual(a.identity.feed,b.identity.feed)})
