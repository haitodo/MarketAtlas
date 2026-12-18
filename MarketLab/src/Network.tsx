import {useEffect,useMemo,useState,type CSSProperties} from 'react'
import {ChevronLeft,ChevronRight,ExternalLink,GitFork,Layers,Search,X} from 'lucide-react'
import {num,type Financials,type Row} from './model'
import './network.css'

type N=number|null
type Kind='contract'|'plan'|'use'|'partner'|'sales'|'supply'|'capital'|'mention'|'ai'|'fund'
type Edge=[payer:string,provider:string,day:string,kind:Kind,fraction:N,usd:N,end:string|null,note:string,url:string,quality:string,rho:N,p20:N,p60:N,s20:N,s60:N]
export type Financial=[date:number,sales:N,op:N,fcf:N,capex:N,net:N,source?:number,salesSource?:'bank'|'bankSum'|'utility'|'tax'|'gross'|'filing'|'report']
type History={y:Financial[],q:Financial[],p:[number,number,number?][],model?:[number,string,string,number],top?:[string,string,string,number,string,string],alias?:string}
export type GraphData={links:Edge[],h:Record<string,History>}
type Props={data:GraphData,finance:Financials,all:Row[],selected:Set<string>,focus:string,pick:(r:Row)=>void,hover:(id:string|null)=>void,filtered:boolean,filter:(set:Set<string>|null)=>void,preset?:(()=>void),close:()=>void}
type Pair={t:string,es:Edge[],side:number}
const labels:Record<Kind,string>={contract:'契約',plan:'計画',use:'採用',partner:'供給網',sales:'売上',supply:'仕入',capital:'出資',mention:'10-K 候補',ai:'AI記事候補',fund:'出資候補'}
const layer:Record<Kind,number>={contract:0,use:0,partner:0,plan:0,sales:1,supply:1,capital:2,mention:3,ai:4,fund:4}
const names=['AI企業発表','顧客・仕入開示','資本','10-K 抽出候補','AI記事候補']
const colors=['#66dbc6','#75baff','#eab273','#b4afdb','#d19ae9']
const pathColors=['#75baff','#64e5c7','#f3bd78']
const pct=(v:N|undefined,sign=false)=>v==null?'—':(v>0&&sign?'+':'')+num(v,1)+'%'
const multiple=(v:N|undefined)=>v==null?'—':num(v,2)+'倍'
const showDate=(k:number)=>String(k).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
const asDate=(k:number)=>Date.parse(showDate(k))
const badge=(e:Edge)=>labels[e[3]]+(e[4]!=null?' '+pct(100*e[4]):'')
const company=(s:string)=>s==='OpenAI'?'OpenAI（名簿外）':s
const short=(n:number)=>Math.abs(n)>=1e3?num(n/1000,1)+'B':num(n,1)+'M'
const order=(e:Edge)=>['contract','sales','supply','use','plan','partner','capital','mention','ai','fund'].indexOf(e[3])
const color=(e:Edge)=>colors[layer[e[3]]]
const dash=(e:Edge)=>layer[e[3]]>=3?'3 5':['plan','partner'].includes(e[3])?'7 5':''
const within=(d:number,start:number)=>d>=start*10000+101
type Point=[number,number,boolean,number?]
type Line={t:string,points:Point[],col:string}
function Trend({lines,price,start,day,cursor,setCursor,percent}:{lines:Line[],price?:boolean,start:number,day:string,cursor:number|null,setCursor:(n:number|null)=>void,percent:boolean}){
 const end=lines.reduce((y,s)=>Math.max(y,new Date(s.points.at(-1)?.[0]??0).getUTCFullYear()),start)
 const min=Date.UTC(start,0,1),max=Date.UTC(end,11,31)
 const values=lines.flatMap(s=>s.points.map(p=>p[1]))
 if(!values.length)return <div className="ng-empty">この期間に比較できる値はありません</div>
 const lo=Math.min(...values,0),hi=Math.max(...values,0),span=(hi-lo)||1
 const X=(t:number)=>52+454*(t-min)/(max-min),Y=(v:number)=>116-96*(v-lo)/span
 const et=day?Date.parse(day):0
 const fmt=(v:number)=>price?num(v,1):percent?pct(v):short(v)
 const labels=Array.from(new Set([start,Math.floor((start+end)/2),end]))
 return <div className="ng-trend">
 <svg viewBox="0 0 520 144" onPointerLeave={()=>setCursor(null)} onPointerMove={e=>{
   const b=e.currentTarget.getBoundingClientRect()
   setCursor(Math.max(min,Math.min(max,min+((e.clientX-b.left)*520/b.width-52)/454*(max-min))))
 }}>
 {[lo,lo+span/2,lo+span].map(v=><g key={v}><line x1="52" x2="506" y1={Y(v)} y2={Y(v)} stroke="#2b3b4b" strokeDasharray="3 4"/><text x="46" y={Y(v)+4} textAnchor="end">{fmt(v)}</text></g>)}
 {labels.map(y=><text key={y} x={X(Date.UTC(y,0,1))} y="137">{y}</text>)}
 {et>=min&&<g><line x1={X(et)} x2={X(et)} y1="17" y2="117" stroke="#f5c48c" strokeDasharray="3 3"/><text x={X(et)} y="11" textAnchor={X(et)>448?'end':'start'} style={{fill:'#f5c48c'}}>公表 {day.slice(2,7)}</text></g>}
 {lines.map(s=><g key={s.t}><path fill="none" stroke={s.col} strokeWidth="2" strokeLinejoin="round" d={s.points.map(([d,v,g],i)=>(i&&!g?'L':'M')+X(d)+','+Y(v)).join(' ')}/>
 {s.points.map(([d,v,g,src],i)=>!price||g||i===s.points.length-1?<circle key={d} cx={X(d)} cy={Y(v)} r={price?2.4:2.8} fill={src===1?'#101a25':s.col} stroke={s.col} strokeWidth={src===1?1.6:0}/>:null)}</g>)}
 {cursor!=null&&<line x1={X(cursor)} x2={X(cursor)} y1="16" y2="116" stroke="#a9bbc9"/>}
 </svg>
 <div className="ng-readout">{lines.map(s=>{
  const last=cursor==null?s.points.at(-1):s.points.findLast(p=>p[0]<=cursor)
  return <span style={{color:s.col}} key={s.t}>{s.t} <b>{last?fmt(last[1]):'—'}</b> <small>{last?new Date(last[0]).toISOString().slice(2,10):''} {last?.[3]===1?'差額':last?.[3]===2?'IFRS':''}</small></span>
 })}</div>
 </div>
}
function Timelines({path,h,edge}:{path:string[],h:GraphData['h'],edge?:Edge}){
 const [freq,F]=useState<'y'|'q'>('y'),[metric,M]=useState(0),[start,S]=useState(2021),[cursor,P]=useState<number|null>(null)
 const [rebased,R]=useState(true)
 const financial:Line[]=[],prices:Line[]=[]
 const cols=['営業利益率','売上高','営業利益','FCF','設備投資等','純利益']
 const members=path.map((t,i)=>({t,col:pathColors[i]})).filter(v=>v.t&&h[v.t])
 const endYear=members.reduce((year,{t})=>Math.max(year,...[h[t].q,h[t].y,h[t].p].map(s=>Math.floor((s.at(-1)?.[0]??0)/10000))),2021)
 const firsts=members.map(({t})=>h[t].p.find(p=>within(p[0],start))?.[0]).filter((v):v is number=>!!v)
 const base=Math.max(...firsts.map(d=>Math.floor(d/100)))
 for(const {t,col} of members){
   const points:Point[]=[]
   let prev=0
   for(const obs of h[t][freq]){
     const [d,s,o]=obs
     const v=metric===0?s!=null&&s>0&&o!=null?100*o/s:null:obs[metric]
     if(!within(d,start)||typeof v!=='number')continue
     const x=asDate(d)
     points.push([x,v,x-prev>(freq==='y'?420:125)*86400000,obs[6]])
     prev=x
   }
   financial.push({t,col,points})
   const ps=h[t].p.filter(p=>within(p[0],start))
   const b=ps.find(p=>Math.floor(p[0]/100)===base)
   const px:Point[]=[]
   let last=0
   for(const [d,p,broken] of ps){
     if(rebased&&(!b||d<b[0]))continue
     const x=asDate(d)
     const gap=!!broken||x-last>50*86400000
     if(rebased&&px.length&&gap)break
     px.push([x,rebased?p/b![1]*100:p,gap]);last=x
   }
   prices.push({t,col,points:px})
 }
 return <div className="ng-times">
  <div><div className="ng-timehead"><h3>利益の推移</h3><select aria-label="決算指標" value={metric} onChange={e=>M(+e.target.value)}>{cols.map((s,i)=><option value={i} key={i}>{s}</option>)}</select>
   <div className="ng-seg">{(['y','q'] as const).map(f=><button key={f} aria-pressed={freq===f} onClick={()=>F(f)}>{f==='y'?'通期':'四半期'}</button>)}</div>
   <small>{metric?'USD · M 百万 / B 十億':'%'}　決算期末</small></div>
   <Trend lines={financial} start={start} day={edge?.[2]||''} cursor={cursor} setCursor={P} percent={!metric}/>
   {freq==='q'&&<small>○ は通期から第1〜3四半期を引いた参考値。空白は欠測。</small>}
  </div>
  <div><div className="ng-timehead"><h3>月末株価</h3>
   <div className="ng-seg"><button aria-pressed={rebased} onClick={()=>R(true)}>起点100</button><button aria-pressed={!rebased} onClick={()=>R(false)}>USD</button></div>
   <label>両図の開始 <select aria-label="時系列の開始年" value={start} onChange={e=>S(+e.target.value)}>{[2014,2018,...Array.from({length:endYear-2020},(_,i)=>2021+i)].map(v=><option key={v}>{v}</option>)}</select></label>
   </div>
   <Trend lines={prices} start={start} day={edge?.[2]||''} cursor={cursor} setCursor={P} price percent={false}/>
  </div>
 </div>
}
function Evidence({pair,e,set,other,shock,change}:{pair:Pair,e:Edge,set:(e:Edge)=>void,other?:Edge,shock:number,change:(n:number)=>void}){
 const capital=e[3]==='capital'||e[3]==='fund'
 const alt=pair.es.find(x=>(x[3]==='capital')!==capital&&x[9]==='official')
 const sales=e[3]==='sales'
 const compound=sales&&other?.[3]==='sales'&&other[4]!=null&&e[4]!=null&&e[6]&&other[6]&&Math.abs(Date.parse(e[6])-Date.parse(other[6]))<=92*86400000&&e[0]===other[1]&&e[1]!==other[0]?e[4]*other[4]:null
 return <div className="ng-evidence">
  <div className="ng-e-title"><h3>{e[0]} → {e[1]}</h3><span style={{color:color(e)}}>{badge(e)}</span></div>
  <select aria-label="関係の種類と公表履歴" value={pair.es.indexOf(e)} onChange={x=>set(pair.es[+x.target.value])}>{pair.es.map((r,i)=><option key={i} value={i}>{r[2]}　{badge(r)} {r[5]!=null?' · '+num(r[5]/1e8)+'億ドル':''}</option>)}</select>
  <div className="ng-note">
  <div className="ng-source">
    <a target="_blank" rel="noopener noreferrer" href={e[8]}>{e[9]==='official'?'当事者発表':e[9]==='reviewed'?'SEC · Ryufin確認分':e[9]==='auto'?'SEC · 自動抽出':e[9]==='SAMPOQ'?'SEC · SAMPOQ候補':'Cen ほか · 記事候補'} <ExternalLink size={11}/></a>
    {e[6]&&<small>期末 {e[6]}</small>}
  </div>
  {e[5]!=null&&<b className="warn">{num(e[5]/1e8)}億ドル · {capital?'出資関連':'発表規模'}（売上とは別）</b>}
  <p>{e[4]!=null&&(sales?e[1]+' の売上比率。':e[0]+' の仕入比率。')}{e[7]}</p>
  {alt&&<button className="ng-alt" onClick={()=>set(alt)}>同じ方向の{capital?'取引':'出資'}発表を見る ↗</button>}
  {layer[e[3]]>=3&&<strong className="warn">抽出候補。相手・方向・成立は原資料で要確認。</strong>}
  </div>
  <div className="ng-event">
    <div><small>公表前日比</small><small>20営業日</small><small>60営業日</small></div>
    {[0,1].map(i=><div key={i}><b>{e[i]}</b>{(i?[e[13],e[14]]:[e[11],e[12]]).map((v,k)=><span key={k} className={v==null?'':v>=0?'pos':'neg'}>{pct(v,true)}</span>)}</div>)}
  </div>
  <small>直前取引日からの株価変化。因果は未検証。<br/>直近60営業日の相関　{e[10]==null?'—':num(e[10],2)}　· 12/11 時点</small>
  {sales&&e[4]!=null&&<div className="ng-shock"><label>顧客向け売上 {pct(shock,true)} と仮定<input aria-label="顧客向け売上変化率" type="range" min="-50" max="50" step="5" value={shock} onChange={x=>change(+x.target.value)}/></label>
    他が一定なら {e[1]} の売上 <b>{pct(shock*e[4],true)}</b>
    {compound!=null&&<div>仕入も同比率で変動すると仮定した {other?.[1]} の売上 <b>{pct(shock*compound,true)}</b></div>}</div>}
 </div>
}

