/** Offline, pre-holdout, long-only strategy comparison. No runtime order path. */
import {createHash} from 'node:crypto'
import {buildBistFactors,type BistFactorInput} from './v6-bqt002-bist-factors.ts'
import {factors} from './v6-fac001-factors.ts'
import {simulateFill,type Policy,type Quote} from './v6-val003-fill.ts'
import {performance,type Period} from './v6-val005-metrics.ts'
export const strategyIds=['momentum','meanReversion','breakout','earningsDrift'] as const
type Strategy=typeof strategyIds[number]
export type Earnings={instrumentId:string;periodEnd:number;publishedAt:number;knownAt:number;forecastKnownAt:number;actualEps:number;expectedEps:number;basisId:string;sourceHash:string;firstKnownSeq:number}
export type Session={input:BistFactorInput;earnings:readonly Earnings[];quotes:Readonly<Record<string,Quote>>;closeAt:number;regime:string}
export type Settings={initialCashMinor:number;topK:number;minNotionalTRY:number;lockedAt:number;policy:Policy}
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const validHash=(x:string)=>/^[a-f0-9]{64}$/.test(x)
function check(x:unknown,msg:string):asserts x{if(!x)throw new Error('BQT004: '+msg)}
const finite=Number.isFinite
const pos=(n:number)=>Number.isSafeInteger(n)&&n>0
function scoreEvent(events:readonly Earnings[],id:string,asOf:number,seq:number){
 const known=events.filter(e=>e.instrumentId===id&&e.knownAt<=asOf)
 for(const e of known)check([e.periodEnd,e.publishedAt,e.knownAt,e.forecastKnownAt,e.firstKnownSeq].every(Number.isSafeInteger)&&e.periodEnd<=e.publishedAt&&e.publishedAt<=e.knownAt&&e.forecastKnownAt<e.publishedAt&&e.firstKnownSeq<=seq&&validHash(e.sourceHash)&&!!e.basisId&&finite(e.actualEps)&&finite(e.expectedEps),'earnings chronology/basis')
 check(new Set(known.map(e=>e.periodEnd+':'+e.knownAt)).size===known.length,'duplicate earnings vintage')
 const e=known.sort((a,b)=>b.knownAt-a.knownAt||b.periodEnd-a.periodEnd)[0]
 if(!e||seq-e.firstKnownSeq>=5||e.expectedEps===0)return null
 const s=(e.actualEps-e.expectedEps)/Math.abs(e.expectedEps)
 return finite(s)&&s>0?s:null
}
export function strategyScores(s:Session,minNotionalTRY:number){
 check(finite(minNotionalTRY)&&minNotionalTRY>=0&&s.earnings.length<=10000,'liquidity/event bounds')
 const snapshot=buildBistFactors(s.input)
 check(snapshot.universe.coverage==='COMPLETE'&&!snapshot.universe.survivorshipRisk&&snapshot.universe.unresolved.length===0,'PIT universe incomplete')
 const members=new Map(s.input.members.map(m=>[m.instrumentId,m]))
 const rows=snapshot.rows.map(r=>{
  const m=members.get(r.instrumentId), scores:Record<Strategy,number|null>={momentum:null,meanReversion:null,breakout:null,earningsDrift:null}
  if(!m?.adjusted||r.raw.liquidity===null||r.raw.liquidity<minNotionalTRY)return {id:r.instrumentId,scores,eligible:false}
  const {asOf,expectedSeq}=s.input
  const f=factors({series:m.adjusted,asOf,expectedSeq,sourceHash:m.sourceHash})
  scores.momentum=f.values.momentum20.value
  const reversal=f.values.reversal1.value
  scores.meanReversion=reversal!==null&&reversal>0?reversal:null
  // Compare the completed close to the preceding 20 highs, excluding the decision bar.
  const bars=m.adjusted.bars.filter(b=>b.at<=asOf&&b.knownAt<=asOf&&b.seq<=expectedSeq).slice(-21)
  if(bars.length===21&&bars.every((b,i)=>b.seq===expectedSeq-20+i)){
   const breakout=bars[20]!.close/Math.max(...bars.slice(0,20).map(b=>b.high))-1
   scores.breakout=breakout>0?breakout:null
  }
  scores.earningsDrift=scoreEvent(s.earnings,r.instrumentId,asOf,expectedSeq)
  return {id:r.instrumentId,scores,eligible:true}
 })
 return {rows,hash:snapshot.hash}
}
function marks(s:Session){
 const map=new Map<string,number>()
 for(const m of s.input.members){
  const b=m.raw.bars.find(b=>b.seq===s.input.expectedSeq&&b.at<=s.closeAt&&b.knownAt<=s.input.asOf)
  if(b){const px=Math.round(b.close*100);check(pos(px)&&Math.abs(px-b.close*100)<1e-6,'raw minor price');map.set(m.instrumentId,px)}
 }
 return map
}
/** Exploratory pair diagnostics from the first decision's contiguous adjusted history.
 * OLS log-price spread and descriptive residual AR(1), not a cointegration hypothesis test.
 * No pair execution, significance, p-value, short assumption or pair selection from held-out data. */
