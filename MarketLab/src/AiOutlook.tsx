import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,BookOpen,Building2,ChevronRight,Download,FileCheck2,Handshake,ListOrdered,RotateCcw,ShieldCheck,Target,TriangleAlert,X} from 'lucide-react'
import {num,type Dataset,type Row} from './model'
import {Modal,Pin} from './Panels'
import {axes,demandTypes,effects,initialFilters,matches,matchesRoute,outlookCsv,period,rankOutlook,sectors,sortOutlook,weights,type Candidate} from './outlookModel'
import './outlook.css'

// Keep this projection alive when the detail pane replaces the ranking.
export function useOutlook(rows:Row[],data:Dataset|undefined,selected:Set<string>,filter:typeof initialFilters){
  const ranked=useMemo(()=>data?rankOutlook(rows,data.finance,data.outlook):[],[rows,data])
  return useMemo(()=>{
    const pool=ranked.filter(r=>selected.has(r.row.id))
    // Each set of counts respects the other filters, including the market selection.
    const available=pool.filter(r=>matches(r,{...filter,effect:'',route:''}))
    const filtered=available.filter(r=>matchesRoute(r,filter.route))
    const byEffect=available.filter(r=>!filter.effect||r.effects.includes(filter.effect))
    const list=byEffect.filter(r=>matchesRoute(r,filter.route)).sort((a,b)=>sortOutlook(a,b,filter.sort))
    return {ranked,pool,filtered,byEffect,list,filter,universe:rows.length,archived:!!data?.outlook}
  },[ranked,selected,filter,rows.length,data?.outlook])
}
type Props={outlook:ReturnType<typeof useOutlook>,set:(next:typeof initialFilters)=>void,focus:string,pick:(id:string)=>void,detail:(id:string)=>void,close:()=>void,reset:()=>void}
function change(value:number|null,unit='%'){
  return value===null?'—':<span className={value>0?'pos':value<0?'neg':''}>{value>0?'+':''}{num(value,1)}{unit}</span>
}
function exportList(list:Candidate[]){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([outlookCsv(list)],{type:'text/csv;charset=utf-8'}))
  link.download='MarketAtlas-AI-'+period.slice(0,10).replaceAll('.','')+'-'+list.length+'.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
function Method({count,universe,close}:{count:number,universe:number,close:()=>void}){
  return <Modal title="AI恩恵の評価方法" close={close}>
    <div className="ao-method">
      <h3>{period}　事業に効果が表れる可能性</h3>
      <p>米国上場株{num(universe)}銘柄の収録データから、AI利用・関連売上の開示、業績、人員、取引関係を確認。決算資料や協業先の発表を追加で調べ、参入障壁を高く評価し、1年以内に効果が出る経路を説明できる{count}社を選びました。全銘柄を同じ深さで調査した網羅リストではありません。</p>
      <p><b>直接</b> は自社の業務や製品にAIを使う効果です。<b>間接</b> は顧客がAIを使うことで配信・防御、実験、製造などへの支出が増えるという仮説です。無料利用や試作回数の減少で売上に結び付かないこともあります。</p>
      <p>経路の分類は今回調べた仮説に限ります。複数の経路に該当しても1社として採点し、経路別の絞り込みでも総合点は共通です。定量効果は別の経路の実績を含みます。技術文化の参考情報は加点していません。</p>
      <p>最初の4項目は資料に基づく5段階の判断です。各評点を5で割り、配点を掛けます。総合点が同じなら実現性、開示根拠、参入障壁、銘柄記号の順で比較します。数点の差は目安です。</p>
      {[
        '既に成果を測定し拡大中なら5、本稼働は4、具体的な展開や試験は3。新薬は承認を前提にせず、研究や治験の工数を評価します。',
        '規制対応、独自データ、設備、取引網など複数の障壁が重なると5、強い固有資産があれば4。AIの機能だけをまねても代替できない理由を重視します。',
        '共同開発や相互供給は5、戦略提携・製品連携は4、特定企業の技術導入は3、外部協業の裏付けが弱い場合は2以下。効果を報告した部署と提携先の関係が別の場合があります。',
        '自社で測った効果や定量的な成果の報告は5、定性効果・稼働規模や顧客事例は4、導入の確認は3、計画は2。自社推計を含み、独立した因果検証はありません。',
        '収録済みの「全米AI恩恵」の採用期で増収4点、営業黒字2点、営業利益率の前年同期比改善4点。マイナスは0点、横ばい・欠測は各項目の半分。比較値がない場合は「全米財務」の通期値で補い、利益率差は欠測とします。'
      ].map((text,i)=><div key={i}><b>{axes[i]}　{weights[i]}点</b><p>{text}</p></div>)}
      <p>「収録業績」の下には、全候補の欠測項目に与える点を半分から0に変えて再計算した順位も表示します。横ばいの扱いは変えません。銀行など営業利益率を比較しにくい企業は特に影響を受けます。</p>
      <p>人員効率には採用の抑制や他業務への再配置も含みます。工数短縮や常勤換算人数から解雇人数を推定しません。買収、為替、再編なども業績に影響します。株価水準、配当、期待リターンは採点対象外です。株価更新でこの調査内容は変わりません。</p>
    </div>
  </Modal>
}

