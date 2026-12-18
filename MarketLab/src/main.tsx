import {useQuotes} from './Quotes'
import Earnings from './Earnings'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowLeftRight,Bookmark,ChartColumnIncreasing,ChartScatter,CircleHelp,Database,GitFork,LayoutDashboard,ListFilter,Maximize2,Minimize2,MousePointer2,PanelRightOpen,RotateCcw,SlidersHorizontal,Table2,X} from 'lucide-react'
import {available,fmt,groupNames,prepare,num,palette,similar,within,type Axis,type Brush,type Chart,type Dataset,type Group,type Row,type Scope,type Universe} from './model'
import {DataNotes,Detail,Find,Guide,Modal,orderedStocks,persist,storedMetrics,useSaved,type StockOrder} from './Panels'
import {MAX_COMPARISON_AXES} from './model'
import {StockTable} from './StockTable'
import {AxisEditor,AxisPicker} from './AxisTools'
import {Histogram,Scatter} from './Charts'
import Parallel from './Parallel'
import TreeMap from './TreeMap'
import ContextPanel from './ContextPanel'
import {customPCA} from './CustomPCA'
import './style.css'
import './finance.css'
import Network from './Network'
import Evidence,{compareReviews,type ReviewOrder,initialReview,reviewMatch,type ReviewRule} from './Evidence'
import {FileSearch,ScanSearch} from 'lucide-react'
import Benefits,{compareBenefits,type BenefitOrder,initialBenefits,benefitMatch,type BenefitRule} from './Benefits'
import Company, {CompanyBrief,useCompanyView} from './Company'
import {leadershipFilters} from './Leadership'
import {Building2,UsersRound,ContactRound} from 'lucide-react'
import Productivity,{screen,sortedHits,type StaffOrder,ruleText,productivityKeys,initialRule,type Rule} from './Productivity'
import {Box,Columns2,PanelLeft,PanelRight,Rows2,Square} from 'lucide-react'
import {CompanyFilters,FullScreenButton,PanelDivider,useWideScreen} from './Workspace'
import SpatialPlot,{type SpatialFilter} from './SpatialPlot'
import Culture,{orderByCulture} from './Culture'
import {category,cultureMatch,cultureText,emptyCulture,type CultureRule} from './cultureModel'
import {Calculator,Orbit,SlidersVertical} from 'lucide-react'
import PeerLab,{type PeerSettings} from './PeerLab'
import ReverseDcf,{type DcfDraft} from './ReverseDcf'
import {hasDcfBasis} from './dcf'
import GrowthLab,{useGrowthEntries} from './GrowthLab'
import AiOutlook,{useOutlook} from './AiOutlook'
import EntryBarriers,{initialBarrierView} from './EntryBarriers'
import {asOf as barrierDate,indexBarriers} from './barrierModel'
import {initialFilters,matches} from './outlookModel'
import StockNavigator,{adjacent,searchRows,TickerStrip} from './StockNavigator'
import {ListOrdered,ShieldCheck} from 'lucide-react'
import {filterList,standardTerms,standardView,type Launch} from './growthModel'
import {useSales} from './SalesSources'
import {archive} from './live'
import {connectSettings,storedValue} from './backup'
import DataManager from './DataManager'
import './workspace.css'
const names:{[s in Scope]:string}={market:'米国上場株',sbi:'SBI掲載',finance:'全米財務',seed:'旧調査'}
const coverageNames=['すべての銘柄','複数時点の人数あり','測定日が1日分','測定日不明','人数未収録']
const statementNames=['すべての銘柄','通期実績あり','四半期実績あり','半期実績あり','通期売上あり','通期売上が全期未収録','定期決算が未収録','通期売上が過去のみ','SEC更新あり','SEC数値待ち']
type Tab='analysis'|'table'|'saved'
type Transfer={from:Scope,ids:Set<string>}
type Selection={row:Row,leader?:string}
const clean=(item:Brush,k:string,v:[number,number]|null)=>{const next={...item};if(v)next[k]=v;else delete next[k];return next}
function axisOptions(a:Axis){return <option key={a.key} value={a.key}>{a.label}{a.log?'（対数）':''}</option>}
function recordOf(r:Row,s:Scope){return s==='seed'?r.seed:s==='sbi'?r.sbi:r.market}
function matchRow(r:Row|null,to:Universe){
 const record=r&&recordOf(r,to.scope)
 return record?to.rows.find(x=>recordOf(x,to.scope)===record)?.id:''
}
function App({d:initial}:{d:Dataset}){
 const [source,replace]=useState(initial)
 const last=useRef<Row|null>(null)
 const {d,controls,busy}=useQuotes(source,last,replace)
 const wide=useWideScreen()
 const universes=useMemo(()=>({market:prepare(d,'market'),sbi:prepare(d,'sbi'),seed:prepare(d,'seed'),finance:prepare(d,'finance')}),[d])
 const remember=useCallback((r:Row)=>{last.current=r},[])
 const [scope,change]=useState<Scope>(universes.market.rows.length?'market':'seed')
 const [tab,T]=useState<Tab>('analysis')
 const [modal,M]=useState<'info'|'guide'|null>(null)
 const [contextOpen,context]=useState(false)
 const [target,B]=useState('')
 const [transfer,pass]=useState<Transfer|null>(null)
 const [requested,R]=useState<Selection|null>(null)
 const u=universes[scope]
 const saved=useSaved(s=>s.ids)
 const pickScope=(s:Scope,t='',subset:Transfer|null=null)=>{B(t);change(s);R(null);pass(subset)}
 const finance=scope==='finance',seed=scope==='seed'
 const stamp=seed?d.seed[0]?.market_date:d.finance?.asOf
 return <div className={wide?'workspace':'standard'}>
 <header className="appbar"><div className="appbar-inner">
 <div className="brand">
 <svg width="34" height="34" viewBox="0 0 38 38" fill="none" aria-hidden="true"><g stroke="#62dfc6" strokeWidth="1.7"><circle cx="19" cy="19" r="14"/><ellipse cx="19" cy="19" rx="8" ry="16" transform="rotate(37 19 19)"/><ellipse cx="19" cy="19" rx="17.2" ry="6" transform="rotate(-26 19 19)"/></g><circle cx="30" cy="9.5" r="3.4" fill="#9bf7df" stroke="#0b141d" strokeWidth="1.2"/></svg>
 <span>Market <b>Atlas</b></span></div>
 <nav>{([['analysis','市場探索',LayoutDashboard],['table','銘柄一覧',Table2],['saved','保存銘柄',Bookmark]] as const).map(([t,label,Icon])=><button key={t} className={t===tab?'active':''} onClick={()=>T(t)}><Icon size={16}/>{label}{t==='saved'&&saved.size>0&&<em>{saved.size}</em>}</button>)}</nav>
 <div className="spacer"/><Find key={scope} rows={u.rows} pick={(row,leader)=>{R({row,leader});T('analysis')}}/>
 {d.context&&<button className="source-button context-toggle" title="外部環境" aria-label="外部環境" onClick={()=>context(true)}><ChartColumnIncreasing size={15}/><span>外部環境</span></button>}
 <button className="source-button" title="出典と指標辞書" onClick={()=>M('info')}><Database size={15}/><span>データ情報</span></button>
 {wide&&<FullScreenButton/>}
 <button className="icon-action" title="使い方" onClick={()=>M('guide')}><CircleHelp size={18}/></button>
 </div></header>
 <main>
 <div className="scope-line">
  <div className="scope-switch" aria-label="分析対象">{(Object.keys(names) as Scope[]).map(s=><button disabled={!universes[s].rows.length} key={s} className={(s===scope?'active ':'')+(s==='finance'?'finance-tab':'')} aria-pressed={s===scope}
   onClick={()=>{if(s!==scope)pickScope(s,matchRow(last.current,universes[s]))}}>{s==='finance'&&<ChartColumnIncreasing size={15}/>}{names[s]} <em>{num(tab==='saved'?universes[s].rows.filter(r=>saved.has(r.id)).length:universes[s].rows.length)}</em></button>)}</div>
  {(seed||finance)&&<div className="source-stamp">{seed?'旧調査の価格基準日':d.finance?.secVersion?'決算の最新提出日':'財務データ基準日'}　{stamp?.slice(0,10)||'不明'}</div>}
  <div className="update-tools" hidden={seed}>
   {controls}
   {source.finance?.profiles&&!archive&&<Earnings source={source} replace={replace} focus={last}/>}
   {!archive&&source.market.meta.generation!=null&&<DataManager d={d} focus={last} loading={busy}/>}
  </div>
 </div>
 {!d.finance?.rows.length&&<details className="finance-issue">
   <summary>全米財務を利用できません。{d.market.meta.financeIssue} <span>復旧手順</span></summary>
   {location.protocol==='file:'?<p>全米財務を収録した単体HTMLで開き直すか、財務データのあるPCで Start.cmd を起動してください。</p>:
    <p>サーバーを Ctrl+C で停止してください。{d.market.rows.length
      ?'全米財務が使えるPCから市場データと同じ版の market_lab.duckdb をコピーし、既存のファイルを退避して MarketLab/data に置いてください。'
      :'MarketLab/data/market.json を復元してください。'} その後、Start.cmd で起動し直してください。</p>}
 </details>}
 <Desk key={finance?'market':scope} wide={wide} d={d} u={u} universes={universes} transfer={transfer} tab={tab} changeTab={T} changeScope={pickScope} remember={remember} target={target} requested={requested} modal={M}/>
 <footer><span>Market Atlas　/　個人研究用</span><span>記号照合は暫定 · 新規買付可否は未判定 · 外部配布不可</span></footer>
 </main>
 {modal&&<Modal title={modal==='info'?'データ情報と指標辞書':'市場探索の使い方'} close={()=>M(null)}>{modal==='info'?<DataNotes d={d}/>:<Guide d={d} u={u}/>}</Modal>}
 {contextOpen&&d.context&&<Modal title="外部環境とAIの統計" close={()=>context(false)}><ContextPanel data={d.context}/></Modal>}
 </div>
}

