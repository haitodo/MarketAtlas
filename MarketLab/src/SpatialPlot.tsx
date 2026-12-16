import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {polygonContains} from 'd3'
import {BoxSelect,Focus,Hand,Lasso,Minus,Plus,Rotate3D,Scan,Undo2} from 'lucide-react'
import {available,fmt,num,type Axis,type Group,type Row,type Universe} from './model'
import './spatial.css'

export type SpatialFilter={ids:Set<string>,exclude:boolean,label:string,pca:boolean}
type Props={
 rows:Row[],axes:Axis[],u:Universe,pca:boolean,selected:Set<string>,focused:string,
 onHover:(id:string|null)=>void,onFocus:(id:string)=>void,colors:Map<string,string>,
 group:Group,links:string[],cut:(step:SpatialFilter)=>void,cutCount:number,undo:()=>void
}
type Vec=[number,number,number]
type XY=[number,number]
type Camera={yaw:number,pitch:number,center:Vec,zoom:number}
type Mode='orbit'|'pan'|'box'|'lasso'
type Gesture={pointer:number,mode:Mode,start:XY,view:Camera,trail:XY[],exclude:boolean,moved:boolean}
const initial:Camera={yaw:-28,pitch:20,center:[0,0,0],zoom:1}
const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v))
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const minus=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const axisColors=['#67e1c3','#8abfff','#d2a8ff']

// Orthographic camera. Panning and pointer-centred zoom move the pivot
// in the image plane, so subsequent rotations orbit the point of interest.
function frame(view:Camera,w:number,h:number){
 const rad=Math.PI/180,sy=Math.sin(rad*view.yaw),cy=Math.cos(rad*view.yaw)
 const sp=Math.sin(rad*view.pitch),cp=Math.cos(rad*view.pitch)
 const right:Vec=[cy,0,sy],up:Vec=[sy*sp,cp,-cy*sp],front:Vec=[-sy*cp,sp,cy*cp]
 const base=Math.max(1,Math.min(w-44,h-36))/2
 const scale=base*view.zoom
 function project(v:Vec){
   const rel=minus(v,view.center)
   return {x:w/2+dot(right,rel)*scale,y:h/2-dot(up,rel)*scale,z:dot(front,v)}
 }
 function translate(x:number,y:number):Vec{
   return view.center.map((v,i)=>v+(x*right[i]-y*up[i])/scale) as Vec
 }
 function zoomAt(x:number,y:number,factor:number){
   const zoom=clamp(view.zoom*factor,.25,80),shift=1-view.zoom/zoom
   return {...view,zoom,center:translate((x-w/2)*shift,(y-h/2)*shift)}
 }
 return {project,translate,zoomAt,right,up,front}
}

function cloud(rows:Row[],axes:Axis[],u:Universe,pca:boolean){
 let radius=0
 const pts:{r:Row,v:Vec}[]=[]
 for(const r of rows){
   if(!axes.every(a=>available(a,r.values[a.key])))continue
   const v=axes.map(a=>{
     const value=r.values[a.key]!
     return pca?value:2*u.stats.get(a.key)!.rank(value)-1
   }) as Vec
   radius=Math.max(radius,Math.hypot(...v))
   pts.push({r,v})
 }
 // PCA distances use a single common scale, including when a filter changes.
 const size=pca?radius||1:Math.sqrt(3)
 for(const pt of pts)pt.v=pt.v.map(n=>n/size) as Vec
 const limits=axes.map((_,i)=>Math.max(.03,...pts.map(p=>Math.abs(p.v[i])))) as Vec
 return {pts,limits}
}
type Cloud=ReturnType<typeof cloud>
type Pixel=Cloud['pts'][number]&{x:number,y:number,z:number,size:number,active:boolean}
function inShape(drag:Gesture,pt:Pixel){
 const [x,y]=drag.start,[a,b]=drag.trail.at(-1)!
 return drag.mode==='lasso'?polygonContains(drag.trail,[pt.x,pt.y]):
  pt.x>=Math.min(x,a)&&pt.x<=Math.max(x,a)&&pt.y>=Math.min(y,b)&&pt.y<=Math.max(y,b)
}
function wireframe(ctx:CanvasRenderingContext2D,cam:ReturnType<typeof frame>,limits:Vec){
 const corners=Array.from({length:8},(_,mask)=>cam.project(limits.map((n,i)=>mask&(1<<i)?n:-n) as Vec))
 ctx.lineWidth=1
 for(let i=0;i<3;i++){
   const bit=1<<i
   for(let m=0;m<8;m++){
     if(m&bit)continue
     const a=corners[m],b=corners[m|bit]
     ctx.strokeStyle=a.z+b.z<0?'#304458':'#43596e'
     ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()
   }
   const end:Vec=[0,0,0];end[i]=limits[i]
   const a=cam.project(minus([0,0,0],end)),b=cam.project(end)
   ctx.setLineDash([4,5]);ctx.strokeStyle=axisColors[i]+'70'
   ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([])
 }
}

