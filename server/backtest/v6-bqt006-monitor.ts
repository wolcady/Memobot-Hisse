/** Offline BIST paper shadow observation. Append-only hash chains; no live I/O or orders. */
import {createHash} from 'node:crypto'
import type {generateBistSignals,Settings as SignalSettings} from './v6-bqt005-signals.ts'
import {simulateFill,type Quote} from './v6-val003-fill.ts'
import {strategyIds} from './v6-bqt004-strategies.ts'
import {horizons} from './v6-bqt005-signals.ts'
type Batch=ReturnType<typeof generateBistSignals>
type Signal=Batch['rows'][number]
type MonitoringPolicy={entryWindowMs:number;exitWindowMs:number;initialBookCashMinor:number}
type Decision={previousHash:string|null;feed:string;batch:Batch;settings:SignalSettings;policy:MonitoringPolicy;hash:string}
export type Journal={engine:'BIST';namespace:'BIST_SHADOW_V1';records:Decision[];hash:string}
export type Tape={engine:'BIST';feed:string;instrumentId:string;from:number;through:number;knownAt:number;sourceHash:string;coverage:'COMPLETE'|'UNKNOWN';quotes:readonly Quote[]}
type State='PENDING'|'LOCKED_EXCLUDED'|'UNKNOWN'|'NO_ENTRY'|'CLOSED'
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const validHash=(x:string)=>/^[a-f0-9]{64}$/.test(x)
const time=(n:number)=>Number.isSafeInteger(n)&&n>=0
const pos=(n:number)=>Number.isSafeInteger(n)&&n>0
const order=(a:string,b:string)=>a<b?-1:a>b?1:0
const validBody=(v:{hash:string})=>{const {hash:h,...body}=v;return h===hash(body)}
function need(x:unknown,msg:string):asserts x{if(!x)throw new Error('BQT006: '+msg)}
function signed<T extends object>(body:T){return {...body,hash:hash(body)}}
export function emptyJournal():Journal{return signed({engine:'BIST' as const,namespace:'BIST_SHADOW_V1' as const,records:[] as Decision[]})}
function verifyJournal(j:Journal){
 need(j.engine==='BIST'&&j.namespace==='BIST_SHADOW_V1'&&validBody(j)&&j.records.length<=100,'journal integrity/namespace')
 let prior:Decision|null=null;const ids=new Set<string>()
 for(const d of j.records){
  need(validBody(d)&&validBody(d.batch)&&d.previousHash===(prior?.hash??null)&&(!prior||d.batch.asOf>prior.batch.asOf&&d.settings.lockedAt===prior.settings.lockedAt&&d.feed===prior.feed&&hash(d.policy)===hash(prior.policy)),'decision chain/chronology/frozen policy')
  need(typeof d.feed==='string'&&d.feed.length>0&&d.feed.length<=128&&hash(d.settings)===d.batch.configHash&&d.batch.version==='bqt005.v1'&&d.batch.execution==='PAPER_ONLY_NO_ORDERS'&&d.batch.asOf<d.settings.lockedAt&&d.settings.policy.market==='BIST'&&d.settings.policy.baseCurrency==='TRY','decision identity')
  need(pos(d.policy.entryWindowMs)&&pos(d.policy.exitWindowMs)&&pos(d.policy.initialBookCashMinor)&&d.batch.rows.length<=16000,'policy/bounds')
  const instruments=new Set(d.batch.rows.map(r=>r.instrumentId)),keys=new Set<string>()
  need(d.batch.rows.length===instruments.size*strategyIds.length*horizons.length,'complete candidate manifest')
  for(const r of d.batch.rows){
   const k=r.instrumentId+':'+r.strategy+':'+r.horizon
   const model=d.batch.models.find(m=>m.strategy===r.strategy&&m.horizon===r.horizon)
   need(model&&r.id===hash({version:'bqt005.v1',instrumentId:r.instrumentId,strategy:r.strategy,horizon:r.horizon,asOf:d.batch.asOf,source:d.batch.source,configHash:d.batch.configHash,trainingHash:model.estimate?.trainingHash??null})&&!ids.has(r.id)&&!keys.has(k)&&strategyIds.includes(r.strategy)&&horizons.includes(r.horizon)&&r.asOf===d.batch.asOf&&r.execution==='NO_ORDERS'&&!r.activationEligible&&['PAPER_CANDIDATE','REJECTED'].includes(r.status),'signal identity/duplicate')
   need((r.status==='PAPER_CANDIDATE')===(r.reasons.length===0)&&(!r.costScenario||(r.costScenario.quantity===d.settings.quantity&&pos(r.costScenario.debitMinor)&&r.entryReferenceMinor===r.costScenario.entryMinor)),'signal veto/cost identity')
   need([r.asOf,r.entryValidFrom,r.expiresAt,r.forecastEnd].every(time)&&r.asOf<r.expiresAt&&r.expiresAt<=r.forecastEnd&&r.forecastEnd===d.settings.calendar.find(s=>s.seq===d.batch.seq+r.horizon)?.close,'signal horizon')
   ids.add(r.id);keys.add(k)
  }
  prior=d
 }
 need(ids.size<=20000,'journal candidate bound')
}
export function appendDecision(j:Journal,batch:Batch,settings:SignalSettings,policy:MonitoringPolicy,feed:string):Journal{
 verifyJournal(j)
 const d=signed({previousHash:j.records.at(-1)?.hash??null,feed,batch:structuredClone(batch),settings:structuredClone(settings),policy:structuredClone(policy)})
 const next=signed({engine:'BIST' as const,namespace:'BIST_SHADOW_V1' as const,records:[...structuredClone(j.records),d]})
 verifyJournal(next);return next
}
type Outcome={state:State;reason:string;knownAt:number|null;entryQty:number;exitQty:number;netPnlMinor:number|null;netReturn:number|null;entryDebitMinor:number|null;exitCreditMinor:number|null;feesMinor:number|null;firstTouch:'STOP'|'TAKE'|null;firstTouchAt:number|null;observedMfe:number|null;observedMae:number|null;sourceHash:string|null;tapeHash:string|null}
function unresolved(state:State,reason:string,knownAt:number|null=null,sourceHash:string|null=null):Outcome{return {state,reason,knownAt,entryQty:0,exitQty:0,netPnlMinor:null,netReturn:null,entryDebitMinor:null,exitCreditMinor:null,feesMinor:null,firstTouch:null,firstTouchAt:null,observedMfe:null,observedMae:null,sourceHash,tapeHash:null}}
/** Single signal independent counterfactual using fixed next-open window and horizon-close window.
 * Stops/targets are observed touch diagnostics, not claimed fills. */
