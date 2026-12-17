import {useEffect,useMemo,useRef,useState} from 'react'
import {median} from 'd3'
import {Calculator,CircleHelp,Download,ExternalLink,RefreshCw,RotateCcw,X} from 'lucide-react'
import {compact,num,saveCSV,type Financials,type Row} from './model'
import {Modal,Pin} from './Panels'
import {invalidScenario} from './dcf'
import {compare,comparable,filterList,prepareStock,references,solve,standardTerms,standardView,
  type Entry,type Mode,type Reference,type SortKey,type Terms,type View} from './growthModel'
import GrowthPlot,{difference,growthRate,relative} from './GrowthPlot'
import {analystUrl,SalesSources,type SalesSource} from './SalesSources'
import './growth.css'

type Props={
  all:Row[],entries:Entry[],selected:Set<string>,focus:Row,pick:(row:Row)=>void,close:()=>void,
  detail:(e:Entry)=>void,view:View,setView:(next:View)=>void,terms:Terms,setTerms:(next:Terms)=>void,
  source:SalesSource,apply:()=>void
}
const money=(n:number)=>'$'+compact(n)
const labels:Record<SortKey,string>={ticker:'銘柄',cap:'時価総額',required:'必要',benchmark:'基準',gap:'差',past:'過去3年',
  current:'今期予想',next:'翌期予想',two:'予想2年',upper:'予想2年上限',count:'人数',target:'到達利益率',last:'通期比',relaxedGap:'好条件の差'}
const columns:SortKey[]=['ticker','required','past','current','next','two','count','gap','relaxedGap','target','cap']
const caption=(e:Entry)=>[e.caution,e.assumed?'純負債0仮定':'',e.approximate?'株数概算':'',e.conflict?'通期優先':''].filter(Boolean).join('・')
const size=50

function save(rows:Entry[],v:View){
  saveCSV([['ticker','name','sector','comparison','threshold_pt','min_analysts','required_pct','benchmark_pct','gap_pt',
    'past_cagr_3y_pct','previous_yoy_pct','current_fy_pct','next_fy_pct','forward_cagr_2y_pct','current_n','next_n',
    'estimates_observed','estimates_source','estimate_currency','prior_revenue','current_revenue','next_revenue',
    'price_usd','price_source','period','sales_m_usd','current_margin_pct','shares_m','shares_basis','debt_end','net_debt_m_usd','other_m_usd',
    'target_margin_pct','wacc_pct','years','terminal_pct','roic_pct','tax_pct','sales_to_investment','reason','notes','growth_roots_pct',
    'lower_wacc_higher_margin_required_pct','lower_wacc_higher_margin_gap_pt','current_low','current_high','next_low','next_high',
    'forward_2y_low_pct','forward_2y_high_pct','display_order'],
    ...rows.map((e,i)=>[e.ticker,e.row.name,e.sector,references[v.ref],v.threshold,v.minCount,e.required,e.benchmark,e.gap,e.past,e.last,
      e.current,e.next,e.two,e.est?.current?.n,e.est?.next?.n,e.est?.observed,e.est&&(e.est.source??analystUrl(e.ticker)),
      e.est?.current?.currency,e.est?.current?.base,e.est?.current?.avg,e.est?.next?.avg,e.price,e.stamp,e.period,
      e.op?.sales,e.op?.margin,e.shares,e.row.finance?.dcf?.shareBasis,e.row.finance?.dcf?.end,e.assumed?0:e.debt,e.other,
      e.target,e.scenario.wacc,e.scenario.years,e.scenario.terminal,e.scenario.roic,e.scenario.tax,e.scenario.turnover,
      e.why,caption(e),e.roots.join(' / '),e.relaxed,e.relaxedGap,e.est?.current?.low,e.est?.current?.high,
      e.est?.next?.low,e.est?.next?.high,e.lower,e.upper,i+1])],'market-atlas-growth-'+v.ref+'.csv')
}

