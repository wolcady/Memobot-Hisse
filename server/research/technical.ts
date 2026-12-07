import type { AnalysisBar as Bar } from '../../shared/daily-analysis.ts'
import type { Preferences } from '../../shared/research.ts'
import { atr,ema,mean,rsi } from '../strategy/indicators.ts'

export const average=(values:number[])=>values.length ? mean(values) : null
export const quantile=(values:number[],q:number)=>{
  if (!values.length) return null
  const sorted=[...values].sort((a,b)=>a-b),pos=(sorted.length-1)*q,i=Math.floor(pos)
  return sorted[i]+(sorted[Math.ceil(pos)]-sorted[i])*(pos-i)
}
const sd=(values:number[])=>Math.sqrt(mean(values.map(v=>v*v))-mean(values)**2 || 0)
const ratio=(a:number|null,b:number|null)=>a!=null && b!=null && b>0 ? a/b : null
const percentile=(v:number,values:number[])=>values.filter(x=>x<=v).length/values.length*100
function relative(value:number|null,values:(number|null)[],period:number) {
  const prior=values.slice(-period)
  return prior.length===period && prior.every(v=>v!=null) ? ratio(value,mean(prior as number[])) : null
}
export function sameSlotVolume(sessions:{start:string;volume:number|null}[][],period:number) {
  const today=sessions.at(-1)
  if (!today?.length) return null
  const times=today.map(row=>row.start.slice(11,16))
  const total=(bars:typeof today)=>{
    const prefix=bars.slice(0,times.length)
    return prefix.length===times.length && prefix.every((row,i)=>row.start.slice(11,16)===times[i] && row.volume!=null)
      ? prefix.reduce((sum,row)=>sum+row.volume!,0) : null
  }
  return relative(total(today),sessions.slice(0,-1).map(total),period)
}
function pivots(bars:Bar[],width:number,side:'high'|'low') {
  return bars.flatMap((bar,i)=>{
    if (i<width || i+width>=bars.length) return []
    const segment=bars.slice(i-width,i+width+1).map(b=>b[side])
    const extreme=side==='high'?Math.max(...segment):Math.min(...segment)
    return bar[side]===extreme && segment.indexOf(extreme)===width ?
      [{i,price:extreme,confirmedAt:bars[i+width].date}] : []
  })
}
function line(points:ReturnType<typeof pivots>,bars:Bar[],atrValue:number,upper:boolean) {
  if (points.length<2) return null
  const a=points.at(-2)!,b=points.at(-1)!,slope=(b.price-a.price)/(b.i-a.i)
  const at=(i:number)=>b.price+(i-b.i)*slope
  const last=bars.at(-1)!,price=at(bars.length-1),sign=upper?1:-1
  const broken=sign*(last.close-price)>0
  return {start:bars[a.i].date,confirmedAt:b.confirmedAt,price,slope,angle:Math.atan(slope/atrValue)*180/Math.PI,
    distancePercent:(last.close/price-1)*100,contacts:points.filter(p=>Math.abs(p.price-at(p.i))<=atrValue*.25).length,
    broken,retest:broken && sign*(bars.at(-2)!.close-at(bars.length-2))>0 && Math.abs((upper?last.low:last.high)-price)<atrValue*.4}
}
function pattern(bars:Bar[],width:number,vol:number|null,risk:number) {
  const highs=pivots(bars,width,'high'),lows=pivots(bars,width,'low')
  const upper=line(highs,bars,risk,true),lower=line(lows,bars,risk,false),last=bars.at(-1)!
  if (!upper || !lower || upper.price<=lower.price) return {upper,lower,setup:null}
  const u=upper.slope/risk,d=lower.slope/risk,flat=(v:number)=>Math.abs(v)<.04
  const similar=(a:number,b:number)=>Math.abs(a-b)<risk*.55
  const shoulder=(p:typeof highs,sign:number)=>p.length>=3 && similar(p.at(-3)!.price,p.at(-1)!.price) &&
    sign*(p.at(-2)!.price-p.at(-1)!.price)>risk
  let name=''; let direction=0
  const triples=(points:typeof highs)=>points.length>=3 && points.slice(-3).every(p=>similar(p.price,points.at(-1)!.price))
  const impulse=(bars.at(-10)!.close-bars.at(-20)!.close)/risk
  const cup=highs.length>=2 && similar(highs.at(-2)!.price,highs.at(-1)!.price) &&
    highs.at(-1)!.i-highs.at(-2)!.i>=12 && lows.some(p=>p.i>highs.at(-2)!.i && p.i<highs.at(-1)!.i && p.price<upper.price-3*risk) &&
    lows.at(-1)!.i>highs.at(-1)!.i && lows.at(-1)!.price>upper.price-2*risk
  if (last.high>upper.price && last.close<upper.price && last.close<last.open) {name='Başarısız kırılım';direction=-1}
  else if (shoulder(highs,1)) {name='Omuz baş omuz';direction=-1}
  else if (shoulder(lows,-1)) {name='Ters omuz baş omuz';direction=1}
  else if (cup) {name='Fincan kulp';direction=1}
  else if (triples(lows)) {name='Üçlü dip';direction=1}
  else if (triples(highs)) {name='Üçlü tepe';direction=-1}
  else if (flat(u)&&flat(d)) name='Dikdörtgen'
  else if (flat(u)&&d>0) {name='Yükselen üçgen';direction=1}
  else if (flat(d)&&u<0) {name='Alçalan üçgen';direction=-1}
  else if (u<0&&d>0) name=Math.abs(impulse)>3?'Flama':'Simetrik üçgen'
  else if (Math.abs(u-d)<.05 && Math.abs(impulse)>3 && impulse*u<0) {name='Bayrak';direction=Math.sign(impulse)}
  else if (similar(lows.at(-2)!.price,lows.at(-1)!.price)) {name='Çift dip';direction=1}
  else if (similar(highs.at(-2)!.price,highs.at(-1)!.price)) {name='Çift tepe';direction=-1}
  else if (u<d && u>0) {name='Yükselen kama';direction=-1}
  else if (u<d && d<0) {name='Alçalan kama';direction=1}
  else if (Math.abs(u-d)<.05) name=u>0?'Yükselen kanal':'Düşen kanal'
  else if (upper.price-lower.price<2*risk) name='Sıkışma'
  if (!name) return {upper,lower,setup:null}
  if (!direction) direction=upper.broken?1:lower.broken?-1:0
  const confirmed=direction===1?upper.broken:direction===-1?lower.broken:false
  const level=direction===1?upper.price:direction===-1?lower.price:null
  const supported=vol==null?null:vol>=1.2
  const start=[upper.start,lower.start].sort()[0]
  return {upper,lower,setup:{name,direction,start,duration:bars.filter(b=>b.date>=start).length,level,confirmed,supported,
    invalidation:direction===1?lower.price:direction===-1?upper.price:null,
    target:level==null?null:level+direction*(upper.price-lower.price),quality:40+(confirmed?35:0)+(supported?25:0),historicalSuccess:null}}
}
export function technical(bars:Bar[],p:Preferences) {
  if (bars.length<Math.max(25,p.volatilityPeriod+2,p.divergencePeriod+2)) return null
  const last=bars.at(-1)!,prev=bars.at(-2)!,prior=bars.slice(0,-1),price=last.close
  const volumes=prior.map(b=>b.volume),v=relative(last.volume,volumes,p.volumePeriod)
  const ranges=bars.map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-(bars[i-1]?.close??b.open)),Math.abs(b.low-(bars[i-1]?.close??b.open))))
  const tr=ranges.at(-1)!,risk=atr(bars,14).at(-1)!
  if (!(risk>0)) return null
  const refs=ranges.slice(-1-p.volatilityPeriod,-1),volatility=ratio(tr,mean(refs))
  const window=bars.slice(-p.volumePeriod),baseVolumes=volumes.slice(-p.volumePeriod).filter((x):x is number=>x!=null)
  const valid=baseVolumes.length===p.volumePeriod && last.volume!=null
  const weights=window.map(b=>p.valueMethod==='VWMA'?b.volume:1)
  const total=weights.reduce<number>((s,w)=>s+(w??0),0)
  const weighted=(fn:(b:Bar)=>number)=>window.reduce((s,b,i)=>s+fn(b)*(weights[i]??0),0)/total
  const center=window.length===p.volumePeriod && total>0 && weights.every(w=>w!=null)?weighted(b=>b.close):null
  const deviation=center==null?null:Math.sqrt(weighted(b=>(b.close-center)**2))
  const z=center!=null && deviation ? (price-center)/deviation : null
  const ema20=ema(bars,20).at(-1)??null,ema50=ema(bars,50).at(-1)??null
  const trend=ema20==null||ema50==null?'Bilinmiyor':ema20>ema50?'Yukarı':ema20<ema50?'Aşağı':'Yatay'
  const shape=pattern(bars.slice(-Math.max(20,p.patternPeriod)),p.pivotWidth,v,risk)
  const recent=prior.slice(-20),support=Math.min(...recent.map(b=>b.low)),resistance=Math.max(...recent.map(b=>b.high))
  const up=price>prev.close,down=price<prev.close,weak=v!=null&&v<.8,strong=v!=null&&v>=1.2
  const tight=volatility!=null&&volatility<.75,wide=volatility!=null&&volatility>1.35
  const location=(price-last.low)/(last.high-last.low||1)
  const divergenceBars=bars.slice(-p.divergencePeriod-1)
  const flow=divergenceBars.every(b=>b.volume!=null)?divergenceBars.reduce((a,b,i)=>{
    const direction=Math.sign(b.close-(divergenceBars[i-1]?.close??b.open))
    const money=b.volume!*(2*b.close-b.low-b.high)/(b.high-b.low||1)
    a.obv+=direction*b.volume!
    a.ad+=money
    a.volume+=b.volume!
    if (direction>0) a.positive+=b.volume!*(b.high+b.low+b.close)/3
    if (direction<0) a.negative+=b.volume!*(b.high+b.low+b.close)/3
    return a
  },{obv:0,ad:0,volume:0,positive:0,negative:0}):null
  const first=divergenceBars[0],move=Math.sign(price-first.close)
  const weaker=valid && last.volume!<(first.volume??0)
  const contrary=flow && move!==0 ? [weaker,move*flow.obv<0,move*flow.ad<0,move*(flow.positive-flow.negative)<0].filter(Boolean).length : 0
  const divergence=contrary>=2?(move>0?'Negatif':'Pozitif'):flow?'Yok':'Bilinmiyor'
  const drying=25*[down&&weak,tight,last.low>=support,location>.65].filter(Boolean).length
  const exhaustion=25*[up&&weak,location<.35,last.high>resistance&&price<resistance,z!=null&&z>p.deviation].filter(Boolean).length
  const regime=wide&&weak?'Boş hareket':strong&&price>resistance?'Hacim destekli kırılım':
    price>resistance&&weak?'Zayıf kırılım':last.high>resistance&&price<resistance?'Sahte kırılım riski':
    Math.abs(price-prev.close)>2*risk?'Aşırı hareket':strong&&tight?(location>=.5?'Olası birikim':'Olası dağıtım'):
    tight&&weak?'Fiyat sıkışması':tight?'Olası kırılım hazırlığı':strong&&up?'Hacim destekli yükseliş':
    strong&&down?'Hacim destekli düşüş':weak&&up?'Hacimsiz yükseliş':weak&&down?'Hacimsiz düşüş':
    wide?'Volatilite genişlemesi':drying>=50?'Satış baskısında azalma':exhaustion>=50?'Momentum kaybı':'Kararsız piyasa'
  const buy=p.leading && (drying>=75 || (divergence==='Pozitif' && up))
  const sell=p.leading && (exhaustion>=75 || (divergence==='Negatif' && down))
  const signal=buy===sell?'NÖTR':buy?'AL':'SAT'
  const components={trend:trend==='Yukarı'?20:trend==='Aşağı'?-20:0,volume:strong&&up?12:weak&&up?-12:strong&&down?-12:0,
    flow:divergence==='Pozitif'?8:divergence==='Negatif'?-8:0,structure:shape.setup?.confirmed?shape.setup.direction*10:0}
  const score=50+Object.values(components).reduce((a,b)=>a+b,0)
  const volumeClass=v==null?null:['Çok düşük','Düşük','Normal','Güçlü','Çok güçlü','Olağan dışı'][p.volumeBands.split(',').map(Number).filter(x=>v>=x).length]
  const returns=bars.slice(-21).slice(1).map((b,i)=>Math.log(b.close/bars[bars.length-21+i].close))
  const volumeByDirection=(sign:number)=>window.some(b=>b.volume==null)?null:window.filter(b=>Math.sign(b.close-b.open)===sign).reduce((s,b)=>s+b.volume!,0)
  return {historySize:Math.min(320,bars.length),date:last.date,price,change:(price/prev.close-1)*100,v,volumeClass,
    relativeVolumes:Object.fromEntries([5,10,20,50].map(n=>[n,relative(last.volume,volumes,n)])),
    volumePercentile:valid?percentile(last.volume!,baseVolumes):null,volumeZ:valid&&sd(baseVolumes)?(last.volume!-mean(baseVolumes))/sd(baseVolumes):null,
    volumeChange:prev.volume&&last.volume!=null?(last.volume/prev.volume-1)*100:null,upVolume:volumeByDirection(1),downVolume:volumeByDirection(-1),
    turnoverProxy:last.volume==null?null:last.volume*price,volatility,tr,atr:risk,atrPercent:risk/price*100,
    annualVolatility:sd(returns)*Math.sqrt(252)*100,range:last.high-last.low,rangePercentile:percentile(tr,refs),
    rangeChange:ratio(tr,ranges.at(-2)!),ema20,ema50,rsi:rsi(bars,14).at(-1)??null,trend,regime,support,resistance,
    center,z,deviation,valueMethod:p.valueMethod,centerGap:center?(price/center-1)*100:null,
    zone:z==null?null:z < -p.deviation?'Çok düşük':z < -1?'Düşük':z<=1?'Makul':z<=p.deviation?'Yüksek':'Çok yüksek',
    divergence,divergenceStrength:flow?contrary*25:null,obvChange:flow?.obv??null,adChange:flow?.ad??null,
    cmf:flow?.volume?flow.ad/flow.volume:null,mfi:flow?ratio(100*flow.positive,flow.positive+flow.negative):null,
    drying,exhaustion,signal,signalAge:signal==='NÖTR'?null:0,score,components,...shape,
    explanation:regime+'. Trend '+trend.toLocaleLowerCase('tr')+'. '+(v==null?'Hacim kapsamı eksik.':'Göreli hacim '+v.toFixed(2)+'×.')+
      ' '+(shape.setup?.name??'Teyitli desen bulunamadı')+'. İzlenen destek '+support.toFixed(2)+' TL.'}
}
export type Technical=NonNullable<ReturnType<typeof technical>>
