import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,BookOpen,Building2,ChartScatter,ChevronLeft,ChevronRight,Clipboard,Download,RotateCcw,Search,Star,TriangleAlert,X} from 'lucide-react'
import {Modal,Pin} from './Panels'
import {num,saveCSV,type Row} from './model'
import {asOf,barrierGrid,barriers,categories,factors,industries,initialBarrierFilter,levels,noticeDate,ranges,
  screenBarriers,sectors,sources,states,type Barrier,type BarrierFilter} from './barrierModel'
import './barriers.css'

export const initialBarrierView={filter:initialBarrierFilter,ticker:'',per:50}
type Props={
  rows:Row[],selected:Set<string>|null,clear:()=>void,view:typeof initialBarrierView,
  change:(view:typeof initialBarrierView)=>void,pick:(id:string)=>void,detail:(id:string)=>void,apply:(ids:Set<string>)=>void
}
const countsByState=states.map((_,i)=>barriers.filter(r=>r.state===i).length)
const shortFactors=['規制','設備','技術','切替','集積']
function Link({href,children}:{href:string,children:string}){
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight/></a>
}

function Method({close}:{close:()=>void}){
  return <Modal title="参入障壁の採点方法と出典" close={close}>
    <div className="eb-method">
      <h3>新たな競合が同じ事業を始める難しさ</h3>
      <p>各項目を0〜2点で評価し、合計します。0点は障壁が弱いか根拠が乏しく、1点は相応の期間や費用がかかり、2点は許認可や長期の実証、大規模な再構築などを必要とします。</p>
      {factors.map(([key,name,description])=><div key={key}><b>{name}</b>　{description}</div>)}
      <p>6〜10点は「高い」、4〜5点は「やや高い」、2〜3点は「中程度」、0〜1点は「限定的」です。<Link href="https://www.justice.gov/atr/merger-guidelines/applying-merger-guidelines/guideline-6">米司法省の考え方</Link>を参考にした独自推定で、割安さや将来の利益、買い推奨の度合いは示しません。</p>
      <p>候補のうち3,461銘柄は業種の共通基準、609銘柄は細分化した事業別の基準で採点しました。このうち計44銘柄には個別の公表資料もあります。創薬の承認や電力の料金規制などは既存企業にも負担になります。</p>
      <h3>同業の売上上位</h3>
      <p><Link href={sources.industries}>Stock Analysis の比較業種</Link>で売上が正の銘柄が8件以上あり、上位4分の1（枠数は切り上げ）に入って売上が1億米ドル以上の銘柄です。比較にはSBI取扱外を含みます。売上規模は加点しません。</p>
      <p>順位がある候補は3,781銘柄です。未取得275銘柄とゼロ以下14銘柄は順位を空欄にしました。決算期の違いや株式クラス間の売上重複にご注意ください。</p>
      <h3>収録範囲　{asOf} 時点</h3>
      <p><Link href={sources.listing}>SBI証券の取扱一覧</Link>の普通株式3,982行とADR等306行から、両欄にある9記号を統合しました。ETFは除外し、CHAは現在のChageeを採用しました。</p>
      <p>{noticeDate}の<Link href={sources.notices}>注意銘柄</Link>・<Link href={sources.suspensions}>取扱停止一覧</Link>と
        <Link href="https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt">Nasdaq</Link>・<Link href="https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt">他市場の名簿</Link>を照合しました。記号変更や停止、名簿不一致などは別枠です。名簿の不一致だけでは上場廃止と断定できません。</p>
      <p>株価更新時もこの調査内容は固定です。現在の買付可否はSBI証券の注文画面で確認してください。グラフ比較には、今の分析対象に対応する買付候補だけを使います。</p>
    </div>
  </Modal>
}

function Excel({list,close}:{list:Barrier[],close:()=>void}){
  const area=useRef<HTMLTextAreaElement>(null)
  const tsv=useMemo(()=>barrierGrid(list).map(row=>row.map(v=>{
    if(typeof v==='number')return v
    const s=(v??'').replace(/[\r\n\t]/g,' ')
    return /^\s*[+=@-]/.test(s)?"'"+s:s
  }).join('\t')).join('\r\n'),[list])
  useLayoutEffect(()=>{area.current?.select()},[])
  return <Modal title="Excelに貼り付け" close={close}>
    <p>見出しと{num(list.length)}銘柄を選択しました。Ctrl+C でコピーし、Excelで Ctrl+V を押してください。</p>
    <textarea className="eb-export" ref={area} readOnly aria-label="Excel用のタブ区切りデータ" value={tsv} onFocus={e=>e.currentTarget.select()}/>
    <button className="secondary" onClick={()=>area.current?.select()}>すべて選択</button>
  </Modal>
}

