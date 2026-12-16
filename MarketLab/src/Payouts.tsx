import {useEffect,useRef,useState} from 'react'
import {tickStep} from 'd3'
import {ArrowUpRight, ExternalLink, X} from 'lucide-react'
import {compact,num} from './model'
import {useWideScreen} from './Workspace'
import {payoutRates,type Basis,type PayoutYear} from './payoutModel'
import './payouts.css'

type N=number|null
type Props={
 rows:PayoutYear[],currency:string,cik?:string|null,table:boolean,hasHistory:boolean,otherCurrency?:string,
 active:number|null,locked:number|null,onPoint:(d:number|null)=>void,lock:(d:number)=>void,reset:()=>void
}
const amounts=['配当支払額','自社株買い','総還元額']
const bases={
 net:{label:'純利益',names:['配当性向','自社株買い / 純利益','総還元性向']},
 fcf:{label:'FCF',names:['配当 / FCF','自社株買い / FCF','総還元額 / FCF']},
 cap:{label:'時価総額',names:['配当利回り','自社株買い利回り','総還元利回り']}
}
const colors=['#52d9be','#78baff','#f5c47e']
const when=(d:number)=>String(d).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
const days=(d:number)=>Date.parse(when(d))/86400000
const format=(v:N,places=2)=>v==null?'—':v>0&&v<.001?'<0.001':num(v,v>0&&v<.1?3:places)
const percent=(v:N)=>v==null?'—':format(v)+'%'
const hasCash=(row:PayoutYear)=>row.amounts.some(v=>v!=null)
const money=(v:N,factor:number)=>v==null?'—':format(v/factor)
const scale=(rows:PayoutYear[])=>rows.some(row=>row.amounts.some(v=>v!=null&&v>=1000))?100:1
const scaleLabel=(factor:number,currency:string)=>(factor===100?'億 ':'百万 ')+currency
const overviewMetrics=[
 ...amounts.map((label,column)=>({label,column,basis:null})),
 {label:'配当性向',column:0,basis:'net'},{label:'総還元性向',column:2,basis:'net'},
 {label:'配当利回り',column:0,basis:'cap'},{label:'総還元利回り',column:2,basis:'cap'}
] as const

export function PayoutSummary({rows,currency,active,open,lock,onPoint}:Pick<Props,'rows'|'currency'|'active'|'lock'|'onPoint'>&{open:()=>void}){
 if(!rows.some(hasCash))return null
 const row=rows.find(r=>r.date===active)??rows.at(-1)!
 const factor=scale(rows)
 const net=payoutRates(row,'net'),cap=payoutRates(row,'cap')
 return <div className="pay-overview">
 <button className="pay-summary" onClick={open} aria-label="株主還元の推移を開く" title="通期の支払額と比率を詳しく見る。利回りは期末時価総額に対する概算。">
  <span><strong>株主還元 <ArrowUpRight size={14}/></strong><small>{when(row.date)} 期 · {scaleLabel(factor,currency)}</small></span>
  {amounts.map((label,i)=>{
   const max=Math.max(...rows.map(r=>r.amounts[i]??0))||1
   return <span key={label} style={{color:colors[i]}}>
    <span>{label} <b>{money(row.amounts[i],factor)}</b></span>
    <svg aria-hidden="true" viewBox={'0 0 '+rows.length*7+' 22'} preserveAspectRatio="none">
     {rows.map((r,j)=>{
       const v=r.amounts[i],height=Math.max(1,21*(v??0)/max)
       return v==null?null:<rect key={r.date} x={j*7} y={22-height} width="5" height={height}
        fill="currentColor" opacity={r===row?1:.55}/>
     })}
    </svg>
    <small>{['配当性向','対純利益','総還元性向'][i]} {percent(net[i])}<em>　利回り {percent(cap[i])}</em></small>
   </span>
  })}
 </button>
 {rows.length>1&&<div className="pay-history"><table aria-label="通期の株主還元一覧" onPointerLeave={()=>onPoint(null)}>
  <thead><tr><th>期末 · {scaleLabel(factor,currency)}</th>{rows.map(r=>
   <th key={r.date} onPointerEnter={()=>onPoint(r.date)} className={row===r?'current':''}>
    <button onClick={()=>lock(r.date)} title={when(r.date)}>{when(r.date).slice(0,7)}</button>
   </th>)}</tr></thead>
  <tbody>{overviewMetrics.map(({label,column,basis})=>
    <tr key={label}><th style={{color:colors[column]}}>{label}</th>
     {rows.map(r=><td key={r.date} className={row===r?'current':''} onPointerEnter={()=>onPoint(r.date)}>
      {basis?percent(payoutRates(r,basis)[column]):money(r.amounts[column],factor)}
     </td>)}
    </tr>)}</tbody>
 </table></div>}
 </div>
}
const filings=(row:PayoutYear,cik?:string|null)=>{
 if(!cik)return null
 const [div,buy]=row.filings
 return [div,buy].map((id,i)=>id&&(i===0||div!==buy)&&
   <a key={id} href={'https://www.sec.gov/Archives/edgar/data/'+Number(cik)+'/'+id.replaceAll('-','')+'/'+id+'-index.htm'} target="_blank" rel="noreferrer">
    {div===buy?'SEC提出書類':i===0?'配当の出典':'自社株買いの出典'} <ExternalLink size={12}/>
   </a>)
}

