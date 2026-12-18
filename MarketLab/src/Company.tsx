import {useEffect,useMemo,useState,type ReactNode} from 'react'
import {ArrowUpRight,Building2,ChevronLeft,ChevronRight,ExternalLink,Table2,UsersRound,X} from 'lucide-react'
import {compact,num,usd,statementBasis,type Financials,type FinanceRow,type Row} from './model'
import type {Financial} from './Network'
import Overlay from './Overlay'
import Payouts,{PayoutSummary} from './Payouts'
import {payoutHistory,type Payouts as PayoutData} from './payoutModel'
import {multiple,valuationHistory,type Capitalization} from './Valuation'
import {useWideScreen} from './Workspace'
import Leadership from './Leadership'
import type {Pair,Rule} from './Productivity'
import './company.css'

type CurrencyPeriods={currency:string,periods:Financial[]}
type StatementSource=[number,string,string?]
export type Profile={
 industry?:string,summary?:string,staff:[number,number][],staffURL?:string,staffClass?:string,pairs?:Record<number,Pair>,
 y?:CurrencyPeriods,q?:CurrencyPeriods,s?:CurrencyPeriods,caps?:Capitalization[],report?:{form:string,url:string,note:string,continuity?:string},
 overview?:Partial<Record<Period,[string,string]>>,statementSources?:Record<string,Record<number,StatementSource[]>>,zeroSales?:[number,string],
 submission?:[form:string,filed:string,accession:string],statementCik?:string,fdic?:string,initial?:[start:string,end:string,net:number],
 fundAssets?:[end:string,usd:number,accession:string][],
 shareClasses?:{note:string,urls:Record<number,string>},payouts?:PayoutData,incomeFilings?:Record<number,string>
}
const periods={y:'通期',s:'半期',q:'四半期'}
type Period=keyof typeof periods
const displays={grid:'4分割',overlay:'重ね表示',multiples:'PER・PSR',payouts:'株主還元'}
type Display=keyof typeof displays
const salesSources={bank:'利息費用控除後の収益',bankSum:'純金利収入＋非金利収入',utility:'規制・非規制事業の営業収益合計',tax:'税込の契約収益',gross:'売上総利益＋売上原価',filing:'提出書類の売上高',report:'個別の開示資料'}
type Point={date:number,values:(number|null)[],source?:number}
type CardProps={title:string,points:Point[],names:string[],colors:string[],mode:'money'|'pct'|'count'|'per'|'multiple',currency:string,
 active:number|null,onPoint:(d:number|null)=>void,lock:(d:number)=>void,quarter?:boolean,half?:boolean,bars?:boolean,options?:ReactNode,empty?:ReactNode}
