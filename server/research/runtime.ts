import type {startMonitor} from '../monitor/runtime.ts'
import type {MonitorSource,ScanSymbol} from '../monitor/source.ts'
import type {MonitorCandidate} from '../../shared/monitor.ts'
import type {Preferences} from '../../shared/research.ts'
import type {ReportCandle} from '../report/evidence.ts'
import {localDay,iso} from '../bist/calendar.ts'
import {adjacentSession,sessionFor} from '../monitor/calendar.ts'
import {technical,sameSlotVolume} from './technical.ts'
import {cache,history} from './storage.ts'
import {forecast} from './model.ts'
import {chart,fmt} from './chart.ts'
import {advance,initialState,terminal} from './tracking.ts'
import type {State} from './tracking.ts'
import {groupOf} from './audit.ts'
import {analyzeMarket} from '../analysis/market.ts'
import {margins} from './margin.ts'
import {afterExit} from './postscript.ts'
import {experiments} from './experiments.ts'
import {rank,forward,statistics} from './study.ts'

type Monitor=ReturnType<typeof startMonitor>
type Options={monitor:Pick<Monitor,'store'|'telegram'|'busy'>,source:MonitorSource,candles:(symbols:string[],day:string)=>Record<string,ReportCandle[]>,clock?:()=>number,auto?:boolean}
export type Original={candidate:MonitorCandidate,created:string,retrospective:boolean,settings:Preferences,analysis:ReturnType<typeof technical>,forecast:ReturnType<typeof forecast>,slot:number|null}
export type Prediction={id:string,day:string,symbol:string,original:Original,state:State,hasFinal:boolean}
export type Scan=ScanSymbol & {momentum:number|null,analysis:ReturnType<typeof technical>,fundamental:number|null,result:string,reason:string,group:string|null,slot:number|null,asOf:string|null,limit?:ReturnType<ReturnType<typeof margins>['view']>}
const parse=(v:unknown)=>JSON.parse(String(v))
const labels:Record<string,string>={NEW:'Yeni seçim',ENTRY:'Sanal giriş',TARGET:'Hedef görüldü',STOP:'Stop görüldü',TIMEOUT:'Vade doldu',NO_ENTRY:'Giriş oluşmadı',AMBIGUOUS:'Mum sırası belirsiz',CANCELLED:'Takip iptal edildi',NEAR:'Seviyeye yaklaştı',PROBABILITY:'Koşullu olasılık değişti',UPDATE:'Takip özeti'}
export function startResearch({monitor,source,candles,clock=Date.now,auto=true}:Options){
 const {store,telegram}=monitor,db=store.open(),alerts=store.alerts,controller=new AbortController()
 const now=()=>iso(clock()),today=()=>localDay(clock())
 const limits=margins(db,controller.signal,clock)
 db.prepare("INSERT OR IGNORE INTO research_meta VALUES('start',?)").run(now())
 const start=String(db.prepare("SELECT value FROM research_meta WHERE key='start'").get()!.value)
 let universe:ScanSymbol[]=[],scans:Scan[]=[],asOf='',error='',last='',catalogAt=0,nextFetch=0,nextTrack=0,offset=0,key=''
 const retry=new Map<string,number>()
 const read=(day='9999')=>db.prepare('SELECT id,day,symbol,original,state,finalChart IS NOT NULL AS done FROM research_predictions WHERE day<=? ORDER BY day DESC,rowid DESC').all(day)
 .map((r):Prediction=>({id:String(r.id),day:String(r.day),symbol:String(r.symbol),original:parse(r.original),state:parse(r.state),hasFinal:!!r.done}))
 function emit(row:Prediction,kind:string,at:string,image?:string){
  const s=row.state,o=row.original,c=o.candidate,f=o.forecast.plan,p=alerts.config()
  if(!db.prepare('INSERT OR IGNORE INTO research_events VALUES(?,?,?,?)').run(row.id,kind,at,JSON.stringify(s)).changes)return
  const send=kind==='NEW'?p.selections:kind==='ENTRY'?p.entries:kind==='TARGET'?p.targets:kind==='STOP'?p.stops:['NEAR','UPDATE','PROBABILITY'].includes(kind)?p.reminders:p.expirations
  if(o.retrospective||kind==='NEW'&&clock()-Date.parse(at)>30*60000||!send||!p.enabled||kind==='CANCELLED')return
  const lines=[row.symbol+' · '+labels[kind],at.slice(0,10)+' · '+(c.primaryStrategy?.strategy_id??'Strateji belirtilmedi'),
   'Giriş '+fmt(s.entry??c.entry)+' · Hedef '+fmt(c.target)+' · Stop '+fmt(c.stop),
   'Plan R/R '+fmt(f?.rr)+' · '+o.forecast.followSessions+' seans · Son '+fmt(s.price??c.price),
   s.exitAt?s.reason+' · Net %'+fmt(s.net):'Hedef %'+fmt(f?.point.target,100)+' · Stop %'+fmt(f?.point.stop,100)+' · Açık %'+fmt(f?.point.remaining,100)]
  if(p.detailed)lines.push('Tarihsel açılış koşullu · n '+(f?.sample??0)+' · Kapsam '+(f?.confidence??'—')+'/100',
   'Net beklenti %'+fmt(f?.point.netPercent)+' · Hedef medyanı '+(f?.median??'—')+' seans',o.analysis?.explanation??'Günlük veri yetersiz',...c.reasons.slice(0,2))
  if(kind==='PROBABILITY')lines.push('Açık kalan örneklerde kalan hedef olasılığı %'+fmt(conditional(row),100))
  alerts.enqueue(row.id+'/'+kind+'/'+at,telegram?.target()??null,clock(),{text:lines.join('\n').slice(0,930)+'\nSanal takip. Otomatik emir verilmez.',image:p.pictures?image:undefined})
 }
 function slot(symbol:string,day:string,at:string,n:number){
  const sessions:ReportCandle[][]=[]
  for(let d=day;d&&sessions.length<=n;d=adjacentSession(d,-1)?.date??''){
   const bars=(candles([symbol],d)[symbol]??[]).filter(b=>b.observedAt<=at&&b.closedAt<=at)
   if(!bars.length||Date.parse(bars[0].start)!==Date.parse(sessionFor(d)!.openAt)||bars.some((b,i)=>i&&b.start!==bars[i-1].closedAt))return null
   sessions.unshift(bars)
  }
  return sameSlotVolume(sessions,n)
 }
 function capture(day:string,c:MonitorCandidate,p:Preferences){
  const id=c.decision_id??c.signal_id??day+'/'+c.symbol+'/'+c.publishedAt
  if(db.prepare('SELECT 1 FROM research_predictions WHERE id=?').get(id))return
  const prev=adjacentSession(day,-1)?.date??'',retrospective=c.publishedAt<start||!c.decision_id
  const bars=history(db,c.symbol,prev,retrospective?undefined:c.publishedAt)
  if(retrospective&&!bars.length)return
  const t=bars.at(-1)?.date===prev?technical(bars,p):null,f=forecast(c,bars,t,p)
  const original={candidate:c,created:now(),retrospective,settings:p,analysis:t,forecast:f,slot:slot(c.symbol,day,c.publishedAt,p.volumePeriod)}
  const state=initialState(),image=bars.length?JSON.stringify(chart(c,bars,t,p,f)):undefined
  store.transaction(()=>{
   if(db.prepare('INSERT OR IGNORE INTO research_predictions VALUES(?,?,?,?,?,?,NULL)').run(id,day,c.symbol,JSON.stringify(original),JSON.stringify(state),image??null).changes)
    emit({id,day,symbol:c.symbol,original,state,hasFinal:false},'NEW',c.publishedAt,image)
  })
  return true
 }
 function update(row:Prediction,kind?:string){
  const {original:o,symbol,id}=row,c=o.candidate,p=o.settings,s=row.state,done=terminal.includes(s.status)
  let image:string|undefined
  if(done){
   s.resultObservedAt ??= now()
   const raw=db.prepare('SELECT chart FROM research_predictions WHERE id=?').get(id)?.chart
   if(raw){
    const panel=parse(raw),end=localDay(Date.parse(s.exitAt??now()))
    const more=history(db,symbol,end).filter(b=>b.date>=row.day&&b.date<end)
    const intraday=(candles([symbol],end)[symbol]??[]).filter(b=>Date.parse(b.closedAt)<=Date.parse(s.exitAt??now()))
    if(intraday.length)more.push({date:end,open:intraday[0].open,close:intraday.at(-1)!.close,high:Math.max(...intraday.map(b=>b.high)),low:Math.min(...intraday.map(b=>b.low)),volume:intraday.reduce((a,b)=>a+(b.volume??0),0)})
    image=JSON.stringify(chart(c,[...(panel.sourceBars??panel.bars),...more],o.analysis,{...p,trends:false,arrow:false},o.forecast,labels[s.status]+' · '+end+' · Çıkış '+fmt(s.exit)+' · Net %'+fmt(s.net)))
   }
  }
  db.prepare('UPDATE research_predictions SET state=?,finalChart=coalesce(finalChart,?) WHERE id=?').run(JSON.stringify(s),image??null,id)
  if(kind)emit(row,kind,s.exitAt??s.entryAt??now(),image)
 }
 function conditional(row:Prediction){
  const f=row.original.forecast.plan,s=row.state
  if(!f||s.sessions<2||!f.point.target)return null
  const survived=f.points.find(x=>x.day===s.sessions-1)
  if(!survived?.remaining||survived.target==null)return null
  return Math.max(0,Math.min(1,(f.point.target-survived.target)/survived.remaining))
 }
 function follow(row:Prediction){
  const {original:o,symbol}=row
  for(let d=localDay(Date.parse(row.state.through??o.candidate.publishedAt)- (row.state.through?1:0));d&&d<=today();d=adjacentSession(d,1)?.date??''){
   const bars=candles([symbol],d)[symbol]??[]
   const price=db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=?').get(symbol,d)
   const close=price?parse(price.value).close:undefined
   for(const b of bars){
    if(Date.parse(b.observedAt)>clock()||Date.parse(b.closedAt)>clock())continue
    const before=row.state,s=advance(before,o.candidate,o.settings,o.forecast.followSessions,b,close)
    if(s===before)continue
    row.state=s
    if(!before.entry&&s.entry)emit({...row,state:{...initialState(),status:'ACTIVE',entry:s.entry,entryAt:s.entryAt,price:s.entry}},'ENTRY',s.entryAt!)
    if(terminal.includes(s.status)){update(row,s.status);return}
    if(s.status==='DATA'){update(row);return}
   }
  }
  update(row)
  const s=row.state,p=alerts.config()
  if(s.status==='ACTIVE'&&s.price&&s.through&&p.reminders){
   const near=Math.min(...[o.candidate.stop,o.candidate.target].map(v=>Math.abs(v/s.price!-1)*100))<=p.nearPercent
   const prev=db.prepare("SELECT max(at) at FROM research_events WHERE id=? AND kind IN ('UPDATE','NEAR','PROBABILITY','ENTRY')").get(row.id)
   const after=conditional(row),before=o.forecast.plan?.point.target
   const drift=after!=null&&before!=null&&Math.abs(after-before)*100>=p.probabilityChange
   if(Date.parse(s.through)-Date.parse(String(prev?.at))>=p.reminderHours*3600000)
    emit(row,near?'NEAR':drift?'PROBABILITY':'UPDATE',s.through)
  }
 }
 function track(force=false){
  const p=alerts.config()
  if(!p.track)return
  const active=read().filter(r=>!terminal.includes(r.state.status))
  if(force||clock()>=nextTrack){
   for(const row of active)store.transaction(()=>follow(row))
   nextTrack=clock()+p.reviewMinutes*60000
  }
  const running=read().filter(r=>!terminal.includes(r.state.status))
  const symbols=new Set(running.map(r=>r.symbol))
  let available=p.capacity-running.length
  for(const r of db.prepare('SELECT day FROM scan_books WHERE day>=? ORDER BY day DESC').all(localDay(Date.parse(start)))){
   const book=store.book(String(r.day))
   if(!book)continue
   for(const {candidate:c} of Object.values(book.tracked)){
    if(available<=0)return
    if(!p.repeat&&symbols.has(c.symbol))continue
    if(capture(book.date,c,p)){available--;symbols.add(c.symbol)}
   }
  }
 }
 function activeSymbols(){
  return db.prepare("SELECT DISTINCT symbol FROM research_predictions WHERE json_extract(state,'$.status') IN ('ACTIVE','DATA','WAITING')").all().map(r=>String(r.symbol))
 }
 async function refresh(){
  const day=today(),session=sessionFor(day),p=alerts.config()
  await limits.tick(day)
  const through=session&&clock()>=Date.parse(session.closeAt)+20*60000?day:adjacentSession(day,-1)?.date
  if(!through)return
  freezePreopen(day)
  if(monitor.busy())return
  const book=store.book()
  if(!universe.length||clock()-catalogAt>6*3600000){
   const feed=await source.connect(controller.signal)
   universe=await feed.symbols(controller.signal);catalogAt=clock()
  }
  const fingerprint=through+JSON.stringify(p)+catalogAt
  if(key!==fingerprint){
   key=fingerprint;offset=0;retry.clear()
   scans=universe.map(s=>({...s,momentum:null,analysis:null,group:groupOf(s.symbol,day),fundamental:null,
    result:'UNAVAILABLE',reason:'Günlük veri sırası bekleniyor',slot:null,asOf:null}))
  }
  const catalog=[...new Set([...activeSymbols(),...Object.keys(book?.tracked??{}),...universe.map(x=>x.symbol)])]
  const select=db.prepare('SELECT max(day) AS last,count(*) AS n FROM research_prices WHERE symbol=? AND day<=?')
  const needs=catalog.filter(s=>(retry.get(s)??0)<=clock()).map(symbol=>{const row=select.get(symbol,through);return {symbol,n:Number(row?.n??0),last:row?.last}})
    .filter(r=>Number(r.n)<260||r.last!==through)
  const first=needs[0]
  const changed=new Set<string>()
  if(first&&clock()>=nextFetch){
   const full=Number(first.n)<260
   const symbols=needs.filter(r=>(Number(r.n)<260)===full).slice(0,16).map(r=>r.symbol)
   nextFetch=clock()+12000
   for(const s of symbols)retry.set(s,clock()+1800000)
   const feed=await source.connect(controller.signal)
   const rows=await feed.daily(symbols,through,full?260:5,controller.signal)
   controller.signal.throwIfAborted()
   store.transaction(()=>cache(db,rows,now()))
   for(const [s,bars] of rows){changed.add(s);if(bars.at(-1)?.date===through)retry.set(s,clock()+6*3600000)}
  }
  const evals=new Map(book?.evaluations.map(e=>[e.symbol,e]))
  const results=new Map(scans.map(s=>[s.symbol,s]))
  const batch=universe.filter((item,i)=>changed.has(item.symbol)||(i>=offset&&i<offset+48))
  offset=offset+48>=universe.length?0:offset+48
  const limitDay=session?day:through, tape=candles(batch.map(s=>s.symbol),limitDay)
  const dailyMark=db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=?')
  for(const item of batch){
   const s=item.symbol,e=evals.get(s),old=results.get(s)
   const bars=old?.asOf===through&&!changed.has(s)?null:history(db,s,through)
   const t=bars?(bars.at(-1)?.date===through?technical(bars,p):null):old?.analysis??null
   const close=dailyMark.get(s,limitDay)
   const ticks=close?[parse(close.value)]:tape[s]??[]
   const limit=limits.view(limitDay,s,ticks)
   results.set(s,{...item,limit,momentum:bars?(t&&bars.length>=21?(t.price/bars.at(-21)!.close-1)*100:null):old?.momentum??null,analysis:t,group:groupOf(s,day),fundamental:e?.fundamentalScore??null,result:e?.result??'UNAVAILABLE',reason:e?.reason??'Tarama kaydı yok',
    slot:session&&clock()>Date.parse(session.openAt)&&clock()<Date.parse(session.closeAt)+20*60000?slot(s,day,now(),p.volumePeriod):null,asOf:bars?bars.at(-1)?.date??null:old?.asOf??null})
  }
  scans=[...results.values()];asOf=through
  if(!offset&&through===day&&store.journal.snapshot(day)&&scans.length&&scans.filter(s=>s.analysis).length>=universe.length*.9)
   db.prepare('INSERT OR IGNORE INTO research_ranks VALUES(?,?,?)').run(day,now(),JSON.stringify(currentRanks()))
 }
 let rankedDay='',scores=new Map<string,number>()
 function currentRanks(){
  if(asOf&&rankedDay!==asOf){
   const snapshot=store.journal.snapshot(asOf)
   if(snapshot){scores=new Map(analyzeMarket(snapshot,[],true).ranking.rows.map(r=>[r.symbol,r.rank]));rankedDay=asOf}
   else scores.clear()
  }
  return rank(scans,scores)
 }
 function freezePreopen(day:string){
  const session=sessionFor(day),at=now()
  if(!session||at>session.preOpenAt||db.prepare('SELECT 1 FROM research_preopen WHERE day=?').get(day))return
  const prior=adjacentSession(day,-1)?.date??'',snapshot=store.journal.snapshot(prior)
  if(!snapshot||snapshot.checked<snapshot.universe.length||snapshot.observedAt>at)return
  const ranking=analyzeMarket(snapshot,[],true).ranking
  db.prepare('INSERT OR IGNORE INTO research_preopen VALUES(?,?,?)').run(day,at,JSON.stringify(ranking))
 }
 function report(day:string){
  const rows=read(day),prior=adjacentSession(day,-1)?.date??''
  const old=db.prepare('SELECT observed,value FROM research_ranks WHERE day=? AND observed<?').get(prior,sessionFor(day)?.preOpenAt??'')
  const frozen=db.prepare('SELECT observed,value FROM research_preopen WHERE day=?').get(day)
  const previous=store.journal.snapshot(prior)
  const exact=previous&&previous.observedAt<(sessionFor(day)?.preOpenAt??'')?analyzeMarket(previous,[],true).ranking:null
  return {asOf,previousS19:frozen?parse(frozen.value):exact,previousRanks:old?parse(old.value):null,rankObserved:frozen?.observed??old?.observed??(exact?previous?.observedAt??null:null),postExit:afterExit(db,rows,day),experiments:experiments(rows),forward:forward(db,day),statistics:statistics(rows),predictions:rows.filter(r=>r.day===day),priceLimits:scans.flatMap(s=>s.limit?.day===day?[{symbol:s.symbol,...s.limit}]:[]),rankings:asOf<=day?currentRanks():[]}
 }
 function view(symbol?:string,archive=false){
  const rows=read().filter(r=>!symbol||r.symbol===symbol)
  const legacy=archive?store.journal.signals(today(),true):[]
  return {legacy,asOf,last,error,total:universe.length,settings:alerts.config(),delivery:alerts.status(),connected:!!telegram?.target(),scans:archive?[]:scans.filter(s=>!symbol||s.symbol===symbol),
   predictions:rows,postExit:afterExit(db,rows,today()),events:db.prepare('SELECT id,kind,at,value FROM research_events ORDER BY at DESC LIMIT 300').all().filter(e=>rows.some(r=>r.id===e.id)),
   statistics:statistics(rows),experiments:symbol||archive?null:experiments(rows),rankings:archive?[]:currentRanks().filter(r=>!symbol||r.symbol===symbol),forward:symbol||archive?[]:forward(db,today())}
 }
 let running:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined
 const tick=()=>running??=(async()=>{
  track()
  await refresh()
  last=now();error=''
 })().catch(e=>{error='Araştırma güncellenemedi · '+(e?.code??e?.name??'veri kaynağı')}).finally(()=>{running=undefined;if(auto&&!controller.signal.aborted)timer=setTimeout(tick,error?60000:12000)})
 if(auto)timer=setTimeout(tick,2000)
 return {view,report,tick,track,activeSymbols,alerts,telegram,now,clock,
  memory(){return {asOf:now(),rows:store.journal.memory(today(),now())}},chart(id:string,final:boolean){return db.prepare('SELECT '+(final?'finalChart':'chart')+' AS data FROM research_predictions WHERE id=?').get(id)?.data},
 cancel(id:string){const row=read().find(r=>r.id===id);if(!row||terminal.includes(row.state.status))throw Error()
 row.state={...row.state,status:'CANCELLED',exitAt:now(),reason:'Kullanıcı takibi sonlandırdı'};store.transaction(()=>update(row,'CANCELLED'))},
 async stop(){controller.abort();clearTimeout(timer);await running}}
}
