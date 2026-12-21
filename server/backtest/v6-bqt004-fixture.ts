import type {Session,Settings} from './v6-bqt004-strategies.ts'
import {fixture,at,h} from './v6-bqt002-fixture.ts'
import type {Quote} from './v6-val003-fill.ts'
import type {Series} from './v6-fac001-factors.ts'
const open=(n:number)=>at(n)-6*3600000
const make=(s:Series,i:number):Series=>({...s,bars:Array.from({length:31},(_,j)=>{
 const close=100+j*(i+1)+(j%3===0?-5:0)
 return {seq:j,at:at(j),knownAt:at(j),open:close,high:close+1,low:close-1,close,volume:1000+i*100}
})})
export function data():Session[]{
 const base=fixture()
 const members=base.members.map((m,i)=>({...m,raw:make(m.raw,i),adjusted:make(m.adjusted!,i)}))
 const sessions=Array.from({length:9},(_,i)=>{
  const seq=20+i,t=at(seq),quotes:Record<string,Quote>={}
  for(const m of members){const px=m.raw.bars[seq]!.open*100;quotes[m.instrumentId]={id:m.instrumentId+'-'+seq,observedAt:open(seq),availableAt:open(seq)+1000,bidMinor:px-1,askMinor:px+1,bidSize:1000,askSize:1000,fx:{observedAt:open(seq),knownAt:open(seq),basePerQuotePpm:1000000}}}
  return {input:{...base,asOf:t,expectedSeq:seq,members,benchmark:make(base.benchmark!,1)},quotes,closeAt:t,regime:i<4?'TREND':'RANGE',
   earnings:[{instrumentId:'I0',periodEnd:at(1),publishedAt:at(20),knownAt:at(20),forecastKnownAt:at(19),actualEps:3,expectedEps:2,basisId:'fixture-comparable',sourceHash:h,firstKnownSeq:20},{instrumentId:'I1',periodEnd:at(1),publishedAt:at(25),knownAt:at(25),forecastKnownAt:at(24),actualEps:6,expectedEps:2,basisId:'fixture-comparable',sourceHash:h,firstKnownSeq:25}]}
 })
 return sessions
}
export const settings:Settings={initialCashMinor:10000000,topK:2,minNotionalTRY:10000,lockedAt:at(29),policy:{market:'BIST',quoteCurrency:'TRY',baseCurrency:'TRY',lot:1,tickMinor:1,multiplier:1,minFeedDelayMs:1000,maxQuoteAgeMs:2000,maxFxAgeMs:2000,latencyMs:1000,participationBps:1000,slippageBps:10,commissionBps:5,minCommissionMinor:1,exchangeFeeBps:1,commissionTaxBps:10,notionalTaxBps:0,sessions:Array.from({length:9},(_,i)=>({open:open(i+20),close:at(i+20)}))}}