export default function Network({data,finance,all,selected,focus,pick,hover,filtered,filter,preset,close}:Props){
 const latest=data.links.reduce((last,e)=>e[2]>last?e[2]:last,finance.asOf)
 const [layers,L]=useState([true,true,true,false,false]),[from,F]=useState(2024),[to,T]=useState(latest)
 const [search,Q]=useState(''),[only,O]=useState(false),[metric,M]=useState('operating_margin_pct')
 const [openAI,AI]=useState(''),[years,Y]=useState(3),[shock,H]=useState(-10)
 const [reach,D]=useState(false),[origin,J]=useState('OpenAI'),[depth,K]=useState(3),[sort,Z]=useState('distance')
 const [broaden,W]=useState(false)
 useEffect(()=>{AI(current=>current===focus?current:'')},[focus])
 const [route,B]=useState<{root:string,left:string,right:string,side:number,e?:Edge}>({root:'',left:'',right:'',side:1})
 const [pages,G]=useState([0,0])
 const h=data.h
 const center=openAI===focus?'OpenAI':h[focus]?.alias||focus
 const ref=useMemo(()=>new Map(all.map(r=>[r.ticker,r])),[all])
 const fin=useMemo(()=>new Map(finance.rows.map(r=>[r.ticker,r])),[finance])
 const vals=(t:string)=>fin.get(t)?.values||{}
 const active=(t:string)=>selected.has(ref.get(t)?.id||'')
 const index=useMemo(()=>{
   const m=new Map<string,Edge[]>()
   for(const e of data.links)for(const t of [e[0],e[1]]){
     if(!m.has(t))m.set(t,[])
     m.get(t)!.push(e)
   }
   return m
 },[data])
 const counts=names.map(()=>0)
 const related=index.get(center)||[]
 const bin=[new Map<string,Pair>(),new Map<string,Pair>()]
 const history=route.root===center
 for(const e of related){
   if(e[2].slice(0,4)<String(from)||e[2]>to)continue
   const side=e[0]===center?1:0,t=side?e[1]:e[0]
   const k=layer[e[3]]
   counts[k]++
   if(!layers[k]||(only&&t!=='OpenAI'&&!active(t)))continue
   if(!bin[side].has(t))bin[side].set(t,{t,es:[],side})
   bin[side].get(t)!.es.push(e)
 }
 const score=(e:Edge)=>order(e)+(e[9]==='auto'?1:0)
 const pairs=bin.map((m,i)=>{
   const arr=[...m.values()]
   for(const p of arr)p.es.sort((a,b)=>score(a)-score(b)||b[2].localeCompare(a[2]))
   const pinned=i?route.right:route.left
   return arr.sort((a,b)=>Number(history&&b.t===pinned)-Number(history&&a.t===pinned)||score(a.es[0])-score(b.es[0])||b.es[0][2].localeCompare(a.es[0][2])||a.t.localeCompare(b.t))
 })
 const page=pairs.map((a,i)=>Math.min(history?pages[i]:0,Math.max(0,Math.ceil(a.length/5)-1)))
 const sides=pairs.map((a,i)=>a.slice(page[i]*5,page[i]*5+5))
 const chosen=sides.map(a=>a[0])
 const side=history&&chosen[route.side]?route.side:chosen[1]?1:0
 const pair=chosen[side]
 const event=pair&&route.e&&history&&pair.es.includes(route.e)?route.e:pair?.es[0]
 const edge=(p:Pair)=>p===pair?event!:p.es[0]
 const path=[chosen[0]?.t||'',center,chosen[1]?.t||''].map((t,i,a)=>i===2&&t===a[0]?'':t)
 const pathSet=(ts:string[])=>new Set(ts.filter(t=>ref.has(t)).map(t=>ref.get(t)!.id))
 const chain=pathSet(path)
 const area=pathSet([center,...pairs.flat().map(p=>p.t)])
 // Breadth first. No capital, no machine-only candidate links and no recycling of demand in cycles.
 const routes=useMemo(()=>{
   const source=origin==='center'?center:origin
   const seen=new Set([source])
   const todo:{t:string,steps:Edge[]}[]=[{t:source,steps:[]}]
   for(const r of todo){
    if(r.steps.length>=depth)continue
    const out=(index.get(r.t)||[]).filter(e=>e[0]===r.t&&e[2]>=from+'-01-01'&&e[2]<=to&&
      (layer[e[3]]===0||broaden&&layer[e[3]]===1)&&layers[layer[e[3]]]&&(!only||e[1]==='OpenAI'||selected.has(ref.get(e[1])?.id||'')))
    out.sort((a,b)=>score(a)-score(b)||b[2].localeCompare(a[2]))
    for(const e of out)if(!seen.has(e[1])){
      seen.add(e[1]);todo.push({t:e[1],steps:[...r.steps,e]})
    }
   }
   return todo.slice(1).sort((a,b)=>{
     if(sort==='distance')return a.steps.length-b.steps.length
     const u=fin.get(a.t)?.values[sort],v=fin.get(b.t)?.values[sort]
     if(u==null||v==null)return Number(u==null)-Number(v==null)
     return sort==='peer_gap'?u-v:v-u
   })
 },[from,to,only,selected,ref,index,layers,origin,center,depth,sort,fin,broaden])
 const reached=pathSet(routes.map(r=>r.t))
 const focusTicker=(t:string,left='',right='')=>{
   AI(t==='OpenAI'?focus:'')
   const r=ref.get(t)
   if(r)pick(r)
   G([0,0]);Q('');hover(null)
   B({root:h[t]?.alias||t,left,right,side:1})
 }
 const example=(t:string,l:string,r:string)=>{
   L([true,true,true,false,false]);O(false);F(2024);T(latest);focusTicker(t,l,r)
 }
 const choose=(p:Pair,e?:Edge)=>{
   const i=p.side
   B({root:center,left:i===0?p.t:chosen[0]?.t||'',right:i===1?p.t:chosen[1]?.t||'',side:i,e})
   G([0,0])
 }
 const changePage=(i:number,delta:number)=>{
   G(page.map((x,j)=>i===j?x+delta:x))
   B({root:center,left:pairs[0][0]?.t||'',right:pairs[1][0]?.t||'',side:i})
 }
 const txt=search.toLowerCase().trim()
 const hits=txt?[...ref.keys(),'OpenAI'].filter(t=>(t+' '+(ref.get(t)?.name||'')).toLowerCase().includes(txt)).sort((a,b)=>Number(b.toLowerCase()===txt)-Number(a.toLowerCase()===txt)||Number(b.toLowerCase().startsWith(txt))-Number(a.toLowerCase().startsWith(txt))||(index.get(b)?.length||0)-(index.get(a)?.length||0)).slice(0,7):[]
 const opts:Record<string,string>={operating_margin_pct:'営業利益率',increment_margin:'増収分の営業利益率',peer_gap:'同業PSR乖離',price_change_60d_pct:'株価60日',rho:'株価相関60日'}
 const value=(t:string,p?:Pair)=>metric==='rho'?(p&&p.es[0][10]!=null?num(p.es[0][10]!,2):'—'):pct(vals(t)[metric],metric!=='operating_margin_pct')
 const mid=h[center],top=mid?.top
 const nodeY=(i:number,n:number)=>138+(i-(n-1)/2)*54
 const issue=path[0]&&chosen[1]?.t===path[0]
 const missing=related.length?counts.slice(3).reduce((a,b)=>a+b,0):0
 return <section className="panel ng" aria-label="AI多層グラフ">
  <div className="ng-head">
    <h2><Layers size={17}/> 需要の経路と利益の行方</h2>
    <div className="ng-search"><Search size={14}/><input aria-label="ネットワークの企業検索" value={search} onChange={e=>Q(e.target.value)} placeholder="ティッカー・企業名" onKeyDown={e=>{if(e.key==='Enter'&&hits[0])focusTicker(hits[0]);if(e.key==='Escape')Q('')}}/>
    {txt&&<div className="ng-list">{hits.map(t=><button key={t} onClick={()=>focusTicker(t)}><b>{t}</b><span className="truncate">{ref.get(t)?.name||company(t)}</span><small>{index.get(h[t]?.alias||t)?.length||0}件</small></button>)}{!hits.length&&<small>該当なし</small>}</div>}</div>
    <div className="ng-examples"><small>経路例</small>
      <button onClick={()=>example('NVDA','MSFT','FN')}>MSFT → NVDA → FN</button>
      <button onClick={()=>example('ORCL','OpenAI','NVDA')}>OpenAI → ORCL → NVDA</button>
      <button onClick={()=>example('NVDA','ANT','LITE')}>ANT → NVDA → LITE</button></div>
    <button className={'secondary '+(reach?'active':'')} aria-pressed={reach} onClick={()=>D(!reach)}><GitFork size={14}/>波及先を一覧で探す</button>
    <button className="icon-action" onClick={close} aria-label="多層グラフを閉じる"><X size={17}/></button>
  </div>
  <div className="ng-toolbar">{names.map((s,i)=><button key={s} aria-pressed={layers[i]} style={{'--tone':colors[i]} as CSSProperties} onClick={()=>{L(layers.map((v,k)=>k===i?!v:v));G([0,0])}}><i/>{s} <span>{counts[i]}</span></button>)}
   <div className="spacer"/>
   <label>公表 <select aria-label="関係の開始年" value={from} onChange={e=>{F(+e.target.value);G([0,0])}}>{[2009,2015,...Array.from({length:Number(latest.slice(0,4))-2019},(_,i)=>2020+i)].map(y=><option key={y}>{y}</option>)}</select> 〜
   <input aria-label="関係の公表上限日" type="date" min="2009-01-01" max={latest} value={to} onChange={e=>{T(e.target.value||latest);G([0,0])}}/></label>
  </div>
  {reach&&<div className="ng-reach">
    <div className="ng-sub"><label>需要の起点<select aria-label="需要の起点" value={origin} onChange={e=>J(e.target.value)}>
      {['OpenAI','ANT','MSFT','AMZN','META','GOOGL','NVDA','ORCL','center'].map(t=><option key={t} value={t}>{t==='center'?'中心企業 '+center:t==='ANT'?'Anthropic':t}</option>)}</select></label>
      <label>探索範囲<select aria-label="探索範囲" value={depth} onChange={e=>K(+e.target.value)}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}段先まで</option>)}</select></label>
      <select aria-label="経路の並び順" value={sort} onChange={e=>Z(e.target.value)}><option value="distance">近い順</option><option value="increment_margin">増収分の利益率が高い順</option><option value="peer_gap">PSR乖離が低い順</option><option value="op_delta">利益率の改善順</option></select>
      <label><input type="checkbox" checked={broaden} onChange={e=>W(e.target.checked)}/>一般の顧客・仕入開示も含む</label>
      <div className="spacer"/><button className="secondary" onClick={()=>filter(reached)} disabled={!reached.size}>波及先で絞る · {reached.size}銘柄</button></div>
    {broaden&&<div className="warn">一般取引にはAIとの関連が不明な経路も含みます。たとえばAWSの利用とAmazonの小売仕入は事業が異なります。</div>}
    <div className="ng-scroll"><table><thead><tr><th>起点からの最短経路</th><th>増収分の利益率</th><th>営業利益率の変化</th><th>同業PSR乖離</th><th>経路を比較</th></tr></thead>
     <tbody>{routes.map(({t,steps})=>{
      const v=vals(t)
      const tail=steps.at(-1)!,first=steps[0][0]
      return <tr key={t}><td><button onClick={()=>focusTicker(first)}>{first}</button>{steps.map((e,i)=><button key={i} onClick={()=>{
       focusTicker(e[0],steps[i-1]?.[0]||'',e[1])
       B({root:e[0],side:1,left:steps[i-1]?.[0]||'',right:e[1],e})
      }} title={e[2]+' '+e[7]}><small style={{color:color(e)}}>→ {badge(e)}</small>{e[1]}</button>)}</td>
      <td>{pct(v.increment_margin)}</td><td>{v.op_delta==null?'—':num(v.op_delta,1)+'pt'}</td><td>{pct(v.peer_gap,true)}</td>
      <td><button onClick={()=>{filter(pathSet([first,...steps.map(e=>e[1])]))
        focusTicker(tail[0],steps.at(-2)?.[0]||'',t);D(false)}}>この経路に絞る ↓</button></td></tr>
     })}</tbody></table></div>
    <small>{!routes.length?'該当なし。公表期間や有効な層を確認してください。':''}{broaden?'表示中の事業関係':'AI企業発表のみ'}を使用し、各社に至る最短の一例を表示します。出資と追加候補は除外。経路上の企業を押すと該当区間を下で検証できます。売上の配分や前後関係は未確認です。</small>
  </div>}
  <div className="ng-body"><div className="ng-map">
    <div className="ng-mapbar"><small>矢印は需要側 → 供給側、出資元 → 出資先。破線は計画・供給網・候補。</small>
     <label><input type="checkbox" checked={only} onChange={e=>{O(e.target.checked);G([0,0])}}/>下のグラフで選択中のみ</label>
     <select value={metric} aria-label="ノード比較指標" onChange={e=>M(e.target.value)}>{Object.entries(opts).map(([k,s])=><option key={k} value={k}>{s}</option>)}</select>
    </div>
    <div className="ng-scroll"><div className="ng-diagram">
     <div className="ng-headings">{[0,1].map(i=><div key={i}>
      <b>{i?'供給側・出資先':'需要側・出資元'}</b><small>{pairs[i].length} 社</small>
      {pairs[i].length>5&&<><button aria-label={(i?'右':'左')+'前の5社'} disabled={page[i]===0} onClick={()=>changePage(i,-1)}><ChevronLeft size={15}/></button>
       <small>{page[i]+1}/{Math.ceil(pairs[i].length/5)}</small><button aria-label={(i?'右':'左')+'次の5社'} disabled={(page[i]+1)*5>=pairs[i].length} onClick={()=>changePage(i,1)}><ChevronRight size={15}/></button></>}
     </div>)}</div>
     <div className="ng-field">
      <svg viewBox="0 0 1000 276" preserveAspectRatio="none">
       {sides.map((a,s)=>a.map((p,i)=>{
        const e=edge(p),hi=p===chosen[s],y=nodeY(i,a.length),z=138+(i-(a.length-1)/2)*13,c=color(e)
        const d=s?'M596 '+z+' C690 '+z+' 674 '+y+' 777 '+y:'M223 '+y+' C326 '+y+' 310 '+z+' 404 '+z
        const end=s?777:404,ey=s?y:z
        return <g key={s+p.t} className={s?'ng-curve-r':'ng-curve-l'} opacity={hi?1:.54} onClick={()=>choose(p)} style={{cursor:'pointer'}}>
         <path d={d} stroke="transparent" strokeWidth="16" fill="none"/><path d={d} fill="none" stroke={c} strokeWidth={hi?2.7:1.35} strokeDasharray={dash(e)}/>
         {p.es.some(t=>t[3]==='capital')&&p.es.some(t=>layer[t[3]]===0)&&<path d={d} transform="translate(0 5)" stroke={e[3]==='capital'?colors[0]:colors[2]} strokeWidth="1.5" fill="none" onClick={ev=>{ev.stopPropagation();choose(p,p.es.find(t=>e[3]==='capital'?layer[t[3]]===0:t[3]==='capital'))}}/>}
         <path d={'M'+(end-10)+' '+(ey-4)+' L'+end+' '+ey+' L'+(end-10)+' '+(ey+4)+'Z'} fill={c}/>
        </g>
       }))}
      </svg>
      {sides.map((a,s)=>a.map((p,i)=>{
       const r=ref.get(p.t),e=edge(p),hi=chosen[s]===p
       return <div key={s+p.t} className={'ng-node '+(s?'right ':'')+(hi?'on ':'')+(p===pair?'inspecting ':'')+(!r||active(p.t)?'':'outside')} style={{top:nodeY(i,a.length),'--tone':color(e)} as CSSProperties}
        onMouseEnter={()=>hover(r?.id||null)} onMouseLeave={()=>hover(null)}>
         <button className="ng-node-main" title={(r?.name||p.t)+' · 根拠と推移を見る'} onClick={()=>choose(p)}>
          <span><b>{p.t}</b>{value(p.t,p)}</span>
          <small>{badge(e)}{p.es.length>1?' 他'+(p.es.length-1):''}{p.es.some(a=>a[3]==='capital')&&p.es.some(a=>layer[a[3]]===0)?' ＋出資':''}</small>
         </button>
         <button className="ng-go" title="この企業を中心に移動" aria-label={p.t+'を中心に移動'} onClick={()=>focusTicker(p.t,s?center:'',s?'':center)}><ChevronRight size={15}/></button>
       </div>
      }))}
      {sides.map((a,i)=>!a.length&&<small key={i} className="ng-none" style={{left:i?'78%':'0'}}>該当する関係なし</small>)}
      <div className="ng-center">
       <small>{center==='OpenAI'?'名簿外':focus===center?'選択企業':focus+' と同一発行体'}</small>
       <strong>{center}</strong>
       <span className="truncate" title={ref.get(center)?.name}>{fin.get(center)?.issuer||ref.get(center)?.name}</span>
       <b>{metric==='rho'?'基準':value(center)}</b>
       {center==='OpenAI'&&<button onClick={()=>AI('')}>{focus} に戻る</button>}
      </div>
     </div>
    </div></div>
    <div className="ng-foot">
     <div className="ng-route">{path.map((t,i)=>t?<button key={i} style={{color:pathColors[i]}} onClick={()=>focusTicker(t)}>{i>0&&path[i-1]?'→  ':''}{t}</button>:null)}</div>
     {issue&&<small>同じ相手との往復</small>}
     <div className="spacer"/>
     {filtered&&<button className="clear" onClick={()=>filter(null)}>取引網の絞り込み解除</button>}
     <button className="secondary" disabled={!area.size} onClick={()=>filter(area)}>全相手を含める · {area.size}銘柄</button>
     <button className="primary" disabled={!chain.size} onClick={()=>filter(chain)}>この経路で絞る · {chain.size}銘柄</button>
    </div>
   </div>
   {pair&&event?<Evidence pair={pair} e={event} set={e=>choose(pair,e)} other={chosen[1-side]?.es[0]} shock={shock} change={H}/>:<div className="ng-evidence ng-help"><GitFork size={22}/><h3>表示条件に合う関係がありません</h3><p>{missing&&!layers[3]&&!layers[4]?('追加の抽出候補が '+missing+' 件あります。上の候補ボタンで表示できます。'):'公表期間を広げるか、経路例を選んでください。非開示の取引先は未特定です。'}</p><button className="secondary" onClick={()=>{F(2009);T(latest);L([true,true,true,true,true]);O(false)}}>全期間・候補を含めて探す</button></div>}
  </div>

  <div className="ng-bottom">
   <div className="ng-sub"><h3>利益の残り方と株価への織り込み</h3><small>直近通期 ＋ 市況スナップショット固定</small><div className="spacer"/>
   <label>倍率収束まで <select aria-label="倍率収束までの年数" value={years} onChange={e=>Y(+e.target.value)}>{[1,3,5,10].map(n=><option key={n} value={n}>{n}年</option>)}</select></label>
   {preset&&<button className="secondary" onClick={preset}>散布図に適用 ↓</button>}</div>
   <div className="ng-scroll">
   <table><thead><tr><th>企業 / 期末月</th><th>増収率</th><th>営業利益率</th><th title="増収額に対する営業増益額。1%超の増収が条件">増収分の利益率</th><th>FCF率</th><th>PSR</th><th>同業モデル</th><th>モデル比乖離</th><th>逆算年成長率</th></tr></thead>
    <tbody>{path.map((t,i)=>{
     if(!t)return null
     const v=vals(t),m=h[t]?.model,gap=v.peer_gap
     return <tr key={i} onMouseEnter={()=>hover(ref.get(t)?.id||null)} onMouseLeave={()=>hover(null)}>
      <td><button style={{color:pathColors[i]}} onClick={()=>focusTicker(t)}>{t}</button> <small>{fin.get(t)?.end||'—'}</small></td>
      <td>{pct(v.revenue_yoy_pct,true)}</td><td>{pct(v.operating_margin_pct)}</td>
      <td className="ng-retain">{pct(v.increment_margin)}</td><td>{pct(v.fcf_margin_pct_derived)}</td>
      <td>{multiple(v.psr_derived)}</td>
      <td title={m?m[1]+' · 残差の中央絶対偏差 '+m[3]+'（対数）':''}>{multiple(v.peer_baseline)} {m&&<small>{m[2]==='sector'?'大分類':'業種'} {m[0]}社</small>}</td>
      <td className={gap!=null&&gap>0?'warn':''}>{pct(gap,true)}</td>
      <td>{gap==null?'—':pct(100*((1+gap/100)**(1/years)-1),true)}</td></tr>
    })}</tbody>
   </table></div>
   <div className="ng-caption">増収分の利益率は営業増益額 ÷ 増収額。逆算年成長率は、時価総額が一定で{years}年後にPSRが同業モデルに一致するための売上成長率。全社の数値で、AI寄与率は不明です。</div>
   {top&&<div className="ng-caption ng-concentration"><b>{center} の開示最大顧客　{pct(top[3]*100)}</b>　{top[1]==='unnamed'?'匿名（企業と未接続）':top[2]}　顧客集中度 HHI {num(vals(center).customer_hhi!,3)} 〜 {num(vals(center).customer_hhi_high!,3)}　<a target="_blank" rel="noopener noreferrer" href={'https://www.sec.gov/Archives/edgar/data/'+Number(top[5])+'/'+top[4].replaceAll('-','')+'/'+top[4]+'-index.htm'}>期末月 {top[0].slice(0,7)} ↗</a></div>}
  </div>
  <Timelines path={path} h={h} edge={event}/>
  <div className="ng-caption">橙線は選択した関係の公表月。両図でカーソルを合わせるとその日までの直近値を表示。起点100の株価は共通の開始月から急変・欠測まで。月末株価は収録分のみ。配当・分割調整は不明。</div>
  <details className="ng-method"><summary>読み方・出典・利用条件　／　{num(data.links.length)} 件の公表履歴と候補</summary>
    <p>企業のボタンで根拠と比較対象を変更し、右端の矢印で中心企業へ移動します。片側5社ごとに表示し、契約や個別開示を優先します。薄い枠は下のグラフの選択外。公表期間は関係だけに作用し、当時の情報を復元する機能ではありません。</p>
    <p>採用・共同計画は直接発注と限りません。2本の矢印は検討経路であり、売上や利益の帰属を確定しません。資本層には投資予定額も含みます。関係は公表当時のもので、解消・条件変更の追跡は不完全です。顧客集中度は開示分の比率の二乗和から、その値に残り全体の二乗を加えた上限までです。</p>
    <p>同業モデルは自社と別株式クラスを除き、同業種25社以上、代替はセクター40社以上。売上規模・増収率・営業利益率・営業CF率から対数PSRを推定します。大きな乖離はモデルの限界や会計差も反映します。価格変化は市場調整前。相関は2026年12月11日までの日次対数騰落率。</p>
    <p>時系列は<a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces" target="_blank" rel="noreferrer">SEC XBRL</a> の米国会計基準と一部のIFRS通期の米ドル建て。修正後の値を含み、単独の第4四半期は期間のそろう場合に差額で補足。顧客には販売代理店や決済プラットフォームも含まれます。株価は Ayush Khaire, All Stock Market Data v219。現行銘柄への接続には合併・改称・記号再利用の誤差があります。</p>
    <p>開示の抽出は <a href="https://github.com/GerritPro/edgar-supply-chain" target="_blank" rel="noreferrer">Ryufin, edgar-supply-chain (2026)</a>、10-K候補は <a href="https://huggingface.co/datasets/SAMPOQ/supply-chain-10k" target="_blank" rel="noreferrer">SAMPOQ</a>（各 CC BY 4.0）。AI記事候補は <a href="https://huggingface.co/datasets/sarahcen/ai-supply-chain" target="_blank" rel="noreferrer">Cen, Gailmard, Kim, Bommasani, Ho & Liang (2026)</a> の抽出を名寄せ、方向変換、重複排除したものです。当該層は <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>、非商用研究用。自動判定は誤りを含みます。</p>
  </details>
 </section>
}
