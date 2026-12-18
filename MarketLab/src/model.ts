import {bisectLeft,bisectRight,quantileSorted} from 'd3'
import type {Leader,LeadershipData} from './Leadership'
import {cultureAxes,cultureValues,type CultureData} from './cultureModel.ts'
import {annualWindow,trajectory,trendAxes,trendKeys} from './trends.ts'
import {payoutAxes,payoutKeys,payoutSnapshot} from './payoutModel.ts'
import {barrierAxes,factors,candidate,type Barrier} from './barrierModel.ts'

export type Scope='market'|'sbi'|'finance'|'seed'
export type Chart='scatter'|'map'|'pca'|'space'
export type Group='sector'|'exchange'|'business'|'theme'|'size'|'listing'|'country'
export const groupNames: Record<Group,string>={sector:'セクター',exchange:'上場市場',business:'事業キーワード',theme:'調査テーマ',size:'時価総額帯',listing:'SBI掲載状況',country:'国・地域'}
export type Sbi={row_id:string,ticker:string,market_raw:string|null,name_raw:string,category:string,halt_ticker_match:boolean,notice_ticker_matches:string[],ticker_occurrences:number,description?:string,businessGroup?:string}
export type Seed={seed_id:string,ticker:string,name_ja:string,name_en:string,exchange:string,theme_ja:string,market_date:string,financial_period_month:string,scarce_asset:string,ai_hypothesis:string,capture_condition:string,falsification_condition:string,monitoring_kpi:string,prior_filing_url:string,[key:string]:any}
export type Market={ticker:string,name:string,exchange:string|null,sector:string|null,industry:string|null,cap:number|null,price:number|null,change:number|null,volume:number|null,country:string|null,[key:string]:any}
export type Metric={metric_id:string,definition_ja:string,unit:string,status:string,layer:string,kind:string,snapshot_non_null:number|null,primary_view:string,formula_review:boolean,calculation_or_rule?:string,finance_count?:number,finance_method?:string,finance_source?:string,finance_status?:'reported'|'derived'|'macro'|'pending'|'category'}
export type PCA={variance:number[],features:string[],loadings:number[][],count?:number}
type SecFiling={filed:string,form:string,url:string}
type Supplement={end:string,currency:string,fields:string[],rate?:number,source?:string}
type Comparison=Partial<Record<'y'|'q',Supplement>>
export type FinanceRow={ticker:string,cik:string|null,issuer:string|null,end:string|null,filed:string|null,form:string|null,url:string|null,note:string,values:Record<string,number|null>,projection_x:number|null,projection_y:number|null,projection_z:number|null,dcf?:import('./dcf').Bridge,
 comparison?:Comparison,sec?:Partial<Record<'q'|'y'|'s',SecFiling&{end:string,currency:string,eps:number|null}>>,secWaiting?:SecFiling}
