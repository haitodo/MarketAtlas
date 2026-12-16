import {useState} from 'react'
import {ArrowRightLeft,ExternalLink} from 'lucide-react'
import type {Financials,Row} from './model'
import {num} from './model'
import {annualWindow} from './trends'
import {Pin} from './Panels'

type Window=ReturnType<typeof annualWindow>
type Kind='sales'|'op'|'fcf'
const colors=['#65e3c4','#ffbf75']
const when=(d:number)=>String(d).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2')
const x=(i:number)=>5+i*30
const periods=['3期前','2期前','前期','直近']

function HistoryLine({windows,kind,step,move}:{windows:Window[],kind:Kind,step:number,move:(n:number)=>void}){
  const lines=windows.map(w=>w?.years.map(p=>{
    if(kind==='sales')return 100*p[1]!/w.years[0][1]!
    const amount=p[kind==='op'?2:3]
    return amount==null?null:100*amount/p[1]!
  })??[])
  const points=lines.flat().filter((n):n is number=>n!=null)
  if(!points.length)return <div className="mx-no-line">比較できる4期の履歴がありません</div>
  const min=Math.min(...points),max=Math.max(...points)
  const y=(n:number)=>max===min?50:90-80*(n-min)/(max-min)
  const label=(v:number|null|undefined)=>v==null?'—':num(v,1)+(kind==='sales'?'':'%')
  return <div className="mx-line">
    <div className="mx-line-values">
      <b>{kind==='sales'?'売上高（3期前＝100）':kind==='op'?'営業利益率':'FCF率'}</b>
      {lines.map((l,i)=><span key={i} style={{color:colors[i]}}>{label(l[step])}</span>)}
    </div>
    <div className="mx-graph">
      <small style={{top:y(max)+'%'}}>{label(max)}</small>
      {min!==max&&<small style={{top:y(min)+'%'}}>{label(min)}</small>}
      <div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[10,50,90].map(t=><path key={t} d={'M0 '+t+' H100'} stroke="#293d50"/>)}
          <path d={'M'+x(step)+' 0 V100'} stroke="#6f8497" strokeDasharray="3 4"/>
          {lines.map((line,j)=><path key={j} stroke={colors[j]} strokeWidth="2.5" fill="none"
            d={line.map((n,i)=>n==null?'':(line[i-1]==null?'M':'L')+x(i)+' '+y(n)).join(' ')}/>)}
        </svg>
        {lines.map((line,j)=>line.map((n,i)=>n!=null&&<i key={j+'-'+i}
          style={{top:y(n)+'%',left:x(i)+'%',backgroundColor:colors[j]}}/>))}
        {periods.map((name,i)=><button key={name} type="button" aria-pressed={step===i} style={{left:x(i)+'%'}}
          onMouseEnter={()=>move(i)} onFocus={()=>move(i)} onClick={()=>move(i)}
          aria-label={name+'の'+(kind==='sales'?'売上指数':'利益率')+' '+lines.map(l=>label(l[i])).join(' / ')}>{name}</button>)}
      </div>
    </div>
  </div>
}

export default function PeerHistory({data,base,other,anchor,detail}:{
  data:Financials,base:Row,other?:Row,anchor:(r:Row)=>void,detail:(r:Row)=>void
}){
  const [step,move]=useState(3)
  const [fcf,setFCF]=useState(false)
  const pair=other?[base,other]:[base]
  const windows=pair.map(r=>r.finance&&annualWindow(data,r.finance))
  return <section className="panel mx-history">
    <div className="mx-heading"><h3>4期の推移</h3>
      <div className="segments">{['営業利益率','FCF率'].map((label,i)=>
        <button key={label} className={fcf===!!i?'active':''} aria-pressed={fcf===!!i} onClick={()=>setFCF(!!i)}>{label}</button>)}</div>
    </div>
    {pair.map((r,i)=>{
      const win=windows[i],report=data.profiles?.[r.ticker]?.report
      const link=step<2&&report?report.url:r.finance?.url
      return <div className="mx-party" key={r.id}>
        <strong style={{color:colors[i]}}>{r.ticker}</strong>
        <span className="truncate" title={r.name}>{r.name}</span>
        <span>{win?when(win.years[step][0])+' · '+win.currency:'4期不足・未照合'}</span>
        {link&&<a target="_blank" rel="noreferrer" href={link} aria-label={r.ticker+'の関連開示'} title="関連する提出書類・年次報告書"><ExternalLink size={14}/></a>}
      </div>
    })}
    <HistoryLine windows={windows} kind="sales" step={step} move={move}/>
    <HistoryLine windows={windows} kind={fcf?'fcf':'op'} step={step} move={move}/>
    <div className="mx-notes">各社の直近通期を右端にそろえています。点にカーソルを合わせると両社の決算月と値を確認できます。</div>
    {other&&<div className="mx-actions"><Pin id={other.id}/>
      <button className="secondary" onClick={()=>detail(other)}>{other.ticker} の決算</button>
      <button className="secondary" onClick={()=>anchor(other)}><ArrowRightLeft size={14}/>{other.ticker} を基準に</button>
    </div>}
  </section>
}
