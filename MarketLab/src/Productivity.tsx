import {useEffect,useMemo,useState} from 'react'
import {ArrowUpRight,ChartScatter,ChevronDown,ChevronLeft,ChevronRight,ChevronUp,Download,UsersRound,X} from 'lucide-react'
import {num,type Financials,type Row} from './model'
import './productivity.css'

type N=number|null
export type Pair=[from:number,to:number,unit:string,before:number,after:number,s0:N,s1:N,o0:N,o1:N,tagChanged:boolean]
export type Rule={
 years:number, staff:'cap'|'flat'|'down', band:number,
 profit:'either'|'both'|'sales'|'op', min:number, recovery:boolean
}
export const initialRule:Rule={years:1,staff:'cap',band:1,profit:'either',min:0,recovery:false}
const formatDay=(d:number)=>String(d).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
const growth=(v:N)=>v==null?'—':(v>0?'+':'')+(v!==0&&Math.abs(v)<.01?v.toPrecision(2):num(v,2))+'%'
const profitModes={either:'増収 または 営業増益',both:'増収 かつ 営業増益',sales:'増収',op:'営業増益'}
const staffModes={cap:'横ばい・減少',flat:'横ばいのみ',down:'減少のみ'}
export function ruleText(rule:Rule){
 const description=rule.staff==='cap'?'従業員 ≤ +'+rule.band+'%':rule.staff==='flat'?'従業員 ±'+rule.band+'%':'従業員減少'
 return rule.years+'年 · '+description+' · '+profitModes[rule.profit]+' > '+rule.min+'%'+(rule.recovery?'（黒字転換含む）':'')
}
export function productivityKeys(rule:Rule){
 const keys=['staff_growth','matched_sales','matched_op','sales_per_head','op_per_head']
 if(rule.profit==='op')[keys[1],keys[2]]=[keys[2],keys[1]]
 return keys.map(k=>k+'_'+rule.years+'y')
}