const mint='#52d9be',blue='#71b6ff',gold='#f4bd78',violet='#bba5ff'
const when=(d:number)=>String(d).replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3')
const time=(d:number)=>Date.parse(when(d))/86400000
const month=(d:number)=>when(d).slice(0,7)
const margin=(v:number|null,s:number|null)=>s!=null&&s>0&&v!=null?100*v/s:null
const numbers=(xs:(number|null)[])=>xs.filter((v):v is number=>v!=null&&Number.isFinite(v))
const workforce='https://companiesmarketcap.com/largest-companies-by-number-of-employees/'
function preferLocal(usd:Financial[],local:CurrencyPeriods,fin?:FinanceRow){
 const foreign=local.periods
 const a=usd.at(-1),b=foreign.at(-1)
 if(!a||!b)return !!b
 if(Math.abs(time(a[0])-time(b[0]))>16)return b[0]>a[0]
 const salesUSD=usd.findLast(r=>r[1]!=null),salesLocal=foreign.findLast(r=>r[1]!=null)
 if(!salesUSD||!salesLocal){
   if(!!salesLocal!==!!salesUSD)return !!salesLocal
 }else if(salesLocal[0]!==salesUSD[0])return salesLocal[0]>salesUSD[0]
 if(a[0]!==b[0])return b[0]>a[0]
 return !!fin?.note.includes(local.currency+'建て')
}
const filingURL=(cik:string,id:string)=>'https://www.sec.gov/Archives/edgar/data/'+Number(cik)+'/'+id.replaceAll('-','')+'/'+id+'-index.htm'
function OtherFiling({profile,cik}:{profile:Profile,cik:string}){
 const report=profile.submission!
 const initial=profile.initial,assets=profile.fundAssets
 return <section className="cp-other-report">
   <h3>{initial?'初回決算（変則期）':assets?'ファンドの開示':report[0].startsWith('424B')?'上場時の目論見書':'提出資料'}</h3>
   {initial?<><strong>純利益　{num(initial[2])} USD</strong>
     <span>{initial[0]} 〜 {initial[1]}。通常の四半期より短いため、期間比較から除いています。</span></>:
    assets?<><strong>1株当たり純資産（NAV）</strong>
     {assets.slice(-4).map(([day,value,id])=><a key={day} href={filingURL(cik,id)} target="_blank" rel="noreferrer">{day}　{num(value,4)} USD <ExternalLink size={12}/></a>)}
     <span>売上高や利益の定期決算は未収録です。</span></>:
    <span>比較できる通期・半期・四半期の数値は未収録です。</span>}
   <a href={filingURL(cik,report[2])} target="_blank" rel="noreferrer">{report[0]}　{report[1]} 提出 <ExternalLink size={12}/></a>
 </section>
}
function StatementLinks({sources,day,overview,cik,ticker,fdic}:{sources:StatementSource[],day:number,overview?:[string,string],cik?:string|null,ticker:string,fdic?:string}){
 return <div className="cp-sources">
   <strong>{when(day)} の補足資料</strong>
   {sources.map(([mask,id,prior])=><span key={id+(prior??'')}>
     {['売上高','営業利益','FCF','設備投資等','純利益'].filter((_,i)=>mask&(1<<i)).join('・')}
     {id==='yahoo'||id==='operating'?<a href={'https://finance.yahoo.com/quote/'+ticker.replaceAll('.','-')+'/financials/'} target="_blank" rel="noreferrer">Yahoo Finance{id==='operating'?'（営業収益）':''} <ExternalLink size={11}/></a>:
       id==='overview'&&overview?<a href={overview[0]} target="_blank" rel="noreferrer" title={'集計の更新日 '+overview[1]}>Stock Analysis <ExternalLink size={11}/></a>:
       id==='fdic'?<a href={fdic} target="_blank" rel="noreferrer">FDIC 銀行報告書 <ExternalLink size={11}/></a>:
       cik&&<><a href={filingURL(cik,id)} target="_blank" rel="noreferrer">SEC提出書類 <ExternalLink size={11}/></a>
       {prior&&<>− <a href={filingURL(cik,prior)} target="_blank" rel="noreferrer">前期までの累計 <ExternalLink size={11}/></a></>}</>}
   </span>)}
 </div>
}
const country=(s:string)=>({'United States':'米国','Japan':'日本','Canada':'カナダ','China':'中国','Taiwan':'台湾','Netherlands':'オランダ','Germany':'ドイツ','United Kingdom':'英国','Ireland':'アイルランド','France':'フランス','Switzerland':'スイス','Brazil':'ブラジル','Israel':'イスラエル','Singapore':'シンガポール','India':'インド'} as Record<string,string>)[s]||s
function description(r:Row,p?:Profile){
 return p?.summary||r.sbi?.description||r.seed?.scarce_asset||null
}
function mini(values:(number|null)[],fill:string){
 const data=values.slice(-8),real=numbers(data)
 if(real.length<2)return null
 const min=Math.min(...real,0),span=(Math.max(...real,0)-min)||1
 return <svg aria-hidden="true" viewBox="0 0 80 24">{data.map((v,i)=>v==null?null:
  <rect key={i} x={80-(data.length-i)*10} width="7" y={1+22*(1-(Math.max(0,v)-min)/span)} height={Math.max(.7,22*Math.abs(v)/span)} rx="1" fill={v<0?'#f38e9f':fill} opacity={.44+.56*(i+1)/data.length}/>)}</svg>
}
type Basic={r:Row,p?:Profile,fin?:FinanceRow,data?:Financials}
export function CompanyBrief({r,p,fin,data,open,openPeople}:Basic&{open:()=>void,openPeople:()=>void}){
 const staff=fin?.values.employees
 const usdYears=r.market?data?.network?.h[r.ticker]?.y||[]:[]
 const annual=p?.y&&preferLocal(usdYears,p.y,fin)?p.y:{periods:usdYears,currency:'USD'}
 const last=annual.periods.findLast(row=>row[1]!=null)
 const desc=description(r,p)
 return <div className="detail-part cp-brief">
  <button className="cp-open" onClick={open}>企業概要・決算推移 <ArrowUpRight size={15}/></button>
  {data?.leadership&&<button className="cp-open cp-people" onClick={openPeople}>創業者・CEOを確認 <span className="truncate">{r.leaders?.[0]?.name}</span><ArrowUpRight size={15}/></button>}
  <p title={desc||p?.industry||''}>{desc||p?.industry||r.market?.industry||'個別の事業説明は未収録です。'}</p>
  <div><small>従業員数</small>{mini(p?.staff.map(row=>row[1])||[],violet)}<b>{staff!=null?num(staff)+'人':'—'}</b></div>
  <div><small>通期売上{last&&' · '+month(last[0])}</small>{mini(annual.periods.map(row=>row[1]),mint)}<b>{last&&last[1]!=null?(annual.currency==='USD'?usd(last[1]*1e6):compact(last[1]*1e6)+' '+annual.currency):'—'}</b></div>
  {fin&&<div title={r.market?.valuationIssue||'表示中の時価総額と通期実績から計算'}><small>実績PER</small><b>{multiple(fin.values.pe_trailing)}</b><small>PSR</small><b>{multiple(fin.values.psr_derived)}</b></div>}
 </div>
}
function scaleUnit(n:number,mode:CardProps['mode'],currency:string){
 if(mode==='multiple')return {unit:'倍',factor:1}
 if(mode==='pct')return {unit:'%',factor:1}
 if(mode==='count')return {unit:'人',factor:1}
 if(mode==='per')return {unit:currency,factor:1}
 return n>=1000?{unit:'億 '+currency,factor:100}:{unit:'百万 '+currency,factor:1}
}
function TrendCard({title,points,names,colors,mode,currency,active,onPoint,lock,quarter,half,bars,options,empty}:CardProps){
 const vals=numbers(points.flatMap(p=>p.values))
 const hasData=vals.length>0
 const {unit,factor}=scaleUnit(Math.max(...vals.map(Math.abs),0),mode,currency)
 const lo=Math.min(...vals,0),hi=Math.max(...vals,0)||(!lo?1:0)
 const span=hi-lo
 const X=(i:number)=>58+406*(i+.5)/Math.max(1,points.length)
 const Y=(v:number)=>123-110*(v-lo)/span
 const bw=Math.min(39,255/Math.max(points.length,1))
 const format=(v:number|null|undefined)=>v==null?'—':num(v/factor,mode==='multiple'?(v<.01?5:2):mode==='count'||mode==='per'?0:Math.abs(v/factor)<1?3:1)
 const ix=points.findIndex(p=>p.date===active)
 const read=ix<0?points.length-1:ix
 const cur=points[read]
 const prev=cur?points.findLast(p=>time(cur.date)-time(p.date)>=345&&time(cur.date)-time(p.date)<=385):null
 const current=cur?.values[0],prior=prev?.values[0]
 const delta=prior!=null&&current!=null?(mode==='pct'?current-prior:prior>0?100*(current/prior-1):null):null
 const step=Math.max(1,Math.ceil((points.length-1)/4))
 const ticks=points.map((p,i)=>i===0||i===points.length-1||i%step===0&&(points.length-1-i)>=step*.6)
 const near=(e:React.PointerEvent<SVGSVGElement>|React.MouseEvent<SVGSVGElement>)=>{
  const b=e.currentTarget.getBoundingClientRect()
  const dx=((e.clientX-b.left)/b.width*476-58)/406
  return points[Math.min(points.length-1,Math.max(0,Math.floor(dx*points.length)))].date
 }
 return <div className="cp-card" data-card={title}>
  <div className="cp-card-title"><h3>{title}</h3>{options}<span className="spacer"/><small>{unit}</small></div>
  {!hasData?(empty||<div className="cp-nodata">この期間の数値は未収録です。</div>):<>
   <div className="cp-reading">{names.map((n,k)=><span key={n} style={{color:colors[k]}}><small>{n}</small> <b>{format(cur?.values[k])}</b></span>)}
    {delta!=null&&<span className={'cp-delta '+(delta>=0?'pos':'neg')}>{names.length>1?'営業':''}{quarter?'前年同期':'前年'}比 {delta>0?'+':''}{num(delta,1)}{mode==='pct'?'pt':'%'}</span>}
    <small>{cur?when(cur.date):''}{cur?.source===1?' *':cur?.source===2?' IFRS':''}</small>
   </div>
   <svg className="cp-plot" viewBox="0 0 476 152" role="slider" tabIndex={0} aria-label={title+'の表示時点'} aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={read+1}
    aria-valuetext={(cur?when(cur.date):'')+' '+names.map((n,i)=>n+' '+format(cur?.values[i])+' '+unit).join(' ')}
    onPointerMove={e=>onPoint(near(e))} onPointerLeave={()=>onPoint(null)} onClick={e=>lock(near(e))}
    onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();const idx=Math.min(points.length-1,Math.max(0,read+(e.key==='ArrowLeft'?-1:1)));if(idx!==read)lock(points[idx].date)}}}>
    {[lo,lo+span/2,hi].map(v=><g key={v}><line x1="58" x2="464" y1={Y(v)} y2={Y(v)} stroke="#2a3c4d" strokeDasharray="3 4"/>
      <text x="52" y={Y(v)+4} textAnchor="end">{Math.abs(v/factor)<10000?num(v/factor,Math.abs(v/factor)<10?2:1):compact(v/factor,1)}</text></g>)}
    <line x1="58" x2="464" y1={Y(0)} y2={Y(0)} stroke="#46586b"/>
    {ix>=0&&<line x1={X(ix)} x2={X(ix)} y1="6" y2="126" stroke="#a6b8c9" strokeDasharray="3 3"/>}
    {names.map((name,k)=><g key={name}>
     {!bars&&<path d={points.map(({values,date},i)=>{
       const v=values[k],p=points[i-1]
       if(v==null)return ''
       const segment=p&&p.values[k]!=null&&time(date)-time(p.date)<(half?220:quarter?132:424)
       return (segment?'L':'M')+X(i)+','+Y(v)
     }).join(' ')} stroke={colors[k]} strokeWidth="2.4" strokeLinejoin="round" fill="none"/>}
     {points.map(({date,values,source},i)=>{
        const v=values[k]
        if(v==null)return null
        const hit=i===read
        const c=bars&&v<0?'#fc8e9e':colors[k]
        return bars?<rect key={date} x={X(i)-bw/2} y={Y(Math.max(0,v))} width={bw} height={Math.max(.85,Math.abs(Y(v)-Y(0)))} rx={Math.min(3,bw/4)}
         fill={c} stroke={source===1?c:'none'} fillOpacity={source===1 ? .16 : hit ? .96 : .52} strokeDasharray="3 2"/>:
         <circle key={date} cx={X(i)} cy={Y(v)} r={hit?4:points.length>24?2:3} stroke={c} strokeWidth="1.5" fill={source===1?'#101b27':hit?'white':c}/>
     })}
    </g>)}
    {points.map((p,i)=>ticks[i]&&<text key={p.date} x={X(i)} y="143" textAnchor="middle">{quarter?month(p.date).slice(2).replace('-','/'):month(p.date).slice(0,4)}</text>)}
   </svg>
  </>}
 </div>
}
function cohort(r:Row,fin:FinanceRow|undefined,all:Row[]){
 const available=all.filter(v=>v.finance?.values.employees!=null&&v.finance.cik!==fin?.cik)
 const industry=r.market?.industry
 const peers=available.filter(v=>industry&&v.market?.industry===industry)
 const sector=available.filter(v=>r.market?.sector&&v.market?.sector===r.market.sector)
 const [pool,name]=peers.length>=8?[peers,'同業種'] as const:sector.length>=8?[sector,'セクター'] as const:[available,'全業種'] as const
 const seen=new Set<string>()
 const members=pool.filter(v=>{
   const key=v.finance?.cik||v.id
   if(seen.has(key))return false
   seen.add(key);return true
 }).sort((a,b)=>a.finance!.values.employees!-b.finance!.values.employees!)
 const median=members.length?(members[Math.floor((members.length-1)/2)].finance!.values.employees!+members[Math.floor(members.length/2)].finance!.values.employees!)/2:null
 return {members,median,name}
}
function StaffComparison({company,group}:{company:FinanceRow|undefined,group:ReturnType<typeof cohort>}){
 const n=company?.values.employees
 if(!group.median||n==null)return <div className="cp-nodata">従業員数は未収録です。</div>
 const max=Math.max(n,group.median)
 return <div className="cp-compare">
  <small>従業員規模 · {group.name} {num(group.members.length)}社と比較</small>
  {[[company!.ticker,n],[group.name+'中央値',group.median]].map(([s,v])=><div key={s}><div><span>{s}</span><b>{num(Number(v))}人</b></div><i><em style={{width:100*Number(v)/max+'%'}}/></i></div>)}
  <small>測定日・雇用形態の差を含む</small>
 </div>
}

