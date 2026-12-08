import type { UsOptionRecommendation,UsOptionView } from './us-market.ts'
export const optionDashboardTabs=['overview','positions','decisions','research','settings'] as const
export type OptionDashboardTab=typeof optionDashboardTabs[number]
export interface OptionRecordFilter {
 query:string
 side:'ALL'|'CALL'|'PUT'
 status:'ALL'|'OPEN'|'CLOSED'
 feed:'ALL'|'opra'|'indicative'
 strategy:string
}
export const emptyOptionFilter:OptionRecordFilter={query:'',side:'ALL',status:'ALL',feed:'ALL',strategy:'ALL'}
export function filterOptionRecords(records:readonly UsOptionRecommendation[],filter:OptionRecordFilter){
 const q=filter.query.trim().toUpperCase()
 return records.filter(r=>(!q||r.symbol.toUpperCase().includes(q)||r.contract.symbol.toUpperCase().includes(q))&&
 (filter.side==='ALL'||r.contract.side===filter.side)&&
 (filter.status==='ALL'||(filter.status==='OPEN'?r.status==='OPEN':r.status!=='OPEN'))&&
 (filter.feed==='ALL'||r.optionFeed===filter.feed)&&(filter.strategy==='ALL'||r.strategy===filter.strategy))
 .sort((a,b)=>Number(b.status==='OPEN')-Number(a.status==='OPEN')||b.at.localeCompare(a.at)||a.id.localeCompare(b.id))
}
export function optionDashboardControl(view:UsOptionView|undefined,connected:boolean){
 return connected&&view?.access?.mode==='LOCAL'&&view.access.canControl===true
}
export function optionDashboardSummary(view:UsOptionView|undefined){
 if(!view)return null
 const open=view.records.filter(r=>r.status==='OPEN')
 return {open:open.length,calls:open.filter(r=>r.contract.side==='CALL').length,puts:open.filter(r=>r.contract.side==='PUT').length,
 alerts:open.filter(r=>!!r.monitoring?.alerts.length).length,completed:view.scan?.outcomes.length??null,total:view.scan?.total??null}
}
