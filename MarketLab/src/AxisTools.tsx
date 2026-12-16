import {useState} from 'react'
import {createPortal} from 'react-dom'
import {Check,ChevronDown,Plus,Search,X} from 'lucide-react'
import {num,type Axis,type Universe} from './model'
import {Modal} from './Panels'

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().trim()
type ChoicesProps={u:Universe,selected:string[],pick:(k:string)=>void,edit?:boolean}
function Choices({u,selected,pick,edit=false}:ChoicesProps){
 const [q,query]=useState(''),[category,choose]=useState('')
 const groups=Array.from(new Set(u.axes.map(a=>a.group).filter((g):g is string=>!!g)))
 const keywords=normalize(q).split(/\s+/)
 const items=u.axes.filter(a=>{
   if(edit&&selected.includes(a.key)||category&&a.group!==category)return false
   const name=normalize([a.label,a.key,a.group,a.unit,a.method,a.source].join(' '))
   return keywords.every(word=>name.includes(word))
 })
 const full=edit&&selected.length>=7
 return <>
 <div className="axis-filter">
   <label><Search size={14}/><input type="search" aria-label="軸を検索" placeholder="指標名・ID・計算方法" value={q} onChange={e=>query(e.target.value)}/></label>
   {groups.length>0&&<select aria-label="指標の分類" value={category} onChange={e=>choose(e.target.value)}>
     <option value="">全分類</option>{groups.map(g=><option key={g}>{g}</option>)}
   </select>}
 </div>
 <div className="axis-matches flexline"><small>{full?'追加するには上の軸を外してください':'対象全体の有効値数'}</small><small>{items.length} 指標</small></div>
 <div className="axis-results" key={q+category}>
   {items.map(a=>{
     const n=u.stats.get(a.key)?.v.length??0
     return <button key={a.key} type="button" disabled={full||!n} title={[a.key,a.unit,a.method,a.source].filter(Boolean).join(' · ')}
      aria-pressed={selected.includes(a.key)} onClick={()=>pick(a.key)}>
       <div><span>{a.label}{a.log?'（対数）':''}</span><small>{a.group&&a.group+' · '}{num(n)} 件</small></div>
       {edit?<Plus size={15}/>:selected.includes(a.key)&&<Check size={15}/>}
     </button>
   })}
   {items.length===0&&<p>{u.axes.length===selected.length&&edit?'すべての指標を選択中です':'一致する指標がありません'}</p>}
 </div>
 </>
}

export function AxisPicker({u,current,title,pick,ranked=false}:{u:Universe,current:Axis,title:string,pick:(k:string)=>void,ranked?:boolean}){
 const [open,toggle]=useState(false)
 return <div className="axis-picker">{title.endsWith('軸')&&title[0]}
   <button className="secondary" aria-haspopup="dialog" aria-label={title} title={current.label+(current.method?' · '+current.method:'')} onClick={()=>toggle(true)}>
     <span className="truncate">{current.label}{current.log&&!ranked?'（対数）':''}</span><ChevronDown size={13}/>
   </button>
   {open&&createPortal(<Modal close={()=>toggle(false)} title={title+'を選択'}>
     <Choices u={u} selected={[current.key]} pick={k=>{pick(k);toggle(false)}}/>
     <p>表示する軸を替えても絞り込みは残ります。設定済みの条件は画面上部で確認・解除できます。</p>
   </Modal>,document.body)}
 </div>
}

export function AxisEditor({u,axes,change,close}:{u:Universe,axes:string[],change:(keys:string[])=>void,close:()=>void}){
 return <Modal close={close} title="比較軸を編集">
   <p>平行座標と一覧に 2〜7 指標を並べられます。変更後も絞り込みは残ります。</p>
   {u.presets.length>0&&<div className="axis-presets">{u.presets.map(p=><button key={p.name} className={'secondary '+(axes.join()===p.keys.join()?'active':'')} onClick={()=>change(p.keys)}>{p.name}</button>)}</div>}
   <div className="axis-active">{axes.map((k,i)=><div className="flexline" key={k}><div><small>{i+1}</small> {u.map.get(k)?.label}</div><div className="toolbar">
    {i>0&&<button className="text-action" onClick={()=>{const next=axes.slice();next.splice(i,1);next.splice(i-1,0,k);change(next)}}>前へ</button>}
    <button className="icon-action" title="比較軸から外す" disabled={axes.length<=2} onClick={()=>change(axes.filter(a=>a!==k))}><X size={15}/></button>
   </div></div>)}</div>
   <Choices u={u} selected={axes} pick={k=>change([...axes,k])} edit/>
   <div className="axis-done flexline"><button className="clear" onClick={()=>change(u.defaults)}>初期配置に戻す</button><button className="primary" onClick={close}>完了</button></div>
 </Modal>
}
