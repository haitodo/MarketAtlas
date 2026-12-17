import {useEffect,useMemo,useState} from 'react'
import {ArrowUpRight,ChartScatter,ChevronUp,FileSearch,GitFork,X} from 'lucide-react'
import {num,type Row} from './model'
import './evidence.css'

type N=number|null
type Point=[number,string,number,N,number]
export type Review={
 ticker:string,issuer:string,cik:string,form:string,fiscal_end:string,filed:string,filing_url:string,accession:string,
 staff_pct:number,staff_start:number,staff_end:number,op_pct:number,sales_pct:number,op_per_head_pct:number,sales_per_head_pct:number,
 screen_currency:string,ccy:string|null,check_sales:N,check_op:N,audit:string,
 kind:string,impact:string,ai:string,tags:string[],other:string,
 psr:N,peer_psr:N,peer_gap:N,peer_group:string|null,peers:N,
 before_date:string|null,after_date:string|null,return_20d:N,sector_20d:N,excess_20d:N,sector_n:N,last_60d:N,
 path:Point[],sources:{date:string,title:string,url:string}[],quotes:{topic:string,text:string,ref:number,line:number}[]
}
const internal=['具体的な業務','社内利用に言及']
const confirmed=['年次数値一致','開示通貨でも該当']
const structure=['売却・分離','外注','人員再編','買収・統合','集計範囲']
export const initialReview={kind:'',effect:'',factor:'',audit:'',gap:'',excess:''}
export type ReviewRule=typeof initialReview
function band(x:N,k:string){
 if(!k)return true
 return k==='欠損'?x==null:x!=null&&(k==='プラス'?x>0:x<=0)
}
export function reviewMatch(d:Review|undefined,r:ReviewRule){
 return !!d&&(!r.kind||(r.kind==='社内利用全般'?internal.includes(d.kind):d.kind===r.kind))
  &&(!r.effect||(r.effect==='効果の記述あり'?d.impact!=='効果未確認':r.effect===d.impact))
  &&(!r.factor||(r.factor==='構造要因の記載なし'?!structure.some(t=>d.tags.includes(t)):d.tags.includes(r.factor)))
  &&(!r.audit||(r.audit==='再照合でも該当'?confirmed.includes(d.audit):!confirmed.includes(d.audit)))
  &&band(d.peer_gap,r.gap)&&band(d.excess_20d,r.excess)
}
const pct=(x:N,unit='%')=>x==null?'—':(x>0?'+':'')+num(x,1)+unit
const sign=(x:N)=>x==null?'':x>0?'pos':x<0?'neg':''
const mult=(x:N)=>x==null?'—':num(x,2)+'倍'
const day=(x:number)=>(x>0?'+':'')+x

