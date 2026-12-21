import type {RankingDate,RankingConfig} from './v6-bqt003-ranking.ts'
import {fixture,h,asOf} from './v6-bqt002-fixture.ts'
const step=3600000
export function data():RankingDate[]{
 return Array.from({length:12},(_,i)=>{
  const base=fixture(12),at=asOf+i*step
  const input={...base,asOf:at,members:base.members.map((m,j)=>({...m,baseline:{knownAt:asOf,sourceHash:h,value:{fundamental:20+j,technical:40-j,combined:30}}}))}
  return {input,labels:input.members.map((m,j)=>({instrumentId:m.instrumentId,value:(j%3-1)*0.01+i*0.0001,end:at+1000,knownAt:at+2000,sourceHash:h}))}
 })
}
export const config:RankingConfig={asOf:asOf+20*step,sourceHash:h,initialTrain:4,validationSize:2,lockedStart:10,embargoMs:1000,topK:3,costBps:10,ridge:0.1,elasticL1:0.001,elasticL2:0.1}
