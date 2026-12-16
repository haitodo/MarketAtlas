import {useState,useMemo,useRef,useLayoutEffect,useEffect} from 'react'
import {scaleLinear,scaleLog,scaleSymlog,extent,quantileSorted,range} from 'd3'
import * as echarts from 'echarts/core'
import {BarChart} from 'echarts/charts'
import {GridComponent,TooltipComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
import {available,compact,num,fmt,pos,type Axis,type Brush,type Row,type Group} from './model'
echarts.use([BarChart,GridComponent,TooltipComponent,CanvasRenderer])
type Props={
 rows:Row[],selected:Set<string>,focused:string|null,
 onHover:(id:string|null)=>void,onFocus:(id:string)=>void
}
const clamp=(n:number,x:number,y:number)=>Math.max(x,Math.min(n,y))
function prepareAxis(a:Axis,rows:Row[],r:[number,number],byRank=false){
 const v=rows.map(d=>d.values[a.key]).filter((v):v is number=>available(a,v)).sort((a,b)=>a-b)
 const [lo=0,hi=1]=extent(v)
 const unique=lo===hi,mid=quantileSorted(v,.5)??0
 if(byRank&&!unique&&v.length>1){
   const d:number[]=[],pixels:number[]=[]
   const inset=r[0]<r[1]?8:-8
   for(let i=0;i<v.length;){
     let j=i+1
     while(j<v.length&&v[j]===v[i])j++
     d.push(v[i]);pixels.push(r[0]+inset+(r[1]-r[0]-2*inset)*(i+j)/(2*v.length));i=j
   }
   const scale=scaleLinear().domain(d).range(pixels)
   const stops=Math.abs(r[0]-r[1])>300?[.05,.25,.5,.75,.95]:[.1,.5,.9]
   const ticks:number[]=[]
   for(const p of stops){
     const t=v[Math.round(p*(v.length-1))]
     if(ticks.every(x=>Math.abs(scale(x)-scale(t))>(inset>0?57:24)))ticks.push(t)
   }
   return {scale,ticks,mid,sym:false,v}
 }
 const span=(quantileSorted(v,.75)??0)-(quantileSorted(v,.25)??0)
 const sym=!a.log&&!a.bound&&span>0&&(hi-lo)>span*10
 const scale=a.log?scaleLog():sym?scaleSymlog().constant(span*.4):scaleLinear()
 const low=a.log?lo||1:lo,high=unique?low+(Math.abs(low)*.1||1):hi
 scale.domain(a.bound?[-a.bound,a.bound]:[low,high]).range(r)
 const inset=r[1]>r[0]?10:-10
 scale.domain([scale.invert(r[0]-inset),scale.invert(r[1]+inset)])
 const n=Math.max(3,Math.floor(Math.abs(r[1]-r[0])/(inset>0?92:52)))
 const ticks=a.log||sym?range(n+1).map(i=>scale.invert(r[0]+i*(r[1]-r[0])/n)):scale.ticks(n)
 const tickVals=ticks.map(t=>{
  if(!sym&&!a.log)return t
  const m=Math.pow(10,Math.floor(Math.log10(Math.abs(t)||1)))
  return Math.round(t/m)*m
 }).filter((t,i,ts)=>Number.isFinite(scale(t))&&ts.indexOf(t)===i&&scale(t)>=Math.min(...r)-2&&scale(t)<=Math.max(...r)+2)
 return {scale,ticks:tickVals,mid,sym,v}
}
type Point={x:number,y:number,r:Row,size:number}
export function Scatter({rows,selected,focused,onHover,onFocus,ax,ay,group,colors,onSelect,links,brushes,byRank}:Props&{
 byRank?:boolean
 ax:Axis,ay:Axis,group:Group,colors:Map<string,string>,onSelect:(br:Brush)=>void,links:string[],brushes:Brush
}){
 const canvas=useRef<HTMLCanvasElement>(null),host=useRef<HTMLDivElement>(null)
 const [[w,h],resize]=useState([640,320])
 const [hit,setHit]=useState<Point|null>(null)
 const [drag,setDrag]=useState<number[]|null>(null)
 const start=useRef<number[]|null>(null)
 useLayoutEffect(()=>{
    const el=host.current!
    const ob=new ResizeObserver(([e])=>{const {width,height}=e.contentRect;if(width&&height)resize([width,height])});ob.observe(el);return()=>ob.disconnect()
 },[])
 const g=useMemo(()=>{
   const font=clamp(Math.round(w/110),11,18)
   const l=w<500?54:Math.round(6.3*font),rt=w-2.8*font,top=16,b=h-2.65*font
   const x=prepareAxis(ax,rows,[l,rt],byRank),y=prepareAxis(ay,rows,[b,top],byRank)
   const pts:Point[]=[]
   for(const r of rows){
    const xx=r.values[ax.key],yy=r.values[ay.key]
    if(!available(ax,xx)||!available(ay,yy))continue
    const cap=r.values.cap??(r.values.market_cap_usd_m||0)*1e6
    const size=rows.length<400?clamp(Math.sqrt(cap/1e11)*6+3.2,4,11):clamp(Math.pow(cap/1e9,.25)*1.6+.9,1.8,10)
    pts.push({x:x.scale(xx),y:y.scale(yy),size,r})
   }
   pts.sort((a,b)=>b.size-a.size)
   return {x,y,pts,l,rt,top,b,font}
 },[rows,ax,ay,w,h,byRank])
 const {l,rt,top,b,x,y,pts,font}=g
 useLayoutEffect(()=>{
   const el=canvas.current!,ratio=Math.min(2,window.devicePixelRatio||1)
   el.width=w*ratio;el.height=h*ratio
   const ctx=el.getContext('2d')!
   ctx.scale(ratio,ratio)
   ctx.font=font+'px "Segoe UI", sans-serif';ctx.textBaseline='middle'
   const line=(a:number,b:number,c:number,d:number)=>{ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke()}
   ctx.fillStyle='#8fa3b7';ctx.strokeStyle='#243240'
   ctx.textAlign='center'
   for(const t of x.ticks){const a=x.scale(t);line(a,top,a,b);ctx.fillText(ax.format(t),a,b+1.55*font)}
   ctx.textAlign='right'
   for(const t of y.ticks){const a=y.scale(t);line(l,a,rt,a);ctx.fillText(ay.format(t),l-9,a,l-10)}
   ctx.save();ctx.beginPath();ctx.rect(l,top,rt-l,b-top);ctx.clip()
   ctx.lineWidth=1;ctx.setLineDash([4,5]);ctx.strokeStyle='#7b93a588'
   line(x.scale(x.mid),top,x.scale(x.mid),b);line(l,y.scale(y.mid),rt,y.scale(y.mid))
   ctx.setLineDash([])
   const active=selected.size<rows.length
   for(const good of active?[false,true]:[true]){
     ctx.globalAlpha=good?(rows.length>600?active?.82:.61:.85):.16
     for(const p of pts){
      if(selected.has(p.r.id)!==good)continue
      ctx.fillStyle=good?colors.get(p.r.groups[group])||pos:'#61788c'
      ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,2*Math.PI);ctx.fill()
     }
   }
   ctx.restore()
 },[g,selected,colors,group])
 const point=hit||pts.find(p=>p.r.id===focused)
 const near=pts.filter(p=>links.includes(p.r.id))
 const uv=(e:React.PointerEvent)=>{const r=host.current!.getBoundingClientRect();return [clamp(e.clientX-r.left,l,rt),clamp(e.clientY-r.top,top,b)]}
 function nearest(a:number,b:number){
   let s=Infinity,found:Point|null=null
   for(const p of pts){const d=(p.x-a)**2+(p.y-b)**2
    if(d>(p.size+5)**2)continue
     const score=d+(selected.has(p.r.id)?0:20)
     if(score<s){s=score;found=p}
   }
   return found
 }
 function brushBox(){
   if(drag)return drag
   const bx=brushes[ax.key],by=brushes[ay.key]
   if(!bx&&!by)return null
   return [bx?x.scale(bx[0]):l,by?y.scale(by[0]):b,bx?x.scale(bx[1]):rt,by?y.scale(by[1]):top].map((v,i)=>!Number.isFinite(v)?[l,b,rt,top][i]:i%2?clamp(v,top,b):clamp(v,l,rt))
 }
 const box=brushBox()
 function move(e:React.PointerEvent){
   const v=uv(e)
   if(start.current){setDrag([...start.current,...v]);return}
   const found=nearest(v[0],v[1])
   if(found!==hit){setHit(found);onHover(found?.r.id||null)}
 }
 function end(e:React.PointerEvent){
   const st=start.current;if(!st)return
   start.current=null;setDrag(null)
   const [a,b]=uv(e)
   if(Math.abs(a-st[0])<5&&Math.abs(b-st[1])<5){
     const found=nearest(a,b);if(found)onFocus(found.r.id);else onSelect({})
     return
   }
   const br:Brush={}
   if(Math.abs(a-st[0])>=5)br[ax.key]=[x.scale.invert(Math.min(st[0],a)),x.scale.invert(Math.max(st[0],a))]
   if(Math.abs(b-st[1])>=5)br[ay.key]=[y.scale.invert(Math.max(st[1],b)),y.scale.invert(Math.min(st[1],b))]
   onSelect(br)
 }
 return <div className="scatter" ref={host} onPointerMove={move}
   onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);start.current=uv(e);setHit(null);onHover(null)}}
   onPointerUp={end} onPointerLeave={()=>{setHit(null);onHover(null)}} onPointerCancel={()=>{start.current=null;setDrag(null)}}
   style={{cursor:hit?'pointer':'crosshair'}}>
   <canvas ref={canvas} role="img" aria-label={ax.label+' と '+ay.label+' の散布図 '+pts.length+'点'}/>
   <svg className="overlay" width={w} height={h}>
 {box&&<rect x={Math.min(box[0],box[2])} y={Math.min(box[1],box[3])} width={Math.abs(box[2]-box[0])} height={Math.abs(box[3]-box[1])} fill="#56d8c019" stroke={pos} strokeDasharray="4 2"/>}
    {point&&!hit&&near.map(n=><g key={n.r.id}><line x1={point.x} y1={point.y} x2={n.x} y2={n.y} stroke="#d4e9fd" strokeOpacity={.68} strokeDasharray="3 2"/><circle cx={n.x} cy={n.y} r={n.size+3} stroke="#cddfee" fill="none"/></g>)}
    {point&&<circle cx={point.x} cy={point.y} r={point.size+4} fill="none" stroke="#ffffff" strokeWidth={1.6}/>}
   </svg>
   {point&&!hit&&<span className="floating-tag" style={{left:clamp(point.x+10,50,w-78),top:Math.max(2,point.y-29)}}>{point.r.ticker}</span>}
   {hit&&<div className="graph-tip" style={{left:clamp(hit.x+(hit.x>w-225?-215:15),4,w-208),top:clamp(hit.y-37,0,h-110)}}>
    <div className="flexline"><strong>{hit.r.ticker}</strong><span>{hit.r.groups[group]}</span></div>
    <div className="truncate">{hit.r.name}</div>
    {[ax,ay].map(a=><div className="flexline" key={a.key}><span>{a.label}</span><b>{fmt(a,hit.r.values[a.key])}</b></div>)}</div>}
   {(x.sym||y.sym)&&<span className="symlog">{[x.sym?'X':'',y.sym?'Y':''].filter(Boolean).join('・')} 対称対数</span>}
   {!pts.length&&<div className="empty-center">この2軸には比較できる値がありません</div>}
 </div>
}

