import {signalFixture} from './v6-bqt005-fixture.ts'
import {generateBistSignals} from './v6-bqt005-signals.ts'
import {appendDecision,emptyJournal,type Tape} from './v6-bqt006-monitor.ts'
import type {Quote} from './v6-val003-fill.ts'
import {at,h} from './v6-bqt002-fixture.ts'
export function monitoringFixture(){
 const f=signalFixture(),batch=generateBistSignals(f.current,f.history,f.settings)
 const policy={entryWindowMs:300000,exitWindowMs:300000,initialBookCashMinor:1000000}
 const journal=appendDecision(emptyJournal(),batch,f.settings,policy,f.current.input.feed)
 const tapes:Tape[]=[]
 for(const m of f.current.input.members){
  if(m.instrumentId==='I0')continue
  const px=m.raw.bars[75]!.close*100
  const q=(n:number,t:number,price:number,bidSize=1000,askSize=1000):Quote=>({id:m.instrumentId+'-'+n+'-'+t,observedAt:t,availableAt:t+1000,bidMinor:price-1,askMinor:price+1,bidSize,askSize,fx:{observedAt:t,knownAt:t,basePerQuotePpm:1000000}})
  const quote1=q(76,at(76)-6*3600000+1000,m.instrumentId==='I2'?px+1000:px-100,1000,m.instrumentId==='I3'?50:1000)
  const quotes=[quote1]
  for(let n=76;n<=80;n++){
   const price=px+(n-75)*100
   if(m.instrumentId!=='I4')quotes.push(q(n,at(n)-120000,price,m.instrumentId==='I1'?0:1000))
  }
  for(const n of [76,80])tapes.push({engine:'BIST',feed:f.current.input.feed,instrumentId:m.instrumentId,from:at(76)-6*3600000,through:at(n),knownAt:at(n)+1000,sourceHash:h,coverage:'COMPLETE',quotes:quotes.filter(x=>x.availableAt<at(n))})
 }
 return {f,batch,journal,tapes,policy,early:at(75)+1000,first:at(76)+2000,final:at(80)+2000}
}