export function EventLine({d}:{d:Pick<Review,'ticker'|'path'|'before_date'|'return_20d'|'excess_20d'>}){
 const [offset,set]=useState<number|null>(null)
 const path=d.path
 if(path.length<2)return <div className="ev-missing">提出前後の連続した終値が不足しています。</div>
 const point=path.find(p=>p[0]===offset)||path[path.length-1]
 const values=path.flatMap(p=>[p[2],p[3]??0])
 const hi=Math.max(1,...values),lo=Math.min(-1,...values)
 const X=(v:number)=>45+8.5*(v+20),Y=(v:number)=>12+(hi-v)/(hi-lo)*96
 function line(k:2|3){
   let prev=-99
   return path.map(p=>{
     const v=p[k]
     if(v==null)return ''
     const cmd=p[0]===prev+1?'L':'M'
     prev=p[0];return cmd+X(p[0])+','+Y(v)
   }).join(' ')
 }
 const seek=(t:number)=>set(path.reduce((a,b)=>Math.abs(a[0]-t)<Math.abs(b[0]-t)?a:b)[0])
 return <div className="ev-chart">
  <div className="ev-read"><strong>{point[1]}</strong><span>{day(point[0])} 日</span>
   <b>{d.ticker} {pct(point[2])}</b><span>セクター {pct(point[3])}{point[3]!=null?' · '+point[4]+'社':''}</span></div>
  <svg viewBox="0 0 400 136" role="slider" tabIndex={0} aria-label="提出前後の営業日" aria-valuemin={path[0][0]} aria-valuemax={path[path.length-1][0]} aria-valuenow={point[0]}
    onKeyDown={e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();seek(point[0]+(e.key==='ArrowRight'?1:-1))}}}
    onPointerMove={e=>{const box=e.currentTarget.getBoundingClientRect();seek(((e.clientX-box.left)*400/box.width-215)/8.5)}}
    onPointerLeave={()=>set(null)}>
   <rect x="215" y="8" width="170" height="104" fill="#183043" opacity=".48"/>
   {[hi,0,lo].map(v=><g key={v}><path d={'M45 '+Y(v)+'H385'} stroke={v===0?'#55738a':'#233748'}/>
    {(!v||Math.abs(Y(v)-Y(0))>12)&&<text x="40" y={Y(v)+3} textAnchor="end">{num(v,1)}%</text>}</g>)}
   {[-20,-10,0,10,20].map(v=><text x={X(v)} y="129" key={v} textAnchor="middle">{v===0?'提出直前':day(v)}</text>)}
   <path d="M215 7V112" stroke="#7291aa" strokeDasharray="3 4"/>
   <path d={line(3)} stroke="#9fbafa" strokeWidth="1.7" strokeDasharray="5 3" fill="none"/>
   <path d={line(2)} stroke="#56ddc0" strokeWidth="2.3" fill="none" strokeLinejoin="round"/>
   <path d={'M'+X(point[0])+' 8v104'} stroke="#a9bdca" opacity=".6"/>
   <circle cx={X(point[0])} cy={Y(point[2])} r="3" fill="#56ddc0"/>
   {point[3]!=null&&<circle cx={X(point[0])} cy={Y(point[3])} r="2.6" fill="#9fbafa"/>}
  </svg>
  <small>基準日 {d.before_date} を0%とする終値変化率。破線は同セクターの中央値。{d.return_20d==null?'20日分の終値が不足。':d.excess_20d==null?'比較群不足。':''}</small>
 </div>
}
type Props={ordering:[Sort,number],reorder:(next:[Sort,number])=>void,data:Record<string,Review>,list:Row[],focus:string,rule:ReviewRule,
 change:(v:ReviewRule)=>void,hover:(id:string|null)=>void,pick:(r:Row)=>void,
 detail:(r:Row)=>void,network?:(r:Row)=>void,apply:(perHead:boolean)=>void,reset:()=>void,close:()=>void,collapse:()=>void}
