import type { AnalysisBar as Bar } from '../../shared/daily-analysis.ts'
import type { MonitorCandidate } from '../../shared/monitor.ts'
import type { Preferences } from '../../shared/research.ts'
import { atr,ema } from '../strategy/indicators.ts'
import { adjacentSession } from '../monitor/calendar.ts'
import { average,quantile } from './technical.ts'
import type { Technical } from './technical.ts'
import { rewardRisk } from './audit.ts'

export const version='first-passage-1'
export const horizons=[1,2,3,5,7,10,15,20,30]
export function sessionEnd(day:string,count:number) {
  let date=day
  for (let i=1;i<count;i++) {
    const next=adjacentSession(date,1)
    if (!next) return null
    date=next.date
  }
  return date
}
export type Observation={days:number;event:'target'|'stop'|'censored';returns:number[]}
export function competing(samples:Observation[],minimum:number,through:number,cost:number) {
  let target=0,stop=0,survival=1
  const points=[]
  const times:{day:number;weight:number}[]=[]
  for (let day=1;day<=30;day++) {
    const risk=samples.filter(row=>row.days>=day)
    const hits=risk.filter(row=>row.days===day && row.event==='target').length
    const losses=risk.filter(row=>row.days===day && row.event==='stop').length
    if (risk.length) {
      const increment=survival*hits/risk.length
      if (increment>0) times.push({day,weight:increment})
      target+=increment
      stop+=survival*losses/risk.length
      survival=Math.max(0,1-target-stop)
    }
    if (!horizons.includes(day) && day!==through) continue
    const n=samples.filter(row=>row.days>=day || row.event!=='censored').length
    const valid=n>=minimum && (risk.length>0 || survival<1e-9)
    const realized=samples.flatMap(row=>{
      const value=row.returns[Math.min(day,row.days)-1]
      return value!=null && (row.days>=day || row.event!=='censored')?[value-cost]:[]
    })
    points.push({day,n,atRisk:risk.length,target:valid?target:null,stop:valid?stop:null,
      remaining:valid?survival:null,netPercent:valid?average(realized):null})
  }
  const point=points.find(row=>row.day===through)!
  const observed=times.filter(row=>row.day<=through)
  const mass=observed.reduce((s,row)=>s+row.weight,0)
  const usable=point.target!=null && mass>=.15 && samples.filter(row=>row.event==='target'&&row.days<=through).length>=5
  function percentile(q:number) {
    let sum=0
    if (usable) for (const row of observed) {sum+=row.weight;if(sum>=mass*q)return row.day}
    return null
  }
  return {points,point,median:percentile(.5),low:percentile(.1),high:percentile(.9),
    mean:usable?observed.reduce((sum,row)=>sum+row.day*row.weight,0)/mass:null}
}
export function forecast(candidate:MonitorCandidate,bars:Bar[],tech:Technical|null,p:Preferences) {
  const volatility=atr(bars,14),trend=ema(bars,20)
  const entry=candidate.entry,stop=candidate.stop
  const alternatives=[{source:'Sinyal planı',price:candidate.target},
    {source:'Direnç',price:tech?.resistance},{source:'Teyitli formasyon',price:tech?.setup?.confirmed?tech.setup.target:null},
    {source:'3 ATR',price:tech?entry+3*tech.atr:null}]
  const cost=2*(p.feeBps+p.slipBps)/100
  const targets=alternatives.flatMap(({source,price})=>{
    if (price==null || price<=entry || stop>=entry) return []
    const samples:Observation[]=[]
    const reference:Observation[]=[]
    if (tech && tech.atr>0) for (let i=20;i<bars.length-1;i++) {
      const scale=volatility[i]
      if (!scale || !trend[i]) continue
      const start=bars[i+1].open,upper=start+(price-entry)*scale/tech.atr,lower=start-(entry-stop)*scale/tech.atr
      if (lower<=0) continue
      const sample:Observation={days:0,event:'censored',returns:[]}
      for (let j=i+1;j<=Math.min(i+30,bars.length-1);j++) {
        const bar=bars[j]
        if (adjacentSession(bars[j-1].date,1)?.date!==bar.date || bar.volume===0) break
        const gap=bar.open>=upper || bar.open<=lower
        if (!gap && bar.high>=upper && bar.low<=lower) break
        const exit=gap?bar.open:bar.high>=upper?upper:bar.low<=lower?lower:bar.close
        sample.days++
        sample.returns.push((exit/start-1)*100)
        if (exit>=upper || exit<=lower) {sample.event=exit>=upper?'target':'stop';break}
      }
      if (!sample.days) continue
      reference.push(sample)
      const matchingTrend=(bars[i].close>trend[i]!)===(tech.price>(tech.ema20??tech.price))
      const relativeRisk=(scale/bars[i].close)/(tech.atr/tech.price)
      if (matchingTrend && relativeRisk>=.5 && relativeRisk<=2) samples.push(sample)
    }
    const pool=p.analogues && samples.length>=p.minSample?samples:reference
    const baseline=competing(reference,p.minSample,p.maxSessions,cost)
    const initial=competing(pool,p.minSample,p.maxSessions,cost)
    const duration=initial.high==null?p.maxSessions:Math.max(1,Math.min(p.maxSessions,initial.high))
    const result=duration===p.maxSessions?initial:competing(pool,p.minSample,duration,cost)
    const confidence=result.point.target==null?null:Math.round(60*Math.min(1,result.point.n/(4*p.minSample)))
    return [{source,price,rr:rewardRisk(entry,stop,price),duration,confidence,model:pool===reference?'Tüm geçmiş':'Trend ve ATR benzerleri',
      reference:baseline.points,sample:pool.length,...result}]
  })
  const plan=targets[0]??null
  const shadow=targets.filter(t=>t.point.netPercent!=null && (t.rr??0)>=p.minRR &&
    (t.point.target??0)*100>=p.minProbability && (t.confidence??0)>=p.minConfidence)
    .sort((a,b)=>b.point.netPercent!/b.duration-a.point.netPercent!/a.duration)[0]??null
  return {version,plan,alternatives:targets,shadow,entryProbability:null,feeAndSlipPercent:cost,
    basis:'Geçmiş kapanıştan sonraki açılış koşullu. Aynı hissede ATR ölçekli iki bariyer ve sansürlü gözlemler.',
    reliabilityBasis:'Doğrulama öncesi örnek kapsamı, en çok 60/100. Örtüşen pencereler bağımsız sayılmaz.',
    followSessions:plan?.duration??p.maxSessions}
}

