import {bisectLeft,bisectRight,quantileSorted} from 'd3'
import type {Row} from './model'

export const peerScopes={any:'業種横断',sector:'同セクター',industry:'同業種'}
export type PeerScope=keyof typeof peerScopes
export type Weight={key:string,weight:number}
export type Match={row:Row,distance:number}
export const minObservations=5
export const outcomes=['psr_derived','pe_trailing','pb_ratio','price_change_60d_pct','drawdown_60d_pct','volatility_60d']
export const presets:Record<string,string[]>={
  '事業構造':['revenue_ttm_usd_m','revenue_yoy_pct','operating_margin_pct','cfo_margin','asset_turnover','equity_ratio'],
  '3年の持続性':['sales_cagr_3y','sales_floor_3y','op_change_3y','fcf_margin_3y','operating_margin_pct'],
  '投資と生産性':['rd_intensity','capex_sales','sales_per_head_1y','staff_growth_1y','fcf_margin_pct_derived','employees'],
  '金融・資本':['annual_assets','roe_pct','net_margin_pct_derived','equity_ratio'],
}
export const features=[...new Set([...Object.values(presets).flat(),'roic_pct','gross_margin','op_delta',
  'sbc_revenue_pct','q_yoy','q_margin_delta','current_ratio','interest_coverage','largest_customer'])]
export const diagnostics:Record<string,string[]>={
  '3年の変化':presets['3年の持続性'].slice(0,4),
  '市場・需給':['psr_derived','pe_trailing','pb_ratio','price_change_60d_pct','volatility_60d','days_to_cover'],
  '人材・技術':['staff_growth_1y','sales_per_head_1y','rd_intensity','sbc_revenue_pct','ct_tech','ct_dream'],
}
export const weightsFor=(name:string)=>presets[name].map(key=>({key,weight:3}))
export const isEligible=(r:Row)=>!!r.finance?.cik&&r.market?.kind!=='SPAC候補'&&!r.market?.valuationIssue
export const valid=(key:string,n:number|null|undefined):n is number=>
  n!=null&&Number.isFinite(n)&&(!['psr_derived','pe_trailing','pb_ratio'].includes(key)||n>0)

// Pick a representative by ticker, independent of the valuation being tested.
// Repeat after filtering so a remaining share class still represents its issuer.
function uniqueIssuers(rows:Row[]){
  const byCik=new Map<string,Row>()
  for(const row of rows){
    if(!isEligible(row))continue
    const cik=row.finance!.cik!
    const old=byCik.get(cik)
    if(!old||row.ticker<old.ticker)byCik.set(cik,row)
  }
  return [...byCik.values()]
}

export function peerIndex(rows:Row[]){
  const issuers=uniqueIssuers(rows)
  const scales=new Map<string,number[]>()
  // A fixed reference distribution makes shifts between peer groups readable.
  function percentile(key:string,n:number){
    let values=scales.get(key)
    if(!values){
      values=issuers.map(r=>r.values[key]).filter((v):v is number=>valid(key,v)).sort((a,b)=>a-b)
      scales.set(key,values)
    }
    return values.length?50*(bisectLeft(values,n)+bisectRight(values,n))/values.length:50
  }
  function candidates(base:Row,selected:Set<string>){
    return uniqueIssuers(rows.filter(r=>selected.has(r.id)&&r.finance?.cik!==base.finance?.cik))
  }
  return {percentile,candidates,size:issuers.length}
}

export function matchPeers(index:ReturnType<typeof peerIndex>,pool:Row[],base:Row,weights:Weight[]){
  const active=weights.filter(f=>f.weight>0&&features.includes(f.key))
  const missing=active.filter(w=>!valid(w.key,base.values[w.key]))
  const ranked:Match[]=[]
  if(isEligible(base)&&active.length>=2&&!missing.length){
    const scales=active.map(w=>({...w,ref:index.percentile(w.key,base.values[w.key]!) }))
    const total=active.reduce((s,w)=>s+w.weight,0)
    for(const row of pool){
      let sum=0
      for(const {key,weight,ref} of scales){
        const v=row.values[key]
        if(!valid(key,v)){sum=NaN;break}
        sum+=weight*(index.percentile(key,v)-ref)**2
      }
      if(Number.isFinite(sum))ranked.push({row,distance:Math.sqrt(sum/total)})
    }
    ranked.sort((a,b)=>a.distance-b.distance||a.row.ticker.localeCompare(b.row.ticker,'en'))
  }
  const sector=base.market?.sector,industry=base.market?.industry
  const groups={
    any:ranked,
    sector:ranked.filter(m=>!!sector&&m.row.market?.sector===sector),
    industry:ranked.filter(m=>!!industry&&m.row.market?.industry===industry),
  }
  return {active,missing,groups}
}

// Membership never depends on availability of the outcome. In particular a
// loss-making company with no PER is not replaced by a profitable one.
export function describe(matches:Match[],key:string){
  const values=matches.map(m=>m.row.values[key]).filter((v):v is number=>valid(key,v)).sort((a,b)=>a-b)
  const q=(p:number)=>values.length>=minObservations?quantileSorted(values,p)!:null
  return {n:values.length,low:q(.25),median:q(.5),high:q(.75)}
}
export function difference(base:number|null,median:number|null,multiple:boolean){
  if(base==null||median==null||multiple&&median<=0)return null
  return multiple?100*(base/median-1):base-median
}
