import {useEffect,useState,useMemo} from 'react'
import type {Dataset,Financials,Market,PCA} from './model'
import type {Benefit} from './Benefits'

export const archive=location.protocol==='file:'||new URLSearchParams(location.search).get('archive')==='1'
type Point=[number|null,number|null,number|null]
type PriceRow={cap:number|null,issue:string|null,dcfIssue:string|null,basis?:Record<string,string>,values:Record<string,number|null>,market:Point,finance:Point,
 screen?:Partial<Benefit>,model?:[number,string,string,number]}
type Pricing={rows:Record<string,PriceRow>,marketPca:PCA|null,pca:PCA|null,checked:string}
const coords=([projection_x,projection_y,projection_z]:Point=[null,null,null])=>({projection_x,projection_y,projection_z})
const multiples=['market_cap_usd_m','pe_trailing','psr_derived','pb_ratio','fcf_yield_pct','buyback_yield',
 'net_debt_market_cap_pct_derived','one_point_gain_market_cap_pct_derived','enterprise_value',
 'psr_percentile_peer','peer_gap','peer_baseline','net_debt_usd_m_derived','net_cash_usd_m','net_interest_bearing_debt']
const missing=Object.fromEntries(multiples.map(k=>[k,null]))
function merge(d:Dataset,f:Financials,p?:Pricing,error=''){
 const h={...f.network?.h},benefits=f.benefits?{...f.benefits}:undefined
 const rows=f.rows.map(r=>{
   const t=r.ticker,x=p?.rows[t]
   if(h[t])h[t]={...h[t],model:x?.model||undefined}
   if(benefits?.[t])benefits[t]={...benefits[t],...(x?.screen??{psr:null,gap:null,peer_psr:null,
     candidate:false,implied_3y:null,relative_z:null,cap_m:null})}
   const dcf=r.dcf&&(!x||x.issue)?{...r.dcf,shares:undefined}:x?.dcfIssue?{...r.dcf,debt:undefined,cash:undefined}:r.dcf
   return {...r,dcf,...coords(x?.finance),values:{...r.values,...(x?.values??missing)}}
 })
 const axes=f.axes.map(a=>multiples.includes(a.key)?{...a,count:rows.filter(r=>r.values[a.key]!=null).length,
    source:'株価・照合済み株数 / 通期実績・直近の現金と負債 / 同業再計算',
    method:a.key==='market_cap_usd_m'?'株価 × 照合済み株数（百万米ドル）':a.method}:a)
 const marketRows=d.market.rows.map((r):Market=>{
   const x=p?.rows[r.ticker]
   return {...r,...coords(x?.market),live:true,checked:p?.checked,dcfIssue:x?.dcfIssue,basis:x?.basis,cap:x?.cap??null,
     valuationIssue:x?x.issue:error||'評価を再計算中',capDay:x?.cap?r.quoteDay:null}
 })
 return {...d,finance:{...f,rows,axes,benefits,pca:p?.pca??null,network:f.network?{...f.network,h}:undefined},
   market:{...d.market,pca:p?.marketPca??null,rows:marketRows}}
}

export function useLive(data:Dataset){
 const [day,clock]=useState(()=>new Date().toDateString())
 const enabled=!archive&&data.market.meta.managed&&!!data.finance
 useEffect(()=>{
   if(!enabled)return
   const timer=setInterval(()=>clock(new Date().toDateString()),60000)
   return ()=>clearInterval(timer)
 },[enabled])
 const [state,set]=useState<{data:Dataset,prices?:Pricing,error?:string}>()
 useEffect(()=>{
   if(!enabled)return
   const c=new AbortController()
   const body=Object.fromEntries(data.market.rows.filter(r=>r.price&&r.quoteDay).map(r=>[r.ticker,{
     day:r.quoteDay,price:r.price,volume:r.volume,change:r.change,anchorDay:r.anchorDay,anchorClose:r.anchorClose
   }]))
   fetch('/api/valuation?version='+(data.finance?.secVersion??'')+'&revision='+data.market.meta.revision,{method:'POST',signal:c.signal,
     headers:{'X-MarketAtlas':'valuation','Content-Type':'application/json'},body:JSON.stringify(body)})
    .then(r=>{if(!r.ok)throw Error(String(r.status));return r.json()})
    .then(prices=>{if(!c.signal.aborted)set({data,prices})})
    .catch(e=>{if(!c.signal.aborted)set({data,error:e.message==='409'?'データ変更あり。最新の保存分を開いてください':'再計算失敗。再読込してください'})})
   return ()=>c.abort()
 },[enabled,data,day])
 const result=state?.data===data?state:null
 const d=useMemo(()=>enabled?merge(data,data.finance!,result?.prices,result?.error):data,[enabled,data,result])
 return {d,pending:enabled&&!result,error:result?.error}
}