export function screen(pool:Row[],data:Financials,rule:Rule){
 let comparable=0,dated=0,aligned=0
 const hits=[]
 const ok=(s:boolean,o:boolean)=>rule.profit==='either'?s||o:rule.profit==='both'?s&&o:rule.profit==='sales'?s:o
 const [head,sales,op,sph,oph]=productivityKeys({...rule,profit:'either'})
 for(const r of pool){
   const p=data.profiles?.[r.ticker]
   if(p&&p.staff.length>1)dated++
   const pair=p?.pairs?.[rule.years]
   if(!pair)continue
   aligned++
   const staff=r.values[head],rev=r.values[sales],earn=r.values[op]
   const [, , , , , , ,o0,o1]=pair
   const recovery=rule.recovery&&o0!=null&&o0<=0&&o1!=null&&o1>0
   if(staff==null||!ok(rev!=null,earn!=null||(rule.recovery&&o0!=null&&o1!=null)))continue
   comparable++
   if(!(rule.staff==='down'?staff<0:rule.staff==='flat'?Math.abs(staff)<=rule.band:staff<=rule.band))continue
   if(!ok(rev!=null&&rev>rule.min,recovery||earn!=null&&earn>rule.min))continue
   hits.push({r,pair,staff,rev,earn,sph:r.values[sph],oph:r.values[oph],cap:r.market?.cap??null})
 }
 return {hits,dated,comparable,aligned}
}
type Result=ReturnType<typeof screen>
type Hit=Result['hits'][number]
export type StaffOrder='staff'|'rev'|'earn'|'sph'|'oph'|'cap'
function save(rows:Hit[],years:number){
 const header='ticker,years,period_start,period_end,currency,staff_start,staff_end,sales_start,sales_end,op_start,op_end,sales_tag_changed,staff_pct,sales_pct,op_pct,sales_per_head_pct,op_per_head_pct'
 const lines=rows.map(({r,pair,staff,rev,earn,sph,oph})=>[r.ticker,years,formatDay(pair[0]),formatDay(pair[1]),...pair.slice(2),staff,rev,earn,sph,oph].join(','))
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\ufeff',[header,...lines].join('\r\n')],{type:'text/csv;charset=utf-8'}))
 a.download='MarketAtlas-employees-'+years+'y.csv'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function rate(v:N,empty='—'){
 return <span className={v==null?'':v>0?'pos':v<0?'neg':''}>{v==null?empty:growth(v)}</span>
}
function change(before:N,after:N,currency:string){
 if(before==null||after==null)return '比較値なし'
 return num(before/1e6,3)+' → '+num(after/1e6,3)+' 百万 '+currency
}
export function sortedHits(hits:Hit[],sort:StaffOrder){
 return [...hits].sort((a,b)=>{
   const x=a[sort],y=b[sort]
   if(x==null||y==null)return Number(x==null)-Number(y==null)
   return (sort==='staff'?x-y:y-x)||a.r.ticker.localeCompare(b.r.ticker)
 })
}
type Props={
 sort:StaffOrder,order:(k:StaffOrder)=>void,result:Result,total:number,rule:Rule,setRule:(rule:Rule)=>void,focus:string,active:string,
 pick:(row:Row)=>void,hover:(id:string|null)=>void,applyAxes:()=>void,collapse:()=>void,clear:()=>void
}
export default function Productivity({sort,order,result,total,rule,setRule,focus,active,pick,hover,applyAxes,collapse,clear}:Props){
 const {hits,dated,aligned,comparable}=result
 const [page,next]=useState(0)
 const [details,more]=useState(true)
 const size=5
 const rows=useMemo(()=>sortedHits(hits,sort),[hits,sort])
 const last=Math.max(0,Math.ceil(rows.length/size)-1),now=Math.min(page,last)
 useEffect(()=>{
   const i=rows.findIndex(h=>h.r.id===active)
   next(i<0?0:Math.floor(i/size))
 },[active,rows])
 function edit(changes:Partial<Rule>){
   const updated={...rule,...changes}
   if(updated.min>0||updated.profit==='sales')updated.recovery=false
   next(0);setRule(updated)
 }
 return <section className="prod panel" aria-label="従業員と業績の抽出">
  <header>
    <UsersRound size={17}/><h2>人員と業績</h2>
    <div className="pr-count" aria-live="polite"><b>{num(rows.length)}</b> 銘柄が該当</div>
    <small>比較可能 {num(comparable)} / 対象 {num(total)}</small>
    <div className="spacer"/>
    <button className="secondary" onClick={applyAxes}><ChartScatter size={15}/>比較軸をグラフに反映</button>
    <button className="secondary" onClick={()=>save(rows,rule.years)} disabled={!rows.length}><Download size={14}/>抽出CSV</button>
    <button className="text-action" onClick={clear}>条件を解除</button>
    <button className="icon-action" title="抽出を保って折りたたむ" aria-label="抽出を保って折りたたむ" onClick={collapse}><X size={17}/></button>
  </header>
  <div className="pr-controls">
   <div><span>比較期間</span><div className="cp-switch" role="group" aria-label="比較期間">
    {[1,3,5].map(n=><button key={n} aria-pressed={n===rule.years} onClick={()=>edit({years:n})}>{n}年</button>)}
   </div></div>
   <label>従業員数<select aria-label="従業員数の条件" value={rule.staff} onChange={e=>edit({staff:e.target.value as Rule['staff']})}>
    {Object.entries(staffModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select></label>
   <label>横ばい幅<select aria-label="横ばい幅" value={rule.band} disabled={rule.staff==='down'} onChange={e=>edit({band:+e.target.value})}>
    {[0,.5,1,2,3,5,10].map(n=><option key={n} value={n}>{n===0?'0%':'±'+n+'%'}</option>)}
   </select></label>
   <label>通期業績<select aria-label="通期業績の条件" value={rule.profit} onChange={e=>edit({profit:e.target.value as Rule['profit']})}>
    {Object.entries(profitModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </select></label>
   <label>累計伸び率<select aria-label="累計伸び率" value={rule.min} onChange={e=>edit({min:+e.target.value})}>
    {[0,3,5,10,15,20,30,50,100].map(n=><option key={n} value={n}>{n}% 超</option>)}
   </select></label>
   <label className="pr-check" title="伸び率が0%超のとき、営業損益が0以下から正に転じた銘柄も営業増益と判定">
     <input type="checkbox" disabled={rule.min>0||rule.profit==='sales'} checked={rule.recovery} onChange={e=>edit({recovery:e.target.checked})}/>営業黒字転換も含む
   </label>
  </div>
  <div className="pr-sub">
   <span>人数の履歴あり <b>{num(dated)}</b>　両期末に人数あり <b>{num(aligned)}</b></span>
   <span>2025-06-14以降の直近通期と{rule.years}年前を比較。伸び率は基準値が正で売上タグ変更分を除く。{rule.staff==='down'?'減少は0%未満。':''}</span>
   <button className="text-action" onClick={()=>more(!details)} aria-expanded={details}>候補一覧{details?<ChevronUp/>:<ChevronDown/>}</button>
  </div>
  {details&&(rows.length?<><div className="pr-scroll">
    <table><thead><tr>{['銘柄','比較した期末日','従業員数（人）','人員増減','増収率','営業増益率','売上 / 人 増減','営業利益 / 人 増減'].map(text=><th key={text}>{text}</th>)}</tr></thead>
    <tbody>{rows.slice(now*size,(now+1)*size).map(({r,pair,staff,rev,earn,sph,oph})=>{
      const [from,to,unit,before,after,s0,s1,o0,o1]=pair
      const note=o0==null||o1==null?'—':o0<=0&&o1>0?'黒字転換':o0<0&&o1>o0?'赤字縮小':o0<=0?'基準期≤0':'—'
      return <tr key={r.id} className={focus===r.id?'selected':''} data-symbol={r.ticker} onClick={()=>pick(r)} onPointerEnter={()=>hover(r.id)} onPointerLeave={()=>hover(null)}>
       <td><button title={r.name} aria-label={r.ticker+' の推移を開く'}>{r.ticker}<ArrowUpRight size={13}/></button><span>{r.groups.sector}</span></td>
       <td>{formatDay(from)} → {formatDay(to)}</td><td>{num(before)} → {num(after)}</td>
       <td className="pr-staff">{Math.abs(staff)>=50&&<span className="warn" title="人数が50%以上変動。買収・売却・集計範囲の変更や原資料を確認してください">要確認　</span>}{growth(staff)}</td><td title={change(s0,s1,unit)}>{rate(rev,pair[9]?'売上タグ変更':'—')}</td>
       <td title={change(o0,o1,unit)}>{rate(earn,note)}</td><td>{rate(sph)}</td><td>{rate(oph)}</td>
      </tr>
    })}</tbody></table>
   </div>
   <div className="pr-bottom">
    <small>銘柄を選ぶと推移を重ねて表示。人員急変時は買収・売却や集計範囲を要確認。</small>
    <div className="spacer"/>
    <select aria-label="候補の並べ替え" value={sort} onChange={e=>{next(0);order(e.target.value as StaffOrder)}}>
     {Object.entries({cap:'時価総額順',staff:'人員減少率順',rev:'増収率順',earn:'営業増益率順',sph:'1人当たり増収率順',oph:'1人当たり営業増益率順'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
    <button aria-label="前の候補ページ" disabled={!now} onClick={()=>next(now-1)}><ChevronLeft size={16}/></button>
    <span>{now*size+1}–{Math.min((now+1)*size,rows.length)} / {num(rows.length)}</span>
    <button aria-label="次の候補ページ" disabled={now>=last} onClick={()=>next(now+1)}><ChevronRight size={16}/></button>
   </div></>:<p className="pr-none">該当銘柄がありません。期間や増減条件、ほかの絞り込みを確認してください。</p>)}
 </section>
}
