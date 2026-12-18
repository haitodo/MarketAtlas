import type {Financials, Row} from './model'
import type {CultureRecord} from './cultureModel'
import finance from '../data/ai-outlook-finance.json' with {type:'json'}
import health from '../data/ai-outlook-health.json' with {type:'json'}
import industry from '../data/ai-outlook-industry.json' with {type:'json'}
import tech from '../data/ai-outlook-tech.json' with {type:'json'}

export const period='2026.12.17 – 2027.12.17'
export const effects=['増収','費用削減','人員効率','研究開発']
export const demandTypes=['アプリ開発・運用','クラウド・計算設備','研究データ・設計','実験機器・消耗品','試験・製造受託','情報・決済']
export const axes=['実現性','参入障壁','AI協業','開示根拠','業績']
export const weights=[30,30,20,10,10]
const groups=[
  ['製造・物流・消費',industry],['医療・科学',health],['金融・情報',finance],['テクノロジー・ネット',tech]
] as const
export const sectors=groups.map(([name])=>name)
export const research=groups.flatMap(([sector,items])=>items.map(item=>({...item,sector})))
type N=number|null

// A missing observation contributes half credit, including non-comparable financial firms.
export function businessPoints(sales:N,margin:N,delta:N){
  const positive=(n:N,max:number)=>n===null||n===0?max/2:n>0?max:0
  return positive(sales,4)+positive(margin,2)+positive(delta,4)
}

export type OutlookSnapshot=Record<string,{
  end:string|null,freq:string,sales:N,margin:N,delta:N,employees:N,staffDate:string|null,
  culture?:Pick<CultureRecord,'investment'|'benchmark'|'jobs'|'github'|'external'>
}>

function financialResults(row:Row,data?:Financials){
  const b=data?.benefits?.[row.ticker],f=row.finance
  // Keep all three measures on the same period. Never mix an annual margin into a quarter.
  const useBenefit=!!b?.latest_end
  const staff=data?.profiles?.[row.ticker]?.staff.at(-1)
  return {
    end:useBenefit?b.latest_end:f?.end??null,
    freq:useBenefit?b.latest_freq:'通期',
    sales:(useBenefit?b.latest_sales:f?.values.revenue_yoy_pct)??null,
    margin:(useBenefit?b.latest_margin:f?.values.operating_margin_pct)??null,
    delta:useBenefit?b.latest_delta??null:null,
    employees:staff?.[1]??f?.values.employees??null,
    staffDate:staff?String(staff[0]).replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3'):null,
  }
}

export function rankOutlook(rows:Row[],data?:Financials,snapshot?:OutlookSnapshot){
  const universe=new Map(rows.map(row=>[row.ticker,row]))
  const ranked=research.flatMap(item=>{
    const row=universe.get(item.ticker)
    if(!row||row.market?.newIdentity)return []
    const b=data?.benefits?.[item.ticker],saved=snapshot?.[item.ticker]
    const {end,freq,sales,margin,delta,employees,staffDate}=saved??financialResults(row,data)
    const points=[...item.scores.map((v,i)=>v*weights[i]/5),businessPoints(sales,margin,delta)]
    const score=points.reduce((a,b)=>a+b,0)
    const missingPoints=(sales===null?2:0)+(margin===null?1:0)+(delta===null?2:0)
    const conservative=score-missingPoints
    // One score per issuer. A second hypothesis never adds points.
    const direct=item.routes.includes('直接')
    const indirect=item.routes.filter(r=>r!=='直接')
    const demand=direct?item.demand:item.thesis
    const routeLabel=direct?(indirect.length?'直接＋間接':'直接'):'間接'
    const search=[item.name,row.name,'aliases' in item?item.aliases:'',item.industry,routeLabel,...indirect,
      item.fact,item.partner,item.thesis,demand,item.moat,item.watch,item.risk].join(' ').normalize('NFKC').toLowerCase()
    return [{...item,row,score,conservative,points,end,freq,sales,margin,delta,employees,staffDate,search,local:b?.reviewed?b:undefined,
      direct,indirect,demand,routeLabel,culture:data?.culture?.rows[item.ticker]??saved?.culture}]
  })
  type Entry=typeof ranked[number]
  const tie=(a:Entry,b:Entry)=>b.scores[0]-a.scores[0]||b.scores[3]-a.scores[3]||b.scores[1]-a.scores[1]||a.ticker.localeCompare(b.ticker)
  // Re-rank the whole cohort, including companies with fully observed data.
  ranked.sort((a,b)=>b.conservative-a.conservative||tie(a,b))
  const alternative=new Map(ranked.map((r,i)=>[r.ticker,i+1]))
  ranked.sort((a,b)=>b.score-a.score||tie(a,b))
  return ranked.map((r,i)=>({...r,rank:i+1,alternativeRank:alternative.get(r.ticker)!}))
}
export type Candidate=ReturnType<typeof rankOutlook>[number]
export const initialFilters={query:'',sector:'',effect:'',route:'',sort:'おすすめ順',strong:false,measured:false,partner:false}
export function matchesRoute(r:Candidate,route:string){
  return !route||(route==='間接'?r.indirect.length>0:r.routes.includes(route))
}
export function matches(r:Candidate,filter:typeof initialFilters){
  return matchesRoute(r,filter.route)&&(!filter.sector||r.sector===filter.sector)&&(!filter.effect||r.effects.includes(filter.effect))
    &&(!filter.strong||r.scores[1]===5)&&(!filter.measured||r.scores[3]===5)&&(!filter.partner||r.scores[2]>=4)
    &&filter.query.normalize('NFKC').toLowerCase().trim().split(/\s+/).every(q=>r.ticker.toLowerCase()===q||r.search.includes(q))
}
export function sortOutlook(a:Candidate,b:Candidate,sort:string){
  const k=axes.indexOf(sort)
  if(k!==-1)return b.points[k]-a.points[k]||a.rank-b.rank
  const field=sort==='増収率'?'sales':sort==='利益率差'?'delta':null
  return field&&((b[field]??-Infinity)-(a[field]??-Infinity))||a.rank-b.rank
}

export function outlookCsv(list:Candidate[]){
  const body=[['評価期間','総合順位','銘柄','企業','業種','期待する効果','総合点',...axes.map((label,i)=>label+'点/'+weights[i]),
    '業績欠測を0点とした総合点','同順位','期末','集計','増収率%','営業利益率%','営業利益率前年差pt','従業員数','測定日',
    '恩恵の経路','間接需要の種類','公表事実','直接効果の仮説','間接需要の仮説','参入障壁','協業関係','リスク','確認指標',
    '研究開発費率%','研究開発費の決算月','Engineer求人割合%','求人集計日','資料'],
    ...list.map(r=>[period,r.rank,r.ticker,r.name,r.industry,r.effects.join('・'),r.score,...r.points,
      r.conservative,r.alternativeRank,r.end,r.freq,r.sales,r.margin,r.delta,r.employees,r.staffDate,
      r.routeLabel,r.indirect.join(' / '),r.fact,r.direct?r.thesis:'',r.demand,r.moat,r.partner,r.risk,r.watch,
      r.culture?.investment?.ratio,r.culture?.investment?.day,r.culture?.jobs?.share,r.culture?.jobs?.day,
      r.sources.map(s=>[s.date,s.title,s.url].join(' ')).join(' | ')])]
  return '\uFEFF'+body.map(row=>row.map(x=>{
    const prefix=typeof x==='string'&&/^[=+@-]/.test(x.trimStart())?"'":''
    return '"'+prefix+String(x??'').replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