export function performance(rows:{status:string;net:number|null;gross:number|null;sessions:number;predicted:number|null;probability:number|null;mfe:number|null;mae:number|null}[]) {
  const closed=rows.filter(r=>['TARGET','STOP','TIMEOUT'].includes(r.status))
  const net=closed.flatMap(r=>r.net==null?[]:[r.net])
  const losses=net.filter(x=>x<0),wins=net.filter(x=>x>0)
  const errors=closed.flatMap(r=>r.status==='TARGET'&&r.predicted!=null?[r.sessions-r.predicted]:[])
  const scored=closed.filter(r=>r.probability!=null)
  const rate=(state:string)=>closed.length?closed.filter(r=>r.status===state).length/closed.length:null
  return {total:rows.length,closed:closed.length,targets:rate('TARGET'),stops:rate('STOP'),timeouts:rate('TIMEOUT'),
    ambiguous:rows.filter(r=>r.status==='AMBIGUOUS').length,net:average(net),median:quantile(net,.5),gross:average(closed.flatMap(r=>r.gross??[])),
    profitFactor:losses.length?wins.reduce((a,b)=>a+b,0)/-losses.reduce((a,b)=>a+b,0):null,
    averageWin:average(wins),averageLoss:average(losses),profitable:net.length?wins.length/net.length:null,
    mfe:average(closed.flatMap(r=>r.mfe??[])),mae:average(closed.flatMap(r=>r.mae??[])),
    medianError:quantile(errors,.5),absoluteError:average(errors.map(Math.abs)),scored:scored.length,
    brier:average(scored.map(r=>(r.probability!-Number(r.status==='TARGET'))**2)),
    logLoss:average(scored.map(r=>-Math.log(Math.max(1e-12,r.status==='TARGET'?r.probability!:1-r.probability!)))),
    calibration:Array.from({length:10},(_,i)=>{
      const group=scored.filter(r=>Math.min(9,Math.floor(r.probability!*10))===i)
      return {from:i/10,n:group.length,predicted:average(group.map(r=>r.probability!)),actual:average(group.map(r=>Number(r.status==='TARGET')))}
    })}
}
