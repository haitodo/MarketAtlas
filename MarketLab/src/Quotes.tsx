import {useEffect,useMemo,useRef,useState} from 'react'
import {RefreshCw} from 'lucide-react'
import type {Dataset,Row} from './model'
import './quotes.css'
import {archive,useLive} from './live'
import {backup,settings,storedValue} from './backup'

const periods={day:'前営業日終値比',week:'今週',month:'今月',year:'今年', '1y':'1年前比','3y':'3年前比','5y':'5年前比'}
type Period=keyof typeof periods
type Quote={day:string,price:number,volume:number|null,stamp:number|null,bases:Partial<Record<Period,[string,number]>>,anchorDay?:string,anchorClose?:number,source?:string}
type Book=Record<string,Quote>
const offline=archive
const savedOnly=new URLSearchParams(location.search).has('saved')
const jst=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',dateStyle:'short',timeStyle:'medium'})
const time=(stamp:number)=>jst.format(stamp*1000)+' JST'
const history={day:0,week:0,month:0,year:1,'1y':1,'3y':2,'5y':3}

export function useQuotes(source:Dataset,focus:{current:Row|null},replace:(data:Dataset)=>void){
 const [period,select]=useState<Period>('day')
 const [revision,refresh]=useState(0)
 const [book,publish]=useState<Book|null>(()=>{
   const cached:Book=source.market.meta.cachedQuotes??{}
   return !offline&&Object.keys(cached).length?cached:null
 })
 const auto=!!source.market.meta.coordinated&&(storedValue('autoUpdate')??String(source.market.meta.autoDefault))==='true'
 const [busy,loading]=useState(!offline&&!savedOnly&&!auto)
 const [error,warn]=useState('')
 const [progress,report]=useState(0)
 const [request,setRequest]=useState<Period>('day')
 function choose(p:Period){
   select(p)
   if(!offline&&(history[p]>history[request]||error)){
     loading(true)
     if(p===request)refresh(n=>n+1)
     else setRequest(p)
   }
 }
 const tickers=useMemo(()=>source.market.rows.slice().sort((a,b)=>(b.cap??0)-(a.cap??0)).map(r=>r.ticker),[source.market.rows])
 const previous=useRef<Book>(book??{})
 useEffect(()=>{
   if(offline||(savedOnly||auto)&&!revision&&request==='day')return
   const controller=new AbortController()
   const {signal}=controller
   const pending=new Set(tickers)
   const next:Book={}
   let done=0,failures=0,stop='',last=0
   loading(true);warn('');report(0)
   if(source.market.meta.coordinated){
     const run=async()=>{
       const params=new URLSearchParams({action:'quotes',period:request,focus:focus.current?.ticker??''})
       const headers={'X-MarketAtlas':'operations','X-MarketAtlas-Revision':source.market.meta.revision,'Content-Type':'application/json'}
       const res=await fetch('/api/operations?'+params,{method:'POST',headers,body:JSON.stringify(settings()),signal})
       let state=await res.json()
       if(!res.ok)throw Error(state.detail||'株価の更新に失敗しました。')
       while(state.busy&&!signal.aborted){
         if(state.progress.total)report(Math.min(99,Math.floor(state.progress.done/state.progress.total*100)))
         await new Promise(resolve=>setTimeout(resolve,1500))
         state=await fetch('/api/operations',{signal,cache:'no-store'}).then(r=>r.json())
       }
       if(state.error||state.results.quotes?.error)throw Error(state.error||state.results.quotes.error)
       const latest:Dataset=await fetch('/api/dataset',{signal,cache:'no-store'}).then(r=>r.json())
       if(signal.aborted)return
       if(latest.market.meta.revision!==source.market.meta.revision)throw Error('名簿変更あり。最新の保存分を開いてください')
       previous.current=latest.market.meta.cachedQuotes
       publish(previous.current)
       replace(latest)
       warn(state.results.quotes?.status==='partial'?'一部未取得 '+state.results.quotes.failed+' 件':'')
     }
     run().catch(e=>{if(!signal.aborted)warn(e.message)}).finally(()=>{if(!signal.aborted)loading(false)})
     return ()=>controller.abort()
   }
   async function worker(){
     while(!signal.aborted&&!stop&&pending.size){
       const first=focus.current?.ticker??'AAPL'
       const batch=pending.delete(first)?[first]:[]
       for(const t of pending){
         batch.push(t);pending.delete(t)
         if(batch.length===19)break
       }
       try{
         const params=new URLSearchParams({period:request,symbols:batch.join(',')})
         const res=await fetch('/api/quotes?'+params,{signal,cache:'no-store',headers:{'X-MarketAtlas':'save','X-MarketAtlas-Revision':source.market.meta.revision??''}})
         if(res.status===409)stop='名簿変更あり。最新の保存分を開いてください'
         if(res.status===429)stop='配信元の利用制限'
         if(!res.ok)throw Error()
         const quotes:Book=await res.json()
         if(signal.aborted)return
         for(const [ticker,q] of Object.entries(quotes)){
           const old=previous.current[ticker]
           if(old?.stamp&&q.stamp&&old.stamp>q.stamp)continue
           if(old?.day===q.day)q.bases={...old.bases,...q.bases}
           next[ticker]=q
         }
         failures=0
       }catch{
         if(signal.aborted)return
         if(++failures>=4&&!stop)stop='通信エラー'
       }
       done+=batch.length
       report(Math.floor(done/tickers.length*100))
       // Rebuilding rankings for every network response blocks chart interaction.
       if(!source.market.meta.managed&&(!last||performance.now()-last>15000||batch.includes(focus.current?.ticker??''))&&Object.keys(next).length){
         publish({...next});last=performance.now()
       }
     }
   }
   const init=source.market.meta.managed?backup('auto'):Promise.resolve()
   init.then(()=>Promise.all(Array.from({length:3},worker))).then(()=>{
     if(signal.aborted)return
     if(Object.keys(next).length){
       previous.current={...previous.current,...next}
       publish(previous.current)
       warn(stop?stop+' · 一部のみ取得':'')
     }else warn((stop||'株価を取得できません')+' · 前のデータを表示')
     loading(false)
   }).catch(()=>{
     if(!signal.aborted){warn('事前保存に失敗したため更新を停止');loading(false)}
   })
   return ()=>controller.abort()
 },[source.market.meta.revision,request,revision,focus])

 const quoted=useMemo(()=>{
   const rows=source.market.rows.map(r=>{
     const q:Quote|undefined=book?.[r.ticker]??r.dailyQuote
     const base=q?.bases[period]
     return {...r,price:q?.price??null,volume:q?.volume??null,quoteDay:q?.day,anchorDay:q?.anchorDay,anchorClose:q?.anchorClose,
       capDay:source.market.meta.quoteFetchedAt?.slice(0,10),
       change:q&&base?(q.price/base[1]-1)*100:null,
       quoteTime:q?.source==='CSV'?q.day+' 米国終値':q?.stamp?time(q.stamp):q? q.day+' 米国終値':'',quoteSource:q?.source??(q?(q.stamp?'Yahoo Finance':'保存日足'):null),base,period:periods[period]}
   })
   const scale={day:3,week:7,month:15,year:40,'1y':50,'3y':80,'5y':100}[period]
   return {...source,market:{...source.market,rows,meta:{...source.market.meta,scale}}}
 },[book,source,period])
 const {d,pending,error:valuationError}=useLive(quoted)
 const expired=d.market.rows.filter(r=>r.valuationIssue?.includes('期限切れ')).length
 const info=useMemo(()=>{
   const rows=d.market.rows
   const stamps=Object.values(book??{}).map(q=>q.stamp??0)
   const max=Math.max(0,...stamps)
   const dates=new Set(rows.filter(r=>r.base).map(r=>r.base![0]))
   const base=dates.size===1?[...dates][0]:dates.size?'銘柄別':null
   return {stamp:max?'最終取引 '+time(max):rows.find(r=>r.quoteTime)?.quoteTime||'価格なし',
     base,count:rows.filter(r=>r.change!=null).length}
 },[d,book])
 const controls=<div className="quote-tools">
   <label>騰落率 <select aria-label="騰落率の期間" value={period} onChange={e=>choose(e.target.value as Period)}>
     {Object.entries(periods).map(([key,name])=><option key={key} value={key} disabled={offline&&history[key as Period]>1}>{name}</option>)}
   </select></label>
   <span title="米国取引日。今週は先週末、今月は前月末、今年は前年末の終値から計算します。">{info.base?info.base+' 終値比':'比較値なし'}</span>
   <span title="取得銘柄のうち最も新しい時刻。銘柄ごとの日時・取得元は詳細に表示します。">{book?'保存株価 · 遅延あり':'保存日足'}　{info.stamp}</span>
   <span className={error||valuationError?'quote-warning':''} role="status">{offline?'収録時点の固定データ':busy?'取得中 '+progress+'%':pending?'評価を再計算中':valuationError||error||'騰落率 '+info.count.toLocaleString()+' / '+tickers.length.toLocaleString()+' 件'}</span>
   {!offline&&<button className="secondary" disabled={busy||pending} onClick={()=>{loading(true);setRequest(period);refresh(n=>n+1)}}><RefreshCw size={14}/>株価更新</button>}
   {location.protocol!=='file:'&&<a href={offline?'/':'/?archive=1'} target="_blank" rel="noreferrer">{offline?'最新評価へ':'収録時点を開く'}</a>}
   {!!expired&&<span className="quote-warning" title="データ管理で保留理由と期限を確認できます">期限・不足 {expired.toLocaleString()}</span>}
 </div>
 return {d,controls,busy:busy||pending}
}

export function QuoteBasis({r}:{r:Row}){
 const m=r.market
 if(!m?.quoteTime)return <small>株価未取得</small>
 return <small className="quote-basis">{m.quoteTime}　{m.period} · {m.base?m.base[0]+' 終値 $'+m.base[1]:'比較値なし'}</small>
}