type DeskProps={u:Universe,d:Dataset,universes:Record<Scope,Universe>,transfer:Transfer|null,tab:Tab,changeTab:(t:Tab)=>void,changeScope:(s:Scope,t?:string,subset?:Transfer)=>void,target:string,requested:Selection|null,modal:(m:'info'|'guide')=>void,remember:(r:Row)=>void}
function restoredAxes(u:Universe){
 const keys=storedMetrics(u,'comparisonAxes.'+u.scope).slice(0,MAX_COMPARISON_AXES)
 return keys.length>=2?keys:u.defaults
}
function Desk({wide,u,d,universes,transfer,tab,changeTab,changeScope,target,requested,modal,remember}:DeskProps&{wide:boolean}){
 const seed=u.scope==='seed',finance=u.scope==='finance'
 const [chart,C]=useState<Chart>(seed||finance?'scatter':'map')
 const [group,G]=useState<Group>(u.groups[0])
 const [groups,GS]=useState<string[]>([])
 const [subset,keep]=useState(transfer)
 const [query,Q]=useState('')
 const [tableQuery,searchTable]=useState('')
 const [savedQuery,searchSaved]=useState('')
 const [brushes,B]=useState<Brush>({})
 const [pinsOnly,PO]=useState(false)
 const [core,CO]=useState(false)
 const [idx,I]=useState(false)
 const [axes,AS]=useState(()=>restoredAxes(u))
 const [axesOpen,AO]=useState(false)
 const openAxes=useCallback(()=>AO(true),[])
 const [rank,RS]=useState<boolean>(!seed)
 const [rankPlot,plotRank]=useState(true)
 const [angle,turn]=useState(0)
 const [region,mark]=useState<{ids:Set<string>,angle:number,box:Brush}|null>(null)
 const [spaceKeys,setSpaceKeys]=useState<string[]|null>(null)
 const [cuts,setCuts]=useState<SpatialFilter[]>([])
 const [excluded,omit]=useState<Row[]>([])
 const omitted=useMemo(()=>new Set(excluded.map(r=>r.id)),[excluded])
 const [project,projection]=useState(false)
 const [explain,explanation]=useState(false)
 const selectedAxes=useMemo(()=>axes.map(k=>u.map.get(k)!).filter(Boolean),[u,axes])
 const computed=useMemo(()=>project?customPCA(u.rows,selectedAxes):null,[u,project,selectedAxes])
 const adjusted=computed&&'pca' in computed?computed:null
 const pca=seed?d.pca:finance?adjusted?.pca??d.finance?.pca:d.market.pca
 const reproject=(enabled:boolean)=>{mark(null);setCuts(old=>old.filter(c=>!c.pca));turn(0);projection(enabled)}
 const editAxes=(next:string[])=>{if(project)reproject(false);AS(next)}
 // Temporary analysis overlays must not overwrite the user's comparison.
 const saveAxes=(next:string[])=>{
   persist('comparisonAxes.'+u.scope,next.join()===u.defaults.join()?null:next)
   if(next.join()!==axes.join())editAxes(next)
 }
 const [zoom,Z]=useState<false|'chart'|'parallel'>(false)
 const [largePlot,enlarge]=useState(false)
 const [link,L]=useState(false)
 const [xy,XY]=useState([u.defaults[0],u.defaults[1]])
 const [hist,H]=useState(seed?'fcf_yield_pct':finance?(u.map.get('fcf_yield_pct')?.count?'fcf_yield_pct':u.defaults[0]):'change')
 const [hover,V]=useState<string|null>(null)
 const all=u.rows
 const initial=all.find(r=>(target?r.id===target:r.ticker===(seed?'ISRG':'AAPL'))&&(!subset||subset.ids.has(r.id)))||all.find(r=>subset?.ids.has(r.id))||all[0]
 const [marketActive,selectMarket]=useState(initial.id)
 const [savedActive,selectSaved]=useState('')
 const active=tab==='saved'?savedActive:marketActive
 const preferred=useRef('')
 const chooseMarket=useCallback((id:string)=>{preferred.current=id;selectMarket(id)},[])
 const A=tab==='saved'?selectSaved:chooseMarket
 const barRef=useRef<HTMLDivElement>(null)
 const asideRef=useRef<HTMLDivElement>(null)
 const saved=useSaved(s=>s.ids)
 const pinRows=useMemo(()=>all.filter(r=>saved.has(r.id)),[saved,all])
 const [filtersOpen,FO]=useState(false)
 const [showAside,SA]=useState(false)
 const [netOpen,openNet]=useState(false)
 const [profileChoice,showProfile]=useState<boolean|null>(null)
 const profileOpen=profileChoice??wide
 const [people,setPeople]=useState<string|null>(null)
 const usStocks=finance||u.scope==='market'
 const culture=usStocks?d.finance?.culture:undefined
 const [cultureRule,setCultureRule]=useState<CultureRule>(emptyCulture)
 const [cultureOpen,showCulture]=useState(false)
 const [lab,openLab]=useState<'peers'|'dcf'|'growth'|'outlook'|'barriers'|null>(
   usStocks&&location.hash==='#ai-outlook'?'outlook':!seed&&location.hash==='#entry-barriers'?'barriers':null)
 const [barrierView,setBarrierView]=useState(lab==='barriers'?initialBarrierView:null)
 const [growthView,setGrowthView]=useState(standardView)
 const [growthTerms,setGrowthTerms]=useState(standardTerms)
 const drafts=useRef(new Map<string,DcfDraft>())
 const [launch,sendScenario]=useState<Launch|null>(null)
 const [growthFilter,limitGrowth]=useState(false)
 const [outlookFilter,setOutlookFilter]=useState(initialFilters)
 const [outlookOnly,limitOutlook]=useState(lab==='outlook')
 const salesSource=useSales(d.finance?.estimates,universes.finance.rows,d.market.meta.revision)
 const peerSettings=useRef<PeerSettings|null>(null)
 const [peerSet,setPeerSet]=useState<{ids:Set<string>,ticker:string}|null>(null)
 const labActive=lab!==null&&tab==='analysis'
 const [fixed,setFixed]=useState<string[]>([])
 const cultureActive=cultureOpen&&tab==='analysis'&&!!culture
 useEffect(()=>{
   if(!wide&&(labActive||cultureActive))window.scrollTo(0,0)
 },[lab,labActive,cultureActive,wide])
 const cultureFilter=cultureText(cultureRule)
 const outlookActive=labActive&&lab==='outlook'
 const barrierActive=labActive&&lab==='barriers'&&barrierView!==null
 // While editing, the research screen receives only the other market filters.
 // Elsewhere apply its full ranking before intersecting with those filters.
 const barrierFilter=tab==='saved'||barrierActive?undefined:barrierView?.filter
 const barrierSet=useMemo(()=>barrierFilter?indexBarriers(all).screen(barrierFilter).ids:null,[all,barrierFilter])
 const growthActive=labActive&&lab==='growth'
 const [netSet,setNet]=useState<Set<string>|null>(null)
 const [coverage,setCoverage]=useState(0)
 const [statement,setStatement]=useState(0)
 const statementSets=useMemo(()=>{
   const fin=d.finance
   if(!fin?.profiles||!fin.network||!(finance||u.scope==='market'))return
   const sets=statementNames.map(()=>new Set<string>())
   for(const {ticker,sec,secWaiting} of fin.rows){
     const history=fin.network.h[ticker],profile=fin.profiles[ticker]
     const annual=!!(history?.y.length||profile?.y?.periods.length)
     const quarter=!!(history?.q.length||profile?.q?.periods.length)
     const half=!!profile?.s?.periods.length
     const sales=history?.y.some(row=>row[1]!=null)||profile?.y?.periods.some(row=>row[1]!=null)
     sets[0].add(ticker)
     if(sec)sets[8].add(ticker)
     if(secWaiting)sets[9].add(ticker)
     if(annual)sets[1].add(ticker)
     if(quarter)sets[2].add(ticker)
     if(half)sets[3].add(ticker)
     sets[sales?4:5].add(ticker)
     if(!annual&&!quarter&&!half)sets[6].add(ticker)
     if(sales){
       const ends=[history?.y.at(-1),profile?.y?.periods.at(-1)]
       const latest=Math.max(...ends.map(r=>r?.[0]??0))
       if(!ends.some(r=>r?.[0]===latest&&r[1]!=null))sets[7].add(ticker)
     }
   }
   return sets
 },[d.finance,finance,u.scope])
 const [dcfOnly,setDcfOnly]=useState(false)
 const dcfReady=useMemo(()=>{
   const data=d.finance
   if(!data?.network||!(finance||u.scope==='market'))return null
   return new Set(universes.finance.rows.filter(r=>hasDcfBasis(r,data)).map(r=>r.id))
 },[universes.finance,d.finance,finance,u.scope])
 const [leadFilter,setLeadFilter]=useState(0)
 const coverageByTicker=useMemo(()=>{
   if(!d.finance?.profiles||!(finance||u.scope==='market'))return null
   const profiles=d.finance.profiles
   return new Map(d.finance.rows.map(r=>{
      const n=profiles[r.ticker]?.staff.length??0
      return [r.ticker,n>1?1:n===1?2:r.values.employees!=null?3:4]
   }))
 },[d,finance,u.scope])
 const [rule,filterStaff]=useState<Rule|null>(null)
 const [editor,showEditor]=useState(false)
 const [staffOrder,sortStaff]=useState<StaffOrder>('cap')
 const [benefitOrder,sortBenefit]=useState<BenefitOrder>('kind')
 const [reviewOrder,sortReview]=useState<ReviewOrder>(['impact',-1])
 const [comparison,compare]=useState<Rule|null>(null)
 const reviews=(finance||u.scope==='market')?d.finance?.reviews:undefined
 const benefits=reviews?d.finance?.benefits:undefined
 const [benefit,setBenefit]=useState<BenefitRule|null>(null)
 const [benefitOpen,showBenefit]=useState(false)
 const endBenefits=()=>{setBenefit(null);showBenefit(false);V(null)}
 const [review,reviewFilter]=useState<ReviewRule|null>(null)
 const [reviewOpen,reveal]=useState(false)
 const previous=useRef<{chart:Chart,axes:string[],hist:string,xy:string[]}|null>(null)
 useEffect(()=>{
   if(!review&&!benefit&&previous.current){
     const old=previous.current
     previous.current=null
     if(xy[0]==='ai_gap'||xy[1]==='review_excess'&&['op_per_head_1y','review_gap'].includes(xy[0])){
       C(old.chart);XY(old.xy);AS(old.axes);H(old.hist)
     }
   }
 },[review,benefit,xy])
 const clearReview=()=>{reviewFilter(null);reveal(false);V(null)}
 const graph=d.finance?.network
 const shown=tab==='saved'
 const focus=(shown?pinRows.find(r=>r.id===active)||pinRows.find(r=>r.id===marketActive)||pinRows[0]:u.lookup.get(active))||initial
 const focusFinance=useMemo(()=>focus.market?universes.finance.rows.find(x=>x.market===focus.market)?.finance:undefined,[universes,focus.market])
 const profile={r:focus,p:focusFinance?d.finance?.profiles?.[focus.ticker]:undefined,fin:focusFinance,data:d.finance}
 const expandProfile=(person:string|null=null)=>{
   openLab(null)
   showCulture(false)
   setPeople(person);showProfile(true);SA(false);V(null);window.scrollTo(0,0)
   if(asideRef.current)asideRef.current.scrollTop=0
   if(!wide)requestAnimationFrame(()=>document.querySelector('.cp.panel')?.scrollIntoView({block:'start'}))
 }
 useEffect(()=>{remember(focus)},[focus,remember])
 const grouping=useMemo(()=>{
   const set=new Map<string,number>()
   for(const r of all){const g=r.groups[group];set.set(g,(set.get(g)??0)+1)}
   const sorted=[...set].sort((a,b)=>b[1]-a[1])
   return {sorted,colors:new Map(sorted.map(([v],i)=>[v,palette[i%palette.length]]))}
 },[all,group])
 const chooseGroup=(k:string)=>GS(old=>old.includes(k)?old.filter(i=>i!==k):[...old,k])
 const toggleGroup=(g:Group)=>{GS([]);G(g);if(barRef.current)barRef.current.scrollTop=0}
 const normalQuery=query.normalize('NFKC').toLowerCase().trim()
 const pool=useMemo(()=>shown?pinRows:all.filter(r=>
    (!barrierSet||barrierSet.has(r.id))&&
    !omitted.has(r.id)&&(!peerSet||peerSet.ids.has(r.id))&&cuts.every(c=>c.ids.has(r.id)!==c.exclude)&&
    (!culture||!cultureFilter||cultureMatch(r,culture.rows[r.ticker],cultureRule))&&
    (!benefit||benefitMatch(benefits?.[r.ticker],benefit))&&
    (!review||reviewMatch(reviews?.[r.ticker],review))&&
    (!coverage||coverageByTicker?.get(r.ticker)===coverage)&&
    (!statement||statementSets?.[statement].has(r.ticker))&&
    (!dcfOnly||dcfReady?.has(r.id))&&
    (!leadFilter||r.leaders?.some(leadershipFilters[leadFilter-1][1]))&&
    (!subset||subset.ids.has(r.id))&&(!netSet||netSet.has(r.id))&&
    (!region||region.ids.has(r.id))&&(!groups.length||groups.includes(r.groups[group]))&&(!pinsOnly||saved.has(r.id))&&(!core||r.market?.kind==='普通株等')&&(!idx||r.market?.sp500)&&
    (!normalQuery||r.search.includes(normalQuery)||r.sbi?.description?.toLowerCase().includes(normalQuery))&&within(r,brushes)
 ),[all,shown,pinRows,groups,group,brushes,normalQuery,pinsOnly,core,idx,saved,region,subset,netSet,peerSet,barrierSet,coverage,coverageByTicker,statement,statementSets,dcfOnly,dcfReady,leadFilter,review,reviews,benefit,benefits,omitted,cuts,culture,cultureRule,cultureFilter])
 const result=useMemo(()=>!shown&&rule&&d.finance?screen(pool,d.finance,rule):null,[pool,rule,d.finance,shown])
 const tableSearch=shown?savedQuery:tableQuery
 const base=useMemo(()=>searchRows(result?result.hits.map(x=>x.r):pool,tableSearch),[pool,result,tableSearch])
 // Each screen sees the other filters, never its own previous result.
 const entries=useGrowthEntries(universes.finance.rows,growthActive||growthFilter?d.finance:undefined,growthView,growthTerms,salesSource)
 const growthSet=useMemo(()=>growthFilter&&!shown?new Set(filterList(entries,growthView).sorted.map(e=>e.id)):null,[growthFilter,shown,entries,growthView])
 const eligible=useMemo(()=>new Set(base.filter(r=>!growthSet||growthSet.has(r.id)).map(r=>r.id)),[base,growthSet])
 const outlookRows=universes.finance.rows.length?universes.finance.rows:universes.market.rows
 const outlook=useOutlook(outlookRows,outlookOnly&&!shown?d:undefined,eligible,outlookFilter)
 const growthInput=useMemo(()=>{
   if(!growthActive)return new Set<string>()
   const ids=new Set(base.map(r=>r.id))
   return !outlookOnly?ids:new Set(outlook.ranked.filter(c=>ids.has(c.row.id)&&matches(c,outlookFilter)).map(c=>c.row.id))
 },[growthActive,base,outlookOnly,outlook.ranked,outlookFilter])
 const list=useMemo(()=>outlookOnly&&!shown?outlook.list.map(c=>u.lookup.get(c.row.id)!):
   growthSet?base.filter(r=>growthSet.has(r.id)):base,[outlookOnly,shown,outlook.list,u,growthSet,base])
 const selected=useMemo(()=>new Set(list.map(r=>r.id)),[list])
 const matchingStaff=useMemo(()=>result?{...result,hits:result.hits.filter(h=>selected.has(h.r.id))}:null,[result,selected])
 const defaultSort:StockOrder=[seed?'market_cap_usd_m':'cap',-1]
 const screenOrder:StockOrder=barrierActive?['barriers',1]:outlookActive?['outlook',1]:defaultSort
 const [marketOrder,sortMarket]=useState<StockOrder>(transfer?['source',1]:screenOrder)
 const [savedOrder,sortSaved]=useState<StockOrder>(defaultSort)
 const applyGrowth=()=>{limitGrowth(true);sortMarket(['growth',1])}
 const order=shown?savedOrder:marketOrder
 const setOrder=shown?sortSaved:sortMarket
 const ordered=useMemo(()=>{
   const [key,dir]=order
   if(key.startsWith('culture:'))return orderByCulture(list,key.slice(8),dir>0,cultureRule)
   if(key==='benefit'&&benefit&&benefits)return [...list].sort((a,b)=>compareBenefits(benefits[a.ticker],benefits[b.ticker],benefitOrder))
   if(key==='review'&&review&&reviews)return [...list].sort((a,b)=>compareReviews(reviews[a.ticker],reviews[b.ticker],...reviewOrder))
   if(key==='staff'&&matchingStaff)return sortedHits(matchingStaff.hits,staffOrder).map(x=>x.r)
   const ranked:Record<string,Set<string>|null|undefined>={
     barriers:barrierSet,growth:growthSet,peers:peerSet?.ids,network:netSet,source:subset?.ids
   }
   const ids=ranked[key]
   if(ids&&!shown)return Array.from(ids).filter(id=>selected.has(id)).map(id=>u.lookup.get(id)!)
   if(key in ranked||['outlook','review','benefit','staff'].includes(key))return outlookOnly&&!shown?list:orderedStocks(list,defaultSort)
   return orderedStocks(list,order)
 },[order,list,cultureRule,barrierSet,growthSet,peerSet,netSet,subset,shown,selected,u,outlookOnly,matchingStaff,staffOrder,benefit,benefits,benefitOrder,review,reviews,reviewOrder])
 // Keep the last explicit choice through temporary exclusions. A global
 // lookup outside the list remains possible until the filters change.
 const savedFallback=shown?marketActive:''
 useEffect(()=>{
   if(!ordered.length)return
   if(shown)selectSaved(id=>selected.has(id)?id:selected.has(savedFallback)?savedFallback:ordered[0].id)
   else {
     const choice=preferred.current
     selectMarket(id=>selected.has(choice)?choice:selected.has(id)?id:ordered[0].id)
   }
 },[ordered,selected,shown,savedFallback])
 const navigate=useCallback((r:Row)=>{
   A(r.id);V(null);SA(false)
   if(asideRef.current)asideRef.current.scrollTop=0
 },[A])
 const excludeFocus=()=>{
   const i=ordered.indexOf(focus)
   if(i<0)return
   if(ordered.length>1)A(ordered[(i+1)%ordered.length].id)
   omit(old=>[...old,focus])
 }
 const undoExclusion=()=>{
   const last=excluded.at(-1)
   if(last){A(last.id);omit(old=>old.slice(0,-1))}
 }
 useEffect(()=>{
   if(zoom||barrierActive||!ordered.length)return
   function cycle(e:KeyboardEvent){
     if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.repeat||document.querySelector('dialog[open]')||
        (e.target as HTMLElement).closest('input,select,textarea,dialog,[contenteditable]'))return
     if(e.key!=='j'&&e.key!=='k')return
     navigate(adjacent(ordered,focus,e.key==='j'?1:-1))
   }
   window.addEventListener('keydown',cycle)
   return ()=>window.removeEventListener('keydown',cycle)
 },[zoom,barrierActive,ordered,focus,navigate])
 const clearRule=()=>{filterStaff(null);showEditor(false);V(null)}
 const toggleRule=()=>{if(!rule)filterStaff(initialRule);if(!editor)sortMarket(['staff',1]);showEditor(!editor)}
 const openComparison=(r:Row)=>{
   A(r.id);SA(false);V(null);compare({...rule!});setPeople(null);showProfile(true)
   requestAnimationFrame(()=>document.querySelector('.cp.panel')?.scrollIntoView({block:'nearest'}))
 }
 const counts=useMemo(()=>{
  const m=new Map<string,number>()
  for(const r of list){const g=r.groups[group];m.set(g,(m.get(g)??0)+1)}
  return m
 },[list,group])
 const isFiltered=!!barrierSet||outlookOnly||!!tableQuery||dcfOnly||!!statement||!!growthSet||!!peerSet||!!cultureFilter||!!excluded.length||!!cuts.length||groups.length>0||!!query||pinsOnly||core||idx||!!Object.keys(brushes).length||!!region||!!subset||!!netSet||!!rule||!!coverage||!!leadFilter||!!review||!!benefit
 const transfers=useMemo(()=>{
   if(!isFiltered||!ordered.length||shown)return []
   return (Object.keys(universes) as Scope[]).filter(s=>s!==u.scope&&universes[s].rows.length>0).map(scope=>{
     const target=universes[scope]
     const byRecord=new Map(target.rows.map(r=>[recordOf(r,scope),r.id]))
     const ids=new Set<string>()
     for(const row of ordered){
       const record=recordOf(row,scope)
       const id=record&&byRecord.get(record)
       if(id)ids.add(id)
     }
     return {scope,ids}
   })
 },[isFiltered,ordered,shown,universes,u])
 const reset=()=>{
   if(!barrierActive)setBarrierView(null)
   searchTable('');setOutlookFilter(initialFilters);limitOutlook(outlookActive);sortMarket(screenOrder)
   setGrowthView(standardView);limitGrowth(false)
   GS([]);Q('');B({});PO(false);CO(false);I(false);V(null);mark(null);setCuts([]);omit([]);keep(null);setNet(null);setPeerSet(null);setCoverage(0);setStatement(0);setDcfOnly(false);setLeadFilter(0);setBenefit(null);showBenefit(false);reviewFilter(null);reveal(false);filterStaff(null);showEditor(false);setCultureRule(emptyCulture)
 }
 const pick=useCallback((r:Row)=>{
   A(r.id);V(null);SA(!profileOpen)
   if(asideRef.current)asideRef.current.scrollTop=0
 },[profileOpen,A])
 const byID=useCallback((id:string)=>{const row=u.lookup.get(id);if(row)pick(row)},[u,pick])
 useEffect(()=>{
   if(requested&&u.lookup.has(requested.row.id)){
     pick(requested.row);window.scrollTo(0,0)
     if(requested.leader)expandProfile(requested.leader)
     else if((lab==='outlook'||lab==='barriers')&&tab==='analysis')expandProfile()
   }
 },[requested])
 useEffect(()=>{function key(e:KeyboardEvent){if(e.key==='Escape'&&!document.querySelector('dialog[open]')){Z(false);SA(false);FO(false)}}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[])
 const peers=useMemo(()=>similar(u,focus),[u,focus])
 const near=useMemo(()=>link?peers.map(p=>p.row.id):[],[link,peers])
 const spatial=chart==='space'
 const spatialAxes=useMemo(()=>(spaceKeys??['projection_x','projection_y','projection_z']).map(k=>u.map.get(k)!),[spaceKeys,u])
 const spatialRows=spaceKeys?all:adjusted?.rows??all
 const [xBase,yBase]=(chart==='pca'?['projection_x','projection_y']:xy).map((k,i)=>u.map.get(k)??u.map.get(u.defaults[i])!)
 const [x0,y]=useMemo(()=>{
   if(!adjusted||chart!=='pca')return [xBase,yBase]
   const bx=Math.ceil(Math.max(...adjusted.rows.map(r=>Math.hypot(r.values.projection_x||0,r.values.projection_z||0)))*2)/2
   const by=Math.ceil(Math.max(...adjusted.rows.map(r=>Math.abs(r.values.projection_y||0)))*2)/2
   return [{...xBase,bound:bx},{...yBase,bound:by}]
 },[adjusted,chart,xBase,yBase])
 const x=useMemo(()=>chart==='pca'&&angle!==0?{...x0,label:'回転軸 '+angle+'°'}:x0,[x0,angle,chart])
 const plotRows=useMemo(()=>{
   if(chart!=='pca')return all
   const src=adjusted?.rows??all
   if(angle===0)return src
   const t=angle*Math.PI/180,cs=Math.cos(t),sn=Math.sin(t)
   return src.map(r=>{const v=r.values;return v.projection_x==null||v.projection_z==null?r:
      {...r,values:{...v,projection_x:cs*v.projection_x+sn*v.projection_z}}})
 },[all,chart,angle,adjusted])
 const aHist=u.map.get(hist)||u.axes[0]
 const series=useMemo(()=>all.map(r=>({id:r.id,label:r.ticker,values:r.values})),[all])
 const tiles=useMemo(()=>all.map(r=>({id:r.id,ticker:r.ticker,name:r.name,group:r.groups[group],cap:seed&&r.values.market_cap_usd_m!=null?r.values.market_cap_usd_m*1e6:r.values.cap??null,change:r.values.change??null})),[all,group])
 const displayCount=useMemo(()=>spatial?spatialRows.filter(r=>selected.has(r.id)&&spatialAxes.every(a=>available(a,r.values[a.key]))).length:chart==='map'?tiles.filter(r=>selected.has(r.id)&&(r.cap||0)>0).length:plotRows.filter(r=>selected.has(r.id)&&available(x,r.values[x.key])&&available(y,r.values[y.key])).length,[tiles,x,y,chart,plotRows,selected,spatial,spatialRows,spatialAxes])
 const brush=useCallback((k:string,v:[number,number]|null)=>B(old=>clean(old,k,v)),[])
 const pickRange=useCallback((v:[number,number]|null)=>brush(aHist.key,v),[brush,aHist])
 const box=(br:Brush)=>{
   if(chart!=='pca')B(old=>({...clean(clean(old,x.key,null),y.key,null),...br}))
   else mark(Object.keys(br).length?{angle,box:br,ids:new Set(plotRows.filter(r=>within(r,br)).map(r=>r.id))}:null)
 }
 const switchAxis=(a:number,k:string)=>{const z=[...xy];if(z[1-a]===k)z[1-a]=xy[a];z[a]=k;XY(z)}
 const theta=angle*Math.PI/180
 const variance=pca?100*(pca.variance[1]+pca.variance[0]*Math.cos(theta)**2+pca.variance[2]*Math.sin(theta)**2):0
 const setChart=(c:Chart)=>{C(c);V(null);if(c==='map')L(false)}
 const distributionFor=(keys:string[])=>['employees','barrier_score'].includes(keys[0])?keys[0]:keys[2]??keys[0]
 const presetName=chart==='scatter'?u.presets.find(({keys})=>
   keys.length===axes.length&&keys.every((k,i)=>k===axes[i])&&xy.every((k,i)=>k===keys[i])&&hist===distributionFor(keys)
 )?.name:undefined
 const selectPreset=(name:string)=>{
   const p=u.presets.find(x=>x.name===name)
   if(!p)return
   openLab(null)
   showCulture(false)
   saveAxes(p.keys);XY(p.keys.slice(0,2));H(distributionFor(p.keys));setChart('scatter')
   if(tab==='analysis')requestAnimationFrame(()=>document.querySelector('.analysis-area')?.scrollIntoView({block:'start'}))
 }
 const applyProductivity=(options:Rule)=>{
   const keys=productivityKeys(options)
   editAxes([...keys,'employees',finance?'peer_gap':'cap'].filter(k=>u.map.has(k)))
   XY(keys.slice(0,2));H(keys[2]);setChart('scatter');changeTab('analysis')
   requestAnimationFrame(()=>document.querySelector('.main-chart')?.scrollIntoView({block:'nearest'}))
 }
 const updateRule=(next:Rule)=>{
   if(rule&&xy[0]===productivityKeys(rule)[0]&&xy[1]===productivityKeys(rule)[1])applyProductivity(next)
   filterStaff(next)
   if(profileOpen&&comparison)compare(next)
 }
 const go=(s:Scope,ids?:Set<string>)=>{
   changeScope(s,matchRow(focus,universes[s]),ids?{from:u.scope,ids}:undefined)
   changeTab('analysis');window.scrollTo(0,0)
 }
 const reviewAxes=(perHead:boolean)=>{
   if(!previous.current)previous.current={chart,axes,hist,xy}
   const first=perHead?'op_per_head_1y':'review_gap'
   editAxes([first,'review_excess','staff_growth_1y','review_sales','review_op',perHead?'review_gap':'op_per_head_1y'])
   XY([first,'review_excess']);H(first);setChart('scatter');changeTab('analysis')
   requestAnimationFrame(()=>document.querySelector('.main-chart')?.scrollIntoView({block:'start'}))
 }
 const benefitPlot=(yKey:string)=>{
   if(!previous.current)previous.current={chart,axes,hist,xy}
   const keys=Array.from(new Set(['ai_gap',yKey,'ai_latest_delta','ai_latest_sales','ai_profit_per_head','ai_excess_20d','ai_implied_3y']))
   editAxes(keys);XY(keys.slice(0,2));H('ai_gap');setChart('scatter');changeTab('analysis')
   requestAnimationFrame(()=>document.querySelector('.main-chart')?.scrollIntoView({block:'start'}))
 }
 const allowRank=finance||[x,y].some(a=>a.key==='employees'||a.group===category||a.group==='AI恩恵・全米'||a.group==='AI検証75'||a.group==='従業員と業績')
 const rankButton=<button className={'secondary rank-plot '+(rankPlot?'active':'')} aria-pressed={rankPlot} onClick={()=>plotRank(!rankPlot)} title="順位で点を配置。目盛と範囲選択は元の単位です">順位配置</button>
 const market=chart==='map'
 const scale=seed?0:d.market.meta.scale
 const barData=grouping.sorted
 const hoverRow=u.lookup.get(hover||'')
 const desc=hoverRow||focus
 const barFocus=desc.groups[group]
 const modeLabel=spatial?(spaceKeys?'3軸比較':'3D 主成分'):chart==='pca'?(seed||finance?'財務構造':'市場構造'):chart==='map'?'市場マップ':finance?'財務比較':'銘柄分布'
 const max=barData[0]?.[1]||1
 const companyView=useCompanyView()
 const company=profileOpen&&ordered.length>0&&<Company {...profile} settings={companyView} comparison={comparison} universe={universes.finance.rows} list={ordered} move={navigate} close={()=>{showProfile(false);compare(null);setPeople(null)}}
   people={people} setPeople={setPeople} choices={ordered}
   tools={wide&&!shown&&<CompanyFilters r={focus} u={u} group={group} onlyGroup={()=>GS([focus.groups[group]])} inside={selected.has(focus.id)}
     exclude={excludeFocus} undo={undoExclusion} last={excluded.at(-1)?.ticker} period={focusFinance?.end} brushes={brushes} brush={brush}/>}/>
 const extraPanels=<>
 {!shown&&benefits&&benefit&&benefitOpen&&<Benefits data={benefits} list={list} focus={focus.ticker} rule={benefit}
    order={benefitOrder} reorder={next=>{sortBenefit(next);sortMarket(['benefit',1])}}
    change={setBenefit} reset={r=>{reset();setBenefit(r);showBenefit(true);sortMarket(['benefit',1])}} hover={V}
    pick={r=>{A(r.id);V(null);SA(false)}} plot={benefitPlot} collapse={()=>{showBenefit(false);V(null)}} close={endBenefits}
    detail={r=>{A(r.id);V(null);SA(false);compare(null);setPeople(null);showProfile(true)
     requestAnimationFrame(()=>document.querySelector('.cp.panel')?.scrollIntoView({block:'start'}))}}
    network={graph?r=>{A(r.id);V(null);SA(false);openNet(true);changeTab('analysis')
     requestAnimationFrame(()=>document.querySelector('.panel.ng')?.scrollIntoView({block:'start'}))}:undefined}/>}
 {!shown&&reviews&&review&&reviewOpen&&<Evidence data={reviews} list={list} focus={focus.ticker} hover={V} rule={review}
    ordering={reviewOrder} reorder={next=>{sortReview(next);sortMarket(['review',1])}}
    change={reviewFilter} reset={()=>{reset();reviewFilter(initialReview);reveal(true);sortMarket(['review',1])}}
    pick={r=>{A(r.id);V(null);SA(false)}} apply={reviewAxes} collapse={()=>{reveal(false);V(null)}} close={clearReview}
    detail={r=>{A(r.id);SA(false);V(null);compare({...initialRule,staff:'down',profit:'both',min:10});setPeople(null);showProfile(true)
        requestAnimationFrame(()=>document.querySelector('.cp.panel')?.scrollIntoView({block:'start'}))}}
    network={graph?r=>{A(r.id);SA(false);V(null);openNet(true);changeTab('analysis')
        requestAnimationFrame(()=>document.querySelector('.panel.ng')?.scrollIntoView({block:'start'}))}:undefined}/>}
 {editor&&rule&&matchingStaff&&<Productivity sort={staffOrder} order={next=>{sortStaff(next);sortMarket(['staff',1])}} result={matchingStaff} total={pool.length} rule={rule} setRule={updateRule}
    active={focus.id} focus={hover||focus.id} pick={openComparison} hover={V} applyAxes={()=>applyProductivity(rule)}
    collapse={()=>{showEditor(false);V(null)}} clear={clearRule}/>}
 {!wide&&company}
 {netOpen&&graph&&tab==='analysis'&&<Network data={graph} finance={d.finance!} all={all} selected={selected} focus={focus.ticker} pick={r=>{A(r.id);V(null);SA(false)}} hover={V} filtered={!!netSet}
   filter={ids=>{setNet(ids);if(ids)sortMarket(['network',1])}} preset={finance?()=>selectPreset('利益と織り込み'):undefined} close={()=>openNet(false)}/>}
 </>
 // The two US scopes share IDs and filters, but their chart axes differ.
 const collapseEditors=()=>{showBenefit(false);reveal(false);showEditor(false);openNet(false)}
 const [chartScope,setChartScope]=useState(u.scope)
 if(chartScope!==u.scope){
   setChartScope(u.scope)
   C(finance?'scatter':'map');AS(restoredAxes(u));XY(u.defaults.slice(0,2));H(finance?'fcf_yield_pct':'change')
   setSpaceKeys(null);projection(false);turn(0);Z(false);V(null);AO(false)
   openLab(null);showCulture(false);collapseEditors()
   if(Object.keys(brushes).some(k=>!u.map.has(k))){
     const matches=universes[chartScope].rows.filter(r=>(!subset||subset.ids.has(r.id))&&within(r,brushes))
     keep({from:chartScope,ids:new Set(matches.map(r=>r.id))});B({})
   }
 }
 const pcaControls=<><button className="text-action" onClick={()=>finance?explanation(true):modal('guide')}>軸の説明</button>{finance&&<button className={'secondary project-choice '+(adjusted?'active':'')} aria-pressed={!!adjusted} onClick={()=>reproject(!project)}>{project?'標準に戻す':'比較軸で再計算'}</button>}{computed&&'error' in computed&&<small className="warn" role="status">{computed.error} 標準の投影を表示中です。</small>}</>
 const globalView=labActive||cultureActive
 const navigator=<StockNavigator rows={ordered} focus={focus} pick={navigate} dcf={dcfReady} filtered={shown||isFiltered}/>
 const tickerStrip=<TickerStrip rows={ordered} focus={focus} pick={navigate}/>
 const noResults=<section className="panel empty-library" role="status"><ListFilter size={26}/><h2>条件に一致する銘柄がありません</h2>
   <p>上の条件を外すか、検索語を変更してください。</p>
   <button className="secondary" onClick={shown?()=>searchSaved(''):reset}>{shown?'保存銘柄の検索を解除':'絞り込みをすべて解除'}</button>
 </section>
 const analyzeSaved=()=>{
   reset();PO(true);searchTable(savedQuery);sortMarket(savedOrder);chooseMarket(focus.id)
   changeTab('analysis');SA(false);V(null);Z(false)
 }
 const hasLabs=usStocks&&!!d.finance?.network
 const returnToPanels=()=>{showCulture(false);openLab(null)}
 const browseResults=()=>{
   returnToPanels();collapseEditors();SA(false);V(null);Z(false)
   showProfile(open=>open===false?null:open)
   if(asideRef.current)asideRef.current.scrollTop=0
 }
 // The full table should start at the results, even when a filter editor was open.
 useEffect(()=>{if(tab==='table')browseResults()},[tab])
 const openScreen=(next:NonNullable<typeof lab>|'culture')=>{
   sendScenario(null);openLab(next==='culture'?null:next);showCulture(next==='culture')
   changeTab('analysis');SA(false);V(null);Z(false);collapseEditors()
 }
 const openBarriers=(ticker?:string)=>{
   const view=barrierView??initialBarrierView
   const current=barrierView?focus.barrier?.ticker:undefined
   setBarrierView({...view,ticker:ticker??current??view.ticker})
   sortMarket(['barriers',1])
   openScreen('barriers')
 }
 const openLeft=(selector:string)=>{
   returnToPanels()
   SA(false)
   requestAnimationFrame(()=>document.querySelector(selector)?.scrollIntoView({block:'start'}))
 }
 return <div className="desk">
 {tab!=='saved'&&<div className="summary screen-tools">
   {barrierActive?<div className="inline eb-title"><ShieldCheck/><h2>参入障壁</h2><span>SBI証券の米国株　{barrierDate} 調査</span></div>:
   <div className="inline"><span className="summary-counter"><strong>{num(selected.size)}</strong> / {num(all.length)} 銘柄</span>
    {navigator}
    <button aria-expanded={filtersOpen} className={'secondary '+(filtersOpen?'active':'')} onClick={()=>FO(!filtersOpen)}><ListFilter size={15}/>絞り込み</button>
    <button className="clear" onClick={reset} disabled={!isFiltered}><RotateCcw size={13}/>リセット</button>
   </div>}
   {!seed&&<div className="toolbar view-group whole" role="group" aria-label="画面全体の切り替え">
    <span className="target-label"><Square/>画面全体</span>
    <button className="secondary" aria-pressed={!globalView} onClick={browseResults}
      title="絞り込んだ銘柄を一覧の順に表示">{wide?<Columns2/>:<Rows2/>}{wide?'分割表示':'通常表示'}</button>
    {globalView&&!barrierActive&&<button className="secondary company-link" disabled={!ordered.length} onClick={()=>{compare(null);expandProfile()}}><Building2/>企業・決算</button>}
    <button className="secondary eb-toggle" aria-pressed={barrierActive} onClick={()=>barrierActive?browseResults():openBarriers()}><ShieldCheck/>参入障壁</button>
    {usStocks&&([
      ['outlook','AI恩恵・1年',ListOrdered,'ao-toggle'],
      ['dcf','逆DCF',Calculator,'dc-toggle'],['growth','織り込み比較',ChartScatter,'gx-toggle'],['peers','多軸比較',SlidersVertical,'mx-toggle']
    ] as const).map(([key,label,Icon,cls])=>{
      if(key!=='outlook'&&!hasLabs)return null
      const active=labActive&&lab===key
      return <button key={key} className={'secondary '+cls+(active?' active':'')} aria-pressed={active} onClick={()=>{
        if(active)return browseResults()
        if(key==='outlook'){limitOutlook(true);sortMarket(['outlook',1])}
        if(key==='growth')applyGrowth()
        openScreen(key)
      }}><Icon size={15}/>{label}</button>
    })}
    {culture&&<button className={'secondary culture-toggle '+(cultureActive?'active':'')} aria-pressed={cultureActive}
      onClick={()=>cultureActive?browseResults():openScreen('culture')}><Orbit size={15}/>{category}</button>}
   </div>}
 </div>}
 {shown&&<div className="summary screen-tools">
   <div className="inline"><span className="hint">保存銘柄　{num(ordered.length)} / {num(pinRows.length)}件</span>{navigator}</div>
   <div className="toolbar view-group whole">
     <button className="secondary" disabled={!ordered.length} onClick={()=>{analyzeSaved();returnToPanels()}}><ChartScatter/>グラフで比較</button>
     <button className="secondary" disabled={!ordered.length} onClick={()=>{analyzeSaved();compare(null);expandProfile()}}><Building2/>企業・決算</button>
     {hasLabs&&<button className="secondary" disabled={!ordered.length} onClick={()=>{analyzeSaved();showCulture(false);sendScenario(null);openLab('dcf')}}><Calculator/>逆DCF</button>}
     {culture&&<button className="secondary" disabled={!ordered.length} onClick={()=>{analyzeSaved();openLab(null);showCulture(true)}}><Orbit/>{category}</button>}
   </div>
 </div>}
 {shown&&ordered.length>0&&<div className="chips">{tickerStrip}</div>}
 {filtersOpen&&!shown&&!barrierActive&&<div className="filter-box"><input value={query} onChange={e=>Q(e.target.value)} aria-label="条件検索" placeholder="銘柄・企業名・経営者名・事業説明"/>
 {d.finance?.leadership&&<label>創業者・CEO <select aria-label="人物情報の収録状況" value={leadFilter} onChange={e=>setLeadFilter(+e.target.value)}>
   <option value={0}>すべての銘柄</option>
   {leadershipFilters.map(([title],i)=><option key={title} value={i+1}>{title}</option>)}
 </select></label>}
 {coverageByTicker&&<label>従業員数 <select aria-label="従業員数の収録状況" value={coverage} onChange={e=>setCoverage(+e.target.value)}>
   {coverageNames.map((title,i)=><option key={title} value={i}>{title}</option>)}
 </select></label>}
 {statementSets&&<label>決算 <select aria-label="決算の収録状況" title="全銘柄の件数。通貨を問わず1期以上、売上ゼロも収録に含みます。" value={statement} onChange={e=>setStatement(+e.target.value)}>
   {statementNames.map((title,i)=>(i<8||d.finance?.secVersion)&&<option key={title} value={i}>{title}（{num(statementSets[i].size)}）</option>)}
 </select></label>}
 <label><input type="checkbox" checked={pinsOnly} onChange={()=>PO(!pinsOnly)}/>保存銘柄のみ</label>
 {!seed&&<label><input type="checkbox" checked={core} onChange={()=>CO(!core)}/>普通株等のみ</label>}
 {dcfReady&&<label><input type="checkbox" checked={dcfOnly} onChange={()=>setDcfOnly(!dcfOnly)}/>逆DCF基礎データあり</label>}
 <label><input type="checkbox" checked={idx} onChange={()=>I(!idx)}/>S&amp;P 500</label>
 <button className="icon-action" aria-label="絞り込みを閉じる" onClick={()=>FO(false)}><X size={16}/></button></div>}
 {isFiltered&&!shown&&!barrierActive&&<div className="chips">
  {barrierSet&&<button aria-label="参入障壁の絞り込みを解除" onClick={()=>setBarrierView(null)}>参入障壁 · {num(list.length)}銘柄<X/></button>}
  {tableQuery&&<button aria-label="一覧の検索を解除" onClick={()=>searchTable('')}>一覧検索 · {tableQuery}<X/></button>}
  {outlookOnly&&<button aria-label="AI恩恵・1年の絞り込みを解除" onClick={()=>{
     limitOutlook(false);setOutlookFilter(initialFilters);if(lab==='outlook')openLab(null)
  }}>AI恩恵・1年{outlookFilter.route&&' · '+outlookFilter.route}{outlookFilter.effect&&' · '+outlookFilter.effect}{outlookFilter.sector&&' · '+outlookFilter.sector}{outlookFilter.query&&' · '+outlookFilter.query}<X/></button>}
  {dcfOnly&&<button onClick={()=>setDcfOnly(false)}>逆DCF基礎データあり<X/></button>}
  {growthSet&&<button aria-label="織り込み比較の絞り込みを解除" onClick={()=>{limitGrowth(false);setGrowthView(standardView)}}>織り込み比較 · {num(list.length)}銘柄<X/></button>}
  {peerSet&&<button aria-label="多軸比較の絞り込みを解除" onClick={()=>setPeerSet(null)}>多軸比較 · {peerSet.ticker} 基準 · {peerSet.ids.size}銘柄<X/></button>}
  {cultureFilter&&<button className="ct-chip" aria-label="風土条件を解除" onClick={()=>setCultureRule(emptyCulture)}>風土 · {cultureFilter}<X/></button>}
  {!!coverage&&<button onClick={()=>setCoverage(0)}>従業員数 · {coverageNames[coverage]}<X/></button>}
  {!!statement&&<button onClick={()=>setStatement(0)}>決算 · {statementNames[statement]}<X/></button>}
  {!!leadFilter&&<button onClick={()=>setLeadFilter(0)}>創業者・CEO · {leadershipFilters[leadFilter-1][0]}<X/></button>}
  {benefit&&<button aria-label="全米AI恩恵を解除" onClick={endBenefits}>全米AI恩恵 · {benefit.proof} · {list.length}銘柄<X/></button>}
  {review&&<button aria-label="AI検証を解除" onClick={clearReview}>AI検証 75{Object.values(review).filter(Boolean).map(x=>' · '+x)}<X/></button>}
  {rule&&<button aria-label="人員と業績の条件を解除" onClick={clearRule}>{ruleText(rule)}<X/></button>}
  {netSet&&<button onClick={()=>setNet(null)}>取引網 · {netSet.size}銘柄<X/></button>}
  {subset&&<button onClick={()=>keep(null)}>{names[subset.from]}から照合 · {num(subset.ids.size)}件<X/></button>}
  {region&&<button onClick={()=>mark(null)}>PCA 範囲選択 · {region.angle}°<X/></button>}
  {cuts.map((c,i)=><button key={i} title={c.label+' · '+num(c.ids.size)+'点'} onClick={()=>setCuts(old=>old.filter(x=>x!==c))}>3D {c.exclude?'除外':'範囲'} {i+1} · {c.pca?'PCA':'指標'}<X/></button>)}
  {!!excluded.length&&<button title={excluded.map(r=>r.ticker).join(' · ')} onClick={()=>omit([])}>個別除外 {num(excluded.length)}件<X/></button>}
  {groups.map(k=><button key={k} onClick={()=>chooseGroup(k)}>{k}<X/></button>)}
  {query&&<button onClick={()=>Q('')}>検索　{query}<X/></button>}{pinsOnly&&<button onClick={()=>PO(false)}>保存済み<X/></button>}{core&&<button onClick={()=>CO(false)}>普通株等<X/></button>}{idx&&<button onClick={()=>I(false)}>S&amp;P 500<X/></button>}
  {Object.entries(brushes).map(([k,v])=>{
    const a=u.map.get(k),vals=u.stats.get(k)?.v
    const bounds=vals?.length&&v[1]>=vals.at(-1)!?fmt(a,v[0])+' 以上':
     vals?.length&&v[0]<=vals[0]?fmt(a,v[1])+' 以下':v.map(n=>fmt(a,n)).join(' 〜 ')
    return <button key={k} onClick={()=>brush(k,null)}>{a?.label}　{bounds}<X/></button>
  })}
  {tickerStrip}
  {transfers.length>0&&<div className="move-scope"><small>記号照合</small>{transfers.map(({scope,ids})=><button key={scope} title="選択中の銘柄と記号の一致した分を別の対象で開きます" disabled={!ids.size}
    onClick={()=>go(scope,ids)}>{names[scope]} {num(ids.size)}件 ↗</button>)}</div>}
 </div>}
 {!shown&&!globalView&&<div className={'summary pane-tools'+(profileOpen?' docked':'')}>
   <div className="view-group comparison-tools" role="group" aria-label={wide?'左側の銘柄比較':'銘柄比較'} aria-controls={wide?'comparison-pane':undefined}>
    <span className="target-label">{wide?<PanelLeft/>:<Rows2/>}{wide?'左側 · ':''}銘柄比較</span>
    {u.presets.length>0&&<select className="preset-switch" aria-label="指標セット" title="散布図・平行座標・分布と、連動中の一覧の指標を変更" value={presetName??''} onChange={e=>selectPreset(e.target.value)}>
      <option value="" disabled>指標セット</option>{u.presets.map(p=><option key={p.name} value={p.name}>{p.name}</option>)}
    </select>}
    {hasLabs&&u.map.has('staff_growth_1y')&&<button className="secondary pr-toggle" aria-pressed={editor} aria-expanded={editor} title="従業員数の増減と業績で抽出"
      onClick={()=>{openLeft('.prod');toggleRule()}}><UsersRound size={15}/>人員と業績</button>}
    {benefits&&<button className="secondary ab-open" aria-expanded={benefitOpen} aria-pressed={benefitOpen}
      onClick={()=>{openLeft('.ab');if(!benefitOpen)sortMarket(['benefit',1]);clearReview();setBenefit(benefit||initialBenefits);showBenefit(!benefitOpen)}}><ScanSearch size={15}/>全米AI恩恵</button>}
    {reviews&&<button className="secondary ev-open" aria-pressed={reviewOpen} aria-expanded={reviewOpen}
     onClick={()=>{openLeft('.ev');if(!reviewOpen)sortMarket(['review',1]);endBenefits();reviewFilter(review||initialReview);reveal(!reviewOpen);V(null)}}><FileSearch size={15}/>AI検証 75</button>}
    {hasLabs&&tab==='analysis'&&<button title="選択中の銘柄から取引経路と決算・株価を比較" className="secondary graph-toggle" aria-pressed={netOpen} aria-expanded={netOpen}
     onClick={()=>{openLeft('.ng');openNet(!netOpen)}}><GitFork size={15}/>AI多層グラフ</button>}
   </div>
   <div className="view-group company-tools" role="group" aria-label={wide?'右側の企業情報':'企業情報'} aria-controls={wide?'company-pane':undefined}>
    <span className="target-label">{wide?<PanelRight/>:<Rows2/>}{wide?'右側 · ':''}{focus.ticker}</span>
    <button className="secondary company-toggle" aria-pressed={profileOpen&&people===null} onClick={()=>{
      if(profileOpen&&people===null){compare(null);showProfile(false)}else expandProfile()
    }}><Building2 size={15}/>企業・決算</button>
    {d.finance?.leadership&&<button className="secondary leadership-toggle" aria-pressed={profileOpen&&people!==null} onClick={()=>expandProfile(people===null?'':null)}><ContactRound size={15}/>創業者・CEO</button>}
   </div>
 </div>}
 {barrierActive?<EntryBarriers rows={all} selected={isFiltered?selected:null} clear={reset}
   view={barrierView} change={setBarrierView} pick={A} detail={id=>{A(id);compare(null);expandProfile()}}
   openList={()=>changeTab('table')} apply={()=>{
     const preset=u.presets.find(p=>p.name==='参入障壁')!
     editAxes(preset.keys);XY(preset.keys.slice(0,2));H('barrier_score');setChart('scatter');browseResults()
   }}/>:
 outlookActive?<AiOutlook outlook={outlook} focus={focus.id}
   set={next=>{setOutlookFilter(next);sortMarket(['outlook',1])}}
   pick={id=>A(id)} detail={id=>{A(id);compare(null);expandProfile()}} reset={reset} close={browseResults}/>:
 labActive&&lab==='growth'&&d.finance&&universes.finance.lookup.has(focus.id)?<GrowthLab
   all={universes.finance.rows} entries={entries} selected={growthInput} focus={universes.finance.lookup.get(focus.id)!}
   view={growthView} setView={next=>{
     setGrowthView(next)
     if(next!==standardView&&next.linear!==growthView.linear)return
     applyGrowth()
   }} terms={growthTerms} setTerms={next=>{setGrowthTerms(next);applyGrowth()}} source={salesSource}
   pick={r=>A(r.id)} close={browseResults}
   detail={e=>{drafts.current.delete(e.id);sendScenario({id:e.id,scenario:e.scenario,zeroDebt:e.assumed});A(e.id);openLab('dcf')}}
   apply={()=>{applyGrowth();browseResults()}}/>:
 labActive&&!ordered.length?noResults:
 labActive&&lab==='dcf'&&d.finance&&universes.finance.lookup.has(focus.id)?<ReverseDcf
   key={focus.id} row={universes.finance.lookup.get(focus.id)!} data={d.finance}
   drafts={drafts.current} launch={launch?.id===focus.id?launch:null}
   ready={ordered.filter(r=>dcfReady?.has(r.id))} pick={r=>A(r.id)}
   close={browseResults} detail={()=>{compare(null);expandProfile()}}/>:
 labActive&&lab==='peers'&&d.finance&&universes.finance.lookup.has(focus.id)?<PeerLab
   u={universes.finance} data={d.finance} selected={selected} base={universes.finance.lookup.get(focus.id)!} settings={peerSettings}
   pick={r=>A(r.id)} close={browseResults} detail={r=>{A(r.id);compare(null);expandProfile()}}
   apply={ids=>{setPeerSet({ids,ticker:focus.ticker});sortMarket(['peers',1]);browseResults()}}/>:
 cultureActive&&culture?<Culture data={culture} all={all} list={ordered} ordering={order} setOrdering={sortMarket} rule={cultureRule} change={setCultureRule}
   focus={focus} fixed={fixed} setFixed={setFixed} reset={reset} close={browseResults}
   pick={r=>{A(r.id);V(null);SA(false)}} detail={person=>{showCulture(false);expandProfile(person?'':null)}}
   plot={(a,b)=>{const keys=Array.from(new Set([a,b,'ct_tech','ct_dream','ct_ceo','ct_culture','ct_balance']));editAxes(keys);XY([a,b]);H('ct_ceo');setChart('scatter');showCulture(false)}}/>:<>
 {!wide&&extraPanels}
 {shown&&!pinRows.length?<section className="panel empty-library"><Bookmark size={32}/><h2>この対象には保存銘柄がありません</h2><p>気になる銘柄のブックマークを押して、後からまとめて比較できます。</p><button className="secondary" onClick={()=>changeTab('analysis')}>市場探索へ</button></section>:
 <div className={'columns '+(profileOpen?'docked':'')}>
 <div className="left-side" id="comparison-pane">
 {wide&&extraPanels}
 <div className={'analysis-area '+(tab==='analysis'?'has-charts':'')}>
 {tab==='analysis'&&<div className={'visuals '+(wide&&largePlot?'large-plot':'')}>
 <section className={'panel main-chart '+(zoom==='chart'?'fullscreen':'')}>
 <div className="panel-bar"><div className="inline"><h2>{modeLabel}</h2><small className="display-count">{num(displayCount)}{market?'区画':'点'}</small></div>
 <div className="toolbar"><div className="segments">
   <button onClick={()=>setChart('map')} className={market?'active':''}><LayoutDashboard/>面積図</button>
   <button onClick={()=>setChart('scatter')} className={chart==='scatter'?'active':''}><ChartScatter/>散布図</button>
   {pca&&<button onClick={()=>setChart('pca')} className={chart==='pca'?'active':''}><GitFork/>PCA</button>}
   {pca&&<button onClick={()=>setChart('space')} className={spatial?'active':''} aria-pressed={spatial}><Box/>3D</button>}
 </div>
 {wide&&!zoom&&<button className="secondary" aria-pressed={largePlot} onClick={()=>enlarge(!largePlot)}>{largePlot?'分割に戻す':'図を広げる'}</button>}
 <button title={zoom==='chart'?'元に戻す':'拡大表示'} className="icon-action" onClick={()=>Z(zoom?false:'chart')}>{zoom==='chart'?<Minimize2 size={15}/>:<Maximize2 size={15}/>}</button></div></div>
 <div className="chart-tools">{spatial?<><div className="segments">
   <button className={!spaceKeys?'active':''} onClick={()=>setSpaceKeys(null)}>主成分</button>
   <button className={spaceKeys?'active':''} onClick={()=>{if(!spaceKeys)setSpaceKeys([...new Set([...axes,...u.defaults])].slice(0,3))}}>指標を選ぶ</button>
 </div>{spaceKeys?<>{spatialAxes.map((a,i)=><AxisPicker ranked key={i} u={u} current={a} title={'XYZ'[i]+'軸'} pick={k=>setSpaceKeys(spaceKeys.map((old,j)=>i===j?k:old===k?spaceKeys[i]:old))}/>)}<span>順位配置</span></>:
   <><span>3軸の累積寄与率 {num(100*(pca?.variance.slice(0,3).reduce((s,n)=>s+n,0)??0),1)}%</span>{pcaControls}</>}
 </>:chart==='pca'?<><label className="rotation">回転 <input aria-label="投影角度" type="range" min="0" max="180" step="1" value={angle} onChange={e=>turn(+e.target.value)}/><b>{angle}°</b></label><button className="icon-action" title="投影角度を戻す" onClick={()=>turn(0)}><RotateCcw size={13}/></button><span>{pca?.features.length}指標 · 寄与率 {num(variance,1)}%</span>{pcaControls}</>:market?<>
   <span>面積 <b>時価総額</b></span><span>色 <b>{seed?groupNames[group]:'騰落率'}</b></span>
   {!seed&&<div className="heat-key">−{scale}%<i/>+{scale}%</div>}
   </>:finance?<>
    <AxisPicker u={u} current={x} title="X軸" pick={k=>switchAxis(0,k)}/>
    <button title="縦横を入れ替え" className="icon-action" onClick={()=>XY([xy[1],xy[0]])}><ArrowLeftRight size={14}/></button>
    <AxisPicker u={u} current={y} title="Y軸" pick={k=>switchAxis(1,k)}/>
    {rankButton}
   </>:<>
    <label>X<select value={xy[0]} onChange={e=>switchAxis(0,e.target.value)} aria-label="X軸">{u.axes.map(axisOptions)}</select></label>
    <button title="縦横を入れ替え" className="icon-action" onClick={()=>XY([xy[1],xy[0]])}><ArrowLeftRight size={14}/></button>
    <label>Y<select value={xy[1]} onChange={e=>switchAxis(1,e.target.value)} aria-label="Y軸">{u.axes.map(axisOptions)}</select></label>
    {allowRank&&rankButton}
   </>}</div>
 <div className="main-plot">
 {market?<TreeMap scale={scale} rows={tiles} focused={hover||focus.id} selected={selected} onHover={V} onFocus={byID} onPickGroup={chooseGroup}/>:
 spatial?<SpatialPlot key={spatialAxes.map(a=>a.key).join(',')+!!adjusted} rows={spatialRows} axes={spatialAxes} pca={!spaceKeys} u={u}
   selected={selected} focused={hover||focus.id} onFocus={byID} onHover={V} group={group} colors={grouping.colors} links={hover&&hover!==focus.id?[]:near}
   cutCount={cuts.length} undo={()=>setCuts(old=>old.slice(0,-1))} cut={step=>setCuts(old=>[...old,step])}/>:
 <Scatter rows={plotRows} ax={x} ay={y} byRank={allowRank&&rankPlot&&chart==='scatter'} selected={selected} focused={hover||focus.id} onHover={V} onFocus={byID} colors={grouping.colors} group={group} onSelect={box} links={hover&&hover!==focus.id?[]:near} brushes={chart==='pca'?(region?.angle===angle?region.box:{}):brushes}/>}
 </div>
 <div className="chart-foot"><span><MousePointer2 size={12}/>{spatial?'左ドラッグで回転 · 右で移動 · ホイールで拡大縮小 · Shift＋ドラッグで絞り込み':market?'銘柄を選択 · 見出しで絞り込み':'ドラッグで範囲選択 · 破線は中央値'}</span>
 <span>{selected.size-displayCount>0?'値不足 '+num(selected.size-displayCount)+' 件':market?'小区画は一覧で確認':'色は'+groupNames[group]}</span></div>
 </section>
 <section className="panel grouping">
  <div className="panel-bar"><h2>構成</h2><select value={group} aria-label="銘柄の分類" onChange={e=>toggleGroup(e.target.value as Group)}>{u.groups.map(k=><option key={k} value={k}>{groupNames[k]}</option>)}</select></div>
  <div className="bar-hint"><span>クリックで複数選択</span><span>銘柄数</span></div>
  <div className="bar-list" ref={barRef}>
  {barData.map(([k,n])=>{
    const m=counts.get(k)||0,c=grouping.colors.get(k)
    return <button key={k} className={'bar-line '+(groups.includes(k)?'chosen ':'')+(k===barFocus?'hovered':'')} onClick={()=>chooseGroup(k)} aria-pressed={groups.includes(k)} title={k+' '+num(m)+' / '+num(n)}>
      <i style={{background:c}}/><span className="truncate">{k}</span><div className="bar"><div style={{width:n/max*100+'%'}}/><b style={{width:m/max*100+'%',background:c}}/></div><b>{num(m)}</b>
    </button>})}
  </div>
 </section>
 <section className={'panel parallel '+(zoom==='parallel'?'fullscreen':'')}>
 <div className="panel-bar"><div className="inline"><h2>多次元比較</h2><small>平行座標 · {selectedAxes.length}軸</small></div>
 <div className="toolbar">
   <div className="segments"><button onClick={()=>RS(false)} className={!rank?'active':''}>実数</button><button onClick={()=>RS(true)} className={rank?'active':''}>順位</button></div>
   <button className="secondary" aria-haspopup="dialog" onClick={openAxes}><SlidersHorizontal size={13}/>軸を編集</button>
   <button className="icon-action" title={zoom==='parallel'?'多次元比較を元に戻す':'多次元比較を拡大'} onClick={()=>Z(zoom?false:'parallel')}>
     {zoom==='parallel'?<Minimize2 size={15}/>:<Maximize2 size={15}/>}
   </button>
 </div></div>
 <div className="parallel-slot">
 <Parallel rows={series} axes={selectedAxes} rankScale={rank} selected={selected} focused={hover||focus.id} brushes={brushes} onBrush={brush} onHover={V} onFocus={byID}/>
 </div>
 <div className="chart-foot"><span>縦軸をドラッグして絞り込み · クリックで解除</span><span className="pos">{desc.ticker}</span></div>
 </section>
 <section className="panel hist">
 <div className="panel-bar"><h2>分布</h2>{finance?<AxisPicker u={u} current={aHist} title="分布の指標" pick={H}/>:<select aria-label="分布の指標" value={aHist.key} onChange={e=>H(e.target.value)}>{u.axes.map(axisOptions)}</select>}</div>
 <Histogram rows={all} selected={selected} axis={aHist} onRange={pickRange} rangeValue={brushes[aHist.key]} focus={focus}/>
 <div className="chart-foot"><span>棒で絞り込み</span><span>中央値 {fmt(aHist,u.stats.get(aHist.key)?.med)}</span></div>
 </section>
 </div>}
 <StockTable key={u.scope} rows={ordered} query={tableSearch} setQuery={shown?searchSaved:searchTable} sort={order} setSort={setOrder} follow={wide} u={u} pick={pick} active={focus.id} axes={selectedAxes} expand={tab!=='analysis'} edit={openAxes}/>
 </div>
 </div>
 {wide&&profileOpen&&<PanelDivider/>}
 <div className={'aside-shell '+(showAside?'mobile-open':'')} ref={asideRef} id="company-pane">
 <button className="mobile-close icon-action" aria-label="詳細を閉じる" onClick={()=>SA(false)}><X size={18}/></button>
 {!ordered.length?noResults:<Detail openBarrier={!shown&&selected.has(focus.id)?openBarriers:undefined} brief={wide&&company?company:<CompanyBrief {...profile} open={()=>expandProfile()} openPeople={()=>expandProfile('')}/>} u={u} r={focus} axes={selectedAxes} peers={peers} pick={pick} inside={selected.has(focus.id)} goSeed={()=>go('seed')} goFinance={d.finance?.rows.length&&focus.market?()=>go('finance'):undefined} linked={link&&tab==='analysis'} toggleLink={()=>{if(market)setChart('scatter');if(tab!=='analysis')changeTab('analysis');L(!(link&&tab==='analysis'));SA(false);window.scrollTo(0,0)}}/>}
 </div>
 {showAside&&<div className="mobile-back" onClick={()=>SA(false)}/>}
 <button className="mobile-detail" onClick={()=>SA(true)}><PanelRightOpen size={16}/>{focus.ticker} 詳細</button>
 </div>}
 </>}
 {axesOpen&&<AxisEditor u={u} axes={axes} change={saveAxes} close={()=>AO(false)}/>}
 {explain&&d.finance&&<Modal title="主成分と軸の説明" close={()=>explanation(false)}><p>「比較軸で再計算」は平行座標で選んだ全指標がそろう銘柄を使います。投影を切り替えるとPCA範囲だけ解除します。類似銘柄は標準の5指標を使います。</p><Guide d={{...d,finance:{...d.finance,pca:pca??null}}} u={u}/></Modal>}
 </div>
}
async function boot(){
 const snap=document.getElementById('snapshot')
 const d:Dataset=snap?JSON.parse(snap.textContent!):await fetch(archive?'/api/original':'/api/dataset').then(r=>{if(!r.ok)throw Error('API ('+r.status+')');return r.json()})
 if(!d.market?.rows.length&&!d.seed?.length)throw Error('市場データと旧調査が空です')
 if(!archive&&d.market.meta.coordinated){
   try{
     await connectSettings(d.market.meta.browser)
     const pins=JSON.parse(storedValue('pins')??'[]')
     useSaved.setState({ids:new Set(Array.isArray(pins)?pins:[])})
   }catch{d.market.meta.updateIssue='設定の移行に失敗しました。バックアップを確認してください。'}
 }
 createRoot(document.getElementById('root')!).render(<App d={d}/>)
}
boot().catch(e=>{document.querySelector('#root')!.textContent='データを読み込めません。MarketAtlas.html またはローカルサーバーから開いてください。 '+e.message})