function Engineering({r}:{r:Candidate}){
  const {investment,benchmark,jobs,github,external}=r.culture??{}
  if(investment?.ratio==null&&!jobs&&!github&&!external)return null
  return <details className="ao-engineering">
    <summary>技術文化の手掛かり
      {investment?.ratio!=null&&<span>研究開発費率 {num(investment.ratio,1)}%</span>}
      {jobs&&<span>Engineer求人 {num(jobs.share,1)}%</span>}
    </summary>
    {investment?.ratio!=null&&<p><a href={investment.url} target="_blank" rel="noopener noreferrer">{investment.day}期の研究開発費</a>は売上高の{num(investment.ratio,1)}%。
      {benchmark&&<>比較対象の{benchmark.label}（{num(benchmark.n)}社）の中央値は{num(benchmark.median,1)}%。</>}</p>}
    {jobs&&<p>{jobs.day}の<a href={'https://boards-api.greenhouse.io/v1/boards/'+jobs.board+'/jobs'} target="_blank" rel="noopener noreferrer">公開求人</a>{num(jobs.count)}件のうち、職名にEngineerまたはEngineersを含むものは{num(jobs.eng)}件。社員の職種構成とは異なります。</p>}
    {github&&<p>2026年4〜6月の<a href={'https://github.com/'+github.org} target="_blank" rel="noopener noreferrer">GitHubの公開開発</a>に参加した{num(github.participants)}アカウントのうち{num(github.repeat)}件は複数月に参加。社外の参加者も含みます。</p>}
    {external&&<p><a href={external.url} target="_blank" rel="noopener noreferrer">{external.org}（{external.day}）</a>　{external.text}</p>}
    <p>「企業風土・技術文化」の参考情報です。個々の技術力や仕事への誇りを測るものではなく、総合点には含めません。</p>
  </details>
}