function money(n:number|null){
  if(n==null)return '未取得'
  const a=Math.abs(n)
  return (a>=1e8?num(n/1e8)+'億':a>=1e4?num(n/1e4)+'万':num(n))+'米ドル'
}

function Analysis({r,row,detail}:{r:Barrier,row?:Row,detail:Props['detail']}){
  return <section className="panel eb-detail" aria-label="参入障壁の内訳">
    <div className="eb-name">
      <div><small>{r.exchange}　{categories[r.category]}{r.former&&'　旧 '+r.former}</small>
        <h2><b>{r.ticker}</b> {r.name}</h2></div>
      {row&&<><Pin id={row.id}/><button className="secondary" onClick={()=>detail(row.id)}><Building2/>企業・決算</button></>}
    </div>
    {!!r.state&&<p className="eb-alert"><TriangleAlert/>別枠　{states[r.state]}　{r.notice}</p>}
    <div className="eb-grade" data-level={r.level}>
      <div><strong>{r.score??'—'}</strong>{r.score!=null&&' / 10 点'}　<b>{levels[r.level]}</b></div>
      <small>{r.basis}</small>
    </div>
    <div>
      <h3>{r.business}</h3>
      <p>{r.why}</p>
    </div>
    {r.points?<div className="eb-breakdown">
      {factors.map(([key,name,description],i)=>{
        const n=r.points![i]
        return <div key={key} title={description}>
          <span>{name}</span><i className={n>=1?'filled':''}/><i className={n===2?'filled':''}/><b>{n} <small>/ 2</small></b>
          <small className="eb-explain">{description}</small>
        </div>
      })}
    </div>:<p>対象事業を確定できないため未採点です。</p>}
    {r.proof&&<div className="eb-proof"><h3>確認した事実　<Link href={r.proof.url}>公表資料</Link></h3><p>{r.proof.fact}</p></div>}
    <div><h3>確認したい点</h3><p>{r.risk}</p></div>
    <div className="eb-sales">
      <div className="flexline"><h3>売上規模</h3><small>{r.sector}　/　{r.industry}</small></div>
      <div className="eb-revenue"><span>概算 <b>{money(r.revenue)}</b></span>
        <span>同業順位 <b>{r.rank?r.rank+'位 / '+r.peers:'なし'}</b></span>
        {r.large&&<em>同業上位・1億米ドル以上</em>}
      </div>
      <small>{r.industryUrl?<Link href={r.industryUrl}>同業の売上比較</Link>:'業種は取扱一覧などから補完'}
        {r.source===2&&'（同一企業の別株式クラス）'}
        {!r.rank&&(r.revenue==null?'　売上データなし':'　売上がゼロ以下')}
        {!!r.peers&&r.peers<8&&'　同業8銘柄未満のため上位判定を保留'}</small>
    </div>
    <div className="eb-links">
      <span>{states[r.state]}</span>
      <Link href={sources.listing}>SBI取扱一覧</Link><Link href={sources.notices}>注意銘柄</Link>
      {r.state===4&&<Link href={sources.suspensions}>取扱停止</Link>}
      {r.former&&<Link href={sources.changes}>記号変更</Link>}
      {r.state===5&&<Link href={sources.delisted}>上場廃止情報</Link>}
    </div>
    {!r.state&&!row&&<small>この分析対象に未収録のため、比較と企業・決算への移動はできません。</small>}
  </section>
}

