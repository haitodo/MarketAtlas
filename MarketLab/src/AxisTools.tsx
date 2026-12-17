import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowDown,ArrowUp,Check,ChevronDown,Plus,Search,X} from 'lucide-react'
import {MAX_COMPARISON_AXES,num,type Axis,type Universe} from './model'
import {Modal} from './Panels'

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().trim()
type ChoicesProps={u:Universe,selected:string[],pick:(k:string)=>void,edit?:'axes'|'columns'}
function Choices({u,selected,pick,edit}:ChoicesProps){
 const [q,query]=useState(''),[category,choose]=useState('')
 const groups=Array.from(new Set(u.axes.map(a=>a.group).filter((g):g is string=>!!g)))
 const keywords=normalize(q).split(/\s+/)
 const items=u.axes.filter(a=>{
   if(edit&&selected.includes(a.key)||category&&a.group!==category)return false
   const name=normalize([a.label,a.key,a.group,a.unit,a.method,a.source].join(' '))
   return keywords.every(word=>name.includes(word))
 })
 if(q.trim()){
   const term=normalize(q)
   const priority=(a:Axis)=>normalize(a.label)===term||a.key===term?0:normalize(a.label).includes(term)?1:2
   items.sort((a,b)=>priority(a)-priority(b))
 }
 const full=edit==='axes'&&selected.length>=MAX_COMPARISON_AXES
 return <>
 <div className="axis-filter">
   <label><Search size={14}/><input type="search" aria-label={edit==='columns'?'列を検索':'軸を検索'} placeholder="指標名・ID・計算方法" value={q} onChange={e=>query(e.target.value)}/></label>
   {groups.length>0&&<select aria-label="指標の分類" value={category} onChange={e=>choose(e.target.value)}>
     <option value="">全分類</option>{groups.map(g=><option key={g}>{g}</option>)}
   </select>}
 </div>
 <div className="axis-matches flexline"><small>{full?'追加するには選択中の軸を外してください':'対象全体の有効値数'}</small><small>{items.length} 指標</small></div>
 <div className="axis-results" key={q+category}>
   {items.map(a=>{
     const n=u.stats.get(a.key)?.v.length??0
     return <button key={a.key} type="button" disabled={full||!n} title={[a.key,a.unit,a.method,a.source].filter(Boolean).join(' · ')}
      aria-pressed={selected.includes(a.key)} onClick={()=>pick(a.key)}>
       <div><span>{a.label}{a.log&&edit!=='columns'?'（対数）':''}</span><small>{a.group&&a.group+' · '}{num(n)} 件</small></div>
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

type EditorProps={
 u:Universe,axes:string[],change:(keys:string[])=>void,close:()=>void,
 columns?:{linked:boolean,automatic:string[],link:()=>void}
}
export function AxisEditor({u,axes,change,close,columns}:EditorProps){
 const [keys,setKeys]=useState(axes)
 const [linked,setLinked]=useState(!!columns?.linked)
 const [presetName,setPreset]=useState('')
 const preset=u.presets.find(p=>p.name===presetName)
 const additions=preset?.keys.filter(k=>!keys.includes(k))??[]
 const overLimit=!columns&&keys.length+additions.length>MAX_COMPARISON_AXES
 const list=useRef<HTMLDivElement>(null)
 const reveal=useRef<number|null>(null)
 const minimum=columns?1:2
 const update=(next:string[],index=0,link=false)=>{
   reveal.current=index
   setKeys(next)
   setLinked(link)
 }
 useLayoutEffect(()=>{
   if(reveal.current!=null)list.current?.children[reveal.current]?.scrollIntoView({block:'nearest'})
   reveal.current=null
 },[keys])
 const move=(i:number,step:number)=>{
   const next=keys.slice()
   next.splice(i,1)
   next.splice(i+step,0,keys[i])
   update(next,i+step)
 }
 const apply=()=>{
   if(columns&&linked){if(!columns.linked)columns.link()}
   else change(keys)
   close()
 }
 return <Modal close={close} title={columns?'銘柄一覧の列を編集':'比較軸を編集'}>
   <div className="axis-editor">
     <div className="axis-setup flexline">
       <p>{columns?'列を変更すると比較軸との連動が外れます。列の設定は分析対象ごとに保存します。':
         `2〜${MAX_COMPARISON_AXES}軸を選べます。「完了」で軸と順序を分析対象ごとに保存します。`}</p>
       {u.presets.length>0&&<div className="toolbar">
         <select aria-label="編集用の指標セット" value={presetName} onChange={e=>setPreset(e.target.value)}>
           <option value="">指標セットを選択</option>
           {u.presets.map(p=><option key={p.name} value={p.name}>{p.name}（{p.keys.length}）</option>)}
         </select>
         <button className="secondary" disabled={!additions.length||overLimit}
           title={overLimit?`合計が${MAX_COMPARISON_AXES}軸を超えます`:'選択中の指標を残し、重複を除いて追加'}
           onClick={()=>update([...keys,...additions],keys.length)}>追加{preset&&`（${additions.length}）`}</button>
         <button className="secondary" disabled={!preset} onClick={()=>preset&&update(preset.keys)}>置き換え</button>
       </div>}
     </div>
     <div className="axis-lists">
       <div className="axis-selection">
         <div className="flexline"><h3>{columns?'表示する指標':'選択中の軸'}</h3>
           <b aria-live="polite">{columns?(linked?'比較軸に連動 · ':'')+keys.length+' 列':keys.length+' / '+MAX_COMPARISON_AXES+' 軸'}</b>
         </div>
         <div className="axis-active" ref={list}>{keys.map((k,i)=>{
           const label=u.map.get(k)!.label
           return <div className="flexline" key={k}>
             <small>{i+1}</small><span>{label}</span>
             <div className="toolbar">
               <button className="axis-move" aria-label={label+'を前へ'} title="前へ" disabled={!i} onClick={()=>move(i,-1)}><ArrowUp size={15}/></button>
               <button className="axis-move" aria-label={label+'を後ろへ'} title="後ろへ" disabled={i===keys.length-1} onClick={()=>move(i,1)}><ArrowDown size={15}/></button>
               <button className="icon-action" aria-label={label+'を外す'} title={columns?'列から外す':'比較軸から外す'} disabled={keys.length<=minimum} onClick={()=>update(keys.filter(a=>a!==k),Math.min(i,keys.length-2))}><X size={15}/></button>
             </div>
           </div>
         })}</div>
       </div>
       <div className="axis-options">
         <Choices u={u} selected={keys} pick={k=>update([...keys,k],keys.length)} edit={columns?'columns':'axes'}/>
       </div>
     </div>
     <div className="axis-done flexline">
       {columns?<button className="clear" disabled={linked} onClick={()=>update(columns.automatic,0,true)}>比較軸に連動する</button>:
         <button className="clear" onClick={()=>update(u.defaults)}>初期配置に戻す</button>}
       <div className="toolbar"><button className="secondary" onClick={close}>キャンセル</button>
         <button className="primary" onClick={apply}>完了</button></div>
     </div>
   </div>
 </Modal>
}