function Analysis({r,detail,indirect}:{r:Candidate,detail:Props['detail'],indirect:boolean}){
  const local=r.local
  const supply=r.demand&&<p className="ao-demand"><b>間接</b>{r.demand}</p>
  return <section className="ao-analysis" aria-label="選択企業の調査結果">
    <div className="ao-name">
      <div><small>総合 {r.rank} 位　/　{r.industry}</small><h2>{r.name} <span>{r.ticker}</span></h2></div>
      <Pin id={r.row.id}/>
      <button className="secondary" onClick={()=>detail(r.row.id)}><Building2/>企業・決算<ChevronRight/></button>
    </div>
    <div className="ao-bars">
      <strong>{r.score}<small> / 100</small></strong>
      {axes.map((name,i)=><div key={name}>
        <div>{name}<b>{r.points[i]}<span>/{weights[i]}</span></b></div>
        <div className="ao-track"><i style={{width:100*r.points[i]/weights[i]+'%'}}/></div>
      </div>)}
    </div>
    <div className="ao-notes">
      <div className="ao-thesis">
        <h3><Target/>今後1年の見立て{r.indirect.length>0&&<small>{r.indirect.join(' / ')}</small>}</h3>
        {indirect&&supply}
        {r.direct&&<p><b>直接</b>{r.thesis}</p>}
        {!indirect&&supply}
      </div>
      <div><h3><FileCheck2/>公表された実績・進捗</h3><p>{r.fact}</p></div>
      <div className="ao-pair">
        <div><h3><ShieldCheck/>模倣を防ぐもの</h3><p>{r.moat}</p></div>
        <div><h3><Handshake/>AIをめぐる協業</h3><p>{r.partner}</p></div>
      </div>
      <div className="ao-risk"><h3><TriangleAlert/>見立てが外れる条件</h3><p>{r.risk}</p></div>
      <div className="ao-watch"><b>次に追う指標</b> {r.watch}</div>
      <Engineering r={r}/>
      <div className="ao-results">
        <h3>収録業績 <small>{r.end?r.end+' 期末・'+r.freq:'比較期未収録'}　前年同期比</small></h3>
        <div>
          <div>増収率<b>{change(r.sales)}</b></div>
          <div>営業利益率<b>{r.margin===null?'—':num(r.margin,1)+'%'}</b></div>
          <div>利益率差<b>{change(r.delta,'pt')}</b></div>
          <div>従業員数<b>{r.employees===null?'—':num(r.employees)+'人'}</b><small>{r.staffDate||'測定日不明'}</small></div>
        </div>
        <small>全社業績にはAI以外の要因も含みます。— は比較値なし。</small>
        <p className="ao-alternative">全候補の業績欠測を0点とした場合　<b>{r.conservative}点・{r.alternativeRank}位</b>
          {r.conservative<r.score&&<span>　通常は欠測項目に計{r.score-r.conservative}点を配分</span>}
        </p>
      </div>
      <div className="ao-sources">
        <h3><BookOpen/>資料を確認 <small>{r.sources.length}件</small></h3>
        {r.sources.map(s=><a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer"><time>{s.date}</time><span>{s.title}</span><ArrowUpRight/></a>)}
        {local?.note&&<details><summary>既存調査「全米AI恩恵」の記録</summary>
          <p>{local.note}</p>{local.caution&&<p>{local.caution}</p>}
          {local.url&&<a href={local.url} target="_blank" rel="noopener noreferrer">{local.event_date}　{local.kind}の資料<ArrowUpRight/></a>}
        </details>}
      </div>
    </div>
  </section>
}

export default function AiOutlook({outlook,set,focus,pick,detail,reset,close}:Props){
  const {ranked,pool,filtered,byEffect,list,filter,universe}=outlook
  const indirect=!!filter.route&&filter.route!=='直接'
  const routeCount=(route:string)=>byEffect.filter(r=>matchesRoute(r,route)).length
  const [method,show]=useState(false)
  const table=useRef<HTMLDivElement>(null)
  const current=list.find(r=>r.row.id===focus)||list[0]
  const update=(patch:Partial<typeof initialFilters>)=>set({...filter,...patch})
  function search(query:string){
    update({query})
    const key=query.normalize('NFKC').trim().toLowerCase()
    if(!key)return
    // Keep partners in rank order, but open the company the user named.
    const exact=pool.find(r=>r.ticker.toLowerCase()===key||r.name.normalize('NFKC').toLowerCase()===key)
    if(exact&&matches(exact,{...filter,query}))pick(exact.row.id)
  }
  function clear(){
    set(initialFilters)
    if(pool.length<ranked.length)reset()
  }
  useEffect(()=>{
    if(current&&current.row.id!==focus)pick(current.row.id)
  },[current,focus,pick])
  useEffect(()=>{
    const container=table.current
    const active=container?.querySelector<HTMLElement>('[aria-pressed=true]')
    if(!container||!active)return
    const box=container.getBoundingClientRect(),row=active.getBoundingClientRect()
    const top=box.top+(container.firstElementChild?.clientHeight??0)
    if(row.top<top)container.scrollTop+=row.top-top
    else if(row.bottom>box.bottom)container.scrollTop+=row.bottom-box.bottom
  },[current,list])
  return <div className="ao">
    <div className="ao-head">
      <h2><ListOrdered/>AI恩恵ランキング</h2>
      <span>{period} {new Date().toISOString().slice(0,10)>period.split(' – ')[1].replaceAll('.','-')?' · 評価期間終了（過去の調査）':''}</span>
      <small>{outlook.archived?'調査時点の業績で集計':'今後1年の事業効果で評価'}　株価の上昇余地は対象外</small>
      <div className="spacer"/>
      <button className="secondary" onClick={()=>show(true)}><BookOpen/>採点方法</button>
      <button className="secondary" disabled={!list.length} onClick={()=>exportList(list)}><Download/>一覧CSV</button>
      <button className="icon-action" onClick={close} aria-label="AI恩恵ランキングを閉じる"><X/></button>
    </div>
    <div className="ao-filters">
      <div role="group" aria-label="恩恵の経路" className="ao-effects ao-routes">
        {['','直接','間接'].map(route=><button key={route} aria-pressed={route==='間接'?indirect:filter.route===route}
          title={route==='直接'?'自社の業務や製品でAIを活用':route==='間接'?'顧客のAI活用で増える支出を種類別に表示':'両方に該当する企業も1社として集計'}
          onClick={()=>update({route})}>{route||'全経路'} <span>{routeCount(route)}</span></button>)}
      </div>
      <div role="group" aria-label="期待する効果" className="ao-effects">
        {['',...effects].map(e=><button key={e} aria-pressed={filter.effect===e} onClick={()=>update({effect:e})}>
          {e||'全効果'} <span>{e?filtered.filter(r=>r.effects.includes(e)).length:filtered.length}</span>
        </button>)}
      </div>
      <select aria-label="候補の分野" value={filter.sector} onChange={e=>update({sector:e.target.value})}><option value="">全分野</option>{sectors.map(s=><option key={s}>{s}</option>)}</select>
      <input type="search" placeholder="銘柄・業務・協業先" aria-label="候補を検索" value={filter.query} onChange={e=>search(e.target.value)}/>
      {([['strong','障壁が最高評価'],['partner','提携・共同開発'],['measured','定量効果あり']] as const).map(([key,label])=>
        <label key={key}><input type="checkbox" checked={filter[key]} onChange={e=>update({[key]:e.target.checked})}/>{label}</label>)}
      <button className="clear" onClick={()=>set(initialFilters)}><RotateCcw/>候補条件を解除</button>
      {indirect&&<div role="group" aria-label="間接需要の種類" className="ao-effects ao-types">
        <strong>顧客の支出先</strong>
        {['間接',...demandTypes].map(route=><button key={route} aria-pressed={filter.route===route} onClick={()=>update({route})}>
          {route==='間接'?'すべて':route} <span>{routeCount(route)}</span>
        </button>)}
        <small>経路の重複あり　点数・効果は企業単位</small>
      </div>}
    </div>
    <div className="ao-body">
      <section className="ao-ranking" aria-label="候補企業">
        <div className="ao-count">
          <b>{list.length} <small>/ {ranked.length}社</small></b>
          <small>{pool.length<ranked.length?'市場の絞り込み適用中　':''}順位は全候補で固定</small>
          <div className="spacer"/>
          <select value={filter.sort} aria-label="候補の並び順" onChange={e=>update({sort:e.target.value})}>
            {['おすすめ順',...axes,'増収率','利益率差'].map(s=><option value={s} key={s}>{s==='おすすめ順'?s:s+'が高い順'}</option>)}
          </select>
        </div>
        <div className="ao-scroll" ref={table} onKeyDown={e=>{
          if(!current||!['ArrowDown','ArrowUp'].includes(e.key))return
          e.preventDefault()
          const next=list[list.indexOf(current)+(e.key==='ArrowDown'?1:-1)]
          if(next){pick(next.row.id);table.current?.querySelector<HTMLButtonElement>('[data-symbol="'+next.ticker+'"]')?.focus({preventScroll:true})}
        }}>
          <div className="ao-line ao-columns"><span>順位</span><span>企業 / 銘柄</span><span>経路 / 効果</span><span>総合点</span><span>増収率</span><span>利益率差</span><span>期末</span><span className="ao-highlight">{indirect?'間接需要の見立て':'公表実績・進捗'}</span></div>
          {list.map(r=><button key={r.ticker} data-symbol={r.ticker} className="ao-line ao-item" aria-pressed={current===r} onClick={()=>pick(r.row.id)}>
            <span>{r.rank}</span>
            <span className="ao-company"><b className="truncate">{r.name}</b><small className="truncate"><em>{r.ticker}</em>　{r.industry}</small></span>
            <span className="ao-tags">{r.indirect.length>0&&<span className="ao-route">{r.routeLabel}</span>}{effects.map((e,i)=>r.effects.includes(e)&&<span className={'ao-e'+i} key={e}>{e}</span>)}</span>
            <span className="ao-score">{r.score}<span className="ao-track"><i style={{width:r.score+'%'}}/></span></span>
            <span>{change(r.sales)}</span><span>{change(r.delta,'pt')}</span>
            <span>{r.end?.slice(0,7)||'—'}<small>{r.end&&r.freq}</small></span>
            <span className="ao-highlight">{indirect?r.demand:r.highlight}</span>
          </button>)}
          {!list.length&&<div className="ao-empty">この条件に該当する候補はありません。<button className="secondary" onClick={clear}>市場と候補の条件をすべて解除</button></div>}
        </div>
        <div className="ao-foot">行を選択・↑↓で移動　/　増収率・営業利益率差は前年同期比　/　人員効率には増員の抑制も含みます</div>
      </section>
      {current?<Analysis key={current.ticker} r={current} detail={detail} indirect={indirect}/>:<div className="ao-empty">候補を選ぶと実績、見通し、リスクと資料を表示します。</div>}
    </div>
    {method&&<Method count={ranked.length} universe={universe} close={()=>show(false)}/>}
  </div>
}
