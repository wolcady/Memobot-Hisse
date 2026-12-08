import type { UsDisclosureView, UsOptionCalendarView, UsOptionEventGate } from '../../shared/us-market.ts'

export const optionEventVersion='option-events-v1'
const hour=3600000,dayMs=24*hour
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
type Event=UsOptionEventGate['events'][number]
export interface OptionEventCalendar { observedAt:string; from:string; to:string; earnings:{symbol:string;day:string}[]; macro:{title:string;at:string}[] }
export interface OptionNews { observedAt:string; complete:boolean; articles:{id:string;headline:string;at:string;url?:string}[] }
const iso=(n:number)=>new Date(n).toISOString()
function dateOnly(value:unknown):value is string{
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&iso(Date.parse(value)).slice(0,10)===value
}
export function calendarRange(now:number){
 const today=ny.format(now)
 return {from:iso(Date.parse(today)-dayMs).slice(0,10),to:iso(Date.parse(today)+3*dayMs).slice(0,10)}
}
const highImpact=/consumer price|\bcpi\b|producer price|\bppi\b|non.?farm payroll|employment situation|unemployment rate|federal funds|fed interest rate|fomc|interest rate decision|\bgdp\b|\bpce\b|personal consumption expenditures/i
export function parseOptionCalendar(earnings:unknown,macro:unknown,now:number):OptionEventCalendar{
 if(!Array.isArray(earnings)||!Array.isArray(macro))throw Error('Takvim yanıtı geçersiz.')
 const {from,to}=calendarRange(now)
 const er=earnings.map(row=>{
  if(!row||typeof row.symbol!=='string'||!dateOnly(row.date))throw Error('Bilanço takvimi satırı geçersiz.')
  return {symbol:row.symbol.toUpperCase(),day:row.date as string}
 }).filter(row=>row.day>=from&&row.day<=to)
 const mr=macro.flatMap(row=>{
  if(!row||typeof row.country!=='string'||typeof row.event!=='string'||typeof row.date!=='string')throw Error('Makro takvim satırı geçersiz.')
  if(!['US','USA','UNITED STATES'].includes(row.country.toUpperCase()))return []
  if(!highImpact.test(row.event)&&String(row.impact).toLowerCase()!=='high')return []
  // FMP economic calendar timestamps are UTC. Reject ambiguous/malformed dates.
  const value=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.date)?row.date.replace(' ','T')+'Z':row.date
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw Error('Makro olay zamanı geçersiz.')
  return [{title:row.event.slice(0,200),at:iso(Date.parse(value))}]
 })
 return {observedAt:iso(now),from,to,earnings:er,macro:mr}
}
export async function fetchOptionCalendar(key:string,now:number,request:typeof fetch=fetch){
 const {from,to}=calendarRange(now)
 async function get(path:string){
  const url=new URL('https://financialmodelingprep.com/stable/'+path)
  url.search=new URLSearchParams({from,to,apikey:key}).toString()
  const response=await request(url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!response.ok)throw Error('Takvim sağlayıcısı HTTP '+response.status)
  return response.json()
 }
 const [earnings,macro]=await Promise.all([get('earnings-calendar'),get('economic-calendar')])
 return parseOptionCalendar(earnings,macro,Date.now())
}
export function calendarCurrent(snapshot:OptionEventCalendar|undefined,now:number){
 const observed=Date.parse(snapshot?.observedAt??''),range=calendarRange(now)
 return !!snapshot&&Number.isFinite(observed)&&observed<=now&&now-observed<=2*hour&&snapshot.from<=range.from&&snapshot.to>=range.to
}
export function optionCalendarView(snapshot:OptionEventCalendar|undefined,configured:boolean,now:number,error:string|null):UsOptionCalendarView{
 return {configured,observedAt:snapshot?.observedAt??null,status:configured&&calendarCurrent(snapshot,now)?'CURRENT':'UNKNOWN',error}
}
const severe=/bankrupt|insolven|delist|trading halt|fraud|restatement|sec investigation|accounting irregularit|going concern|earnings (?:release|report|results)|reports (?:first|second|third|fourth|quarterly|annual) (?:quarter|results)/i
export function parseOptionNews(input:unknown,symbol:string,now:number):OptionNews['articles']{
 if(!Array.isArray(input))throw Error('Haber yanıtı geçersiz.')
 const articles:OptionNews['articles']=[]
 for(const row of input){
  if(!row||!Array.isArray(row.symbols)||!row.symbols.includes(symbol)||typeof row.headline!=='string'||
   !['string','number'].includes(typeof row.id)||typeof row.created_at!=='string'||typeof row.updated_at!=='string')throw Error('Haber satırı geçersiz.')
  const created=Date.parse(row.created_at),updated=Date.parse(row.updated_at)
  if(!Number.isFinite(created)||!Number.isFinite(updated)||updated<created||updated>now)throw Error('Haber zaman damgası geçersiz.')
  if(updated<now-24*hour)continue
  let url:string|undefined
  try{const u=new URL(row.url);if(u.protocol==='https:'&&!u.username&&!u.password)url=u.href}catch{}
  articles.push({id:String(row.id),headline:row.headline.slice(0,300),at:iso(updated),url})
 }
 return articles
}
export function evaluateOptionEvents(input:{symbol:string;etf:boolean;sec?:UsDisclosureView;news?:OptionNews;calendar?:OptionEventCalendar;now:number}):UsOptionEventGate{
 const {symbol,etf,sec,news,calendar,now}=input
 const reasons:string[]=[],events:Event[]=[]
 const validSec=!!sec&&sec.status==='CURRENT'&&!sec.error&&Number.isFinite(Date.parse(sec.observedAt??''))&&Date.parse(sec.observedAt!)<=now&&now-Date.parse(sec.observedAt!)<hour
 const secStatus:UsOptionEventGate['sec']=etf?'NOT_APPLICABLE':validSec?'CURRENT':'UNKNOWN'
 if(secStatus==='UNKNOWN')reasons.push('SEC bildirim kapsamı güncel değil.')
 if(!etf&&validSec)for(const filing of sec!.filings){
  const seen=Date.parse(filing.seenAt)
  if(!Number.isFinite(seen)||seen>now||!dateOnly(filing.filed))continue
  const age=Date.parse(ny.format(now))-Date.parse(filing.filed)
  const material=filing.important||filing.items.some(item=>['1.01','2.01','2.02','4.01','5.02'].includes(item))||/^(10-K|10-Q|20-F|40-F)(\/A)?$/.test(filing.form)
  if(material&&age>=0&&age<=dayMs){events.push({source:'SEC',title:filing.headline,at:filing.seenAt,url:filing.url});reasons.push('Yakın tarihli önemli SEC bildirimi.')}
 }
 const newsAt=Date.parse(news?.observedAt??'')
 const newsCurrent=!!news&&news.complete&&Number.isFinite(newsAt)&&newsAt<=now&&now-newsAt<=15*60000
 if(!newsCurrent)reasons.push('Alpaca haber kapsamı doğrulanamadı.')
 if(newsCurrent)for(const article of news!.articles){
  const stamp=Date.parse(article.at)
  if(Number.isFinite(stamp)&&stamp<=now&&now-stamp<=24*hour&&severe.test(article.headline)){
   events.push({source:'ALPACA',title:article.headline,at:article.at,url:article.url});reasons.push('Yakın tarihli yüksek riskli haber.')
  }
 }
 const current=calendarCurrent(calendar,now)
 if(!current)reasons.push('Bilanço/makro takvim kapsamı doğrulanamadı.')
 if(current){
  const today=Date.parse(ny.format(now))
  if(!etf)for(const event of calendar!.earnings){
   const delta=Date.parse(event.day)-today
   if(event.symbol===symbol&&delta>=-dayMs&&delta<=2*dayMs){
    events.push({source:'FMP',title:symbol+' bilanço tarihi (saat doğrulanmadı)',at:event.day});reasons.push('Bilanço günü veya yakın bilanço riski.')
   }
  }
  for(const event of calendar!.macro){
   const delta=Date.parse(event.at)-now
   if(delta>=-30*60000&&delta<=60*60000){
    events.push({source:'FMP',title:event.title,at:event.at});reasons.push('Yüksek etkili ABD makro açıklama penceresi.')
   }
  }
 }
 return {version:optionEventVersion,symbol,evaluatedAt:iso(now),status:reasons.length?'BLOCKED':'PASS',
 sec:secStatus,news:newsCurrent?'CURRENT':'UNKNOWN',calendar:current?'CURRENT':'UNKNOWN',reasons:[...new Set(reasons)],events:events.slice(0,20)}
}
export function eventGateFresh(gate:UsOptionEventGate,symbol:string,now:number){
 const at=Date.parse(gate.evaluatedAt)
 return gate.version===optionEventVersion&&gate.symbol===symbol&&gate.status==='PASS'&&Number.isFinite(at)&&at<=now&&now-at<=60000
}