export default function EntryBarriers({rows,selected,clear,view,change,pick,detail,apply}:Props){
  const {filter:f,ticker,per}=view
  const [dialog,show]=useState<'method'|'excel'|null>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const {linked,english}=useMemo(()=>{
    const linked=new Map<string,Row>(),english=new Map<string,string>()
    for(const row of rows)if(row.barrier){
      linked.set(row.barrier.ticker,row)
      english.set(row.barrier.ticker,row.name.normalize('NFKC').toUpperCase())
    }
    return {linked,english}
  },[rows])
  const pool=useMemo(()=>selected?barriers.filter(r=>{
    const row=linked.get(r.ticker)
    return row&&selected.has(row.id)
  }):barriers,[selected,linked])
  const {list,counts,total,highLarge}=useMemo(()=>screenBarriers(f,pool,english),[f,pool,english])
  const ids=useMemo(()=>{
    const ids=new Set<string>()
    for(const r of list){
      const row=linked.get(r.ticker)
      if(row)ids.add(row.id)
    }
    return ids
  },[list,linked])
  const index=Math.max(0,list.findIndex(r=>r.ticker===ticker)),active=list[index]
  const current=active&&linked.get(active.ticker)
  useEffect(()=>{if(current)pick(current.id)},[current,pick])
  const page=Math.floor(index/per),pages=Math.ceil(list.length/per),start=page*per
  function update(patch:Partial<BarrierFilter>){change({...view,filter:{...f,...patch},ticker:''})}
  function select(pos:number){if(list[pos])change({...view,ticker:list[pos].ticker})}
  useLayoutEffect(()=>{
    const el=scroll.current
    if(!el)return
    const item=el.querySelector<HTMLElement>('[aria-pressed=true]')
    if(!item||index===start){el.scrollTop=0;return}
    const top=item.offsetTop,bottom=top+item.offsetHeight
    if(top<el.scrollTop)el.scrollTop=top
    else if(bottom>el.scrollTop+el.clientHeight)el.scrollTop=bottom-el.clientHeight
  },[list,index,start])
  const shortcut=f.level===0&&f.scale==='large'
  const disabled=!list.length
  return <section className="eb" aria-label="SBI証券の米国株 参入障壁">
    <div className="eb-controls">
      <select aria-label="参入障壁の対象" value={f.scope} onChange={e=>update({scope:e.target.value,level:-1})}>
        <option value="candidates">買付候補 {num(countsByState[0])}</option>
        <option value="all">全件 {num(barriers.length)}</option>
        <option value="other">別枠 {num(barriers.length-countsByState[0])}</option>
        {states.slice(1).map((name,i)=><option key={name} value={i+1}>{name} {countsByState[i+1]}</option>)}
      </select>
      <label className="eb-search"><Search/><input type="search" aria-label="参入障壁を検索" placeholder="ティッカー・銘柄名・事業・理由" value={f.query} onChange={e=>update({query:e.target.value})}/></label>
      <select aria-label="セクター" value={f.sector} onChange={e=>update({sector:e.target.value,industry:''})}>
        <option value="">全セクター</option>{sectors.map(v=><option key={v}>{v}</option>)}
      </select>
      <select aria-label="比較業種" value={f.industry} onChange={e=>update({industry:e.target.value})}>
        <option value="">全業種</option>{industries.filter(v=>!f.sector||v.sector===f.sector).map(v=><option key={v.slug}>{v.industry}</option>)}
      </select>
      <select aria-label="2点の障壁" value={f.axis} onChange={e=>update({axis:+e.target.value})}>
        <option value={-1}>2点の項目を指定</option>{factors.map(([key,label],i)=><option key={key} value={i}>{label} 2点</option>)}
      </select>
      <select aria-label="売上規模" value={f.scale} onChange={e=>update({scale:e.target.value})}>
        <option value="">売上規模すべて</option><option value="large">同業上位・1億米ドル以上</option>
        <option value="rank">順位あり</option><option value="missing">順位なし</option>
      </select>
      <select aria-label="採点区分" value={f.basis} onChange={e=>update({basis:e.target.value})}>
        <option value="">全採点区分</option>{['個別資料あり','事業を細分化','業種から推定','事業未確定等'].map(v=><option key={v}>{v}</option>)}
      </select>
      <select aria-label="SBI掲載欄" value={f.category} onChange={e=>update({category:+e.target.value})}>
        <option value={-1}>全掲載欄</option>{categories.map((v,i)=><option key={v} value={i}>{v}</option>)}
      </select>
      <button className="clear" onClick={()=>change(initialBarrierView)} aria-label="参入障壁の条件を解除"><RotateCcw/>リセット</button>
    </div>
    <div className="eb-levels" role="group" aria-label="参入障壁の水準">
      <button aria-pressed={f.level===-1} onClick={()=>update({level:-1})}>すべて <strong>{num(total)}</strong></button>
      {levels.map((v,i)=>i===4&&!counts[4]&&f.level!==4?null:<button key={v} data-level={i} aria-pressed={f.level===i}
        onClick={()=>update({level:f.level===i?-1:i})}>
        <span>{v} <small>{ranges[i]}</small></span><strong>{num(counts[i])}</strong>
        <small>{total?num(counts[i]*100/total,1)+'%':'—'}</small>
        <i style={{width:(total?counts[i]*100/total:0)+'%'}}/>
      </button>)}
      <button className="eb-high" aria-pressed={shortcut} onClick={()=>update(shortcut?{level:-1,scale:''}:{level:0,scale:'large'})}
        title="6点以上で、売上が同業上位4分の1かつ1億米ドル以上"><Star/>高い × 売上上位 <strong>{num(highLarge)}</strong></button>
    </div>
    <div className="eb-actions">
      <span role="status"><b>{num(list.length)}</b> 銘柄</span>
      <select aria-label="参入障壁の並び順" value={f.sort} onChange={e=>update({sort:e.target.value})}>
        <option value="score">点数の高い順</option><option value="low">点数の低い順</option><option value="ticker">ティッカー順</option>
        <option value="rank">同業内の上位順</option><option value="sales">売上の大きい順</option>
      </select>
      {selected&&<button className="secondary active" onClick={clear}>市場探索の絞り込み中 · 解除<X/></button>}
      <button className="secondary eb-compare" disabled={!ids.size} title="現在の分析対象と照合できる買付候補をグラフで比較"
        onClick={()=>apply(ids)}><ChartScatter/>{num(ids.size)} 銘柄を比較</button>
      {ids.size<list.length&&<small>比較対象外 {num(list.length-ids.size)}銘柄（別枠・未収録）</small>}
      <span className="spacer"/>
      <button className="source-button" onClick={()=>show('method')}><BookOpen/>採点方法と出典</button>
      <button className="secondary" disabled={disabled} onClick={()=>show('excel')}><Clipboard/>Excelに貼り付け</button>
      <button className="secondary" disabled={disabled} onClick={()=>saveCSV(barrierGrid(list),'SBI_US_Entry_Barriers_'+asOf.replaceAll('-','')+'.csv')}><Download/>一覧CSV</button>
    </div>
    <div className="eb-body">
      <section className="panel eb-ranking" aria-label="参入障壁の銘柄一覧">
        <div className="eb-line eb-header"><span>銘柄</span><span>参入障壁</span><span>主な事業・判断理由</span>
          <span className="eb-heat">{shortFactors.map((v,i)=><span key={v} title={factors[i][1]}>{v}</span>)}</span>
          <span className="eb-basis">採点区分</span><span className="eb-amount">売上概算</span><span>同業売上順位</span>
        </div>
        <div className="eb-scroll" ref={scroll} onKeyDown={e=>{
          const step=['ArrowDown','j'].includes(e.key)?1:['ArrowUp','k'].includes(e.key)?-1:0
          if(!step||e.ctrlKey||e.altKey||e.metaKey)return
          e.preventDefault()
          select(index+step)
          requestAnimationFrame(()=>scroll.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({preventScroll:true}))
        }}>
          {list.slice(start,start+per).map((r,i)=><button className="eb-line eb-item" key={r.ticker} data-ticker={r.ticker} data-level={r.level}
            aria-pressed={r===active} onClick={()=>select(start+i)}>
            <span><b>{r.ticker}</b>{r.former&&<small> 旧 {r.former}</small>}
              {!!r.state&&<em className="warn">　別枠</em>}<small className="truncate" title={r.name}>{r.name}</small></span>
            <span className="eb-score"><b>{r.score??'—'}</b> {levels[r.level]}<i><i style={{width:(r.score??0)*10+'%'}}/></i></span>
            <span>{r.business}<small className={'truncate '+(r.state?'warn':'')} title={r.notice||r.why}>{r.notice||r.why}</small></span>
            <span className="eb-heat">{factors.map(([key,name],j)=><span key={key} title={name} data-points={r.points?.[j]}>{r.points?.[j]??'—'}</span>)}</span>
            <span className="eb-basis">{r.basis}</span><span className="eb-amount">{money(r.revenue)}</span>
            <span>{r.rank?r.rank+' / '+r.peers:'—'}{r.large&&<small>同業上位</small>}</span>
          </button>)}
          {disabled&&<div className="eb-empty"><h3>一致する銘柄がありません</h3>
            <p>{selected?'市場探索の絞り込みを解除すると、別枠を含む一覧を検索できます。':'絞り込み条件を変更するか、対象を「全件」にして別枠も検索してください。'}</p>
            <button className="secondary" onClick={()=>{if(selected)clear();change(initialBarrierView)}}>すべての条件を解除</button></div>}
        </div>
        <div className="eb-paging">
          <span>{disabled?'0件':num(start+1)+'〜'+num(Math.min(start+per,list.length))+' 件'}</span>
          <select aria-label="1ページの銘柄数" value={per} onChange={e=>change({...view,per:+e.target.value})}>
            {[10,25,50,100].map(n=><option key={n} value={n}>{n}件</option>)}</select>
          <span className="spacer"/>
          <button className="icon-action" aria-label="参入障壁の前ページ" disabled={!page} onClick={()=>select(start-per)}><ChevronLeft/></button>
          <select aria-label="参入障壁のページ" disabled={disabled} value={page} onChange={e=>select(+e.target.value*per)}>
            {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages}</option>)}</select>
          <button className="icon-action" aria-label="参入障壁の次ページ" disabled={page+1>=pages} onClick={()=>select(start+per)}><ChevronRight/></button>
        </div>
      </section>
      {active&&<Analysis key={active.ticker} r={active} row={current} detail={detail}/>}
    </div>
    <small className="eb-foot">取引注意情報 {noticeDate} 時点。現在の買付可否はSBI証券の注文画面で確認してください。売上規模は参入障壁の点数に含みません。</small>
    {dialog==='method'&&<Method close={()=>show(null)}/>}
    {dialog==='excel'&&<Excel list={list} close={()=>show(null)}/>}
  </section>
}
