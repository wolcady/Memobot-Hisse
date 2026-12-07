import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {PageHeader} from '../components/ui'
import {useWorkspace} from '../workspace'
import {defaults,researchPath} from '../../shared/research'
import {signalStatusLabels} from '../../shared/signal-journal'
import type {SignalJournalRow} from '../../shared/signal-journal'
import type {MonitorCandidate} from '../../shared/monitor'
import type {Preferences} from '../../shared/research'
import type {startResearch,Prediction,Scan} from '../../server/research/runtime'
import './research.css'

type Data=ReturnType<ReturnType<typeof startResearch>['view']>
type Cell=string|number|null|undefined
type Row=Record<string,Cell>
const f=(v:Cell,k=1)=>v==null?'—':typeof v==='number'?(v*k).toLocaleString('tr-TR',{maximumFractionDigits:3}):v
const pct=(v?:number|null)=>v==null?'—':'%'+f(v,100)
const when=(v:unknown)=>v?new Date(typeof v==='number'?v:String(v)).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'}):'—'
const labels:Record<string,string>={NEW:'Seçildi',WAITING:'Giriş bekliyor',ACTIVE:'Aktif',DATA:'Veri bekliyor',ENTRY:'Giriş',TARGET:'Hedef',STOP:'Stop',TIMEOUT:'Süre doldu',NO_ENTRY:'Giriş olmadı',AMBIGUOUS:'Sıra belirsiz',CANCELLED:'İptal',MATCH:'Aday',REJECTED:'Elendi',UNAVAILABLE:'Eksik',SENT:'Gönderildi',FAILED:'Hata',QUEUED:'Sırada',RETRY:'Tekrar denenecek',UNCERTAIN:'Teslim belirsiz',CONNECTED:'Bağlandı',FILTERED:'Filtrelendi',DISABLED:'Kapalı'}
const active=(r:Prediction)=>['WAITING','ACTIVE','DATA'].includes(r.state.status)
const titles={scan:'Gelişmiş Hisse Tarama',track:'Seçilmiş Hisse Takibi',archive:'Hisse Tahmin Arşivi',stats:'Tahmin ve Strateji Performansı'}
async function post(body:unknown){
 const r=await fetch(researchPath,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 if(!r.ok)throw Error((await r.json()).message??'İşlem tamamlanamadı.')
 return r
}
function useData(symbol?:string,archive=false){
 const [data,set]=useState<Data>(),[error,fail]=useState(''),[n,bump]=useState(0)
 useEffect(()=>{const c=new AbortController()
 const load=async()=>{try{const res=await fetch(researchPath+(archive?'?archive=1':symbol?'?symbol='+encodeURIComponent(symbol):''),{signal:c.signal})
 if(!res.ok)throw Error();set(await res.json());fail('')}catch{if(!c.signal.aborted)fail('Araştırma verisi alınamadı. Yeniden denenecek.')}}
 void load();const timer=setInterval(load,60000);return()=>{c.abort();clearInterval(timer)}},[symbol,n,archive])
 return {data,error,reload:()=>bump(x=>x+1)}
}
function Metrics({values}:{values:Row}){return <div className="rx-metrics">{Object.entries(values).map(([k,v])=><div key={k}><small>{k}</small><strong>{f(v)}</strong></div>)}</div>}
function Table({rows,name,initial=9}:{rows:Row[],name:string,initial?:number}){
 const keys=Object.keys(rows[0]??{}),[sort,order]=useState(''),[dir,flip]=useState(1),[limit,more]=useState(60),[error,fail]=useState('')
 const [saved,save]=useState<string[]|null>(()=>{try{return JSON.parse(localStorage.getItem('research/'+name)??'null')}catch{return null}})
 const columns=keys.filter((k,i)=>saved?saved.includes(k):i<initial)
 const ordered=sort?[...rows].sort((a,b)=>{const x=a[sort],y=b[sort];return x==null?y==null?0:1:y==null?-1:dir*(typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'tr'))}):rows
 if(!rows.length)return <p>Bu görünümde henüz kayıt yok.</p>
 async function download(ext:string){
 try{
 const grid=[columns,...ordered.map(r=>columns.map(k=>r[k]??null))]
 const csv=()=>grid.map(row=>row.map(v=>'"'+(typeof v==='string'&&/^[=+@\-\t\r]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"').join(';')).join('\r\n')
 const blob=ext==='csv'?new Blob(['\uFEFF'+csv()],{type:'text/csv'}):await (await post({action:'xlsx',rows:grid})).blob()
 const a=document.createElement('a');a.download=name+'.'+ext;a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);fail('')
 }catch{fail('Dosya oluşturulamadı.')}}
 return <><div className="rx-tools"><b>{rows.length} kayıt</b><button onClick={()=>download('csv')}>CSV</button><button onClick={()=>download('xlsx')}>Excel</button>{error}</div>
 <details><summary>Sütun seçimi</summary><div className="rx-form">{keys.map(k=><label key={k}><input type="checkbox" checked={columns.includes(k)} onChange={()=>{const next=columns.includes(k)?columns.filter(x=>x!==k):[...columns,k];if(next.length){save(next);localStorage.setItem('research/'+name,JSON.stringify(next))}}}/>{k}</label>)}</div></details>
 <div className="rx-scroll"><table><thead><tr>{columns.map(k=><th key={k}><button onClick={()=>{order(k);flip(sort===k?-dir:-1)}}>{k} {sort===k?dir>0?'↑':'↓':''}</button></th>)}</tr></thead>
 <tbody>{ordered.slice(0,limit).map((r,i)=><tr key={i}>{columns.map(k=><td key={k}>{k==='Hisse'?<Link to={'/hisse/'+r[k]}>{r[k]}</Link>:f(r[k])}</td>)}</tr>)}</tbody></table></div>
 {rows.length>limit&&<button onClick={()=>more(limit+60)}>Daha fazla göster</button>}</>
}
function gauge(label:string,v:number|null){return <label>{label} <b>{f(v)}{v!=null?'×':''}</b><meter min={0} max={3} value={v??0}/></label>}
function PriceLimit({s}:{s:Scan}){
 const l=s.limit
 if(!l)return <p>BIST fiyat limiti bekleniyor.</p>
 return <div><Metrics values={{'Resmî tavan':l.upper,'Resmî taban':l.lower,'Baz fiyat':l.reference,'Tavana uzaklık %':l.upperDistance,'Tabana uzaklık %':l.lowerDistance,'Ardışık tavan teması':l.upperStreak===6?'6+':l.upperStreak,'Ardışık taban teması':l.lowerStreak===6?'6+':l.lowerStreak}}/>
 <p>{l.day} · {l.lowerTouch?'Taban teması':l.nearLower?'Tabana yakın':l.upperTouch?'Tavan teması':l.nearUpper?'Tavana yakın':'BIST fiyat limitleri'}
 {l.lowerTouch||l.nearLower?' · Taban ve likidite riski stopun gerçekleşmesini etkileyebilir.':''} <a href={l.url}>BIST Marj Bilgileri</a></p></div>
}
function analysis(s:Scan){
 const t=s.analysis
 if(!t)return <><PriceLimit s={s}/><p>Güncel ve yeterli günlük seri bekleniyor. Son veri {s.asOf??'—'}</p></>
 return <><PriceLimit s={s}/><div className="rx-tools">{gauge('Göreli hacim',t.v)}{gauge('Oynaklık',t.volatility)}{gauge('Aynı saate göre',s.slot)}</div>
 <p>{t.explanation} {s.reason}</p>
 <Metrics values={{'Araştırma puanı':t.score,'Öncü sinyal':t.signal,'Uyumsuzluk':t.divergence,'Satış zayıflığı':t.drying,'Tükenme':t.exhaustion,'Değer bölgesi':t.zone,'Merkez':t.center,'Z puanı':t.z,'Destek':t.support,'Direnç':t.resistance,'ATR':t.atr,'RSI':t.rsi}}/>
 <p>{t.setup?.name??'Formasyon teyidi yok'} · {t.setup?.confirmed?'Teyitli':'İzleme'} · Formasyon hedefi {f(t.setup?.target)} · Grup {s.group??'doğrulanmadı'}</p>
 <details><summary>Sayısal göstergeler ve puan bileşenleri</summary><pre>{JSON.stringify(t,null,2)}</pre></details></>
}
function Plan({row:r,data,reload,allowCancel=true}:{row:Prediction,data:Data,reload:()=>void,allowCancel?:boolean}){
 const [error,fail]=useState(''),[show,set]=useState(false)
 const o=r.original,c=o.candidate,s=r.state,m=o.forecast.plan,price=s.price??c.price
 const url=researchPath+'?image='+encodeURIComponent(r.id)
 return <article className="panel rx-box">
 <div className="rx-tools"><Link to={'/hisse/'+r.symbol}>{r.symbol}</Link><b>{labels[s.status]}</b><span>{when(c.publishedAt)}</span><span>{o.retrospective?'Geçmişten oluşturuldu':'İleriye dönük'} · {c.primaryStrategy?.strategy_id??'Strateji belirsiz'}</span></div>
 <Metrics values={{'Son izlenen ₺':price,'Plan girişi':c.entry,'Sanal giriş':s.entry,'Hedef':c.target,'Stop':c.stop,'Plan R/R':m?.rr,'Hedef olasılığı':pct(m?.point.target),'Stop olasılığı':pct(m?.point.stop),'Sürede açık':pct(m?.point.remaining),'Beklenen net %':m?.point.netPercent,'Kalan seans':Math.max(0,o.forecast.followSessions-s.sessions),'Gerçekleşen net %':s.net}}/>
 <progress aria-label="Stop ve hedef arasında fiyat" max={1} value={Math.max(0,Math.min(1,(price-c.stop)/(c.target-c.stop)))}/>
 <p>Hedefe %{f((c.target/price-1)*100)} · Stopa %{f((c.stop/price-1)*100)} · Son kontrol {when(s.through)} · Bitiş {s.end??'Girişe bağlı'}</p>
 <p>{s.reason||o.analysis?.explanation} {c.reasons.slice(0,2).join(' ')}</p>
 <p>Hedef görülürse medyan {f(m?.median)} seans, %10–90 aralığı {f(m?.low)}–{f(m?.high)}. Örnek {f(m?.sample)} · Kapsam {f(m?.confidence)}/100. {o.forecast.basis}</p>
 <div className="rx-tools">{o.analysis&&<><button onClick={()=>set(!show)}>{show?'Grafiği kapat':'Grafiği göster'}</button><a href={url} download={r.symbol+'-ilk.png'}>İlk grafik ↓</a></>}{r.hasFinal&&<a href={url+'&final=1'} download={r.symbol+'-son.png'}>Son grafik ↓</a>}
 {allowCancel&&active(r)&&<button onClick={async()=>{if(!confirm(r.symbol+' sanal takibi sonlandırılsın mı? Kayıt arşivde kalacak.'))return;try{await post({action:'cancel',id:r.id});reload()}catch{fail('Takip sonlandırılamadı.')}}}>Takibi sonlandır</button>}{error}</div>
 {show&&<div className="rx-pictures"><img src={url} alt={r.symbol+' ilk plan'}/>{r.hasFinal&&<img src={url+'&final=1'} alt="Takip sonucu"/>}</div>}
 <details><summary>Süre, hedef seçenekleri ve olay geçmişi</summary>
 <p>{o.forecast.reliabilityBasis} · Giriş olasılığı ölçülmedi. {o.forecast.version}</p>
 <Table name="vadeler" rows={(m?.points??[]).map(x=>({Seans:x.day,Örnek:x.n,Hedef:pct(x.target),Stop:pct(x.stop),Açık:pct(x.remaining),'Net %':x.netPercent}))}/>
 <Table name="hedefler" rows={o.forecast.alternatives.map(a=>({Kaynak:a.source,Hedef:a.price,'R/R':a.rr,Vade:a.duration,'Net %':a.point.netPercent,Model:a.model}))}/>
 {data.postExit.find(x=>x.id===r.id)?.samples.length ? <Table name="çıkış-sonrası" rows={(data.postExit.find(x=>x.id===r.id)?.samples??[]).map(x=>({Seans:x.n,Gün:x.day,Kapanış:x.close,'Çıkıştan sonra %':x.returnPercent}))}/> : null}
 <p>Deneysel seçenek {o.forecast.shadow?.source??'eşikler karşılanmadı'} · En iyi hareket %{f(s.mfe)} · En kötü hareket %{f(s.mae)} · Çıkış {f(s.exit)}</p>
 {data.events.filter(e=>e.id===r.id).map(e=><p key={String(e.kind)+e.at}>{when(e.at)} · {labels[String(e.kind)]??String(e.kind)}</p>)}
 <details><summary>İlk karar ve model kaydı</summary><pre>{JSON.stringify(o,null,2)}</pre></details></details></article>
}
type CandidateForecastKey=Pick<MonitorCandidate,'decision_id'|'signal_id'|'publishedAt'|'entry'|'target'|'stop'>
function CandidateForecast({row,loaded}:{row?:Prediction,loaded:boolean}){
 const forecast=row?.original.forecast,plan=forecast?.plan
 const estimated=plan?.median!=null
 const unavailable=!loaded?'Tahmin okunuyor':!forecast?'Bu karar için tahmin bekleniyor':plan?.point.target!=null&&plan.point.target<.15
  ?'Hedef olasılığı süre eşiğinin altında'
  :'Süre tahmini için yeterli hedef örneği yok'
 return <div className="rx-candidate-forecast">
  <strong>{estimated?'Hedef tahmini · '+plan.median+' seans':'Hedef süresi · '+unavailable}</strong>
  {estimated&&plan.low!=null&&plan.high!=null&&plan.low!==plan.high&&<small>Hedefe ulaşırsa {plan.low}–{plan.high} seans aralığı</small>}
  {forecast&&<small>Takip vadesi {forecast.followSessions} seans{plan?.point.target!=null?' · Hedef olasılığı '+pct(plan.point.target):''}</small>}
 </div>
}
export function ResearchStock({symbol,compact=false,candidate}:{symbol:string,compact?:boolean,candidate?:CandidateForecastKey}){
 const {data,reload,error}=useData(symbol),s=data?.scans[0]
 if(compact){
  const row=candidate&&data?.predictions.find(({original:{candidate:saved}})=>saved.publishedAt===candidate.publishedAt&&
   saved.entry===candidate.entry&&saved.target===candidate.target&&saved.stop===candidate.stop&&
   (!candidate.decision_id||!saved.decision_id||candidate.decision_id===saved.decision_id)&&
   (!candidate.signal_id||!saved.signal_id||candidate.signal_id===saved.signal_id))
  return <div className="rx-mini"><CandidateForecast row={row||undefined} loaded={!!data||!!error}/><Link to={'/hisse/'+symbol}>Hacim {f(s?.analysis?.v)}× · {s?.analysis?.regime??'Analiz bekleniyor'} · {s?.group??'Grup belirsiz'} →</Link></div>
 }
 return <div className="rx"><section className="panel rx-box"><h2>Hacim, fiyat davranışı ve tahmin</h2>{s?analysis(s):error||'Analiz bekleniyor'}</section>
 {data?.predictions.slice(0,3).map(r=><Plan key={r.id} row={r} data={data} reload={reload}/>)}</div>
}

function PreviousRecommendation({row}:{row:SignalJournalRow}){
 const {candidate:c,trade,outcome}=row
 const entry=trade?.entry??outcome?.modelEntry,exit=trade?.exitPrice
 const result=trade?.returnPercent??outcome?.returnPercent
 return <article className="panel rx-box">
  <div className="rx-tools"><Link to={'/hisse/'+c.symbol}>{c.symbol}</Link><b>{signalStatusLabels[row.status]}</b><span>{when(c.publishedAt)}</span></div>
  <p>{c.name} · {row.primaryStrategy?.strategy_id??(row.legacyStrategyLabels.join(' · ')||'Strateji kaydı yok')}</p>
  <Metrics values={{'Plan girişi':c.entry,'Model girişi':entry,Hedef:c.target,Stop:c.stop,Çıkış:exit,'Model getiri %':result}}/>
  {c.reasons.length>0&&<details><summary>Öneri gerekçesi</summary><ul>{c.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul></details>}
 </article>
}
export function Research({mode}:{mode:keyof typeof titles}){
 const {data:d,error,reload}=useData(undefined,mode==='archive'),{activeWatchlist}=useWorkspace()
 const [q,query]=useState(''),[sector,choose]=useState(''),[index,filter]=useState(''),[regime,reg]=useState(''),[sig,signal]=useState(''),[status,state]=useState(''),[min,minimum]=useState(''),[watch,list]=useState(false),[cards,toggle]=useState(mode!=='scan'),[from,start]=useState(''),[to,end]=useState('')
 if(!d)return <section className="panel rx-box">{error||'Kayıtlar okunuyor…'}</section>
 const match=(s:string)=>s.includes(q.trim().toLocaleUpperCase('en-US'))&&(!watch||activeWatchlist.symbols.includes(s))
 const inDate=(day:string)=>(!from||from<=day)&&(!to||day<=to)
 const scans=d.scans.filter(s=>match(s.symbol)&&(!sector||s.sector===sector)&&(!index||s.indexes.includes(index))&&(!regime||s.analysis?.regime===regime)&&(!sig||s.analysis?.signal===sig)&&(!status||s.result===status)&&(!min||(s.analysis?.v??-1)>=Number(min)))
 const collection=mode==='track'?d.predictions.filter(active):d.predictions
 const predictions=collection.filter(r=>match(r.symbol)&&inDate(r.day)&&(!status||r.state.status===status))
 const previous=d.legacy??[]
 const keyed=new Map(previous.map(r=>[r.signal_id,r]))
 const predictionKey=(r:Prediction)=>r.original.candidate.signal_id??r.day+'/'+r.symbol
 const represented=new Set(collection.map(predictionKey))
 const oldOnly=previous.filter(r=>!represented.has(r.signal_id))
 const archiveCards=[
  ...collection.map(r=>({id:r.id,day:r.day,at:r.original.candidate.publishedAt,symbol:r.symbol,
    status:keyed.get(predictionKey(r))?.status??r.state.status,prediction:r,previous:undefined})),
  ...oldOnly.map(r=>({id:'old/'+r.signal_id,day:r.day,at:r.candidate.publishedAt,symbol:r.candidate.symbol,
    status:r.status,prediction:undefined,previous:r})),
 ].sort((a,b)=>b.at.localeCompare(a.at))
 const visibleCards=archiveCards.filter(r=>match(r.symbol)&&inDate(r.day)&&(!status||r.status===status))
 const invalidDates=!!from&&!!to&&from>to
 const filtersActive=!!(q||from||to||status||watch)
 const clearFilters=()=>{query('');start('');end('');state('');list(false)}
 const opts=(title:string,values:(string|undefined)[],v:string,set:(v:string)=>void)=><select aria-label={title} value={v} onChange={e=>set(e.target.value)}><option value="">{title}</option>{[...new Set(values)].sort().filter(Boolean).map(x=><option key={x} value={x}>{labels[x!]??signalStatusLabels[x as keyof typeof signalStatusLabels]??x}</option>)}</select>
 const ranks=new Map(d.rankings.map(x=>[x.symbol,x])),m=d.statistics.all
 return <div className="page-stack rx"><PageHeader title={titles[mode]} description="Araştırma ve sanal takip. Deneysel puanlar canlı seçim eşiklerini değiştirmez."/>
 <section className="panel rx-box"><div className="rx-tools"><small>Günlük veri {d.asOf||'bekleniyor'} · Son güncelleme {when(d.last)}</small><button onClick={reload}>Yenile</button></div>
 {(error||d.error)&&<p role="alert">{error||d.error}</p>}
 {mode==='scan'&&<Metrics values={{Evren:d.total,'Güncel seri':d.scans.filter(s=>s.analysis).length,'Öncü AL':d.scans.filter(s=>s.analysis?.signal==='AL').length,'Öncü SAT':d.scans.filter(s=>s.analysis?.signal==='SAT').length,'S20 gölge':d.rankings.filter(x=>x.s20).length}}/>}
 {mode!=='stats'&&<><div className="rx-tools"><input aria-label={mode==='archive'?'Arşivde hisse kodu ara':'Hisse ara'} placeholder={mode==='archive'?'Hisse kodu, ör. GARAN':'Hisse ara'} value={q} onChange={e=>query(e.target.value)}/><label><input type="checkbox" checked={watch} onChange={e=>list(e.target.checked)}/> İzleme listem</label>
 {mode==='scan'?<>{opts('Tüm sektörler',d.scans.map(s=>s.sector),sector,choose)}{opts('Tüm endeksler',d.scans.flatMap(s=>s.indexes),index,filter)}
 {opts('Tüm rejimler',d.scans.map(s=>s.analysis?.regime),regime,reg)}{opts('Öncü sinyal',['AL','SAT','NÖTR'],sig,signal)}
 {opts('Tarama kararı',['MATCH','REJECTED','UNAVAILABLE'],status,state)}
 <input type="number" min="0" step=".1" aria-label="En az göreli hacim" placeholder="En az hacim ×" value={min} onChange={e=>minimum(e.target.value)}/></>:<>
 {opts('Tüm durumlar',mode==='archive'?archiveCards.map(r=>r.status):collection.map(r=>r.state.status),status,state)}
 <label>İlk tahmin tarihi <input type="date" max={to||undefined} value={from} onChange={e=>start(e.target.value)}/></label><label>Son tahmin tarihi <input type="date" min={from||undefined} value={to} onChange={e=>end(e.target.value)}/></label></>}
 {mode==='archive'?filtersActive&&<button onClick={clearFilters}>Filtreleri temizle</button>:<button onClick={()=>toggle(!cards)}>{cards?'Tablo görünümü':'Kart görünümü'}</button>}</div>
 {mode==='scan'&&<p>Günlük göstergeler son tamamlanan seansa aittir. Aynı saat sütunu gün içi birikimli hacmi karşılaştırır. Eksik veri çizgiyle gösterilir. Ayrıntı için hisse kodunu aç.</p>}</>}
 {mode==='scan'&&!cards&&<Table name="tarama" rows={scans.map(s=>{const t=s.analysis,r=ranks.get(s.symbol);return {Hisse:s.symbol,Sektör:s.sector,Fiyat:t?.price,'Δ %':t?.change,'Hacim ×':t?.v,'Aynı saat ×':s.slot,'Oynaklık ×':t?.volatility,Öncü:t?.signal,Puan:t?.score,Rejim:t?.regime,Temel:s.fundamental,Grup:s.group,Karar:labels[s.result],Gerekçe:s.reason,S19:r?.s19,S20:r?.s20?'Gölge':null,'Sektör sırası':r?.sectorRank,'Sektör içi':r?.within,Uyumsuzluk:t?.divergence,Formasyon:t?.setup?.name,Değer:t?.zone,Z:t?.z,ATR:t?.atr,RSI:t?.rsi,Tavan:s.limit?.upper,Taban:s.limit?.lower,'Tavana %':s.limit?.upperDistance,'Tabana %':s.limit?.lowerDistance,Destek:t?.support,Direnç:t?.resistance,'Hacim Z':t?.volumeZ,'Hacim yüzdeliği':t?.volumePercentile,'Yıllık oynaklık %':t?.annualVolatility,'Hacim 5':t?.relativeVolumes[5],'Hacim 10':t?.relativeVolumes[10],'Hacim 20':t?.relativeVolumes[20],'Hacim 50':t?.relativeVolumes[50],MFI:t?.mfi,CMF:t?.cmf,OBV:t?.obvChange,Tarih:s.asOf}})}/>}
 {mode==='archive'&&<><p role="status">{invalidDates?'İlk tarih son tarihten sonra olamaz.':visibleCards.length?visibleCards.length+' öneri ve tahmin · En yeni üstte':archiveCards.length?'Bu filtrelere uyan tahmin yok.':'Henüz bir tahmin kaydı yok. Yeni kayıtlar burada otomatik görünür.'}</p></>}
 {mode==='track'&&<><p>{predictions.length} kayıt · {d.settings.track?'Otomatik takip açık':'Takip duraklatıldı'} · Yeni takip kontrol aralığı {d.settings.reviewMinutes} dakika. Bu kayıtlar gerçek portföyden ayrıdır.</p>
 {!cards&&<Table name={mode} rows={predictions.map(r=>({Hisse:r.symbol,Tarih:r.day,Durum:labels[r.state.status],Giriş:r.state.entry,Hedef:r.original.candidate.target,Stop:r.original.candidate.stop,Çıkış:r.state.exit,'Net %':r.state.net,Seans:r.state.sessions,MFE:r.state.mfe,MAE:r.state.mae,Neden:r.state.reason,Kimlik:r.id}))}/>}</>}
 {mode==='stats'&&<><Metrics values={{'Canlı kayıt':m.total,Kapanan:m.closed,'Hedef oranı':pct(m.targets),'Stop oranı':pct(m.stops),'Süre sonu':pct(m.timeouts),'Kârlı oran':pct(m.profitable),'Ort. net %':m.net,'Medyan %':m.median,'Kâr faktörü':m.profitFactor,'MFE %':m.mfe,'MAE %':m.mae,'Süre hatası (seans)':m.absoluteError,Brier:m.brier,'Log kaybı':m.logLoss,'Belirsiz mum':m.ambiguous,'Geriye dönük':d.statistics.reconstructed}}/>
 <p>Kapanış oranlarının paydası hedef, stop veya vade ile sonuçlanan ileriye dönük takiplerdir. Geriye dönük, belirsiz ve girişsiz kayıtlar hariçtir. Olasılığı olan {m.scored} sonuç kalibrasyona girdi.</p>
 {(['strategy','sector','regime','symbol','month'] as const).map((k,i)=><details key={k}><summary>{['Strateji','Sektör','Rejim','Hisse','Ay'][i]} kırılımı</summary><Table name={k} rows={d.statistics[k].map(x=>({Grup:x.name,Toplam:x.total,Kapanan:x.closed,Hedef:pct(x.targets),Stop:pct(x.stops),'Net %':x.net,Brier:x.brier,'Süre hatası':x.absoluteError}))}/></details>)}
 <details><summary>Olasılık kalibrasyonu</summary><Table name="kalibrasyon" rows={m.calibration.map(x=>({Alt:pct(x.from),Adet:x.n,Tahmin:pct(x.predicted),Gerçek:pct(x.actual)}))}/></details>
 {d.experiments&&<details><summary>Tarih sıralı doğrulama</summary><p>{d.experiments.samples} kapanmış örnek, {d.experiments.days} seans, {d.experiments.folds.length} test dilimi. {d.experiments.status==='BLOCKED'?'En az 20 eğitim ve 5 test seansı ile dönem sonundan önce kapanan 30 eğitim örneği bekleniyor.':''}</p><pre>{JSON.stringify(d.experiments,null,2)}</pre></details>}
 <details><summary>Aday ve ret sonrası getiriler</summary><p>İlk değerlendirme günü kapanışından itibaren brüt değişim. Vadesi gelmeyen ve eksik veriler boş kalır.</p><Table name="ileri" rows={d.forward.map(x=>({Hisse:x.symbol,Gün:x.day,Karar:labels[x.result],...Object.fromEntries([1,3,5,10,20].map(n=>[n+' seans %',x.returns[n]])),Neden:x.reason}))}/></details></>}
 </section>
 {mode==='scan'&&cards&&scans.map(s=><details className="panel rx-box" key={s.symbol}><summary>{s.symbol} · {s.sector} · {s.analysis?.regime??'Veri eksik'} · {f(s.analysis?.score)}</summary><Link to={'/hisse/'+s.symbol}>Hisseyi aç</Link>{analysis(s)}</details>)}
 {mode==='archive'&&visibleCards.map(r=>r.prediction?<Plan key={r.id} row={r.prediction} data={d} reload={reload} allowCancel={false}/>:<PreviousRecommendation key={r.id} row={r.previous!}/>)}
 {mode==='track'&&cards&&predictions.map(r=><Plan key={r.id} row={r} data={d} reload={reload}/>)}</div>
}

const names:Record<keyof Preferences,string>={
 enabled:'Telegram bildirimleri',preOpen:'Açılış öncesi',open:'İlk tarama',close:'Kapanış ve hafta',selections:'Yeni seçimler',summaries:'Düzenli özet',emptyScans:'Aday yoksa da özet',pictures:'Grafikli seçim ve sonuç',detailed:'Ayrıntılı metin',entries:'Sanal giriş',targets:'Hedef',stops:'Stop',expirations:'Süre ve belirsiz sonuç',reminders:'Takip hatırlatmaları',nearPercent:'Yakınlık %',reminderHours:'Hatırlatma aralığı (saat)',probabilityChange:'Olasılık değişim eşiği (puan)',track:'Otomatik sanal takip',repeat:'Aynı hissede eşzamanlı takip',capacity:'Aktif takip sınırı',entrySessions:'Giriş süresi (seans)',entryMode:'Sanal giriş yöntemi',maxSessions:'En uzun vade (1–30)',minSample:'En az örnek',minProbability:'Gölge hedef eşiği %',minConfidence:'Gölge kapsam eşiği',minRR:'Gölge en düşük R/R',feeBps:'Tek yön komisyon (baz puan)',slipBps:'Tek yön kayma (baz puan)',reviewMinutes:'Takip kontrolü (dk)',extraSessions:'Ek gözlem (seans)',historyWeight:'Geçmiş etki üst sınırı',volumePeriod:'Hacim ve merkez dönemi',volatilityPeriod:'Oynaklık dönemi',pivotWidth:'Pivot teyit genişliği',divergencePeriod:'Uyumsuzluk dönemi',patternPeriod:'Formasyon dönemi',volumeBands:'Hacim eşikleri (virgülle)',valueMethod:'Merkez yöntemi',deviation:'Sapma katsayısı',leading:'Öncü sinyaller',analogues:'Trend ve ATR benzerleri',chartBars:'Grafik mum sayısı',chartFrame:'Grafik zaman dilimi',averages:'EMA dönemleri (virgülle)',yearly:'252 seans sınırları',levels:'Destek ve direnç',trends:'Trend çizgileri',patterns:'Formasyon',band:'Dinamik trend bandı',zones:'Risk ve ödül bölgeleri',arrow:'Senaryo oku',valueBands:'Değer bantları',panel:'Bilgi paneli'}
export function ResearchSettings(){
 const {data:d,reload,error}=useData(),[draft,set]=useState<Preferences>(),[msg,say]=useState(''),[busy,wait]=useState(false)
 if(!d)return <p>{error||'Bildirim ayarları yükleniyor…'}</p>
 const p=draft??d.settings,h=d.delivery
 async function act(action:string){wait(true);try{const result=await (await post({action,settings:p})).json();say(result.message);if(action==='save')set(undefined);reload()}catch(e){say(String(e))}finally{wait(false)}}
 const keys=Object.keys(names) as (keyof Preferences)[]
 return <section className="panel rx rx-box"><h2>Telegram, tahmin ve takip</h2>
 <Metrics values={{Bağlantı:d.connected?'Tanımlı':'Eksik',Bekleyen:h.pending,'Son erişim':when(h.connected?.at),'Son teslim':when(h.sent?.at),'Son hata':when(h.error?.at)}}/>
 <p>{String(h.error?.detail??'Kayıtlı teslim hatası yok.')} · Bağlantı kontrolü mesaj göndermez. Deneme düğmeleri kayıtlı sohbete gönderir.</p>
 <div className="rx-tools">{['check','text','picture'].map((a,i)=><button key={a} disabled={busy} onClick={()=>act(a)}>{['Bağlantıyı kontrol et','Deneme mesajı gönder','Deneme görseli gönder'][i]}</button>)}</div>
 <details><summary>Teslim geçmişi</summary><Table name="teslim" rows={h.history.map(e=>({Zaman:when(e.at),Durum:labels[String(e.state)]??String(e.state),Açıklama:String(e.detail),Kayıt:String(e.id)}))}/></details>
 <p>Plan ve maliyet değişiklikleri yeni tahminlere uygulanır. Deneysel eşikler canlı kararları değiştirmez.</p>
 {[[0,17],[17,32],[32,40],[40,keys.length]].map(([a,b],i)=><details key={a}><summary>{['Bildirim türleri','Takip, süre ve maliyet','Teknik göstergeler','Grafik görünümü'][i]}</summary>
 <div className="rx-form">{keys.slice(a,b).map(k=>{
 const v=p[k],choices=k==='entryMode'?{BREAKOUT:'Yukarı kırılım',FIRST:'İlk tam mum açılışı',LIMIT:'Limit',PULLBACK:'Geri çekilme limiti',STRATEGY:'Strateji tetik seviyesi'}:k==='chartFrame'?{'1D':'Günlük','1W':'Haftalık'}:k==='valueMethod'?{VWMA:'Hacim ağırlıklı',SMA:'Basit ortalama'}:null
 const change=(x:Cell|boolean)=>set({...p,[k]:x})
 return <label key={k}>{typeof v==='boolean'&&<input type="checkbox" checked={v} onChange={e=>change(e.target.checked)}/>}{names[k]}
 {choices?<select value={String(v)} onChange={e=>change(e.target.value)}>{Object.entries(choices).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>:typeof v!=='boolean'&&<input type={typeof v==='number'?'number':'text'} step="any" value={v} onChange={e=>change(typeof v==='number'?Number(e.target.value):e.target.value)}/>}</label>})}</div></details>)}
 <div className="rx-tools"><button className="button primary" disabled={busy||!draft} onClick={()=>act('save')}>Takip ayarlarını kaydet</button><button onClick={()=>set({...defaults})}>Varsayılanları getir</button><button onClick={()=>set(undefined)}>Vazgeç</button></div>
 <span role="status">{draft?'Kaydedilmemiş değişiklikler. ':''}{msg}</span></section>
}
