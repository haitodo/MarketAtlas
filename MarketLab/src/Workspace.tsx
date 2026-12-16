import {useEffect,useState} from 'react'
import {stored,persist} from './Panels'
import {Expand,Shrink,Undo2,UserMinus} from 'lucide-react'
import {available,fmt,groupNames,performanceKeys,type Brush,type Group,type Row,type Universe} from './model'
import {AxisPicker} from './AxisTools'

export function useWideScreen(query='(min-width: 1500px) and (min-height: 800px)'){
 const [media]=useState(()=>matchMedia(query))
 const [wide,set]=useState(media.matches)
 useEffect(()=>{
   const resize=()=>set(media.matches)
   media.addEventListener('change',resize)
   return ()=>media.removeEventListener('change',resize)
 },[media])
 return wide
}

export function FullScreenButton(){
 const [active,set]=useState(!!document.fullscreenElement)
 const [fallback,hint]=useState(false)
 useEffect(()=>{
   const update=()=>set(!!document.fullscreenElement)
   document.addEventListener('fullscreenchange',update)
   return ()=>document.removeEventListener('fullscreenchange',update)
 },[])
 if(!document.fullscreenEnabled||fallback)return <small>全画面 F11</small>
 return <button className="source-button" title="全画面の切り替え（F11でも操作できます）"
   onClick={()=>{(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>hint(true))}}>
   {active?<Shrink size={16}/>:<Expand size={16}/>}{active?'全画面を終了':'全画面'}</button>
}

export function PanelDivider(){
 const [width,set]=useState(()=>Number(stored('companyWidth',31))||31)
 const bounded=Math.max(24,Math.min(42,width))
 useEffect(()=>{
   const root=document.querySelector<HTMLElement>('.workspace')
   root?.style.setProperty('--company-width',bounded+'vw')
   return ()=>{root?.style.removeProperty('--company-width')}
 },[bounded])
 function change(v:number){
   const n=Math.round(Math.max(24,Math.min(42,v))*10)/10
   set(n);persist('companyWidth',n)
 }
 return <div className="panel-divider" role="separator" aria-label="企業パネルの幅" aria-orientation="vertical"
   aria-valuenow={bounded} aria-valuemin={24} aria-valuemax={42} tabIndex={0}
   title="左右にドラッグして幅を変更 · ダブルクリックで初期幅"
   onPointerDown={e=>{if(!e.button)e.currentTarget.setPointerCapture(e.pointerId)}}
   onPointerMove={e=>{
     if(!e.currentTarget.hasPointerCapture(e.pointerId))return
     const b=e.currentTarget.parentElement!.getBoundingClientRect()
     change(100*(b.right-e.clientX-e.currentTarget.offsetWidth/2)/window.innerWidth)
   }}
   onDoubleClick={()=>change(31)}
   onKeyDown={e=>{
     if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();change(bounded+(e.key==='ArrowLeft'?1:-1))}
     if(e.key==='Home')change(31)
   }}/>
}

type Props={
 u:Universe,r:Row,group:Group,onlyGroup:()=>void,inside:boolean,
 exclude:()=>void,undo:()=>void,last?:string,period?:string|null,
 brushes:Brush,brush:(k:string,v:[number,number]|null)=>void
}
export function CompanyFilters({u,r,group,onlyGroup,inside,exclude,undo,last,period,brushes,brush}:Props){
 const [keys,change]=useState(()=>[...new Set([...performanceKeys,...u.defaults])]
   .filter(k=>u.stats.get(k)?.v.length).slice(0,3))
 const date=u.scope==='seed'?r.seed?.financial_period_month:period
 return <div className="company-filters">
   <div className="candidate-actions">
    <button className="secondary" onClick={onlyGroup} title={groupNames[group]+'を「'+r.groups[group]+'」だけに変更'}>
      同じ{groupNames[group]}に限定</button>
    <button className="secondary" disabled={!inside} onClick={exclude}><UserMinus size={14}/>候補から外す</button>
    {last&&<button className="text-action" onClick={undo}><Undo2 size={13}/>{last} を戻す</button>}
   </div>
   <div className="flexline"><h3>{r.ticker} の値で絞り込む</h3><small>{u.scope==='sbi'?'市況・取引指標':(u.scope==='seed'?'旧調査':'財務基準月')+' '+(date||'—')} · 指標は変更可</small></div>
   <div className="benchmarks">
    {keys.map((k,i)=>{
     const axis=u.map.get(k)!,v=r.values[k],range=brushes[k],values=u.stats.get(k)!.v
     const valid=available(axis,v)
     const edge=(lower:boolean)=>{
       const label=lower?'以上':'以下'
       const pressed=valid&&range?.[lower?0:1]===v
       return <button disabled={!valid} aria-label={axis.label+'を'+r.ticker+label} aria-pressed={!!pressed}
         title={valid?axis.label+' '+fmt(axis,v)+label+'（丸め前の値で判定）':'有効な値がありません'}
         onClick={()=>{
           if(!valid)return
           const [lo,hi]=range||[values[0],values.at(-1)!]
           const next:[number,number]=lower?
             [pressed?values[0]:v,hi<v?values.at(-1)!:hi]:
             [lo>v?values[0]:lo,pressed?values.at(-1)!:v]
           brush(k,pressed&&next[0]<=values[0]&&next[1]>=values.at(-1)!?null:next)
         }}>{label}</button>
     }
     return <div key={i} className={range?'filtered':''}>
       <AxisPicker ranked u={u} current={axis} title={'基準指標 '+(i+1)} pick={next=>change(keys.map((old,j)=>j===i?next:old===next?k:old))}/>
       <div className="threshold"><b title={String(v??'未収録')}>{fmt(axis,v)}</b>{edge(true)}{edge(false)}</div>
     </div>
    })}
   </div>
 </div>
}
