import {useEffect,useRef,useState} from 'react'
import {compact,num,usd} from './model'
import {multiple,type Valuation} from './Valuation'
import {useWideScreen} from './Workspace'
import {scaleLog} from 'd3'
import type {Financial} from './Network'
import type {Rule} from './Productivity'
import './overlay.css'

type N=number|null
type Mode='index'|'amount'|'margin'
type Metric={label:string,color:string,unit:'money'|'people'|'per'|'pct'|'multiple',get:(row:Financial,people:N)=>N}
type Props={
 rows:Financial[],staff:Map<number,number>,quarter:boolean,half?:boolean,currency:string,
 active:number|null,onPoint:(d:number|null)=>void,lock:(d:number)=>void,reset:()=>void,
 comparison:Rule|null,multiples?:Map<number,Valuation>
}
const ratio=(a:N,b:N,scale:number)=>a!=null&&b!=null&&b>0?scale*a/b:null
const metrics:Metric[]=[
 {label:'売上高',color:'#51ddbf',unit:'money',get:f=>f[1]},
 {label:'営業利益',color:'#70b8ff',unit:'money',get:f=>f[2]},
 {label:'純利益',color:'#ffc375',unit:'money',get:f=>f[5]},
 {label:'従業員数',color:'#c6a5ff',unit:'people',get:(_,p)=>p},
 {label:'FCF',color:'#f58ba9',unit:'money',get:f=>f[3]},
 {label:'設備投資等',color:'#c1dc72',unit:'money',get:f=>f[4]},
 {label:'売上 / 人',color:'#7dd7f3',unit:'per',get:(f,p)=>ratio(f[1],p,1e6)},
 {label:'営業利益 / 人',color:'#f49d65',unit:'per',get:(f,p)=>ratio(f[2],p,1e6)},
 {label:'営業利益率',color:'#70b8ff',unit:'pct',get:f=>ratio(f[2],f[1],100)},
 {label:'純利益率',color:'#ffc375',unit:'pct',get:f=>ratio(f[5],f[1],100)},
 {label:'FCF率',color:'#f58ba9',unit:'pct',get:f=>ratio(f[3],f[1],100)},
 {label:'設備投資等 / 売上',color:'#c1dc72',unit:'pct',get:f=>ratio(f[4],f[1],100)}
]
const day=(d:number)=>String(d).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
const epoch=(d:number)=>Date.parse(day(d))/86400000
const label=(v:number)=>Math.abs(v)>=10000?compact(v,1):num(v,Math.abs(v)<.1?5:Math.abs(v)<10?2:1)
const modes={index:'指数',amount:'実額・人数',margin:'利益率等'}
function extent(a:number[],zero:boolean){
 const min=Math.min(...a,zero?0:100),max=Math.max(...a,zero?0:100)
 const extra=(max-min||Math.abs(max)||1)*.09
 return [zero&&min===0?0:min-extra,max+extra]
}
export default function Overlay({rows,staff,quarter,half,currency,active,onPoint,lock,reset,comparison,multiples}:Props){
 const container=useRef<HTMLDivElement>(null)
 const wide=useWideScreen()
 const [width,resize]=useState(880)
 const [mode,display]=useState<Mode>('index')
 const [chosen,choose]=useState<number[]>([0,1,3,8,9])
 const [selected,pick]=useState<number[]>([0,1])
 const [logChoice,setLog]=useState<boolean|null>(null)
 const [base,setBase]=useState<number|null>(null)
 useEffect(()=>{
   const observer=new ResizeObserver(([e])=>resize(Math.max(260,Math.round(e.contentRect.width))))
   observer.observe(container.current!)
   return ()=>observer.disconnect()
 },[])
 useEffect(()=>{
   if(!comparison)return
   choose([0,1,3,8,9])
   display(comparison.recovery?'amount':'index')
   setBase(null)
 },[comparison])
 const indexed=!multiples&&mode==='index'
 const measured=rows.filter(f=>staff.has(f[0]))
 const interval=half?220:quarter?132:424
 const quarterlyCounts=quarter&&measured.some((f,j)=>j>0&&epoch(f[0])-epoch(measured[j-1][0])<interval)
 const interim=half?'半期':'四半期'
 const countsAvailable=!quarter||quarterlyCounts
 const options:Metric[]=multiples?[
   {label:'PER',color:'#78baff',unit:'multiple',get:f=>multiples.get(f[0])?.per??null},
   {label:'PSR',color:'#51ddbf',unit:'multiple',get:f=>multiples.get(f[0])?.psr??null},
 ]:metrics
 const series=options.map((m,id)=>{
   const values=rows.map(f=>m.get(f,countsAvailable?staff.get(f[0])??null:null))
   return {...m,id,values,available:values.some(n=>n!=null),right:m.unit==='people'&&!indexed}
 }).filter(m=>multiples|| (mode==='margin'?m.unit==='pct':m.unit!=='pct'&&(mode==='index'||m.unit!=='per')))
 const selection=multiples?selected:chosen
 const enabled=series.filter(m=>selection.includes(m.id)&&m.available)
 const first=rows.findIndex((_,i)=>enabled.every(m=>m.values[i]!=null&&m.values[i]!>0))
 const manual=rows.findIndex(f=>f[0]===base)
 const ref=manual>=0?manual:!comparison&&first>=0&&first<rows.length-1?first:0
 const usable=enabled.filter(m=>!indexed||m.values[ref]!=null&&m.values[ref]!>0)
 const excluded=enabled.filter(m=>!usable.includes(m))
 const lines=usable.map(m=>({...m,points:m.values.map(v=>indexed?ratio(v,m.values[ref],100):v)}))
 const dual=lines.some(m=>m.right),leftAxis=lines.some(m=>!m.right)
 const all=(right:boolean)=>lines.filter(m=>m.right===right).flatMap(m=>m.points.filter((n):n is number=>n!=null))
 const main=all(false),second=all(true)
 const [lo,hi]=extent(main,!indexed),[low,high]=extent(second,true)
 const unit=!multiples&&mode==='amount'&&Math.max(Math.abs(lo),Math.abs(hi))>=1000?100:1
 const money=(unit===100?'億 ':'百万 ')+currency
 const raw=(v:N,kind:Metric['unit'])=>{
   if(v==null)return '—'
   if(kind==='multiple')return multiple(v)
   if(kind==='people')return num(v,0)+' 人'
   if(kind==='pct')return num(v,2)+'%'
   if(kind==='per')return num(v,0)+' '+currency
   return num(v/unit,3)+' '+money
 }
 const i=rows.findIndex(f=>f[0]===active)
 const ix=i<0?rows.length-1:i,cur=rows[ix]
 const current=cur&&multiples?.get(cur[0])
 const quote=current?.quote
 const reason=currency!=='USD'?'時価総額は米ドル建てです。'+currency+' 建ての決算では倍率を計算できません。':
   !rows.length?'この銘柄の決算履歴は未収録です。':
   !rows.some(r=>multiples?.get(r[0])?.quote)?'この期間は期末の株価と株数を照合できませんでした。':
   quarter?'連続する'+(half?'2半期':'4四半期')+'の合計が必要です。通期も確認できます。':'正の通期純利益または売上高が必要です。'
 const tight=width<560,scale=wide?Math.max(1,Math.min(1.6,width/730)):1
 const height=wide?Math.min(760,Math.max(252,width*.52)):tight?245:Math.min(365,Math.max(260,width*.31))
 const l=leftAxis?(multiples?72:tight?46:68)*scale:16,r=width-(dual?(tight?48:75)*scale:20),t=18*scale,b=height-34*scale
 const log=!!multiples&&main.length>0&&(logChoice??Math.max(...main)/Math.min(...main)>80)
 const logY=log?scaleLog().domain([Math.min(...main)*.9,Math.max(...main)*1.1]).range([b,t]):null
 const y=(v:number,right=false)=>logY?logY(v):b-(b-t)*(right?(v-low)/(high-low):(v-lo)/(hi-lo))
 const dates=rows.map(f=>epoch(f[0]))
 const x=(k:number)=>rows.length<=1?(r+l)/2:l+(r-l)*(dates[k]-dates[0])/(dates.at(-1)!-dates[0])
 const axes=Array.from({length:5},(_,j)=>j/4)
 const grid=logY?logY.ticks(6).reduce<number[]>((ticks,v)=>{
   if(!ticks.length||logY(ticks.at(-1)!)-logY(v)>27*scale)ticks.push(v)
   return ticks
 },[]):axes.map(a=>lo+(hi-lo)*a)
 const ticks:number[]=[]
 for(let k=0;k<rows.length;k++)if(k===0||k===rows.length-1||(x(k)-x(ticks.at(-1)!)>(quarter?66:59)*scale&&x(rows.length-1)-x(k)>53*scale))ticks.push(k)
 const near=(event:React.PointerEvent<SVGSVGElement>|React.MouseEvent<SVGSVGElement>)=>{
   const rect=event.currentTarget.getBoundingClientRect(),pos=(event.clientX-rect.left)*width/rect.width
   return rows[dates.reduce((a,_,k)=>Math.abs(pos-x(k))<Math.abs(pos-x(a))?k:a,0)][0]
 }
 const toggle=(id:number)=>(multiples?pick:choose)(old=>old.includes(id)?old.filter(n=>n!==id):[...old,id])
 return <div className="ov" data-mode={multiples?'multiples':mode}>
  <div className="ov-top">
   {multiples?<h3>期末のPER・PSR推移 <small>概算</small></h3>:<div className="cp-switch" role="group" aria-label="重ね表示の尺度">
    {(Object.keys(modes) as Mode[]).map(key=><button key={key} aria-pressed={mode===key} onClick={()=>{display(key);reset()}}>{modes[key]}</button>)}
   </div>}
   {indexed&&rows.length>0&&<label>基準期
    <select aria-label="指数の基準期" value={rows[ref][0]} onChange={e=>{setBase(+e.target.value);reset()}}>
     {rows.map(f=><option key={f[0]} value={f[0]}>{day(f[0])}</option>)}
    </select> = 100
   </label>}
   <div className="spacer"/>
   <small>{multiples?(half?'直近2半期の合計':quarter?'直近4四半期の合計':'通期実績')+' · 単位は倍':indexed?'共通の基準期から比較':mode==='margin'?'対売上高（%）':(leftAxis?'左軸　'+money:'')+(dual?'　右軸　人':'')}</small>
  </div>
  <div className="ov-options" role="group" aria-label="重ねる指標">
   {series.map(m=>{
     const on=selection.includes(m.id)&&m.available
     return <button key={m.id} disabled={!m.available} aria-pressed={on}
       style={on?{color:m.color,borderColor:m.color+'66',backgroundColor:m.color+'10'}:{}}
       title={m.available?m.label:(quarter&&(m.unit==='people'||m.unit==='per')?'連続した'+interim+'末の人数が未収録':'この期間は未収録')}
       onClick={()=>toggle(m.id)}><i/>{m.label}</button>
   })}
   {multiples&&main.length>0&&<button className="ov-log" aria-pressed={log} onClick={()=>setLog(!log)}
     title="倍率の差が大きいときは自動で対数目盛に切り替わります"><i/>対数目盛</button>}
  </div>
  {excluded.length>0&&<div className="ov-note">基準期の値が0以下または欠損のため、{excluded.map(m=>m.label).join('・')}は非表示。基準期を変更するか「実額・人数」を選べます。</div>}
  <div className="ov-view" ref={container}>
   {!lines.length||!cur?<p className="cp-nodata">{series.some(m=>m.available)?(multiples?'表示する倍率を選んでください。':'表示する指標と基準期を選んでください。'):multiples?reason:'この期間に表示できる指標がありません。'}</p>:<>
    <div className="ov-read">
     <div><small>決算期末</small><b>{day(cur[0])}{cur[6]===1?' *':cur[6]===2?' IFRS':''}</b></div>
     {lines.map(m=><div key={m.id} style={{color:m.color}}>
      <small>{m.label}</small><b>{indexed?(m.points[ix]==null?'—':num(m.points[ix]!,2)):raw(m.values[ix],m.unit)}</b>
      {current&&<span>{m.id===0?'純利益 ':'売上高 '}{(m.id===0?current.net:current.sales)==null?'—':usd((m.id===0?current.net!:current.sales!)*1e6)}</span>}
      {indexed&&<span>{raw(m.values[ix],m.unit)}</span>}</div>)}
     {current&&<div><small>時価総額（概算）</small><b>{quote?usd(quote[1]*1e6):'—'}</b>
      <span>{quote?day(quote[2])+' 終値 · '+({end:'期末株数',q:'四半期平均株数',y:'通期平均株数'}[quote[3]]):'株価・株数を照合できず'}</span></div>}
    </div>
    <svg width={width} height={height} className="ov-plot" style={{fontSize:11*scale}} role="slider" tabIndex={0} aria-label={multiples?'PER・PSRの表示時点':'重ね表示の表示時点'}
      aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={ix+1} aria-valuetext={day(cur[0])+' '+lines.map(m=>m.label+' '+raw(m.values[ix],m.unit)).join(' ')}
      onPointerMove={e=>onPoint(near(e))} onPointerLeave={()=>onPoint(null)} onClick={e=>lock(near(e))}
      onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault()
        const k=Math.min(rows.length-1,Math.max(0,ix+(e.key==='ArrowLeft'?-1:1)))
        if(ix!==k)lock(rows[k][0])
      }}}>
     {grid.map((v,j)=><g key={v}>
       <line x1={l} x2={r} y1={y(v)} y2={y(v)} stroke="#293c50" strokeDasharray="4 4"/>
       {leftAxis&&<text x={l-9} y={y(v)+4} textAnchor="end">{label(v/unit)}{multiples?'倍':mode==='margin'?'%':''}</text>}
       {dual&&<text x={r+6} y={y(v)+4} style={{fill:'#bc9efb'}}>{label(low+(high-low)*axes[j])}</text>}
     </g>)}
     {leftAxis&&!log&&<line x1={l} x2={r} y1={y(indexed?100:0)} y2={y(indexed?100:0)} stroke="#607d93" strokeDasharray={indexed?'5 3':''}/>}
     {ticks.map(k=><text key={k} x={x(k)} y={b+23*scale} textAnchor={k===rows.length-1&&rows.length>1?'end':k===0&&rows.length>1?'start':'middle'}>{day(rows[k][0]).slice(quarter?2:0,quarter?7:4).replace('-','/')}</text>)}
     <line x1={x(ix)} x2={x(ix)} y1={t-5} y2={b} stroke="#9db2c9" strokeDasharray="3 3"/>
     {lines.map(m=><g data-line={m.label} key={m.id} stroke={m.color}>
      <path d={m.points.map((v,k)=>v==null?'':(k&&m.points[k-1]!=null&&dates[k]-dates[k-1]<interval?'L':'M')+x(k)+','+y(v,m.right)).join(' ')}
       strokeWidth={2.45*scale} fill="none" strokeLinejoin="round" strokeDasharray={m.unit==='people'?'7 4':undefined}/>
      {m.points.map((v,k)=>v!=null&&<circle key={k} cx={x(k)} cy={y(v,m.right)} r={(k===ix?4.6:rows.length>25?2:3.1)*scale}
       strokeWidth={k===ix?2.2:1.6} fill={rows[k][6]===1?'#101b27':k===ix?'white':m.color}/>)}
     </g>)}
    </svg>
   </>}
  </div>
  {multiples?<small className="ov-help">各期末の時価総額を、PERは純利益、PSRは売上高で割ります。分母がゼロ以下の期や欠損期は線を切ります。<br/>
    時価総額は期末までの直近終値と開示株数による概算です。分割・株式クラスの影響が残る場合があります。決算公表前の期末にさかのぼって表示します。</small>:
   <small className="ov-help">{mode!=='margin'&&(countsAvailable?'破線は同日付の従業員数。':'連続した'+interim+'末の人数は未収録です。')} 欠損期間は線をつなぎません。{indexed&&' 指数の下に実額を表示。'}</small>}
 </div>
}