export function researchPairs(s:Session){
 const snap=buildBistFactors(s.input)
 check(snap.universe.coverage==='COMPLETE'&&!snap.universe.survivorshipRisk,'PIT pair universe')
 const eligible=new Set(snap.rows.filter(r=>r.raw.liquidity!==null).map(r=>r.instrumentId))
 const {asOf,expectedSeq}=s.input
 const series=s.input.members.filter(m=>eligible.has(m.instrumentId)&&m.adjusted).slice().sort((a,b)=>a.instrumentId<b.instrumentId?-1:1).slice(0,30).flatMap(m=>{
  const w=m.adjusted!.bars.filter(b=>b.at<=asOf&&b.knownAt<=asOf&&b.seq<=expectedSeq).slice(-21)
  return w.length===21&&w.every((b,i)=>b.seq===expectedSeq-20+i&&b.close>0)?[{id:m.instrumentId,bars:w}]:[]
 })
 const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length
 const fit=(x:number[],y:number[])=>{const mx=mean(x),my=mean(y),den=x.reduce((a,v)=>a+(v-mx)**2,0);if(den<=1e-15)return null;const beta=x.reduce((a,v,i)=>a+(v-mx)*(y[i]!-my),0)/den;return {beta,intercept:my-beta*mx}}
 const diagnostics:{pair:string[];hedgeRatio:number;residualAr1:number|null;cointegration:'NOT_TESTED'}[]=[]
 for(let i=0;i<series.length;i++)for(let j=i+1;j<series.length;j++){
  const a=series[i]!,b=series[j]!
  if(!a.bars.every((v,k)=>v.at===b.bars[k]!.at))continue
  const x=a.bars.map(v=>Math.log(v.close)),y=b.bars.map(v=>Math.log(v.close)),f=fit(x,y)
  if(!f||!finite(f.beta))continue
  const residual=y.map((v,k)=>v-f.intercept-f.beta*x[k]!),lag=fit(residual.slice(0,-1),residual.slice(1))
  diagnostics.push({pair:[a.id,b.id],hedgeRatio:f.beta,residualAr1:lag&&finite(lag.beta)?lag.beta:null,cointegration:'NOT_TESTED'})
 }
 return {status:'RESEARCH_ONLY' as const,executable:false as const,reason:'No verified borrow/short eligibility or formal cointegration validation',historyEnd:asOf,diagnostics}
}
export function benchmarkStrategies(sessions:readonly Session[],c:Settings){
 check(pos(c.initialCashMinor)&&pos(c.topK)&&c.topK<=100&&sessions.length>=3&&sessions.length<=400&&Number.isSafeInteger(c.lockedAt),'settings')
 check(c.policy.market==='BIST'&&c.policy.quoteCurrency==='TRY'&&c.policy.baseCurrency==='TRY'&&c.policy.lot===1,'BIST TRY lot policy')
 // No locked data may be supplied: boundary must be after all decision and execution observations.
 sessions.forEach((s,i)=>check(Number.isSafeInteger(s.closeAt)&&s.closeAt<=s.input.asOf&&s.input.asOf<c.lockedAt&&s.closeAt<c.lockedAt&&(!i||(sessions[i-1]!.input.asOf<s.closeAt&&sessions[i-1]!.input.expectedSeq+1===s.input.expectedSeq&&sessions[i-1]!.input.feed===s.input.feed)),'chronology/locked exclusion'))
 const prepared=sessions.map(s=>({scores:strategyScores(s,c.minNotionalTRY),marks:marks(s)}))
 const results=strategyIds.map(id=>{
  let cash=c.initialCashMinor,equity=c.initialCashMinor,fees=0,slippage=0,spreadTwice=0,requested=0,filled=0
  const holdings=new Map<string,number>(),ledger:Period[]=[],details:{at:number;regime:string;selected:string[];cash:number;equity:number;notional:number;fees:number;positions:Record<string,number>;requested:number;filled:number}[]=[]
  for(let i=1;i<sessions.length;i++){
   const prior=sessions[i-1]!,now=sessions[i]!,prev=prepared[i-1]!,current=prepared[i]!
   const ranked=prev.scores.rows.filter(r=>r.scores[id]!==null&&prev.marks.has(r.id)).sort((a,b)=>b.scores[id]!-a.scores[id]!||(a.id<b.id?-1:a.id>b.id?1:0))
   const selected=ranked.slice(0,c.topK).map(r=>r.id),targets=new Map(selected.map(symbol=>[symbol,Math.floor(equity/c.topK/prev.marks.get(symbol)!)]))
   const names=[...new Set([...holdings.keys(),...selected])].sort()
   let notional=0,dayFees=0,dayRequested=0,dayFilled=0
   for(const side of ['SELL','BUY'] as const)for(const symbol of names){
    const position=holdings.get(symbol)??0,delta=(targets.get(symbol)??0)-position
    if(side==='BUY'?delta<=0:delta>=0)continue
    const quantity=Math.abs(delta),q=now.quotes[symbol]
    dayRequested+=quantity
    if(!q)continue
    check(q.observedAt>prior.input.asOf&&q.availableAt<now.closeAt,'next-session quote boundary')
    const fill=simulateFill(c.policy,{side,quantity,signalKnownAt:prior.input.asOf,expiresAt:now.closeAt,limitMinor:null,cashBaseMinor:cash,position},[q],now.closeAt)
    cash=fill.cashBaseMinor;holdings.set(symbol,fill.position);dayFilled+=fill.filled
    for(const f of fill.fills){notional+=f.notionalQuoteMinor;dayFees+=f.totalFeesQuoteMinor;slippage+=f.slippageQuoteMinor;spreadTwice+=f.halfSpreadTwiceQuoteMinor}
   }
   let next=cash
   for(const [symbol,qty] of holdings)if(qty){const px=current.marks.get(symbol);check(px!==undefined,'held position missing PIT raw close; incomplete replay');next+=qty*px}
   check(pos(next)&&cash>=0&&Number.isSafeInteger(cash),'portfolio bounds')
   ledger.push({id:String(i),at:now.closeAt,netPnl:next-equity,grossTradedNotional:notional})
   equity=next;fees+=dayFees;requested+=dayRequested;filled+=dayFilled
   details.push({at:now.closeAt,regime:now.regime,selected,cash,equity,notional,fees:dayFees,positions:Object.fromEntries([...holdings].filter(([,q])=>q>0)),requested:dayRequested,filled:dayFilled})
  }
  const metrics=performance(c.initialCashMinor,ledger,[],252,0)
  const regimes=Object.fromEntries([...new Set(details.map(d=>d.regime))].sort().map(regime=>{const indices=details.map((d,i)=>d.regime===regime?i:-1).filter(i=>i>=0);return [regime,{periods:indices.length,meanNetReturn:indices.reduce((a,i)=>a+metrics.returns[i]!,0)/indices.length}]}))
  return {id,metrics,fees,slippage,spreadTwice,requested,filled,regimes,details}
 })
 const body={version:'bqt004.v1',lockedAt:c.lockedAt,settings:c,sourceHashes:prepared.map(p=>p.scores.hash),results,pairs:researchPairs(sessions[0]!),scientific:'NOT_ESTABLISHED',activationEligible:false}
 return {...body,hash:digest(body)}
}
