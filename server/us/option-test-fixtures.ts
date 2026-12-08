import type { UsScanReport, UsVixClose } from '../../shared/us-market.ts'
export const fixtureNow=Date.parse('2025-11-24T15:32:00Z')
export const fixtureEnd='2025-11-24T15:30:00Z'
type Row=UsScanReport['results'][number]
export function directionFixture(symbol:string,side:'CALL'|'PUT'='CALL'):Row{
 const sign=side==='CALL'?1:-1
 const chart=Array.from({length:22},(_,i)=>{
  const start=i<18?Date.parse('2025-11-21T16:30:00Z')+i*900_000:Date.parse('2025-11-24T14:30:00Z')+(i-18)*900_000
  const close=100-sign*(21-i)*0.4
  const open=close-sign*0.2
  return {at:new Date(start).toISOString(),end:new Date(start+900_000).toISOString(),open,close,high:Math.max(open,close)+0.1,low:Math.min(open,close)-0.1,volume:i===21?500:400}
 })
 return {symbol,exchange:'NYSE',barEnd:fixtureEnd,support:side==='CALL'?95:90,resistance:side==='CALL'?110:105,regime:'NÖTR',chart,
  signals:[{strategy:'EMA_V2',version:'v2',direction:side==='CALL'?'AL':'SAT',score:80,reason:'Teyit',entry:100,stop:100-sign*5,target:100+sign*10,
    available:true,applicability:'APPLICABLE',frame:'15m',candleClosedAt:fixtureEnd}]}
}

import { buildOptionMarket } from './option-market.ts'
import { sectorEtfs } from './market-pulse.ts'
export function marketFixture(report:UsScanReport,trend=0,close=20):UsScanReport {
 const end=report.marketBarEnd
 const vix:UsVixClose={day:'2025-11-21',close,changePercent:0,observedAt:'2025-11-24T14:00:00Z'}
 const next:UsScanReport={...report,benchmarks:['SPY','QQQ'].map(symbol=>({symbol,fast:100+trend,slow:100,slope:trend,
   volatilityPercent:1,averageDollarVolume:1000000,observedAt:end,sessionChangePercent:trend})),
   marketPulse:{asOf:end,total:11,rising:trend>0?11:0,falling:trend<0?11:0,flat:trend===0?11:0,missing:0,
     smallCapsPercent:trend,sectors:sectorEtfs.map(symbol=>({symbol,changePercent:trend,volume:1000,dollarVolume:100000}))}}
 return {...next,optionMarket:buildOptionMarket(next,vix)}
}
