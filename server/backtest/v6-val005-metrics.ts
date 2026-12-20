/** Bounded, synthetic reference statistics. Not production inference or investment authorization. */
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
const mean=(x:readonly number[])=>x.reduce((s,v)=>s+v,0)/x.length
const sd=(x:readonly number[])=>{const m=mean(x);return Math.sqrt(x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1))}
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
function series(x:readonly number[],min=2){check(x.length>=min&&x.length<=10000&&x.every(finite),'series bounds')}
const ratio=(a:number,b:number)=>b>0&&finite(a/b)?a/b:null
const quantile=(sorted:readonly number[],p:number)=>{const k=(sorted.length-1)*p,i=Math.floor(k);return sorted[i]!+(sorted[Math.ceil(k)]!-sorted[i]!)*(k-i)}
export type Period={id:string;at:number;netPnl:number;grossTradedNotional:number}
export type Outcome={id:string;netPnl:number}
export function performance(initial:number,rows:readonly Period[],trades:readonly Outcome[],periodsPerYear:number,riskFreePerPeriod:number,tailProbability=.05){
  check(finite(initial)&&initial>0&&Number.isInteger(periodsPerYear)&&periodsPerYear>0&&periodsPerYear<=100000&&finite(riskFreePerPeriod)&&riskFreePerPeriod>-1&&finite(tailProbability)&&tailProbability>0&&tailProbability<=.5,'settings')
  check(rows.length>=2&&rows.length<=10000&&trades.length<=10000,'ledger bounds')
  const ids=new Set<string>(),tradeIds=new Set<string>(),returns:number[]=[],equity:number[]=[]
  let cash=initial,peak=initial,mdd=0,turnover=0,last=-Infinity
  for(const r of rows){
    check(typeof r.id==='string'&&r.id.length>0&&!ids.has(r.id)&&Number.isSafeInteger(r.at)&&r.at>last&&finite(r.netPnl)&&finite(r.grossTradedNotional)&&r.grossTradedNotional>=0,'period identity')
    ids.add(r.id);last=r.at;returns.push(r.netPnl/cash);turnover+=r.grossTradedNotional/cash;cash+=r.netPnl
    check(finite(cash)&&cash>0&&finite(turnover)&&finite(returns.at(-1)),'equity invalid')
    equity.push(cash);peak=Math.max(peak,cash);mdd=Math.max(mdd,(peak-cash)/peak)
  }
  let grossWin=0,grossLoss=0
  for(const r of trades){check(typeof r.id==='string'&&r.id.length>0&&!tradeIds.has(r.id)&&finite(r.netPnl),'trade identity');tradeIds.add(r.id);grossWin+=Math.max(0,r.netPnl);grossLoss+=Math.max(0,-r.netPnl)}
  check(finite(grossWin)&&finite(grossLoss),'trade overflow')
  const excess=returns.map(r=>r-riskFreePerPeriod),avg=mean(excess),vol=sd(excess)
  const downside=Math.sqrt(mean(excess.map(r=>Math.min(0,r)**2)))
  check(finite(avg)&&finite(vol)&&finite(downside),'return statistics overflow')
  const annual=Math.expm1(Math.log(cash/initial)*periodsPerYear/rows.length)
  // Exact fractional empirical expected shortfall (loss sign; gains can produce negative ES).
  const losses=returns.map(r=>-r).sort((a,b)=>b-a), mass=losses.length*tailProbability
  const full=Math.floor(mass),partial=mass-full
  const cvar=(losses.slice(0,full).reduce((s,v)=>s+v,0)+(partial>0?partial*losses[full]!:0))/mass
  return {netPnl:cash-initial,netEvPerClosedTrade:trades.length?(grossWin-grossLoss)/trades.length:null,
    profitFactor:ratio(grossWin,grossLoss),maxDrawdown:mdd,sharpe:ratio(avg,vol/Math.sqrt(periodsPerYear)),
    sortino:ratio(avg,downside/Math.sqrt(periodsPerYear)),calmar:finite(annual)?ratio(annual,mdd):null,
    annualizedReturn:finite(annual)?annual:null,cvarLossPerPeriod:cvar,turnoverSum:turnover,turnoverAverage:turnover/rows.length,
    equity,returns,activationEligible:false as const}
}
export type Prediction={id:string;probability:number;label:0|1;score:number;realized:number}
export function predictionMetrics(rows:readonly Prediction[]){
  check(rows.length>=2&&rows.length<=10000&&new Set(rows.map(r=>r.id)).size===rows.length&&rows.every(r=>typeof r.id==='string'&&r.id.length>0&&finite(r.probability)&&r.probability>=0&&r.probability<=1&&(r.label===0||r.label===1)&&finite(r.score)&&finite(r.realized)),'prediction evidence')
  const x=rows.map(r=>r.score),y=rows.map(r=>r.realized),mx=mean(x),my=mean(y)
  let xy=0,xx=0,yy=0
  for(let i=0;i<x.length;i++){const a=x[i]!-mx,b=y[i]!-my;xy+=a*b;xx+=a*a;yy+=b*b}
  check([xy,xx,yy].every(finite)&&finite(xx*yy),'IC overflow')
  return {brier:mean(rows.map(r=>(r.probability-r.label)**2)),pearsonIC:ratio(xy,Math.sqrt(xx*yy)),count:rows.length}
}
// Standard normal CDF approximation; absolute error ~ 7.5e-8 on finite inputs.
function normalCdf(z:number){
  if(z===0)return .5
  const a=Math.abs(z),t=1/(1+.2316419*a)
  const tail=Math.exp(-a*a/2)/Math.sqrt(2*Math.PI)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))))
  return z>0?1-tail:tail
}
function normalQuantile(p:number){
  check(p>0&&p<1,'quantile probability')
  let lo=-12,hi=12
  for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(normalCdf(mid)<p)lo=mid;else hi=mid}
  return (lo+hi)/2
}
/** Bailey/López de Prado PSR, per-period Sharpe and population standardized moment estimates.
 * IID/asymptotic approximation, not automatically adjusted with heuristic ESS. */
