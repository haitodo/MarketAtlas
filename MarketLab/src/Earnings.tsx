import {useCallback,useEffect,useRef,useState} from 'react'
import {ExternalLink,FileClock,FileSpreadsheet,Pause,Play,RefreshCw} from 'lucide-react'
import {Modal} from './Panels'
import type {Dataset,Row,FinanceRow,Financials} from './model'
import './earnings.css'
import {settings} from './backup'

type Filing=[ticker:string,filed:string,form:string,url:string,end?:string]
type Histories=NonNullable<Financials['network']>['h']
type Screens=NonNullable<Financials['benefits']>
type Patch={
 fields:Pick<Financials,'asOf'|'notes'|'secVersion'|'pca'|'axes'>,metrics:Dataset['metrics'],
 rows:Record<string,FinanceRow|Pick<FinanceRow,'projection_x'|'projection_y'|'projection_z'|'values'>>,
 profiles:Financials['profiles'],history:Record<string,Partial<Histories[string]>>,
 screens:Record<string,Partial<Screens[string]>>
}

function mergeResults(source:Dataset,patch:Patch):Dataset{
 const f=source.finance
 if(!f?.network||!patch.fields.secVersion||Object.keys(patch.rows).length!==f.rows.length)throw Error()
 const h={...f.network.h},benefits=f.benefits?{...f.benefits}:undefined
 const rows=f.rows.map(row=>{
   const t=row.ticker,next=patch.rows[t]
   if(!next||('ticker' in next&&next.ticker!==t))throw Error()
   if(patch.history[t])h[t]={...h[t],...patch.history[t]}
   if(benefits&&patch.screens[t])benefits[t]={...benefits[t],...patch.screens[t]}
   return 'ticker' in next?next:{...row,...next,values:{...row.values,...next.values}}
 })
 return {...source,metrics:patch.metrics,finance:{...f,...patch.fields,rows,benefits,
   network:{...f.network,h},profiles:{...f.profiles,...patch.profiles}}}
}
type Action='start'|'pause'|'resume'
type Status={
 revision?:string,
 phase:'idle'|'running'|'applying'|'done'|'paused'|'error',total:number,securities:number,
 done?:number,started?:number,ended?:number,retryAt?:number,message?:string,version:string,
 failed?:[string,string][],changed?:string[],missing:string[],waiting:Filing[],applied:Filing[],skipped:string[]
}
const count=(x:number)=>x.toLocaleString('ja-JP')
const jst=(t:number)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',dateStyle:'short',timeStyle:'short'}).format(t*1000)+' JST'
const active=(s?:Status)=>s?.phase==='running'||s?.phase==='applying'

function Filings({rows,title,expand}:{rows:Filing[],title:string,expand?:boolean}){
 if(!rows.length)return null
 return <details open={expand}>
  <summary>{title}　{count(rows.length)} 銘柄</summary>
  <div className="sec-files">
   {[...rows].sort((a,b)=>b[1].localeCompare(a[1])||a[0].localeCompare(b[0])).map(([ticker,date,form,url,end])=>
    <a key={ticker} href={url} target="_blank" rel="noreferrer" title="SECの提出書類を開く">
     <b>{ticker}</b><span>{end?end+' 期':'数値待ち'}</span><span>{form}</span><span>{date} 提出</span><ExternalLink size={13}/>
    </a>)}
  </div>
 </details>
}

