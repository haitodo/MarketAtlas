import {clamp,initialScenario,invalidScenario,operatingPeriods,project,reverseGrowth,type Basis,type Scenario} from './dcf.ts'
import type {Row,Financials} from './model'

export type Estimate={growth?:number,avg:number,base?:number,n:number,currency:string,low?:number,high?:number}
export type SalesEstimates={current?:Estimate,next?:Estimate,observed:string,source?:'CSV',cik?:string,periodEnd?:string}
export function estimateIssue(est:SalesEstimates|undefined,checked:string,filed?:string|null,annual?:string|null){
  if(!est)return '予想不足'
  const age=(Date.parse(checked)-Date.parse(est.observed))/86400000
  if(!Number.isFinite(age)||age>45||age< -1)return '予想が期限切れ'
  if(filed&&est.observed<filed)return '通期提出前の予想'
  if(est.periodEnd&&(est.periodEnd<checked||annual&&est.periodEnd.slice(0,7)<=annual))return '予想対象期が終了'
  return ''
}
export type Estimates=Record<string,SalesEstimates>
export const references={
  both:'実績・予想の高い方',past:'過去3年',last:'通期前年比',current:'今期予想',next:'翌期予想',two:'予想2年',upper:'予想2年上限'
}
export type Reference=keyof typeof references
export type Terms=Omit<Scenario,'growth'|'target'>&{shift:number,zeroDebt:boolean}
export const standardTerms:Terms={years:10,wacc:9,terminal:2,tax:25,turnover:2,roic:12,shift:0,zeroDebt:false}
export type Launch={id:string,scenario:Scenario,zeroDebt:boolean}
export type SortKey='ticker'|'gap'|'required'|'past'|'current'|'next'|'two'|'upper'|'cap'|'count'|'last'|'benchmark'|'target'|'relaxedGap'
export type Mode='comparable'|'excess'|'stress'|'below'|'incomplete'|'all'
export type View={
  ref:Reference,minCount:number,threshold:number,sector:string,query:string,mode:Mode,
  cap:number,caution:boolean,reported:boolean,sort:SortKey,desc:boolean,region:Set<string>|null,
  linear:boolean,reason:string
}
export const standardView:View={
  ref:'both',minCount:3,threshold:5,sector:'',query:'',mode:'comparable',cap:0,
  caution:false,reported:false,sort:'gap',desc:true,region:null,linear:false,reason:''
}
const round=(x:number)=>Math.round(x*1e6)/1e6
export function prepareStock(row:Row,f:Financials){
  const {ttm,annual,conflict}=operatingPeriods(row,f)
  const op=ttm??annual,bridge=row.finance?.dcf,stock=row.market
  const price=stock?.price??(stock?.live?null:stock?.dailyQuote?.price)??null
  const stamp=stock?.price!=null?[stock.quoteSource,stock.quoteTime].filter(Boolean).join(' · '):
    price?'保存終値 · '+stock?.dailyQuote?.day:'未取得'
  const shares=bridge?.shares??null
  const debt=bridge?.debt!=null&&bridge.cash!=null?round(bridge.debt-bridge.cash):null
  const other=round((bridge?.securities??0)-(bridge?.otherClaims??0))
  const missing:string[]=[]
  if(!(price>0))missing.push('株価')
  if(!op)missing.push('売上・営業利益率')
  if(!shares)missing.push('株数')
  const special=stock?.sector==='Finance'||stock?.industry==='Real Estate Investment Trusts'||stock?.kind==='SPAC候補'
  const caution=special?'金融・REIT等':op&&op.margin<=0?'赤字・利益ゼロ':op&&op.margin>100?'利益率100%超':''
  return {
    row,id:row.id,ticker:row.ticker,sector:row.groups.sector,cap:stock?.cap??null,
    price,stamp,shares,debt,other,missing,caution,op,conflict,period:op?(ttm?'直近4四半期 ':'通期 ')+op.end:'—',
    approximate:bridge?.shareBasis==='estimate',past:row.values.sales_cagr_3y??null,
    last:row.values.revenue_yoy_pct??null,initial:initialScenario(row,op?.margin??null)
  }
}