export type ReviewOrder=[Sort,number]
type Sort='ticker'|'peer_gap'|'excess_20d'|'op_per_head_pct'|'impact'
const titles:Record<Sort,string>={ticker:'銘柄',impact:'効果',op_per_head_pct:'利益/人',peer_gap:'PSR差',excess_20d:'20日差'}
const rank=(v:string)=>v==='定量報告'?2:v==='定性報告'?1:0
export function compareReviews(a:Review,b:Review,k:Sort,dir:number){
 if(k==='ticker')return a.ticker.localeCompare(b.ticker)*dir
 const x=k==='impact'?rank(a.impact):a[k],y=k==='impact'?rank(b.impact):b[k]
 if(x==null||y==null)return Number(x==null)-Number(y==null)
 return dir*(x-y)||a.ticker.localeCompare(b.ticker)
}
export default function Evidence(p:Props){
 const {data,list,focus,rule}=p
 const [sort,dir]=p.ordering
 const rows=useMemo(()=>list.filter(r=>data[r.ticker]).sort((a,b)=>compareReviews(data[a.ticker],data[b.ticker],sort,dir)),[list,data,sort,dir])
 const current=rows.find(r=>r.ticker===focus)??rows[0]
 const d=current&&data[current.ticker]
 useEffect(()=>{
   if(current&&current.ticker!==focus)p.pick(current)
   const box=document.querySelector<HTMLElement>('.ev-list'),el=box?.querySelector<HTMLElement>('[aria-pressed="true"]')
   if(box&&el&&(el.offsetTop<box.scrollTop||el.offsetTop+el.offsetHeight>box.scrollTop+box.clientHeight))box.scrollTop=el.offsetTop-60
 },[focus,current,sort,dir])
 const choose=(key:keyof ReviewRule,label:string,opts:string[])=><label>{label}
   <select aria-label={label} value={rule[key]} onChange={e=>p.change({...rule,[key]:e.target.value})}>
    <option value="">すべて</option>{opts.map(s=><option key={s}>{s}</option>)}
   </select></label>
 const bands=['プラス','ゼロ以下','欠損']
 const switches=(Object.keys(titles) as Sort[]).map(k=><button key={k} onClick={()=>p.reorder([k,sort===k?-dir:k==='ticker'?1:-1])}>{titles[k]}{sort===k?(dir===-1?'↓':'↑'):''}</button>)
 const docs=Object.values(data)
 return <section className="panel ev" aria-label="AI検証と織り込み">
  <header><FileSearch size={18}/><h2>AI導入と利益の検証</h2>
   <span>従業員減少・売上と営業利益が各10%超増加した当初の75銘柄</span>
   <div className="ev-actions"><button onClick={()=>p.apply(false)}><ChartScatter size={14}/>織り込みを散布図で比較</button>
    <button onClick={()=>p.apply(true)} title="1人当たり営業増益率と20日セクター差を比較">利益/人で比較</button>
    <button aria-label="AI検証を折りたたむ" onClick={p.collapse}><ChevronUp size={16}/></button>
    <button aria-label="AI検証を終了" onClick={p.close}><X size={16}/></button></div>
  </header>
  <div className="ev-filters">
   {choose('kind','AIの主な記載',['社内利用全般',...new Set(docs.map(v=>v.kind))])}
   {choose('effect','自社AIの効果',['効果の記述あり','定量報告','定性報告','効果未確認'])}
   {choose('factor','別要因・注意点',[...structure,...new Set(docs.flatMap(v=>v.tags).filter(t=>!structure.includes(t))),'構造要因の記載なし'])}
   {choose('audit','年次数値の照合',['再照合でも該当','対象外・要確認'])}
   {choose('gap','PSR乖離',bands)}{choose('excess','20日セクター差',bands)}
   <button onClick={p.reset}>75銘柄に戻す</button>
  </div>
  <div className="ev-body"><div className="ev-left">
    <div className="ev-count"><b>{rows.length} 銘柄</b> · {new Set(rows.map(r=>data[r.ticker].cik)).size} 発行体
      <span>PSR {rows.filter(r=>data[r.ticker].peer_gap!=null).length} / 20日差 {rows.filter(r=>data[r.ticker].excess_20d!=null).length}</span></div>
    <div className="ev-grid ev-cols">{switches}</div>
    <div className="ev-list" onMouseLeave={()=>p.hover(null)}>{rows.map(r=>{
     const item=data[r.ticker]
     return <button key={r.id} className="ev-grid" onMouseEnter={()=>p.hover(r.id)} onClick={()=>p.pick(r)} aria-pressed={r===current} title={r.name+' · '+item.kind+' · '+item.audit}>
      <b>{r.ticker}{!confirmed.includes(item.audit)&&<i> *</i>}</b>
      <span className={rank(item.impact)?'ev-yes':''}>{['未確認','定性','定量'][rank(item.impact)]}</span>
      <span>{pct(item.op_per_head_pct)}</span><span>{pct(item.peer_gap)}</span><span className={sign(item.excess_20d)}>{pct(item.excess_20d,'')}</span>
     </button>})}</div>
    <small>* 年次照合で対象外または要確認。利益/人は元データの1人当たり営業増益率。20日差はポイント。— は欠損。</small>
  </div>
  {!d?<div className="ev-missing">現在の条件に該当する企業はありません。ほかのグラフの選択条件も反映されます。</div>:
   <div className="ev-detail" key={d.ticker}>
     <div className="ev-title"><strong>{d.ticker}</strong><span>{current.name}</span>
       <button onClick={()=>p.detail(current)}>決算を重ねる<ArrowUpRight size={13}/></button>
       {p.network&&<button onClick={()=>p.network!(current)}><GitFork size={13}/>取引網</button>}</div>
     <div className="ev-period">{d.fiscal_end} 期末　{d.form} 提出 {d.filed}　{current.groups.sector}</div>
     <div className="ev-figs">{[
        ['従業員',pct(d.staff_pct),num(d.staff_start)+' → '+num(d.staff_end)+'人'],
        ['売上 / 営業利益',pct(d.sales_pct)+' / '+pct(d.op_pct),'抽出時 · '+d.screen_currency],
        ['PSR乖離',pct(d.peer_gap),d.peer_gap==null?'比較不可':mult(d.psr)+' / 推定 '+mult(d.peer_psr)],
        ['20日セクター差',pct(d.excess_20d,' pt'),'自社 '+pct(d.return_20d)+' / 同業 '+pct(d.sector_20d)]
      ].map(([title,value,detail])=><div key={title}><small>{title}</small><b>{value}</b><small>{detail}</small></div>)}</div>
     <div className={'ev-audit '+(confirmed.includes(d.audit)?'':'warn')}>{d.audit}　{d.ccy&&d.check_sales!=null?'年次表 '+d.ccy+'　売上 '+pct(d.check_sales)+' / 営業利益 '+pct(d.check_op):'同じ範囲の年次表2期を確認できず'}　·　抽出時の1人当たり売上 {pct(d.sales_per_head_pct)}</div>
     <div className="ev-research">
      <div><h3>{d.kind} <span>{d.impact}</span></h3><p>{d.ai}</p>
      <h3>{d.tags.join(' ・ ')}</h3><p>{d.other}</p>
      </div>
      <div><h3>年次報告書の提出前後 <span>±20営業日</span></h3><EventLine d={d}/>
        <small>{d.peer_gap==null?'同業モデルのPSR比較は欠損。':d.peer_group+' · PSR比較群 '+d.peers+'社'}　直近60日 {pct(d.last_60d)}</small>
        {d.peer_gap!=null&&<p className="ev-hurdle">時価総額が一定で3年後に同業推定PSRに並ぶ場合の売上成長率　<b>年 {pct(100*(Math.cbrt(1+d.peer_gap/100)-1))}</b></p>}
      </div>
     </div>
     <div className="ev-links"><a href={d.filing_url} target="_blank" rel="noreferrer">SEC {d.form} ↗</a>
      {d.sources.map(s=><a key={s.url} href={s.url} title={s.title} target="_blank" rel="noreferrer">{s.date} {s.title.includes('公開転載')?s.title:d.ticker==='MSFT'?'株主書簡':'決算発表（転載）'} ↗</a>)}</div>
     <details className="ev-excerpts"><summary>原文抜粋 {d.quotes.length}件 ・ {d.accession}</summary>
      {d.quotes.map((q,i)=><div key={i}><a href={d.sources[q.ref].url} target="_blank" rel="noreferrer">{q.topic}　{d.sources[q.ref].title} ↗</a><p lang="en">{q.text}</p></div>)}
     </details>
   </div>}
  </div>
  <details className="ev-guide"><summary>読み方と制約　PSR乖離は相対評価、株価反応は提出日前後の観測値です。AIによる増益額や将来リターンは推定していません。</summary>
   <p>抽出時の直近2期を照合。BELFAとBELFBは同じ発行体で資料を共有します。数値の再照合は別収録の開示年次表で両期の通貨と期末を合わせます。従業員数は期末値で、外注先や期中平均との違いを含みます。元の数値を使うグラフには要確認の銘柄も残ります。</p>
   <p>AIの主な記載は確認した資料の代表的な用途です。定量・定性は自社での効果に関する会社の説明。未確認は効果がないという判定ではありません。構造要因は売却、外注、人員再編、買収、集計範囲の記載を指し、人員減との因果を示しません。</p>
   <p>3年の逆算成長率は同業倍率が一定と仮定した試算です。PSR乖離は実測PSR ÷ 同業モデル推定PSR − 1。規模・成長・営業利益率・営業CF率を考慮し、プラスはモデル比で高い評価です。2026年12月時点の比較で、提出時点の倍率とは異なります。</p>
   <p>年次報告書提出前の最終取引日を0日とし、当該発行体以外の同セクター10社以上の中央値と比較。決算発表が先行する場合があり、他の材料も影響します。日足は2026年12月11日まで。分割・配当調整は未確認。株価の欠損をゼロ補完せず、軸の値が揃う点だけを描画します。</p>
  </details>
 </section>
}