export function Histogram({rows,selected,axis,onRange,rangeValue,focus}:{rows:Row[],selected:Set<string>,axis:Axis,onRange:(v:[number,number]|null)=>void,rangeValue?:[number,number],focus:Row|undefined}){
 const ref=useRef<HTMLDivElement>(null)
 const chart=useRef<echarts.ECharts|null>(null)
 const [font,setFont]=useState(10)
 const bins=useMemo(()=>{
  const vs=rows.map(r=>r.values[axis.key]).filter((v):v is number=>available(axis,v)).sort((a,b)=>a-b)
  if(!vs.length)return []
  const n=rows.length>200?18:13
  const floor=vs[0],ceil=vs.at(-1)!
  const tail=vs.length>30&&!axis.log
  const low=tail?quantileSorted(vs,.02)!:floor, high=tail?quantileSorted(vs,.98)!:ceil
  const spread=quantileSorted(vs,.75)!-quantileSorted(vs,.25)!
  const stretched=axis.count!=null&&tail&&spread>0&&(high-low)>spread*8
  const scale=axis.log?scaleLog():stretched?scaleSymlog().constant(spread*.5):scaleLinear()
  scale.domain(high===low?[floor,ceil]:[low,high]).range([0,n])
  const bucket=range(n).map((i)=>({min:i===0?floor:scale.invert(i),max:i===n-1?ceil:scale.invert(i+1),ids:[] as string[]}))
  for(const r of rows){const v=r.values[axis.key];if(!available(axis,v))continue
    const i=clamp(Math.floor(scale(v)),0,n-1);bucket[i].ids.push(r.id)
  }
  const idx=new Map(rows.map(r=>[r.id,r.values[axis.key]!]))
  return bucket.map(b=>({...b,stretched,extent:extent(b.ids.map(id=>idx.get(id)!)) as [number,number]}))
 },[axis,rows])
 useEffect(()=>{
  const c=echarts.init(ref.current!,undefined,{renderer:'canvas'})
  chart.current=c
  const ob=new ResizeObserver(([e])=>{
    setFont(clamp(Math.round(e.contentRect.width/36),10,17))
    c.resize()
  });ob.observe(ref.current!)
  return()=>{ob.disconnect();c.dispose()}
 },[])
 useEffect(()=>{
  const c=chart.current!
  const totals=bins.map(b=>b.ids.length),counts=bins.map(b=>b.ids.reduce((v,id)=>v+Number(selected.has(id)),0))
  c.setOption({animation:false,grid:{left:3.4*font,right:12,top:20,bottom:12},xAxis:{type:'category',show:false,data:bins.map((_,i)=>String(i))},
    yAxis:{type:'value',splitNumber:3,minInterval:1,axisLabel:{color:'#879bad',fontSize:font,formatter:(n:number)=>compact(n,1)},splitLine:{lineStyle:{color:'#233140'}}},
    tooltip:{trigger:'axis',confine:true,backgroundColor:'#152332',textStyle:{fontSize:font+2,color:'#d3e4ef'},borderColor:'#415065',formatter:(p:any)=>{
      const i=p[0]?.dataIndex,b=bins[i];if(!b)return ''
      return axis.format(b.min)+' 〜 '+axis.format(b.max)+'<br/>該当 '+num(counts[i])+' / '+num(totals[i])+' 銘柄'
    }},
    series:[{type:'bar',data:totals,barWidth:'77%',itemStyle:{color:'#2c4052',borderRadius:[2,2,0,0]}},
      {type:'bar',barGap:'-100%',barWidth:'77%',data:counts.map((v,i)=>({value:v,itemStyle:{color:focus&&bins[i].ids.includes(focus.id)?'#f4c473':selected.size===rows.length?'#689fdf':'#53d8c1',borderRadius:[2,2,0,0]}}))}
    ]},true)
  c.off('click');c.on('click',(p:any)=>{const r=bins[p.dataIndex]?.extent;if(r&&r[0]!=null)onRange(rangeValue&&r.every((v,i)=>v===rangeValue[i])?null:r)})
 },[bins,selected,axis,onRange,rangeValue,focus,font])
 return <div className="histogram"><div className="hist-plot" ref={ref} role="img" aria-label={axis.label+'の度数分布'}/>
  <div className="hist-label"><span>{fmt(axis,bins[0]?.min)}</span><span>{axis.log?'対数目盛':bins[0]?.stretched?'対称対数・両端に集約':'両端に外れ値を含む'}</span><span>{fmt(axis,bins.at(-1)?.max)}</span></div>
 </div>
}
