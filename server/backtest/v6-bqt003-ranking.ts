import {createHash} from 'node:crypto'
import {buildBistFactors,type BistFactorInput} from './v6-bqt002-bist-factors.ts'
import {analyzeFactor,type FactorRow} from './v6-fac002-analysis.ts'
import {snapshot,walkForward} from './v6-val002-pit.ts'

const keys=['value','quality','momentum','earningsRevision','regimeExposure'] as const
type Model='equal'|'ic'|'ridge'|'elasticNet'|'legacyFundamental'|'legacyTechnical'|'legacyCombined'
const models:Model[]=['equal','ic','ridge','elasticNet','legacyFundamental','legacyTechnical','legacyCombined']
type Label={instrumentId:string;value:number|null;end:number;knownAt:number;sourceHash:string}
export type RankingDate={input:BistFactorInput;labels:readonly Label[]}
export type RankingConfig={asOf:number;sourceHash:string;initialTrain:number;validationSize:number;lockedStart:number;embargoMs:number;topK:number;costBps:number;ridge:number;elasticL1:number;elasticL2:number}
type Row={id:string;sector:string;logLiquidity:number;x:number[];mask:boolean[];legacy:(number|null)[];y:number|null}
type DateRows={at:number;end:number;knownAt:number;hash:string;regime:number|null;rows:Row[];universeSize:number}
const sha=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const mean=(a:readonly number[])=>a.reduce((s,v)=>s+v,0)/a.length
const digest=(x:string)=>/^[a-f0-9]{64}$/.test(x)
function need(x:unknown,msg:string):asserts x{if(!x)throw Error('BQT003: '+msg)}
const finite=Number.isFinite
const time=(x:number)=>Number.isSafeInteger(x)&&x>=0