const planes=[
 {label:'正面',pair:'XY',yaw:0,pitch:0},
 {label:'側面',pair:'ZY',yaw:90,pitch:0},
 {label:'上面',pair:'XZ',yaw:0,pitch:-90}
]

// Fixed projections retain the entire cloud, even while zooming the main view.
function Plane({data,plane,selected,focused,face,select}:{
 data:Cloud,plane:typeof planes[number],selected:Set<string>,focused:string,face:()=>void,
 select:(ids:Set<string>,exclude:boolean)=>void
}){
 const canvas=useRef<HTMLCanvasElement>(null)
 const [[w,h],resize]=useState([0,0])
 const [box,mark]=useState<[XY,XY]|null>(null)
 const start=useRef<XY|null>(null)
 useLayoutEffect(()=>{
   const observer=new ResizeObserver(([e])=>resize([e.contentRect.width,e.contentRect.height]))
   observer.observe(canvas.current!)
   return ()=>observer.disconnect()
 },[])
 const points=useMemo(()=>{
   const a='XYZ'.indexOf(plane.pair[0]),b='XYZ'.indexOf(plane.pair[1])
   const scale=Math.min((w-14)/data.limits[a],(h-10)/data.limits[b])/2
   return data.pts.map(({r,v})=>({id:r.id,x:w/2+v[a]*scale,y:h/2-v[b]*scale}))
 },[data,plane,w,h])
 useLayoutEffect(()=>{
   if(!w||!h)return
   const el=canvas.current!,ratio=Math.min(devicePixelRatio,2)
   el.width=w*ratio;el.height=h*ratio
   const ctx=el.getContext('2d')!
   ctx.scale(ratio,ratio)
   ctx.fillStyle='#344859';ctx.fillRect(0,h/2,w,1);ctx.fillRect(w/2,0,1,h)
   for(const active of [false,true]){
     ctx.fillStyle=active?(selected.size<points.length?'#61e4c9ba':'#85baf366'):'#57708844'
     const d=active?clamp(h/85,1.4,3):1.3
     for(const p of points)if(selected.has(p.id)===active)ctx.fillRect(p.x-d/2,p.y-d/2,d,d)
   }
 },[points,selected,w,h])
 const focus=selected.has(focused)&&points.find(p=>p.id===focused)
 const local=(e:PointerEvent):XY=>{
   const b=canvas.current!.getBoundingClientRect()
   return [clamp(e.clientX-b.left,0,w),clamp(e.clientY-b.top,0,h)]
 }
 const clear=()=>{start.current=null;mark(null)}
 return <button className="space-plane" title={plane.label+'に切替 · 囲んで絞り込み · Ctrlで除外'}
   aria-label={plane.label+' '+plane.pair+' に切り替え'}
   onClick={e=>{if(!e.detail)face()}}
   onPointerDown={e=>{
     if(e.button!==0)return
     e.currentTarget.setPointerCapture(e.pointerId);start.current=local(e)
   }}
   onPointerMove={e=>{if(start.current)mark([start.current,local(e)])}}
   onPointerUp={e=>{
     if(!start.current)return
     const [x,y]=start.current,[a,b]=local(e)
     clear()
     if(Math.hypot(a-x,b-y)<4){face();return}
     const match=points.filter(p=>selected.has(p.id)&&(p.x-x)*(p.x-a)<=0&&(p.y-y)*(p.y-b)<=0)
     if(match.length)select(new Set(match.map(p=>p.id)),e.ctrlKey)
   }}
   onPointerCancel={clear} onLostPointerCapture={clear}>
   <span>{plane.label}<b>{plane.pair}</b></span>
   <div><canvas ref={canvas}/>
    <svg className="overlay">
     {focus&&<circle cx={focus.x} cy={focus.y} r="4" stroke="#fff" fill="#16283c" strokeWidth="1.6"/>}
     {box&&<rect x={Math.min(box[0][0],box[1][0])} y={Math.min(box[0][1],box[1][1])}
       width={Math.abs(box[1][0]-box[0][0])} height={Math.abs(box[1][1]-box[0][1])} stroke="#69eace" fill="#69eace35"/>}
    </svg>
   </div>
 </button>
}

