import type { DatabaseSync } from 'node:sqlite'
import type { UsOptionRecommendation,UsOptionLearningFeatures,UsOptionLearningCohort,UsOptionLearningView,UsOptionLearningEvidence,UsOptionFeed } from '../../shared/us-market.ts'
import { verifiedOptionReplay } from './option-backtest.ts'
import { exitPolicyKey } from './option-exit.ts'
export const optionLearningVersion='option-learning-shadow-v1'
export const learningCosts={feePerContractUsd:0.65,slippageBps:10} as const
export const learningSampleLimit=500
const dayMs=86400000
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
export const optionLearningSchema=[
 "CREATE TABLE IF NOT EXISTS us_option_learning (record_id TEXT PRIMARY KEY, version TEXT NOT NULL, closed_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('VERIFIED','REJECTED')), value TEXT NOT NULL)",
 'CREATE INDEX IF NOT EXISTS us_option_learning_closed ON us_option_learning(closed_at)'
].join('; ')
export interface LearningSample {
 id:string
 at:string
 closedAt:string
 features:UsOptionLearningFeatures
 netReturnPercent:number
 netPnlUsd:number
}
export function learningFeatures(r:UsOptionRecommendation):UsOptionLearningFeatures|null{
 const d=r.directionEvidence,g=r.greeksEvidence,v=r.volatilityEvidence,l=r.liquidityEvidence,s=r.scoreEvidence,e=r.exitPlan,risk=r.riskEvidence
 const delta=r.contract.delta
 if(!d?.primaryStrategy||d.primaryStrategy!==r.strategy||!d.marketGate||!d.eventGate||d.eventGate.status!=='PASS'||d.marketGate.status!=='PASS'||!g||!v||!l||!s||s.status!=='QUALIFIED'||!e||!risk||
  !finite(delta)||Math.abs(delta)<.25||Math.abs(delta)>.75||!finite(r.days)||r.days<1||!finite(s.total)||s.total<s.threshold)return null
 const feed=r.optionFeed,stockFeed=r.stockFeed,side=r.contract.side
 if(!['opra','indicative'].includes(feed)||!['iex','sip'].includes(stockFeed)||!['CALL','PUT'].includes(side))return null
 const dteBand=r.days<=28?'SHORT':'LONG',deltaBand=Math.abs(delta)<.5?'LOW':'HIGH',volatility=v.crushRisk,regime=String(d.regime)
 const baseKey=JSON.stringify([feed,stockFeed,side,d.version,d.marketGate.contextVersion,d.eventGate.version,g.version,v.version,l.version,s.version,risk.version,r.settings.stopPercent,r.settings.targetPercent,exitPolicyKey(e.policy)])
 const cohortKey=JSON.stringify([baseKey,r.strategy,r.strategyVersion,dteBand,deltaBand,volatility,regime])
 return {baseKey,cohortKey,strategy:r.strategy,feed,stockFeed,side,dteBand,deltaBand,volatility,regime}
}
/** Only a reproducible measured exit can provide a learning label. */
export function recordLearningOutcome(db:DatabaseSync,actual:UsOptionRecommendation,now:number){
 if(actual.status==='OPEN'||!actual.closedAt||db.prepare('SELECT 1 FROM us_option_learning WHERE record_id=?').get(actual.id))return
 // Older records without a trace are explicitly outside the learning dataset.
 if(!db.prepare('SELECT 1 FROM us_option_replay_entries WHERE record_id=?').get(actual.id))return
 const result=verifiedOptionReplay(db,actual,{lookbackDays:180,feed:actual.optionFeed,...learningCosts},now)
 const features=result?learningFeatures(result.entry):null
 const sample:LearningSample|null=result&&features&&finite(result.trade.netReturnPercent)&&finite(result.trade.netPnlUsd)?
  {id:actual.id,at:result.entry.at,closedAt:result.trade.closedAt,features,netReturnPercent:result.trade.netReturnPercent,netPnlUsd:result.trade.netPnlUsd}:null
 db.prepare('INSERT OR IGNORE INTO us_option_learning(record_id,version,closed_at,status,value) VALUES (?,?,?,?,?)')
 .run(actual.id,optionLearningVersion,actual.closedAt,sample?'VERIFIED':'REJECTED',JSON.stringify(sample??{reason:'TRACE_OR_FEATURES_UNVERIFIED'}))
}
function clean(input:readonly LearningSample[],now:number){
 const counts=new Map<string,number>()
 for(const row of input)counts.set(row.id,(counts.get(row.id)??0)+1)
 return input.filter(r=>counts.get(r.id)===1&&finite(r.netReturnPercent)&&finite(r.netPnlUsd)&&
  finite(Date.parse(r.at))&&finite(Date.parse(r.closedAt))&&Date.parse(r.at)<Date.parse(r.closedAt)&&Date.parse(r.closedAt)<now&&Date.parse(r.closedAt)>=now-365*dayMs)
  .sort((a,b)=>a.closedAt.localeCompare(b.closedAt)||a.id.localeCompare(b.id))
}
function rate(rows:readonly LearningSample[],f:UsOptionLearningFeatures){
 const base=rows.filter(r=>r.features.baseKey===f.baseKey),group=base.filter(r=>r.features.cohortKey===f.cohortKey)
 const baseline=(base.filter(r=>r.netPnlUsd>0).length+2)/(base.length+4)
 const probability=(group.filter(r=>r.netPnlUsd>0).length+8*baseline)/(group.length+8)
 return {base:base.length,group:group.length,baseline,probability}
}
function wilson(wins:number,n:number){
 const p=wins/n,z=1.96
 return (p+z*z/(2*n)-z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n)
}
export function evaluateLearningCohorts(input:readonly LearningSample[],now:number):UsOptionLearningCohort[]{
 const rows=clean(input,now),groups=new Map<string,LearningSample[]>()
 for(const r of rows){const list=groups.get(r.features.cohortKey)??[];list.push(r);groups.set(r.features.cohortKey,list)}
 return [...groups.values()].map(group=>{
  const f=group[0].features,n=group.length,wins=group.filter(r=>r.netPnlUsd>0).length
  const mean=group.reduce((a,r)=>a+r.netReturnPercent,0)/n,net=group.reduce((a,r)=>a+Math.round(r.netPnlUsd*100),0)/100
  const current=rate(rows,f),lower=wilson(wins,n)
  let holdout=0,baselineLoss=0,modelLoss=0
  // Walk-forward: only labels CLOSED before each evaluated admission. Last 30% (min 15).
  for(const example of group.slice(-Math.max(15,Math.ceil(n*.3)))){
   const train=rows.filter(r=>Date.parse(r.closedAt)<Date.parse(example.at))
   const p=rate(train,f)
   if(p.base<30||p.group<20)continue
   const hit=Number(example.netPnlUsd>0)
   baselineLoss+=(hit-p.baseline)**2;modelLoss+=(hit-p.probability)**2;holdout++
  }
  const baselineBrier=holdout?baselineLoss/holdout:null,modelBrier=holdout?modelLoss/holdout:null
  const ready=n>=35&&holdout>=15
  const status:UsOptionLearningCohort['status']=!ready?'COLLECTING':
   mean<0?'REVIEW_NEGATIVE':
   lower>.5&&mean>0&&baselineBrier!==null&&modelBrier!==null&&modelBrier+.005<baselineBrier?'REVIEW_POSITIVE':'NO_ADVANTAGE'
  return {features:f,samples:n,wins,netWinRate:100*wins/n,meanNetReturnPercent:mean,netPnlUsd:net,wilsonLowerPercent:100*lower,
   estimatedWinPercent:100*current.probability,baselineWinPercent:100*current.baseline,holdout,baselineBrier,modelBrier,status}
 }).sort((a,b)=>b.samples-a.samples||a.features.cohortKey.localeCompare(b.features.cohortKey))
}
function samples(db:DatabaseSync,now:number,feed:UsOptionFeed){
 const through=new Date(now).toISOString(),from=new Date(now-365*dayMs).toISOString()
 return db.prepare("SELECT value FROM us_option_learning WHERE version=? AND status='VERIFIED' AND closed_at>=? AND closed_at<? AND json_extract(value,'$.features.feed')=? ORDER BY closed_at DESC,record_id LIMIT ?")
 .all(optionLearningVersion,from,through,feed,learningSampleLimit).map(row=>JSON.parse(String(row.value)) as LearningSample)
}
export function optionLearningView(db:DatabaseSync,now:number):UsOptionLearningView{
 const rows=[...samples(db,now,'opra'),...samples(db,now,'indicative')]
 const through=new Date(now).toISOString(),from=new Date(now-365*dayMs).toISOString()
 const rejected=Number(db.prepare("SELECT count(*) n FROM us_option_learning WHERE version=? AND status='REJECTED' AND closed_at>=? AND closed_at<?").get(optionLearningVersion,from,through)?.n??0)
 const legacyUnverified=Number(db.prepare("SELECT count(*) n FROM us_option_records r LEFT JOIN us_option_learning l ON l.record_id=r.id WHERE r.status!='OPEN' AND json_extract(r.value,'$.closedAt')>=? AND json_extract(r.value,'$.closedAt')<? AND l.record_id IS NULL").get(from,through)?.n??0)
 const valid=clean(rows,now)
 return {version:optionLearningVersion,mode:'SHADOW',observedAt:through,verified:valid.length,rejected,legacyUnverified,sampleLimit:learningSampleLimit,...learningCosts,cohorts:evaluateLearningCohorts(valid,now)}
}
export function optionLearningEvidence(db:DatabaseSync,record:UsOptionRecommendation,now:number):UsOptionLearningEvidence|undefined{
 const features=learningFeatures(record)
 if(!features)return undefined
 const cohort=evaluateLearningCohorts(samples(db,now,features.feed),now).find(c=>c.features.cohortKey===features.cohortKey)??null
 return {version:optionLearningVersion,evaluatedAt:new Date(now).toISOString(),features,cohort,mode:'SHADOW'}
}