/** Residualize against sector intercepts and within-sector log liquidity. */
export function neutralize(values:readonly number[],rows:readonly {sector:string;logLiquidity:number}[]){
 need(values.length===rows.length&&values.length>0&&values.every(finite)&&rows.every(r=>!!r.sector&&finite(r.logLiquidity)),'neutralization inputs')
 const groups=new Map<string,number[]>()
 rows.forEach((r,i)=>groups.set(r.sector,[...(groups.get(r.sector)??[]),i]))
 const v=values.slice(),l=rows.map(r=>r.logLiquidity)
 for(const g of groups.values()){
  const vm=mean(g.map(i=>v[i]!)),lm=mean(g.map(i=>l[i]!))
  for(const i of g){v[i]=v[i]!-vm;l[i]=l[i]!-lm}
 }
 const ss=l.reduce((s,x)=>s+x*x,0), slope=ss>1e-20?l.reduce((s,x,i)=>s+x*v[i]!,0)/ss:0
 return v.map((x,i)=>x-slope*l[i]!)
}
function featureRows(f:ReturnType<typeof buildBistFactors>,requireCohort=true){
 // Liquidity is exposure, never a rewarded feature; missing factor values are neutral zero.
 const candidates=f.rows.filter(r=>r.sector&&r.raw.liquidity!==null&&r.raw.liquidity>0&&keys.filter(k=>r.standardized[k]!==null).length>=2)
 const rows:Row[]=candidates.map(r=>({id:r.instrumentId,sector:r.sector!,logLiquidity:Math.log(r.raw.liquidity!),x:keys.map(k=>r.standardized[k]??0),mask:keys.map(k=>r.standardized[k]!==null),legacy:[r.legacy?.fundamental??null,r.legacy?.technical??null,r.legacy?.combined??null],y:null}))
 if(rows.length<3){need(!requireCohort,'insufficient factor cohort');return rows}
 for(let j=0;j<keys.length;j++){
  // Fit exposures only on observed values; neutral-impute missing inputs afterward.
  const observed=rows.filter(r=>r.mask[j])
  if(observed.length<3){rows.forEach(r=>r.x[j]=0);continue}
  const residual=neutralize(observed.map(r=>r.x[j]!),observed)
  const scale=Math.sqrt(mean(residual.map(x=>x*x)))
  observed.forEach((r,i)=>r.x[j]=scale>1e-12?residual[i]!/scale:0)
 }
 return rows
}
/** Same BQT-003 equal-weight neutralized score, without any label input or model selection. */
export function rankBistEqual(input:BistFactorInput){
 const f=buildBistFactors(input)
 need(f.universe.coverage==='COMPLETE'&&!f.universe.survivorshipRisk&&f.universe.unresolved.length===0,'incomplete PIT universe')
 const rows=featureRows(f,false)
 if(rows.length<3)return {asOf:f.asOf,sourceHash:f.hash,rows:rows.map(r=>({id:r.id,score:null}))}
 const values=neutralize(rows.map(r=>r.x.reduce((a,v)=>a+v/keys.length,0)),rows)
 const flat=Math.max(...values)-Math.min(...values)<=1e-12
 return {asOf:f.asOf,sourceHash:f.hash,rows:rows.map((r,i)=>({id:r.id,score:flat?null:values[i]!}))}
}
function prepare(d:RankingDate,asOf:number):DateRows{
 const f=buildBistFactors(d.input)
 need(d.labels.length===f.rows.length,'complete label manifest (explicit missing allowed)')
 const labels=new Map(d.labels.map(x=>[x.instrumentId,x]))
 need(labels.size===d.labels.length,'duplicate label')
 for(const r of f.rows){
  const y=labels.get(r.instrumentId)
  need(y&&time(y.end)&&time(y.knownAt)&&y.end>f.asOf&&y.knownAt>=y.end&&y.knownAt<=asOf&&digest(y.sourceHash)&&(y.value===null||finite(y.value)&&y.value>=-1),'label PIT or identity')
 }
 need(new Set(d.labels.map(l=>l.end)).size===1,'mixed label horizon')
 const end=Math.max(...d.labels.map(l=>l.end)),knownAt=Math.max(...d.labels.map(l=>l.knownAt))
 const rows=featureRows(f);rows.forEach(r=>{r.y=labels.get(r.id)!.value})
 return {at:f.asOf,end,knownAt,hash:sha([f.hash,d.labels]),regime:f.regimeDirection,rows,universeSize:f.rows.length}
}
function rankIc(rows:readonly Row[],values:readonly number[],date:DateRows,sourceHash:string){
 const data:FactorRow[]=rows.map((r,i)=>({engine:'BIST',market:'BIST',feed:'ranking-research',interval:'1d',currency:'TRY',priceBasis:'PIT_ADJUSTED',symbol:r.id,sector:r.sector,factorId:'ranking',asOf:date.at,knownAt:date.at,value:values[i]!,forward:{1:{value:r.y,knownAt:date.knownAt}}}))
 return analyzeFactor(data,{sourceHash,lowerQuantile:0,upperQuantile:1,neutralizeSector:false,neutralizeMarket:false}).snapshots[0]!.metrics[0]!.rankIc.value
}
/** Coordinate descent: 1/(2n)*||y-Xb-intercept||² + l1*||b||1 + l2/2*||b||². */
export function fitLinear(x:readonly number[][],y:readonly number[],l1:number,l2:number){
 need(x.length===y.length&&x.length>0&&x.every(r=>r.length===keys.length&&r.every(finite))&&y.every(finite)&&finite(l1)&&l1>=0&&finite(l2)&&l2>0,'fit inputs')
 const n=y.length,p=keys.length,center=Array.from({length:p},(_,j)=>mean(x.map(r=>r[j]!))),ym=mean(y)
 const z=x.map(r=>r.map((v,j)=>v-center[j]!)),res=y.map(v=>v-ym),b=Array(p).fill(0) as number[]
 let converged=false
 for(let iter=0;iter<2000;iter++){
  let change=0
  for(let j=0;j<p;j++){
   let rho=0,ss=0
   for(let i=0;i<n;i++){const v=z[i]![j]!;rho+=v*(res[i]!+v*b[j]!);ss+=v*v}
   rho/=n;ss/=n
   const next=Math.sign(rho)*Math.max(0,Math.abs(rho)-l1)/(ss+l2),delta=next-b[j]!
   for(let i=0;i<n;i++)res[i]=res[i]!-z[i]![j]!*delta
   b[j]=next;change=Math.max(change,Math.abs(delta))
  }
  if(change<1e-10){converged=true;break}
 }
 need(converged&&b.every(finite),'linear fit did not converge')
 return {weights:b,intercept:ym-b.reduce((s,v,j)=>s+v*center[j]!,0)}
}
function fit(model:Model,dates:DateRows[],c:RankingConfig){
 if(model==='equal')return {weights:keys.map(()=>1/keys.length),intercept:0}
 if(model.startsWith('legacy'))return {weights:[],intercept:0}
 if(model==='ic'){
  const weights=keys.map((_,j)=>{
   const ic=dates.flatMap(d=>{const r=d.rows.filter(x=>x.mask[j]&&x.y!==null);if(r.length<3)return [];const v=rankIc(r,r.map(x=>x.x[j]!),d,c.sourceHash);return v===null?[]:[v]})
   return ic.length?mean(ic):0
  })
  const norm=weights.reduce((s,x)=>s+Math.abs(x),0)
  return {weights:weights.map(x=>norm?x/norm:0),intercept:0}
 }
 const rows=dates.flatMap(d=>d.rows.filter(r=>r.y!==null))
 return fitLinear(rows.map(r=>r.x),rows.map(r=>r.y!),model==='ridge'?0:c.elasticL1,model==='ridge'?c.ridge:c.elasticL2)
}
function score(model:Model,d:DateRows,fitResult:ReturnType<typeof fit>,c:RankingConfig,previous:string[]){
 const legacy=['legacyFundamental','legacyTechnical','legacyCombined'].indexOf(model)
 const rows=d.rows.filter(r=>legacy<0||r.legacy[legacy]!==null)
 if(rows.length<c.topK||rows.length<3)return {at:d.at,regime:d.regime,coverage:rows.length/d.universeSize,rankIc:null,top:[] as string[],gross:null,net:null,turnover:null,exposure:null}
 const raw=rows.map(r=>legacy>=0?r.legacy[legacy]!:r.x.reduce((s,x,i)=>s+x*fitResult.weights[i]!,fitResult.intercept))
 // Legacy baselines are preserved verbatim; no neutrality claim for historic scores.
 const values=legacy>=0?raw:neutralize(raw,rows)
 if(Math.max(...values)-Math.min(...values)<=1e-12)return {at:d.at,regime:d.regime,coverage:rows.length/d.universeSize,rankIc:null,top:[] as string[],gross:null,net:null,turnover:null,exposure:null}
 const rank=rankIc(rows,values,d,c.sourceHash)
 const order=rows.map((r,i)=>({r,value:values[i]!})).sort((a,b)=>b.value-a.value||a.r.id.localeCompare(b.r.id))
 const top=order.slice(0,c.topK).map(x=>x.r),ids=top.map(r=>r.id)
 const turnover=previous.length?1-ids.filter(id=>previous.includes(id)).length/c.topK:1
 const gross=top.every(r=>r.y!==null)?mean(top.map(r=>r.y!)):null
 const exposure=legacy>=0?null:Math.max(...[...new Set(rows.map(r=>r.sector))].map(s=>Math.abs(mean(values.filter((_,i)=>rows[i]!.sector===s)))),Math.abs(mean(values.map((v,i)=>v*rows[i]!.logLiquidity))))
 return {at:d.at,regime:d.regime,coverage:rows.length/d.universeSize,rankIc:rank,top:ids,gross,net:gross===null?null:gross-2*turnover*c.costBps/10000,turnover,exposure}
}
function summary(rows:ReturnType<typeof score>[]){
 const avg=(a:(number|null)[])=>{const v=a.filter((x):x is number=>x!==null);return v.length?mean(v):null}
 const ic=rows.flatMap(r=>r.rankIc===null?[]:[r.rankIc]),m=avg(ic)
 const sd=ic.length>1?Math.sqrt(ic.reduce((s,x)=>s+(x-m!)**2,0)/(ic.length-1)):0
 return {dates:rows.length,icDates:ic.length,meanRankIc:m,rankIcir:m!==null&&sd>1e-12?m/sd:null,meanGross:avg(rows.map(r=>r.gross)),meanNet:avg(rows.map(r=>r.net)),meanTurnover:avg(rows.map(r=>r.turnover)),meanCoverage:avg(rows.map(r=>r.coverage))}
}
/** Validation-only experiment; final OOS intentionally not evaluated here. */
export function benchmarkRanking(dates:readonly RankingDate[],c:RankingConfig){
 need(dates.length>=4&&dates.length<=200&&dates.reduce((s,d)=>s+d.input.members.length,0)<=20000&&time(c.asOf)&&digest(c.sourceHash)&&time(c.embargoMs)&&c.embargoMs>0&&Number.isSafeInteger(c.topK)&&c.topK>0&&c.topK<=100&&finite(c.costBps)&&c.costBps>=0&&c.costBps<=1000&&[c.ridge,c.elasticL1,c.elasticL2].every(v=>finite(v)&&v>0),'config/bounds')
 need(dates.every((d,i)=>d.input.feed===dates[0]!.input.feed&&d.input.asOf<=c.asOf&&(i===0||d.input.asOf>dates[i-1]!.input.asOf)),'chronology/feed')
 need(Number.isSafeInteger(c.lockedStart)&&c.lockedStart>c.initialTrain&&c.lockedStart<dates.length,'locked boundary')
 // Holdout values are not read. A boundary sentinel provides VAL's locked start.
 const data=dates.slice(0,c.lockedStart).map(d=>prepare(d,c.asOf))
 const lockedAt=dates[c.lockedStart]!.input.asOf
 const manifest=snapshot('BIST',c.sourceHash,c.asOf,[...data.map((d,i)=>({id:String(i),at:d.at,featureKnownAt:d.at,labelEnd:d.end,labelKnownAt:d.knownAt,feature:0})),{id:'LOCKED',at:lockedAt,featureKnownAt:lockedAt,labelEnd:lockedAt,labelKnownAt:lockedAt,feature:0}])
 const plan=walkForward(manifest,'anchored',c.initialTrain,c.validationSize,c.lockedStart,1)
 const folds=plan.folds.map(f=>{
  const boundary=data[f.warmup.at(-1)!+1]!.at
  const train=f.train.filter(i=>data[i]!.knownAt+c.embargoMs<boundary)
  const validation=f.validation.filter(i=>data[i]!.knownAt+c.embargoMs<lockedAt)
  need(train.length>0&&validation.length>0,'empty fold after embargo')
  return {id:f.id,train,validation,purgedTrain:f.purgedTrain,embargoedTrain:f.train.filter(i=>!train.includes(i)),purgedValidation:f.purgedValidation,embargoedValidation:f.validation.filter(i=>!validation.includes(i))}
 })
 const results=models.map(model=>{
  let previous:string[]=[],previousWeights:number[]|null=null
  const stability:number[]=[]
  const scores=folds.flatMap(f=>{
   const trained=fit(model,f.train.map(i=>data[i]!),c)
   if(previousWeights?.length&&trained.weights.length)stability.push(Math.sqrt(trained.weights.reduce((s,v,j)=>s+(v-previousWeights![j]!)**2,0)))
   previousWeights=trained.weights
   return f.validation.map(i=>{const r=score(model,data[i]!,trained,c,previous);previous=r.top;return r})
  })
  return {model,...summary(scores),meanWeightChange:stability.length?mean(stability):null,regimes:[-1,0,1,null].map(regime=>({regime,...summary(scores.filter(s=>s.regime===regime))})),scores}
 })
 const body={version:'bqt003.v1',kind:'RESEARCH_VALIDATION_ONLY',config:c,features:keys,folds,sourceDates:data.map(d=>d.hash),lockedAt,lockedOos:'NOT_READ_NOT_CONSUMED',results,lightGBM:'REJECTED_SECURITY_CVE_2026_92786',execution:'PAPER_ONLY_NO_ORDERS',scientific:'NOT_ESTABLISHED'}
 return {...body,hash:sha(body)}
}

/** Export only permitted synthetic validation folds for the isolated mathematical comparator. */
export function rankingComparatorFixture(dates:readonly RankingDate[],c:RankingConfig){
 const result=benchmarkRanking(dates,c)
 const data=dates.slice(0,c.lockedStart).map(d=>prepare(d,c.asOf))
 return {config:c,hash:result.hash,folds:result.folds.map(f=>{
  const train=f.train.flatMap(i=>data[i]!.rows.filter(r=>r.y!==null))
  return {id:f.id,x:train.map(r=>r.x),y:train.map(r=>r.y),validation:f.validation.map(i=>({at:data[i]!.at,rows:data[i]!.rows})),models:(['ridge','elasticNet'] as const).map(model=>({model,...fit(model,f.train.map(i=>data[i]!),c)}))}
 })}
}

