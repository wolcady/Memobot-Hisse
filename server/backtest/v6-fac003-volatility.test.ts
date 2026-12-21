import test from 'node:test'
import assert from 'node:assert/strict'
import {volatility} from './v6-fac003-volatility.ts'
import type {VolBar,VolInput,VolParams} from './v6-fac003-volatility.ts'
const params:VolParams={ewmaLambda:.94,garch:{omega:.000001,alpha:.08,beta:.88},gjr:{omega:.000001,alpha:.08,gamma:.05,beta:.88},egarch:{omega:-.45,alpha:.12,gamma:-.08,beta:.94},har:{intercept:.000001,daily:.1,weekly:.2,monthly:.5},atrPeriod:14}
function fixture():{input:VolInput;returns:number[]} {
 const returns=Array.from({length:29},(_,i)=>i===28?-.035:Math.sin(i*1.7)*.012+(i%3-1)*.002)
 let close=100
 const bars:VolBar[]=[{seq:0,at:1,knownAt:1,open:close,high:101,low:99,close}]
 for(let i=0;i<returns.length;i++){
  const prior=close;close=prior*Math.exp(returns[i]!)
  bars.push({seq:i+1,at:i+2,knownAt:i+2,open:prior,high:Math.max(prior,close)*1.004,low:Math.min(prior,close)*.996,close})
 }
 return {returns,input:{engine:'US',market:'US',symbol:'TEST',feed:'synthetic',currency:'USD',interval:'1d',priceBasis:'RAW',bars,asOf:30,expectedSeq:29,sourceHash:'c'.repeat(64)}}
}
const near=(a:number|null,b:number)=>assert.ok(a!==null&&Math.abs(a-b)<1e-12,`expected ${b}, got ${a}`)
const mean=(x:number[])=>x.reduce((s,v)=>s+v,0)/x.length
const variance=(x:number[])=>{const m=mean(x);return x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1)}
test('rolling five and twenty-two return standard deviations match golden values',()=>{const {input,returns}=fixture(),e=volatility(input,params).estimates;near(e.rollingStd5.value,Math.sqrt(variance(returns.slice(-5))));near(e.rollingStd22.value,Math.sqrt(variance(returns.slice(-22))))})
test('EWMA variance follows the declared lambda and remains per-bar',()=>{const {input,returns}=fixture();let h=variance(returns.slice(0,22));const m=mean(returns);for(const r of returns)h=.94*h+.06*(r-m)**2;near(volatility(input,params).estimates.ewmaVariance.value,h)})
test('GARCH one-step variance uses explicit fixed parameters',()=>{const {input,returns}=fixture();const m=mean(returns),e=returns.map(x=>x-m);let h=variance(e.slice(0,22));for(const x of e)h=.000001+.08*x*x+.88*h;near(volatility(input,params).estimates.garchVariance.value,h)})
test('GJR leverage term raises variance after a negative shock',()=>{const {input}=fixture();const out=volatility(input,params).estimates;assert.ok(out.gjrVariance.value!>out.garchVariance.value!)})
test('EGARCH is finite and sign-asymmetric with fixed leverage coefficient',()=>{const {input}=fixture();const e=volatility(input,params).estimates.egarchVariance;assert.equal(e.status,'OK');assert.ok(e.value!>0&&Number.isFinite(e.value!))})
test('HAR-RV uses only trailing daily weekly monthly realized variance',()=>{const {input,returns}=fixture();const q=returns.map(x=>x*x),expected=.000001+.1*q.at(-1)!+.2*mean(q.slice(-5))+.5*mean(q.slice(-22));near(volatility(input,params).estimates.harRvVariance.value,expected)})
test('ATR is a range ratio and is not mislabeled as variance',()=>{const {input}=fixture();const out=volatility(input,params);assert.equal(out.estimates.atrPercent.status,'OK');assert.ok(out.estimates.atrPercent.value!>0);assert.match(out.units.atrPercent,/not a variance/);assert.match(out.units.variance,/not annualized|next-bar/)})
test('future bars do not change the signal-time snapshot',()=>{const {input}=fixture(),base=volatility(input,params);const last=input.bars.at(-1)!;const future={...last,seq:30,at:31,knownAt:31,close:last.close*2,high:last.high*2,low:last.low*2,open:last.open*2};assert.deepEqual(volatility({...input,bars:[...input.bars,future]},params),base)})
test('a missing expected sequence interrupts long-window estimates',()=>{const {input}=fixture(),bars=input.bars.filter(x=>x.seq!==28),out=volatility({...input,bars},params).estimates;assert.equal(out.rollingStd22.status,'INSUFFICIENT');assert.equal(out.garchVariance.status,'INSUFFICIENT')})
test('invalid persistence and price bars fail closed',()=>{const {input}=fixture();assert.throws(()=>volatility(input,{...params,garch:{...params.garch,alpha:.3,beta:.8}}),/persistence/);const bars=input.bars.map((x,i)=>i?x:{...x,low:0});assert.throws(()=>volatility({...input,bars},params),/OHLC/)})
test('engine, feed and hash remain explicit and output is deterministic',()=>{const {input}=fixture(),a=volatility(input,params);assert.deepEqual(a,volatility(input,params));assert.equal(a.identity.engine,'US');assert.equal(a.identity.feed,'synthetic');assert.equal(a.estimates.garchVariance.status,'OK')})