type PlotProps=Pick<Props,'rows'|'onPoint'|'lock'>&{
 index:number,width:number,height:number,names:string[],values:N[][],bars?:boolean,unit:string,focus:number|null
}
function PayoutPlot({rows,index,width,height,names,values,bars,unit,onPoint,lock,focus}:PlotProps){
 const font=Math.min(17,Math.max(11,width/63))
 const left=font*5,right=width-font,top=font,bottom=height-font*2
 const step=(right-left)/rows.length
 const x=(i:number)=>left+step*(i+.5)
 const bw=Math.min(step*.59,font*4)
 const visible=focus==null?values:values.map(vals=>vals.map((v,j)=>focus===j?v:null))
 const max=Math.max(0,...visible.flat().map(v=>v??0))
 const interval=tickStep(0,max||1,height<140?3:4)
 const high=Math.ceil((max||1)/interval)*interval
 const y=(v:number)=>bottom-v/high*(bottom-top)
 const ticks=Array.from({length:Math.round(high/interval)+1},(_,i)=>i*interval)
 const skip=Math.max(1,Math.ceil(3.3*font/step))
 const near=(e:React.PointerEvent<SVGSVGElement>|React.MouseEvent<SVGSVGElement>)=>{
   const rect=e.currentTarget.getBoundingClientRect()
   const i=Math.floor(((e.clientX-rect.left)*width/rect.width-left)/step)
   return rows[Math.min(rows.length-1,Math.max(0,i))].date
 }
 return <svg className="pay-plot" viewBox={'0 0 '+width+' '+height} style={{fontSize:font}} role="slider" tabIndex={0}
   aria-label={bars?'株主還元額の表示時点':'株主還元比率の表示時点'} aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={index+1}
   aria-valuetext={when(rows[index].date)+' '+names.map((name,j)=>focus==null||focus===j?name+' '+format(values[index][j])+' '+unit:'').join(' ')}
   onPointerMove={e=>onPoint(near(e))} onPointerLeave={()=>onPoint(null)} onClick={e=>lock(near(e))}
   onKeyDown={e=>{
     const next=({ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:rows.length-1} as Record<string,number>)[e.key]
     if(next!=null){e.preventDefault();if(next>=0&&next<rows.length&&next!==index)lock(rows[next].date)}
   }}>
   <rect x={x(index)-step*.45} y={top*.3} width={step*.9} height={bottom-top*.3} rx="4" fill="#93bbeb" fillOpacity=".075"/>
   {ticks.map((v,k)=><g key={k}>
    <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={k?'#2a3d50':'#4d637a'} strokeDasharray={k?'3 4':''}/>
    <text x={left-font*.6} y={y(v)+font*.32} textAnchor="end">{v>=10000?compact(v,1):num(v,Math.max(0,1-Math.floor(Math.log10(interval))))}{bars?'':'%'}</text>
   </g>)}
   <line x1={x(index)} x2={x(index)} y1={top*.3} y2={bottom} stroke="#9db2c9" strokeDasharray="3 4"/>
   {bars?visible.map(([div,buy,total],i)=><g key={i} data-year={rows[i].date} opacity={i===index?1:.78}>
     {[div,buy].map((v,j)=>{
       if(v==null)return null
       const base=j?div??0:0
       const partial=focus==null&&total==null
       if(v===0)return base===0&&!div&&!buy?<circle key={j} cx={x(i)} cy={bottom} r={3} fill={colors[j]}/>:null
       return <rect key={j} x={x(i)-bw/2} y={y(base+v)} width={bw} height={Math.max(.7,y(base)-y(base+v))}
        fill={colors[j]} fillOpacity={partial ? .2 : 1} stroke={colors[j]} strokeDasharray={partial?'4 3':undefined}/>
     })}
     {div==null&&buy==null&&<text x={x(i)} y={bottom-font*.5} textAnchor="middle">—</text>}
   </g>):names.map((name,j)=>(focus==null||focus===j)&&<g key={name} data-line={name} stroke={colors[j]}>
     <path d={values.map((vals,i)=>{
       const v=vals[j]
       if(v==null)return ''
       const join=i>0&&values[i-1][j]!=null&&days(rows[i].date)-days(rows[i-1].date)<424
       return (join?'L':'M')+x(i)+','+y(v)
     }).join(' ')} fill="none" strokeWidth={font*(j===2 ? .22 : .16)} strokeLinejoin="round" strokeDasharray={j===1?'6 4':undefined}/>
     {values.map((vals,i)=>vals[j]!=null&&<circle key={i} cx={x(i)} cy={y(vals[j]!)} r={font*(index===i ? .33 : .205)}
      fill={index===i?'#101a26':colors[j]} strokeWidth={font*.14}/>)}
   </g>)}
   {rows.map((row,i)=>((i%skip===0&&rows.length-1-i>=skip)||i===rows.length-1)&&
    <text key={row.date} x={x(i)} y={bottom+font*1.48} textAnchor="middle">{String(row.date).slice(0,4)}</text>)}
 </svg>
}

