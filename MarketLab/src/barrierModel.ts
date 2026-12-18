import data from '../data/entry-barriers.json' with {type:'json'}
import type {Axis,Row,Sbi} from './model'

export const {asOf,noticeDate,sectors,states,categories}=data
export const sources={
  listing:'https://search.sbisec.co.jp/v2/popwin/info/stock/pop6040_usequity_list.html',
  notices:'https://search.sbisec.co.jp/v2/popwin/attention/stock/usstock.html',
  suspensions:'https://search.sbisec.co.jp/v2/popwin/attention/stock/usstock_F08.html',
  changes:'https://stockanalysis.com/actions/changes/',
  delisted:'https://stockanalysis.com/actions/delisted/',
  industries:'https://stockanalysis.com/stocks/industry/'
}
export const factors=[
  ['barrier_regulation','規制・許認可','免許、承認、認証などの取得'],
  ['barrier_capital','設備・立地','工場、用地、インフラへの初期投資'],
  ['barrier_technology','技術・知財','特許、製造ノウハウ、研究開発の蓄積'],
  ['barrier_switching','顧客の切替負担','製品を変更するための訓練や移行費用'],
  ['barrier_network','ネットワーク・拠点密度','利用者、取引先、拠点の集積による優位性']
] as const
export const levels=['高い','やや高い','中程度','限定的','対象外']
export const ranges=['6〜10点','4〜5点','2〜3点','0〜1点','未採点']
export const industries=Object.values(data.industries).sort((a,b)=>a.industry.localeCompare(b.industry,'ja'))

const industryById:Record<number,typeof industries[number]>=data.industries
const criteria:Record<number,{business:string,points:number[]|null,why:string,risk:string}>=data.criteria
const evidence:Record<string,{fact:string,url:string}|undefined>=data.evidence
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96))
const symbol=(v:string)=>v.replaceAll('.','')

export function isLarge(revenue:number|null,rank:number|null,peers:number|null){
  return rank!=null&&rank>0&&peers!=null&&peers>=8&&rank<=Math.ceil(peers/4)&&revenue!=null&&revenue>=1e8
}

// Keep the original pipe-delimited rows in the same order as the research page.
// A dash denotes missing sales. Zero in a rank field denotes no comparison.
const units:Record<string,number>={K:1e3,M:1e6,B:1e9,T:1e12}
export const barriers=data.stocks.map(line=>{
  const [ticker,name,industryId,criterionId,status,cat,market,former,note,sales,position,count,origin]=line.split('|')
  const state=+status,category=+cat,exchange=data.exchanges[+market],notice=data.notices[+note],source=+origin
  const revenue=sales==='-'?null:Math.round(parseFloat(sales)*(units[sales.slice(-1)]??1))
  const rank=+position||null,peers=+count||null
  const {business,points,why,risk}=criteria[+criterionId]
  const {sector,industry,slug}=industryById[+industryId]
  const score=points?.reduce((a,b)=>a+b,0)??null
  const level=score===null?4:score>=6?0:score>=4?1:score>=2?2:3
  const large=isLarge(revenue,rank,peers)
  const proof=evidence[ticker]
  const specific=criterionId!==industryId
  const basis=score==null?'事業未確定等':proof?'個別資料あり':specific?'事業を細分化':'業種から推定'
  const search=normalize([name,business,why,risk,sector,industry,notice,proof?.fact].join(' ')).replace(/\s+/g,'')
  return {ticker,name,state,category,exchange,former,notice,revenue,rank,peers,source,sector,industry,
    industryUrl:source?sources.industries+slug+'/':'',business,points,why,risk,proof,specific,basis,search,score,level,large}
})
export type Barrier=typeof barriers[number]
const symbols=new Set(barriers.flatMap(r=>r.former?[r.ticker,r.former]:[r.ticker]))
const candidates=new Map(barriers.filter(r=>!r.state).map(r=>[r.ticker,r]))

// Link only the dated candidates. The ordinary column is the retained row for
// dual listings (notably CHA, whose old ADR entry belongs to another issuer).
export function candidate(ticker:string,sbi?:Sbi){
  const record=candidates.get(symbol(ticker))
  if(sbi&&sbi.ticker_occurrences>1&&(record?.category!==2||sbi.category!=='普通株式欄'))return
  return record
}
export function barrierAxes(rows:Row[]):Axis[]{
  const count=rows.filter(r=>r.barrier).length
  return [['barrier_score','参入障壁','5項目の合計。0〜10点。売上規模は加点しません。'],...factors].map(([key,label,method])=>({
    key,label,method:method+(key==='barrier_score'?'':'（0〜2点）'),unit:'点',group:'参入障壁',
    source:'SBI証券の現物買付候補に対する独自推定 · '+asOf,count,format:n=>n.toLocaleString('ja-JP',{maximumFractionDigits:1})+'点'
  }))
}

