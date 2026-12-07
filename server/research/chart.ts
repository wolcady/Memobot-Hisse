import type {DailyBar} from '../monitor/source.ts'
import type {MonitorCandidate} from '../../shared/monitor.ts'
import type {Preferences} from '../../shared/research.ts'
import {ema} from '../strategy/indicators.ts'
import type {Technical} from './technical.ts'
import type {forecast} from './model.ts'
import {sessionEnd} from './model.ts'
import {atr} from '../strategy/indicators.ts'
import {localDay,monday} from '../bist/calendar.ts'
export const fmt=(x:number|null|undefined,k=1)=>x==null?'—':(x*k).toFixed(2)
export function chart(c:MonitorCandidate,all:DailyBar[],t:Technical|null,p:Preferences,f:ReturnType<typeof forecast>,result=''){
 const grouped=new Map<string,DailyBar>()
 if(p.chartFrame==='1W')for(const b of all){
  const key=monday(b.date),first=grouped.get(key)
  grouped.set(key,first?{date:b.date,open:first.open,high:Math.max(first.high,b.high),low:Math.min(first.low,b.low),
   close:b.close,volume:first.volume==null||b.volume==null?null:first.volume+b.volume}:{...b})
 }
 const series=grouped.size?[...grouped.values()]:all
 const bars=series.slice(-p.chartBars),lines:Record<string,(number|null)[]>={}
 const fixed=(label:string,x:number|null|undefined)=>{if(x!=null)lines[label]=bars.map(()=>x)}
 for(const n of p.averages.split(',').map(Number))lines['EMA '+n]=ema(series,n).slice(-bars.length)
 if(p.levels){fixed('Destek',t?.support);fixed('Direnç',t?.resistance)}
 if(p.yearly&&all.length>=252){fixed('252 gün alt',Math.min(...all.slice(-252).map(b=>b.low)));fixed('252 gün üst',Math.max(...all.slice(-252).map(b=>b.high)))}
 if(p.band&&bars.length){
  const center=ema(series,20),range=atr(series,14)
  for(const sign of [1,-1])lines['Trend bandı '+(sign>0?'üst':'alt')]=series.map((_,i)=>center[i]!=null&&range[i]!=null?center[i]!+sign*range[i]!:null).slice(-bars.length)
 }
 if(p.trends&&p.chartFrame!=='1W')for(const [label,line] of [['Üst trend',t?.upper],['Alt trend',t?.lower]] as const)
  if(line)lines[label]=bars.map((b,i)=>b.date<line.start?null:line.price-(bars.length-1-i)*line.slope)
 if(p.valueBands&&t?.center&&t.deviation){fixed(p.valueMethod,t.center);fixed('Değer alt',t.center-p.deviation*t.deviation);fixed('Değer üst',t.center+p.deviation*t.deviation)}
 if(p.patterns)fixed('Formasyon',t?.setup?.level)
 const signalDay=localDay(Date.parse(c.publishedAt)),plan=f.plan
 const notes=['Hacim  '+fmt(t?.v)+'×  ·  '+(t?.volumeClass??'—'),'Oynaklık  '+fmt(t?.volatility)+'×  ·  ATR '+fmt(t?.atr),
  result||'Koşullu senaryo   ·   Kesikli ok fiyat garantisi vermez.',
  'Hedef / stop / açık olasılığı (%)   '+[plan?.point.target,plan?.point.stop,plan?.point.remaining].map(x=>fmt(x,100)).join('   /   '),
  'R/R '+fmt(plan?.rr)+'   ·   Net beklenti %'+fmt(plan?.point.netPercent)+'   ·   Örnek '+(plan?.sample??0),
  'Takip '+f.followSessions+' seans   ·   Hedefe koşullu medyan '+(plan?.median??'—')+' seans   ·   Kapsam '+(plan?.confidence??'—')+'/100',
  (t?.regime??'')+'   '+(p.patterns?t?.setup?.name??'':'')+'   '+(t?.zone??''),
  ...c.reasons.slice(0,2),'Yalnızca araştırma ve sanal takip. İşlem emri verilmez.']
 return {symbol:c.symbol,subtitle:signalDay+'   ·   '+p.chartFrame+'   ·   '+(c.primaryStrategy?.strategy_id??'Strateji kaydı yok')+'   ·   '+(result||'İlk plan'),bars,settings:p,sourceBars:all.slice(-520),
  entry:c.entry,target:c.target,stop:c.stop,signalDay,due:sessionEnd(signalDay,f.followSessions)??'',lines,notes:p.panel?notes:[notes[2]],gauges:p.panel?[t?.v,t?.volatility]:[]}
}