export function probabilisticSharpe(excess:readonly number[],benchmark:number){
  series(excess,4);check(finite(benchmark),'benchmark')
  const m=mean(excess),s=sd(excess),sr=ratio(m,s)
  const variance=mean(excess.map(x=>(x-m)**2))
  if(sr===null||!finite(variance)||variance<=0)return null
  const scale=Math.sqrt(variance),z=excess.map(x=>(x-m)/scale)
  const skew=mean(z.map(x=>x**3)),kurtosis=mean(z.map(x=>x**4))
  const denom=1-skew*sr+(kurtosis-1)*sr*sr/4
  if(!finite(denom)||denom<=0)return null
  const statistic=(sr-benchmark)*Math.sqrt(excess.length-1)/Math.sqrt(denom)
  if(!finite(statistic))return null
  return {sharpePerPeriod:sr,benchmark,skew,kurtosis,probability:normalCdf(statistic),iidApproximation:true as const}
}
/** DSR null expected max uses externally justified independent-trial count and dispersion.
 * Family completeness and independence are NOT inferred. N=1 has zero null hurdle. */
export function deflatedSharpe(excess:readonly number[],independentTrials:number,trialSharpeSd:number){
  check(Number.isSafeInteger(independentTrials)&&independentTrials>=1&&independentTrials<=100000&&finite(trialSharpeSd)&&trialSharpeSd>=0,'trial assumptions')
  const gamma=.5772156649015329,n=independentTrials
  const hurdle=n===1?0:trialSharpeSd*((1-gamma)*normalQuantile(1-1/n)+gamma*normalQuantile(1-1/(n*Math.E)))
  return {result:probabilisticSharpe(excess,hurdle),nullHurdle:hurdle,independentTrials,trialSharpeSd,approximation:true as const}
}
/** CSCV diagnostic on complete, aligned PRE-HOLDOUT return matrix; mean net return ranking.
 * IS here is selection subset, not causal model training. Mid-rank OOS ties, deterministic IS ties.
 * No final locked OOS is permitted. */
