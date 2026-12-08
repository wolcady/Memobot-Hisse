import type { UsOptionMarketContext, UsOptionMarketGate, UsScanReport, UsVixClose } from '../../shared/us-market.ts'
import { sectorEtfs } from './market-pulse.ts'

export const optionMarketVersion='option-market-v1'
type Row=UsScanReport['results'][number]
type Side='CALL'|'PUT'
const marketDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)
const clamp=(value:number)=>Math.max(-1,Math.min(1,value))

/** The cached Cboe value is a completed daily close, not a live VIX quote. */
export function validOptionVix(value:UsVixClose|null,barEnd:string|null,at:string):UsVixClose|null{
 const end=Date.parse(barEnd??''),observed=Date.parse(value?.observedAt??''),cutoff=Date.parse(at)
 if(!value||!finite(value.close)||value.close<=0||!Number.isFinite(end)||!Number.isFinite(observed)||!Number.isFinite(cutoff)||observed>cutoff)return null
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value.day))return null
 const day=Date.parse(value.day),session=Date.parse(marketDate.format(end))
 if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==value.day||day>=session||session-day>4*86_400_000)return null
 return {...value,changePercent:finite(value.changePercent)?value.changePercent:null}
}

export function buildOptionMarket(report:UsScanReport,vix:UsVixClose|null):UsOptionMarketContext{
 const asOf=report.marketBarEnd,at=report.publishedAt??report.at
 const end=Date.parse(asOf??''),published=Date.parse(at)
 const reasons:string[]=[]
 const validTime=Number.isFinite(end)&&Number.isFinite(published)&&end<=published&&published-end<=18*60_000
 if(!validTime)reasons.push('Piyasa kapanış zamanı doğrulanamadı.')
 const benchmark=(symbol:string)=>{
  const rows=report.benchmarks?.filter(row=>row.symbol===symbol)??[]
  const row=rows.length===1?rows[0]:undefined
  if(!validTime||!row||row.observedAt!==asOf||!finite(row.fast)||!finite(row.slow)||!finite(row.slope)||!finite(row.sessionChangePercent)||row.fast<=0||row.slow<=0)return null
  const trend=row.fast>row.slow&&row.slope>0?1:row.fast<row.slow&&row.slope<0?-1:0
  return {trend,change:row.sessionChangePercent}
 }
 const spy=benchmark('SPY'),qqq=benchmark('QQQ')
 if(!spy||!qqq)reasons.push('SPY/QQQ güncel trend ve seans değişimi eksik.')
 const pulse=report.marketPulse
 const pulseFresh=validTime&&pulse?.asOf===asOf
 const iwm=pulseFresh&&finite(pulse?.smallCapsPercent)?pulse.smallCapsPercent:null
 if(iwm===null)reasons.push('IWM güncel seans değişimi eksik.')
 const sectors=sectorEtfs.flatMap(symbol=>{
  const rows=pulseFresh?pulse?.sectors.filter(row=>row.symbol===symbol)??[]:[]
  return rows.length===1&&finite(rows[0].changePercent)?[rows[0].changePercent]:[]
 })
 const coverage=sectors.length/sectorEtfs.length
 const breadth=sectors.length>=8?100*sectors.reduce((sum,value)=>sum+Math.sign(value),0)/sectors.length:null
 if(breadth===null)reasons.push('En az 8 sektör ETF verisi gerekli.')
 const close=validOptionVix(vix,asOf,at)
 if(!close)reasons.push('VIX önceki günlük kapanışı eksik veya eski.')
 const volatility:UsOptionMarketContext['volatility']=!close?'UNKNOWN':close.close>=40?'EXTREME':close.close>=30?'HIGH':close.close<15?'LOW':'NORMAL'
 const score=validTime&&spy&&qqq&&iwm!==null&&breadth!==null&&close?
  Math.round(40*(spy.trend+qqq.trend)/2+25*breadth/100+20*clamp(iwm)+15*clamp((spy.change+qqq.change)/2)):null
 const state:UsOptionMarketContext['state']=score===null?'INSUFFICIENT':score>=35?'RISK_ON':score<=-35?'RISK_OFF':'MIXED'
 return {version:optionMarketVersion,asOf,evaluatedAt:at,state,score,spy:spy?.change??null,qqq:qqq?.change??null,iwm,
  sectorCoverage:coverage,sectorBreadth:breadth,vix:close,volatility,reasons}
}

export function gateOptionMarket(report:UsScanReport,row:Row,side:Side,now:number,meanReversion=false):UsOptionMarketGate{
 const context=report.optionMarket
 const sign=side==='CALL'?1:-1
 const reasons:string[]=[]
 const end=Date.parse(report.marketBarEnd??''),published=Date.parse(report.publishedAt??report.at)
 if(!context||context.version!==optionMarketVersion||context.asOf!==report.marketBarEnd||context.evaluatedAt!==(report.publishedAt??report.at)||
  !Number.isFinite(end)||!Number.isFinite(published)||published>now||now-end>18*60_000||now<end||context.state==='INSUFFICIENT'||context.score===null||!finite(context.score)){
  reasons.push('Opsiyon piyasa bağlamı eksik, eski veya doğrulanmamış.')
 }else{
  if(context.volatility==='UNKNOWN'||context.volatility==='EXTREME')reasons.push('VIX kapanışı doğrulanamadı veya aşırı volatilite: yeni öneri kapalı.')
  if((side==='CALL'&&context.state==='RISK_OFF')||(side==='PUT'&&context.state==='RISK_ON'))reasons.push('Bağımsız piyasa rejimi opsiyon yönüne karşı.')
  if(context.volatility==='HIGH'&&(meanReversion||sign*context.score<35))reasons.push('Yüksek VIX: yalnızca piyasa ile güçlü uyumlu devam stratejileri.')
 }
 const proxy=row.sectorContext?.proxy??null
 const mapped=proxy&&sectorEtfs.some(symbol=>symbol===proxy)
 const matching=mapped&&report.marketPulse?.asOf===report.marketBarEnd?report.marketPulse.sectors.filter(item=>item.symbol===proxy):undefined
 const sectorChange=matching?.length===1&&finite(matching[0].changePercent)?matching[0].changePercent:null
 const relative=sectorChange!==null&&finite(row.sectorContext?.stockChangePercent)?row.sectorContext.stockChangePercent-sectorChange:null
 if(mapped&&(sectorChange===null||relative===null))reasons.push('Eşleştirilmiş sektör veya göreli dayanak verisi eksik.')
 else if(sectorChange!==null&&relative!==null&&sign*sectorChange<=-0.5&&sign*relative<=-0.5)reasons.push('Sektör ve göreli dayanak hareketi opsiyon yönüne karşı.')
 return {contextVersion:optionMarketVersion,side,status:reasons.length?'BLOCKED':'PASS',sectorProxy:proxy,sectorChange,relativePoints:relative,reasons}
}
