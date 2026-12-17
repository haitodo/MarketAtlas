import {useEffect,useMemo,useState} from 'react'
import {ChartScatter,ChevronUp,ChevronRight,ChevronLeft,ArrowUpRight,GitFork,Download,ScanSearch,X} from 'lucide-react'
import {num,type Row} from './model'
import {EventLine,type Review} from './Evidence'
import './benefits.css'

type N=number|null
type Citation={a:string,d:string,f:string,u:string,text:string,tag:string,via:string}
export type Benefit=Pick<Review,'ticker'|'path'|'before_date'|'return_20d'|'excess_20d'|'sector_20d'|'peer_group'|'peers'|'psr'|'peer_psr'|'last_60d'> & {
 name:string,cik:string|null,qualifier:string,interpretation:string,kind:string,reviewed:boolean,prior75:boolean,direct:boolean,candidate:boolean,note:string,caution:string,
 tags:string[],caution_n:N,n_docs:number,annual_match:boolean,n_annual:number,event_date:string|null,recent:string|null,
 primary:Citation|null,extra:Citation|null,examples:Citation[],filings:Pick<Citation,'a'|'d'|'f'|'via'>[],
 gap:N,relative_z:N,implied_3y:N,profit_per_head:N,sales_per_head:N,staff:N,fcf_margin:N,cap_m:N,
 latest_sales:N,latest_margin:N,latest_delta:N,latest_end:string|null,latest_freq:string,
 q_sales:N,q_margin:N,q_delta:N,q_end:string|null,q_ccy:string|null,q_origin:string|null,
 a_sales:N,a_margin:N,a_delta:N,a_end:string|null,a_ccy:string|null,a_origin:string|null,
 audit:string|null,url:string|null
}
export type BenefitRule={proof:string,period:string,delta:number,discount:number,compare:boolean,org:string,cash:boolean,perHead:boolean,reaction:boolean,timely:boolean,query:string}
const allRule:BenefitRule={proof:'すべて',period:'指定なし',delta:0,discount:0,compare:false,org:'指定なし',cash:false,perHead:false,reaction:false,timely:false,query:''}
export const initialBenefits:BenefitRule={...allRule,proof:'効果・売上を確認',period:'直近優先',delta:.5,discount:10,compare:true,timely:true}
const effects=['数値報告','定性報告']
const provisional=['効果の記載候補','利用の記載候補','需要の記載候補']
function relevant(d:Benefit,k:string){
 switch(k){
 case 'すべて':return true
 case '効果・売上を確認':return d.direct
 case '社内の効果を確認':return effects.includes(d.kind)
 case '社内導入も含める':return d.direct||d.kind==='社内導入'
 case '自動抽出も含める':return d.direct||d.kind==='社内導入'||provisional.includes(d.kind)
 case '個別確認済み':return d.reviewed
 case '自動抽出のみ':return !d.reviewed&&provisional.includes(d.kind)
 case '本文あり':return !!d.primary
 case '年次提出番号一致':return d.annual_match
 default:return d.kind===k
 }
}
function endDate(d:Benefit,r:BenefitRule){
 if(r.period==='通期')return d.a_end
 if(r.period==='四半期'||r.period==='四半期で改善開始')return d.q_end
 return d.latest_end
}
function lag(d:Benefit,r:BenefitRule){
 const end=endDate(d,r)
 return d.event_date&&end?(Date.parse(d.event_date)-Date.parse(end))/86400000:null
}
function financial(d:Benefit,r:BenefitRule){
 if(r.timely&&(lag(d,r)??Infinity)>90)return false
 if(r.period==='指定なし')return true
 const hit=(s:N,m:N,v:N)=>s!=null&&s>0&&m!=null&&m>0&&v!=null&&v>=r.delta
 const a=hit(d.a_sales,d.a_margin,d.a_delta),q=hit(d.q_sales,d.q_margin,d.q_delta)
 if(r.period==='通期と四半期')return a&&q
 if(r.period==='四半期')return q
 if(r.period==='通期')return a
 if(r.period==='四半期で改善開始')return q&&d.a_end!=null&&d.q_end!=null&&d.q_end>=d.a_end&&!a
 return hit(d.latest_sales,d.latest_margin,d.latest_delta)
}
export function benefitMatch(d:Benefit|undefined,r:BenefitRule){
 if(!d||!relevant(d,r.proof)||!financial(d,r))return false
 if(r.compare&&(d.gap==null||d.gap> -r.discount))return false
 if(r.org==='構造要因の記載なし'?d.caution_n!==0:r.org==='構造要因あり'?!d.caution_n:r.org!=='指定なし'&&!d.tags.includes(r.org))return false
 if(r.perHead&&(d.profit_per_head==null||d.profit_per_head<=0))return false
 if(r.cash&&(d.fcf_margin==null||d.fcf_margin<=0))return false
 if(r.reaction&&(d.excess_20d==null||d.excess_20d>0))return false
 return !r.query||[d.ticker,d.name,d.note,d.primary?.text,d.caution,d.interpretation,d.qualifier].join(' ').toLowerCase().includes(r.query.trim().toLowerCase())
}
const pct=(x:N,u='%')=>x==null?'—':(x>0?'+':'')+num(x,1)+u
const multiple=(x:N)=>x==null?'—':num(x,2)+'倍'
const score=(v:Benefit)=>v.kind==='数値報告'?5:v.kind==='定性報告'?4:v.kind==='AI関連売上'?3:v.kind==='社内導入'?2:provisional.includes(v.kind)?1:0
const formLabel=(v:Citation)=>v.d+'　'+v.f+(v.via==='75'?'':'　'+v.via)
const amount=(v:string,min:number,max:number)=>Math.min(max,Math.max(min,Number(v)||0))
function saveCsv(rows:Benefit[]){
 const quote=(v:any)=>{
   const t=String(v??'')
   return '"'+(typeof v==='string'&&/^[=+@-]/.test(t.trimStart())?"'":'')+t.replaceAll('"','""')+'"'
 }
 const data=[['銘柄','会社','根拠区分','個別確認','補足','他要因','注意点','初期候補の照合メモ','直近期末','増収率%','営業利益率%','利益率差pt','通期利益率差pt','四半期利益率差pt','1人当たり営業増益率%','PSR乖離%','20日セクター差pt','原文','参照URL'],
 ...rows.map(v=>[v.ticker,v.name,v.kind,v.reviewed,v.note,v.tags.join(' / '),v.caution,v.interpretation,v.latest_end,v.latest_sales,v.latest_margin,v.latest_delta,v.a_delta,v.q_delta,v.profit_per_head,v.gap,v.excess_20d,v.primary?.text,v.primary?.u])]
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob(['\ufeff'+data.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
 link.download='MarketAtlas-AI-'+rows.length+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
type Props={order:BenefitOrder,reorder:(k:BenefitOrder)=>void,data:Record<string,Benefit>,list:Row[],focus:string,rule:BenefitRule,change:(v:BenefitRule)=>void,reset:(v:BenefitRule)=>void,
 pick:(r:Row)=>void,detail:(r:Row)=>void,network?:(r:Row)=>void,plot:(key:string)=>void,hover:(k:string|null)=>void,collapse:()=>void,close:()=>void}
function Cite({x}:{x:Citation}){
 return <div className="ab-cite"><a target="_blank" rel="noreferrer" href={x.u}>{x.tag||'関連記載'}　{formLabel(x)} ↗</a>
 {x.text&&<p lang="en">{x.text}</p>}</div>
}
function EvidenceCard({b:d}:{b:Benefit}){
 const primary=d.primary
 return <div className="ab-explain">
  <h3>AIの根拠 <span>{d.kind}</span></h3>
  {d.note?<p>{d.note}</p>:!primary?<p>今回の取得範囲では対象本文を照合できませんでした。AI導入の有無は不明です。</p>:!primary.text?<p>確認した提出本文で対象のAI関連語を検出できませんでした。導入の有無は不明です。</p>:<p>機械抽出した記述です。自社での実施、顧客への提供、将来の計画を原文で確認してください。</p>}
  {primary&&<Cite x={primary}/>}
  <h3>他の要因 <span>{d.caution_n==null?'未確認':d.caution_n+' 種の構造要因'}</span></h3>
  <div className="ab-tags">{d.tags.map(t=><span key={t}>{t}</span>)}</div>
  {d.interpretation&&<div className="ab-assessed"><b>{d.qualifier}</b><p>{d.interpretation}</p></div>}
  <p>{d.caution||(d.tags.length?'売上や費用に影響し得る記載を検出。対象事業と時期を照合してください。':'未検出の要因が残るため、AI単独の寄与は判定できません。')}</p>
  {!!d.examples.length&&<details className="ab-other"><summary>他の要因の原文 {d.examples.length}件</summary>{d.examples.map((x,i)=><Cite key={i} x={x}/>)}</details>}
 </div>
}
const columns={kind:'根拠の強さ',gap:'PSR乖離が低い順',latest_delta:'利益率の改善順',profit_per_head:'1人当たり営業増益順',excess_20d:'20日セクター差が低い順',cap_m:'時価総額順'}
export type BenefitOrder=keyof typeof columns
export function compareBenefits(a:Benefit,b:Benefit,k:BenefitOrder){
 if(k==='kind')return score(b)-score(a)||Number(b.candidate)-Number(a.candidate)||(a.caution_n??10)-(b.caution_n??10)||a.ticker.localeCompare(b.ticker)
 const v=a[k],w=b[k]
 if(v==null||w==null)return Number(v==null)-Number(w==null)||a.ticker.localeCompare(b.ticker)
 return (k==='gap'||k==='excess_20d'?v-w:w-v)||a.ticker.localeCompare(b.ticker)
}
const take=9
export default function Benefits(p:Props){
 const {rule:r,data}=p
 const {order,reorder}=p
 const [axis,axisSelect]=useState('ai_latest_delta')
 const totals=useMemo(()=>{
   const a=Object.values(data)
   return [a.length,a.filter(x=>x.primary).length,a.filter(x=>x.reviewed).length,a.filter(x=>x.gap!=null).length,a.filter(x=>x.candidate).length]
 },[data])
 const rows=useMemo(()=>p.list.filter(x=>data[x.ticker]).sort((a,b)=>compareBenefits(data[a.ticker],data[b.ticker],order)),[p.list,data,order])
 const found=rows.findIndex(x=>x.ticker===p.focus),i=Math.max(0,found),row=rows[i],b=row&&data[row.ticker]
 const idx=Math.floor(i/take),count=Math.ceil(rows.length/take)
 useEffect(()=>{if(row&&found<0)p.pick(row)},[row,found])
 const change=(s:Partial<BenefitRule>)=>p.change({...r,...s})
 const choose=(key:'proof'|'period'|'org',title:string,opts:string[])=><label>{title}<select aria-label={title} value={r[key]} onChange={e=>change({[key]:e.target.value})}>{opts.map(x=><option key={x}>{x}</option>)}</select></label>
 const toggle=(key:'cash'|'perHead'|'reaction'|'compare'|'timely',title:string)=><label><input type="checkbox" checked={r[key]} onChange={e=>change({[key]:e.target.checked})}/>{title}</label>
 const focusYear=r.period==='通期',focusQuarter=r.period==='四半期'||r.period==='四半期で改善開始'
 const delta=(x:Benefit)=>focusYear?x.a_delta:focusQuarter?x.q_delta:x.latest_delta
 const plotKey=axis==='ai_latest_delta'?(focusYear?'ai_a_delta':focusQuarter?'ai_q_delta':axis):axis
 const defaultOn=JSON.stringify(initialBenefits)===JSON.stringify(r)
 return <section className="panel ev ab" aria-label="全米AI恩恵の分析">
  <header><ScanSearch size={18}/><h2>全米AI恩恵</h2>
   <span>全 {num(totals[0])} 銘柄　本文あり {num(totals[1])}　個別確認 {num(totals[2])}　PSR比較 {num(totals[3])}</span>
   <div className="ev-actions"><button disabled={!rows.length} onClick={()=>saveCsv(rows.map(x=>data[x.ticker]))}><Download size={14}/>抽出CSV</button>
   <button aria-label="全米AI恩恵を折りたたむ" onClick={p.collapse}><ChevronUp size={15}/></button>
   <button aria-label="全米AI恩恵を終了" onClick={p.close}><X size={15}/></button></div></header>
  <div className="ab-presets">
   <b>調査の起点</b>
   <button aria-pressed={defaultOn} onClick={()=>p.reset(initialBenefits)}>初期候補 {totals[4]}</button>
   <button onClick={()=>p.reset({...initialBenefits,proof:'社内の効果を確認'})}>社内の効果</button>
   <button onClick={()=>p.reset({...initialBenefits,proof:'AI関連売上'})}>AI需要の増収</button>
   <button onClick={()=>p.reset({...initialBenefits,cash:true,reaction:true})}>FCF黒字・株価出遅れ</button>
   <button onClick={()=>p.reset({...initialBenefits,period:'四半期で改善開始'})}>四半期で改善開始</button>
   <button onClick={()=>p.reset({...initialBenefits,proof:'自動抽出も含める'})}>候補を広げる</button>
   <button onClick={()=>p.reset(allRule)}>全銘柄に戻す</button>
   <small>起点の切替でほかの絞り込みも解除</small>
  </div>
  <div className="ev-filters ab-filters">
   {choose('proof','開示根拠',['効果・売上を確認','社内の効果を確認','社内導入も含める','自動抽出も含める','自動抽出のみ','個別確認済み','本文あり','年次提出番号一致','すべて',...Array.from(new Set(Object.values(data).map(x=>x.kind))).sort()])}
   {choose('period','増収・営業黒字',['直近優先','四半期','通期','通期と四半期','四半期で改善開始','指定なし'])}
   <label>利益率の前年差 ≥ pt<input disabled={r.period==='指定なし'} type="number" min="-100" max="100" step=".5" aria-label="最低改善幅" value={r.delta} onChange={e=>change({delta:amount(e.target.value,-100,100)})}/></label>
   <label>PSR下振れ ≥ %<input disabled={!r.compare} type="number" min="0" max="100" step="5" aria-label="PSR下振れ幅" value={r.discount} onChange={e=>change({discount:amount(e.target.value,0,100)})}/></label>
   {choose('org','他の要因',['指定なし','構造要因の記載なし','構造要因あり','売却・分離','外注','人員再編','買収・統合','集計範囲','単価・数量・構成'])}
   <label>銘柄・根拠を検索<input type="search" value={r.query} aria-label="銘柄・根拠を検索" placeholder="銘柄名 / 原文の語句" onChange={e=>change({query:e.target.value})}/></label>
  </div>
  <div className="ab-checks">{toggle('compare','同業PSRで選別')}{toggle('timely','期末90日後までの開示')}{toggle('cash','FCF率がプラス')}{toggle('perHead','1人当たり営業増益')}{toggle('reaction','開示後20日がセクター以下')}
   <div className="ab-draw"><select value={axis} aria-label="全米AI散布図の縦軸" onChange={e=>axisSelect(e.target.value)}><option value="ai_latest_delta">利益率の改善</option><option value="ai_profit_per_head">1人当たり営業増益</option><option value="ai_excess_20d">20日セクター差</option></select>
    <button disabled={!rows.length} onClick={()=>p.plot(plotKey)}><ChartScatter size={15}/>PSRと散布図で比較</button></div>
  </div>
  <div className="ev-body">
   <div className="ev-left">
    <div className="ev-count"><b>{num(rows.length)} 銘柄</b> · {num(new Set(rows.map(v=>data[v.ticker].cik||v.ticker)).size)} 発行体相当
     <select aria-label="AI恩恵の並び順" value={order} onChange={e=>{const k=e.target.value as BenefitOrder;reorder(k);if(rows.length)p.pick([...rows].sort((a,b)=>compareBenefits(data[a.ticker],data[b.ticker],k))[0])}}>
      {Object.entries(columns).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
    </div>
    <div className="ab-grid ab-cols"><span>銘柄</span><span>根拠</span><span>利益率差</span><span>PSR乖離</span></div>
    <div className="ab-list" onMouseLeave={()=>p.hover(null)}>
    {rows.slice(idx*take,(idx+1)*take).map(v=>{
      const x=data[v.ticker]
      return <button className="ab-grid" key={v.id} aria-pressed={v===row} onMouseEnter={()=>p.hover(v.id)} onClick={()=>p.pick(v)} title={v.name+' · '+x.kind+' · '+(x.tags.join(' / ')||'他要因の記載なし')}>
       <b>{v.ticker}{!!x.caution_n&&<i> *</i>}</b><span className={x.direct?'ab-good':''}>{x.kind}</span><span>{pct(delta(x),'')}</span><span>{pct(x.gap)}</span>
      </button>})}
    </div>
    <div className="ab-pages"><button aria-label="前の9銘柄" disabled={!idx} onClick={()=>p.pick(rows[(idx-1)*take])}><ChevronLeft size={15}/></button>
     {count?idx+1:0} / {count}<button aria-label="次の9銘柄" disabled={idx+1>=count} onClick={()=>p.pick(rows[(idx+1)*take])}><ChevronRight size={15}/></button></div>
    <small>* 売却・外注・再編・買収・集計範囲の記載。利益率差は前年同期比のポイント。— は未計算。</small>
   </div>
   {!b?<div className="ev-missing"><div>現在の条件をすべて満たす銘柄はありません。<p>他のグラフの範囲選択や業種指定も反映されます。</p><button onClick={()=>p.reset(allRule)}>すべての条件を解除</button></div></div>:
   <div className="ev-detail" key={b.ticker}>
    <div className="ev-title"><strong>{b.ticker}</strong><span>{row.name}</span>
      <button onClick={()=>p.detail(row)}>決算を重ねる<ArrowUpRight size={13}/></button>
      {p.network&&<button onClick={()=>p.network!(row)}><GitFork size={13}/>取引網</button>}</div>
    <div className="ev-period"><span className={b.reviewed?'ab-good':'warn'}>{b.reviewed?'個別確認済み':b.primary?'自動抽出・要検証':'未取得'}</span>　{row.groups.sector}　{b.annual_match?'年次報告書を照合':b.n_docs?'ほかの提出資料を照合':'一括照合なし'}　{b.prior75?'AI検証75にも収録':''}</div>
    {lag(b,r)!=null&&lag(b,r)!>90&&<p className="warn">参照開示は比較期末の{lag(b,r)}日後です。開示された効果が比較期に生じたか確認してください。</p>}
    <div className="ev-figs">{[
     ['利益率の前年差',pct(delta(b),' pt'),(focusYear?'通期':focusQuarter?'四半期':b.latest_freq)+' · '+((focusYear?b.a_end:focusQuarter?b.q_end:b.latest_end)||'—')],
     ['同業比 PSR乖離',pct(b.gap),multiple(b.psr)+' / 推定 '+multiple(b.peer_psr)],
     ['1人当たり営業増益',pct(b.profit_per_head),'通期人員 '+pct(b.staff)],
     ['開示後20日差',pct(b.excess_20d,' pt'),'自社 '+pct(b.return_20d)+' / セクター '+pct(b.sector_20d)]
    ].map(([k,v,s])=><div key={k}><small>{k}</small><b>{v}</b><small>{s}</small></div>)}</div>
    <div className="ab-fin"><div><span>比較期末</span><span>増収率</span><span>営業利益率</span><span>前年差</span></div>
     {(['q','a'] as const).map(k=><div key={k} title={b[k+'_origin' as 'q_origin'|'a_origin']||''}><span>{k==='q'?'四半期':'通期'}　{b[`${k}_end`]||'—'} {b[`${k}_ccy`]}</span><span>{pct(b[`${k}_sales`])}</span><span>{b[`${k}_margin`]==null?'—':num(b[`${k}_margin`]!,1)+'%'}</span><span>{pct(b[`${k}_delta`],' pt')}</span></div>)}
    </div>
    <div className="ev-research"><EvidenceCard b={b}/>
     <div><h3>株価にどこまで表れたか</h3>
      <p>{b.gap==null?'同業モデルに必要なデータが不足しています。':<>{b.peer_group} · {b.peers}社との比較。今の時価総額で3年後に同業倍率に並ぶ売上成長率は <b>年 {pct(b.implied_3y)}</b>。</>}</p>
      <div className="ev-period">直近60日 {pct(b.last_60d)}　通期FCF率 {pct(b.fcf_margin)}</div>
      {b.primary&&<><h3>参照開示 {b.event_date} <span>±20営業日</span></h3><EventLine d={b}/></>}
      <small>倍率の差は将来成長や事業リスクも反映します。開示日の値動きにはAI以外の材料も含まれます。</small>
     </div>
    </div>
    <details className="ab-sources"><summary>追加の根拠と一括照合資料 {b.n_docs}件　{b.recent&&'最新 '+b.recent}</summary>
     {b.extra&&<Cite x={b.extra}/>}
     <div className="ev-links">{b.url&&<a href={b.url} target="_blank" rel="noreferrer">財務データの提出資料 ↗</a>}
      {b.filings.map(x=><a key={x.a} title={x.a} href={'https://www.sec.gov/Archives/edgar/data/'+Number(b.cik)+'/'+x.a.replaceAll('-','')+'/'+x.a+'-index.htm'} target="_blank" rel="noreferrer">{x.d} {x.f} ↗</a>)}</div>
    </details>
   </div>}
  </div>
  <details className="ev-guide"><summary>抽出条件・資料の範囲　「初期候補」は調査の起点です。PSRの下振れだけで割安やAIの寄与は確定しません。</summary>
   <p>初期条件は会社が説明した社内効果またはAI需要による増収を個別に確認し、前年同期比で増収、営業黒字、営業利益率が0.5ポイント以上改善、同業比PSRが10%以上低い銘柄。市場全体の自動抽出には見落としと誤判定があり、個別確認の対象も限定的です。</p>
   <p>初期条件では、業績の比較期末から90日を超えて後に提出された資料を除外します。比較期末より前の資料も含みます。開示の対象期間と業績の比較期間が同じとは限りません。</p>
   <p>直近優先では比較可能な四半期と通期のうち期末の新しい方を採用し、同日なら四半期を使います。「四半期で改善開始」は個別確認した効果・売上を対象に、直近通期で条件を満たさず、それ以降の四半期で満たしたもの。四半期ごとの連続改善を要求しません。開示根拠を「自動抽出も含める」に変更すると対象を広げられます。1人当たり利益の計算は期末人数を使用。欠損時は該当する条件を通しません。</p>
   <p>「他の要因」は開示中の記述と個別確認情報の組み合わせ。売却・外注・再編・買収・集計範囲の記載は、過去の取引や継続的な外注を含みます。感応度を見るには「構造要因の記載なし」を選び、結果と原文を比較してください。</p>
   <p>SECの2026年上期の提出資料（<a href="https://huggingface.co/datasets/anonymous-md/EDGAR_FILINGS_DATASET" target="_blank" rel="noreferrer">SFD / Anonymous Authors</a>、CC BY-NC 4.0、抜粋・整形）と下期の一部の提出日（EDGAR Feed）、従来の75銘柄調査を使用。同一提出の重複を除き、短い原文を抜粋。自動抽出は英語中心で、本文未取得と関連語なしを区別。開示日は初回導入日とは限りません。</p>
   <p>PSRは2026年12月11日取得の市況と通期売上。規模・成長・営業利益率・営業CF率を調整した同業推定倍率との乖離。3年逆算は同業推定倍率を固定した仮定。「株価出遅れ」は開示後20日のセクター差がゼロ以下を指します。20日差は参照開示直前の取引日からの終値変化率と同セクター他社10社以上の中央値の差。配当・分割調整は未確認です。</p>
  </details>
 </section>
}
