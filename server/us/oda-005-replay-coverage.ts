/** ODA-005: coverage-gated synthetic replay reference. No execution, PnL, provider or observed history. */
import { verifyDecisionEvidence } from './oda-004-decision-archive.ts'
import type { DecisionEvidence } from './oda-004-decision-archive.ts'
import type { Feed, Scope, Stamp } from './oda-003-pit-chain.ts'

export type ExpectedDecision = {decisionId:string;asOf:string;sessionDate:string;scope:Scope;contractIds:string[];snapshotHash:string|null}
export type ReplayPlan = {feed:Feed;basis:'FULL_CHAIN'|'ADMISSION_ONLY';decisions:ExpectedDecision[]}
type Row = {decisionId:string;sessionDate:string;asOf:string;contractId:string;status:'MODEL_TEST_COVERED'|'REJECTION_RECORDED'|'UNCOVERED';reasons:string[]}
type Decision = {decisionId:string;sessionDate:string;asOf:string;status:'COVERED'|'UNCOVERED';reasons:string[];rows:Row[]}
const id=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(v)
const utc=(v:string)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const day=(v:string)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&utc(v+'T00:00:00.000Z')
const hash=(v:string|null)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0
const unique=(a:string[])=>a.every(id)&&new Set(a).size===a.length
const sameSet=(a:string[],b:string[])=>{if(a.length!==b.length||!unique(a)||!unique(b))return false;const keys=new Set(b);return a.every(k=>keys.has(k))}
const sameScope=(a:Scope,b:Scope)=>a.underlyingId===b.underlyingId&&a.root===b.root&&a.from===b.from&&a.through===b.through&&a.minStrikeMilli===b.minStrikeMilli&&a.maxStrikeMilli===b.maxStrikeMilli
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const visible=(s:Stamp|null|undefined,at:string)=>!!s&&id(s.eventId)&&id(s.sourceId)&&utc(s.eventAt)&&s.availableAt!==null&&utc(s.availableAt)&&utc(s.observedAt)&&s.eventAt<=s.availableAt&&s.availableAt<=s.observedAt&&s.observedAt<=at
const sorted=(a:string[])=>[...new Set(a)].sort(cmp)
export function evaluateReplayCoverage(plan:ReplayPlan,evidence:readonly DecisionEvidence[]){
 const result=(status:'BLOCKED'|'INCOMPLETE_VETO'|'MODEL_TEST_ONLY',reasons:string[],decisions:Decision[]=[],unexpectedDecisionIds:string[]=[])=>{
  const rows=decisions.flatMap(d=>d.rows),covered=rows.filter(r=>r.status==='MODEL_TEST_COVERED')
  return {status,reasons,feed:plan.feed,basis:plan.basis,decisions,unexpectedDecisionIds,expectedDecisionCount:plan.decisions.length,
   coveredDecisionCount:decisions.filter(d=>d.status==='COVERED').length,expectedContractOccurrences:plan.decisions.reduce((n,d)=>n+d.contractIds.length,0),
   modelTestCoveredOccurrences:covered.length,rejectionRecordedOccurrences:rows.filter(r=>r.status==='REJECTION_RECORDED').length,
   uncoveredOccurrences:rows.filter(r=>r.status==='UNCOVERED').length,coveredSessionDates:sorted(covered.map(r=>r.sessionDate)),coveredContractIds:sorted(covered.map(r=>r.contractId)),
   observedReplayAllowed:false as const,performanceEvidenceAllowed:false as const,fullUniverseClaimAllowed:false as const,ordersAllowed:false as const}
 }
 // No observed input can enter the reference replay. An entitlement flag is not proof.
 if(plan.feed!=='SYNTHETIC'||evidence.some(e=>e.feed!=='SYNTHETIC'||e.query.feed!=='SYNTHETIC'))return result('BLOCKED',['OBSERVED_REPLAY_DISABLED'])
 if(!['FULL_CHAIN','ADMISSION_ONLY'].includes(plan.basis)||plan.decisions.length===0||plan.decisions.length>1000||evidence.length>1000||
  plan.decisions.some(d=>d.contractIds.length>20000)||plan.decisions.reduce((n,d)=>n+d.contractIds.length,0)>100000||
  evidence.some(e=>e.candidates.length>20000)||evidence.reduce((n,e)=>n+e.candidates.length,0)>100000)return result('BLOCKED',['INVALID_OR_OVERFLOW_PLAN'])
 if(!unique(plan.decisions.map(d=>d.decisionId))||plan.decisions.some(d=>!utc(d.asOf)||!day(d.sessionDate)||ny.format(new Date(d.asOf))!==d.sessionDate||d.contractIds.length===0||!unique(d.contractIds)||!id(d.scope.underlyingId)||!day(d.scope.from)||!day(d.scope.through)||d.scope.from>d.scope.through||(d.snapshotHash!==null&&!hash(d.snapshotHash))))return result('BLOCKED',['INVALID_OR_DUPLICATE_EXPECTATION'])
 const expected=new Map(plan.decisions.map(d=>[d.decisionId,d])),records=new Map<string,DecisionEvidence[]>()
 for(const e of evidence){if(!id(e.decisionId))return result('BLOCKED',['INVALID_EVIDENCE_ID']);const a=records.get(e.decisionId)??[];a.push(e);records.set(e.decisionId,a)}
 const unexpected=[...records.keys()].filter(k=>!expected.has(k)).sort(cmp)
 const decisions:Decision[]=plan.decisions.map<Decision>(d=>{
  const a=records.get(d.decisionId)??[],e=a[0],errors:string[]=[]
  if(a.length!==1)errors.push(a.length?'DUPLICATE_DECISION_EVIDENCE':'MISSING_DECISION_EVIDENCE')
  if(!hash(d.snapshotHash))errors.push('UNPINNED_SNAPSHOT')
  if(e){
   if(!verifyDecisionEvidence(e)||d.snapshotHash!==e.snapshotHash)errors.push('HASH_OR_PIN_MISMATCH')
   if(e.query.asOf!==d.asOf||!sameScope(e.query.scope,d.scope)||e.session?.date!==d.sessionDate)errors.push('DECISION_SCOPE_OR_TIME_MISMATCH')
   if(!visible(e.snapshot,d.asOf)||!visible(e.session?.evidence,d.asOf)||!visible(e.underlying,d.asOf)||e.events.some(v=>!visible(v.evidence,d.asOf)))errors.push('LATE_OR_UNKNOWN_DECISION_EVIDENCE')
   const c=e.coverage,ids=e.candidates.map(r=>r.id),rosterSet=new Set(ids)
   if(!unique(ids)||!c.expectedIds||!unique(c.expectedIds)||!unique(c.receivedIds)||!sameSet(c.expectedIds,c.receivedIds)||!sameSet(ids,c.expectedIds)||!c.terminal||!c.rosterIncludesDelisted||c.eventCoverage!=='COMPLETE'||c.chainStatus!=='FIXTURE_ONLY')errors.push('INCOMPLETE_CHAIN_EVIDENCE')
   if(plan.basis==='FULL_CHAIN'&&!sameSet(d.contractIds,ids))errors.push('EXPECTED_ROSTER_MISMATCH')
   if(plan.basis==='ADMISSION_ONLY'&&d.contractIds.some(k=>!rosterSet.has(k)))errors.push('ADMISSION_SCOPE_MISSING')
   if(c.eligibleCount!==e.candidates.filter(r=>r.status==='ELIGIBLE').length||c.rejectedCount!==e.candidates.filter(r=>r.status==='REJECTED').length||c.eligibleCount+c.rejectedCount!==ids.length)errors.push('COVERAGE_COUNT_MISMATCH')
   if(e.candidates.some(r=>r.contracts.some(v=>!visible(v.listed,d.asOf)||(v.delisted!==null&&!visible(v.delisted,d.asOf)))||r.quotes.some(v=>v.feed!=='SYNTHETIC'||!visible(v,d.asOf))||r.openInterest.some(v=>v.feed!=='SYNTHETIC'||!visible(v,d.asOf))||r.analytics.some(v=>v.feed!=='SYNTHETIC'||!visible(v,d.asOf))))errors.push('LATE_UNKNOWN_OR_MIXED_CANDIDATE_EVIDENCE')
  }
  const byId=new Map(e?.candidates.map(c=>[c.id,c])??[])
  const rows=d.contractIds.map<Row>(contractId=>{
   const row=byId.get(contractId),reasons=[...errors]
   if(!row)reasons.push('MISSING_CANDIDATE')
   if(reasons.length||!row)return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,contractId,status:'UNCOVERED',reasons:sorted(reasons)}
   if(row.status==='REJECTED'&&row.reasons.length)return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,contractId,status:'REJECTION_RECORDED',reasons:sorted(row.reasons)}
   if(row.status!=='ELIGIBLE'||row.reasons.length||row.contracts.length!==1||row.quotes.length!==1||row.openInterest.length!==1||row.analytics.length!==1)return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,contractId,status:'UNCOVERED',reasons:['INVALID_ELIGIBLE_EVIDENCE']}
   const q=row.quotes[0],u=e.underlying,v=row.analytics[0]
   if(!u||row.contracts[0].id!==contractId||q.contractId!==contractId||row.openInterest[0].contractId!==contractId||v.contractId!==contractId||v.quoteSourceId!==q.sourceId||v.quoteEventId!==q.eventId||v.underlyingSourceId!==u.sourceId||v.underlyingEventId!==u.eventId)return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,contractId,status:'UNCOVERED',reasons:['UNLINKED_ELIGIBLE_EVIDENCE']}
   return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,contractId,status:'MODEL_TEST_COVERED',reasons:[]}
  })
  const gaps=rows.some(r=>r.status==='UNCOVERED')
  return {decisionId:d.decisionId,sessionDate:d.sessionDate,asOf:d.asOf,status:errors.length||gaps?'UNCOVERED':'COVERED',reasons:sorted([...errors,...(gaps?['UNCOVERED_CANDIDATE']:[])]),rows}
 }).sort((a,b)=>cmp(a.asOf,b.asOf)||cmp(a.decisionId,b.decisionId))
 const reasons=[...(unexpected.length?['UNEXPECTED_DECISION_EVIDENCE']:[]),...(decisions.some(d=>d.status==='UNCOVERED')?['INCOMPLETE_DECISION_COVERAGE']:[]),...(plan.basis==='ADMISSION_ONLY'?['ADMISSION_ONLY_NOT_FULL_CHAIN']:[])]
 // Even complete synthetic subsets are useful only for model/contract tests, never PnL or performance.
 return result(unexpected.length||decisions.some(d=>d.status==='UNCOVERED')?'INCOMPLETE_VETO':'MODEL_TEST_ONLY',reasons,decisions,unexpected)
}
