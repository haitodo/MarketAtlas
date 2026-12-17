import {QuoteBasis} from './Quotes'
import {payoutKeys} from './payoutModel'
import React,{useState,useMemo,useEffect,useRef} from 'react'
import {ArrowDown,ArrowUp,ArrowUpDown,Bookmark,ChevronRight,ChevronLeft,Download,ExternalLink,Search,SlidersHorizontal,X,Network,ArrowUpRight} from 'lucide-react'
import {create} from 'zustand'
import {num,pct,fmt,search,leaderMatch,download,available,financeDataCount,type Universe,type Dataset,type Row,type Axis,type Metric} from './model'

export function stored<T>(key:string,fallback:T):T{
 try{return JSON.parse(localStorage.getItem('atlas.v1.'+key)??'null')??fallback}catch{return fallback}
}
export function persist(key:string,item:any){
 try{localStorage.setItem('atlas.v1.'+key,JSON.stringify(item))}catch{console.warn('ブラウザの保存領域が無効です')}
}
const initial=stored<string[]>('pins',[])
export const useSaved=create<{ids:Set<string>,toggle:(key:string)=>void}>((set)=>({
 ids:new Set(Array.isArray(initial)?initial:[]),
 toggle:(id)=>set(s=>{const ids=new Set(s.ids);if(ids.has(id))ids.delete(id);else ids.add(id);persist('pins',Array.from(ids));return{ids}})
}))
export function Pin({id}:{id:string}){
 const pinned=useSaved(s=>s.ids.has(id)),toggle=useSaved(s=>s.toggle)
 return <button className={'icon-action pin '+(pinned?'pinned':'')} title={pinned?'保存を解除':'銘柄を保存'} aria-pressed={pinned} onClick={e=>{e.stopPropagation();toggle(id)}}><Bookmark size={16} fill={pinned?'currentColor':'none'}/></button>
}
export function Find({rows,pick}:{rows:Row[],pick:(r:Row,leader?:string)=>void}){
 const [q,Q]=useState(''),[active,A]=useState(false),[i,I]=useState(0)
 const input=useRef<HTMLInputElement>(null)
 const results=useMemo(()=>search(rows,q),[rows,q])
 useEffect(()=>{
   const key=(e:KeyboardEvent)=>{if(e.key==='/'&&!(e.target as HTMLElement).closest('input,select,textarea,dialog')){e.preventDefault();input.current?.focus()}}
   window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)
 },[])
 function choose(r:Row){pick(r,leaderMatch(r,q)?.name);Q('');A(false);input.current?.blur()}
 return <div className="find"><Search size={15}/><input ref={input} value={q} placeholder="銘柄・企業名・経営者名" aria-label="銘柄検索" onChange={e=>{Q(e.target.value);I(0)}} onFocus={()=>A(true)}
 onBlur={()=>A(false)} onKeyDown={e=>{
   if(e.nativeEvent.isComposing)return
   if(e.key==='Escape'){Q('');input.current?.blur()}
   if(e.key==='Enter'&&results[i])choose(results[i])
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();I(Math.max(0,Math.min(results.length-1,i+(e.key==='ArrowDown'?1:-1))))}
 }}/>
 {q?<button onClick={()=>Q('')} aria-label="検索解除"><X size={15}/></button>:<kbd>/</kbd>}
 {active&&q&&<div className="drop">{results.map((r,j)=>{
  const person=leaderMatch(r,q)
  return <button key={r.id} className={i===j?'hot':''} onMouseDown={e=>{e.preventDefault();choose(r)}} onMouseEnter={()=>I(j)}><b>{r.ticker}</b><span className="truncate">{person?person.name+' · '+r.name:r.name}</span><small>{person?.role||r.exchange}</small></button>
 })}{!results.length&&<p>この対象に一致する銘柄はありません</p>}</div>}
 </div>
}
export function Modal({title,children,close}:{title:string,children:React.ReactNode,close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close()},[])
 return <dialog ref={ref} aria-label={title} onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="dialog-wrapper"><header className="flexline"><h2>{title}</h2><button className="icon-action" aria-label="閉じる" onClick={close}><X size={20}/></button></header>
   <div className="dialog-body">{children}</div></div></dialog>
}
const financeStages={reported:'収録値',derived:'計算値',macro:'マクロ',category:'分類項目',pending:'未取得'}
function DictionaryEntry({m,name}:{m:Metric,name?:string}){
 const stage=m.finance_status
 const count=m.finance_count??0
 return <details className="dictionary-entry">
   <summary className="dict-row">
    <div>{name||m.definition_ja}<small>{m.layer} · {m.unit}</small></div>
    <span>{stage&&<strong>{financeStages[stage]} {count>0&&num(count)+(stage==='macro'?'観測':'件')}</strong>}
      <small>旧調査 {m.status==='pending'?'未取得':num(m.snapshot_non_null??0)+'社'}</small></span>
   </summary>
   <div className="definition">
    <code>{m.metric_id}</code>
    <p>{m.definition_ja}</p>
    {stage&&<><p><b>{stage==='macro'?'マクロ系列':'全米財務'}</b>　{m.finance_method||'このデータには値がありません。'}</p>
      {m.finance_source&&<p><b>出典</b>　{m.finance_source}</p>}</>}
    {m.calculation_or_rule&&<p><b>元の辞書</b>　{m.calculation_or_rule}{m.formula_review?'（式は要確認）':''}</p>}
   </div>
 </details>
}
export function DataNotes({d}:{d:Dataset}){
 const [q,Q]=useState('')
 const [status,S]=useState('all')
 const [stage,filter]=useState('')
 const finance=d.finance
 const labels=new Map(finance?.axes.map(a=>[a.key,a.label]))
 const words=q.trim().normalize('NFKC').toLowerCase().split(/\s+/)
 const list=d.metrics.filter(a=>{
   const haystack=[labels.get(a.metric_id),a.definition_ja,a.layer,a.metric_id,a.primary_view,a.finance_method,a.finance_source,a.calculation_or_rule].join(' ').normalize('NFKC').toLowerCase()
   return words.every(w=>haystack.includes(w))&&(status==='all'||a.status===status)&&(!stage||a.finance_status===stage)
 })
 return <>
 <h3>米国上場株の範囲</h3>
 <p>株価・出来高は通常取引のYahoo Finance配信値（遅延あり）。起動時と「株価更新」で取得します。取得できない場合は保存日足または直前の取得結果を表示します。今週・今月・今年は各期間開始前の最終取引日、年数指定は応当日以前の最終取引日の終値比です。取引日は米国、時刻は日本時間です。配当は含みません。</p>
 <p>時価総額・財務指標・既定の主成分は収録時点で固定です。以下は収録時の資料です。</p><p>{d.market.meta.notes}</p>
 <p>候補 {num(d.market.rows.length)} 件のうち、時価総額 {num(d.market.rows.filter(r=>(r.cap||0)>0).length)} 件、騰落率 {num(d.market.rows.filter(r=>r.change!=null).length)} 件。表示の件数は証券単位です。売買代金概算は株価 × 出来高で求めています。</p>
 <div className="linkset"><a href="https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt" target="_blank" rel="noreferrer">Nasdaq Trader <ExternalLink/></a><a href="https://github.com/zyhe16/top-us-stock-tickers" target="_blank" rel="noreferrer">市況データ <ExternalLink/></a><a href="https://www.nasdaq.com/legal" target="_blank" rel="noreferrer">利用条件 <ExternalLink/></a></div>
 {finance&&<><h3>全米財務　{num(finance.rows.length)} 銘柄 · {finance.axes.length} 指標</h3>
 <p>{finance.asOf} 基準。{finance.notes}</p>
 <p>決算期と提出日は銘柄ごとに確認できます。同じ発行体の別種株は別の銘柄として数えます。騰落率・出来高などの市況指標は上記の市況データと共通です。</p>
 <div className="linkset"><a href="https://www.sec.gov/edgar/search/" target="_blank" rel="noreferrer">SEC EDGAR <ExternalLink/></a></div></>}
 {finance?.leadership&&<><h3>創業者・CEO　{finance.leadership.asOf} 版</h3>
 <p>役職はSEC Form 4の提出時点、個別調査分は掲載資料に基づきます。経歴・性別・生年月日は公開資料の記録を使用し、氏名や写真からは推定していません。機械照合には誤りや人事異動の反映遅れがあり得ます。就任月の一部はChief Index公開名簿から抽出し、在任期間を計算しました。</p>
 <div className="linkset"><a href="https://huggingface.co/datasets/FinzData/sec-insider-transactions" target="_blank" rel="noreferrer">FinzData · SEC Form 4 <ExternalLink/></a><a href="https://www.wikidata.org/" target="_blank" rel="noreferrer">Wikidata <ExternalLink/></a><a href="https://chiefindex.com" target="_blank" rel="noreferrer">Chief Index <ExternalLink/></a><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0 <ExternalLink/></a></div></>}
 {!!d.sbi.length&&<><h3>SBI掲載分と照合方法</h3>
 <p>2026年12月14日に確認。普通株式・ADR等4,288行が対象です。銘柄コードの一致は暫定的です。掲載と新規買付可否を区別し、掲載欄で記号が重複する9記号には市況を結合しません。「事業キーワード」は事業説明に現れる単語から推定し、顧客や用途に関する語も含みます。</p>
 <div className="linkset"><a href="https://search.sbisec.co.jp/v2/popwin/info/stock/pop6040_usequity_list.html" target="_blank" rel="noreferrer">SBI取扱一覧 <ExternalLink/></a><a href="https://search.sbisec.co.jp/v2/popwin/attention/stock/usstock.html" target="_blank" rel="noreferrer">注意銘柄 <ExternalLink/></a></div>
 </>}
 {!!d.seed.length&&<><h3>旧調査とデータの限界</h3>
 <p>market_lab.duckdb から、10テーマで選んだ100社の旧調査を読み込んでいます。価格基準日は2026年12月11日、財務の対象月は企業ごとに異なります。公表時刻と原数値は未検証です。母集団を代表せず、過去の運用成績検証には使えません。「旧調査」は当時の値を使うため、価格や財務内容が他の画面と異なる場合があります。</p>
 </>}
 <p>USDの K・M・B・T はそれぞれ千・百万・十億・兆を表します。財務値の USD million は画面でドルへ換算。空欄と「—」は欠損です。銘柄一覧CSVは元の単位を使います。</p>
 {!!d.metrics.length&&<><h3>指標辞書　{list.length} / {d.metrics.length}</h3>
 <p>行を開くと定義、計算方法、出典、未取得の理由を確認できます。全米財務は有効な値がある銘柄数、マクロは観測数です。</p>
 <div className="toolbar dictionary-controls"><input aria-label="指標検索" value={q} onChange={e=>Q(e.target.value)} placeholder="指標名・分類・出典で検索"/>
 {finance&&<select value={stage} onChange={e=>filter(e.target.value)} aria-label="全米財務の収録状況"><option value="">全米財務・すべて</option>
 {Object.entries(financeStages).map(([k,v])=><option value={k} key={k}>{v}（{d.metrics.filter(m=>m.finance_status===k).length}）</option>)}</select>}
 <select value={status} onChange={e=>S(e.target.value)} aria-label="指標の収録状況"><option value="all">旧調査・すべて</option><option value="seed_present">元の数値</option><option value="seed_derived">計算済み</option><option value="pending">未取得</option></select></div>
 {list.map(m=><DictionaryEntry m={m} name={labels.get(m.metric_id)} key={m.metric_id}/>)}
 {!list.length&&<p>条件に合う指標がありません。</p>}
 </>}
 </>
}
export function Guide({d,u}:{d:Dataset,u:Universe}){
 const seed=u.scope==='seed',finance=u.scope==='finance',pca=seed?d.pca:finance?d.finance?.pca:d.market.pca
 return <><h3>同じ一覧で企業を見比べる</h3>
 <p>「絞り込み一覧」を押すと、今の条件と並び順を保ったまま銘柄を探せます。上部の銘柄コードや矢印、J（次）と K（前）で銘柄を切り替え、同じ企業の決算、逆DCF、企業風土を見比べられます。</p>
 <p>「銘柄一覧」の検索は分析対象も絞り込みます。条件を外すには上部の × を押します。「保存銘柄」から分析を開くと、対象はその保存一覧に切り替わります。</p>
 <h3>1　全体の分布を眺める</h3>
 <p>「米国上場株」「SBI掲載」「全米財務」「旧調査」を切り替えます。面積図では時価総額が面積、騰落率が色です。市況の株価と騰落率は上部の期間に連動します。財務指標の日足は固定です。旧調査ではグループ別の色を使います。面積が小さな銘柄は検索や表から選べます。</p>
 {d.finance&&<p>「米国上場株」「全米財務」では「指標セット」で散布図、平行座標、分布、一覧を一度に変更できます。全米財務の軸名を押すと指標を個別に検索できます。両軸の数値がそろう銘柄だけを散布図に載せます。「旧調査」は仮説を含む100社の記録です。</p>}
 {d.finance?.profiles&&<p>「絞り込み」の「決算」で、通期・半期・四半期の収録状況を確認できます。「通期売上が過去のみ」は最新の通期に売上高がなく、それ以前に収録値のある銘柄です。売上がゼロと確認できた期も収録に含みます。</p>}
 <h3>2　複数の図で同じ銘柄群を絞り込む</h3>
 <p>「米国上場株」の「画面全体」から<strong>AI恩恵・1年</strong>を開けます。「間接」を押すと、顧客のAI活用で需要が増える可能性のある企業を支出先別に絞り込めます。</p>
 {d.finance?.network&&<p><strong>織り込み比較</strong> は「米国上場株」と「全米財務」から開けます。必要な売上成長率が過去3年の実績やアナリスト予想をどれだけ上回るかを調べます。点を押すとランキングと詳細が連動し、ドラッグで範囲を絞れます。「未比較」で欠けている項目を確認し、「売上予想を補充」で予想を更新できます。</p>}
 {d.finance?.network&&<p><strong>逆DCF</strong> は「米国上場株」と「全米財務」から開けます。「絞り込み」で「逆DCF基礎データあり」を選び、銘柄を切り替えてください。成長率、営業利益率、割引率のうち1つを動かし、株価に届くほかの前提がどう変わるかを確認します。金色の逆算値や感応度表のマスを選ぶと前提に反映します。計算内容と入力単位は「計算方法」にあります。</p>}
 {d.finance?.network&&<p><strong>多軸比較</strong> は基準企業に似た企業を、選んだ指標の順位と重みで探します。「業種横断」「同セクター」「同業種」で評価の差を比べ、行を選んで4期の業績を確認できます。「この組で絞り込む」で候補を市場探索に引き継ぎます。「全米財務」の指標セット「3年の持続性」では連続4期の実績を散布図でも調べられます。</p>}
 <p>広い画面では右の「企業・決算」を開いたまま、左の図や一覧で注目銘柄を切り替えられます。左右の境界をドラッグして幅を調整し、ダブルクリックで元に戻します。「図を広げる」で平行座標を畳み、企業情報を残したまま拡大できます。</p>
 <p>大画面では、倍率を計算できる銘柄を6分割で表示します。「PER・PSR」で期末の倍率を重ね、日付を選ぶと計算に使った時価総額と決算値を確認できます。四半期の分母は直近4期の合計です。「全米財務」の「指標セット」で「PER × PSR」を選ぶと、収録時の市況と通期実績に基づいて銘柄間で比較できます。</p>
 <p>右側の指標名で比較項目を選び、「以上」「以下」でその企業の値を境界にします。判定には丸め前の値を使い、欠損のある銘柄を外します。決算グラフの表示期間を切り替えても、比較指標の基準期は変わりません。銘柄検索で対象外の企業を参照しても条件は残ります。</p>
 <p>「創業者・CEO」で人物を選ぶと、経歴や在任期間、本人の発言や評価の根拠を読めます。上の検索欄では経営者名も使えます。全米財務の指標セットから年齢・在任年数などを比較できます。記録のない企業は対象外です。</p>
 <p>候補を J キーで次へ、K キーで前へ送れます。「候補から外す」で個別に除外し、直前の企業は「戻す」で復帰できます。一括解除は上の「個別除外」を押します。</p>
 {d.finance?.profiles&&<>
  <p>「指標セット」の「従業員数と売上高」で、人数を横軸にした散布図と人数の分布を開けます。従業員数は収録した直近の人数です。決算期末と測定日が異なる場合があります。</p>
  <p><strong>人員と業績</strong> は「米国上場株」と「全米財務」で使えます。初期条件は直近通期の従業員数が前年から1%増までで、売上か営業利益が伸びた銘柄です。候補の行を選ぶと、同じ期間を重ねて表示します。「比較軸をグラフに反映」で人員増減・増収率・営業増益率・1人当たりの伸びを比較できます。</p>
  <p>両期末の人数と決算日が一致した銘柄を対象に、1年・3年・5年の累計変化を使います。各年の増減と買収などの影響は「企業・決算」で確認してください。従業員数の減少と業績の伸びだけでは、AIの寄与は特定できません。</p>
  <p>「重ね表示」で指標を複数選びます。指数は指定した基準期を100とし、基準値が欠ける場合や0以下の場合はその系列を描きません。赤字は「実額・人数」で確認できます。人数の右軸は金額の左軸と異なります。</p>
 </>}
 <p>分類の横棒をクリックして複数選択。散布図で範囲を囲むと上下・左右の値で絞り込み、平行座標の縦軸上をドラッグすると別の条件を追加できます。分布の縦棒もクリックできます。条件は同じ軸なら上書き、別の軸なら両方を満たす銘柄が残ります。</p>
 <p>絞り込み時も軸の基準は固定します。散布図の破線は各軸の中央値。点の大きさは時価総額の目安です。桁差が大きい変数には対数または対称対数を使います。正の値だけが対数軸に載ります。上部の条件を個別に外すか「リセット」で戻します。</p>
 <p>全米財務の散布図は「順位配置」で開きます。平行座標の「順位」と同様、分析対象ごとに値の小さい順に並べ、同じ値に平均順位を付けます。数字と絞り込みは元の単位のままです。順位配置を外すと値の開きも比較できます。</p>
 <p>全米財務のPCAは「比較軸で再計算」を押すと、平行座標に指定した3〜7指標がそろう全銘柄で再計算します。外部環境は市場全体の金利・業種・AIの参考統計です。</p>
 <p>絞り込み後、「記号照合」にある件数を押すと、対象を切り替えて共通の銘柄だけを選択します。SBIで記号が重複する行は除外します。移動先では軸と条件が初期化されます。上部タブで直接切り替えると全件が対象です。</p>
 <h3>3　銘柄を固定し、似ている理由を調べる</h3>
 <p>点・線・タイル・表をクリックして詳細を確認。ブックマークで保存し、同じ対象内の保存銘柄を比較できます。保存はこのブラウザ内です。「類似」は全件の順位を基準に、共通指標の順位差の二乗平均平方根が小さい順です。商流や因果を示す線ではありません。</p>
 {pca&&<><h3>4　{seed||finance?'財務':'市場'}構造を回転して見る</h3>
 <p>{seed?'調査100社の財務7指標':finance?'全米財務のうち '+num(pca.count??u.rows.filter(r=>r.values.projection_x!=null).length)+' 件の財務 '+pca.features.length+' 指標':'米国上場株候補のうち4指標のそろう'+num(pca.count??0)+'件の時価総額、株価、出来高、騰落率'}を順位化・標準化し、主成分分析（PCA）で3軸に要約しました。{!seed&&!finance&&'SBI掲載でも同じ基準の座標を使います。'}絞り込みで軸は変わりません。</p>
 <p>縦は第2軸で固定し、横は0°で第1軸、90°で第3軸、180°で第1軸の左右反転です。範囲選択した銘柄は回転しても残ります。寄与率は表示中の平面で説明できるばらつきの割合で、0°では {num(100*(pca.variance[0]+pca.variance[1]),1)}% です。予測精度を表す値ではありません。</p>
 <h3>5　3Dで視点を変えて絞り込む</h3>
 <p>「3D」の「主成分」は3軸を同じ縮尺で表示します。「指標を選ぶ」ではX・Y・Zに別々の指標を割り当て、各軸で値が小さい順に並べます。どちらも3軸がそろう銘柄を表示します。奥の点は小さく薄く、手前の点は大きく描きます。</p>
 <p>左ドラッグで回転、右ドラッグで移動、ホイールでポインター位置を中心に拡大・縮小します。点をクリックすると企業を選択し、ダブルクリックするとその点を中心に拡大します。「全体」は条件を保って視点を戻します。</p>
 <p>Shift を押しながら囲むか「矩形」「投げ縄」を使います。囲みの奥行きにある点をまとめて選ぶので、回転して再び囲むと共通の銘柄まで絞れます。Ctrl を押して囲むと除外します。右の小図はクリックで視点を切り替え、ドラッグで範囲を追加できます。「戻す」は直前の3D条件を解除します。</p>
 <div className="loadings"><span>主成分の係数</span><span>第1軸</span><span>第2軸</span><span>第3軸</span>{pca.features.map((k,i)=><React.Fragment key={k}><span>{u.map.get(k)?.label??k}</span>{pca.loadings[i].map((n,j)=><span key={j}>{n.toFixed(3)}</span>)}</React.Fragment>)}</div></>}</>
}
function FinancialRecord({r,u}:{r:Row,u:Universe}){
 const [open,toggle]=useState(false)
 const [query,Q]=useState('')
 const [missingOnly,missing]=useState(false)
 const data=r.finance,n=financeDataCount(data,u.financeAxes),total=u.financeAxes.length
 const overview=data?.url?.startsWith('https://stockanalysis.com/stocks/')?'Stock Analysis':
   data?.url?.startsWith('https://finance.yahoo.com/quote/')?'Yahoo Finance':null
 const href=data?.url&&(overview||/^https:\/\/(?:www\.|data\.)?sec\.gov\//i.test(data.url))?data.url:null
 const filing=<div className="filing">
   <div className="flexline"><h3>全米財務</h3><small>{n} / {total} 指標</small></div>
   <div className="flexline"><span>決算月</span><b>{data?.end??'—'}</b></div>
   <div className="flexline"><span>提出日</span><b>{data?.filed??'—'}</b></div>
   <div className="flexline"><span>{data?.form||'出典'}</span>
    {href?<a target="_blank" rel="noreferrer" href={href}>{overview||'SEC 開示'} <ExternalLink size={13}/></a>:<b>{data?.cik?'CIK '+data.cik:'—'}</b>}</div>
   {!data?<p>対応する財務データを確認できません。</p>:data.note&&<p>{data.note}</p>}
 </div>
 const q=query.trim().normalize('NFKC').toLowerCase()
 const list=u.financeAxes.filter(a=>(!missingOnly||r.values[a.key]==null)&&[a.label,a.key,a.source,a.method,a.group].join(' ').normalize('NFKC').toLowerCase().includes(q))
 return <div className="detail-part">{filing}
  <button className="text-action" onClick={()=>toggle(true)}>指標と出典を開く <ChevronRight size={14}/></button>
  {open&&<Modal close={()=>toggle(false)} title={r.ticker+'　財務データ'}>
   {filing}
   <p>{data?.issuer||r.name}{data?.cik&&'　CIK '+data.cik}</p>
   <div className="toolbar dictionary-controls">
     <input type="search" aria-label="財務指標検索" placeholder="指標名・出典で検索" value={query} onChange={e=>Q(e.target.value)}/>
     <label><input type="checkbox" checked={missingOnly} onChange={()=>missing(!missingOnly)}/> 欠損のみ（{total-n}）</label>
   </div>
   {list.map(a=><details className="dictionary-entry" key={a.key}>
     <summary className="dict-row"><div>{a.label}<small>{a.group} · {a.unit}</small></div><b>{fmt(a,r.values[a.key])}</b></summary>
     <div className="definition">
       <code>{a.key}</code>
       <p>{a.method}</p><p><b>出典</b>　{a.source||'未確認'}</p>
       {r.values[a.key]==null?<p>欠損　{!data?.end?data?.note||'対応する決算期を確認できません。':'必要な数値がそろわないか、計算条件を満たしていません。'}</p>:
        <p>収録値　{r.values[a.key]} {a.unit}</p>}
       <p>有効値　{num(a.count??0)} / {num(u.rows.length)} 銘柄</p>
     </div>
   </details>)}
   {!list.length&&<p>条件に合う指標はありません。</p>}
  </Modal>}
 </div>
}
export function Detail({u,r,brief,axes,peers,pick,linked,toggleLink,goSeed,goFinance,inside}:{u:Universe,r:Row,brief:React.ReactNode,axes:Axis[],peers:{row:Row,d:number}[],pick:(r:Row)=>void,linked:boolean,toggleLink:()=>void,goSeed:()=>void,goFinance?:()=>void,inside:boolean}){
 const seed=u.scope==='seed',finance=u.scope==='finance',f=r.seed,m=r.market
 const price=r.values[seed?'close_usd':'price']
 const change=r.values.change
 const keys=finance?axes.map(a=>a.key):seed?['market_cap_usd_m','revenue_yoy_pct','operating_margin_pct','fcf_margin_pct_derived','roic_pct','psr_derived']:['cap','price','change','volume','turnover','rotation']
 const peerAxes=u.peers.filter(k=>available(u.map.get(k)!,r.values[k]))
 const [more,M]=useState(false)
 useEffect(()=>M(false),[r.id])
 return <aside className="panel detail">
 <div className="detail-head"><div className="flexline"><div className="inline"><span className="square-dot"/><span className="muted">注目銘柄</span>{!inside&&<small className="outside">絞込対象外</small>}</div><Pin id={r.id}/></div>
 <div className="instrument"><strong>{r.ticker}</strong><span>{r.exchange}</span></div>
 <div className="company-name" title={r.name}>{r.name.replace(/( -)? Common Stock$/i,'')}</div>
 <div className="price-line"><strong>{price==null?'—':'$'+price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:price<1?5:2})}</strong>
 {change!=null&&<span className={change>=0?'pos':'neg'}>{pct(change)}</span>}
 {seed&&<small>旧調査の終値</small>}</div>
 {!seed&&<QuoteBasis r={r}/>}
 <div className="tags"><span>{seed?f?.theme_ja:r.groups.sector}</span>{m?.kind&&<span>{m.kind}</span>}{m?.sp500&&<span>S&amp;P 500</span>}</div>
 </div>
 {brief}
 <div className="detail-part"><div className="flexline"><h3>指標の位置</h3><small>全対象内の順位％</small></div>
 <div className="meter-list">
 {keys.filter(k=>u.map.has(k)).map(k=>{
   const axis=u.map.get(k)!,v=r.values[k],rank=available(axis,v)?u.stats.get(k)!.rank(v):null
   return <div key={k} className="meter" title={axis.label+'・'+(rank==null?'欠損':num(rank*100,1)+'パーセンタイル')}><span>{axis.label}</span><div>{rank!=null&&<i style={{width:100*rank+'%'}}/>}</div><b>{fmt(axis,v)}</b></div>
 })}
 </div>
 {seed&&<button className="text-action" onClick={()=>M(true)}>全32指標と仮説を開く <ChevronRight size={14}/></button>}
 {!finance&&goFinance&&<button className="text-action" onClick={goFinance}>全米財務で開く <ArrowUpRight size={15}/></button>}
 {!seed&&f&&<button className="text-action" onClick={goSeed}>旧調査で開く <ArrowUpRight size={15}/></button>}
 </div>
 {finance&&<FinancialRecord key={r.id} u={u} r={r}/>}
 <div className="detail-part">
 <div className="flexline"><h3>類似銘柄</h3><button className={'link-toggle '+(linked?'active':'')} onClick={toggleLink} aria-pressed={linked} title="散布図で類似銘柄に線を引く"><Network size={13}/> 線で結ぶ</button></div>
 <small className="peer-note" title={peerAxes.map(k=>u.map.get(k)?.label).join('・')}>{seed||finance?'財務'+peerAxes.length+'指標':'時価総額・株価・騰落率・出来高'}の順位差</small>
 {peers.length===0?<p className="hint">比較できる指標が不足しています。</p>:peers.map(p=><button className="peer" key={p.row.id} onClick={()=>pick(p.row)}><b>{p.row.ticker}</b><span className="truncate">{p.row.name}</span><small title="順位差の二乗平均平方根（%ポイント）">{num(p.d*100,1)} pt</small><ChevronRight size={13}/></button>)}
 </div>
 {seed&&f&&<div className="detail-part thesis"><h3>AI恩恵の仮説</h3><p>{f.ai_hypothesis}</p><h3>反証条件</h3><p>{f.falsification_condition}</p></div>}
 <div className="detail-part thesis"><div className="flexline"><h3>SBI記号照合</h3><small>{r.listing}</small></div>
 {r.sbi?.description&&<p>{r.sbi.description}</p>}
 {r.sbi?.notice_ticker_matches?.length?<p className="warn">{r.sbi.notice_ticker_matches.join('、')}</p>:null}
 <small>新規買付可否は未判定</small>
 <div className="linkset"><a target="_blank" rel="noreferrer" href={'https://finance.yahoo.com/quote/'+encodeURIComponent(r.ticker.replace('.','-'))+'/'}>Yahoo Finance <ExternalLink/></a>
 {!finance&&f?.prior_filing_url?.startsWith('https://www.sec.gov/')&&<a target="_blank" rel="noreferrer" href={f.prior_filing_url}>SEC開示 <ExternalLink/></a>}</div></div>
 {more&&f&&<Modal title={r.ticker+'　'+r.name} close={()=>M(false)}><p>旧調査 · 財務対象月 {f.financial_period_month} · 価格 {f.market_date} · 原本未検証</p>
 {([['希少資産',f.scarce_asset],['AIによる変化の仮説',f.ai_hypothesis],['利益保持の条件',f.capture_condition],['反証条件',f.falsification_condition],['監視指標',f.monitoring_kpi]]).map(([k,v])=><React.Fragment key={k}><h3>{k}</h3><p>{v}</p></React.Fragment>)}
 {u.axes.map(a=><div className="dict-row" key={a.key}><span>{a.label}</span><b>{fmt(a,r.values[a.key])}</b></div>)}</Modal>}
 </aside>
}
export type StockOrder=[string,number]
export function orderedStocks(rows:Row[],[k,dir]:StockOrder){
 const value=(r:Row)=>k==='ticker'||k==='name'||k==='exchange'?r[k]:r.values[k]
 return [...rows].sort((a,b)=>{
   const m=value(a),n=value(b)
   return m==null?n==null?0:1:n==null?-1:m>n?dir:m<n?-dir:0
 })
}
export function StockTable({rows:items,u,active,pick,axes,expand,edit,sort,setSort,follow,query:q,setQuery:Q}:{rows:Row[],query:string,setQuery:(s:string)=>void,u:Universe,active:string,pick:(r:Row)=>void,axes:Axis[],expand:boolean,edit:()=>void,sort:StockOrder,setSort:(s:StockOrder)=>void,follow:boolean}){
 const [page,P]=useState(0),size=expand?(follow?80:40):(follow?20:15)
 const [k,dir]=sort
 const max=Math.max(0,Math.ceil(items.length/size)-1),p=Math.min(page,max)
 const wrap=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const index=items.findIndex(r=>r.id===active)
   P(index<0?0:Math.floor(index/size))
 },[items,active,size])
 useEffect(()=>{
   const el=wrap.current
   if(!el)return
   const tr=el.querySelector<HTMLElement>('tr.selected')
   if(!tr){el.scrollTop=0;return}
   const b=el.getBoundingClientRect(),row=tr.getBoundingClientRect()
   const top=b.top+(el.querySelector('thead')?.offsetHeight??0)
   if(row.top<top)el.scrollTop+=row.top-top
   else if(row.bottom>b.bottom)el.scrollTop+=row.bottom-b.bottom
 },[items,follow,p,active])
 const extra=follow?payoutKeys.slice(0,4).flatMap(key=>{
   const a=u.map.get(key)
   return a?.count&&!axes.some(axis=>axis.key===key)?[a]:[]
 }):[]
 const th=(key:string,text:string,cls?:string)=><th key={key} className={cls} title={u.map.get(key)?.method} aria-sort={k!==key?'none':dir<0?'descending':'ascending'}><button onClick={()=>{P(0);setSort([key,k===key?-dir:-1])}}>{text}{k===key?(dir<0?<ArrowDown/>:<ArrowUp/>):<ArrowUpDown/>}</button></th>
 const pages=<div className="pagination"><button aria-label="前ページ" disabled={p<=0} onClick={()=>P(p-1)}><ChevronLeft size={16}/></button>{p+1} / {max+1}<button aria-label="次ページ" disabled={p>=max} onClick={()=>P(p+1)}><ChevronRight size={16}/></button></div>
 return <section className="panel table-part">
 <div className="panel-bar"><h2>銘柄一覧 <small>{num(items.length)}</small></h2><div className="toolbar">{follow&&pages}<input aria-label="一覧を検索" className="table-search" value={q} placeholder="一覧内を検索" onChange={e=>{Q(e.target.value);P(0)}}/>
 {expand&&<button className="secondary" onClick={edit}><SlidersHorizontal size={13}/>軸を編集</button>}
 <button className="secondary" onClick={()=>download(items,u.axes,u.scope)} disabled={!items.length} title="絞り込んだ銘柄の全指標を元の単位で保存"><Download size={14}/>CSV</button></div></div>
 <div className="table-wrap" ref={wrap}><table><thead><tr><th></th>{th('ticker','コード')}{th('name','企業名')}{th('exchange','市場')}{axes.map(a=>th(a.key,a.label))}{extra.map((a,i)=>th(a.key,a.label,'payout-col pc'+i))}</tr></thead>
 <tbody>{items.slice(p*size,p*size+size).map(r=><tr key={r.id} className={r.id===active?'selected':''} onClick={()=>pick(r)}>
 <td><Pin id={r.id}/></td><td><button className="ticker">{r.ticker}</button></td><td title={r.name}><div className="truncate">{r.name}</div></td><td>{r.exchange}</td>
 {axes.map(a=><td key={a.key} className={a.key==='change'&&r.values.change!=null?(r.values.change>=0?'pos':'neg'):''}>{fmt(a,r.values[a.key])}</td>)}
 {extra.map((a,i)=><td key={a.key} className={'payout-col pc'+i}>{fmt(a,r.values[a.key])}</td>)}</tr>)}</tbody></table></div>
 {!items.length&&<div className="empty">条件に一致する銘柄がありません</div>}
 {!follow&&pages}
 </section>
}
