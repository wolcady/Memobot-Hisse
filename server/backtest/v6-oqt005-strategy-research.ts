/** OQT-005: deterministic research eligibility only; this module never creates an order. */
export type Oqt005Family='VOLATILITY_ARBITRAGE'|'GAMMA_SCALPING'|'DISPERSION'|'SKEW'|'TERM_STRUCTURE'|'MULTI_LEG'
export type Oqt005Leg={id:string;kind:'OPTION'|'UNDERLYING';direction:'LONG'|'SHORT';quantity:number;contractId:string;feed:'SYNTHETIC'|'INDICATIVE_REQUESTED'|'OPRA';snapshotHash:string}
export type Oqt005Evidence={hasImpliedVolatility:boolean;hasRealizedVolatility:boolean;hasPositiveGamma:boolean;hasHedgePath:boolean;underlyingIds:readonly string[];hasCorrelationEvidence:boolean;strikes:readonly number[];expiries:readonly string[]}
export type Oqt005Candidate={candidateId:string;family:Oqt005Family;legs:readonly Oqt005Leg[];evidence:Oqt005Evidence}
export type Oqt005Reason='INVALID_CANDIDATE'|'INVALID_LEG'|'DUPLICATE_LEG'|'MIXED_FEED'|'SNAPSHOT_MISMATCH'|'SHORT_LEG_OUTSIDE_LONG_ONLY'|'FAMILY_PREREQUISITE_MISSING'|'FAMILY_STRUCTURE_INVALID'
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const hash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x)
const families:readonly Oqt005Family[]=['VOLATILITY_ARBITRAGE','GAMMA_SCALPING','DISPERSION','SKEW','TERM_STRUCTURE','MULTI_LEG']
/** Candidate eligibility describes research metadata completeness, never tradability or expected return. */
export function evaluateOqt005(input:unknown){
 const base={version:'oqt005.strategy-research.v1' as const,status:'VETOED' as const,action:'NO_ORDER' as const,paperAllowed:false as const,longOnlyExecutionEligible:false as const,reasons:[] as Oqt005Reason[]}
 if(!input||typeof input!=='object'||Array.isArray(input))return{...base,reasons:['INVALID_CANDIDATE'] as Oqt005Reason[]}
 const c=input as Partial<Oqt005Candidate>,r=new Set<Oqt005Reason>()
 if(!id(c.candidateId)||!families.includes(c.family as Oqt005Family)||!Array.isArray(c.legs)||c.legs.length<1||c.legs.length>32||!c.evidence||typeof c.evidence!=='object')return{...base,reasons:['INVALID_CANDIDATE'] as Oqt005Reason[]}
 const seen=new Set<string>(),feeds=new Set<string>(),hashes=new Set<string>()
 for(const l of c.legs){
  if(!l||!id(l.id)||!['OPTION','UNDERLYING'].includes(l.kind)||!['LONG','SHORT'].includes(l.direction)||!Number.isSafeInteger(l.quantity)||l.quantity<=0||!id(l.contractId)||!['SYNTHETIC','INDICATIVE_REQUESTED','OPRA'].includes(l.feed)||!hash(l.snapshotHash)){r.add('INVALID_LEG');continue}
  if(seen.has(l.id))r.add('DUPLICATE_LEG');seen.add(l.id);feeds.add(l.feed);hashes.add(l.snapshotHash);if(l.direction==='SHORT')r.add('SHORT_LEG_OUTSIDE_LONG_ONLY')
 }
 if(feeds.size>1)r.add('MIXED_FEED');if(hashes.size>1)r.add('SNAPSHOT_MISMATCH')
 const e=c.evidence
 const options=c.legs.filter(l=>l.kind==='OPTION')
 if(c.family==='VOLATILITY_ARBITRAGE'&&(!e.hasImpliedVolatility||!e.hasRealizedVolatility))r.add('FAMILY_PREREQUISITE_MISSING')
 if(c.family==='GAMMA_SCALPING'&&(!e.hasPositiveGamma||!e.hasHedgePath))r.add('FAMILY_PREREQUISITE_MISSING')
 if(c.family==='DISPERSION'&&(!e.hasCorrelationEvidence||!Array.isArray(e.underlyingIds)||new Set(e.underlyingIds).size<2))r.add('FAMILY_PREREQUISITE_MISSING')
 if(c.family==='SKEW'&&(!Array.isArray(e.strikes)||new Set(e.strikes).size<2||!Array.isArray(e.expiries)||new Set(e.expiries).size!==1))r.add('FAMILY_PREREQUISITE_MISSING')
 if(c.family==='TERM_STRUCTURE'&&(!Array.isArray(e.expiries)||new Set(e.expiries).size<2))r.add('FAMILY_PREREQUISITE_MISSING')
 if(c.family==='MULTI_LEG'&&(options.length<2||c.legs.length<2))r.add('FAMILY_PREREQUISITE_MISSING')
 if((c.family==='SKEW'||c.family==='TERM_STRUCTURE')&&options.length<2)r.add('FAMILY_STRUCTURE_INVALID')
 return{...base,status:r.has('INVALID_CANDIDATE')||r.has('INVALID_LEG')||r.has('DUPLICATE_LEG')||r.has('MIXED_FEED')||r.has('SNAPSHOT_MISMATCH')?'VETOED' as const:'RESEARCH_CANDIDATE' as const,candidateId:c.candidateId,family:c.family,reasons:[...r].sort()}
}