export function cscvPbo(ids:readonly string[],rows:readonly {at:number;returns:readonly number[]}[],blocks:number,lockedAt:number){
  check(ids.length>=2&&ids.length<=100&&new Set(ids).size===ids.length&&ids.every(x=>typeof x==='string'&&x.length>0),'candidate identity')
  check(Number.isSafeInteger(lockedAt)&&Number.isInteger(blocks)&&blocks>=4&&blocks<=10&&blocks%2===0&&rows.length>=blocks*2&&rows.length<=1000&&rows.length%blocks===0,'CSCV settings')
  check(rows.every((r,i)=>Number.isSafeInteger(r.at)&&r.at<lockedAt&&(i===0||r.at>rows[i-1]!.at)&&r.returns.length===ids.length&&r.returns.every(finite)),'CSCV matrix')
  const size=rows.length/blocks,totals=Array.from({length:blocks},(_,b)=>ids.map((_,j)=>rows.slice(b*size,(b+1)*size).reduce((s,r)=>s+r.returns[j]!,0)))
  check(totals.every(x=>x.every(finite)),'CSCV overflow')
  const splits:{selected:string;rank:number;omega:number;logit:number}[]=[]
  function visit(from:number,picked:number[]){
    if(picked.length===blocks/2){
      const ins=ids.map((_,j)=>picked.reduce((s,b)=>s+totals[b]![j]!,0))
      const held=totals.filter((_,b)=>!picked.includes(b))
      const outs=ids.map((_,j)=>held.reduce((s,b)=>s+b[j]!,0))
      check(ins.every(finite)&&outs.every(finite),'CSCV score')
      const best=ids.map((_,j)=>j).sort((a,b)=>ins[b]!-ins[a]!||(ids[a]!<ids[b]!?-1:1))[0]!
      const score=outs[best]!,less=outs.filter(v=>v<score).length,equal=outs.filter(v=>v===score).length
      const rank=less+(equal+1)/2,omega=rank/(ids.length+1)
      splits.push({selected:ids[best]!,rank,omega,logit:Math.log(omega/(1-omega))});return
    }
    for(let b=from;b<blocks;b++)visit(b+1,[...picked,b])
  }
  visit(0,[])
  return {pbo:splits.filter(s=>s.logit<=0).length/splits.length,splits,measure:'mean net return',deploymentEligible:false as const}
}
/** Conservative ESS diagnostic: truncate at first nonpositive sample autocorrelation.
 * Cap at n; not an IID proof or automatic PSR correction. */
export function effectiveSample(excess:readonly number[],maxLag:number){
  series(excess,4);check(Number.isInteger(maxLag)&&maxLag>=1&&maxLag<excess.length&&maxLag<=1000,'lag bounds')
  const m=mean(excess),z=excess.map(x=>x-m),den=z.reduce((a,b)=>a+b*b,0)
  if(!finite(den)||den<=0)return null
  let sum=0,used=0
  for(let k=1;k<=maxLag;k++){let cross=0;for(let i=k;i<z.length;i++)cross+=z[i]!*z[i-k]!
    const r=cross/den;if(r<=0)break;sum+=r;used++}
  return {effectiveN:Math.max(1,Math.min(z.length,z.length/(1+2*sum))),usedLags:used,method:'positive autocorrelation truncation'}
}
/** Seeded circular moving-block bootstrap of the mean (percentile interval).
 * Fixed block size chosen ex ante, no independence or coverage guarantee. */
export function blockBootstrap(x:readonly number[],blockSize:number,reps:number,seed:number,alpha=.05){
  series(x,4);check(Number.isInteger(blockSize)&&blockSize>=1&&blockSize<x.length&&Number.isInteger(reps)&&reps>=100&&reps<=10000&&x.length*reps<=2000000&&Number.isInteger(seed)&&seed>0&&seed<=0xffffffff&&finite(alpha)&&alpha>0&&alpha<1,'bootstrap bounds')
  let state=seed>>>0
  function next(){state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296}
  const samples:number[]=[]
  for(let r=0;r<reps;r++){let n=0,total=0;while(n<x.length){const start=Math.floor(next()*x.length);for(let j=0;j<blockSize&&n<x.length;j++,n++)total+=x[(start+j)%x.length]!}samples.push(total/n)}
  check(samples.every(finite),'bootstrap overflow')
  samples.sort((a,b)=>a-b)
  return {mean:mean(x),low:quantile(samples,alpha/2),high:quantile(samples,1-alpha/2),blockSize,reps,seed,method:'circular block percentile'}
}
