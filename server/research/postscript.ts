import type {DatabaseSync} from 'node:sqlite'
import type {Prediction} from './runtime.ts'
import {adjacentSession} from '../monitor/calendar.ts'
import {localDay} from '../bist/calendar.ts'

export function afterExit(db:DatabaseSync,rows:Prediction[],through:string){
 const get=db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=?')
 return rows.flatMap(r=>{
  if(!r.state.exitAt||r.state.exit==null||!r.original.settings.extraSessions)return []
  const samples=[]
  const last=localDay(Date.parse(r.state.exitAt))
  const origin=r.state.exit
  for(let day=adjacentSession(last,1)?.date,n=1;day&&day<=through&&n<=r.original.settings.extraSessions;day=adjacentSession(day,1)?.date,n++){
   const row=get.get(r.symbol,day)
   const close=row?Number(JSON.parse(String(row.value)).close):null
   samples.push({day,n,close,returnPercent:close?(close/origin-1)*100:null})
  }
  return [{id:r.id,symbol:r.symbol,exit:r.state.exit,exitAt:r.state.exitAt,samples}]
 })
}
