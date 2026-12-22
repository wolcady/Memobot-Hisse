/** OQT-006: replay-path and evidence-coverage classifier. No data retrieval or execution. */
export type Oqt006Feed='SYNTHETIC'|'INDICATIVE_REQUESTED'|'OPRA'
export type Oqt006Dataset={datasetId:string;feed:Oqt006Feed;sourceHash:string;entitlement:'VERIFIED'|'UNKNOWN';coverage:'VERIFIED'|'UNKNOWN';from:string;through:string;contractIds:readonly string[];snapshotHashes:readonly string[]}
export type Oqt006Request={asOf:string;from:string;through:string;contractIds:readonly string[];feed:Oqt006Feed;datasets:readonly Oqt006Dataset[]}
export type Oqt006Reason='INVALID_REQUEST'|'NO_REGISTERED_HISTORICAL_CHAIN'|'DATASET_EVIDENCE_UNKNOWN'|'DATASET_IDENTITY_INVALID'|'FEED_COHORT_MISMATCH'|'COVERAGE_WINDOW_INSUFFICIENT'|'CONTRACT_COVERAGE_INCOMPLETE'|'SNAPSHOT_PIN_MISSING'|'ENTITLEMENT_UNVERIFIED'
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const hash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x)
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00.000Z'))&&new Date(x+'T00:00:00.000Z').toISOString().slice(0,10)===x
const unique=(xs:readonly string[])=>xs.every(id)&&new Set(xs).size===xs.length
/** Dataset/entitlement evidence is supplied metadata and is not independently authenticated here. */
export function evaluateOqt006(input:unknown){
 const base={version:'oqt006.replay-scope.v1' as const,status:'FALLBACK_ONLY' as 'FALLBACK_ONLY'|'HISTORICAL_CHAIN_COVERED'|'BLOCKED',
  selectedMode:'FORWARD_MONITORING_AND_COVERED_CONTRACT_REPLAY' as 'FORWARD_MONITORING_AND_COVERED_CONTRACT_REPLAY'|'COVERED_HISTORICAL_CHAIN_REPLAY',availableModes:['FORWARD_MONITORING','COVERED_CONTRACT_REPLAY','COVERED_HISTORICAL_CHAIN_REPLAY','SYNTHETIC_MODEL_TEST'] as const,
  historicalChainScanEligible:false as const,performanceEvidenceAllowed:false as const,ordersAllowed:false as const,paperAllowed:false as const,
  datasetId:null as string|null,contractCount:0,reasons:[] as Oqt006Reason[]}
 if(!input||typeof input!=='object'||Array.isArray(input))return{...base,status:'BLOCKED' as const,reasons:['INVALID_REQUEST'] as Oqt006Reason[]}
 const x=input as Partial<Oqt006Request>
 if(!date(x.asOf)||!date(x.from)||!date(x.through)||x.from>x.through||x.through>x.asOf||!['SYNTHETIC','INDICATIVE_REQUESTED','OPRA'].includes(x.feed as string)||!Array.isArray(x.contractIds)||x.contractIds.length<1||x.contractIds.length>20000||!unique(x.contractIds)||!Array.isArray(x.datasets)||x.datasets.length>1000)
  return{...base,status:'BLOCKED' as const,reasons:['INVALID_REQUEST'] as Oqt006Reason[]}
 if(x.feed==='SYNTHETIC')return{...base,status:'FALLBACK_ONLY' as const,reasons:['NO_REGISTERED_HISTORICAL_CHAIN'] as Oqt006Reason[]}
 if(x.datasets.length===0)return{...base,reasons:['NO_REGISTERED_HISTORICAL_CHAIN'] as Oqt006Reason[]}
 const reasons=new Set<Oqt006Reason>(),matches:Oqt006Dataset[]=[]
 for(const d of x.datasets){
  if(!d||!id(d.datasetId)||!hash(d.sourceHash)||!date(d.from)||!date(d.through)||!Array.isArray(d.contractIds)||!unique(d.contractIds)||!Array.isArray(d.snapshotHashes)){reasons.add('DATASET_IDENTITY_INVALID');continue}
  if(d.feed!==x.feed)reasons.add('FEED_COHORT_MISMATCH')
  if(d.coverage!=='VERIFIED'||d.entitlement!=='VERIFIED')reasons.add('DATASET_EVIDENCE_UNKNOWN')
  if(d.from>x.from||d.through<x.through)reasons.add('COVERAGE_WINDOW_INSUFFICIENT')
  if(x.contractIds.some(k=>!d.contractIds.includes(k)))reasons.add('CONTRACT_COVERAGE_INCOMPLETE')
  if(d.snapshotHashes.length===0||d.snapshotHashes.some((h:string)=>!hash(h)))reasons.add('SNAPSHOT_PIN_MISSING')
  if(d.entitlement!=='VERIFIED')reasons.add('ENTITLEMENT_UNVERIFIED')
  if(d.feed===x.feed&&d.coverage==='VERIFIED'&&d.entitlement==='VERIFIED'&&d.from<=x.from&&d.through>=x.through&&x.contractIds.every(k=>d.contractIds.includes(k))&&d.snapshotHashes.length>0&&d.snapshotHashes.every((h:string)=>hash(h)))matches.push(d)
 }
 if(matches.length===1&&reasons.size===0)return{...base,status:'HISTORICAL_CHAIN_COVERED' as const,
  historicalChainScanEligible:true as const,selectedMode:'COVERED_HISTORICAL_CHAIN_REPLAY' as const,datasetId:matches[0].datasetId,contractCount:x.contractIds.length,reasons:[] as Oqt006Reason[]}
 if(matches.length>1)reasons.add('DATASET_IDENTITY_INVALID')
 if(reasons.size===0)reasons.add('DATASET_EVIDENCE_UNKNOWN')
 return{...base,reasons:[...reasons].sort()}
}
