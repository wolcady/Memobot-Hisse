import {createHash} from 'node:crypto'

export type USObservation={
  date:string; symbol:string; feed:'US_DAILY'; currency:'USD'; interval:'1d'; benchmark:'SPY';
  priceBasis:string; universeHash:string; features:readonly number[]; v5Score:number|null;
  label:number|null; labelStart:string; labelEnd:string; knownAt:string; sourceHash:string;
}
export type USConfig={asOf:string;featureCount:number;horizonSessions:1|5|20;trainWindow:number;validationWindow:number;topK:number;costBps:number;ridgeLambda:number;elasticL1:number;elasticL2:number}
export type USModel='ridge'|'elasticNet'|'equalEnsemble'|'v5Baseline'
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const validDate=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T00:00:00Z'))
const finite=Number.isFinite
function req(x:unknown,m:string):asserts x{if(!x)throw Error('UQT003: '+m)}
function mean(a:readonly number[]){return a.reduce((s,x)=>s+x,0)/a.length}
function prep(data:readonly USObservation[],c:USConfig){
 req(data.length>=12&&data.length<=5000,'sample size')
 req(validDate(c.asOf)&&Number.isSafeInteger(c.featureCount)&&c.featureCount>0&&c.featureCount<=32,'config')
 req(c.trainWindow>=6&&c.validationWindow>=2&&c.trainWindow+c.validationWindow<=data.length&&c.topK>0&&c.topK<=100,'fold config')
 req([c.costBps,c.ridgeLambda,c.elasticL1,c.elasticL2].every(finite)&&c.costBps>=0&&c.ridgeLambda>0&&c.elasticL1>=0&&c.elasticL2>0,'regularization/cost')
 const ids=new Set<string>()
 const first=data[0]!
 for(const r of data){
  req(validDate(r.date)&&validDate(r.labelStart)&&validDate(r.labelEnd)&&validDate(r.knownAt),'ISO dates')
  req(r.date<=c.asOf&&r.labelEnd>r.date&&r.knownAt>=r.labelEnd&&r.knownAt<=c.asOf,'PIT cutoff or label maturity')
  req(r.feed==='US_DAILY'&&r.currency==='USD'&&r.interval==='1d'&&r.benchmark==='SPY'&&r.priceBasis===first.priceBasis&&r.universeHash===first.universeHash,'mixed US cohort')
  req(/^[a-f0-9]{64}$/.test(r.sourceHash)&&r.features.length===c.featureCount&&r.features.every(finite),'feature/source identity')
  req(r.label===null||finite(r.label)&&r.label>=-1,'label')
  req(r.v5Score===null||finite(r.v5Score),'V5 score')
  const key=r.date+'|'+r.symbol
  req(!ids.has(key),'duplicate US symbol/date');ids.add(key)
 }
 req(new Set(data.map(x=>x.date)).size===data.length/(data.length/[...new Set(data.map(x=>x.date))].length),'date cohort')
 return [...data].sort((a,b)=>a.date.localeCompare(b.date)||a.symbol.localeCompare(b.symbol))
}
function fit(x:readonly (readonly number[])[],y:readonly number[],l1:number,l2:number){
 req(x.length===y.length&&x.length>=3&&x[0]!.length>0,'training cohort')
 const p=x[0]!.length,n=x.length,mu=Array.from({length:p},(_,j)=>mean(x.map(r=>r[j]!))),ym=mean(y)
 const z=x.map(r=>r.map((v,j)=>v-mu[j]!)),res=y.map(v=>v-ym),b=Array(p).fill(0) as number[]
 for(let it=0;it<2000;it++){let deltaMax=0;for(let j=0;j<p;j++){let rho=0,ss=0;for(let i=0;i<n;i++){const v=z[i]![j]!;rho+=v*(res[i]!+v*b[j]!);ss+=v*v}rho/=n;ss/=n;const next=Math.sign(rho)*Math.max(0,Math.abs(rho)-l1)/(ss/n+l2),delta=next-b[j]!;for(let i=0;i<n;i++)res[i]=res[i]!-z[i]![j]!*delta;b[j]=next;deltaMax=Math.max(deltaMax,Math.abs(delta))}if(deltaMax<1e-9)break}
 return {b,intercept:ym-b.reduce((s,v,j)=>s+v*mu[j]!,0)}
}
function spearman(a:readonly number[],b:readonly number[]){
 const ranks=(v:readonly number[])=>{const order=v.map((x,i)=>({x,i})).sort((u,w)=>u.x-w.x),r=Array(v.length).fill(0) as number[];let i=0;while(i<order.length){let j=i+1;while(j<order.length&&order[j]!.x===order[i]!.x)j++;for(let k=i;k<j;k++)r[order[k]!.i]=(i+j-1)/2;i=j}return r}
 const x=ranks(a),y=ranks(b),xm=mean(x),ym=mean(y),num=x.reduce((s,v,i)=>s+(v-xm)*(y[i]!-ym),0),dx=x.reduce((s,v)=>s+(v-xm)**2,0),dy=y.reduce((s,v)=>s+(v-ym)**2,0)
 return dx*dy?num/Math.sqrt(dx*dy):null
}
export function compareUSModels(input:readonly USObservation[],c:USConfig){
 const data=prep(input,c),dates=[...new Set(data.map(r=>r.date))],models:USModel[]=['ridge','elasticNet','equalEnsemble','v5Baseline']
 const folds:{trainDates:string[];validationDate:string}[]=[]
 const outputs=models.map(model=>({model,scores:[] as {date:string;ic:number|null;turnover:number|null;gross:number|null;net:number|null;coverage:number}[]}))
 let previous=new Map<USModel,string[]>()
 for(let end=c.trainWindow;end+c.validationWindow<=dates.length;end+=c.validationWindow){
  const trainDates=dates.slice(end-c.trainWindow,end),validationDates=dates.slice(end,end+c.validationWindow)
  folds.push({trainDates,validationDate:validationDates[0]!})
  for(const date of validationDates){
   const train=data.filter(r=>trainDates.includes(r.date)&&r.label!==null&&r.knownAt<date)
   const valid=data.filter(r=>r.date===date),x=train.map(r=>r.features),y=train.map(r=>r.label!)
   req(train.length>=6,'mature train labels')
   const ridge=fit(x,y,0,c.ridgeLambda),elastic=fit(x,y,c.elasticL1,c.elasticL2)
   for(const result of outputs){
    const eligible=valid.filter(r=>result.model!=='v5Baseline'||r.v5Score!==null)
    const score=(r:USObservation)=>result.model==='v5Baseline'?r.v5Score!:result.model==='ridge'?r.features.reduce((s,v,j)=>s+v*ridge.b[j]!,ridge.intercept):result.model==='elasticNet'?r.features.reduce((s,v,j)=>s+v*elastic.b[j]!,elastic.intercept):(r.features.reduce((s,v,j)=>s+v*ridge.b[j]!,ridge.intercept)+r.features.reduce((s,v,j)=>s+v*elastic.b[j]!,elastic.intercept))/2
    const labeled=eligible.filter(r=>r.label!==null),rankIc=labeled.length>=3?spearman(labeled.map(score),labeled.map(r=>r.label!)):null
    const ranked=[...eligible].sort((a,b)=>score(b)-score(a)||a.symbol.localeCompare(b.symbol)),top=ranked.slice(0,c.topK),ids=top.map(r=>r.symbol),old=previous.get(result.model)??[],turnover=old.length?1-ids.filter(id=>old.includes(id)).length/c.topK:null
    const gross=top.length===c.topK&&top.every(r=>r.label!==null)?mean(top.map(r=>r.label!)):null
    result.scores.push({date,ic:rankIc,turnover,gross,net:gross===null||turnover===null?null:gross-2*turnover*c.costBps/10000,coverage:eligible.length/Math.max(1,valid.length)})
    previous.set(result.model,ids)
   }
  }
 }
 req(folds.length>0,'no chronological validation folds')
 const summary=outputs.map(m=>{const vals=m.scores.filter(s=>s.ic!==null).map(s=>s.ic!),gross=m.scores.filter(s=>s.gross!==null).map(s=>s.gross!),net=m.scores.filter(s=>s.net!==null).map(s=>s.net!),turn=m.scores.filter(s=>s.turnover!==null).map(s=>s.turnover!);const avg=(v:number[])=>v.length?mean(v):null,sd=vals.length>1?Math.sqrt(mean(vals.map(v=>(v-mean(vals))**2))):0;return {model:m.model,dates:m.scores.length,meanIc:avg(vals),icir:sd?mean(vals)/sd:null,meanGross:avg(gross),meanNet:avg(net),meanTurnover:avg(turn),meanCoverage:mean(m.scores.map(s=>s.coverage))}})
 return {hash:hash({data,c}),horizonSessions:c.horizonSessions,folds,results:outputs.map(o=>({...o,summary:summary.find(s=>s.model===o.model)!})),lockedOos:'NOT_READ_NOT_CONSUMED' as const,lightgbm:'NOT_RUN_REJECTED_CVE-2026-92786' as const,xgboost:'NOT_RUN_UNCLEARED_CANDIDATE' as const,activated:false}
}