function annualCount(p:Profile|undefined){return new Map(p?.staff||[])}
export function useCompanyView(){
 const [period,setPeriod]=useState<Period>('y')
 const [display,layer]=useState<Display>('grid')
 const [range,setRange]=useState(10)
 const [cash,setCash]=useState('margin')
 const [staffKey,setStaffKey]=useState('people')
 const [table,showTable]=useState(false)
 return {period,setPeriod,display,layer,range,setRange,cash,setCash,staffKey,setStaffKey,table,showTable}
}
type CompanyProps=Basic&{settings:ReturnType<typeof useCompanyView>,comparison:Rule|null,universe:Row[],list:Row[],move:(r:Row)=>void,close:()=>void,tools?:ReactNode,people:string|null,setPeople:(name:string|null)=>void,choices:Row[]}
export default function Company({r,p,fin,data,comparison,settings,universe,list,move,close,tools,people,setPeople,choices}:CompanyProps){
 const db=r.market?data?.network?.h[r.ticker]:undefined
 const desc=description(r,p)
 const {period,setPeriod,display,layer,range,setRange,cash,setCash,staffKey,setStaffKey,table,showTable}=settings
 const valuation=display==='multiples'
 const payouts=display==='payouts'
 const [money,setMoney]=useState('auto')
 const [locked,pin]=useState<number|null>(null),[peek,point]=useState<number|null>(null)
 useEffect(()=>{pin(null);point(null);setMoney('auto')},[r.id])
 useEffect(()=>{
   if(comparison){
     layer('overlay');setRange(-comparison.years);setPeriod('y');setMoney('auto');pin(null);point(null)
   }
 },[comparison])
 const has=(f:Period)=>!!(p?.[f]?.periods.length||(f!=='s'&&db?.[f].length))
 const order:Period[]=period==='y'?['y','q','s']:period==='q'?['q','s','y']:['s','q','y']
 const freq=payouts?'y':order.find(has)??'y'
 const quarter=freq!=='y',half=freq==='s'
 const extra=p?.[freq],standard=freq==='s'?[]:db?.[freq]||[]
 const matched=range<0&&!quarter?p?.pairs?.[-range]:undefined
 const onlyPayoutCurrency=payouts&&p?.payouts&&Object.keys(p.payouts).length===1?Object.keys(p.payouts)[0]:undefined
 const preferred=onlyPayoutCurrency??matched?.[2]
 const alt=extra&&(!standard.length||money==='local'||
   (money==='auto'&&(preferred?preferred===extra.currency:preferLocal(standard,extra,fin))))
 const currency=alt?extra.currency:'USD'
 const full=alt?extra.periods:standard
 const multiples=useMemo(()=>valuationHistory(full,quarter,currency,p?.caps,half),[full,quarter,currency,p?.caps,half])
 const tall=useWideScreen('(min-width: 1800px) and (min-height: 1080px)')
 const six=tall&&Array.from(multiples.values()).some(v=>v.per!=null||v.psr!=null)
 const showMultiples=valuation||(display==='grid'&&six)
 const n=range===0?Infinity:range<0?-range+1:freq==='q'?range*2:range
 const view=matched&&currency===matched[2]?full.filter(f=>f[0]>=matched[0]&&f[0]<=matched[1]):full.slice(-n)
 const distributions=!quarter&&(payouts||display==='grid')?payoutHistory(view,currency,p?.payouts,p?.caps):[]
 const series=(...functions:((f:Financial)=>number|null)[]):Point[]=>view.map(f=>({date:f[0],source:f[6],values:functions.map(fn=>fn(f))}))
 const index=list.findIndex(v=>v.id===r.id)
 function change(incr:number){if(list.length)move(list[index<0?0:(index+incr+list.length)%list.length])}
 const worker=fin?.values.employees
 const active=locked??peek
 const staff=p?.staff||[],end=staff.at(-1)?.[0]
 const staffDates=annualCount(p)
 const current=staffKey==='people'
 const staffAnnual=quarter?(p?.y&&preferLocal(db?.y||[],p.y,fin)?p.y.periods:db?.y||[]):full
 const staffCurrency=staffAnnual===p?.y?.periods?p.y.currency:'USD'
 const staffSlice=matched?staff.filter(([d])=>d>=matched[0]&&d<=matched[1]):staff.slice(-(range<0?n:range||Infinity))
 const staffPoints:Point[]=current?staffSlice.map(([date,val])=>({date,values:[val]})):
   staffAnnual.slice(-(range<0?n:range||Infinity)).map(f=>{
      const value=staffKey==='rev'?f[1]:f[2],count=staffDates.get(f[0])
      return {date:f[0],values:[value!=null&&count!=null?value*1e6/count:null]}
   })
 const group=useMemo(()=>cohort(r,fin,universe),[r,fin,universe])
 const reset=()=>{pin(null);point(null)}
 const lock=(d:number)=>{pin(last=>last===d?null:d);point(null)}
 const common={active,onPoint:point,lock,quarter,half,currency}
 const hasStaff=staff.length>0
 const subannual=current&&new Set(staffSlice.map(([d])=>Math.floor(d/10000))).size<staffSlice.length
 const meta=r.market
 const localURL=fin?.url?.startsWith('https://www.sec.gov/')?fin.url:null
 const cik=fin?.cik||p?.statementCik
 const issuer=cik?'https://www.sec.gov/edgar/browse/?CIK='+cik:null
 const opMode=cash==='margin'
 const rows=[...view].reverse()
 const salesKinds=[...new Set(view.flatMap(f=>f[7]?[salesSources[f[7]]]:[]))]
 const shareSource=p?.shareClasses?.urls[active??view.at(-1)?.[0]??0]
 const incomeSource=!quarter&&!alt&&p?.incomeFilings?.[active??view.at(-1)?.[0]??0]
 const sourceDay=locked??view.at(-1)?.[0]
 const sources=p?.statementSources?.[freq+currency]
 const latest=fin?.sec?.[freq]
 const selectedSources=sourceDay&&sources?.[sourceDay]
 const shortName=(fin?.issuer||r.name).replace(/\s+-\s+.*$| Common Stock$/i,'')
 const changeDisplay=(next:Display)=>{
   layer(next)
   point(null)
   const keepAnnual=period==='y'&&(payouts||next==='payouts')&&view.some(row=>row[0]===locked)
   if(!keepAnnual)pin(null)
 }
 const periodChange=(f:Period)=>{reset();if(range<0)setRange(10);setPeriod(f);setMoney('auto')}
 return <section className="cp panel" aria-label={people===null?'企業概要と決算推移':'創業者とCEOの情報'}>
  <header className="cp-head">
   <Building2 size={18}/><h2>{r.ticker}</h2><strong className="truncate" title={shortName}>{shortName}</strong>
   <div className="cp-cycle"><button aria-label="前の企業" title={tools?'前の企業 (K)':'前の企業'} disabled={!list.length||list.length===1&&index===0} onClick={()=>change(-1)}><ChevronLeft size={15}/></button>
    <small>{index<0?'選択外':num(index+1)+' / '+num(list.length)}</small>
    <button aria-label="次の企業" title={tools?'次の企業 (J)':'次の企業'} disabled={!list.length||list.length===1&&index===0} onClick={()=>change(1)}><ChevronRight size={15}/></button></div>
   <div className="spacer"/>
   {people!==null?<button className="secondary" onClick={()=>setPeople(null)}>決算に戻る</button>:<>
   <div className="cp-switch" role="group" aria-label="グラフの表示">
    {(Object.keys(displays) as Display[]).map(key=><button key={key} aria-pressed={display===key}
     onClick={()=>changeDisplay(key)}>{key==='grid'&&six?'6分割':displays[key]}</button>)}
   </div>
   {!payouts&&<div className="cp-switch" role="group" aria-label="決算の期間">
    {(Object.keys(periods) as Period[]).filter(f=>f!=='s'||has(f)).map(f=><button key={f} aria-pressed={f===freq} disabled={!has(f)} onClick={()=>periodChange(f)}>{periods[f]}</button>)}
   </div>}
   <select aria-label="決算の表示期間" value={range} onChange={e=>{setRange(+e.target.value);reset()}}>
    {range<0&&<option value={range}>{matched?-range+'年比較':n+'期'}</option>}
    <option value="5">{freq==='q'?'10':'5'}期</option><option value="10">{freq==='q'?'20':'10'}期</option><option value="0">全期間</option>
   </select>
   {extra&&standard.length>0&&<select aria-label="決算の表示通貨" value={alt?'local':'usd'} onChange={e=>{setMoney(e.target.value);reset()}}>
     <option value="local">{extra.currency} 開示</option><option value="usd">USD 開示</option>
   </select>}
   <button className={'secondary '+(table?'active':'')} aria-pressed={table} onClick={()=>showTable(!table)}><Table2 size={14}/>数値表</button>
   </>}
   <button className="icon-action" aria-label="企業概要を閉じる" onClick={close}><X size={17}/></button>
  </header>
  {people!==null&&data?.leadership&&<Leadership r={r} selected={people} select={setPeople} asOf={data.leadership.asOf} choices={choices} move={move} issuer={issuer}/>}
  <div className="cp-financials" style={{display:people===null?'contents':'none'}}>
  {tools}
  <div className="cp-body">
   <div className="cp-info">
    <div><h3>事業概要</h3>
     <div className="cp-class"><span>{r.groups.sector}</span>{p?.industry&&<span title={meta?.industry||''}>{p.industry}</span>}</div>
     <p>{desc||'個別の事業説明は未収録です。'}</p>
     {desc&&<small>{p?.summary?'事業の要約':r.sbi?.description?'SBI掲載の説明':'旧調査の事業メモ'}</small>}
    </div>
    <div className="cp-meta">
     {[['市場',r.exchange],['国・地域',country(r.groups.country)],['IPO年',meta?.ipoYear||'—'],['時価総額',meta?.cap?usd(meta.cap):'—']].map(([key,val])=><div className="flexline" key={key}><span>{key}</span><b>{val}</b></div>)}
     {fin&&<><div className="flexline"><span>実績PER</span><b>{multiple(fin.values.pe_trailing)}</b></div>
      <div className="flexline"><span>PSR</span><b>{multiple(fin.values.psr_derived)}</b></div>
      <small>{meta?.capReference?'時価総額は '+meta.capReference+' の参考値':'市況'} {meta?.capDay||'未取得'}{fin.end&&fin.form!=='10-Q'&&<span> · {fin.end}期</span>}</small>
      {fin.comparison&&<details><summary>† 比較表の決算補足</summary>
        {Object.entries(fin.comparison).map(([k,item])=><div key={k}>
          {k==='y'?'通期':'四半期'}　{statementBasis(item)}
          <small>{item.fields.map(key=>data?.axes.find(a=>a.key===key)?.label).filter(Boolean).join('・')}</small>
        </div>)}
        <small>比較用の補足額は自動評価に使いません。</small>
      </details>}
      {meta?.basis&&<details><summary>評価の基準日</summary>
       {([['株価',meta.basis.price,''],['名簿市況',meta.basis.directory,''],['通期',meta.basis.annual,meta.basis.annualUrl],
          [meta.basis.shareBasis==='estimate'?'株数（推計）':'株数',meta.basis.shares,meta.basis.shareUrl],['純負債',meta.basis.balance,meta.basis.balanceUrl]]).map(([k,d,url])=>
          <div key={k}>{k}　{url?<a href={url} target="_blank" rel="noreferrer">{d||'未取得'}</a>:d||'未取得'}</div>)}
       <small>EV・純負債比率は逆DCFと同じ残高を使います。</small>
      </details>}
      {(meta?.valuationIssue||meta?.dcfIssue)&&<small className="warn">評価保留 · {meta.valuationIssue||meta.dcfIssue}</small>}</>}
    </div>
    <div>
     <div className="cp-staff"><UsersRound size={15}/>従業員数 <span className="spacer"/><strong>{worker!=null?num(worker)+'人':'—'}</strong></div>
     {worker!=null&&<a href={p?.staffURL||workforce} target="_blank" rel="noreferrer">{end?when(end)+' · Stock Analysis'+(p?.staffClass?'（同一発行体 '+p.staffClass+'）':''):'測定日不明 · CompaniesMarketCap'} <ExternalLink size={11}/></a>}
    </div>
    {end!=null&&Date.parse(data?.asOf??'')-time(end)*86400000>548*86400000&&<small className="warn">最後の測定日は基準日の18カ月以上前です。</small>}
    {hasStaff&&<StaffComparison company={fin} group={group}/>}
    <div className="cp-links">
     {meta?.capReference==='Stock Analysis'&&<a href={'https://stockanalysis.com/stocks/'+r.ticker.toLowerCase()+'/'} target="_blank" rel="noreferrer">時価総額の出典 <ExternalLink size={11}/></a>}
     {fin?.secWaiting&&<a className="warn" href={fin.secWaiting.url} target="_blank" rel="noreferrer">SEC 数値待ち · {fin.secWaiting.form} {fin.secWaiting.filed} <ExternalLink size={11}/></a>}
     {latest&&latest.currency===currency&&<a href={latest.url} target="_blank" rel="noreferrer">
      {periods[freq]}更新 · {latest.form} {latest.filed}
      {latest.eps!=null&&<>　希薄化後EPS {num(latest.eps,3)} {currency}</>} <ExternalLink size={11}/></a>}
     {issuer&&<a href={issuer} target="_blank" rel="noreferrer">SEC提出一覧 <ExternalLink size={11}/></a>}
     {localURL&&localURL!==latest?.url&&<a href={localURL} target="_blank" rel="noreferrer">{fin?.form} {fin?.filed} <ExternalLink size={11}/></a>}
     {cik&&p?.submission&&!localURL&&<a href={filingURL(cik,p.submission[2])} target="_blank" rel="noreferrer">{p.submission[0]} {p.submission[1]} <ExternalLink size={11}/></a>}
     {p?.report&&p.report.url!==localURL&&<a href={p.report.url} target="_blank" rel="noreferrer">{p.report.form} <ExternalLink size={11}/></a>}
     {p?.report?.continuity&&<a href={p.report.continuity} target="_blank" rel="noreferrer">再編の発表 <ExternalLink size={11}/></a>}
     {(showMultiples||payouts)&&shareSource&&<a href={shareSource} target="_blank" rel="noreferrer">換算株数の出典 <ExternalLink size={11}/></a>}
     {incomeSource&&fin?.cik&&<a href={'https://www.sec.gov/Archives/edgar/data/'+Number(fin.cik)+'/'+incomeSource.replaceAll('-','')+'/'+incomeSource+'-index.htm'} target="_blank" rel="noreferrer">純利益の照合資料 <ExternalLink size={11}/></a>}
    </div>
   </div>
   {payouts?<Payouts {...common} rows={distributions} cik={fin?.cik}
     reset={reset} locked={locked} table={table} hasHistory={!!p?.payouts?.[currency]}
     otherCurrency={Object.keys(p?.payouts??{}).find(c=>c!==currency)}/>:
    display!=='grid'?<Overlay {...common} comparison={comparison} rows={view} staff={staffDates} reset={reset}
      multiples={valuation?multiples:undefined}/>:<div className={'cp-charts'+(six?' cp-six':'')}>
    {!full.length&&p?.submission&&cik?<OtherFiling profile={p} cik={cik}/>:<>
    <TrendCard {...common} title="売上高" points={series(f=>f[1])} names={['売上']} colors={[mint]} mode="money" bars
     empty={<div className="cp-nodata">{!full.length?'決算履歴は未収録です。':!view.some(f=>f[1]!=null)&&full.some(f=>f[1]!=null)?'この期間の売上高は未収録です。全期間を選ぶと、過去の値を確認できます。':'該当する売上高の開示値を確認できません。'}</div>}/>
    <TrendCard {...common} title="利益" points={series(f=>f[2],f=>f[5])} names={['営業利益','純利益']} colors={[blue,gold]} mode="money"/>
    {six&&(['per','psr'] as const).map(metric=><TrendCard {...common} key={metric} title={metric.toUpperCase()}
      points={series(f=>multiples.get(f[0])?.[metric]??null)} names={['期末概算']} colors={[metric==='per'?blue:mint]} mode="multiple"
      options={<small>{half?'直近2半期':quarter?'直近4四半期':'通期実績'}</small>}
      empty={<div className="cp-nodata">期末時価総額と正の{metric==='per'?'純利益':'売上高'}がそろう期がありません。</div>}/>)}
    <TrendCard {...common} title="収益性・投資"
      options={<select aria-label="利益率・キャッシュフローの切替" value={cash} onChange={e=>setCash(e.target.value)}>
       <option value="margin">利益率</option><option value="free">FCF</option><option value="capex">設備投資等</option>
      </select>}
      points={opMode?series(f=>margin(f[2],f[1]),f=>margin(f[5],f[1])):cash==='free'?series(f=>f[3]):series(f=>f[4])}
      names={opMode?['営業利益率','純利益率']:[cash==='free'?'FCF':'投資額']} colors={opMode?[blue,gold]:[mint]} mode={opMode?'pct':'money'} bars={!opMode}/>
    </>}
    <TrendCard {...common} title="従業員数" quarter={subannual} half={false} currency={staffCurrency} points={hasStaff?staffPoints:[]}
     names={[current?'人数':staffKey==='rev'?'1人当たり売上':'1人当たり営業利益']} colors={[violet]} mode={current?'count':'per'} bars
     empty={hasStaff?<div className="cp-nodata">決算日と測定日が一致するデータがありません。</div>:<><StaffComparison company={fin} group={group}/><small>人数は複数時点の記録がありません。</small></>}
     options={hasStaff?<select aria-label="従業員の表示指標" value={staffKey} onChange={e=>{setStaffKey(e.target.value);reset()}}>
       <option value="people">人数推移</option><option value="rev">売上 / 人</option><option value="op">営業利益 / 人</option></select>:undefined}/>
   </div>}
   {display==='grid'&&!quarter&&full.length>0&&<PayoutSummary rows={distributions} currency={currency} active={active} lock={lock} onPoint={point}
     open={()=>changeDisplay('payouts')}/>}
  </div>
  {!payouts&&<div className="cp-foot">
    {locked!=null?<button className="secondary active" onClick={reset}>{when(locked)} 固定を解除 <X size={11}/></button>:<span>グラフを選ぶと同日の値を固定。矢印キーで移動できます。</span>}
    <span>{!valuation&&'従業員は測定日別、1人当たりは期末日一致分。'}{freq==='q'&&' * は通期と第1〜3四半期の差額。'} 欠損は空欄または「—」。</span>
    {half&&<span>半年ごとの実績。四半期への分割は行いません。</span>}
    {!full.length&&p?.submission&&display!=='grid'&&<span className="warn">「4分割」で提出資料を確認できます。</span>}
    {p?.statementCik&&<span className="warn">銘柄変更前の実績を含みます。現在の時価総額による倍率は保留しています。</span>}
    {sources&&<span>数値表の † は補足のある期です。日付を固定すると資料が切り替わります。{p?.overview?.[freq]&&'Stock Analysis の純利益は普通株主帰属分です。'}</span>}
    {p?.fdic&&<span>FDIC の収益は純金利収入と非金利収入の合計です。</span>}
    {p?.zeroSales&&!quarter&&sourceDay===p.zeroSales[0]&&<span title={p.zeroSales[1]}>年次報告書に売上なしと明記された期は、売上高を0と表示しています。</span>}
    {selectedSources&&<StatementLinks sources={selectedSources} day={sourceDay!} overview={p?.overview?.[freq]} cik={cik} ticker={r.ticker} fdic={p?.fdic}/>}
    {display==='grid'&&six&&<span>PER・PSRは期末の終値と開示株数による概算。「PER・PSR」で計算に使った数値を確認できます。</span>}
    {salesKinds.length>0&&<span>売上の補足に{salesKinds.join('、')}を使用。</span>}
    {p?.report&&<span>{p.report.note}</span>}
    {showMultiples&&p?.shareClasses&&<span>{p.shareClasses.note}</span>}
    {matched?.[9]&&<span className="warn">比較する2期の売上タグが異なるため、増収率は抽出に使っていません。</span>}
    {alt&&<span>期末日には月末に丸められた日付を含みます。</span>}
    {active!=null&&display==='grid'&&<span>同日データのないグラフには直近値を表示します。</span>}
  </div>}
  {table&&!payouts&&<div className="cp-table"><table>
    <caption>{freq==='q'?'単独四半期':periods[freq]}決算　百万 {currency} ／ 従業員は同日測定分</caption>
    <thead><tr>{['期末日',...(showMultiples?['期末PER','期末PSR','時価総額（概算）']:[]),'売上高','営業利益','純利益','営業利益率','FCF','設備投資等','従業員数'].map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{rows.map(f=><tr className={active===f[0]?'cp-focus':''} key={f[0]} onPointerEnter={()=>point(f[0])} onPointerLeave={()=>point(null)}>
     <td><button onClick={()=>lock(f[0])}>{when(f[0])}{f[6]===1?' *':f[6]===2?' IFRS':''}{sources?.[f[0]]?' †':''}</button></td>
     {showMultiples&&<><td>{multiple(multiples.get(f[0])?.per)}</td><td>{multiple(multiples.get(f[0])?.psr)}</td>
      <td>{multiples.get(f[0])?.quote?num(multiples.get(f[0])!.quote![1],3):'—'}</td></>}
     {[f[1],f[2],f[5],margin(f[2],f[1]),f[3],f[4],staffDates.get(f[0])].map((n,i)=><td key={i}>{n!=null?num(n,3)+(i===3?'%':''):'—'}</td>)}</tr>)}</tbody>
   </table>{!rows.length&&<p>決算の推移は未収録です。</p>}</div>}
  </div>
 </section>
}
