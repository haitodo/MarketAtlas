import type {Financials,Row} from './model'

// Currency amounts and share counts in millions. Rates are percentage points
// at the UI boundary, including the values returned by the inverse functions.
export type Bridge={
  cash?:number,debt?:number,debtPart?:[string,number],securities?:number,otherClaims?:number,end?:string,url?:string,note?:string,
  shares?:number,shareEnd?:string,shareBasis?:'reviewed'|'filing'|'estimate',shareUrl?:string
}
export type Basis={sales:number,margin:number,shares:number,netDebt:number,other:number,price:number}
export type Scenario={growth:number,target:number,wacc:number,years:number,terminal:number,roic:number,tax:number,turnover:number}
export type ReverseKey='growth'|'target'|'wacc'
export const limits:Record<keyof Scenario,[number,number,number]>={
  growth:[-50,100,.1],target:[.1,100,.1],wacc:[2,30,.05],years:[3,15,1],
  terminal:[0,6,.1],roic:[1,60,.5],tax:[0,60,.5],turnover:[.1,10,.1]
}
export const clamp=(k:keyof Scenario,v:number)=>Math.max(limits[k][0],Math.min(limits[k][1],v))
export function initialScenario(row:Row,margin:number|null):Scenario{
  const growth=row.values.sales_cagr_3y??row.values.revenue_yoy_pct??5
  return {
    growth:clamp('growth',Math.round(growth*10)/10),
    target:margin!=null&&margin>0?clamp('target',Math.round(margin*10)/10):10,
    wacc:9,years:10,terminal:2,roic:12,tax:25,turnover:2
  }
}
type Period={sales:number,margin:number,end:string}
const date=(n:number)=>String(n).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
export function operatingPeriods(r:Row,data:Financials){
  const series=data.network?.h[r.ticker]?.q??[]
  const v=r.values,end=r.finance?.end
  const sales=r.comparison?.y?.fields.includes('revenue_ttm_usd_m')?null:v.revenue_ttm_usd_m,margin=v.operating_margin_pct
  const annual:Period|null=end&&sales!=null&&sales>0&&margin!=null?{sales,margin,end}:null
  function sumFour(q:typeof series):Period|null{
    if(q.length!==4||!q.every(([d,s,op],i)=>{
      const days=i?(Date.parse(date(d))-Date.parse(date(q[i-1][0])))/86400000:90
      return days>=74&&days<=105&&s!=null&&s>0&&op!=null
    }))return null
    const total=q.reduce((a,p)=>a+p[1]!,0)
    return {sales:total,margin:100*q.reduce((a,p)=>a+p[2]!,0)/total,end:date(q[3][0])}
  }
  let ttm=sumFour(series.slice(-4))
  if(ttm&&((end&&ttm.end.slice(0,7)<end)||ttm.end>data.asOf))ttm=null
  // Validate quarterly coverage against the most recent overlapping annual
  // filing, even when the trailing window ends several quarters later.
  let conflict=false
  if(annual&&ttm){
    const idx=series.findIndex(q=>date(q[0]).slice(0,7)===annual.end)
    const reference=idx>=3?sumFour(series.slice(idx-3,idx+1)):null
    if(reference&&(Math.abs(reference.sales/annual.sales-1)>.01||Math.abs(reference.margin-annual.margin)>1)){
      conflict=true
      ttm=null
    }
  }
  return {annual,ttm,conflict}
}

export function hasDcfBasis(row:Row,data:Financials){
  const bridge=row.finance?.dcf
  if(row.market?.valuationIssue||!bridge?.shares||bridge.cash==null||bridge.debt==null||
      !((row.market?.price??row.market?.dailyQuote?.price)>0))return false
  const periods=operatingPeriods(row,data)
  return !!(periods.ttm||periods.annual)
}

export function invalidScenario(s:Scenario){
  for(const k of Object.keys(limits) as (keyof Scenario)[]){
    if(!Number.isFinite(s[k])||clamp(k,s[k])!==s[k])return '前提を入力範囲内にしてください。'
  }
  if(!Number.isInteger(s.years))return '予測期間は年単位で指定してください。'
  if(s.wacc<=s.terminal)return '割引率を永久成長率より高くしてください。'
  if(s.roic<=s.terminal)return '安定期の再投資率が100%以上です。安定期ROICを永久成長率より高くしてください。'
  return null
}
const rate=(p:number)=>1+p/100
type Operations=Pick<Basis,'sales'|'margin'>
const marginAt=(b:Operations,s:Scenario,t:number)=>b.margin+(s.target-b.margin)*t/s.years
const afterTax=(m:number,s:Scenario)=>(m-Math.max(0,m)*s.tax/100)/100
const stableCashRate=(s:Scenario)=>rate(s.terminal)*afterTax(s.target,s)*(1-s.terminal/s.roic)
export function forecast(b:Operations,s:Scenario){
  if(invalidScenario(s)||!Number.isFinite(b.sales)||!Number.isFinite(b.margin)||b.sales<=0)return null
  let sales=b.sales,explicit=0
  const years=[]
  for(let year=1;year<=s.years;year++){
    const previous=sales
    sales*=rate(s.growth)
    const margin=marginAt(b,s,year),ebit=sales*margin/100
    const nopat=sales*afterTax(margin,s)
    const reinvest=Math.max(0,sales-previous)/s.turnover
    const fcff=nopat-reinvest,pv=fcff/Math.pow(rate(s.wacc),year)
    explicit+=pv
    years.push({year,sales,margin,ebit,nopat,reinvest,fcff,pv})
  }
  const nextFCFF=sales*stableCashRate(s)
  const terminalValue=nextFCFF/((s.wacc-s.terminal)/100)
  const terminalPV=terminalValue/Math.pow(rate(s.wacc),s.years)
  const ev=explicit+terminalPV
  if(!Number.isFinite(ev))return null
  return {years,explicit,terminalPV,nextFCFF,terminalValue,ev,terminalShare:ev>0?100*terminalPV/ev:null}
}
export function project(b:Basis,s:Scenario){
  if(!Object.values(b).every(Number.isFinite)||b.shares<=0||b.price<=0)return null
  const cash=forecast(b,s)
  if(!cash)return null
  const equity=cash.ev-b.netDebt+b.other
  const price=equity/b.shares
  if(!Number.isFinite(price))return null
  return {...cash,equity,price,gap:100*(price/b.price-1)}
}