export default function Earnings({source,replace,focus}:{
 source:Dataset,replace:(d:Dataset)=>void,focus:{current:Row|null}
}){
 const [state,show]=useState<Status>()
 const [opened,open]=useState(false)
 const [error,warn]=useState('')
 const [posting,post]=useState(false)
 const [receiving,receive]=useState(false)
 const [retry,again]=useState(0)
 const request=useRef<AbortController|null>(null)
 const revision=source.market.meta.revision??''
 const load=useCallback(async(action?:Action)=>{
   request.current?.abort()
   const controller=request.current=new AbortController()
   const signal=controller.signal
   if(action)post(true)
   try{
     const params=action?'?'+new URLSearchParams({action,focus:focus.current?.market?.ticker??''}):''
     const response=await fetch('/api/earnings'+params,{signal,cache:'no-store',
       ...(action?{method:'POST',headers:{'X-MarketAtlas-Revision':revision,'X-MarketAtlas':'earnings','Content-Type':'application/json'},body:JSON.stringify(settings())}:{})})
     if(!response.ok)throw Error(response.status===503?'財務DBまたは更新ファイルを読み込めません。':'決算更新に接続できません。Start.cmd から起動し直してください。')
     const next:Status=await response.json()
     if(!signal.aborted){show(next);warn('')}
   }catch(e){
     if(!signal.aborted)warn(e instanceof Error?e.message:'通信エラー')
   }finally{if(!signal.aborted)post(false)}
 },[focus,revision])
 useEffect(()=>{load();return()=>request.current?.abort()},[load])
 useEffect(()=>{
   if(posting)return
   const id=window.setInterval(()=>load(),active(state)?3000:opened?10000:60000)
   return()=>clearInterval(id)
 },[state?.phase,posting,opened,load])
 const changedUniverse=!!revision&&!!state?.revision&&state.revision!==revision
 const current=source.finance?.secVersion??''
 const [applyError,applyWarning]=useState(false)
 useEffect(()=>{
   if(changedUniverse||!state?.version||state.version===current){receive(false);return}
   const controller=new AbortController()
   receive(true);applyWarning(false)
   // Keep the market object intact. Quote requests, screen selections, saved
   // symbols and manual DCF scenarios are independent of the SEC revision.
   fetch('/api/earnings/results',{signal:controller.signal,headers:{'X-MarketAtlas-Revision':revision},cache:'no-store'}).then(async response=>{
     if(!response.ok)throw Error()
     const patch:Patch=await response.json()
     if(!controller.signal.aborted)replace(mergeResults(source,patch))
   }).catch(()=>{if(!controller.signal.aborted)applyWarning(true)})
     .finally(()=>{if(!controller.signal.aborted)receive(false)})
   return()=>controller.abort()
 },[changedUniverse,revision,state?.version,current,source,replace,retry])
 const s=state,busy=active(s),paused=s?.phase==='paused'
 const failed=s?.failed??[],changed=new Set(s?.changed??[])
 const progress=s?.total?Math.floor(100*(s.done??0)/s.total):0
 const limited=(s?.retryAt??0)>Date.now()/1000
 const stale=changedUniverse||!!error||applyError||s?.phase==='error'||!!failed.length||paused
 const label=changedUniverse?'名簿変更あり':error?'接続を確認':applyError?'反映を再試行':receiving||s?.phase==='applying'?'決算反映中':
   busy?'決算確認 '+progress+'%':paused?'一時停止 '+progress+'%':s?.phase==='error'?'更新エラー':
   s?.phase==='done'?(failed.length?'未取得 '+failed.length+' 社':'決算 '+count(changed.size)+' 銘柄更新'):'取得状況'
 const start=(action:Action)=>{open(true);void load(action)}
 return <div className="sec-tools">
   <button className="secondary" disabled={changedUniverse||posting||busy||receiving||limited}
     title="無料のSEC公式APIで全銘柄の新しい決算を確認" onClick={()=>start(paused?'resume':'start')}>
     {paused?<Play size={14}/>:<RefreshCw size={14}/>}決算{paused?'再開':'更新'}
   </button>
   <button className={'sec-status '+(stale?'warn':'')} aria-label="決算の取得状況" title="取得状況と出典を表示"
     onClick={()=>{open(true);void load()}}>
     <FileClock size={14}/><span role="status">{label}</span>
   </button>
   {opened&&<Modal title="決算更新 · SEC EDGAR" close={()=>open(false)}>
    <div className="sec-info">
     {error&&<p role="alert" className="warn">{error}</p>}
     {changedUniverse&&<p className="warn">名簿が更新されました。<a href="/?saved=1" target="_blank" rel="noreferrer">最新の保存分を開く</a></p>}
     {!changedUniverse&&applyError&&<p className="warn">表示の更新に失敗しました。前の数値を表示しています。 <button className="secondary" onClick={()=>again(n=>n+1)}>再反映</button></p>}
     {s&&<>
      <div className="sec-phase">
       <FileSpreadsheet size={18}/><strong>{busy?'提出書類を確認中':s.phase==='idle'?'全銘柄の決算を確認':paused?'一時停止中':s.phase==='error'?'更新エラー':failed.length?'一部未取得':'確認完了'}</strong>
       <span>{count(s.done??0)} / {count(s.total)} 社</span>
       {busy?<button className="secondary" disabled={posting||s.phase==='applying'} onClick={()=>start('pause')}><Pause size={14}/>一時停止</button>:
        <button className="secondary" disabled={posting||receiving||limited} onClick={()=>start(paused?'resume':'start')}><Play size={14}/>{paused?'続きから再開':'全件を確認'}</button>}
      </div>
      <progress value={s.done??0} max={s.total}/>
      <p>{count(s.securities)} 銘柄を発行体ごとに確認します。
       {busy?'この画面を閉じてもサーバーで処理を続けます。全件の確認には通常20分前後かかります。':
        s.ended?'最終処理 '+jst(s.ended):'最初に表示中の銘柄を確認します。'}</p>
      {s.message&&<p className="warn">{s.message}{limited&&s.retryAt&&' 再開目安 '+jst(s.retryAt)}</p>}
      <div className="sec-totals">
       <span>今回の更新<b>{count(changed.size)} 銘柄</b></span>
       <span>数値待ち<b>{count(s.waiting.length)} 銘柄</b></span>
       <span>通信・照合エラー<b className={failed.length?'warn':''}>{count(failed.length)} 社</b></span>
      </div>
      {receiving&&<p>取得した決算をグラフと分析に反映しています。</p>}
      <Filings rows={s.applied.filter(([t])=>changed.has(t))} title="今回反映した決算" expand/>
      <Filings rows={s.waiting} title="数値待ちの提出書類"/>
      <Filings rows={s.applied.filter(([t])=>!changed.has(t))} title="前回までに反映した決算"/>
      {!!failed.length&&<details><summary>未取得の発行体</summary><p>{failed.map(([t,why])=>t+'（'+why+'）').join('、')}</p></details>}
      {!!s.missing.length&&<details><summary>発行体番号を確認できない銘柄　{s.missing.length} 件</summary><p>{s.missing.join('、')}</p></details>}
      {!!s.skipped.length&&<details><summary>変則決算期・通貨・単位などの要確認　{s.skipped.length} 件</summary><p>{s.skipped.join('、')}</p></details>}
      <p>速報のみの場合は前回の決算を維持します。時価総額と倍率は株価と株数を照合後に再計算します。過去の期末株価・予想・調査時点の評価は別管理です。</p>
      <div className="sec-foot"><a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces" target="_blank" rel="noreferrer">SEC公式APIの仕様 <ExternalLink size={12}/></a>
       <button className="secondary" onClick={()=>open(false)}>{busy?'更新を続けて戻る':'画面に戻る'}</button></div>
     </>}
    </div>
   </Modal>}
 </div>
}