function Help({close}:{close:()=>void}){
  return <Modal title="織り込み比較の読み方" close={close}>
    <h3>株価が要求する成長を実績・予想と比較する</h3>
    <p>差は「逆DCFで株価に必要な売上の年平均成長率 − 選択した基準」です。「実績・予想の高い方」では、過去3年と予想2年の年率のうち高い値を採用します。差が＋5ptなら、両方を少なくとも年5ポイント上回る成長を仮定すると株価に届きます。</p>
    <p>破線は差が0の位置です。上側は基準を上回る銘柄です。点を押すとランキングと下の詳細が連動します。図をドラッグすると囲んだ銘柄だけを再表示します。圧縮目盛ではゼロ近辺を広げて両端を縮めています。集計と順位には実数を使います。</p>
    <p>「好条件でも超過」は通常の前提と、割引率を1ポイント下げて到達営業利益率を3ポイント上げた場合の両方で、差が指定した基準以上の銘柄です。代替条件が範囲外、複数解などの場合は対象外です。散布図は通常の前提での値を示します。</p>
    <h3>期間・出所</h3>
    <p>「予想2年上限」では翌期の売上予想の最高額を使って2年間の年率を求めます。楽観的な予想をどれだけ上回る成長が必要かを確認できます。上限は集計対象内の最高値で、統計的な信頼区間とは異なります。</p>
    <p>過去3年は連続4期の通期売上高から求めた年率です。今期は前期実績から今期の売上予想平均への増収率、翌期は今期予想から翌期予想への増収率です。予想2年の年率は（翌期売上予想平均 ÷ 前期実績）の平方根から1を引いて求めます。予想は集計元が取得時点に今期・翌期としていた各社の会計年度です。人数は売上予想の集計人数で、2期を使う場合は少ない方です。</p>
    <p>通期予想の起点と逆DCFの直近4四半期の末日は異なる場合があります。短期の予想を長期にわたって実現できる保証はありません。差は仮定を検討する手掛かりです。株価の過大評価や将来のリターンを確定できません。</p>
    <h3>集計対象</h3>
    <p>基礎データ、手入力前の株価、営業利益率の初期値は個別の逆DCFと共通です。銘柄別の保存条件は使いません。到達営業利益率の調整は各銘柄の初期値に加算して0.1〜100%に収めます。「個別の逆DCF」で選択中の前提を引き継げます。</p>
    <p>年率−50〜100%に解がない場合、複数解、増収で価値が下がる解、欠損、絞り込みに合わない予想は「未比較」で確認できます。初期状態で金融・REIT等、赤字・利益ゼロ、営業利益率100%超は注意銘柄とし、比較から外します。発行体に複数の上場株式クラスがある場合も銘柄ごとに集計します。</p>
    <p>純負債が不明な銘柄を含める場合は、下の「不明な純負債を0と仮定」にチェックします。金額が大きい企業ほど結果に影響します。株価の配信時刻、財務の決算期と予想取得日は銘柄ごとに確認してください。</p>
    <p><a href="https://www.tigzig.com/apis/yahoo-finance" target="_blank" rel="noreferrer">予想の取得元</a>　<a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces" target="_blank" rel="noreferrer">SECの開示データ</a></p>
  </Modal>
}

const termNames={wacc:'割引率',years:'予測期間',shift:'到達営業利益率の調整',terminal:'永久成長率',roic:'安定期ROIC',tax:'税率',turnover:'追加売上 ÷ 再投資'}
type Term=keyof typeof termNames
const termLimits:Record<Term,[number,number,number,string]>={wacc:[2,30,.25,'%'],years:[3,15,1,'年'],shift:[-15,25,.5,'pt'],
  terminal:[0,6,.25,'%'],roic:[1,60,.5,'%'],tax:[0,60,1,'%'],turnover:[.1,10,.1,'倍']}
