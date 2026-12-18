import {memo,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowDown,ArrowUp,ArrowUpDown,ChevronLeft,ChevronRight,Columns3,Download,SlidersHorizontal} from 'lucide-react'
import {AxisEditor} from './AxisTools'
import {Pin,persist,storedMetrics,type StockOrder} from './Panels'
import {download,fmt,num,supplementLabel,type Axis,type Row,type Universe} from './model'
import {payoutKeys} from './payoutModel'

type Props={
 rows:Row[],u:Universe,active:string,pick:(r:Row)=>void,axes:Axis[],expand:boolean,edit:()=>void,
 sort:StockOrder,setSort:(s:StockOrder)=>void,follow:boolean,query:string,setQuery:(s:string)=>void
}

// Null follows the current comparison, including the payout columns that fit.
// A saved selection is shared by the overview, full list and bookmarks in this scope.
function loadColumns(u:Universe,key:string){
 const keys=storedMetrics(u,key)
 return keys.length?keys:null
}

function revealSelection(el:HTMLDivElement){
 const tr=el.querySelector<HTMLElement>('tr.selected')
 if(!tr){el.scrollTop=0;return}
 const {top}=el.getBoundingClientRect(),row=tr.getBoundingClientRect()
 const start=top+(el.querySelector('thead')?.offsetHeight??0),end=top+el.clientHeight
 if(row.top<start)el.scrollTop+=row.top-start
 else if(row.bottom>end)el.scrollTop+=row.bottom-end
}

// Hovering a graph should not reformat every cell of a wide table.
export const StockTable=memo(function StockTable({rows:items,u,active,pick,axes,expand,edit,sort,setSort,follow,query:q,setQuery:Q}:Props){
 const storageKey='tableColumns.'+u.scope
 const [custom,setCustom]=useState(()=>loadColumns(u,storageKey))
 const [editing,setEditing]=useState(false)
 const [payoutCount,setPayoutCount]=useState(0)
 const saveColumns=(keys:string[]|null)=>{
   setCustom(keys)
   persist(storageKey,keys)
 }
 const [page,P]=useState(0),size=expand?(follow?80:40):(follow?20:15)
 const [k,dir]=sort
 const max=Math.max(0,Math.ceil(items.length/size)-1),p=Math.min(page,max)
 const wrap=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{
   const index=items.findIndex(r=>r.id===active)
   P(index<0?0:Math.floor(index/size))
 },[items,active,size])
 useLayoutEffect(()=>{
   if(wrap.current)revealSelection(wrap.current)
 },[items,follow,p,active])
 useEffect(()=>{
   if(!follow)return
   const el=wrap.current!
   const observer=new ResizeObserver(([entry])=>{
     const width=entry.contentRect.width
     setPayoutCount(width>=1450?4:width>=1160?2:0)
     revealSelection(el)
   })
   observer.observe(el)
   return ()=>observer.disconnect()
 },[follow])
 const automatic=useMemo(()=>{
   const keys=axes.map(a=>a.key)
   const extra=payoutKeys.slice(0,4).filter(key=>u.map.get(key)?.count&&!keys.includes(key))
   return follow?[...keys,...extra.slice(0,payoutCount)]:keys
 },[axes,u,follow,payoutCount])
 const columns=(custom??automatic).map(key=>u.map.get(key)!)
 const th=(key:string,text:string)=><th key={key} data-key={key} title={u.map.get(key)?.method}
   aria-sort={k!==key?'none':dir<0?'descending':'ascending'}>
   <button onClick={()=>{P(0);setSort([key,k===key?-dir:-1])}}>
     {text}{k===key?(dir<0?<ArrowDown/>:<ArrowUp/>):<ArrowUpDown/>}
   </button>
 </th>
 const pages=<div className="pagination">
   <button aria-label="前ページ" disabled={p<=0} onClick={()=>P(p-1)}><ChevronLeft size={16}/></button>
   {p+1} / {max+1}
   <button aria-label="次ページ" disabled={p>=max} onClick={()=>P(p+1)}><ChevronRight size={16}/></button>
 </div>
 return <section className="panel table-part">
   <div className="panel-bar">
     <h2>銘柄一覧 <small>{num(items.length)}</small></h2>
     <div className="toolbar">
       {follow&&pages}
       <input aria-label="一覧を検索" className="table-search" value={q} placeholder="一覧内を検索" onChange={e=>{Q(e.target.value);P(0)}}/>
       {expand&&<button className="secondary" onClick={edit}><SlidersHorizontal size={13}/>軸を編集</button>}
       <button className={'secondary '+(custom?'active':'')} aria-haspopup="dialog"
         title={custom?'一覧専用の列を使用中':'比較軸に連動中'} onClick={()=>setEditing(true)}><Columns3 size={14}/>列を編集</button>
       <button className="secondary" onClick={()=>download(items,u.axes,u.scope)} disabled={!items.length}
         title="絞り込んだ銘柄の全指標を元の単位で保存"><Download size={14}/>CSV</button>
     </div>
   </div>
   <div className="table-wrap" ref={wrap}><table>
     <thead><tr><th></th>{th('ticker','コード')}{th('name','企業名')}{th('exchange','市場')}
       {columns.map(a=>th(a.key,a.label))}
     </tr></thead>
     <tbody>{items.slice(p*size,p*size+size).map(r=><tr key={r.id} className={r.id===active?'selected':''} onClick={()=>pick(r)}>
       <td><Pin id={r.id}/></td><td><button className="ticker">{r.ticker}</button></td>
       <td title={r.name}><div className="truncate">{r.name}</div></td><td>{r.exchange}</td>
       {columns.map(a=>{
         const note=supplementLabel(r,a.key)
         return <td key={a.key} title={note} className={a.key==='change'&&r.values.change!=null?(r.values.change>=0?'pos':'neg'):''}>
           {fmt(a,r.values[a.key])}{note&&<sup>†</sup>}
         </td>
       })}
     </tr>)}</tbody>
   </table></div>
   {!items.length&&<div className="empty">条件に一致する銘柄がありません</div>}
   {!follow&&pages}
   {editing&&<AxisEditor u={u} axes={custom??automatic} change={saveColumns} close={()=>setEditing(false)}
     columns={{linked:!custom,automatic,link:()=>saveColumns(null)}}/>}
 </section>
})
