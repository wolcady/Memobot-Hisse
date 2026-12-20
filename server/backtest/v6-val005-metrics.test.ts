import test from 'node:test'
import assert from 'node:assert/strict'
import {performance,predictionMetrics,probabilisticSharpe,deflatedSharpe,cscvPbo,effectiveSample,blockBootstrap} from './v6-val005-metrics.ts'
const near=(a:number|null,b:number,tol=1e-9)=>{assert.notEqual(a,null);assert.ok(Math.abs(a!-b)<=tol,`${a} != ${b}`)}
const periods=[{id:'a',at:1,netPnl:100,grossTradedNotional:200},{id:'b',at:2,netPnl:-110,grossTradedNotional:330}]
const trades=[{id:'one',netPnl:100},{id:'two',netPnl:-110}]
test('net PnL EV PF MDD turnover fractional CVaR',()=>{const r=performance(1000,periods,trades,2,0);assert.equal(r.netPnl,-10);assert.equal(r.netEvPerClosedTrade,-5);near(r.profitFactor,100/110);near(r.maxDrawdown,.1);near(r.turnoverSum,.5);near(r.cvarLossPerPeriod,.1);assert.equal(r.activationEligible,false)})
test('annualized return, Sharpe Sortino Calmar and zero denominators',()=>{const r=performance(1000,periods,trades,2,0);near(r.annualizedReturn,-.01);near(r.sharpe,0);near(r.sortino,0);near(r.calmar,-.1);const flat=performance(1000,periods.map(x=>({...x,netPnl:0})),[],2,0);assert.equal(flat.sharpe,null);assert.equal(flat.sortino,null);assert.equal(flat.profitFactor,null);assert.equal(flat.calmar,null)})
test('invalid chronology, duplicated trades and insolvency veto',()=>{assert.throws(()=>performance(1000,[...periods].reverse(),trades,2,0),/identity/);assert.throws(()=>performance(1000,periods,[trades[0]!,trades[0]!],2,0),/trade identity/);assert.throws(()=>performance(1000,[periods[0]!,{...periods[1]!,netPnl:-1100}],trades,2,0),/equity/)})
test('Brier and Pearson IC, constant scores undefined',()=>{const p=[{id:'a',probability:.25,label:0 as const,score:1,realized:3},{id:'b',probability:.75,label:1 as const,score:2,realized:5}];const r=predictionMetrics(p);near(r.brier,.0625);near(r.pearsonIC,1);assert.equal(predictionMetrics(p.map(x=>({...x,score:0}))).pearsonIC,null)})
const excess=[-.02,.01,.03,-.01,.04,.02,.01,-.03]
test('PSR benchmark equals observed SR gives half; degenerate undefined',()=>{const r=probabilisticSharpe(excess,0)!;near(probabilisticSharpe(excess,r.sharpePerPeriod)!.probability,.5);assert.ok(r.probability>.5);assert.equal(probabilisticSharpe([1,1,1,1],0),null)})
test('DSR hurdle monotone; one trial equals zero benchmark',()=>{const one=deflatedSharpe(excess,1,.2),many=deflatedSharpe(excess,100,.2);assert.equal(one.nullHurdle,0);near(one.result!.probability,probabilisticSharpe(excess,0)!.probability);assert.ok(many.nullHurdle>.4);assert.ok(many.result!.probability<one.result!.probability)})
test('DSR expected-max approximation golden from standard normal quantiles',()=>{near(deflatedSharpe(excess,10,1).nullHurdle,1.5745983,2e-5)})
test('CSCV all six symmetric subsets, stable winner and losing split',()=>{const rows=Array.from({length:8},(_,i)=>({at:i,returns:[.02,.01,-.01]}));const r=cscvPbo(['a','b','c'],rows,4,8);assert.equal(r.splits.length,6);assert.equal(r.pbo,0);assert.ok(r.splits.every(x=>x.selected==='a'));const alternating=rows.map((r,i)=>({...r,returns:[i<4?1:-1,i<4?-1:1,0]}));assert.ok(cscvPbo(['a','b','c'],alternating,4,8).pbo>0)})
test('CSCV complete pre-holdout matrix and tie policy',()=>{const rows=Array.from({length:8},(_,i)=>({at:i,returns:[1,1]}));const r=cscvPbo(['b','a'],rows,4,8);assert.equal(r.pbo,1);assert.ok(r.splits.every(x=>x.selected==='a'&&x.omega===.5));assert.throws(()=>cscvPbo(['b','a'],rows,4,7),/matrix/);assert.throws(()=>cscvPbo(['b','a'],rows.slice(0,7),4,8),/settings/)})
test('ESS cap, positive serial dependence, zero variance',()=>{const r=effectiveSample([1,1,1,2,2,2,3,3,3,4,4,4],4)!;assert.ok(r.effectiveN<12&&r.effectiveN>=1);assert.equal(effectiveSample([1,-1,1,-1,1,-1],2)!.effectiveN,6);assert.equal(effectiveSample([1,1,1,1],1),null)})
test('seeded circular block bootstrap reproducibility and constant golden',()=>{const a=blockBootstrap(excess,2,200,42);assert.deepEqual(a,blockBootstrap(excess,2,200,42));assert.ok(a.low<=a.high);const b=blockBootstrap([2,2,2,2],2,100,1);assert.equal(b.low,2);assert.equal(b.high,2);assert.throws(()=>blockBootstrap(excess,0,200,42),/bounds/)})

test('nonzero risk-free and fractional empirical CVaR golden',()=>{
  const r=performance(1000,[{id:'a',at:1,netPnl:-200,grossTradedNotional:0},{id:'b',at:2,netPnl:-80,grossTradedNotional:0},{id:'c',at:3,netPnl:0,grossTradedNotional:0}],[],3,0,.5)
  near(r.cvarLossPerPeriod,(.2+.05)/1.5)
  const positive=performance(1000,[{id:'a',at:1,netPnl:100,grossTradedNotional:0},{id:'b',at:2,netPnl:0,grossTradedNotional:0}],[],2,.02)
  near(positive.sharpe,.6);near(positive.sortino,3)
})
