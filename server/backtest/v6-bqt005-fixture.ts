import {fixture,at,iso,h} from './v6-bqt002-fixture.ts'
import {BistPit,validIsin,type PitData} from '../bist/pit-universe.ts'
import type {Series} from './v6-fac001-factors.ts'
import type {Session} from './v6-bqt004-strategies.ts'
import type {History,Settings} from './v6-bqt005-signals.ts'
import type {Quote} from './v6-val003-fill.ts'
const open=(n:number)=>at(n)-6*3600000
const version=(id:string)=>({id,revision:1,announcedAt:iso(0),availableAt:iso(0),observedAt:iso(0),cancelled:false,provenance:{sourceId:'FIXTURE',reference:'https://example.invalid/'+id,eventId:id,kind:'SYNTHETIC' as const}})
export function signalFixture(){
 const base=fixture(12)
 const listings=base.members.map((m,i)=>{const prefix='TR'+String(i).padStart(9,'0');return {...version('list'+i),instrumentId:m.instrumentId,isin:Array.from({length:10},(_,j)=>prefix+j).find(validIsin)!,symbol:m.raw.symbol,from:iso(0),until:null,endReason:null}})
 const universeData:PitData={listings,memberships:[],actions:[],coverage:[{...version('coverage'),scope:'BIST_EQUITIES',state:'COMPLETE',includesDelisted:true,from:iso(0),until:iso(120)}]}
 const universe=new BistPit(universeData,'SYNTHETIC')
 const make=(s:Series,i:number):Series=>({...s,bars:Array.from({length:90},(_,j)=>{
  const close=100+j*(i%5+1)+((j+i*3)%7===0?-8:0)+i*2
  return {seq:j,at:at(j),knownAt:at(j),open:close-1,high:close+1,low:close-2,close,volume:1000+i*100}
 })})
 const members=base.members.map((m,i)=>({...m,raw:make(m.raw,i),adjusted:make(m.adjusted!,i)}))
 const session=(seq:number):Session=>{
  const quotes:Record<string,Quote>={}
  for(const m of members){const px=m.raw.bars[seq]!.close*100;quotes[m.instrumentId]={id:m.instrumentId+'-'+seq,observedAt:at(seq)-2000,availableAt:at(seq)-1000,bidMinor:px-1,askMinor:px+1,bidSize:1000,askSize:1000,fx:{observedAt:at(seq)-2000,knownAt:at(seq)-1000,basePerQuotePpm:1000000}}}
  return {input:{...base,universe,asOf:at(seq),expectedSeq:seq,members,benchmark:make(base.benchmark!,2)},quotes,closeAt:at(seq),regime:'SYNTHETIC',
   earnings:members.map((m,i)=>{const first=seq-seq%5;return {instrumentId:m.instrumentId,periodEnd:at(1),publishedAt:at(first),knownAt:at(first),forecastKnownAt:at(first-1),actualEps:3+i,expectedEps:2,basisId:'fixture-comparable',sourceHash:h,firstKnownSeq:first}})}
 }
 const current=session(75)
 const history:History[]=Array.from({length:55},(_,i)=>{
  const seq=20+i
  return {session:session(seq),outcomes:members.flatMap(m=>([1,5] as const).map(horizon=>({instrumentId:m.instrumentId,horizon,entrySeq:seq+1,endSeq:seq+horizon,entryAt:open(seq+1),endAt:at(seq+horizon),knownAt:at(seq+horizon)+1000,grossReturn:m.adjusted.bars[seq+horizon]!.close/m.adjusted.bars[seq+1]!.open-1,sourceHash:h})))}
 })
 const calendar=Array.from({length:90},(_,seq)=>({seq,open:open(seq),close:at(seq),knownAt:at(0)-86400000}))
 const settings:Settings={lockedAt:at(81),embargoMs:1000,topK:3,minNotionalTRY:10000,minDates:8,minNetReturn:0,minStopFraction:.01,maxStopFraction:.15,quantity:10,calendar,seed:23,policy:{market:'BIST',quoteCurrency:'TRY',baseCurrency:'TRY',lot:1,tickMinor:1,multiplier:1,minFeedDelayMs:1000,maxQuoteAgeMs:5000,maxFxAgeMs:5000,latencyMs:1000,participationBps:1000,slippageBps:10,commissionBps:5,minCommissionMinor:1,exchangeFeeBps:1,commissionTaxBps:10,notionalTaxBps:0,sessions:calendar.map(s=>({open:s.open,close:s.close}))}}
 return {current,history,settings}
}
