import type {FinanceRow,Financials,FAxis} from './model'
import type {Financial} from './Network'

export const trendDefinitions=[
  ['sales_cagr_3y','3年売上成長率','percent','（直近売上高 ÷ 3期前売上高）の3乗根から1を引いた年率。'],
  ['sales_floor_3y','3年の最低増収率','percent','連続する3回の前年比増収率のうち最も低い値。'],
  ['op_change_3y','3年の営業利益率差','percentage points','直近の営業利益率 − 3期前の営業利益率。'],
  ['fcf_margin_3y','3年累計FCF率','percent','直近3期のフリーCF合計 ÷ 同じ3期の売上高合計。'],
] as const
export const trendKeys=trendDefinitions.map(([key])=>key)
export const trendAxes=():FAxis[]=>trendDefinitions.map(([key,label,unit,formula])=>({
  key,label,unit,group:'3年の持続性',count:0,source:'企業・決算の通期履歴（SEC XBRL・提出書類など）',
  method:formula+' 同一通貨で売上が正の連続4期。横断比較の決算月と照合（米ドル売上一致時は翌月7日まで）。再編・訂正による影響に注意。'
}))

const month=(d:number)=>Math.trunc(d/100)
const epoch=(d:number)=>Date.UTC(Math.trunc(d/10000),month(d)%100-1,d%100)/86400000

// Keep a single reporting series. Never splice different currencies or
// silently roll the measurement date back to an older, complete window.
export function annualWindow(data:Financials,ref:FinanceRow){
  if(!ref.end||ref.form==='10-Q')return
  const end=Number(ref.end.replace('-',''))
  const local=data.profiles?.[ref.ticker]?.y
  const usd=ref.comparison?.y?.fields.includes('revenue_ttm_usd_m')?null:ref.values.revenue_ttm_usd_m
  const series=usd!=null?data.network?.h[ref.ticker]?.y:local?.periods
  if(!series||usd==null&&(!local||local.currency==='USD'))return
  if(series.length<4)return
  const years=series.slice(-4)
  if(!years.every((p,j)=>{
    const days=j?epoch(p[0])-epoch(years[j-1][0]):365
    return p[1]!=null&&p[1]>0&&days>=349&&days<=380
  }))return
  const [last,sales]=years[3]
  if(usd!=null&&(usd<=0||Math.abs(sales!/usd-1)>.01))return
  if(month(last)!==end){
    // A 52/53-week fiscal year can close in the first week of the
    // following month. Only accept it if the reported USD sales agree.
    const days=epoch(last)-Date.UTC(Math.trunc(end/100),end%100,0)/86400000
    if(days<=0||days>7||usd==null||Math.abs(sales!-usd)>1e-6)return
  }
  return {years,currency:usd!=null?'USD':local!.currency}
}

export function trajectory(years:Financial[]){
  const sales=years.map(p=>p[1]!)
  const op=years.map((p,i)=>p[2]==null?null:100*p[2]/sales[i])
  const lastThree=years.slice(1)
  return {
    sales_cagr_3y:100*(Math.cbrt(sales[3]/sales[0])-1),
    sales_floor_3y:100*(Math.min(...sales.slice(1).map((v,i)=>v/sales[i]))-1),
    op_change_3y:op[3]!=null&&op[0]!=null?op[3]-op[0]:null,
    fcf_margin_3y:lastThree.every(p=>p[3]!=null)
      ?100*lastThree.reduce((s,p)=>s+p[3]!,0)/lastThree.reduce((s,p)=>s+p[1]!,0):null,
  }
}
