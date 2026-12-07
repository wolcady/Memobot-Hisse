import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import {adjacentSession,sessionFor} from '../monitor/calendar.ts'
import {iso} from '../bist/calendar.ts'

type Limits={lower:number;upper:number;reference:number}
export function verifiedSessionMargins(db: DatabaseSync, day: string, cutoff: string): Record<string, Limits> {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='research_margins'").get()) return {}
  const row = db.prepare('SELECT value FROM research_margins WHERE day=? AND observed<=?').get(day, cutoff)
  return row ? JSON.parse(String(row.value)) as Record<string, Limits> : {}
}
type Bearer={high:number;low:number;close:number}
export function marginUrl(day:string){
 const [y,m,d]=day.split('-')
 return 'https://www.borsaistanbul.com/data/thm/'+y+'/'+m+'/thm'+y+m+d+'1.zip'
}
async function load(day:string,signal:AbortSignal):Promise<Record<string,Limits>>{
 const response=await fetch(marginUrl(day),{signal:AbortSignal.any([signal,AbortSignal.timeout(9000)]),redirect:'error'})
 if(!response.ok||Number(response.headers.get('content-length'))>1_000_000)throw Error('BIST marj dosyası erişilemiyor')
 const input=Buffer.from(await response.arrayBuffer())
 if(input.length>1_000_000)throw Error('BIST marj dosyası boyutu')
 return new Promise((ok,fail)=>{
  const child=spawn(resolve('runtime/borsapy-venv/Scripts/python.exe'),['-X','utf8',resolve('server/research/margin.py'),day],{windowsHide:true,signal,timeout:8000})
  let output=''
  child.stdout.setEncoding('utf8');child.stdout.on('data',data=>{output+=data});child.stderr.resume()
  child.stdin.on('error',fail);child.on('error',fail)
  child.on('close',code=>{try{if(code!==0)throw Error('BIST marj biçimi');ok(JSON.parse(output))}catch(e){fail(e)}})
  child.stdin.end(input)
 })
}
export function margins(db:DatabaseSync,signal:AbortSignal,clock:()=>number){
 db.exec('CREATE TABLE IF NOT EXISTS research_margins(day TEXT PRIMARY KEY,observed TEXT,value TEXT)')
 const memory=new Map<string,Record<string,Limits>>(),retry=new Map<string,number>()
 const read=(day:string)=>{
  if(memory.has(day))return memory.get(day)
  const row=db.prepare('SELECT value FROM research_margins WHERE day=?').get(day)
  if(!row)return
  const data=JSON.parse(String(row.value)) as Record<string,Limits>
  memory.set(day,data)
  if(memory.size>10)memory.delete(memory.keys().next().value!)
  return data
 }
 async function tick(day:string){
  let date=sessionFor(day)?.date??adjacentSession(day,-1)?.date
  for(let i=0;date&&i<6;i++,date=adjacentSession(date,-1)?.date){
   if(read(date)||(retry.get(date)??0)>clock())continue
   retry.set(date,clock()+180000)
   try{
    const rows=await load(date,signal)
    if(Object.keys(rows).length)db.prepare('INSERT OR IGNORE INTO research_margins VALUES(?,?,?)').run(date,iso(clock()),JSON.stringify(rows))
   }catch{ }
   return
  }
 }
 function view(day:string,symbol:string,series:Bearer[],price?:number){
  const row=read(day)?.[symbol]
  if(!row)return null
  const p=price??series.at(-1)?.close
  const upperDistance=p&&p<=row.upper&&p>=row.lower?(row.upper/p-1)*100:null
  const lowerDistance=p&&p<=row.upper&&p>=row.lower?(1-row.lower/p)*100:null
  const upperTouch=series.length?series.some(x=>Math.abs(x.high-row.upper)<1e-6):null
  const lowerTouch=series.length?series.some(x=>Math.abs(x.low-row.lower)<1e-6):null
  const get=db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=?')
  const streak=(upper:boolean)=>{
   const touched=upper?upperTouch:lowerTouch
   if(touched==null)return null
   if(!touched)return 0
   let count=1
   for(let date=adjacentSession(day,-1)?.date;date&&count<6;date=adjacentSession(date,-1)?.date){
    const one=read(date)?.[symbol],bar=get.get(symbol,date)
    if(!one||!bar)return null
    const x=JSON.parse(String(bar.value)) as Bearer
    if(Math.abs((upper?x.high:x.low)-(upper?one.upper:one.lower))>=1e-6)break
    count++
   }
   return count
  }
  return {...row,upperStreak:streak(true),lowerStreak:streak(false),day,url:marginUrl(day),price:p??null,upperDistance,lowerDistance,upperTouch,lowerTouch,
   nearUpper:upperDistance!=null&&upperDistance<=1,nearLower:lowerDistance!=null&&lowerDistance<=1}
 }
 return {tick,view}
}
