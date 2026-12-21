import {createHash} from 'node:crypto'

export type PairBar={date:string;leftClose:number;rightClose:number;leftKnownAt:string;rightKnownAt:string;sourceHash:string}
export type PairInput={leftSymbol:string;rightSymbol:string;feed:'US_DAILY';currency:'USD';interval:'1d';benchmark:'SPY';priceBasis:string;universeHash:string;asOf:string;bars:readonly PairBar[]}
export type StatArbConfig={trainBars:number;validationBars:number;kalmanQ:number;kalmanR:number}
const finite=Number.isFinite
const digest=(s:string)=>/^[a-f0-9]{64}$/.test(s)
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function req(x:unknown,m:string):asserts x{if(!x)throw Error('UQT004: '+m)}
function dateOk(s:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s}
function mean(v:readonly number[]){req(v.length>0,'empty sample');return v.reduce((a,b)=>a+b,0)/v.length}
function invert2(a:number,b:number,c:number,d:number){const det=a*d-b*c;req(finite(det)&&Math.abs(det)>1e-12,'singular Johansen matrix');return [d/det,-b/det,-c/det,a/det] as const}
function multiply2(a:readonly number[],b:readonly number[]){return [a[0]!*b[0]!+a[1]!*b[2]!,a[0]!*b[1]!+a[1]!*b[3]!,a[2]!*b[0]!+a[3]!*b[2]!,a[2]!*b[1]!+a[3]!*b[3]!] as const}
export function fitOls(y:readonly number[],x:readonly number[]){
 req(y.length===x.length&&y.length>=3&&y.every(finite)&&x.every(finite),'OLS input')
 const xm=mean(x),ym=mean(y),xx=x.reduce((s,v)=>s+(v-xm)**2,0)
 req(xx>1e-12,'degenerate OLS regressor')
 const beta=x.reduce((s,v,i)=>s+(v-xm)*(y[i]!-ym),0)/xx,intercept=ym-beta*xm,residuals=y.map((v,i)=>v-intercept-beta*x[i]!)
 const sse=residuals.reduce((s,v)=>s+v*v,0),sst=y.reduce((s,v)=>s+(v-ym)**2,0)
 return {intercept,beta,residuals,r2:sst>1e-12?1-sse/sst:null}
}
/** No-lag residual ADF t statistic. No p-value/critical-value claim is made. */
export function engleGrangerResidualAdf(residuals:readonly number[]){
 req(residuals.length>=10&&residuals.every(finite),'ADF sample')
 const dx=residuals.slice(1).map((v,i)=>v-residuals[i]!),lag=residuals.slice(0,-1)
 const fit=fitOls(dx,lag),m=dx.length,xm=mean(lag),xx=lag.reduce((s,v)=>s+(v-xm)**2,0),sse=fit.residuals.reduce((s,v)=>s+v*v,0)
 req(m>2&&xx>1e-12,'ADF degeneracy')
 const se=Math.sqrt((sse/(m-2))/xx)
 req(se>0&&finite(se),'ADF standard error')
 return {gamma:fit.beta,tStatistic:fit.beta/se,halfLifeBars:fit.beta<0?-Math.LN2/fit.beta:null,lagOrder:0,deterministic:'constant',pValue:null,criticalValue:null}
}
/** Two-variable, no-lag Johansen trace statistic. Critical values/p-values are intentionally absent. */
export function johansenTrace(logLeft:readonly number[],logRight:readonly number[]){
 req(logLeft.length===logRight.length&&logLeft.length>=12&&logLeft.every(finite)&&logRight.every(finite),'Johansen sample')
 const dl=logLeft.slice(1).map((v,i)=>v-logLeft[i]!),dr=logRight.slice(1).map((v,i)=>v-logRight[i]!)
 const yl=logLeft.slice(0,-1),yr=logRight.slice(0,-1),n=dl.length
 const s00=[dl.reduce((s,v)=>s+v*v,0),dl.reduce((s,v,i)=>s+v*dr[i]!,0),dl.reduce((s,v,i)=>s+v*dr[i]!,0),dr.reduce((s,v)=>s+v*v,0)] as const
 const s11=[yl.reduce((s,v)=>s+v*v,0),yl.reduce((s,v,i)=>s+v*yr[i]!,0),yl.reduce((s,v,i)=>s+v*yr[i]!,0),yr.reduce((s,v)=>s+v*v,0)] as const
 const s10=[yl.reduce((s,v,i)=>s+v*dl[i]!,0),yl.reduce((s,v,i)=>s+v*dr[i]!,0),yr.reduce((s,v,i)=>s+v*dl[i]!,0),yr.reduce((s,v,i)=>s+v*dr[i]!,0)] as const
 const s01=[s10[0],s10[2],s10[1],s10[3]] as const
 const a=multiply2(multiply2(multiply2(invert2(...s11),s10),invert2(...s00)),s01)
 const tr=a[0]+a[3],det=a[0]*a[3]-a[1]*a[2],disc=Math.max(0,tr*tr-4*det)
 const eig=[(tr+Math.sqrt(disc))/2,(tr-Math.sqrt(disc))/2].map(x=>Math.max(0,Math.min(1-1e-12,x)))
 return {trace:-n*(Math.log1p(-eig[0]!)+Math.log1p(-eig[1]!)),eigenvalues:eig,observations:n,lagOrder:0,deterministic:'none',rankInference:'UNKNOWN' as const,pValue:null,criticalValue:null}
}
export function kalmanHedgeRatio(y:readonly number[],x:readonly number[],q:number,r:number){
 req(y.length===x.length&&y.length>=3&&y.every(finite)&&x.every(finite)&&finite(q)&&q>0&&finite(r)&&r>0,'Kalman input')
 let a=y[0]!-x[0]!,b=1,p00=1000,p01=0,p11=1000
 const beta:number[]=[],intercept:number[]=[]
 for(let i=0;i<y.length;i++){
  p00+=q;p11+=q
  const h0=1,h1=x[i]!,innovation=y[i]!-h0*a-h1*b,s=h0*h0*p00+2*h0*h1*p01+h1*h1*p11+r
  req(s>1e-12&&finite(s),'Kalman innovation covariance')
  const k0=(p00*h0+p01*h1)/s,k1=(p01*h0+p11*h1)/s,old00=p00,old01=p01,old11=p11
  a+=k0*innovation;b+=k1*innovation
  p00=old00-k0*(h0*old00+h1*old01);p01=old01-k0*(h0*old01+h1*old11);p11=old11-k1*(h0*old01+h1*old11)
  beta.push(b);intercept.push(a)
 }
 return {beta,intercept}
}
export function pcaResidual(logLeft:readonly number[],logRight:readonly number[]){
 req(logLeft.length===logRight.length&&logLeft.length>=4&&logLeft.every(finite)&&logRight.every(finite),'PCA sample')
 const x=logLeft.slice(1).map((v,i)=>v-logLeft[i]!),y=logRight.slice(1).map((v,i)=>v-logRight[i]!),xm=mean(x),ym=mean(y)
 let xx=0,yy=0,xy=0
 for(let i=0;i<x.length;i++){const a=x[i]!-xm,b=y[i]!-ym;xx+=a*a;yy+=b*b;xy+=a*b}
 const total=xx+yy;req(total>1e-12,'PCA zero variance')
 const theta=0.5*Math.atan2(2*xy,xx-yy),ux=Math.cos(theta),uy=Math.sin(theta),lambda=(xx+yy+Math.sqrt((xx-yy)**2+4*xy*xy))/2
 const residuals=x.map((v,i)=>-uy*(v-xm)+ux*(y[i]!-ym))
 return {pc1:[ux,uy] as const,pc1VarianceShare:lambda/total,residuals,observations:x.length}
}
function validate(input:PairInput,c:StatArbConfig){
 req(input.leftSymbol&&input.rightSymbol&&input.leftSymbol!==input.rightSymbol,'pair identity')
 req(input.feed==='US_DAILY'&&input.currency==='USD'&&input.interval==='1d'&&input.benchmark==='SPY'&&input.priceBasis&&digest(input.universeHash),'US data contract')
 req(dateOk(input.asOf)&&input.bars.length>=c.trainBars+c.validationBars,'as-of or sample size')
 req(Number.isSafeInteger(c.trainBars)&&c.trainBars>=12&&Number.isSafeInteger(c.validationBars)&&c.validationBars>=2&&finite(c.kalmanQ)&&c.kalmanQ>0&&finite(c.kalmanR)&&c.kalmanR>0,'config')
 let prior=''
 for(const bar of input.bars){
  req(dateOk(bar.date)&&bar.date<=input.asOf&&bar.date>prior,'duplicate/out-of-order/future session');prior=bar.date
  req(dateOk(bar.leftKnownAt)&&dateOk(bar.rightKnownAt)&&bar.leftKnownAt<=bar.date&&bar.rightKnownAt<=bar.date,'future-known price')
  req(finite(bar.leftClose)&&finite(bar.rightClose)&&bar.leftClose>0&&bar.rightClose>0&&digest(bar.sourceHash),'price/source')
 }
 return input.bars
}
/** Research-only rolling diagnostics. It computes no position, trade, or locked-OOS result. */
export function runStatArb(input:PairInput,c:StatArbConfig){
 const bars=validate(input,c),folds=[]
 for(let start=c.trainBars;start+c.validationBars<=bars.length;start+=c.validationBars){
  const train=bars.slice(start-c.trainBars,start),validation=bars.slice(start,start+c.validationBars)
  const y=train.map(b=>Math.log(b.leftClose)),x=train.map(b=>Math.log(b.rightClose)),ols=fitOls(y,x)
  const kalman=kalmanHedgeRatio(y,x,c.kalmanQ,c.kalmanR),eg=engleGrangerResidualAdf(ols.residuals)
  const jt=johansenTrace(y,x),pca=pcaResidual(y,x)
  const validationResiduals=validation.map(b=>Math.log(b.leftClose)-ols.intercept-ols.beta*Math.log(b.rightClose)),residualMean=mean(ols.residuals),residualStd=Math.sqrt(mean(ols.residuals.map(v=>(v-residualMean)**2)))
  folds.push({trainStart:train[0]!.date,trainEnd:train.at(-1)!.date,validationStart:validation[0]!.date,validationEnd:validation.at(-1)!.date,ols:{intercept:ols.intercept,beta:ols.beta,r2:ols.r2,residualStd},kalman:{lastIntercept:kalman.intercept.at(-1)!,lastBeta:kalman.beta.at(-1)!},engleGranger:eg,johansen:jt,pca:{pc1:pca.pc1,pc1VarianceShare:pca.pc1VarianceShare},validationResiduals,validationSpreadZ:residualStd>1e-12?validationResiduals.map(v=>(v-residualMean)/residualStd):null})
 }
 req(folds.length>0,'no chronological fold')
 return {hash:hash({input,c}),folds,lockedOos:'NOT_READ_NOT_CONSUMED' as const,borrow:'NOT_EVALUATED_RESEARCH_ONLY' as const,ordersEnabled:false,activated:false}
}
