import type {Prediction} from './runtime.ts'
import {average} from './technical.ts'

export const grids={
 delayMinutes:[0,5,15,30],tolerancePercent:[.25,.5,.75,1],minimumRR:[1.5,1.75,2],
 fundamental:[65,70,75,80],volume:[1,1.25,1.5,2],s19:[10,25,50,100],
 breadth:[30,40,50],groupLimit:[15,20,25],fundamentalWeight:[.4,.5,.6],
}
type Case={day:string,closed:string,net:number,status:string,base:number,volume:number|null,regime:number|null,flow:number|null,
 pattern:number|null,value:number|null,history:number|null,fundamental:number,technical:number,rr:number|null,slip:number}
export function walkForward(cases:Case[],minimum=30){
 const metrics=(rows:Case[])=>{
  const wins=rows.filter(r=>r.net>0),losses=rows.filter(r=>r.net<0)
  const sum=(x:Case[])=>x.reduce((a,r)=>a+r.net,0)
  return {n:rows.length,net:average(rows.map(r=>r.net)),target:average(rows.map(r=>Number(r.status==='TARGET'))),
   stop:average(rows.map(r=>Number(r.status==='STOP'))),profitFactor:losses.length?sum(wins)/-sum(losses):null}
 }
 const features={
  A:(_r:Case)=>0,B:(r:Case)=>r.volume==null?null:Math.min(10,10*(r.volume-1)),
  C:(r:Case)=>r.regime,D:(r:Case)=>r.flow,E:(r:Case)=>r.pattern,F:(r:Case)=>r.value,G:(r:Case)=>r.history,
  H:(r:Case)=>[r.volume,r.regime,r.flow,r.pattern,r.value,r.history].some(x=>x==null)?null:
   Math.min(10,10*(r.volume!-1))+r.regime!+r.flow!+r.pattern!+r.value!+r.history!,
 }
 const days=[...new Set(cases.map(r=>r.day))].sort()
 const folds=[]
 for(let i=20;i+5<=days.length;i+=5){
  const evaluatedDays=new Set(days.slice(i,i+5)),train=cases.filter(r=>r.day<days[i]&&r.closed.slice(0,10)<days[i]),out=cases.filter(r=>evaluatedDays.has(r.day))
  if(train.length<minimum||!out.length)continue
  const variants=Object.entries(features).map(([name,feature])=>{
   const choose=(rows:Case[],cutoff:number)=>rows.filter(r=>{const value=feature(r);return value!=null&&r.base+value>=cutoff})
   const eligible=[75,80,85].map(cutoff=>({cutoff,train:metrics(choose(train,cutoff))}))
    .filter(r=>r.train.n>=minimum&&r.train.net!=null).sort((a,b)=>b.train.net!-a.train.net!)
   const best=eligible[0]
   return {name,cutoff:best?.cutoff??null,training:best?.train??null,test:best?metrics(choose(out,best.cutoff)):null}
  })
  const sweep=(name:string,values:readonly number[],filter:(r:Case,n:number)=>boolean)=>({name,results:values.map(value=>({value,result:metrics(out.filter(r=>filter(r,value)))}))})
  folds.push({begin:days[i],end:days[i+4],training:train.length,test:out.length,variants,sweeps:[
   sweep('Temel puan',grids.fundamental,(r,v)=>r.fundamental>=v),
   sweep('Göreli hacim',grids.volume,(r,v)=>r.volume!=null&&r.volume>=v),
   sweep('Giriş farkı',grids.tolerancePercent,(r,v)=>r.slip<=v),
   sweep('Uygulanabilir R/R',grids.minimumRR,(r,v)=>r.rr!=null&&r.rr>=v),
   sweep('Temel ağırlığı',grids.fundamentalWeight,(r,v)=>v*r.fundamental+(1-v)*r.technical>=80),
  ]})
 }
 return {status:folds.length?'PARTIAL':'BLOCKED',samples:cases.length,days:days.length,minimum,grids,folds,
  scope:'İleriye dönük seçilmiş ve kapanışı doğrulanan tahminler. Seçim evreni üstündeki etki ayrıca ölçülmeli.',
  pending:{delayMinutes:'Her gecikme için anlık uygulanabilir fiyat ve likidite gözlemi gerekli.',
   s19:'Karar öncesinde dondurulmuş daha çok sıralama ve izleme seansı gerekli.',
   breadth:'Karar saatinde kaydedilmiş evren genişliği gerekli.',
   groupLimit:'Karar saatinde kaydedilmiş portföy ve şirket grubu ağırlıkları gerekli.'}}
}
export function experiments(rows:Prediction[]){
 const closed=rows.filter(r=>!r.original.retrospective&&r.state.net!=null&&r.state.exitAt&&r.state.entry&&['TARGET','STOP','TIMEOUT'].includes(r.state.status))
 return walkForward(closed.map(r=>{
  const {candidate:c,analysis:t,settings:p}=r.original
  const past=closed.filter(x=>x.symbol===r.symbol&&x.state.exitAt!<c.publishedAt)
  const mean=past.length>=p.minSample?average(past.map(x=>x.state.net!)):null
  const entry=r.state.entry!
  return {day:r.day,closed:r.state.exitAt!,net:r.state.net!,status:r.state.status,base:c.combinedScore,fundamental:c.fundamentalScore,technical:c.technicalScore,
   slip:Math.abs(entry/c.entry-1)*100,rr:entry>c.stop&&entry<c.target?(c.target-entry)/(entry-c.stop):null,
   volume:t?.v??null,regime:t?t.components.trend/4:null,flow:t?.divergence==='Bilinmiyor'||!t?null:t.components.flow,
   pattern:t?t.components.structure:null,value:t?.z==null?null:-Math.max(0,t.z-1)*3,history:mean==null?null:Math.max(-p.historyWeight,Math.min(p.historyWeight,mean))}
 }))
}