function Inputs({terms,setTerms}:{terms:Terms,setTerms:Props['setTerms']}){
  const [more,open]=useState(false)
  const input=(k:Term)=>{
    const [min,max,step,unit]=termLimits[k]
    return <label key={k} className="gx-input"><span>{termNames[k]}</span>
      <input aria-label={'比較の'+termNames[k]} type="range" min={min} max={max} step={step} value={terms[k]}
        onChange={e=>setTerms({...terms,[k]:+e.target.value})}/>
      <b>{k==='shift'&&terms[k]>0?'+':''}{num(terms[k])}{unit}</b></label>
  }
  return <section className="panel gx-settings">
    <div className="gx-line"><h3>共通の逆DCF前提</h3>
      <button className="text-action" onClick={()=>open(true)}>詳細設定</button>
      <button className="text-action" onClick={()=>setTerms(standardTerms)}>初期値</button></div>
    {(['wacc','years','shift','terminal'] as Term[]).map(input)}
    <label className={terms.zeroDebt?'warn':''}><input type="checkbox" checked={terms.zeroDebt}
      onChange={e=>setTerms({...terms,zeroDebt:e.target.checked})}/> 不明な純負債を0と仮定</label>
    {more&&<Modal title="逆DCFの共通設定" close={()=>open(false)}>
      <p>変更は対象銘柄にまとめて反映します。割引率・安定期ROICはともに永久成長率より大きくしてください。</p>
      {(Object.keys(termNames) as Term[]).map(input)}
      <p>到達営業利益率の調整は現在の営業利益率に対するポイント差です。利益率がゼロ以下の企業には10%を基準に適用します。</p>
    </Modal>}
  </section>
}

function Evidence({e,terms,detail,upper}:{e:Entry,terms:Terms,detail:Props['detail'],upper:boolean}){
  const est=e.est,bridge=e.row.finance?.dcf
  const a=est?.current
  const range=a?.low&&a.high&&a.base?growthRate((a.low/a.base-1)*100)+' 〜 '+growthRate((a.high/a.base-1)*100):'—'
  const sensitivity=[-1,0,1].map(dt=>{
    const wacc=terms.wacc+dt
    const test=dt===0?e:solve(e,{...terms,wacc})
    return {wacc,value:test.reason?null:test.required}
  })
  return <section className="panel gx-evidence">
    <div className="gx-line"><strong>{e.ticker}</strong><Pin id={e.id}/><span className="truncate" title={e.row.name}>{e.row.name}</span>
      <span>{e.sector}</span>
      <button className="secondary" onClick={()=>detail(e)}><Calculator size={14}/>個別の逆DCF</button></div>
    <div className="gx-facts">
      <div>必要成長率<b className="gx-gold">{growthRate(e.required)}</b></div>
      <div>過去3年<b>{growthRate(e.past)}</b></div>
      <div>今期予想<b>{growthRate(e.current)}</b></div>
      <div>翌期予想<b>{growthRate(e.next)}</b></div>
      <div>{upper?'予想2年上限':'予想2年'}<b>{growthRate(upper?e.upper:e.two)}</b></div>
      <div>基準との差<b style={{color:e.gap!=null?relative(e.gap):undefined}}>{difference(e.gap)}</b></div>
    </div>
    <div className="gx-line gx-small"><span>{e.price?money(e.price):'—'}　{e.stamp}</span><span>{e.period}　営業利益率 {growthRate(e.op?.margin)} → {growthRate(e.target)}</span></div>
    <div className="gx-line gx-small"><span>割引率別の必要成長率</span>
      {sensitivity.map(z=><span key={z.wacc}>{num(z.wacc)}% → <b>{growthRate(z.value)}</b></span>)}</div>
    <div className="gx-line gx-small">
      <span>{est?(est.source??'Yahoo Finance')+'　取得 '+est.observed+'　今期 '+(est.current?.n??'—')+'人 ／ 翌期 '+(est.next?.n??'—')+'人':'売上予想未取得'}</span>
      {bridge?.url&&<a target="_blank" rel="noreferrer" href={bridge.url}>残高の開示 <ExternalLink size={12}/></a>}
      <a target="_blank" rel="noreferrer" href={analystUrl(e.ticker)}>予想の確認 <ExternalLink size={12}/></a>
    </div>
    <div className="gx-line gx-small"><span>{upper?'予想2年の幅':'今期予想の幅'}　<b>{upper?growthRate(e.lower)+' 〜 '+growthRate(e.upper):range}</b></span>
      <span>割引率−1pt・利益率＋3pt　必要 <b>{growthRate(e.relaxed)}</b>　差 <b>{difference(e.relaxedGap)}</b></span></div>
    <div className="gx-line gx-small">
      <span>通期前年比 {growthRate(e.last)}　株数 {e.approximate?'概算':e.shares?'開示':'—'}　純負債 {e.debt==null?'—':money(e.debt*1e6)}</span>
      <span className="warn">{[...new Set([e.why,caption(e)].filter(Boolean))].join(' · ')}</span>
    </div>
  </section>
}