export default function SpatialPlot({rows,axes,u,pca,selected,focused,onHover,onFocus,colors,group,links,cut,cutCount,undo}:Props){
 const host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null)
 const [[w,h],resize]=useState([600,380])
 const [view,setView]=useState(initial)
 const [mode,setMode]=useState<Mode>('orbit')
 const [solo,isolate]=useState(false)
 const [hit,inspect]=useState<string|null>(null)
 const [shape,preview]=useState<Gesture|null>(null)
 const drag=useRef<Gesture|null>(null)
 const data=useMemo(()=>cloud(rows,axes,u,pca),[rows,axes,u,pca])
 const cam=useMemo(()=>frame(view,w,h),[view,w,h])
 const pixels=useMemo(()=>{
   const radius=clamp(Math.min(w,h)/175,2.5,5.4)*(data.pts.length<350?1.65:1)
   const list:Pixel[]=[]
   for(const p of data.pts){
     const active=selected.has(p.r.id)
     if(!active&&solo)continue
     const pos=cam.project(p.v)
     list.push({...p,...pos,active,size:radius*(1+pos.z*.52)*clamp(view.zoom**.22,.8,2)})
   }
   return list.sort((a,b)=>Number(a.active)-Number(b.active)||a.z-b.z)
 },[cam,w,h,selected,solo,data,view.zoom])
 const active=useMemo(()=>pixels.filter(p=>p.active),[pixels])
 const hover=active.find(p=>p.r.id===hit)
 const focus=active.find(p=>p.r.id===focused)
 const visible=(p:Pixel)=>p.x>=0&&p.x<=w&&p.y>=0&&p.y<=h
 const count=active.filter(visible).length
 const names=axes.map(a=>a.label).join(' / ')

 useLayoutEffect(()=>{
   const el=host.current!
   const observer=new ResizeObserver(([entry])=>{
     const {width,height}=entry.contentRect
     if(width>0&&height>0)resize([width,height])
   })
   observer.observe(el)
   return ()=>observer.disconnect()
 },[])
 useLayoutEffect(()=>{
   const el=canvas.current!,ratio=Math.min(devicePixelRatio||1,2)
   if(el.width!==Math.round(w*ratio)||el.height!==Math.round(h*ratio)){
     el.width=Math.round(w*ratio);el.height=Math.round(h*ratio)
   }
   const ctx=el.getContext('2d')!
   ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h)
   wireframe(ctx,cam,data.limits)
   for(const p of pixels){
     if(p.x < -15||p.y < -15||p.x>w+15||p.y>h+15)continue
     ctx.fillStyle=p.active?colors.get(p.r.groups[group])||'#56ddc0':'#768ca1'
     ctx.globalAlpha=p.active?clamp(.76+.32*p.z,.38,1):.16
     ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,Math.PI*2);ctx.fill()
   }
   ctx.globalAlpha=1
 },[w,h,cam,pixels,colors,group,data])

 function clearHover(){inspect(null);onHover(null)}
 useEffect(()=>{
   if(hit&&!selected.has(hit)){inspect(null);onHover(null)}
 },[hit,selected,onHover])
 useEffect(()=>{
   const el=host.current!
   const wheel=(e:WheelEvent)=>{
     if(e.ctrlKey||e.metaKey)return
     e.preventDefault()
     if(drag.current)return
     const b=el.getBoundingClientRect()
     const factor=Math.exp(clamp(-e.deltaY*(e.deltaMode===1?16:1)*.0018,-.7,.7))
     setView(v=>frame(v,w,h).zoomAt(e.clientX-b.left,e.clientY-b.top,factor))
     inspect(null);onHover(null)
   }
   el.addEventListener('wheel',wheel,{passive:false})
   return ()=>el.removeEventListener('wheel',wheel)
 },[w,h,onHover])

 function fit(){
   if(!active.length)return
   const xs=active.map(p=>p.x),ys=active.map(p=>p.y)
   const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys)
   const factor=Math.min((w-48)/Math.max(1,x1-x0),(h-48)/Math.max(1,y1-y0))
   const center=cam.translate((x0+x1-w)/2,(y0+y1-h)/2)
   // Place the pivot at the middle of the candidates' depth range as well.
   const depths=active.map(p=>p.z),mid=(Math.min(...depths)+Math.max(...depths))/2
   const {front}=cam
   const dz=mid-dot(center,front)
   setView({...view,center:center.map((n,i)=>n+front[i]*dz) as Vec,zoom:clamp(view.zoom*factor,.25,active.length===1?5:80)})
 }
 function pointAt(x:number,y:number){
   let best:Pixel|undefined,score=Infinity
   for(const p of active){
     const d=(x-p.x)**2+(y-p.y)**2
     if(d>(p.size+4)**2)continue
     if(d<=score){score=d;best=p}
   }
   return best
 }
 function cursor(e:PointerEvent):XY{
   const b=host.current!.getBoundingClientRect()
   return [clamp(e.clientX-b.left,0,w),clamp(e.clientY-b.top,0,h)]
 }
 function down(e:PointerEvent<HTMLDivElement>){
   if(drag.current||e.button>2)return
   e.preventDefault()
   host.current!.focus({preventScroll:true})
   e.currentTarget.setPointerCapture(e.pointerId)
   const start=cursor(e)
   drag.current={pointer:e.pointerId,start,view,mode:e.button!==0?'pan':e.shiftKey||e.ctrlKey&&mode!=='lasso'?'box':mode,
     trail:[start],exclude:e.ctrlKey,moved:false}
   clearHover()
 }
 function move(e:PointerEvent<HTMLDivElement>){
   const d=drag.current,[x,y]=cursor(e)
   if(!d){
     const next=pointAt(x,y)?.r.id??null
     if(next!==hit){inspect(next);onHover(next)}
     return
   }
   if(e.pointerId!==d.pointer)return
   const dx=x-d.start[0],dy=y-d.start[1]
   if(!d.moved&&Math.hypot(dx,dy)<4)return
   d.moved=true
   if(d.mode==='orbit')setView({...d.view,yaw:d.view.yaw-dx*.38,pitch:d.view.pitch-dy*.38})
   else if(d.mode==='pan')setView({...d.view,center:frame(d.view,w,h).translate(-dx,-dy)})
   else{
     const prev=d.trail.at(-1)!
     if(d.mode==='box')d.trail=[d.start,[x,y]]
     else if(Math.hypot(x-prev[0],y-prev[1])>=2)d.trail.push([x,y])
     preview({...d,trail:[...d.trail]})
   }
 }
 function cancel(){drag.current=null;preview(null)}
 function end(e:PointerEvent<HTMLDivElement>){
   const d=drag.current
   if(!d||d.pointer!==e.pointerId)return
   move(e);cancel()
   if(!d.moved){
     const p=pointAt(...cursor(e))
     if(p&&e.button===0)onFocus(p.r.id)
   }else if(d.mode==='box'||d.mode==='lasso'){
     const pts=active.filter(p=>visible(p)&&inShape(d,p))
     if(pts.length)cut({ids:new Set(pts.map(p=>p.r.id)),exclude:d.exclude,label:names,pca})
   }
 }
 const stepZoom=(factor:number)=>setView(cam.zoomAt(w/2,h/2,factor))
 const centerStock=()=>{if(focus)setView({...view,center:focus.v,zoom:Math.max(3,view.zoom)})}
 const highlight=hover||focus
 return <div className="space">
  <div className="space-tools">
   <div className="segments">
    {([['orbit','回転',Rotate3D],['pan','移動',Hand],['box','矩形',BoxSelect],['lasso','投げ縄',Lasso]] as const).map(([m,title,Icon])=>
      <button key={m} aria-pressed={mode===m} className={mode===m?'active':''} onClick={()=>setMode(m)} title={title+'ドラッグ'+(m==='box'||m==='lasso'?'で絞り込み · Ctrl で除外':'')}><Icon/>{title}</button>)}
   </div>
   <select aria-label="3Dの視点" value="" onChange={e=>{
     const [yaw,pitch]=e.target.value.split(',').map(Number)
     setView({...view,yaw,pitch})
   }}>
    <option value="" disabled>視点</option>
    <option value="-28,20">斜め</option>
    {planes.map(p=><option key={p.pair} value={[p.yaw,p.pitch].join(',')}>{p.label} {p.pair}</option>)}
   </select>
   <button className="secondary" onClick={()=>setView(initial)}>全体</button>
   <button className="secondary" disabled={!active.length} onClick={fit}><Scan size={13}/>候補に合わせる</button>
   <button className="icon-action" title="注目銘柄を中心に拡大" disabled={!focus} onClick={centerStock}><Focus size={16}/></button>
   <label><input type="checkbox" checked={solo} onChange={()=>isolate(!solo)}/>候補のみ</label>
   <button className="text-action" disabled={!cutCount} onClick={undo}><Undo2 size={14}/>戻す{cutCount?' ('+cutCount+')':''}</button>
  </div>
  <div className="space-scenes">
  <div className={'space-view mode-'+mode} ref={host} tabIndex={0}
    aria-label="3Dグラフ。矢印で回転、プラスとマイナスで拡大縮小、Homeで全体"
    onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onDoubleClick={e=>{
      const b=e.currentTarget.getBoundingClientRect(),p=pointAt(e.clientX-b.left,e.clientY-b.top)
      if(p)setView({...view,center:p.v,zoom:Math.max(3,view.zoom)})
    }}
    onPointerLeave={clearHover} onContextMenu={e=>e.preventDefault()}
    onKeyDown={e=>{
      if(e.key==='Escape')cancel()
      if(e.key==='Home')setView(initial)
      else if(e.key==='+'||e.key==='=')stepZoom(1.25)
      else if(e.key==='-')stepZoom(.8)
      else if(e.key.startsWith('Arrow')){
        e.preventDefault()
        setView({...view,yaw:view.yaw+(e.key==='ArrowLeft'?-5:e.key==='ArrowRight'?5:0),pitch:view.pitch+(e.key==='ArrowUp'?5:e.key==='ArrowDown'?-5:0)})
      }
    }}>
   <canvas ref={canvas} role="img" aria-label={names+' の3次元分布'}/>
   <svg className="overlay" width={w} height={h}>
    {highlight&&links.map(id=>{
      const other=pixels.find(p=>p.r.id===id)
      return other&&<line key={id} x1={highlight.x} y1={highlight.y} x2={other.x} y2={other.y} stroke="#d5ebff" strokeDasharray="3 3"/>
    })}
    {highlight&&<circle cx={highlight.x} cy={highlight.y} r={highlight.size+4} stroke="white" strokeWidth="1.6" fill="none"/>}
    {shape&&<polygon points={(shape.mode==='box'?[
      shape.start,[shape.trail[1][0],shape.start[1]],shape.trail[1],[shape.start[0],shape.trail[1][1]]
    ]:shape.trail).map(v=>v.join(',')).join(' ')} stroke={shape.exclude?'#ff8595':'#62edcd'} strokeDasharray="5 3" fill={shape.exclude?'#ff859529':'#56ddc029'}/>}
    <g transform={'translate(51,'+(h-48)+')'}>
     <circle r="43" fill="#0c1722c9" stroke="#293b4b"/>
     {axes.map((a,i)=>{
       const x=cam.right[i],y=-cam.up[i]
       return <g key={a.key}><line x2={26*x} y2={26*y} stroke={axisColors[i]} strokeWidth="2"/>
        <text x={34*x} y={34*y+4} fill={axisColors[i]} textAnchor="middle" fontSize="12">{'XYZ'[i]}</text></g>
     })}
    </g>
   </svg>
   <div className="space-key">
    {highlight&&<strong>{highlight.r.ticker}</strong>}
    {axes.map((a,i)=><span key={a.key}><b style={{color:axisColors[i]}}>{'XYZ'[i]}</b> {a.label}
     {highlight&&<em>{fmt(a,highlight.r.values[a.key])}</em>}</span>)}
   </div>
   <div className="space-read">{shape?(shape.exclude?'除外 ':'選択 ')+num(active.filter(p=>visible(p)&&inShape(shape,p)).length)+' 点':num(count)+' / '+num(active.length)+' 点'}　{Math.round(view.yaw)%360}° / {Math.round(view.pitch)%360}°</div>
   {focus&&!hover&&visible(focus)&&<span className="floating-tag" style={{left:clamp(focus.x+8,3,w-74),top:clamp(focus.y-25,0,h-25)}}>{focus.r.ticker}</span>}
   {hover&&<div className="graph-tip" style={{left:clamp(hover.x+(hover.x>w-228?-215:15),4,w-208),top:clamp(hover.y-42,0,h-148)}}>
     <div className="flexline"><strong>{hover.r.ticker}</strong><span>{hover.r.groups[group]}</span></div>
     <div className="truncate">{hover.r.name}</div>
     {axes.map(a=><div className="flexline" key={a.key}><span>{a.label}</span><b>{fmt(a,hover.r.values[a.key])}</b></div>)}
   </div>}
   {!active.length&&<div className="empty-center">3軸の値がそろう候補がありません</div>}
  </div>
  <div className="space-zoom">
   <button className="view-cut" disabled={!count||count===active.length} title="いま画面内にある候補だけに絞る"
    onClick={()=>cut({ids:new Set(active.filter(visible).map(p=>p.r.id)),exclude:false,label:names,pca})}>表示内に限定</button>
   <button className="icon-action" aria-label="3Dを縮小" onClick={()=>stepZoom(.8)}><Minus size={15}/></button>
   <span>{num(view.zoom,2)}×</span>
   <button className="icon-action" aria-label="3Dを拡大" onClick={()=>stepZoom(1.25)}><Plus size={15}/></button>
  </div>
  <div className="space-planes">
    {planes.map(p=><Plane key={p.pair} plane={p} data={data} focused={focused} selected={selected}
      face={()=>setView({...initial,yaw:p.yaw,pitch:p.pitch})}
      select={(ids,exclude)=>cut({ids,exclude,pca,label:p.pair+' · '+names})}/>)}
  </div>
  </div>
 </div>
}
