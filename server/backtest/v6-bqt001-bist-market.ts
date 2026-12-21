import {createHash} from 'node:crypto'
import {classifyRegime, type RegimeParams} from './v6-fac004-regimes.ts'

export const BQT_MARKET_VERSION='bqt001.v1'
export type MarketBar={seq:number;at:number;knownAt:number;close:number;volume:number;high?:number;low?:number}
export type BistMarketMember={symbol:string;sector:string|null;indexes:readonly ('BIST100'|'BIST30'|'BIST_ALL')[];bars:readonly MarketBar[]}
export type MacroPoint={at:number;knownAt:number;value:number}
export type BistMarketInput={asOf:number;horizon:number;sourceHash:string;indexBars:{bist100:readonly MarketBar[];bist30:readonly MarketBar[]};usdtry:readonly MacroPoint[];cpi:readonly MacroPoint[];members:readonly BistMarketMember[];fac?:{trainingCutoff:number;trainingHash:string;params:RegimeParams}}
export type Metric={value:number|null;status:'OK'|'UNKNOWN';reason?:string}
const unknown=(reason:string):Metric=>({value:null,status:'UNKNOWN',reason})
const metric=(value:number):Metric=>Number.isFinite(value)?{value,status:'OK'}:unknown('NON_FINITE')
const validHash=(x:string)=>/^[0-9a-f]{64}$/.test(x)
function check(ok:unknown,message:string):asserts ok{if(!ok)throw new Error(message)}
function bars(rows:readonly MarketBar[],asOf:number,label:string):MarketBar[]{
 check(rows.length<=10000,`${label}: bound`)
 let last=-1,seq=-1
 const out:MarketBar[]=[]
 for(const row of rows){
  check(Number.isSafeInteger(row.seq)&&Number.isSafeInteger(row.at)&&Number.isSafeInteger(row.knownAt)&&row.at>last&&row.knownAt>=row.at&&row.seq>seq,`${label}: chronology`);last=row.at;seq=row.seq
  if(row.at>asOf||row.knownAt>asOf)continue
  check(Number.isFinite(row.close)&&row.close>0&&Number.isFinite(row.volume)&&row.volume>=0,`${label}: value`)
  if(row.high!==undefined||row.low!==undefined)check(Number.isFinite(row.high)&&Number.isFinite(row.low)&&row.low!>0&&row.high!>=Math.max(row.close,row.low!)&&row.low!<=row.close,`${label}: range`)
  out.push(row)
 }
 return out
}
function macro(rows:readonly MacroPoint[],asOf:number,label:string):MacroPoint[]{
 check(rows.length<=10000,`${label}: bound`)
 let last=-1
 return rows.filter(row=>{
  check(Number.isSafeInteger(row.at)&&Number.isSafeInteger(row.knownAt)&&row.at>last&&row.knownAt>=row.at,`${label}: chronology`);last=row.at
  if(row.at>asOf||row.knownAt>asOf)return false
  check(Number.isFinite(row.value)&&row.value>0,`${label}: value`);return true
 })
}
function atOrBefore(rows:readonly MacroPoint[],at:number,knownBy=at):MacroPoint|undefined{
 let selected:MacroPoint|undefined
 for(const row of rows)if(row.at<=at&&row.knownAt<=knownBy&&(!selected||row.at>selected.at))selected=row
 return selected
}
function change(rows:readonly MarketBar[],horizon:number):number|null{
 if(rows.length<=horizon)return null
 const now=rows.at(-1)!,past=rows.at(-1-horizon)!
 if(now.seq-past.seq!==horizon)return null
 return now.close/past.close-1
}
function macroChange(rows:readonly MacroPoint[],from:number,to:number):number|null{
 const a=atOrBefore(rows,from,from),b=atOrBefore(rows,to,to)
 return a&&b&&a.value>0?b.value/a.value-1:null
}
function average(rows:readonly number[]):number|null{return rows.length?rows.reduce((a,b)=>a+b,0)/rows.length:null}
function median(rows:readonly number[]):number|null{
 if(!rows.length)return null
 const x=[...rows].sort((a,b)=>a-b),i=Math.floor(x.length/2)
 return x.length%2?x[i]!:((x[i-1]!+x[i]!)/2)
}
function indexView(rows:readonly MarketBar[],fx:readonly MacroPoint[],cpi:readonly MacroPoint[],horizon:number,asOf:number){
 const nominal=change(rows,horizon),first=rows.at(-1-horizon),last=rows.at(-1)
 let usd:Metric=unknown('INSUFFICIENT_INDEX_HISTORY'),real:Metric=unknown('INSUFFICIENT_INDEX_HISTORY'),fxEffect:Metric=unknown('INSUFFICIENT_FX_HISTORY'),inflationEffect:Metric=unknown('INSUFFICIENT_CPI_HISTORY')
 if(nominal!==null&&first&&last){
  const dfx=macroChange(fx,first.at,last.at),dcpi=macroChange(cpi,first.at,last.at)
  usd=dfx===null?unknown('FX_NOT_AVAILABLE_AS_OF'):metric((1+nominal)/(1+dfx)-1)
  real=dcpi===null?unknown('CPI_NOT_AVAILABLE_AS_OF'):metric((1+nominal)/(1+dcpi)-1)
  fxEffect=dfx===null?unknown('FX_NOT_AVAILABLE_AS_OF'):metric(dfx)
  inflationEffect=dcpi===null?unknown('CPI_NOT_AVAILABLE_AS_OF'):metric(dcpi)
 }
 return {nominalTry:nominal===null?unknown('INSUFFICIENT_INDEX_HISTORY'):metric(nominal),usd,realCpiAdjusted:real,fxChange:fxEffect,inflationChange:inflationEffect,latestAt:last?.at??null,asOf}
}
function memberReturn(member:BistMarketMember,asOf:number,horizon:number):number|null{
 const rows=bars(member.bars,asOf,member.symbol)
 return change(rows,horizon)
}
function breadth(members:readonly BistMarketMember[],index:'BIST100'|'BIST30'|'BIST_ALL',asOf:number,horizon:number){
 const cohort=members.filter(m=>m.indexes.includes(index)),rows=cohort.map(m=>({member:m,ret:memberReturn(m,asOf,horizon)})).filter((x):x is {member:BistMarketMember;ret:number}=>x.ret!==null)
 return {eligible:cohort.length,covered:rows.length,coverage:cohort.length?rows.length/cohort.length:0,advancing:rows.filter(x=>x.ret>0).length,declining:rows.filter(x=>x.ret<0).length,unchanged:rows.filter(x=>x.ret===0).length,advanceShare:rows.length?rows.filter(x=>x.ret>0).length/rows.length:null,medianReturn:median(rows.map(x=>x.ret)),meanReturn:average(rows.map(x=>x.ret))}
}
function sectors(members:readonly BistMarketMember[],asOf:number,horizon:number){
 const grouped=new Map<string,{ret:number[];relativeVolume:number[];eligible:number;covered:number}>()
 for(const m of members){if(!m.sector)continue;let g=grouped.get(m.sector);if(!g){g={ret:[],relativeVolume:[],eligible:0,covered:0};grouped.set(m.sector,g)}g.eligible++
  const b=bars(m.bars,asOf,m.symbol),r=change(b,horizon);if(r!==null){g.ret.push(r);g.covered++}
  if(b.length>horizon){const prior=b.slice(-horizon-1,-1).map(x=>x.volume),mean=average(prior),current=b.at(-1)!.volume;if(mean&&mean>0)g.relativeVolume.push(current/mean)}
 }
 return [...grouped.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([sector,g])=>({sector,eligible:g.eligible,covered:g.covered,coverage:g.eligible?g.covered/g.eligible:0,advanceShare:g.ret.length?g.ret.filter(x=>x>0).length/g.ret.length:null,medianReturn:median(g.ret),meanReturn:average(g.ret),meanRelativeVolume:average(g.relativeVolume),volumeCoverage:g.eligible?g.relativeVolume.length/g.eligible:0}))
}
export function buildBistMarketSnapshot(input:BistMarketInput){
 check(Number.isSafeInteger(input.asOf)&&input.asOf>=0&&Number.isSafeInteger(input.horizon)&&input.horizon>=1&&input.horizon<=252,'snapshot time/horizon')
 check(validHash(input.sourceHash),'source hash')
 check(input.members.length<=2000,'member bound')
 check(input.members.reduce((sum,m)=>sum+m.bars.length,0)<=400000,'total bar bound')
 const fx=macro(input.usdtry,input.asOf,'USDTRY'),cpi=macro(input.cpi,input.asOf,'CPI')
 const x100=bars(input.indexBars.bist100,input.asOf,'BIST100'),x30=bars(input.indexBars.bist30,input.asOf,'BIST30')
 const symbols=new Set<string>()
 for(const m of input.members){check(m.symbol.length>0&&!symbols.has(m.symbol),'duplicate member');symbols.add(m.symbol);check(m.indexes.every(x=>['BIST100','BIST30','BIST_ALL'].includes(x)),'index identity');check(m.bars.length<=10000,'member bar bound')}
 const r100=breadth(input.members,'BIST100',input.asOf,input.horizon),r30=breadth(input.members,'BIST30',input.asOf,input.horizon),all=breadth(input.members,'BIST_ALL',input.asOf,input.horizon)
 const sectorRows=sectors(input.members,input.asOf,input.horizon)
 const index100=indexView(x100,fx,cpi,input.horizon,input.asOf),index30=indexView(x30,fx,cpi,input.horizon,input.asOf)
 const rs100=all.medianReturn!==null&&r100.medianReturn!==null?metric(all.medianReturn-r100.medianReturn):unknown('INSUFFICIENT_CROSS_SECTION')
 let facRegime:unknown={status:'UNKNOWN',reason:'FAC_PARAMS_NOT_PROVIDED'}
 if(input.fac){
  check(Number.isSafeInteger(input.fac.trainingCutoff)&&input.fac.trainingCutoff<=input.asOf&&validHash(input.fac.trainingHash),'FAC training lineage')
  const regimeBars=x100.every(b=>b.high!==undefined&&b.low!==undefined)?x100.map(b=>({seq:b.seq,at:b.at,knownAt:b.knownAt,high:b.high!,low:b.low!,close:b.close})):[]
  if(!regimeBars.length){facRegime={status:'UNKNOWN',reason:'INDEX_OHLC_REQUIRED_FOR_FAC_REGIME'}}
  else {
  const sourceHash=createHash('sha256').update(JSON.stringify({sourceHash:input.sourceHash,trainingHash:input.fac.trainingHash,asOf:input.asOf})).digest('hex')
  facRegime=classifyRegime({engine:'BIST',market:'BIST',symbol:'XU100',feed:'BQT-SNAPSHOT',currency:'TRY',interval:'1d',priceBasis:'RAW',bars:regimeBars,asOf:input.asOf,expectedSeq:regimeBars.at(-1)!.seq,sourceHash},input.fac.params)
  }
 }
 const content={version:BQT_MARKET_VERSION,engine:'BIST',asOf:input.asOf,horizon:input.horizon,indexes:{BIST100:index100,BIST30:index30},breadth:{BIST100:r100,BIST30:r30,BIST_ALL:all},relativeStrength:{bistAllMinusBist100:rs100},sectors:sectorRows,regime:facRegime,limitations:{pointInTimeUniverse:'MEMBERSHIP_HISTORY_NOT_PROVEN',sourceEntitlement:'UNKNOWN',realMarketValidation:'NOT_ESTABLISHED',execution:'PAPER_ONLY_NO_ORDERS'}}
 return Object.freeze({...content,hash:createHash('sha256').update(JSON.stringify({content,sourceHash:input.sourceHash})).digest('hex')})
}