export type Stock=ReturnType<typeof prepareStock>
export function relaxedGrowth(e:ReturnType<typeof solve>){
  if(!e.base||e.reason)return null
  const s={...e.scenario,wacc:e.scenario.wacc-1,target:e.scenario.target+3}
  if(invalidScenario(s))return null
  const roots=reverseGrowth(e.base,s)
  if(roots.length!==1)return null
  const lo=project(e.base,{...s,growth:clamp('growth',roots[0]-.0001)})
  const hi=project(e.base,{...s,growth:clamp('growth',roots[0]+.0001)})
  return lo&&hi&&hi.price>lo.price?roots[0]:null
}
export function solve(stock:Stock,terms:Terms){
  const {op,price,shares,debt,other,initial}=stock
  const {zeroDebt,shift,...inputs}=terms
  const assumed=zeroDebt&&debt==null
  const target=clamp('target',initial.target+shift)
  const scenario={...initial,...inputs,target}
  const missing=[...stock.missing,...(debt==null&&!assumed?['純負債']:[])]
  const base:Basis|null=op&&price>0&&shares&&(debt!=null||assumed)?
    {sales:op.sales,margin:op.margin,price,shares,netDebt:debt??0,other}:null
  const invalid=invalidScenario(scenario)
  const roots=base&&!invalid?reverseGrowth(base,scenario):[]
  const required=roots.length===1?roots[0]:null
  // A falling price as growth rises does not describe a growth hurdle.
  const declining=base&&required!=null&&
    project(base,{...scenario,growth:clamp('growth',required+.0001)})!.price<=
    project(base,{...scenario,growth:clamp('growth',required-.0001)})!.price
  const reason=stock.row.market?.valuationIssue||stock.row.market?.dcfIssue||invalid||(missing.length?missing.join('・')+'のデータ不足':roots.length>1?'複数解':
    !roots.length?'範囲内に解なし':declining?'増収で価値低下':'')
  return {...stock,base,assumed,target,scenario,roots,required,reason}
}

export function forecastRates(e?:SalesEstimates){
  const a=e?.current,n=e?.next
  const current=a?.growth??null,next=n?.growth??null
  const linked=a&&n&&a.currency&&a.currency===n.currency&&a.base&&n.base&&a.base>0&&
    Math.abs(n.base/a.avg-1)<=.01&&current!=null&&next!=null
  const annualized=(amount?:number)=>linked&&amount&&amount>0?100*(Math.sqrt(amount/a!.base!)-1):null
  return {current,next,two:annualized(n?.avg),upper:annualized(n?.high),lower:annualized(n?.low)}
}

export function compare(stock:ReturnType<typeof solve>,ref:Reference,est:SalesEstimates|undefined,
  minCount:number,allowCaution:boolean,reported:boolean){
  const {current,next,two,upper,lower}=forecastRates(est)
  const {past,last,required}=stock
  const both=two!=null&&past!=null?Math.max(two,past):null
  const benchmark={current,next,two,upper,past,last,both}[ref]
  const count=ref==='current'?est?.current?.n:ref==='next'?est?.next?.n:
    two!=null?Math.min(est!.current!.n,est!.next!.n):undefined
  const forecast=ref!=='past'&&ref!=='last'
  const fin=stock.row.finance, m=stock.row.market
  const stale=forecast&&m?.live&&estimateIssue(est,m.checked,fin?.form==='10-Q'?null:fin?.filed,fin?.end)
  const why=stock.reason||stale||(!allowCaution&&stock.caution)||(reported&&stock.approximate?'株数概算':'')||
    (benchmark==null?((ref==='both'&&past==null)||!forecast?'実績不足':'予想不足'):
      forecast&&(count??0)<minCount?'予想人数不足':'')
  const gap=!why&&required!=null&&benchmark!=null?required-benchmark:null
  const relaxed=gap!=null?relaxedGrowth(stock):null
  const relaxedGap=relaxed!=null&&benchmark!=null?relaxed-benchmark:null
  return {...stock,current,next,two,upper,lower,est,count:count??null,benchmark,gap,why,relaxed,relaxedGap}
}
export type Entry=ReturnType<typeof compare>
export type Point=Entry&{gap:number,benchmark:number,required:number}
export const comparable=(v:Entry):v is Point=>v.gap!=null
export function filterList(entries:Entry[],v:View){
  const q=v.query.trim().toUpperCase()
  const pool=entries.filter(e=>(!q||e.ticker.includes(q)||e.row.name.toUpperCase().includes(q))&&
    (!v.cap||(e.cap??0)>=v.cap*1e9)&&(!v.region||v.region.has(e.id)))
  const selected=v.sector?pool.filter(r=>r.sector===v.sector):pool
  const ready=selected.filter(comparable)
  const excess=ready.filter(e=>e.gap>=v.threshold)
  const stress=excess.filter(e=>e.relaxedGap!=null&&e.relaxedGap>=v.threshold)
  const incomplete=selected.filter(e=>e.gap==null)
  const list=v.mode==='all'?selected:v.mode==='incomplete'?(v.reason?incomplete.filter(e=>e.why===v.reason):incomplete):
    v.mode==='excess'?excess:v.mode==='stress'?stress:v.mode==='below'?ready.filter(e=>e.gap<0):ready
  const sorted=list.slice().sort((a,b)=>{
    const x=a[v.sort],y=b[v.sort]
    if(x==null||y==null)return x==null&&y==null?a.ticker.localeCompare(b.ticker):x==null?1:-1
    const d=typeof x==='string'?x.localeCompare(String(y)):x-Number(y)
    return (v.desc?-d:d)||a.ticker.localeCompare(b.ticker)
  })
  return {pool,selected,ready,excess,stress,incomplete,sorted}
}