export const initialBarrierFilter={
  scope:'candidates',level:-1,sector:'',industry:'',scale:'',axis:-1,basis:'',category:-1,query:'',sort:'score'
}
export type BarrierFilter=typeof initialBarrierFilter
const tickerOrder=(a:Barrier,b:Barrier)=>a.ticker<b.ticker?-1:a.ticker>b.ticker?1:0
const priority=(r:Barrier)=>r.proof?2:r.specific?1:0
const byScore=(a:Barrier,b:Barrier)=>(b.score??-1)-(a.score??-1)||priority(b)-priority(a)||Number(b.large)-Number(a.large)||tickerOrder(a,b)
const position=(r:Barrier)=>r.rank&&r.peers?(r.rank-1)/r.peers:2
const orders:Record<string,(a:Barrier,b:Barrier)=>number>={
  score:byScore,low:(a,b)=>(a.score??11)-(b.score??11)||tickerOrder(a,b),ticker:tickerOrder,
  rank:(a,b)=>position(a)-position(b)||byScore(a,b),sales:(a,b)=>(b.revenue??-Infinity)-(a.revenue??-Infinity)||byScore(a,b)
}
export function screenBarriers(f:BarrierFilter,rows=barriers,english?:Map<string,string>){
  const keys=normalize(f.query).split(/[,、\s/]+/).filter(Boolean)
  const exact=keys.length>0&&keys.every(k=>symbols.has(symbol(k)))
  const tickers=new Set(keys.map(symbol))
  const pool=rows.filter(r=>{
    if(f.scope==='candidates'?r.state!==0:f.scope==='other'?r.state===0:f.scope!=='all'&&r.state!==Number(f.scope))return false
    if(f.sector&&r.sector!==f.sector||f.industry&&r.industry!==f.industry||f.category>=0&&r.category!==f.category)return false
    if(f.axis>=0&&r.points?.[f.axis]!==2||f.basis&&r.basis!==f.basis)return false
    if(f.scale==='large'&&!r.large||f.scale==='rank'&&!r.rank||f.scale==='missing'&&r.rank)return false
    if(!keys.length)return true
    if(exact)return tickers.has(r.ticker)||!!r.former&&tickers.has(r.former)
    return keys.some(k=>r.ticker.includes(k)||r.former.includes(k)||r.search.includes(k)||english?.get(r.ticker)?.includes(k))
  })
  // Distribution buttons include the other active conditions but not their own selection.
  const counts=levels.map(()=>0)
  let highLarge=0
  for(const r of pool){
    counts[r.level]++
    if(r.level===0&&r.large)highLarge++
  }
  const list=pool.filter(r=>f.level<0||r.level===f.level).sort(orders[f.sort])
  return {list,counts,highLarge,total:pool.length}
}

// Use the same verified links and ranking for the research page and the stock list.
export function indexBarriers(rows:Row[]){
  const linked=new Map<string,Row>(),english=new Map<string,string>()
  for(const row of rows)if(row.barrier){
    linked.set(row.barrier.ticker,row)
    english.set(row.barrier.ticker,row.name.normalize('NFKC').toUpperCase())
  }
  function screen(filter:BarrierFilter,selected:Set<string>|null=null){
    const pool=selected?barriers.filter(r=>{
      const row=linked.get(r.ticker)
      return row&&selected.has(row.id)
    }):barriers
    const result=screenBarriers(filter,pool,english)
    const ids=new Set<string>()
    for(const r of result.list){
      const row=linked.get(r.ticker)
      if(row)ids.add(row.id)
    }
    return {...result,ids}
  }
  return {linked,screen}
}

export function barrierGrid(rows:Barrier[]){
  return [
    ['ティッカー','銘柄名','現物区分','参入障壁','点数(10点満点)','主な事業','採点区分',...factors.map(a=>a[1]),
      '判断理由','確認したい点','公表資料の事実','根拠URL','売上順位','比較数','同業上位かつ1億米ドル以上','売上概算(米ドル)',
      'セクター','比較業種','業種別URL','市場','SBI掲載欄','変更前','取引上の注意','集計基準日','SBI取扱一覧','SBI注意銘柄'],
    ...rows.map(r=>[r.ticker,r.name,states[r.state],levels[r.level],r.score,r.business,r.basis,...(r.points??factors.map(()=>null)),
      r.why,r.risk,r.proof?.fact,r.proof?.url,r.rank,r.peers,r.large?'該当':!r.rank||!r.peers||r.peers<8?'判定保留':'非該当',
      r.revenue,r.sector,r.industry,r.industryUrl,r.exchange,categories[r.category],r.former,r.notice,asOf,sources.listing,sources.notices])
  ]
}
