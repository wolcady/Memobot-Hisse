import {createHash} from 'node:crypto'

export type ExecutionMode='VIRTUAL'|'PAPER'
export type DecisionStatus='CANDIDATE'|'REJECTED'|'NO_TRIGGER'|'DATA_MISSING'
export type OutcomeStatus='PENDING'|'TIMELY'|'LATE'|'MISSING'|'INVALID'
export type DecisionInput={symbol:string;decidedAt:string;knownAt:string;feed:'US_DAILY'|'US_IEX'|'US_SIP';currency:'USD';interval:'1d'|'1m';benchmark:'SPY';priceBasis:string;universeHash:string;sourceHash:string;strategyVersion:string;decisionVersion:string;policyVersion:string;status:DecisionStatus;direction:'LONG'|'SHORT'|null;reasonCodes:readonly string[];executionMode:ExecutionMode;entryReference:number|null;outcomeDueAt:string}
export type DecisionEvent=DecisionInput&{id:string}
export type OutcomeInput={decisionId:string;status:OutcomeStatus;sourceType:'SYNTHETIC_REPLAY'|'BROKER_PAPER';statusAt:string;sourceHash:string|null;netReturnPct:number|null;reason:string|null}
export type OutcomeEvent=OutcomeInput&{id:string}
export type PaperPreflightInput={decision:DecisionEvent;paperEnabled:boolean;userApproved:boolean;marketOpen:boolean;accountReady:boolean;cashUsd:number;dayLossUsd:number;currentExposureUsd:number;sectorExposureUsd:number;spreadPercent:number;dollarVolumeUsd:number;plan:{qty:number;limit:number;stop:number;target:number;sector:string}}
export type PaperLimits={maxPositionUsd:number;maxTradeRiskUsd:number;maxExposureUsd:number;maxSectorUsd:number;maxDayLossUsd:number;maxSpreadPercent:number;minDollarVolumeUsd:number;minRewardRisk:number}
export type PaperPreflight={status:'BLOCKED'|'READY_FOR_SEPARATE_EXE_GATE';reasons:string[];intentHash:string|null;dispatchEnabled:false;automationEnabled:false;brokerCalls:0}
type PaperPreflightRecord={id:string;decisionId:string;createdAt:string;policyHash:string;paperEnabled:boolean;userApproved:boolean;status:'BLOCKED'|'READY_FOR_SEPARATE_EXE_GATE';reasons:readonly string[];dispatchEnabled:false}
type Body={kind:'DECISION';value:DecisionEvent}|{kind:'OUTCOME';value:OutcomeEvent}|{kind:'PAPER_PREFLIGHT';value:PaperPreflightRecord}
type ChainRecord={previousHash:string|null;body:Body;hash:string}
export type USArchive={schema:'uqt006.archive.v1';records:ChainRecord[];hash:string}
export type MonitoringGroup={cohort:{executionMode:ExecutionMode;feed:DecisionEvent['feed'];strategyVersion:string;decisionVersion:string;policyVersion:string};denominator:number;candidates:number;rejected:number;noTrigger:number;dataMissing:number;pending:number;timely:number;late:number;missing:number;invalid:number;timelyReturnSample:number;meanTimelyReturnPct:number|null}
const finite=Number.isFinite
const sha=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const isHash=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const dateTime=(x:string)=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x
const pos=(x:number)=>finite(x)&&x>0
function need(x:unknown,msg:string):asserts x{if(!x)throw new Error('UQT006: '+msg)}
function signed<T extends object>(value:T){return {...value,id:sha(value)}}
function recordHash(previousHash:string|null,body:Body){return sha({previousHash,body})}
function seal(records:ChainRecord[]):USArchive{const body={schema:'uqt006.archive.v1' as const,records};return {...body,hash:sha(body)}}
function validBodyHash<T extends {id:string}>(value:T){const {id,...body}=value;return isHash(id)&&id===sha(body)}
function validateDecision(d:DecisionEvent){
 need(validBodyHash(d)&&typeof d.symbol==='string'&&d.symbol.length>0&&d.symbol===d.symbol.toUpperCase(),'decision identity')
 need(dateTime(d.decidedAt)&&dateTime(d.knownAt)&&dateTime(d.outcomeDueAt)&&d.knownAt<=d.decidedAt&&d.outcomeDueAt>d.decidedAt,'decision PIT/chronology')
 need(['US_DAILY','US_IEX','US_SIP'].includes(d.feed)&&d.currency==='USD'&&['1d','1m'].includes(d.interval)&&d.benchmark==='SPY'&&d.priceBasis.length>0&&isHash(d.universeHash)&&isHash(d.sourceHash),'market cohort')
 need(d.strategyVersion.length>0&&d.decisionVersion.length>0&&d.policyVersion.length>0,'version identity')
 need(['CANDIDATE','REJECTED','NO_TRIGGER','DATA_MISSING'].includes(d.status)&&(d.executionMode==='VIRTUAL'||d.executionMode==='PAPER'),'decision/execution status')
 need((d.direction==='LONG'||d.direction==='SHORT'||d.direction===null)&&(d.entryReference===null||pos(d.entryReference)),'signal values')
 need(Array.isArray(d.reasonCodes)&&d.reasonCodes.every(x=>typeof x==='string'&&x.length>0),'reason codes')
 if(d.status==='CANDIDATE')need(d.direction!==null&&d.entryReference!==null&&d.reasonCodes.length===0,'candidate completeness')
 else need(d.reasonCodes.length>0,'non-candidate reason')
}
function validateOutcome(o:OutcomeEvent,d:DecisionEvent){
 need(validBodyHash(o)&&o.decisionId===d.id&&dateTime(o.statusAt)&&o.statusAt>=d.decidedAt,'outcome identity/chronology')
 need(o.status==='MISSING'||o.status==='INVALID'?o.sourceHash===null:isHash(o.sourceHash),'outcome source hash')
 need(o.sourceType===(d.executionMode==='VIRTUAL'?'SYNTHETIC_REPLAY':'BROKER_PAPER'),'simulation/PAPER source mixing')
 need(['PENDING','TIMELY','LATE','MISSING','INVALID'].includes(o.status),'outcome status')
 if(o.status==='PENDING')need(o.statusAt>=d.decidedAt&&o.netReturnPct===null,'pending outcome payload')
 if(o.status==='TIMELY')need(o.statusAt<=d.outcomeDueAt,'timely outcome cutoff')
 if(o.status==='LATE')need(o.statusAt>d.outcomeDueAt,'late outcome cutoff')
 if(o.status==='MISSING'||o.status==='INVALID')need(o.netReturnPct===null&&o.reason!==null,'unresolved outcome return')
 if(o.netReturnPct!==null)need(d.status==='CANDIDATE'&&(o.status==='TIMELY'||o.status==='LATE')&&finite(o.netReturnPct),'return eligibility')
 need(o.reason===null||typeof o.reason==='string','outcome reason')
}
function latestOutcomes(j:USArchive){const m=new Map<string,OutcomeEvent>();for(const r of j.records)if(r.body.kind==='OUTCOME')m.set(r.body.value.decisionId,r.body.value);return m}
export function emptyUSArchive():USArchive{return seal([])}
export function verifyUSArchive(j:USArchive){
 need(j.schema==='uqt006.archive.v1'&&Array.isArray(j.records)&&j.records.length<=100000,'archive schema/bound')
 let prior:string|null=null;const ids=new Set<string>(),decisions=new Map<string,DecisionEvent>(),outcomes=new Map<string,OutcomeEvent>()
 for(const r of j.records){
  need(r.previousHash===prior&&isHash(r.hash)&&r.hash===recordHash(prior,r.body),'archive chain integrity')
  if(r.body.kind==='DECISION'){
   validateDecision(r.body.value);need(!decisions.has(r.body.value.id),'duplicate decision')
   decisions.set(r.body.value.id,r.body.value);ids.add(r.body.value.id)
  }else if(r.body.kind==='OUTCOME'){
   const d=decisions.get(r.body.value.decisionId);need(Boolean(d),'orphan outcome')
   validateOutcome(r.body.value,d!)
   const previous=outcomes.get(r.body.value.decisionId)
   need(!previous||previous.status==='PENDING'&&r.body.value.status!=='PENDING'&&r.body.value.statusAt>=previous.statusAt,'sealed outcome rewrite')
   outcomes.set(r.body.value.decisionId,r.body.value);ids.add(r.body.value.id)
  }else{
   const p=r.body.value,d=decisions.get(p.decisionId)
   need(Boolean(d)&&d!.executionMode==='PAPER'&&validBodyHash(p)&&p.dispatchEnabled===false&&dateTime(p.createdAt)&&isHash(p.policyHash)&&typeof p.paperEnabled==='boolean'&&typeof p.userApproved==='boolean'&&
    (p.status==='BLOCKED'||p.status==='READY_FOR_SEPARATE_EXE_GATE')&&Array.isArray(p.reasons),'paper preflight record')
   need(!ids.has(p.id),'duplicate preflight');ids.add(p.id)
  }
  prior=r.hash
 }
 const {hash:root,...body}=j;need(isHash(root)&&root===sha(body),'archive root hash')
 return true
}
function appendBody(j:USArchive,body:Body):USArchive{
 verifyUSArchive(j);const id=body.value.id
 const existing=j.records.find(r=>r.body.value.id===id)
 if(existing){need(sha(existing.body)===sha(body),'event id collision');return j}
 const prev=j.records.at(-1)?.hash??null,next=seal([...j.records,{previousHash:prev,body,hash:recordHash(prev,body)}]);verifyUSArchive(next);return next
}
export function appendDecision(j:USArchive,input:DecisionInput):USArchive{
 verifyUSArchive(j);const value=signed(input),existing=j.records.find(r=>r.body.kind==='DECISION'&&r.body.value.id===value.id)
 if(existing){need(sha(existing.body)===sha({kind:'DECISION',value}),'decision id collision');return j}
 validateDecision(value);return appendBody(j,{kind:'DECISION',value})
}
export function appendOutcome(j:USArchive,input:OutcomeInput):USArchive{
 verifyUSArchive(j);const d=j.records.find(r=>r.body.kind==='DECISION'&&r.body.value.id===input.decisionId)
 need(Boolean(d),'unknown decision')
 const value=signed(input);const existing=j.records.find(r=>r.body.kind==='OUTCOME'&&r.body.value.id===value.id)
 if(existing){need(sha(existing.body)===sha({kind:'OUTCOME',value}),'outcome id collision');return j}
 validateOutcome(value,(d!.body as Extract<Body,{kind:'DECISION'}>).value)
 const previous=latestOutcomes(j).get(input.decisionId)
 need(!previous||previous.status==='PENDING'&&value.status!=='PENDING'&&value.statusAt>=previous.statusAt,'sealed outcome rewrite')
 return appendBody(j,{kind:'OUTCOME',value})
}
export function paperPreflight(j:USArchive,input:PaperPreflightInput,limits:PaperLimits,createdAt:string):{archive:USArchive;result:PaperPreflight}{
 verifyUSArchive(j);const d=input.decision;validateDecision(d);need(d.executionMode==='PAPER','paper execution cohort required')
 need(j.records.some(r=>r.body.kind==='DECISION'&&r.body.value.id===d.id),'decision not archived')
 need(dateTime(createdAt),'preflight time')
 const x=input.plan,reasons:string[]=[]
 for(const [key,value] of Object.entries(limits))need(finite(value)&&value>=0,'invalid limit '+key)
 need(limits.minRewardRisk>0,'invalid reward/risk limit')
 need([input.cashUsd,input.dayLossUsd,input.currentExposureUsd,input.sectorExposureUsd,input.spreadPercent,input.dollarVolumeUsd].every(finite)&&input.cashUsd>=0&&input.dayLossUsd>=0&&input.currentExposureUsd>=0&&input.sectorExposureUsd>=0&&input.spreadPercent>=0&&input.dollarVolumeUsd>=0,'preflight measurements')
 if(d.status!=='CANDIDATE')reasons.push('SIGNAL_NOT_ELIGIBLE')
 if(!input.paperEnabled)reasons.push('PAPER_DISABLED')
 if(!input.userApproved)reasons.push('EXPLICIT_APPROVAL_REQUIRED')
 if(!input.marketOpen)reasons.push('MARKET_CLOSED')
 if(!input.accountReady)reasons.push('ACCOUNT_NOT_READY')
 if(!pos(x.qty)||!pos(x.limit)||!pos(x.stop)||!pos(x.target)||!x.sector)reasons.push('INVALID_ORDER_PLAN')
 if(d.direction==='LONG'&&!(x.stop<x.limit&&x.limit<x.target)||d.direction==='SHORT'&&!(x.target<x.limit&&x.limit<x.stop))reasons.push('DIRECTIONAL_PRICE_ORDER')
 const notional=x.qty*x.limit,risk=x.qty*Math.abs(x.limit-x.stop),reward=x.qty*Math.abs(x.target-x.limit)
 if(notional>input.cashUsd)reasons.push('CASH_LIMIT')
 if(notional>limits.maxPositionUsd)reasons.push('POSITION_LIMIT')
 if(risk>limits.maxTradeRiskUsd)reasons.push('TRADE_RISK_LIMIT')
 if(input.currentExposureUsd+notional>limits.maxExposureUsd)reasons.push('EXPOSURE_LIMIT')
 if(input.sectorExposureUsd+notional>limits.maxSectorUsd)reasons.push('SECTOR_LIMIT')
 if(input.dayLossUsd>limits.maxDayLossUsd)reasons.push('DAY_LOSS_LIMIT')
 if(input.spreadPercent>limits.maxSpreadPercent)reasons.push('SPREAD_LIMIT')
 if(input.dollarVolumeUsd<limits.minDollarVolumeUsd)reasons.push('LIQUIDITY_LIMIT')
 if(risk<=0||reward/risk<limits.minRewardRisk)reasons.push('REWARD_RISK_LIMIT')
 const status=reasons.length?'BLOCKED':'READY_FOR_SEPARATE_EXE_GATE'
 const record:PaperPreflightRecord=signed({decisionId:d.id,createdAt,policyHash:sha(limits),paperEnabled:input.paperEnabled,userApproved:input.userApproved,status:status as PaperPreflightRecord['status'],reasons,dispatchEnabled:false as const})
 const archive=appendBody(j,{kind:'PAPER_PREFLIGHT',value:record})
 return {archive,result:{status,reasons,intentHash:status==='BLOCKED'?null:record.id,dispatchEnabled:false,automationEnabled:false,brokerCalls:0}}
}
export function summarizeForward(j:USArchive,asOf:string):MonitoringGroup[]{
 verifyUSArchive(j);need(dateTime(asOf),'monitoring as-of')
 const ds=j.records.flatMap(r=>r.body.kind==='DECISION'?[r.body.value]:[])
 const latest=latestOutcomes(j),groups=new Map<string,{cohort:MonitoringGroup['cohort'];rows:DecisionEvent[]}>()
 for(const d of ds){const cohort={executionMode:d.executionMode,feed:d.feed,strategyVersion:d.strategyVersion,decisionVersion:d.decisionVersion,policyVersion:d.policyVersion},key=JSON.stringify(cohort),g=groups.get(key)??{cohort,rows:[]};g.rows.push(d);groups.set(key,g)}
 return [...groups.values()].map(g=>{
  const counts={denominator:g.rows.length,candidates:0,rejected:0,noTrigger:0,dataMissing:0,pending:0,timely:0,late:0,missing:0,invalid:0,timelyReturnSample:0,meanTimelyReturnPct:null as number|null}
  const returns:number[]=[]
  for(const d of g.rows){
   if(d.status==='CANDIDATE')counts.candidates++;else if(d.status==='REJECTED')counts.rejected++;else if(d.status==='NO_TRIGGER')counts.noTrigger++;else counts.dataMissing++
   const o=latest.get(d.id)
   if(!o||o.statusAt>asOf){if(asOf<d.outcomeDueAt)counts.pending++;else counts.missing++;continue}
   if(o.status==='PENDING'){if(asOf<d.outcomeDueAt)counts.pending++;else counts.missing++}
   else if(o.status==='TIMELY'){counts.timely++;if(d.status==='CANDIDATE'&&o.netReturnPct!==null)returns.push(o.netReturnPct)}
   else if(o.status==='LATE')counts.late++
   else if(o.status==='MISSING')counts.missing++
   else counts.invalid++
  }
  counts.timelyReturnSample=returns.length;counts.meanTimelyReturnPct=returns.length?returns.reduce((a,b)=>a+b,0)/returns.length:null
  return {cohort:g.cohort,...counts}
 }).sort((a,b)=>JSON.stringify(a.cohort).localeCompare(JSON.stringify(b.cohort)))
}
