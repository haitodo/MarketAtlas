import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Check,ChevronDown,ChevronLeft,ChevronRight,List,Search} from 'lucide-react'
import {num,type Row} from './model'
import {Modal} from './Panels'
import './stockNavigator.css'

type Props={rows:Row[],focus:Row,pick:(r:Row)=>void}
export function searchRows(rows:Row[],query:string){
  const q=query.normalize('NFKC').trim().toLowerCase()
  return q?rows.filter(r=>r.search.includes(q)):rows
}
export function adjacent(rows:Row[],focus:Row,step:number){
  const i=rows.indexOf(focus)
  return rows[(i<0?(step>0?0:rows.length-1):i+step+rows.length)%rows.length]
}

function Picker({rows,focus,pick,dcf,close}:Props&{dcf?:Set<string>|null,close:()=>void}){
  const [query,setQuery]=useState('')
  const results=useMemo(()=>{
    const matches=searchRows(rows,query)
    const exact=matches.find(r=>r.ticker===query.normalize('NFKC').trim().toUpperCase())
    return exact?[exact,...matches.filter(r=>r!==exact)]:matches
  },[rows,query])
  const [index,move]=useState(Math.max(0,rows.indexOf(focus)))
  const cursor=Math.min(index,results.length-1)
  const size=80,start=Math.max(0,Math.floor(cursor/size)*size)
  const body=useRef<HTMLDivElement>(null)
  const search=useRef<HTMLInputElement>(null)
  useEffect(()=>{search.current?.focus()},[])
  useEffect(()=>{
    body.current?.querySelector<HTMLElement>('.cursor')?.scrollIntoView({block:'nearest'})
  },[results,cursor])
  function choose(r:Row){pick(r);close()}
  return <Modal title="一覧から銘柄を選択" close={close}>
    <div className="stock-picker" onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault()
        search.current?.focus({preventScroll:true})
        move(Math.max(0,Math.min(results.length-1,cursor+(e.key==='ArrowDown'?1:-1))))
      }else if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&results[cursor]){
        e.preventDefault()
        choose(results[cursor])
      }
    }}>
      <label><Search size={16}/><input ref={search} type="search" aria-label="切り替える銘柄を検索" placeholder="コード・企業名で検索（一覧の条件は変わりません）"
        value={query} onChange={e=>{setQuery(e.target.value);move(0)}}/></label>
      <div className="stock-picker-meta">
        <span>{num(results.length)} 銘柄　↑ ↓ で移動 · Enter で選択</span>
        {results.length>size&&<div className="pagination">
          <button aria-label="選択一覧の前ページ" disabled={!start} onClick={()=>move(start-size)}><ChevronLeft/></button>
          {start/size+1} / {Math.ceil(results.length/size)}
          <button aria-label="選択一覧の次ページ" disabled={start+size>=results.length} onClick={()=>move(start+size)}><ChevronRight/></button>
        </div>}
      </div>
      <div ref={body} className="stock-options">
        {results.slice(start,start+size).map((r,i)=>
          <button key={r.id} aria-pressed={r===focus} className={start+i===cursor?'cursor':''}
            onFocus={()=>move(start+i)} onClick={()=>choose(r)}>
            <small>{r===focus?<Check size={15}/>:num(start+i+1)}</small>
            <b>{r.ticker}</b><span className="truncate" title={r.name}>{r.name}</span>
            {dcf?.has(r.id)&&<small className="stock-dcf">逆DCF基礎あり</small>}
          </button>)}
        {!results.length&&<p className="empty">この一覧に一致する銘柄がありません</p>}
      </div>
    </div>
  </Modal>
}

export default function StockNavigator({rows,focus,pick,dcf,filtered}:Props&{dcf?:Set<string>|null,filtered:boolean}){
  const [open,toggle]=useState(false)
  const i=rows.indexOf(focus)
  const disabled=!rows.length||rows.length===1&&i===0
  return <div className="stock-nav" role="group" aria-label="一覧内で銘柄切り替え">
    <button aria-label="一覧の前の銘柄" title="前の銘柄（K）" disabled={disabled} onClick={()=>pick(adjacent(rows,focus,-1))}><ChevronLeft/></button>
    <button className="stock-choose" aria-haspopup="dialog" aria-label="一覧から銘柄を選択" disabled={!rows.length} onClick={()=>toggle(true)}
      title={rows.length?'一覧から選択 · Kで前へ / Jで次へ':'該当なし · 絞り込み条件を変更してください'}>
      <List/><span>{filtered?'絞り込み一覧':'一覧'}</span>
      <b>{rows.length?focus.ticker:'該当なし'}</b>
      {rows.length>0&&<small className={i<0?'warn':''}>{i<0?'一覧外':num(i+1)+' / '+num(rows.length)}</small>}
      <ChevronDown/>
    </button>
    <button aria-label="一覧の次の銘柄" title="次の銘柄（J）" disabled={disabled} onClick={()=>pick(adjacent(rows,focus,1))}><ChevronRight/></button>
    {open&&<Picker {...{rows,focus,pick,dcf}} close={()=>toggle(false)}/>}
  </div>
}

// Keep the selected symbol visible without mounting thousands of buttons.
export function TickerStrip({rows,focus,pick}:Props){
  const rail=useRef<HTMLDivElement>(null)
  const [size,resize]=useState(12)
  const [page,setPage]=useState(0)
  const i=rows.indexOf(focus)
  useLayoutEffect(()=>{
    const el=rail.current
    if(!el)return
    const observer=new ResizeObserver(([entry])=>{
      const unit=parseFloat(getComputedStyle(el).fontSize)
      resize(Math.max(1,Math.floor((entry.contentRect.width/unit-4.5)/5)))
    })
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>setPage(Math.max(0,Math.floor(i/size))),[size,i,rows])
  const last=Math.max(0,Math.ceil(rows.length/size)-1)
  const start=Math.min(page,last)*size
  return <div className="ticker-strip" aria-label="絞り込んだ銘柄" role="group" ref={rail}>
    {last>0&&<button aria-label="前の銘柄を表示" disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft/></button>}
    {rows.slice(start,start+size).map((r,n)=><button key={r.id} aria-pressed={r===focus} aria-label={r.ticker+' に切り替え'}
      title={(start+n+1)+' / '+rows.length+'　'+r.name} onClick={()=>pick(r)}><span className="truncate">{r.ticker}</span></button>)}
    {last>0&&<button aria-label="次の銘柄を表示" disabled={page>=last} onClick={()=>setPage(page+1)}><ChevronRight/></button>}
  </div>
}
