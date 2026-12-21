import {BistPit,validIsin,type PitData} from '../bist/pit-universe.ts'
import type {BistFactorInput} from './v6-bqt002-bist-factors.ts'
import type {Series} from './v6-fac001-factors.ts'
import type {Filing} from '../fundamental/financial-pit.ts'
export const h='a'.repeat(64),day=86400000,at=(n:number)=>Date.UTC(2025,0,1)+n*day,iso=(n:number)=>new Date(at(n)).toISOString()
export const asOf=at(25)
function version(id:string){return {id,revision:1,announcedAt:iso(0),availableAt:iso(0),observedAt:iso(0),cancelled:false,provenance:{sourceId:'FIXTURE',reference:'https://example.invalid/'+id,eventId:id,kind:'SYNTHETIC' as const}}}
export function fixture(size=6):BistFactorInput{
 const listings=Array.from({length:size},(_,i)=>{const prefix='TR'+String(i).padStart(9,'0');return {...version('list'+i),instrumentId:'I'+i,isin:Array.from({length:10},(_,j)=>prefix+j).find(validIsin)!,symbol:'PAY'+i,from:iso(0),until:null,endReason:null}})
 const universeData:PitData={listings,memberships:[],actions:[],coverage:[{...version('coverage'),scope:'BIST_EQUITIES',state:'COMPLETE',includesDelisted:true,from:iso(0),until:iso(32)}]}
 const make=(symbol:string,i:number,basis:Series['priceBasis']):Series=>({engine:'BIST',symbol,feed:'fixture',currency:'TRY',interval:'1d',priceBasis:basis,bars:Array.from({length:21},(_,j)=>{const close=100+(i+1)*j;return {seq:j,at:at(j),knownAt:at(j),open:close,high:close,low:close,close,volume:1000+i*100}})})
 const members=listings.map((l,i)=>{
  const period={fiscalYear:2024,quarter:4 as const,start:'2024-01-01',end:'2024-12-31'},basis={standard:'NOMINAL' as const,date:null}
  const filing:Filing={instrumentId:l.instrumentId,sourceId:'F',mode:'SYNTHETIC',seriesId:'S'+i,revision:1,disclosureId:'D'+i,disclosureUrl:'https://example.invalid/D'+i,previousDisclosureId:null,publishedAt:iso(1),availableAt:iso(1),observedAt:iso(1),period,scope:'CONSOLIDATED',currency:'TRY',unit:1,basis,taxonomy:'canonical',status:'FILED',rows:[{period,kind:'CURRENT',basis,fields:{BALANCE:{equity:1000+i*100,assets:2000,shares:10}}}]}
  return {instrumentId:l.instrumentId,sourceHash:h,raw:make(l.symbol,i,'RAW'),adjusted:make(l.symbol,i,'PIT_ADJUSTED'),sector:{knownAt:at(0),sourceHash:h,value:size===6?(i<3?'A':'B'):'SECTOR'+Math.floor(i/Math.max(3,Math.ceil(size/10)))},baseline:{knownAt:at(20),sourceHash:h,value:{fundamental:60,technical:70,combined:65}},financial:{filings:[filing],mode:'SYNTHETIC' as const,sourceId:'F',scope:'CONSOLIDATED' as const,sourceHash:h},forecasts:[{knownAt:at(1),sourceHash:h,value:{targetEnd:at(50),eps:2,currency:'TRY' as const,basisId:'same',sourceId:'F'}},{knownAt:at(20),sourceHash:h,value:{targetEnd:at(50),eps:2+i,currency:'TRY' as const,basisId:'same',sourceId:'F'}}]}
 })
 return {asOf,expectedSeq:20,feed:'fixture',sourceHash:h,universe:new BistPit(universeData,'SYNTHETIC'),members,benchmark:make('XU100',1,'PIT_ADJUSTED')}
}