// Growth can destroy value when new sales consume too much capital. Partition
// the polynomial at all stationary points before bracketing each root, so a
// tangent or a second solution is not lost to a monotonicity assumption.
function bisect(fn:(x:number)=>number,lo:number,hi:number){
  const positive=fn(lo)>0
  for(let i=0;i<60;i++){
    const mid=(lo+hi)/2,y=fn(mid)
    if(y===0)return mid
    if((y>0)===positive)lo=mid
    else hi=mid
  }
  return (lo+hi)/2
}
function distinct(values:number[]){
  return values.sort((a,b)=>a-b).filter((v,i,vs)=>!i||Math.abs(v-vs[i-1])>1e-7)
}
function roots(coef:number[],lo:number,hi:number):number[]{
  while(coef.length>1&&coef.at(-1)===0)coef.pop()
  if(coef.length<=1)return []
  const f=(x:number)=>coef.reduceRight((a,c)=>a*x+c,0)
  const points=[lo,...roots(coef.slice(1).map((v,i)=>v*(i+1)),lo,hi),hi]
  const found:number[]=[]
  for(let i=0;i<points.length;i++){
    const x=points[i],y=f(x)
    const error=coef.reduceRight((a,c)=>a*Math.abs(x)+Math.abs(c),0)*1e-12
    if(Math.abs(y)<=error)found.push(x)
    if(i&&y*f(points[i-1])<0)found.push(bisect(f,points[i-1],x))
  }
  return distinct(found)
}
function verified(b:Basis,s:Scenario,key:ReverseKey,values:number[]){
  return distinct(values.map(v=>clamp(key,v)).filter(v=>{
    const check=project(b,{...s,[key]:v})
    return check&&Math.abs(check.price-b.price)<=Math.max(b.price,1)*1e-7
  })).sort((a,b)=>Math.abs(a-s[key])-Math.abs(b-s[key]))
}

// Cross-sectional screening only needs the growth roots.
export function reverseGrowth(b:Basis,s:Scenario){
  if(invalidScenario(s)||b.price<=0||b.sales<=0||b.shares<=0)return []
  const requiredEV=b.price*b.shares+b.netDebt-b.other
  const n=s.years
  // For x=1+growth the reinvestment term is sales0*(x^t-x^(t-1))/turnover
  // when sales increase. Do not assume asset liquidation on a decline.
  function growthRoots(investing:boolean){
    const coef=Array<number>(n+1).fill(0)
    coef[0]=-requiredEV
    for(let t=1;t<=n;t++){
      const pv=b.sales/Math.pow(rate(s.wacc),t)
      coef[t]+=pv*afterTax(marginAt(b,s,t),s)
      if(investing){coef[t]-=pv/s.turnover;coef[t-1]+=pv/s.turnover}
    }
    coef[n]+=b.sales*stableCashRate(s)*100/(s.wacc-s.terminal)/Math.pow(rate(s.wacc),n)
    return roots(coef,investing?1:rate(limits.growth[0]),investing?rate(limits.growth[1]):1)
  }
  return verified(b,s,'growth',[...growthRoots(false),...growthRoots(true)].map(x=>(x-1)*100))
}

export function reverse(b:Basis,s:Scenario){
  const run=project(b,s)
  if(!run)return null
  const requiredEV=b.price*b.shares+b.netDebt-b.other
  const n=s.years
  const delta=(target:number)=>project(b,{...s,target})!.price-b.price
  const [low,high]=limits.target
  const target=delta(low)===0?[low]:delta(high)===0?[high]:
    delta(low)<0&&delta(high)>0?[bisect(delta,low,high)]:[]
  // x=1/(1+WACC). Multiply the price error by 1-(1+g_terminal)*x.
  const discount=Array<number>(n+2).fill(0)
  const cash=[-requiredEV,...run.years.map(y=>y.fcff)]
  cash.forEach((v,t)=>{discount[t]+=v;discount[t+1]-=v*rate(s.terminal)})
  discount[n+1]+=run.nextFCFF
  const wacc=roots(discount,1/rate(limits.wacc[1]),1/rate(Math.max(limits.wacc[0],s.terminal)))
    .map(x=>(1/x-1)*100)
  return {growth:reverseGrowth(b,s),target:verified(b,s,'target',target),wacc:verified(b,s,'wacc',wacc)}
}