function Sectors({pool,view,change}:{pool:Entry[],view:View,change:(v:Partial<View>)=>void}){
  const groups=new Map<string,number[]>()
  for(const e of pool)if(comparable(e)){
    const items=groups.get(e.sector)??[]
    items.push(e.gap);groups.set(e.sector,items)
  }
  const values=Array.from(groups,([name,items])=>({name,n:items.length,mid:median(items)!,high:items.filter(d=>d>=view.threshold).length}))
    .sort((a,b)=>b.mid-a.mid)
  const max=Math.max(1,...values.map(v=>Math.abs(v.mid)))
  return <section className="panel gx-sectors">
    <div className="gx-line"><h3>セクター別の差</h3><span>中央値</span><span>基準＋{view.threshold}pt以上 ／ 比較可</span></div>
    <div>{values.map(v=><button key={v.name} aria-pressed={view.sector===v.name} onClick={()=>change({sector:view.sector===v.name?'':v.name})}>
      <span className="truncate">{v.name}</span>
      <i><i style={{background:relative(v.mid),width:Math.abs(v.mid)/max*50+'%',left:(v.mid>0?50:50+50*v.mid/max)+'%'}}/></i>
      <b style={{color:relative(v.mid)}}>{difference(v.mid)}</b>
      <span>{num(v.high)} / {num(v.n)}</span></button>)}
      {!values.length&&<p>比較できるセクターがありません。</p>}
    </div>
  </section>
}

