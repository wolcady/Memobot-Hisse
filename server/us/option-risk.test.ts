import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { defaultUsOptionRiskSettings } from '../../shared/us-market.ts'
import type { UsOptionContract,UsOptionLiquidityEvidence,UsOptionRiskReturn } from '../../shared/us-market.ts'
import { optionRiskSchema,parseOptionRisk,signedCorrelation,optionRiskSnapshot,evaluateOptionRisk,type RiskRecord } from './option-risk.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),at=new Date(now).toISOString()
const limits={...defaultUsOptionRiskSettings}
const contract:UsOptionContract={symbol:'ACME251219C00100000',side:'CALL',expiration:'2025-12-19',strike:100,bid:0.95,ask:1,delta:0.5,quoteAt:'2025-11-24T15:31:59Z',askSize:10,bidSize:10}
const liquidity:UsOptionLiquidityEvidence={version:'option-liquidity-v1',observedAt:at,volumeDay:'2025-11-21',previousSessionVolume:1000,openInterest:2000,openInterestDate:'2025-11-21',bidSize:10,askSize:10,multiplier:100,deliverableShares:100,premiumCostUsd:100,spreadCostUsd:5,spreadPercent:5,dte:25,moneynessPercent:0,liquidityScore:90,selectionPenalty:0,indicative:false}
const returns:UsOptionRiskReturn[]=Array.from({length:60},(_,i)=>({day:new Date(now-(60-i)*86400000).toISOString().slice(0,10),previousDay:new Date(now-(61-i)*86400000).toISOString().slice(0,10),value:i%2?0.01:-0.02}))
function evaluate(records:RiskRecord[]=[],overrides:Partial<Parameters<typeof evaluateOptionRisk>[0]>={}){
 return evaluateOptionRisk({symbol:'ACME',contract,liquidity,stop:0.7,stockFeed:'iex',returns,records,book:optionRiskSnapshot(records,limits,now),now,...overrides})
}
const evidence=evaluate().evidence!
function record(symbol='OTHER',patch:Partial<RiskRecord>={}):RiskRecord{
 return {symbol,contract:{...contract,symbol:symbol+'251219C00100000'},entry:1,stop:0.7,at,closedAt:null,exitBid:null,status:'OPEN',history:[],optionFeed:'opra',stockFeed:'iex',riskEvidence:{...evidence},...patch}
}
test('risk settings are validated and legacy defaults are available',()=>{
 assert.deepEqual(parseOptionRisk(undefined),limits)
 assert.throws(()=>parseOptionRisk({...limits,maxPositions:25}))
 assert.throws(()=>parseOptionRisk({...limits,maxPositionPremiumPercent:5}))
 assert.throws(()=>parseOptionRisk({...limits,referenceCapitalUsd:NaN}))
})
test('whole contracts sized by full premium, quote size and position limit, not guaranteed stop',()=>{
 const result=evaluate().evidence!
 assert.equal(result.quantity,2)
 assert.equal(result.maximumLossUsd,200)
 assert.equal(result.plannedStopLossUsd,60)
 assert.equal(evaluate([],{liquidity:{...liquidity,askSize:1}}).evidence?.quantity,1)
 assert.equal(evaluate([],{contract:{...contract,ask:2.01},liquidity:{...liquidity,premiumCostUsd:201}}).reason,'POSITION_PREMIUM_LIMIT')
})
test('daily gross losses, open drawdown and missing marks are not netted with winning trades',()=>{
 const loss=record('LOSS',{status:'STOP',closedAt:at,exitBid:0})
 const win=record('WIN',{status:'TARGET',closedAt:at,exitBid:5})
 const open=record('OPEN',{history:[{at,bid:0.5,ask:0.6}]})
 const book=optionRiskSnapshot([loss,win,open],limits,now)
 assert.equal(book.realizedGrossLossUsd,200)
 assert.equal(book.openEntryLossUsd,100)
 assert.equal(book.dailyLossUsd,300)
 assert.equal(book.dailyLocked,true)
 assert.equal(evaluate([loss,win,open]).reason,'DAILY_LOSS_LOCK')
 const stale=record('STALE',{history:[{at:'2025-11-24T15:00:00Z',bid:1,ask:1.1}]})
 assert.equal(optionRiskSnapshot([stale],limits,now).unknownMarkPremiumUsd,200)
 assert.equal(optionRiskSnapshot([],limits,now,true).dailyLocked,true)
})
test('unknown legacy quantity is never inferred; same underlying cannot double across feeds',()=>{
 assert.equal(evaluate([record('OTHER',{riskEvidence:undefined})]).reason,'LEGACY_EXPOSURE_UNKNOWN')
 assert.equal(evaluate([record('ACME',{optionFeed:'indicative'})]).reason,'DUPLICATE_UNDERLYING')
})
test('directional correlation is symmetric and conservative when unknown',()=>{
 assert.ok(signedCorrelation(returns,returns,true,now)!>0.99)
 assert.ok(signedCorrelation(returns,returns,false,now)!< -0.99)
 assert.equal(signedCorrelation(returns,returns.slice(0,10),true,now),null)
 const other=record('OTHER',{riskEvidence:{...evidence,returns:[]}})
 const result=evaluate([other]).evidence!
 assert.equal(result.unknownCorrelationCount,1);assert.equal(result.correlatedPremiumUsd,200)
 assert.equal(evaluate([other,record('SECOND',{riskEvidence:{...evidence,returns:[]}})]).reason,'CORRELATION_LIMIT')
})
test('daily lock schema persists by NY date without modifying earlier dates',()=>{
 const db=new DatabaseSync(':memory:')
 try{db.exec(optionRiskSchema);db.prepare('INSERT OR IGNORE INTO us_option_risk_locks(day,at) VALUES (?,?)').run('2025-11-24',at)
 assert.ok(db.prepare('SELECT 1 FROM us_option_risk_locks WHERE day=?').get('2025-11-24'))
 assert.equal(db.prepare('SELECT 1 FROM us_option_risk_locks WHERE day=?').get('2025-11-25'),undefined)
 }finally{db.close()}
})

test('available virtual cash bounds whole-contract sizing in addition to risk budgets',()=>{
 assert.equal(evaluate([],{availableCashUsd:150}).evidence?.quantity,1)
 assert.equal(evaluate([],{availableCashUsd:99}).reason,'PORTFOLIO_CASH_LIMIT')
 assert.equal(evaluate([],{availableCashUsd:NaN}).reason,'PORTFOLIO_CASH_INVALID')
})
