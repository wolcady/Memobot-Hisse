/** OQT-004: bounded probability/exit contract validation; never an order path. */
import { evaluateOqt003, type Oqt003Input } from './v6-oqt003-net-scenario.ts'
export type Oqt004Target='PROFIT_TARGET'|'STOP'|'PRE_EXPIRY_EXIT'
export type Oqt004Forecast={target:Oqt004Target;probability:number;horizonSessions:number;modelId:string;modelVersion:string;calibrationEvidenceId:string;calibrationStatus:'CALIBRATED'|'UNVERIFIED';contractId:string;snapshotHash:string;feed:'SYNTHETIC'|'INDICATIVE_REQUESTED'|'OPRA';issuedAt:string;validUntil:string}
export type Oqt004PathPoint={session:number;netPnlUsd:number;remainingTimeYears:number;atExpiry:boolean}
export type Oqt004Path={scenarioId:string;points:readonly Oqt004PathPoint[]}
export type Oqt004Input={economics:Oqt003Input;forecasts:readonly Oqt004Forecast[];targetNetPnlUsd:number;stopNetPnlUsd:number;paths:readonly Oqt004Path[];maxHoldingSessions:number}
export type Oqt004Reason='INVALID_INPUT'|'OQT003_NOT_SCENARIO_ONLY'|'FORECASTS_INVALID'|'FORECAST_SET_INCOMPLETE'|'FORECAST_DUPLICATE_TARGET'|'FORECAST_INVALID'|'FORECAST_IDENTITY_MISMATCH'|'FORECAST_CLOCK_INVALID'|'FORECAST_EXPIRED'|'PATHS_INVALID'|'PATH_DUPLICATE_SCENARIO'|'PATH_SCENARIO_UNKNOWN'|'PATH_POINT_INVALID'|'PATH_ORDER_INVALID'|'THRESHOLDS_INVALID'
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const utc=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const targets:readonly Oqt004Target[]=['PROFIT_TARGET','STOP','PRE_EXPIRY_EXIT']
/** Calibration metadata is retained as caller-supplied metadata and never certified here. Delta is absent from this input contract. */
export function evaluateOqt004(input:unknown){
 const base={version:'oqt004.probability-exit.v1' as const,status:'VETOED' as const,action:'NO_ORDER' as const,paperAllowed:false as const,
  probabilityInterpretation:'UNVERIFIED_INPUTS' as const,calibrationClaimAllowed:false as const,
  breakEvenWinProbability:null as number|null,targetHitProbability:null as number|null,stopHitProbability:null as number|null,preExpiryExitProbability:null as number|null,
  exitResults:[] as Array<{scenarioId:string;exitSession:number|null;exitReason:'TARGET'|'STOP'|'TIME'|'EXPIRY'|null;netPnlUsd:number|null}>,vetoReasons:[] as Oqt004Reason[]}
 if(!input||typeof input!=='object'||Array.isArray(input))return{...base,vetoReasons:['INVALID_INPUT'] as Oqt004Reason[]}
 const x=input as Partial<Oqt004Input>;let priced:ReturnType<typeof evaluateOqt003>|null=null
 try{if(x.economics)priced=evaluateOqt003(x.economics)}catch{priced=null}
 const reasons=new Set<Oqt004Reason>()
 if(!priced||priced.status!=='SCENARIO_ONLY')reasons.add('OQT003_NOT_SCENARIO_ONLY')
 if(!finite(x.targetNetPnlUsd)||x.targetNetPnlUsd<=0||!finite(x.stopNetPnlUsd)||x.stopNetPnlUsd>=0||!Number.isSafeInteger(x.maxHoldingSessions)||Number(x.maxHoldingSessions)<=0)reasons.add('THRESHOLDS_INVALID')
 if(!Array.isArray(x.forecasts))reasons.add('FORECASTS_INVALID')
 if(!Array.isArray(x.paths)||x.paths.length<1||x.paths.length>256)reasons.add('PATHS_INVALID')
 const forecasts=Array.isArray(x.forecasts)?x.forecasts:[],byTarget=new Map<Oqt004Target,Oqt004Forecast>()
 for(const raw of forecasts){
  if(!raw||typeof raw!=='object'||!targets.includes(raw.target)){reasons.add('FORECAST_INVALID');continue}
  const f=raw as Oqt004Forecast;if(byTarget.has(f.target)){reasons.add('FORECAST_DUPLICATE_TARGET');continue}byTarget.set(f.target,f)
  if(!finite(f.probability)||f.probability<0||f.probability>1||!Number.isSafeInteger(f.horizonSessions)||f.horizonSessions<=0||
   !id(f.modelId)||!id(f.modelVersion)||!id(f.calibrationEvidenceId)||!['CALIBRATED','UNVERIFIED'].includes(f.calibrationStatus)||
   !['SYNTHETIC','INDICATIVE_REQUESTED','OPRA'].includes(f.feed))reasons.add('FORECAST_INVALID')
  if(priced&&(f.contractId!==priced.contractId||f.snapshotHash!==priced.snapshotHash||f.feed!==priced.feed))reasons.add('FORECAST_IDENTITY_MISMATCH')
  const asOf=x.economics?.gate?.asOf
  if(!utc(f.issuedAt)||!utc(f.validUntil)||f.issuedAt>f.validUntil||!utc(asOf))reasons.add('FORECAST_CLOCK_INVALID')
  else if(f.issuedAt>asOf||f.validUntil<asOf)reasons.add('FORECAST_EXPIRED')
 }
 if(targets.some(t=>!byTarget.has(t)))reasons.add('FORECAST_SET_INCOMPLETE')
 const paths=Array.isArray(x.paths)?x.paths:[],scenarioRows=new Map((priced?.results??[]).map(r=>[String(r.scenarioId),r])),pathIds=new Set<string>()
 const exits:typeof base.exitResults=[]
 for(const p of paths){
  if(!p||!id(p.scenarioId)||!Array.isArray(p.points)||p.points.length<1||p.points.length>128){reasons.add('PATHS_INVALID');continue}
  if(pathIds.has(p.scenarioId))reasons.add('PATH_DUPLICATE_SCENARIO');pathIds.add(p.scenarioId)
  if(!scenarioRows.has(p.scenarioId))reasons.add('PATH_SCENARIO_UNKNOWN')
  let prior=0,exit:typeof base.exitResults[number]={scenarioId:p.scenarioId,exitSession:null,exitReason:null,netPnlUsd:null}
  for(const raw of p.points){
   if(!raw||typeof raw!=='object'){reasons.add('PATH_POINT_INVALID');continue}
   const q=raw as Oqt004PathPoint
   if(!Number.isSafeInteger(q.session)||q.session<=0||q.session>Number(x.maxHoldingSessions)||!finite(q.netPnlUsd)||!finite(q.remainingTimeYears)||q.remainingTimeYears<0||typeof q.atExpiry!=='boolean'){reasons.add('PATH_POINT_INVALID');continue}
   if(q.session<=prior)reasons.add('PATH_ORDER_INVALID');prior=q.session;if(exit.exitReason!==null)continue
   let why:'TARGET'|'STOP'|'TIME'|'EXPIRY'|null=null
   if(q.netPnlUsd>=Number(x.targetNetPnlUsd))why='TARGET';else if(q.netPnlUsd<=Number(x.stopNetPnlUsd))why='STOP';else if(q.atExpiry)why='EXPIRY';else if(q.session===Number(x.maxHoldingSessions))why='TIME'
   if(why)exit={scenarioId:p.scenarioId,exitSession:q.session,exitReason:why,netPnlUsd:q.netPnlUsd}
  }exits.push(exit)
 }
 if(priced&&pathIds.size!==scenarioRows.size)reasons.add('PATHS_INVALID')
 if(reasons.size||!priced||!finite(x.targetNetPnlUsd)||!finite(x.stopNetPnlUsd))return{...base,decisionId:priced?.decisionId??null,contractId:priced?.contractId??null,snapshotHash:priced?.snapshotHash??null,exitResults:exits,vetoReasons:[...reasons].sort()}
 const profit=byTarget.get('PROFIT_TARGET')!,stop=byTarget.get('STOP')!,pre=byTarget.get('PRE_EXPIRY_EXIT')!
 return{...base,status:'RESEARCH_ONLY' as const,decisionId:priced.decisionId,contractId:priced.contractId,snapshotHash:priced.snapshotHash,
  breakEvenWinProbability:Math.abs(x.stopNetPnlUsd)/(x.targetNetPnlUsd+Math.abs(x.stopNetPnlUsd)),
  targetHitProbability:profit.probability,stopHitProbability:stop.probability,preExpiryExitProbability:pre.probability,exitResults:exits,
  probabilityForecasts:forecasts.map(f=>({target:f.target,probability:f.probability,horizonSessions:f.horizonSessions,modelId:f.modelId,modelVersion:f.modelVersion,
   calibrationEvidenceId:f.calibrationEvidenceId,suppliedCalibrationStatus:f.calibrationStatus,acceptedCalibrationStatus:'UNVERIFIED' as const})),
  breakEvenFormula:'abs(stopNetPnlUsd)/(targetNetPnlUsd+abs(stopNetPnlUsd))' as const,vetoReasons:[] as Oqt004Reason[]}
}
