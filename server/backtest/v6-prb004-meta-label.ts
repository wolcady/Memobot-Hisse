/** Research-only meta-label challenger. It may score an existing signal, but cannot create or execute one. */
export type Prb004Engine = 'BIST' | 'US' | 'OPT'
export type MetaLabelSample = {
  sampleId: string
  engine: Prb004Engine
  instrumentId: string
  decisionAt: number
  labelKnownAt: number
  baseSignal: -1 | 0 | 1
  features: readonly number[]
  outcome: 0 | 1
}
export type MetaLabelInput = {
  engine: Prb004Engine
  instrumentId: string
  fitAsOf: number
  holdoutStart: number
  evaluationAsOf: number
  featureCount: number
  fit: readonly MetaLabelSample[]
  holdout: readonly MetaLabelSample[]
  minClassCount?: number
  acceptThreshold?: number
  rejectThreshold?: number
  reducedSize?: number
  forestTrees?: number
  seed?: number
}
export type MetaLabelAction = 'ACCEPT' | 'REJECT' | 'REDUCE' | 'ABSTAIN'
export type Challenger = 'logistic' | 'rf'
export type MetaLabelRow = { sampleId: string; probability: number; action: MetaLabelAction; sizeMultiplier: number }
export type MetaLabelMetrics = { brier: number; balancedAccuracy: number; positiveRecall: number; negativeRecall: number; positiveCount: number; negativeCount: number }
export type MetaLabelResult = {
  status: 'COMPARISON_READY' | 'ABSTAIN_INSUFFICIENT_CLASS' | 'ABSTAIN_INVALID_SPLIT'
  classWeights: { positive: number; negative: number } | null
  classCounts: { positive: number; negative: number }
  models: Partial<Record<Challenger, { metrics: MetaLabelMetrics; decisions: MetaLabelRow[] }>>
  externalChallengers: { lightgbm: 'NOT_RUN'; xgboost: 'NOT_RUN'; catboost: 'NOT_RUN' }
  note: string
}
const sigmoid = (x: number) => x < 0 ? Math.exp(x) / (1 + Math.exp(x)) : 1 / (1 + Math.exp(-x))
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
function validSample(row: MetaLabelSample, featureCount: number) {
  return !!row.sampleId && Number.isFinite(row.decisionAt) && Number.isFinite(row.labelKnownAt) &&
    row.baseSignal !== 0 && row.features.length === featureCount && row.features.every(Number.isFinite) &&
    (row.outcome === 0 || row.outcome === 1)
}
function predictLogistic(fit: readonly MetaLabelSample[], rows: readonly MetaLabelSample[], weights: {positive:number;negative:number}, featureCount: number) {
  const means = Array.from({length:featureCount},(_,j)=>fit.reduce((s,r)=>s+r.features[j],0)/fit.length)
  const scales = means.map((mean,j)=>Math.sqrt(fit.reduce((s,r)=>s+(r.features[j]-mean)**2,0)/fit.length) || 1)
  const x=(r:MetaLabelSample)=>[1,...r.features.map((v,j)=>clamp((v-means[j])/scales[j],-8,8))]
  let beta=Array(featureCount+1).fill(0)
  const lambda=.01
  for(let step=0;step<500;step++) {
    const grad=Array(featureCount+1).fill(0), h=Array.from({length:featureCount+1},()=>Array(featureCount+1).fill(0))
    for(const row of fit) {
      const xx=x(row), p=sigmoid(beta.reduce((s,b,j)=>s+b*xx[j],0)), w=row.outcome?weights.positive:weights.negative, err=w*(row.outcome-p), v=w*p*(1-p)
      for(let i=0;i<beta.length;i++){grad[i]+=err*xx[i];for(let j=0;j<beta.length;j++)h[i][j]+=v*xx[i]*xx[j]}
    }
    for(let j=1;j<beta.length;j++){grad[j]-=lambda*beta[j];h[j][j]+=lambda}
    for(let col=0;col<beta.length;col++) {
      let pivot=col;for(let r=col+1;r<beta.length;r++)if(Math.abs(h[r][col])>Math.abs(h[pivot][col]))pivot=r
      if(Math.abs(h[pivot][col])<1e-10)continue
      ;[h[col],h[pivot]]=[h[pivot],h[col]];[grad[col],grad[pivot]]=[grad[pivot],grad[col]]
      const d=h[col][col];for(let j=col;j<beta.length;j++)h[col][j]/=d;grad[col]/=d
      for(let r=0;r<beta.length;r++)if(r!==col){const f=h[r][col];for(let j=col;j<beta.length;j++)h[r][j]-=f*h[col][j];grad[r]-=f*grad[col]}
    }
    const delta=grad;beta=beta.map((b,j)=>clamp(b+delta[j],-20,20));if(Math.max(...delta.map(Math.abs))<1e-7)break
  }
  return rows.map(r=>sigmoid(beta.reduce((s,b,j)=>s+b*x(r)[j],0)))
}
function predictForest(fit: readonly MetaLabelSample[], rows: readonly MetaLabelSample[], weights:{positive:number;negative:number}, featureCount:number, treeCount:number, seed:number) {
  // Deterministic bootstrap of depth-one trees; each stump is a bounded, transparent RF baseline.
  const stumps:{feature:number;threshold:number;left:number;right:number}[]=[]
  let state=seed>>>0;const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296}
  for(let t=0;t<treeCount;t++) {
    const bag=Array.from({length:fit.length},()=>fit[Math.floor(random()*fit.length)])
    let best={loss:Infinity,feature:0,threshold:0,left:.5,right:.5}
    for(let f=0;f<featureCount;f++) {
      const sorted=[...new Set(bag.map(r=>r.features[f]))].sort((a,b)=>a-b)
      for(let k=1;k<sorted.length;k++) {
        const threshold=(sorted[k-1]+sorted[k])/2, sides=[bag.filter(r=>r.features[f]<=threshold),bag.filter(r=>r.features[f]>threshold)]
        if(sides.some(s=>!s.length))continue
        const probs=sides.map(side=>side.reduce((a,r)=>a+(r.outcome?weights.positive:weights.negative)*r.outcome,0)/side.reduce((a,r)=>a+(r.outcome?weights.positive:weights.negative),0))
        const loss=sides.reduce((sum,side,i)=>sum+side.reduce((v,r)=>{const p=probs[i],w=r.outcome?weights.positive:weights.negative;return v+w*(r.outcome-p)**2},0),0)
        if(loss<best.loss)best={loss,feature:f,threshold,left:probs[0],right:probs[1]}
      }
    }
    if(best.loss===Infinity){const p=bag.reduce((a,r)=>a+(r.outcome?weights.positive:weights.negative)*r.outcome,0)/bag.reduce((a,r)=>a+(r.outcome?weights.positive:weights.negative),0);best={loss:0,feature:0,threshold:Infinity,left:p,right:p}}
    stumps.push(best)
  }
  return rows.map(row=>stumps.reduce((s,tree)=>s+(row.features[tree.feature]<=tree.threshold?tree.left:tree.right),0)/stumps.length)
}
function decisions(rows:readonly MetaLabelSample[], probabilities:number[], accept:number,reject:number,reduced:number):MetaLabelRow[] {
  return rows.map((row,i)=>{const p=probabilities[i];const action:MetaLabelAction=p>=accept?'ACCEPT':p<=reject?'REJECT':'REDUCE';return {sampleId:row.sampleId,probability:p,action,sizeMultiplier:action==='ACCEPT'?1:action==='REDUCE'?reduced:0}})
}
function metrics(rows:readonly MetaLabelSample[], probabilities:number[], ds:MetaLabelRow[]):MetaLabelMetrics {
  let tp=0,tn=0,fp=0,fn=0
  rows.forEach((r,i)=>{const predicted=ds[i].action==='ACCEPT';if(predicted&&r.outcome)tp++;else if(predicted)fp++;else if(r.outcome)fn++;else tn++})
  const positiveRecall=tp/(tp+fn),negativeRecall=tn/(tn+fp)
  return {brier:probabilities.reduce((s,p,i)=>s+(p-rows[i].outcome)**2,0)/rows.length,balancedAccuracy:(positiveRecall+negativeRecall)/2,positiveRecall,negativeRecall,positiveCount:tp+fn,negativeCount:tn+fp}
}
export function compareMetaLabels(input:MetaLabelInput):MetaLabelResult {
  const emptyCounts={positive:0,negative:0},externalChallengers={lightgbm:'NOT_RUN' as const,xgboost:'NOT_RUN' as const,catboost:'NOT_RUN' as const}
  const abstain=(status:MetaLabelResult['status'],counts=emptyCounts):MetaLabelResult=>({status,classWeights:null,classCounts:counts,models:{},externalChallengers,note:'Research-only synthetic/observational contract. No production, real-OOS or economic claim.'})
  if(!['BIST','US','OPT'].includes(input.engine)||!input.instrumentId||!Number.isInteger(input.featureCount)||input.featureCount<1||input.featureCount>32||!Number.isFinite(input.fitAsOf)||!Number.isFinite(input.holdoutStart)||!Number.isFinite(input.evaluationAsOf)||input.fitAsOf>=input.holdoutStart||input.holdoutStart>input.evaluationAsOf)return abstain('ABSTAIN_INVALID_SPLIT')
  const min=input.minClassCount??20,accept=input.acceptThreshold??.65,reject=input.rejectThreshold??.35,reduced=input.reducedSize??.5,trees=input.forestTrees??25
  if(!Number.isInteger(min)||min<1||!(reject>=0&&reject<accept&&accept<=1)||!(reduced>0&&reduced<1)||!Number.isInteger(trees)||trees<1||trees>100)return abstain('ABSTAIN_INVALID_SPLIT')
  const fit=[...input.fit],hold=[...input.holdout]
  if(fit.some(r=>!validSample(r,input.featureCount)||r.engine!==input.engine||r.instrumentId!==input.instrumentId||r.decisionAt>input.fitAsOf||r.labelKnownAt>input.fitAsOf)||hold.some(r=>!validSample(r,input.featureCount)||r.engine!==input.engine||r.instrumentId!==input.instrumentId||r.decisionAt<input.holdoutStart||r.labelKnownAt>input.evaluationAsOf)||new Set([...fit,...hold].map(r=>r.sampleId)).size!==fit.length+hold.length)return abstain('ABSTAIN_INVALID_SPLIT')
  const positive=fit.filter(r=>r.outcome===1).length,negative=fit.length-positive,counts={positive,negative}
  if(positive<min||negative<min||!hold.length)return abstain('ABSTAIN_INSUFFICIENT_CLASS',counts)
  const classWeights={positive:fit.length/(2*positive),negative:fit.length/(2*negative)}
  const acceptT=accept,rejectT=reject,reduceSize=reduced,seed=input.seed??17
  const logistic=predictLogistic(fit,hold,classWeights,input.featureCount),forest=predictForest(fit,hold,classWeights,input.featureCount,trees,seed)
  const logDecisions=decisions(hold,logistic,acceptT,rejectT,reduceSize),forestDecisions=decisions(hold,forest,acceptT,rejectT,reduceSize)
  return {status:'COMPARISON_READY',classWeights,classCounts:counts,models:{logistic:{metrics:metrics(hold,logistic,logDecisions),decisions:logDecisions},rf:{metrics:metrics(hold,forest,forestDecisions),decisions:forestDecisions}},externalChallengers,note:'Logistic and bounded depth-one RF are fit on the chronological fit partition with inverse-frequency class weights. Challenger metrics are diagnostics only; no winner is selected.'}
}