export type FAxis={key:string,label:string,unit:string,count:number,method:string,source:string,group:string}
export type Financials={asOf:string,secVersion?:string,notes:string,rows:FinanceRow[],axes:FAxis[],pca:PCA|null,estimates?:import('./growthModel').Estimates,benefits?:Record<string,import('./Benefits').Benefit>,reviews?:Record<string,import('./Evidence').Review>,network?:import('./Network').GraphData,profiles?:Record<string,import('./Company').Profile>,leadership?:LeadershipData,culture?:CultureData}
export type Dataset={seed:Seed[],market:{meta:{source:string,url:string,observed:string,asOf:string|null,notes:string,financeIssue?:string,[key:string]:any},rows:Market[],pca?:PCA|null},pca:PCA|null,sbi:Sbi[],metrics:Metric[],finance?:Financials,outlook?:import('./outlookModel').OutlookSnapshot,context?:import('./ContextPanel').ContextData}
export type Axis={key:string,label:string,format:(n:number)=>string,log?:boolean,unit?:string,bound?:number,group?:string,method?:string,source?:string,count?:number}
export type Row={id:string,ticker:string,name:string,exchange:string,values:Record<string,number|null>,groups:Record<Group,string>,sbi?:Sbi,seed?:Seed,market?:Market,finance?:FinanceRow,comparison?:Comparison,barrier?:Barrier,search:string,listing:string,leaders?:Leader[]}
export function statementBasis(item:Supplement){
 return item.end+'期の決算履歴'+(item.rate?' · '+item.source+' 期間平均で換算（1 '+item.currency+' = '+num(item.rate,9)+' USD）':'（米ドル）')
}
export function supplementLabel(row:Row,key:string){
 const m=row.market
 if((key==='cap'||key==='market_cap_usd_m')&&m?.capReference)return m.capReference+' · '+m.capDay+' の参考値（自動評価の対象外）'
 const item=row.comparison?.[key==='q_sales'?'q':'y']
 return item?.fields.includes(key)?statementBasis(item):undefined
}
export type Brush=Record<string,[number,number]>
export const palette=['#52d9be','#68a8fa','#b9a0fa','#f3bb6c','#69cfef','#e98897','#9bd781','#e49dd9','#95abc3','#9b92fc','#e99769','#61bfa8','#8893a8']
export const pos='#4dd8b6',neg='#ff8595'
export const num=(v:number,n=2)=>v.toLocaleString('en-US',{maximumFractionDigits:n})
export function compact(n:number,sig=2) {
  const a=Math.abs(n)
  for(const [d,s] of [[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'K']] as const) if(a>=d)return num(n/d,sig)+s
  return num(n,a<0.01?5:sig)
}
export const usd=(v:number)=>'$'+compact(v)
export const pct=(n:number)=>(n>0?'+':'')+num(n)+'%'
export const fmt=(a:Axis|undefined,n:number|null|undefined)=>n!=null&&a?a.format(n):'—'
const label:Record<string,string>={
  market_cap_usd_m:'時価総額',close_usd:'終値',pe_trailing:'実績PER',pe_forward:'予想PER',revenue_ttm_usd_m:'売上高',eps_ttm_usd:'EPS',eps_yoy_pct:'EPS成長率',revenue_yoy_pct:'増収率',pb_ratio:'PBR',roe_pct:'ROE',rd_revenue_pct:'研究開発費率',operating_margin_pct:'営業利益率',net_income_ttm_usd_m:'純利益',fcf_ttm_usd_m:'FCF',fcf_yield_pct:'FCF利回り',roic_pct:'ROIC',debt_equity_ratio:'負債資本倍率',debt_ebitda_ratio:'負債/EBITDA',net_cash_usd_m:'ネット現金',shares_yoy_pct:'株式数増減率',employees:'従業員数',tax_expense_ttm_usd_m:'税金費用',psr_derived:'PSR',net_debt_usd_m_derived:'純負債',net_debt_market_cap_pct_derived:'純負債 / 時価総額',net_margin_pct_derived:'純利益率',fcf_margin_pct_derived:'FCF率',revenue_per_employee_usd_derived:'1人当たり売上',operating_income_usd_m_derived:'営業利益概算',operating_income_per_employee_usd_derived:'1人当たり利益',one_point_margin_gain_usd_m_derived:'利益率1ptの増益額',one_point_gain_market_cap_pct_derived:'増益額 / 時価総額'
}
const sectorJP:Record<string,string>={'Technology':'テクノロジー','Health Care':'ヘルスケア','Healthcare':'ヘルスケア',Financials:'金融',Finance:'金融','Financial Services':'金融サービス',Industrials:'資本財・産業',Energy:'エネルギー',Utilities:'公益','Basic Materials':'素材',Telecommunications:'通信','Consumer Discretionary':'一般消費財','Consumer Staples':'生活必需品','Communication Services':'通信サービス','Consumer Cyclical':'一般消費財','Consumer Defensive':'生活必需品','Real Estate':'不動産',Miscellaneous:'その他',Materials:'素材','Consumer Services':'消費者サービス'}
export const value=(v:any):number|null=>typeof v==='number'&&isFinite(v)?v:null
const marketAxes:Axis[]=[
 {key:'cap',label:'時価総額',log:true,format:usd},
 {key:'change',label:'騰落率',format:pct},
 {key:'volume',label:'出来高',log:true,format:v=>compact(v)},
 {key:'price',label:'株価',log:true,format:n=>'$'+num(n,n<1?5:2)},
 {key:'turnover',label:'売買代金概算',log:true,format:usd},
 {key:'rotation',label:'売買代金 / 時価総額',format:v=>num(v,3)+'%'},
]
function seedAxes(data:Dataset) {
 if(!data.seed.length)return []
 const map=new Map(data.metrics.map(a=>[a.metric_id,a]))
 return Object.entries(label).map(([key,name])=>{
   const m=map.get(key)!,u=m.unit
   const format=(v:number)=>key==='employees'?num(v,0)+'人':u==='USD million'?usd(v*1e6):u==='percent'?num(v)+'%':u==='multiple'?num(v)+'倍':u.startsWith('USD')?usd(v):compact(v)
   return {key,label:name,format,unit:u,log:['market_cap_usd_m','employees','close_usd','revenue_ttm_usd_m','psr_derived','revenue_per_employee_usd_derived'].includes(key)}
 })
}
export function financialAxis(a:FAxis):Axis{
 const format=(n:number)=>{
   switch(a.unit){
    case 'USD million':return usd(n*1e6)
    case 'percent':return compact(n)+'%'
    case 'fraction':return compact(n*100)+'%'
    case 'percentage points':return compact(n)+'pt'
    case 'basis points':return compact(n)+'bp'
    case 'multiple':return compact(n)+'倍'
    case 'persons':return num(n,0)+'人'
    case 'boolean':return n?'該当':'なし'
    case 'percentile':return num(n,1)+'%'
    case 'days':return compact(n)+'日'
    case 'months':return compact(n)+'カ月'
    case 'years':return num(n,2)+'年'
    case 'age':return num(n,0)+'歳'
    default:return a.unit.startsWith('USD')?usd(n):compact(n,3)
   }
 }
 // Keep negative results and losses visible. The scatter will automatically
 // use a symmetric log scale where the dynamic range is high.
 return {...a,format,log:['market_cap_usd_m','close_usd','employees','shares_outstanding'].includes(a.key)}
}
export type Preset={name:string,keys:string[]}
export const MAX_COMPARISON_AXES=32
const annualAmounts=['revenue','operating_income']
const earningsPreset='業績と株価'
const financialPresets:Record<string,string[]>={
 '基本比較':['revenue_yoy_pct','operating_margin_pct','fcf_margin_pct_derived','roe_pct','psr_derived','net_margin_pct_derived',...annualAmounts],
 [earningsPreset]:[...annualAmounts,'net_income_ttm_usd_m','revenue_yoy_pct','operating_margin_pct','fcf_ttm_usd_m','employees','cap','price','pe_trailing','psr_derived','change'],
 'PER × PSR':['pe_trailing','psr_derived','revenue_ttm_usd_m','net_income_ttm_usd_m','market_cap_usd_m','net_margin_pct_derived'],
 '株主還元':payoutKeys,
 '3年の持続性':[...trendKeys,'psr_derived','pe_trailing'],
 '従業員数と売上高':['employees','revenue_ttm_usd_m','staff_growth_1y','operating_margin_pct','revenue_per_employee_usd_derived','operating_income_per_employee_usd_derived'],
 '従業員と業績':['staff_growth_1y','matched_sales_1y','matched_op_1y','sales_per_head_1y','op_per_head_1y','employees'],
 '創業者・CEO':['ceo_tenure','ceo_age','founder_ceo','revenue_yoy_pct','operating_margin_pct','roe_pct'],
 '企業風土・技術文化':['ct_tech','ct_dream','ct_ceo','ct_culture','ct_balance','rd_intensity'],
 '参入障壁':['barrier_score','cap',...factors.map(([key])=>key),'operating_margin_pct','revenue_yoy_pct'],
 '利益と織り込み':['increment_margin','peer_gap','op_delta','revenue_yoy_pct','psr_derived','price_change_60d_pct'],
 '顧客依存と採算':['largest_customer','operating_margin_pct','customer_hhi','customer_hhi_high','relation_count','peer_gap'],
 '利益と成長':['revenue_yoy_pct','net_margin_pct_derived','operating_margin_pct','eps_yoy_pct','roe_pct','roic_pct','eps_ttm_usd','net_income_ttm_usd_m'],
 '現金創出力':['operating_margin_pct','fcf_margin_pct_derived','fcf_yield_pct','cash_from_operations','capital_expenditure','fcf_ttm_usd_m','net_income_ttm_usd_m'],
 '負債と返済力':['net_debt_market_cap_pct_derived','fcf_margin_pct_derived','net_cash_usd_m','net_debt_usd_m_derived','debt_equity_ratio','debt_ebitda_ratio','fcf_debt_ratio','interest_coverage','net_interest_bearing_debt','gross_interest_bearing_debt','interest_expense'],
 '投資と効率':['rd_revenue_pct','operating_margin_pct','capital_expenditure','asset_turnover','rd_intensity','roic_pct','revenue_per_employee_usd_derived','sbc_revenue_pct'],
 '市場の評価':['psr_derived','revenue_yoy_pct','pe_trailing','fcf_yield_pct','pb_ratio','roe_pct','market_cap_usd_m'],
 '四半期の変化':['q_yoy','q_margin_delta','q_op_margin','q_sales','revenue_yoy_pct','operating_margin_pct'],
 '従業員と利益':['revenue_per_employee_usd_derived','operating_income_per_employee_usd_derived','employees','operating_margin_pct','sbc_revenue_pct','rd_revenue_pct'],
 '空売りと需給':['days_to_cover','volatility_60d','short_interest_shares','momentum_12_1','market_beta','volume_ratio20'],
 '保有と内部者取引':['new_manager_positions','manager_concentration','insider_open_market_purchase','insider_open_market_sale','insider_plan_10b5_1','market_cap_usd_m'],
 '株価の変化とリスク':['momentum_12_1','volatility_60d','market_beta','drawdown_60d_pct','price_change_20d_pct','price_change_60d_pct'],
}
function getPresets(axes:Axis[]):Preset[]{
 const available=new Set(axes.filter(a=>a.count!==0).map(a=>a.key))
 return Object.entries(financialPresets)
   .filter(([name])=>name!=='参入障壁'||available.has('barrier_score'))
   .filter(([name])=>name!==earningsPreset||annualAmounts.every(k=>available.has(k)))
   .map(([name,choices])=>({name,keys:choices.filter(k=>available.has(k)).slice(0,MAX_COMPARISON_AXES)}))
   .filter(p=>p.keys.length>=2)
}
export const financeDataCount=(row:FinanceRow|undefined,axes:Axis[])=>row?
 axes.reduce((sum,a)=>sum+Number(value(row.values[a.key])!==null),0):0
