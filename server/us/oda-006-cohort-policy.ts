/** ODA-006: metadata-only cohort isolation and fail-closed PAPER option policy.
 * No production adapter, broker call, model training, orders, or permission grant.
 */
import { createHash } from 'node:crypto'
export type CohortFeed='SYNTHETIC'|'INDICATIVE_REQUESTED'|'OPRA'|'UNSPECIFIED'
export type Origin='V5_VIRTUAL'|'INDICATIVE_LEARNING'|'OPRA_OBSERVED'|'SYNTHETIC_MODEL'
export type CohortEvidence={recordId:string;sourceId:string;eventId:string;feed:CohortFeed;origin:Origin;asOf:string;eventAt:string;availableAt:string|null;observedAt:string;revision:string;scopeId:string}
type CohortKey={origin:Origin;feed:CohortFeed;sourceId:string;revision:string;scopeId:string}
const id=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(s)
const utc=(s:string)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v),'utf8').digest('hex')
function keyFor(e:CohortEvidence):CohortKey|null{
 if(!id(e.recordId)||!id(e.sourceId)||!id(e.eventId)||!id(e.revision)||!id(e.scopeId)||!utc(e.asOf)||!utc(e.eventAt)||e.availableAt===null||!utc(e.availableAt)||!utc(e.observedAt)||e.eventAt>e.availableAt||e.availableAt>e.observedAt||e.observedAt>e.asOf)return null
 const allowed=(e.origin==='V5_VIRTUAL'&&(e.feed==='INDICATIVE_REQUESTED'||e.feed==='OPRA'))||
  (e.origin==='INDICATIVE_LEARNING'&&e.feed==='INDICATIVE_REQUESTED')||(e.origin==='OPRA_OBSERVED'&&e.feed==='OPRA')||(e.origin==='SYNTHETIC_MODEL'&&e.feed==='SYNTHETIC')
 if(!allowed)return null
 return {origin:e.origin,feed:e.feed,sourceId:e.sourceId,revision:e.revision,scopeId:e.scopeId}
}
type CohortGroup={cohortId:string;key:CohortKey;recordIds:string[];metadataOnly:true;learningAllowed:false;performanceEvidenceAllowed:false;paperAllowed:false}
/** No prices, PnL, positions, accounts or credentials accepted or returned. IDs are fixture metadata only. */
export function partitionOptionCohorts(records:readonly CohortEvidence[]){
 const quarantined:{recordId:string;reason:string}[]=[],groups=new Map<string,CohortGroup>()
 const finish=(status:'METADATA_ONLY'|'VETO',reason:string|null)=>({status,reason,cohorts:status==='VETO'?[]:[...groups.values()].sort((a,b)=>cmp(a.cohortId,b.cohortId)).map(g=>({...g,recordIds:g.recordIds.sort(cmp)})),quarantined:quarantined.sort((a,b)=>cmp(a.recordId,b.recordId)),observedReplayAllowed:false as const,learningAllowed:false as const,performanceEvidenceAllowed:false as const,paperAllowed:false as const,liveAllowed:false as const})
 if(records.length>20000)return finish('VETO','COHORT_INPUT_OVERFLOW')
 const recordIds=new Set<string>(),samples=new Set<string>()
 for(const e of records){
  // No arbitrary input fields copied; unexpected fields fail closed to avoid accidental raw payload admission.
  if(!e||typeof e!=='object'||Object.keys(e).some(k=>!['recordId','sourceId','eventId','feed','origin','asOf','eventAt','availableAt','observedAt','revision','scopeId'].includes(k)))return finish('VETO','UNEXPECTED_PAYLOAD')
  if(!id(e.recordId))return finish('VETO','INVALID_RECORD_ID')
  if(recordIds.has(e.recordId))return finish('VETO','DUPLICATE_OR_CROSS_COHORT_RECORD')
  recordIds.add(e.recordId)
  const key=keyFor(e)
  if(!key){quarantined.push({recordId:e.recordId,reason:'UNKNOWN_FEED_OR_ORIGIN_TIME_MISMATCH'});continue}
  const cohortId=digest(key),sample=digest([cohortId,e.eventId,e.asOf])
  if(samples.has(sample))return finish('VETO','DUPLICATE_COHORT_SAMPLE')
  samples.add(sample)
  const g=groups.get(cohortId)??{cohortId,key,recordIds:[],metadataOnly:true as const,learningAllowed:false as const,performanceEvidenceAllowed:false as const,paperAllowed:false as const}
  g.recordIds.push(e.recordId);groups.set(cohortId,g)
 }
 return finish('METADATA_ONLY',quarantined.length?'QUARANTINED_EVIDENCE':null)
}
export type GateEvidenceState='UNKNOWN'|'MISSING'|'DENIED'|'DECLARED_VERIFIED'
export type Requirement={state:GateEvidenceState;reference:string|null;validUntil:string|null}
export type PaperGateRequest={feed:CohortFeed;mode:'VIRTUAL'|'PAPER'|'LIVE';asOf:string;freeOpraEntitlement:Requirement;sourceRights:Requirement;coveragePit:Requirement;liquidityRisk:Requirement;hostAcceptance:Requirement;independentPaperApproval:Requirement}
const requirementNames=['freeOpraEntitlement','sourceRights','coveragePit','liquidityRisk','hostAcceptance','independentPaperApproval'] as const
/** A supplied declaration/ref is not independent verified evidence or activation authority. */
export function evaluatePaperOptionGate(r:PaperGateRequest){
 const reasons:string[]=[]
 if(!utc(r.asOf))reasons.push('INVALID_DECISION_TIME')
 if(r.mode!=='PAPER')reasons.push(r.mode==='LIVE'?'LIVE_PROHIBITED':'VIRTUAL_NOT_PAPER')
 if(r.feed!=='OPRA')reasons.push('OPRA_REQUIRED_NO_FEED_PROMOTION')
 for(const name of requirementNames){
  const e=r[name]
  if(!e||e.state!=='DECLARED_VERIFIED'||!e.reference||!id(e.reference)||!e.validUntil||!utc(e.validUntil)||e.validUntil<r.asOf)reasons.push(name.toUpperCase()+'_UNVERIFIED_OR_EXPIRED')
 }
 // Even fully declared requirements cannot open this reference. Real authorized evidence,
 // independent release/runtime gates and explicit owner activation are outside ODA-006.
 const declarationsComplete=reasons.length===0
 reasons.push('REFERENCE_ONLY_ACTIVATION_NOT_AUTHORIZED')
 return {state:'PAPER_DISABLED' as const,paperAllowed:false as const,liveAllowed:false as const,orderAllowed:false as const,observedReplayAllowed:false as const,learningAllowed:false as const,declarationsComplete,independentEvidenceVerified:false as const,reasons}
}