function Ranking({rows,view,change,pick,focus,reveal}:{rows:Entry[],view:View,change:(v:Partial<View>)=>void,pick:Props['pick'],focus:Row,reveal:number}){
  const [page,turn]=useState(0)
  const table=useRef<HTMLDivElement>(null)
  const lastFocus=useRef({id:view===standardView?focus.id:'',reveal})
  const pages=Math.max(1,Math.ceil(rows.length/size)),index=Math.min(page,pages-1)
  const position=rows.findIndex(e=>e.id===focus.id)
  useEffect(()=>{turn(0);if(table.current)table.current.scrollTop=0},[view])
  useEffect(()=>{
    if(lastFocus.current.id===focus.id&&lastFocus.current.reveal===reveal)return
    lastFocus.current={id:focus.id,reveal}
    if(position<0)return
    turn(Math.floor(position/size))
    const frame=requestAnimationFrame(()=>{
      const wrap=table.current,el=wrap?.querySelector<HTMLTableRowElement>('tr.selected')
      if(!wrap||!el)return
      if(el.offsetTop<wrap.scrollTop+el.offsetHeight||el.offsetTop+el.offsetHeight>wrap.scrollTop+wrap.clientHeight)
        wrap.scrollTop=el.offsetTop-wrap.clientHeight/2
    })
    return ()=>cancelAnimationFrame(frame)
  },[focus.id,reveal])
  function move(offset:number){turn(index+offset);if(table.current)table.current.scrollTop=0}
  const audit=view.mode==='incomplete'||view.mode==='all'
  const keys:SortKey[]=columns.filter(k=>!audit||!['target','relaxedGap'].includes(k))
    .map(k=>view.ref==='last'&&k==='past'?'last':view.ref==='upper'&&k==='two'?'upper':k)
  function tone(k:SortKey,e?:Entry){
    const ref=k===view.ref||e&&view.ref==='both'&&(k==='past'||k==='two')&&e.benchmark!=null&&e[k]===e.benchmark
    return [ref?'gx-ref':'',k==='target'||k==='relaxedGap'&&view.mode!=='stress'?'gx-extra':''].join(' ')
  }
  return <section className="panel gx-rank">
    <div className="gx-line"><h3>{audit?'収録状況':'織り込みランキング'}</h3>
      <span>{num(rows.length)} 銘柄</span>
      <label>並び順 <select aria-label="織り込みの並び順" value={view.sort} onChange={ev=>change({sort:ev.target.value as SortKey,desc:ev.target.value!=='ticker'})}>
        {Object.entries(labels).map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select></label>
      <button className="text-action" onClick={()=>change({desc:!view.desc})}>{view.desc?'降順 ↓':'昇順 ↑'}</button>
      <button className="secondary" disabled={!index} onClick={()=>move(-1)}>前へ</button>
      <span>{index+1} / {pages}</span>
      <button className="secondary" disabled={index>=pages-1} onClick={()=>move(1)}>次へ</button>
    </div>
    <div className="gx-scroll" ref={table}>
      <table><thead><tr><th>#</th>
        {keys.map(k=><th key={k} className={tone(k)} aria-sort={view.sort===k?(view.desc?'descending':'ascending'):'none'}
          title={k==='relaxedGap'?'割引率−1pt、到達営業利益率＋3ptでの差':labels[k]}>
          <button onClick={()=>change({sort:k,desc:view.sort===k?!view.desc:k!=='ticker'})}>
            {labels[k]}{k==='cap'?' $':''}{view.sort===k?view.desc?' ↓':' ↑':''}</button></th>)}
        {audit&&<th>未比較の理由</th>}</tr></thead>
        <tbody>{rows.slice(index*size,(index+1)*size).map((e,i)=><tr key={e.id} className={e.id===focus.id?'selected':''}
          title={e.row.name+'　'+(e.why||caption(e))} onClick={()=>pick(e.row)}>
          <td>{num(index*size+i+1)}</td>
          {keys.map(k=><td key={k} className={tone(k,e)}>
            {k==='ticker'?<button className="gx-symbol" aria-label={e.ticker+' の織り込み'}>{e.ticker}{(e.assumed||e.caution)&&<i>＊</i>}</button>:
              k==='cap'?e.cap?compact(e.cap,1):'—':k==='count'?e.count??'—':k==='gap'||k==='relaxedGap'?
                <b style={{color:e[k]!=null?relative(e[k]):undefined}}>{difference(e[k])}</b>:
              <span className={k==='required'?'gx-required':''}>{growthRate(e[k])}</span>}</td>)}
          {audit&&<td className="gx-why">{e.why||'比較可'}</td>}
        </tr>)}</tbody>
      </table>
      {!rows.length&&<p className="gx-empty">該当銘柄なし</p>}
    </div>
    <div className="gx-line gx-small"><span>青地は比較基準　·　＊ 注意銘柄・純負債0の仮定</span><span>好条件は割引率−1pt・利益率＋3pt</span></div>
  </section>
}

export function useGrowthEntries(all:Row[],data:Financials|undefined,v:View,terms:Terms,source:SalesSource){
  const stocks=useMemo(()=>data?all.map(r=>prepareStock(r,data)):[],[all,data])
  const solved=useMemo(()=>stocks.map(stock=>solve(stock,terms)),[stocks,terms])
  return useMemo(()=>solved.map(s=>compare(s,v.ref,source.estimates[s.ticker],v.minCount,v.caution,v.reported)),
    [solved,v.ref,v.minCount,v.caution,v.reported,source.estimates])
}

export default function GrowthLab({all,entries,selected,focus,pick,close,detail,view:v,setView,terms,setTerms,source,apply}:Props){
  const [modal,show]=useState<'help'|'sales'|null>(null)
  const [reveal,locate]=useState(0)
  const change=(next:Partial<View>)=>setView({...v,...next})
  const included=useMemo(()=>entries.filter(e=>selected.has(e.id)),[entries,selected])
  const scope=useMemo(()=>filterList(included,v),[included,v])
  const {pool,ready,excess,sorted}=scope
  const points=useMemo(()=>sorted.filter(comparable),[sorted])
  const current=entries.find(e=>e.id===focus.id)??entries[0]
  const invalid=invalidScenario(current.scenario)
  const allSectors=useMemo(()=>Array.from(new Set(all.map(r=>r.groups.sector))).sort(),[all])
  const isForecast=!['last','past'].includes(v.ref)
  const fields:Record<Mode,[string,number]>={
    all:['対象銘柄',scope.selected.length],comparable:['比較可',ready.length],
    excess:['基準＋'+v.threshold+'pt以上',excess.length],stress:['好条件でも超過',scope.stress.length],
    below:['基準未満',ready.filter(e=>e.gap<0).length],
    incomplete:['未比較',scope.selected.length-ready.length]
  }
  const causes=new Map<string,number>()
  if(v.mode==='incomplete')for(const e of scope.incomplete)causes.set(e.why,(causes.get(e.why)??0)+1)
  const center=median(ready,r=>r.gap)
  return <section className="gx" aria-label="成長の織り込み比較">
    <div className="gx-top gx-line">
      <h2>成長の織り込み</h2>
      <div className="segments">{(Object.keys(references) as Reference[]).map(key=>
        <button key={key} className={v.ref===key?'active':''} aria-pressed={v.ref===key}
          onClick={()=>change({ref:key,mode:'comparable',sort:'gap',desc:true,region:null})}>{references[key]}</button>)}</div>
      <div className="spacer"/>
      <button className="secondary" onClick={()=>show('sales')}><RefreshCw size={14}/>{source.busy?'予想取得中':'売上予想を補充'}</button>
      <button className="secondary" onClick={()=>show('help')}><CircleHelp size={14}/>読み方</button>
      <button className="secondary" onClick={()=>save(sorted,v)} disabled={!sorted.length}><Download size={14}/>比較結果CSV</button>
      <button className="secondary" onClick={close}><X size={14}/>比較を閉じる</button>
    </div>
    <div className="panel gx-summary">
      {(Object.keys(fields) as Mode[]).map(k=><button key={k} aria-pressed={v.mode===k}
        title={k==='stress'?'割引率を1pt下げ、到達営業利益率を3pt上げても、差が＋'+v.threshold+'pt以上':fields[k][0]}
        onClick={()=>change({mode:k,reason:''})}><span>{fields[k][0]}</span><strong>{num(fields[k][1])}</strong></button>)}
      <div>差の中央値 <strong style={{color:center!=null?relative(center):undefined}}>{difference(center)}</strong></div>
      <div>両期の予想あり <strong>{num(scope.selected.filter(e=>e.two!=null).length)}</strong></div>
    </div>
    <div className="gx-line gx-filters">
      <input type="search" aria-label="比較内で検索" placeholder="銘柄・企業名" value={v.query}
        onChange={e=>change({query:e.target.value})}/>
      <select aria-label="比較セクター" value={v.sector} onChange={e=>change({sector:e.target.value})}>
        <option value="">全セクター</option>{allSectors.map(s=><option key={s}>{s}</option>)}</select>
      <label>時価総額 <select aria-label="最低時価総額" value={v.cap} onChange={e=>change({cap:+e.target.value})}>
        <option value={0}>指定なし</option>{[.3,1,2,10,50,100,200].map(n=><option key={n} value={n}>${n}B以上</option>)}</select></label>
      <label>予想人数 <select aria-label="最低予想人数" disabled={!isForecast} value={v.minCount} onChange={e=>change({minCount:+e.target.value})}>
        {[1,3,5,10,20].map(n=><option key={n} value={n}>{n}人以上</option>)}</select></label>
      <label>差の基準 <select aria-label="織り込み差の基準" value={v.threshold} onChange={e=>change({threshold:+e.target.value})}>
        {[0,2,5,10,15,20,30].map(n=><option key={n} value={n}>＋{n}pt</option>)}</select></label>
      <label><input type="checkbox" checked={v.caution} onChange={e=>change({caution:e.target.checked})}/>赤字・金融等を含む</label>
      <label><input type="checkbox" checked={v.reported} onChange={e=>change({reported:e.target.checked})}/>開示株数のみ</label>
      <button className="text-action" onClick={()=>setView(standardView)}><RotateCcw size={13}/>比較条件を戻す</button>
      <button className="secondary" disabled={!sorted.length} onClick={apply}>この{num(sorted.length)}銘柄で市場探索</button>
    </div>
    {invalid&&<p className="warn" role="alert">{invalid}</p>}
    <div className="gx-main">
      <section className="panel gx-scatter">
        <div className="gx-line"><h3>必要成長率と比較基準</h3><span>{num(points.length)}点</span>
          <label><input type="checkbox" checked={v.linear} onChange={ev=>change({linear:ev.target.checked})}/>等間隔目盛</label>
          <button className="secondary" disabled={!v.region} onClick={()=>change({region:null})}>範囲解除</button>
        </div>
        {v.mode==='incomplete'?<div className="gx-reasons">
          <div className="gx-line"><h3>未比較の理由</h3>
            {v.reason&&<button className="secondary" onClick={()=>change({reason:''})}>{v.reason} を解除</button>}</div>
          <p>理由を選ぶと右の表を絞れます。複数の理由がある場合は最初に該当したものを表示します。</p>
          {Array.from(causes).sort((a,b)=>b[1]-a[1]).map(([label,count])=>
            <button key={label} aria-pressed={v.reason===label} onClick={()=>change({reason:v.reason===label?'':label})}>
              <span>{label}</span><i style={{width:100*count/scope.incomplete.length+'%'}}/><b>{num(count)}</b></button>)}
        </div>:<>
          <div className="gx-line gx-small"><span>↑ 必要な売上成長率（年率・{terms.years}年間）</span><span>{v.linear?'等間隔':'圧縮目盛'}　点の大きさは時価総額</span></div>
          <GrowthPlot rows={points} focus={focus.id} label={references[v.ref]} linear={v.linear}
            pick={e=>{pick(e.row);locate(n=>n+1)}} brush={ids=>change({region:ids})}/>
          <div className="gx-line gx-small"><span className="gx-gold">● 基準以上</span><span className="gx-mint">● 基準未満</span>
            <span>破線は同率　·　ドラッグで絞り込み</span><b>{references[v.ref]} →</b></div></>}
      </section>
      <Ranking rows={sorted} focus={focus} pick={pick} view={v} change={change} reveal={reveal}/>
    </div>
    <div className="gx-bottom">
      <Inputs terms={terms} setTerms={setTerms}/>
      <Evidence e={current} terms={terms} detail={detail} upper={v.ref==='upper'}/>
      <Sectors pool={pool} view={v} change={change}/>
    </div>
    <div className="gx-line gx-foot">
      <span>差 ＝ {terms.years}年間の必要売上成長率 − {v.ref==='both'?'過去3年と予想2年の高い方':references[v.ref]}。{v.mode==='stress'?'好条件は割引率−1pt・到達営業利益率＋3ptです。':isForecast?'短期予想と長期の仮定は期間が異なります。':'過去の実績を将来の年率と比較しています。'}</span>
      <span>{source.busy?source.message:!sorted.some(e=>e.id===focus.id)?focus.ticker+' は表示リスト外です':'株価の過大評価を断定するものではありません。'}</span>
    </div>
    {modal==='help'&&<Help close={()=>show(null)}/>}
    {modal==='sales'&&<SalesSources source={source} all={all} entries={included} focus={focus} close={()=>show(null)}/>}
  </section>
}