export function available(a:Axis,n:number|null|undefined):n is number{return n!=null&&isFinite(n)&&(!a.log||n>0)}
export function scalar(rows:Row[],a:Axis){
 const v=rows.map(r=>r.values[a.key]).filter((n):n is number=>available(a,n)).sort((a,b)=>a-b)
 return {v,med:quantileSorted(v,.5),rank:(n:number)=>v.length? (bisectLeft(v,n)+bisectRight(v,n))/(2*v.length):.5}
}
export const performanceKeys=['revenue_yoy_pct','operating_margin_pct','fcf_margin_pct_derived','roe_pct','q_yoy','q_op_margin']
const sbiFinancialKeys=new Set([...annualAmounts,'employees','net_income_ttm_usd_m','operating_margin_pct','revenue_yoy_pct','fcf_ttm_usd_m'])
function includeFinancial(scope:Scope,a:FAxis){
 if(scope==='sbi')return sbiFinancialKeys.has(a.key)
 if(scope!=='market')return scope==='finance'
 return ['損益とCF','財務比率','従業員と業績','創業者・CEO'].includes(a.group)||
   sbiFinancialKeys.has(a.key)||performanceKeys.includes(a.key)||['pe_trailing','psr_derived','rd_intensity'].includes(a.key)
}
function extract(data:Dataset,scope:Scope,financial:FAxis[]){
 const stocks=data.sbi.filter(r=>r.category!=='ETF欄')
 const sbiMap=new Map(stocks.map(r=>[r.ticker,r])),seedMap=new Map(data.seed.map(r=>[r.ticker,r]))
 const pub=new Map(data.market.rows.map(r=>[r.ticker,r]))
 const issuers=new Map(data.finance?.rows.map(r=>[r.ticker,r.cik]))
 const sbiValues=scope==='sbi'?new Map(data.finance?.rows.map(r=>[r.ticker,r])):undefined
 const counts=new Map<string,number>()
 data.market.rows.forEach(r=>counts.set(r.ticker,(counts.get(r.ticker)||0)+1))
 const finance=scope==='finance',universe=scope==='market'||finance
 const entries=finance&&!data.finance?.rows.length?[]:universe?data.market.rows:scope==='seed'?data.seed:stocks
 return entries.map((obj,i):Row=>{
   const t=obj.ticker,shared=!pub.get(t)?.newIdentity,match=universe&&!shared?undefined:sbiMap.get(t)
   const multi=match&&match.ticker_occurrences>1
   const s=scope==='sbi'?obj as Sbi:multi?undefined:match
   const m=universe?obj as Market:!shared||multi||counts.get(t)!>1?undefined:pub.get(t)
   // A financial snapshot uses the exact same listing row as its market quote.
   // Refuse to join a mismatched dataset by array position.
   const record=universe?data.finance?.rows[i]:undefined
   const fin=record?.ticker===t?record:m?sbiValues?.get(t):undefined
   const f=scope==='seed'?obj as Seed:universe&&!shared||multi||counts.get(t)!>1?undefined:seedMap.get(t)
   const name=scope==='seed'?f!.name_ja:scope==='sbi'?s!.name_raw:m!.name
   const rawMarket=scope==='seed'?f!.exchange:scope==='sbi'?s!.market_raw:m!.exchange
   const exchange=rawMarket?.startsWith('NASDAQ')?'NASDAQ':rawMarket==='New York'?'NYSE':rawMarket==='NYSEAmerican'?'NYSE American':rawMarket||'市場不明'
   const v:Record<string,number|null>={}
   const barrier=scope==='seed'||m?.newIdentity||(universe&&counts.get(t)!>1)?undefined:candidate(t,scope==='sbi'?s:undefined)
   if(scope==='seed'){
     for(const k of [...Object.keys(label),'projection_x','projection_y','projection_z'])v[k]=value(f![k])
   }else{
     v.barrier_score=barrier?.score??null
     factors.forEach(([key],j)=>{v[key]=barrier?.points?.[j]??null})
     for(const k of ['cap','price','volume','change','projection_x','projection_y','projection_z']) v[k]=value(m?.[k])
     v.turnover=v.volume!=null&&v.price!=null?v.volume*v.price:null
     v.rotation=!m?.capReference&&v.cap!=null&&v.cap>0&&v.turnover!=null?100*v.turnover/v.cap:null
     // Only unambiguous SBI/market ticker matches have a market record.
     const values=fin?.values
     for(const a of financial)v[a.key]=value(values?.[a.key])
     if(finance){
       for(const k of ['projection_x','projection_y','projection_z'] as const)v[k]=value(fin?.[k])
     }
   }
   if(universe&&fin&&data.finance){
     Object.assign(v,payoutSnapshot(data.finance,fin))
     const window=annualWindow(data.finance,fin)
     if(window)Object.assign(v,trajectory(window.years))
     else for(const k of trendKeys)v[k]=null
   }
   const culture=universe&&fin?data.finance?.culture?.rows[t]:undefined
   if(culture)Object.assign(v,cultureValues(culture))
   if(universe&&fin&&data.finance?.benefits){
     const b=data.finance.benefits[t]
     for(const [key] of benefitAxes)v['ai_'+key]=b?.[key]??null
   }
   if(universe&&fin&&data.finance?.reviews){
     const review=data.finance.reviews[t]
     v.review_gap=review?.peer_gap??null
     v.review_excess=review?.excess_20d??null
     v.review_return=review?.return_20d??null
     v.review_sales=review?.check_sales??null
     v.review_op=review?.check_op??null
   }
   const cap=scope==='seed'?v.market_cap_usd_m!=null?v.market_cap_usd_m*1e6:null:v.cap
   const size=cap==null||cap<=0?'時価総額不明':cap>=200e9?'$200B 以上':cap>=10e9?'$10B – 200B':cap>=2e9?'$2B – 10B':cap>=300e6?'$300M – 2B':'$300M 未満'
   const listing=multi?'重複・要照合':!s?'一致なし':s.halt_ticker_match?'停止表と一致':s.notice_ticker_matches.length?'注意表と一致':s.category
   const groups={sector:sectorJP[m?.sector||'']||m?.sector||'業種不明',exchange,theme:f?.theme_ja||'未調査',country:m?.country||'国不明',size,listing,business:s?.businessGroup||'未分類'}
   const id=universe?'us:'+t+(shared?'':'#'+(fin?.cik??'unverified'))+((counts.get(t)??0)>1?'@'+i:''):scope==='seed'?f!.seed_id:s!.row_id
   const cik=m&&(universe?fin?.cik:issuers.get(t))
   const leaders=cik?data.finance?.leadership?.byCik[cik]:undefined
   return {id,ticker:t,name,exchange,values:v,groups,sbi:s,market:m,finance:finance?fin:undefined,comparison:fin?.comparison,barrier,seed:f,listing,leaders,search:[t,name,s?.name_raw,f?.name_en,f?.name_ja,m?.industry,m?.name,fin?.issuer,fin?.cik,...(leaders||[]).map(leaderNames)].filter(Boolean).join(' ').normalize('NFKC').toLowerCase()}
 })
}
const benefitAxes=[
 ['gap','PSR乖離・全米','%','同業推定PSRに対する実測PSRの上振れ・下振れ。'],
 ['latest_delta','営業利益率の前年差','pt','直近の比較可能な四半期または通期と前年同期の営業利益率の差。'],
 ['latest_sales','直近の増収率','%','同一期間・同一通貨で比較した売上増減。'],
 ['latest_margin','直近の営業利益率','%','直近の営業利益÷売上高。'],
 ['excess_20d','開示後20日 セクター差','pt','参照資料の提出直前取引日から20営業日の変化率と同セクター中央値の差。'],
 ['implied_3y','同業倍率への逆算年率','%','時価総額と同業推定PSRを固定して3年後に同倍率に並ぶ売上成長率。'],
 ['profit_per_head','1人当たり営業増益率・開示通貨','%','同じ通期末の従業員数と開示通貨を優先した年次比較。'],
 ['q_delta','四半期 利益率差','pt','比較可能な四半期の営業利益率の前年差。'],
 ['a_delta','通期 利益率差','pt','比較可能な通期の営業利益率の前年差。'],
 ['return_20d','開示後20日 騰落率','%','参照資料の提出直前取引日から20営業日の終値変化率。'],
 ['n_docs','照合した提出書類','件','一括取得データから照合した提出番号の数。'],
 ['caution_n','構造要因の記載','種','売却、外注、人員再編、買収、集計範囲のうち検出した種類数。未取得は欠損。']
] as const
export function prepare(data:Dataset,scope:Scope){
 const financial=(data.finance?.axes??[]).filter(a=>includeFinancial(scope,a))
 const rows=extract(data,scope,financial)
 const financeAxes=scope==='finance'?financial.map(financialAxis):[]
 const axes:Axis[]=scope==='seed'?seedAxes(data):scope==='finance'?
   [...financeAxes,...marketAxes.filter(a=>!financeAxes.some(f=>f.key===a.key)).map(a=>({...a,group:'市況'}))]:
   [...marketAxes,...financial.map(financialAxis)]
 if(scope==='sbi'){
   for(const a of axes)if(a.count!=null)a.count=rows.filter(r=>r.values[a.key]!=null).length
 }
 if(data.finance?.network&&(scope==='market'||scope==='finance')){
   for(const a of [...trendAxes(),...payoutAxes()]){
     a.count=rows.filter(r=>r.values[a.key]!=null).length
     axes.push(financialAxis(a))
   }
 }
 if(data.finance?.reviews&&(scope==='market'||scope==='finance')){
   for(const [key,label,unit,method] of [
    ['review_gap','同業比 PSR 乖離','%','同業モデルの推定PSRと実測PSRの差を推定値で割った比率。AIの価値だけを表す指標ではありません。'],
    ['review_excess','提出後20日 セクター差','pt','年次報告書提出直前の取引日から20営業日後の騰落率と同セクター中央値の差。'],
    ['review_return','提出後20日 騰落率','%','年次報告書提出直前の取引日から20営業日後までの終値変化率。'],
    ['review_sales','開示通貨 増収率','%','期末日と通貨を揃えた年次決算表の売上高増減。'],
    ['review_op','開示通貨 営業増益率','%','期末日と通貨を揃えた年次決算表の営業利益増減。前期赤字は除外。']
   ])axes.push({key,label,unit,method,group:'AI検証75',source:'年次報告書・既存の株価と同業比較',format:n=>num(n,2)+unit,count:rows.filter(r=>r.values[key]!=null).length})
 }
 if(data.finance?.benefits&&(scope==='market'||scope==='finance')){
   for(const [key,label,unit,method] of benefitAxes)axes.push({key:'ai_'+key,label,unit,method,group:'AI恩恵・全米',source:'SEC開示・既存の決算・日足と同業比較',format:n=>num(n,unit==='件'||unit==='種'?0:2)+unit,count:rows.filter(r=>r.values['ai_'+key]!=null).length})
 }
 if(data.finance?.culture&&(scope==='market'||scope==='finance'))axes.push(...cultureAxes(rows))
 if(scope!=='seed'&&rows.some(r=>r.barrier))axes.push(...barrierAxes(rows))
 const map=new Map<string,Axis>(axes.map(a=>[a.key,a]))
 const pc=scope==='seed'?data.seed:scope==='finance'?data.finance?.rows??[]:data.market.rows
 const boundX=Math.ceil(Math.max(...pc.map(r=>Math.hypot(r.projection_x||0,r.projection_z||0)))*2)/2
 const boundY=Math.ceil(Math.max(...pc.map(r=>Math.abs(r.projection_y||0)))*2)/2
 map.set('projection_x',{key:'projection_x',label:'主成分 1',format:v=>num(v),bound:boundX})
 map.set('projection_y',{key:'projection_y',label:'主成分 2',format:v=>num(v),bound:boundY})
 map.set('projection_z',{key:'projection_z',label:'主成分 3',format:v=>num(v)})
 const lookup=new Map(rows.map(r=>[r.id,r]))
 const groups:Group[]=scope==='seed'?['theme','exchange','business','size']:['exchange','listing','size','business','country','theme']
 if(rows.some(r=>r.market?.sector))groups.splice(scope==='seed'?1:0,0,'sector')
 const presets=getPresets(axes).filter(p=>scope!=='sbi'||p.name==='参入障壁')
 const defaults=scope==='seed'?['revenue_yoy_pct','operating_margin_pct','fcf_margin_pct_derived','roic_pct','psr_derived','net_debt_market_cap_pct_derived']:
   (scope==='finance'?presets[0]?.keys:undefined)??['cap','change','volume','price',...annualAmounts,'turnover','rotation'].filter(k=>map.has(k)&&map.get(k)?.count!==0)
 const stats=new Map(axes.map(a=>[a.key,scalar(rows,a)]))
 const peers=scope==='seed'?data.pca?.features??[]:scope==='finance'?
   (data.finance?.pca?.features??defaults).filter(k=>map.has(k)):marketAxes.map(a=>a.key).filter(k=>!['turnover','rotation'].includes(k))
 return {rows,axes,lookup,map,groups,defaults,stats,peers,scope,presets,financeAxes}
}
export type Universe=ReturnType<typeof prepare>
export function similar(u:Universe,r:Row){
 const keys=u.peers.filter(k=>available(u.map.get(k)!,r.values[k]))
 const features=keys.map(k=>({k,fn:u.stats.get(k)!.rank,rank:u.stats.get(k)!.rank(r.values[k]!)}))
 if(features.length<2)return []
 return u.rows.filter(x=>x.id!==r.id&&keys.every(k=>available(u.map.get(k)!,x.values[k]))).map(x=>{
   let d=0
   for(const {k,fn,rank} of features)d+=(fn(x.values[k]!)-rank)**2
   return {row:x,d:Math.sqrt(d/features.length)}
 }).sort((a,b)=>a.d-b.d).slice(0,5)
}
export function within(r:Row,brushes:Brush){
 for(const [k,[low,high]] of Object.entries(brushes)){const v=r.values[k];if(v==null||v<low||v>high)return false}
 return true
}
function leaderNames(p:Leader){
 const words=p.name.split(' ')
 const natural=p.filed&&!p.chief&&!p.qid&&words.length>=2?words[1]+' '+words[0]:''
 return [p.name,p.ja,p.ja?.replaceAll('・',''),natural].filter(Boolean).join(' ').normalize('NFKC').toLowerCase()
}
export function leaderMatch(r:Row,q:string){
 const key=q.trim().normalize('NFKC').toLowerCase()
 if(key.length<2||r.ticker.toLowerCase().startsWith(key)||r.name.toLowerCase().includes(key))return
 return r.leaders?.find(p=>leaderNames(p).includes(key))
}
export function search(rows:Row[],q:string){
 const val=q.trim().normalize('NFKC').toLowerCase()
 if(!val)return []
 const matching=rows.filter(r=>r.search.includes(val))
 const p=(r:Row)=>r.ticker.toLowerCase()===val?0:r.ticker.toLowerCase().startsWith(val)?1:2
 return matching.sort((a,b)=>p(a)-p(b)).slice(0,8)
}
export function download(items:Row[],axes:Axis[],scope:Scope){
 const finance=scope==='finance'
 const meta=finance?['cik','issuer','period_end','filed','form','source_url','note','finance_count']:[]
 const extra=scope!=='seed'&&items.some(r=>r.market?.live)
 const lines=[['row_id','ticker','name','exchange','SBI_記号照合','sector','theme','出典区分',...meta,...(scope==='seed'?[]:['quote_time','change_period','base_date','base_close']),...(extra?['cap_day','cap_reference','statement_supplements']:[]),...axes.map(a=>a.key)],...items.map(r=>{
   const f=r.finance
   return [r.id,r.ticker,r.name,r.exchange,r.listing,r.groups.sector,r.groups.theme,
     scope==='seed'?'旧調査・未検証':finance?'全米財務・市況':'銘柄照合・補足資料',
     ...(finance?[f?.cik,f?.issuer,f?.end,f?.filed,f?.form,f?.url,f?.note,financeDataCount(f,axes)]:[]),
     ...(scope==='seed'?[]:[r.market?.quoteTime,r.market?.period,r.market?.base?.[0],r.market?.base?.[1]]),
      ...(extra?[r.market?.capDay,r.market?.capReference,r.comparison&&JSON.stringify(r.comparison)]:[]),
     ...axes.map(a=>r.values[a.key])]
 })]
 saveCSV(lines,'market-atlas-'+scope+'.csv')
}
export function saveCSV(lines:unknown[][],filename:string){
 const protect=(v:unknown)=>v==null?'':typeof v==='number'?String(v):'"'+(/^[=+@\-\t\r]/.test(String(v))?"'":'')+String(v).replaceAll('"','""')+'"'
 const blob=new Blob(['\ufeff'+lines.map(line=>line.map(protect).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'})
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=filename;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
