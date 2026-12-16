import {useEffect,useMemo,useRef,useState} from 'react'
import {scaleLinear,scaleSymlog} from 'd3'
import {num} from './model'
import type {Point} from './growthModel'

export const relative=(n:number)=>n>=0?'#ffb776':'#60dbc6'
export const growthRate=(v:number|null|undefined)=>v==null?'—':num(v,1)+'%'
export const difference=(v:number|null|undefined)=>v==null?'—':(v>=.05?'+':'')+num(Math.abs(v)<.05?0:v,1)+'pt'
type XY={x:number,y:number}
type Marker=XY&{e:Point,r:number}
const axes=(values:number[],span:[number,number],linear:boolean,font:number)=>{
  const lo=Math.min(0,...values),hi=Math.max(10,...values)
  const scale=(linear?scaleLinear():scaleSymlog().constant(18)).domain([lo,hi]).range(span)
  const ticks=linear?scale.ticks(8):
    [-100,-50,-30,-20,-10,-5,0,5,10,15,20,30,40,50,75,100,150,200,300,500,1000,2000,5000,10000,50000,100000]
  const kept:number[]=[]
  for(const t of ticks)if(t>=lo&&t<=hi&&(!kept.length||Math.abs(scale(t)-scale(kept.at(-1)!))>font))kept.push(t)
  return {lo,hi,scale,ticks:kept}
}

export default function GrowthPlot({rows,focus,label,linear,pick,brush}:{
  rows:Point[],focus:string,label:string,linear:boolean,pick:(e:Point)=>void,brush:(ids:Set<string>)=>void
}){
  const ref=useRef<HTMLDivElement>(null)
  const [size,resize]=useState({w:720,h:400,em:13})
  const [hover,over]=useState<Marker|null>(null)
  const [drag,box]=useState<[XY,XY]|null>(null)
  useEffect(()=>{
    const node=ref.current!
    const observer=new ResizeObserver(([e])=>resize({w:e.contentRect.width,h:e.contentRect.height,em:parseFloat(getComputedStyle(node).fontSize)}))
    observer.observe(node)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{over(null);box(null)},[rows,linear])
  const {w,h,em}=size
  const {markers,x,y,left,right,top,bottom}=useMemo(()=>{
    const left=4.1*em,right=w-2.2*em,top=1.6*em,bottom=h-2.4*em
    const x=axes(rows.map(e=>e.benchmark),[left,right],linear,em*3.7)
    const y=axes(rows.map(e=>e.required),[bottom,top],linear,em*1.9)
    const markers=rows.map(e=>({e,x:x.scale(e.benchmark),y:y.scale(e.required),
      r:em*(.23+.082*Math.max(0,Math.log10((e.cap??0)/1e8)))})).sort((a,b)=>b.r-a.r)
    return {markers,x,y,left,right,top,bottom}
  },[rows,w,h,em,linear])
  const active=markers.find(m=>m.e.id===focus)
  const xy=(e:React.PointerEvent<SVGSVGElement>)=>{
    const r=e.currentTarget.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  const bounds=(a:XY,b:XY)=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)})
  const nearest=(p:XY)=>{
    let match:Marker|null=null,d=1.1*em
    for(const m of markers){
      const dist=Math.hypot(m.x-p.x,m.y-p.y)
      if(dist<d){d=dist;match=m}
    }
    return match
  }
  const floor=Math.max(x.lo,y.lo),ceil=Math.min(x.hi,y.hi)
  const ticks=(v:number)=>Math.abs(v)>=1000?num(v/1000,1)+'k%':num(v,1)+'%'
  const highlight=hover??active
  return <div ref={ref} className="gx-plot">
    {rows.length>0?<svg width={w} height={h} role="img" aria-label={label+'と逆DCFの必要成長率の散布図'}
      onPointerDown={e=>{
        if(e.button!==0)return
        e.currentTarget.setPointerCapture(e.pointerId)
        const p=xy(e);box([p,p]);over(null)
      }} onPointerMove={e=>drag?box([drag[0],xy(e)]):over(nearest(xy(e)))}
      onPointerUp={e=>{
        if(!drag)return
        const end=xy(e),rect=bounds(drag[0],end)
        box(null)
        if(rect.width>5&&rect.height>5){
          const ids=new Set(markers.filter(m=>m.x>=rect.x&&m.x<=rect.x+rect.width&&m.y>=rect.y&&m.y<=rect.y+rect.height).map(m=>m.e.id))
          if(ids.size)brush(ids)
        }else{
          const hit=nearest(end)
          if(hit)pick(hit.e)
        }
      }} onPointerLeave={()=>over(null)} onPointerCancel={()=>box(null)}>
      {y.ticks.map(v=><g key={v}>
        <line x1={left} x2={right} y1={y.scale(v)} y2={y.scale(v)} stroke={v?'#233848':'#536b80'}/>
        <text x={left-.65*em} y={y.scale(v)} dy=".32em" textAnchor="end">{ticks(v)}</text>
      </g>)}
      {x.ticks.map(v=><g key={v}>
        <line y1={top} y2={bottom} x1={x.scale(v)} x2={x.scale(v)} stroke={v?'#203344':'#536b80'}/>
        <text x={x.scale(v)} y={bottom+1.62*em} textAnchor="middle">{ticks(v)}</text>
      </g>)}
      <line x1={x.scale(floor)} x2={x.scale(ceil)} y1={y.scale(floor)} y2={y.scale(ceil)}
        stroke="#c1cfe0" strokeDasharray="6 4" strokeWidth="1.4"/>
      {markers.map(m=><circle key={m.e.id} r={m.r} cx={m.x} cy={m.y}
        fill={relative(m.e.gap)} fillOpacity={.69} stroke="#0d1822" strokeWidth={.5}/>)}
      {active&&<g><circle cx={active.x} cy={active.y} r={active.r+4} stroke="#f4faff" fill="none" strokeWidth="2"/>
        <text className="gx-label" textAnchor={active.x>w*.84?'end':'start'} x={active.x+(active.x>w*.84?-1:1)*(active.r+9)} y={active.y+4}>{active.e.ticker}</text></g>}
      {hover&&<circle cx={hover.x} cy={hover.y} r={hover.r+3} stroke="#fff" fill="none" strokeWidth="2"/>}
      {drag&&<rect {...bounds(...drag)} fill="#56ddc02b" stroke="#56ddc0" strokeWidth="1.5"/>}
    </svg>:<div className="gx-empty">比較可能な銘柄がありません。絞り込みや比較基準を確認してください。</div>}
    {hover&&<div className="gx-tip" style={{left:Math.max(0,Math.min(w-em*18,hover.x+(hover.x<w*.6?16:-em*18))),top:Math.max(0,Math.min(h-9*em,hover.y-4*em))}}>
      <b>{hover.e.ticker}　{hover.e.sector}</b>
      <div className="truncate">{hover.e.row.name}</div>
      必要 {growthRate(hover.e.required)}　基準 {growthRate(hover.e.benchmark)}<br/>
      <strong style={{color:relative(hover.e.gap)}}>差 {difference(hover.e.gap)}</strong>
      <br/>過去3年 {growthRate(hover.e.past)}　予想2年 {growthRate(hover.e.two)}
    </div>}
    {highlight&&<span className="gx-coordinate">{highlight.e.ticker}　{growthRate(highlight.e.benchmark)} → {growthRate(highlight.e.required)}　<b style={{color:relative(highlight.e.gap)}}>{difference(highlight.e.gap)}</b></span>}
  </div>
}
