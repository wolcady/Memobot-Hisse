import type { ReportCandle } from '../report/evidence.ts'
import type { MonitorCandidate } from '../../shared/monitor.ts'
import type { Preferences } from '../../shared/research.ts'
import { sessionEnd } from './model.ts'
import { localDay } from '../bist/calendar.ts'
import { adjacentSession,sessionFor } from '../monitor/calendar.ts'
import { sessionBounds } from '../backtest/replay-bars.ts'

export const terminal=['TARGET','STOP','TIMEOUT','NO_ENTRY','AMBIGUOUS','CANCELLED']
export function initialState() {
  return {status:'WAITING',resultObservedAt:undefined as string|undefined,entry:null as number|null,entryAt:null as string|null,exit:null as number|null,exitAt:null as string|null,
    through:null as string|null,price:null as number|null,end:null as string|null,sessions:0,high:null as number|null,low:null as number|null,
    gross:null as number|null,net:null as number|null,mfe:null as number|null,mae:null as number|null,reason:''}
}
export type State=ReturnType<typeof initialState>
export function advance(state:State,c:MonitorCandidate,config:Preferences,duration:number,bar:ReportCandle,officialClose?:number) {
  if (terminal.includes(state.status) || (state.through && bar.closedAt<=state.through) || Date.parse(bar.start)<Date.parse(c.publishedAt)) return state
  const date=localDay(Date.parse(bar.start)),day=localDay(Date.parse(c.publishedAt))
  const bounds=sessionBounds(date)
  if (!bounds) return state
  const s={...state}
  const previous=state.through?localDay(Date.parse(state.through)-1):day
  const previousBounds=sessionBounds(previous)
  if (!previousBounds) return state
  const lower=state.through?Date.parse(state.through):Math.max(previousBounds.open,Math.ceil(Date.parse(c.publishedAt)/900000)*900000)
  const expected=lower>=previousBounds.end ? Date.parse(adjacentSession(previous,1)?.openAt??'') : lower
  if (Date.parse(bar.start)!==expected) return {...s,status:'DATA',reason:'Eksik seans veya mum bekleniyor'}
  const finalBar=Date.parse(bar.closedAt)===bounds.end
  if (bar.volume===0 || bar.volume==null) return {...s,status:'DATA',reason:'Hacim veya işlem yapılabilirlik doğrulanamadı'}
  s.reason=''
  s.through=bar.closedAt
  s.price=bar.close
  const finish=(status:string,price:number|null,reason:string,at=bar.closedAt)=>{
    s.status=status;s.reason=reason;s.exit=price;s.exitAt=at
    if (price!=null && s.entry) {
      s.high=Math.max(s.high??s.entry,price);s.low=Math.min(s.low??s.entry,price)
      s.mfe=(s.high/s.entry-1)*100;s.mae=(s.low/s.entry-1)*100
      s.gross=(price/s.entry-1)*100
      s.net=s.gross-2*(config.feeBps+config.slipBps)/100
    }
    return s
  }
  let enteredInside=false
  if (!s.entry) {
    const leaf=sessionBounds(day)!
    const firstSlot=Math.ceil(Date.parse(c.publishedAt)/900000)*900000
    const startDay=firstSlot>=leaf.end ? adjacentSession(day,1)?.date??day : day
    const expiry=sessionEnd(startDay,config.entrySessions)
    const first=config.entryMode==='FIRST'
    const limit=['LIMIT','PULLBACK'].includes(config.entryMode)
    const atOpen=first || (limit?bar.open<=c.entry:bar.open>=c.entry)
    const touches=atOpen || (limit?bar.low<=c.entry:bar.high>=c.entry)
    if (touches) {
      const price=atOpen?bar.open:c.entry
      if (price<=c.stop || price>=c.target) return finish('NO_ENTRY',null,'Açılış planın dışında')
      s.entry=price;s.entryAt=atOpen?bar.start:bar.closedAt;s.end=sessionEnd(date,duration);s.sessions=1
      s.low=s.high=price;enteredInside=!atOpen
    } else if (expiry && date>=expiry && finalBar) return finish('NO_ENTRY',null,'Giriş süresi doldu')
    else return {...s,status:'WAITING'}
  } else if (date!==previous) s.sessions++
  s.status='ACTIVE'
  const stop=bar.low<=c.stop,target=bar.high>=c.target
  if (!enteredInside && (bar.open<=c.stop || bar.open>=c.target))
    return finish(bar.open<=c.stop?'STOP':'TARGET',bar.open,'Açılış boşluğu',bar.start)
  if ((stop && target) || (enteredInside && (stop || target))) return finish('AMBIGUOUS',null,'15 dakikalık mumda olay sırası belirsiz')
  if (stop && bar.low===bar.high) return finish('AMBIGUOUS',null,'Tek fiyat ve likidite nedeniyle stop gerçekleşmesi belirsiz')
  if (stop || target) return finish(stop?'STOP':'TARGET',stop?c.stop:c.target,'İlk tekil bariyer teması. Zaman mum sonudur.')
  s.high=Math.max(s.high!,bar.high);s.low=Math.min(s.low!,bar.low)
  s.mfe=(s.high/s.entry-1)*100;s.mae=(s.low/s.entry-1)*100
  if (s.end && date>=s.end && finalBar) {
    if (!officialClose) return {...state,status:'DATA',reason:'Resmî seans kapanışı bekleniyor'}
    return finish('TIMEOUT',officialClose,'Takip vadesi doldu',sessionFor(date)!.closeAt)
  }
  return s
}
