import type {DatabaseSync} from 'node:sqlite'
import type {Prediction,Scan} from './runtime.ts'
import {average} from './technical.ts'
import {performance,sessionEnd} from './model.ts'
export function rank(scans:Scan[],scores:Map<string,number>=new Map()){
 const sectors=new Map<string,Scan[]>()
 for(const s of scans)if(s.sector&&s.momentum!=null){
  const group=sectors.get(s.sector)??[]
  group.push(s);sectors.set(s.sector,group)
 }
 const sorted=[...sectors].map(([sector,rows])=>({sector,rows:rows.sort((a,b)=>b.momentum!-a.momentum!||a.symbol.localeCompare(b.symbol)),mean:average(rows.map(r=>r.momentum!))!})).sort((a,b)=>b.mean-a.mean)
 return sorted.flatMap(({sector,rows,mean},i)=>rows.map((s,j)=>{
  const t=s.analysis!,selected=i<Math.ceil(sorted.length*.30)&&j<Math.ceil(rows.length*.2)&&(s.fundamental??0)>=75&&
   t.ema20!=null&&t.ema50!=null&&t.ema20>t.ema50&&(t.v??0)>=1.25&&t.rsi!=null&&t.rsi>=45&&t.rsi<=70
  return {symbol:s.symbol,sector,sectorRank:i+1,within:j+1,sectorMean:mean,momentum:s.momentum,s19:scores.get(s.symbol)??null,s20:selected,
   stopDistance:selected?1.5*t.atr:null,targetDistance:selected?3*t.atr:null,maxSessions:10,mode:'SHADOW'}
 }))
}
export function forward(db:DatabaseSync,through:string){
 const find=db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=?')
 const price=(s:string,d:string|null)=>{const r=d&&d<=through?find.get(s,d):null;return r?Number(JSON.parse(String(r.value)).close):null}
 return db.prepare('SELECT * FROM research_universe WHERE day<=? ORDER BY day DESC,symbol').all(through).map(r=>{
  const day=String(r.day),symbol=String(r.symbol),entry=price(symbol,day)
  const returns=Object.fromEntries([1,3,5,10,20].map(n=>{
   const exit=price(symbol,sessionEnd(day,n+1))
   return [n,entry&&exit?(exit/entry-1)*100:null]
  }))
  return {...JSON.parse(String(r.value)),day,symbol,observed:String(r.observed),entry,returns} as {day:string,symbol:string,result:string,reason:string,entry:number|null,returns:Record<number,number|null>}
 })
}
export function statistics(rows:Prediction[]){
 const live=rows.filter(r=>!r.original.retrospective)
 const metrics=(items:Prediction[])=>performance(items.map(r=>({...r.state,predicted:r.original.forecast.plan?.median??null,probability:r.original.forecast.plan?.point.target??null})))
 const group=(key:(r:Prediction)=>string)=>[...new Set(live.map(key))].map(name=>({name,...metrics(live.filter(r=>key(r)===name))}))
 return {all:metrics(live),reconstructed:rows.length-live.length,strategy:group(r=>r.original.candidate.primaryStrategy?.strategy_id??'Belirsiz'),
 sector:group(r=>r.original.candidate.sector??'Belirsiz'),regime:group(r=>r.original.analysis?.regime??'Belirsiz'),symbol:group(r=>r.symbol),month:group(r=>r.day.slice(0,7))}
}