export default function Payouts({rows,currency,cik,table,active,locked,lock,onPoint,reset,hasHistory,otherCurrency}:Props){
 const container=useRef<HTMLDivElement>(null)
 const [width,resize]=useState(720)
 const [basis,choose]=useState<Basis>('net')
 const [series,select]=useState<number|null>(null)
 const short=useWideScreen('(max-height: 980px) and (min-width: 1500px)')
 useEffect(()=>{
   const observer=new ResizeObserver(([entry])=>resize(Math.max(260,Math.round(entry.contentRect.width))))
   observer.observe(container.current!)
   return ()=>observer.disconnect()
 },[])
 const match=rows.findIndex(row=>row.date===active)
 const index=match<0?rows.length-1:match
 const cur=rows[index]
 const focus=series!=null&&rows.some(row=>row.amounts[series]!=null)?series:null
 const factor=scale(rows)
 const unit=scaleLabel(factor,currency)
 const scaled=rows.map(row=>row.amounts.map(v=>v==null?null:v/factor))
 const rates=rows.map(row=>payoutRates(row,basis))
 const {label,names}=bases[basis]
 const capital=basis==='cap'
 const denominator=capital?'期末時価総額（概算）':label
 const height=short?112:Math.round(Math.min(335,Math.max(148,width*.305)))
 const plot={rows,index,width,height,lock,onPoint,focus}
 const partial=rows.some(row=>hasCash(row)&&row.amounts[2]==null)
 const unavailable=capital?(currency==='USD'?'支払額と期末時価総額がそろう期がありません。':currency+' 建ての開示額と米ドル建ての時価総額は比較できません。')
   :'支払額と正の'+label+'がそろう期がありません。'
 return <div className="pay" ref={container}>
   {!rows.some(hasCash)?<div className="cp-nodata">
    {hasHistory?'この期間は株主還元のデータがありません。全期間を選ぶと過去の値を確認できます。':
     currency+' 建ての通期の配当支払額・自社株買い額は未収録です。'}
    {otherCurrency&&<p>表示通貨を「{otherCurrency} 開示」に切り替えると過去の実績を確認できます。</p>}
    <p>未収録の期は無配や買い戻しゼロとは判断できません。</p>
   </div>:<>
    <div className="pay-title">
     <h3>株主還元額</h3><small>通期 · {unit}</small><div className="spacer"/>
     {locked!=null?<button className="secondary active" onClick={reset}>{when(cur.date)} 固定を解除 <X size={12}/></button>:<strong>{when(cur.date)} 期</strong>}
    </div>
    <div className="pay-read" role="group" aria-label="グラフに表示する還元額">
     {amounts.map((label,i)=>{
       const all=i===2,selected=all?focus==null:focus===i
       const action=all?'配当と自社株買いを両方表示':label+'だけを表示'
       return <button key={label} style={{color:colors[i]}} aria-pressed={selected} aria-label={action}
        title={selected&&!all?'両方を表示':action} disabled={!all&&!rows.some(row=>row.amounts[i]!=null)}
        onClick={()=>select(all||selected?null:i)}>
         <small>{!all&&<i/>}{label}</small><b>{money(cur.amounts[i],factor)}</b>
       </button>
     })}
    </div>
    <PayoutPlot {...plot} names={amounts} values={scaled} bars unit={unit}/>
    {partial&&focus==null&&<small className="pay-partial">点線の棒は片方の金額のみ。両方がそろう期だけ合計を表示します。</small>}
    <div className="pay-title pay-basis">
     <h3>還元の割合</h3><div className="spacer"/>
     <div className="cp-switch" role="group" aria-label="株主還元の比較基準">
      {(Object.keys(bases) as Basis[]).map(b=><button key={b} aria-pressed={basis===b} onClick={()=>choose(b)}>対{bases[b].label}</button>)}
     </div>
    </div>
    <div className="pay-read pay-rates">{names.map((name,i)=><div key={i} style={{color:focus==null||focus===i?colors[i]:'var(--muted)'}}>
      <small><i/>{name}</small><b>{percent(rates[index][i])}</b>
    </div>)}</div>
    {rates.some(r=>focus==null?r.some(v=>v!=null):r[focus]!=null)?<PayoutPlot {...plot} values={rates} names={names} unit="%"/>:<div className="cp-nodata">{unavailable}</div>}
    <div className="pay-source">
     <span>{denominator}　<b>{money(cur[basis],factor)} {unit}</b></span>
     {filings(cur,cik)}
    </div>
    {table&&<div className="cp-table"><table>
     <caption>通期 · 百万 {currency} ／ 比率の分母は{denominator}</caption>
     <thead><tr>{['期末日',...amounts,denominator,...names].map(k=><th key={k}>{k}</th>)}</tr></thead>
     <tbody>{[...rows].reverse().map(row=><tr key={row.date} className={row.date===cur.date?'cp-focus':''} onPointerEnter={()=>onPoint(row.date)} onPointerLeave={()=>onPoint(null)}>
      <td><button onClick={()=>lock(row.date)}>{when(row.date)}</button></td>
      {[...row.amounts,row[basis]].map((v,j)=><td key={j}>{format(v,3)}</td>)}
      {payoutRates(row,basis).map((v,j)=><td key={j}>{percent(v)}</td>)}
     </tr>)}</tbody>
    </table></div>}
    <div className="pay-note">
     <p>配当と自社株買いの現金支払額を、それぞれ同じ期の{denominator}で割ります。{basis==='fcf'?'FCFは営業CFから設備投資等を引いた額です。':capital?'利回りは発行体全体の実績に基づく概算です。':'総還元性向は両方の合計が純利益に占める割合です。'}</p>
     <p>分母がゼロ以下の比率と未収録の値は「—」。上の金額を選ぶと表示を絞れます。グラフをクリックして期を固定し、左右キーで移動できます。</p>
    </div>
   </>}
 </div>
}