function replay(d:Decision,r:Signal,tape:Tape|undefined,asOf:number):Outcome{
 if(r.forecastEnd>=d.settings.lockedAt)return unresolved('LOCKED_EXCLUDED','LOCKED_BOUNDARY')
 if(asOf<r.forecastEnd)return unresolved('PENDING','HORIZON_NOT_MATURE')
 if(!r.costScenario||r.entryReferenceMinor===null||r.entryValidFrom>=r.expiresAt||r.reasons.includes('ENTRY_DELAY_MISMATCH'))return unresolved('UNKNOWN','DECISION_PRICE_OR_ENTRY_WINDOW_UNKNOWN')
 if(!tape||tape.knownAt>asOf||tape.coverage!=='COMPLETE'||tape.from>r.entryValidFrom||tape.through<r.forecastEnd)return unresolved('UNKNOWN','QUOTE_COVERAGE_UNKNOWN')
 const p=d.settings.policy,qty=d.settings.quantity,entryEnd=Math.min(r.expiresAt,r.entryValidFrom+d.policy.entryWindowMs),exitStart=r.forecastEnd-d.policy.exitWindowMs
 need(tape.engine==='BIST'&&tape.instrumentId===r.instrumentId&&tape.feed===d.feed&&validHash(tape.sourceHash)&&time(tape.knownAt)&&time(tape.from)&&time(tape.through)&&tape.from<tape.through&&tape.knownAt>=tape.through&&tape.quotes.length<=10000,'tape identity')
 if(entryEnd>=exitStart)return unresolved('UNKNOWN','ENTRY_EXIT_WINDOW_OVERLAP')
 // Do not inspect prices in future or locked quotes. The adapter must supply explicit coverage.
 const q=tape.quotes.filter(x=>x.availableAt<=asOf&&x.availableAt<r.forecastEnd&&x.observedAt>=r.entryValidFrom)
 const quoteIds=new Set<string>();let last=-1,lastObs=-1
 for(const x of q){need(typeof x.id==='string'&&x.id.length>0&&!quoteIds.has(x.id)&&time(x.observedAt)&&time(x.availableAt)&&x.observedAt>=lastObs&&x.availableAt>last&&x.availableAt-x.observedAt>=p.minFeedDelayMs&&pos(x.bidMinor)&&pos(x.askMinor)&&x.askMinor>=x.bidMinor&&x.bidMinor%p.tickMinor===0&&x.askMinor%p.tickMinor===0&&time(x.bidSize)&&time(x.askSize)&&x.fx.basePerQuotePpm===1000000&&time(x.fx.observedAt)&&time(x.fx.knownAt)&&x.fx.observedAt<=x.fx.knownAt,'quote chronology/shape');quoteIds.add(x.id);last=x.availableAt;lastObs=x.observedAt}
 const tapeHash=hash({sourceHash:tape.sourceHash,from:tape.from,through:tape.through,knownAt:tape.knownAt,quotes:q})
 const entry=q.filter(x=>x.availableAt<entryEnd)
 const exit=q.filter(x=>x.observedAt>=exitStart&&x.availableAt<r.forecastEnd)
 if(!entry.length)return {...unresolved('UNKNOWN','ENTRY_QUOTE_MISSING',tape.knownAt,tape.sourceHash),tapeHash}
 const budget=r.costScenario.debitMinor
 const buy=simulateFill(p,{side:'BUY',quantity:qty,signalKnownAt:r.asOf,expiresAt:entryEnd,limitMinor:r.entryReferenceMinor,cashBaseMinor:budget,position:0},entry,entryEnd)
 if(!buy.filled){
  const explicit=buy.excluded.some(x=>x.reason==='LIMIT_OR_PRICE'||x.reason==='LIQUIDITY_OR_CASH')
  return {...unresolved(explicit?'NO_ENTRY':'UNKNOWN',explicit?'KNOWN_LIMIT_OR_SIZE_NO_ENTRY':'NO_USABLE_ENTRY_QUOTE',tape.knownAt,tape.sourceHash),tapeHash}
 }
 const debit=budget-buy.cashBaseMinor,entryLast=buy.fills.at(-1)!.at
 const fees=buy.fills.reduce((s,f)=>s+f.totalFeesQuoteMinor,0)
 const entryAverage=buy.fills.reduce((s,f)=>s+f.notionalQuoteMinor,0)/buy.filled
 // Independently validate all observed eligible quote samples before touch/MFE/MAE.
 const marks=q.filter(x=>x.observedAt>entryLast&&x.availableAt>=x.observedAt+p.minFeedDelayMs&&x.availableAt-x.observedAt<=p.maxQuoteAgeMs&&p.sessions.some(s=>s.open<=x.observedAt&&x.availableAt<s.close)&&pos(x.bidMinor)&&pos(x.askMinor)&&x.askMinor>=x.bidMinor&&x.bidMinor%p.tickMinor===0&&x.askMinor%p.tickMinor===0)
 const returns=marks.map(x=>x.bidMinor/entryAverage-1)
 const touch=marks.find(x=>(r.stopReferenceMinor!==null&&x.bidMinor<=r.stopReferenceMinor)||(r.takeReferenceMinor!==null&&x.bidMinor>=r.takeReferenceMinor))
 const diagnostic={firstTouch:touch?(r.stopReferenceMinor!==null&&touch.bidMinor<=r.stopReferenceMinor?'STOP' as const:'TAKE' as const):null,firstTouchAt:touch?.availableAt??null,observedMfe:returns.length?Math.max(...returns):null,observedMae:returns.length?Math.min(...returns):null}
 if(!exit.length)return {...unresolved('UNKNOWN','EXIT_QUOTE_MISSING',tape.knownAt,tape.sourceHash),entryQty:buy.filled,entryDebitMinor:debit,feesMinor:fees,...diagnostic,tapeHash}
 const sell=simulateFill(p,{side:'SELL',quantity:buy.filled,signalKnownAt:exitStart,expiresAt:r.forecastEnd,limitMinor:null,cashBaseMinor:buy.cashBaseMinor,position:buy.filled},exit,r.forecastEnd)
 const credit=sell.cashBaseMinor-buy.cashBaseMinor,allFees=fees+sell.fills.reduce((s,f)=>s+f.totalFeesQuoteMinor,0)
 const net=credit-debit
 return {state:sell.remaining?'UNKNOWN':'CLOSED',reason:sell.remaining?'RESIDUAL_POSITION_UNKNOWN':'FIXED_HORIZON_REPLAY',knownAt:tape.knownAt,entryQty:buy.filled,exitQty:sell.filled,netPnlMinor:sell.remaining?null:net,netReturn:sell.remaining?null:net/debit,entryDebitMinor:debit,exitCreditMinor:credit,feesMinor:allFees,...diagnostic,sourceHash:tape.sourceHash,tapeHash}
}
function book(j:Journal,outcomes:Map<string,Outcome>,asOf:number,id:string,select:(r:Signal)=>boolean){
 const initial=j.records[0]?.policy.initialBookCashMinor??0
 let free=initial,realized=0
 const pending:{instrumentId:string;id:string;reserve:number;settleAt:number|null;pnl:number}[]=[]
 const allocations:{signalId:string;instrumentId:string;status:string;reserveMinor:number;settleAt:number|null}[]=[]
 const settle=(at:number)=>{for(let i=pending.length-1;i>=0;i--){const r=pending[i]!;if(r.settleAt!==null&&r.settleAt<=at){free+=r.reserve+r.pnl;realized+=r.pnl;pending.splice(i,1)}}}
 for(const d of j.records){
  if(d.batch.asOf>asOf)break
  settle(d.batch.asOf)
  // Fixed lexical ordering avoids optimizing on later outcomes. Duplicate symbols share one book slot.
  for(const r of d.batch.rows.filter(select).sort((a,b)=>order(a.instrumentId,b.instrumentId)||order(a.strategy,b.strategy)||a.horizon-b.horizon)){
   const o=outcomes.get(r.id)!,reserve=r.costScenario?.debitMinor??0
   let reason=''
   if(o.state==='LOCKED_EXCLUDED'||!pos(reserve)||r.entryValidFrom>=r.expiresAt||r.reasons.includes('ENTRY_DELAY_MISMATCH'))reason='UNALLOCATABLE_DECISION'
   else if(pending.some(x=>x.instrumentId===r.instrumentId))reason='DUPLICATE_ACTIVE_SYMBOL'
   else if(reserve>free)reason='INSUFFICIENT_BOOK_CASH'
   if(reason){allocations.push({signalId:r.id,instrumentId:r.instrumentId,status:reason,reserveMinor:0,settleAt:null});continue}
   free-=reserve
   const settled=o.state==='CLOSED'||o.state==='NO_ENTRY',settleAt=settled?o.knownAt:null
   pending.push({instrumentId:r.instrumentId,id:r.id,reserve,settleAt,pnl:o.netPnlMinor??0})
   allocations.push({signalId:r.id,instrumentId:r.instrumentId,status:o.state,reserveMinor:reserve,settleAt})
  }
 }
 settle(asOf)
 need(Number.isSafeInteger(free)&&free>=0&&Number.isSafeInteger(realized),'book cash invariant')
 const reserved=pending.reduce((s,r)=>s+r.reserve,0)
 return {id,initialCashMinor:initial,freeCashMinor:free,reservedCashMinor:reserved,realizedNetPnlMinor:realized,markedEquityMinor:pending.length?null:free,unresolved:pending.map(r=>r.id),allocations,execution:'VIRTUAL_ONLY' as const}
}
export function monitorJournal(j:Journal,tapes:readonly Tape[],asOf:number){
 verifyJournal(j);need(time(asOf)&&j.records.length>0&&asOf<j.records[0]!.settings.lockedAt&&tapes.length<=20000,'monitor cutoff/locked')
 // Select the earliest complete vintage known by cutoff for each specific signal horizon.
 // Keeping old vintages permits sealed historical outcomes and subsequent fresh horizons.
 const known=tapes.filter(t=>t.knownAt<=asOf)
 const byId=new Map<string,Tape[]>(),vintages=new Set<string>()
 for(const t of known){
  need(t.engine==='BIST'&&validHash(t.sourceHash)&&time(t.from)&&time(t.through)&&time(t.knownAt)&&t.from<t.through&&t.knownAt>=t.through&&t.quotes.length<=10000,'known tape identity')
  const k=JSON.stringify([t.feed,t.instrumentId]),v=JSON.stringify([k,t.knownAt])
  need(!vintages.has(v),'duplicate known tape vintage');vintages.add(v);byId.set(k,[...(byId.get(k)??[]),t])
 }
 for(const v of byId.values())v.sort((a,b)=>a.knownAt-b.knownAt)
 const rows=j.records.filter(d=>d.batch.asOf<=asOf).flatMap(d=>d.batch.rows.map(r=>{
  const tape=byId.get(JSON.stringify([d.feed,r.instrumentId]))?.find(t=>t.coverage==='COMPLETE'&&t.from<=r.entryValidFrom&&t.through>=r.forecastEnd)
  const o=replay(d,r,tape,asOf)
  return {signalId:r.id,decisionHash:d.hash,feed:d.feed,instrumentId:r.instrumentId,strategy:r.strategy,horizon:r.horizon,decisionAt:r.asOf,signalStatus:r.status,veto:r.reasons,ruleSelected:r.selected,outcome:o,trainingEligible:false as const}
 }))
 const m=new Map(rows.map(r=>[r.signalId,r.outcome]))
 const summarize=(v:typeof rows)=>({candidates:v.length,closed:v.filter(x=>x.outcome.state==='CLOSED').length,noEntry:v.filter(x=>x.outcome.state==='NO_ENTRY').length,unknown:v.filter(x=>x.outcome.state==='UNKNOWN').length,pending:v.filter(x=>x.outcome.state==='PENDING').length,lockedExcluded:v.filter(x=>x.outcome.state==='LOCKED_EXCLUDED').length,meanNetReturn:(()=>{const x=v.flatMap(r=>r.outcome.netReturn===null?[]:[r.outcome.netReturn]);return x.length?x.reduce((a,b)=>a+b,0)/x.length:null})()})
 const cohorts=strategyIds.flatMap(strategy=>horizons.map(horizon=>{const v=rows.filter(r=>r.strategy===strategy&&r.horizon===horizon);return {strategy,horizon,modelSelected:summarize(v.filter(r=>r.signalStatus==='PAPER_CANDIDATE')),modelRejected:summarize(v.filter(r=>r.signalStatus==='REJECTED')),ruleSelected:summarize(v.filter(r=>r.ruleSelected)),ruleUnselected:summarize(v.filter(r=>!r.ruleSelected))}}))
 const modelBook=book(j,m,asOf,'BIST_MODEL',r=>r.status==='PAPER_CANDIDATE')
 const strategyBooks=strategyIds.flatMap(strategy=>horizons.map(horizon=>book(j,m,asOf,'BIST_RULE_'+strategy+'_'+horizon,r=>r.selected&&r.strategy===strategy&&r.horizon===horizon)))
 const body={version:'bqt006.v1',engine:'BIST',namespace:'BIST_SHADOW_V1',asOf,decisionHashes:j.records.filter(d=>d.batch.asOf<=asOf).map(d=>d.hash),rows,cohorts,modelBook,strategyBooks,learning:{namespace:'BIST_SHADOW_LEARNING_V1',rows:rows.map(r=>({signalId:r.signalId,decisionHash:r.decisionHash,knownAt:r.outcome.knownAt,state:r.outcome.state,sourceHash:r.outcome.sourceHash,tapeHash:r.outcome.tapeHash,netReturn:r.outcome.netReturn,trainingEligible:false as const})),autoTraining:false},scientific:'NOT_ESTABLISHED',execution:'NO_ORDERS',lockedOos:'NOT_READ_NOT_CONSUMED'}
 return signed(body)
}
type Report=ReturnType<typeof monitorJournal>
type Observation={previousHash:string|null;report:Report;hash:string}
export type ObservationJournal={namespace:'BIST_SHADOW_LEARNING_V1';records:Observation[];hash:string}
export function emptyObservations():ObservationJournal{return signed({namespace:'BIST_SHADOW_LEARNING_V1' as const,records:[] as Observation[]})}
function verifyObservations(j:ObservationJournal){
 need(j.namespace==='BIST_SHADOW_LEARNING_V1'&&validBody(j)&&j.records.length<=30,'observation journal integrity')
 let prev:Observation|null=null
 for(const r of j.records){need(validBody(r)&&validBody(r.report)&&r.report.engine==='BIST'&&r.report.namespace==='BIST_SHADOW_V1'&&r.previousHash===(prev?.hash??null)&&(!prev||r.report.asOf>prev.report.asOf&&prev.report.decisionHashes.every((h,i)=>r.report.decisionHashes[i]===h)),'observation chain')
  if(prev){const curr=new Map(r.report.rows.map(x=>[x.signalId,x]));for(const x of prev.report.rows){const y=curr.get(x.signalId);need(y&&y.decisionHash===x.decisionHash,'prior candidate removed');if(x.outcome.state==='CLOSED'||x.outcome.state==='NO_ENTRY')need(hash(x.outcome)===hash(y.outcome),'sealed outcome rewritten')}}
  prev=r
 }
}
export function appendObservation(j:ObservationJournal,report:Report):ObservationJournal{
 verifyObservations(j)
 const obs=signed({previousHash:j.records.at(-1)?.hash??null,report:structuredClone(report)})
 const next=signed({namespace:'BIST_SHADOW_LEARNING_V1' as const,records:[...structuredClone(j.records),obs]})
 verifyObservations(next);return next
}
