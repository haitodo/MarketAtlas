import type {Financial} from './Network'
import type {Capitalization} from './Valuation'
import type {FAxis,Financials,FinanceRow} from './model'

type N=number|null
type Cash=[dividend:N,buyback:N,dividendFiling:string|null,buybackFiling:string|null]
export type Payouts=Record<string,Record<number,Cash>>
export type Basis='net'|'fcf'|'cap'
export type PayoutYear={
 date:number,amounts:[N,N,N],net:N,fcf:N,cap:N,filings:(string|null)[]
}

// Input and output amounts are in millions of the reporting currency. A
// missing cash flow is not evidence that the company paid zero.
export function payoutHistory(years:Financial[],currency:string,payouts?:Payouts,caps?:Capitalization[]):PayoutYear[]{
 const cash=payouts?.[currency]
 const market=new Map(currency==='USD'?caps?.map(q=>[q[0],q[1]]):[])
 return years.map(([date,,,fcf,,net])=>{
   const [dividend,buyback,divFile,buyFile]=cash?.[date]??[null,null,null,null]
   const total=dividend!=null&&buyback!=null?dividend+buyback:null
   return {date,amounts:[dividend,buyback,total],net,fcf,cap:market.get(date)??null,filings:[divFile,buyFile]}
 })
}

export function payoutRates(row:PayoutYear,basis:Basis){
 const denominator=row[basis]
 return row.amounts.map(v=>v!=null&&denominator!=null&&denominator>0?100*v/denominator:null)
}

const definitions=[
 ['dividend_yield_fy','配当利回り','cap',0],
 ['payout_ratio_fy','配当性向','net',0],
 ['total_yield_fy','総還元利回り','cap',2],
 ['total_payout_fy','総還元性向','net',2],
 ['buyback_yield_fy','自社株買い利回り','cap',1],
 ['payout_fcf_fy','総還元額 / FCF','fcf',2],
] as const
export const payoutKeys=definitions.map(([key])=>key)
export const payoutAxes=():FAxis[]=>definitions.map(([key,label,basis,i])=>({
 key,label,unit:'percent',group:'株主還元',count:0,source:'SECの通期開示・企業別の決算履歴と期末時価総額',
 method:['配当支払額','自社株買い額','配当支払額と自社株買い額の合計'][i]+' ÷ '+
  ({net:'純利益',cap:'期末時価総額（米ドル建ての概算）',fcf:'フリーキャッシュフロー'})[basis]+
  '。発行体の直近通期実績。分母がゼロ以下の場合や必要な値が欠ける場合は空欄。'
}))

// A comparison always uses the latest annual statement, even if only older
// years have cash payments. Match the fiscal month used in the stock list.
export function payoutSnapshot(data:Financials,ref:FinanceRow){
 const profile=data.profiles?.[ref.ticker]
 if(!profile?.payouts||!ref.end||ref.form==='10-Q')return
 const usd=data.network?.h[ref.ticker]?.y.at(-1)
 const local=profile.y?.periods.at(-1)
 const useLocal=local&&(!usd||local[0]>usd[0]||(local[0]===usd[0]&&
   profile.payouts[profile.y!.currency]?.[local[0]]&&!profile.payouts.USD?.[usd[0]]))
 const year=useLocal?local:usd
 if(!year)return
 const [y,m]=ref.end.split('-').map(Number)
 const date=year[0]
 if(Math.trunc(date/100)!==y*100+m){
   const day=Date.UTC(Math.trunc(date/10000),Math.trunc(date/100)%100-1,date%100)
   if(day<=Date.UTC(y,m,0)||day>Date.UTC(y,m,7))return
 }
 const [row]=payoutHistory([year],useLocal?profile.y!.currency:'USD',profile.payouts,profile.caps)
 return Object.fromEntries(definitions.map(([key,,basis,i])=>[key,payoutRates(row,basis)[i]]))
}
