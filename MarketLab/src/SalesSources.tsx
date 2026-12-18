import {useEffect,useMemo,useRef,useState} from 'react'
import {csvParse,tsvParse} from 'd3'
import {num,saveCSV,type Row} from './model'
import {Modal,stored} from './Panels'
import {estimateIssue,forecastRates,type Entry,type Estimates} from './growthModel'
import {archive} from './live'
import {backup} from './backup'

const key='growth.annual-sales.v1'
export const analystUrl=(t:string)=>'https://finance.yahoo.com/quote/'+encodeURIComponent(t.replace('.','-'))+'/analysis/'

export function useSales(snapshot:Estimates|undefined,universe:Row[],revision=''){
  const [local,update]=useState<Estimates>(()=>stored<Estimates>(key,{}))
  const [message,status]=useState('')
  const [busy,toggle]=useState(false)
  const [pending,remainder]=useState<Row[]>([])
  const controller=useRef<AbortController|null>(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  const estimates=useMemo(()=>{
    const merged={...snapshot}
    if(archive&&location.protocol!=='file:')return merged
    const ids=new Map(universe.map(r=>[r.ticker,r]))
    for(const [t,v] of Object.entries(local)){
      const row=ids.get(t)
      if(row?.market?.newIdentity&&!v?.cik||v?.cik&&v.cik!==row?.finance?.cik)continue
      if(v?.observed&&(!merged[t]||merged[t].observed<=v.observed))merged[t]=v
    }
    return merged
  },[local,snapshot,universe])
  function save(next:Estimates){
    update(next)
    try{localStorage.setItem('atlas.v1.'+key,JSON.stringify(next));return true}
    catch{return false}
  }
  async function refresh(rows:Row[]){
    if(controller.current||!rows.length)return
    toggle(true)
    const request=new AbortController()
    controller.current=request
    const symbols=rows.map(r=>r.ticker)
    let done=0,count=0,failure='',saved=true
    const received={...local}
    try{
      if(rows[0]?.market?.live)await backup('auto')
      while(done<symbols.length){
        status('売上予想を照会中　'+num(done)+' / '+num(symbols.length)+'　取得 '+num(count))
        const batch=symbols.slice(done,done+12)
        const res=await fetch('/api/estimates?'+new URLSearchParams({symbols:batch.join(',')}),{signal:request.signal,cache:'no-store',headers:{'X-MarketAtlas':'save','X-MarketAtlas-Revision':revision}})
        if(!res.ok){failure=res.status===409?'名簿変更あり。最新の保存分を開いてください':res.status===429?'配信元の利用制限':'通信エラー';break}
        const result=await res.json()
        for(const t of batch)if(result[t]?.observed&&(!estimates[t]||estimates[t].observed<=result[t].observed)){
          received[t]={...result[t],cik:rows.find(r=>r.ticker===t)?.finance?.cik??undefined}
          count++
        }
        done+=batch.length
        saved=save({...received})
      }
    }catch{failure=request.signal.aborted?'中断':'通信エラー'}
    finally{
      remainder(rows.slice(done))
      status((failure||'完了')+'　照会 '+num(done)+' / '+num(symbols.length)+'　取得 '+num(count)+
        (saved?'':'　ブラウザーの容量不足のため画面内のみ反映'))
      controller.current=null
      toggle(false)
    }
  }
  return {estimates,local,busy,message,pending,refresh,stop:()=>controller.current?.abort(),save,status}
}
export type SalesSource=ReturnType<typeof useSales>

export function SalesSources({source,all,entries,focus,close}:{
  source:SalesSource,all:Row[],entries:Entry[],focus:Row,close:()=>void
}){
  const {estimates,local,busy,refresh,status,save}=source
  const online=!archive
  const uncovered=(r:Row)=>forecastRates(estimates[r.ticker]).two==null||
    !!(r.market?.live&&estimateIssue(estimates[r.ticker],r.market.checked,r.finance?.filed,r.finance?.end))
  const active=entries.filter(e=>e.base&&uncovered(e.row)).map(e=>e.row)
  const missing=all.filter(uncovered)
  const importSales=async(file:File)=>{
    try{
      const text=(await file.text()).replace(/^\uFEFF/,'')
      const rows=(text.includes('\t')?tsvParse:csvParse)(text)
      const symbols=new Set(all.map(r=>r.ticker))
      const incoming:Estimates={}
      let skipped=0
      for(const row of rows){
        const ticker=row.ticker?.trim().toUpperCase()??''
        const {observed,currency}=row
        const base=Number(row.year_ago),a=Number(row.current),b=Number(row.next)
        const n=Number(row.current_n),m=Number(row.next_n)
        if(!symbols.has(ticker)||!/^\d{4}-\d\d-\d\d$/.test(observed)||!Number.isFinite(Date.parse(observed))||
          new Date(observed).toISOString().slice(0,10)!==observed||Date.parse(observed)>Date.now()+86400000||
          !/^[A-Z]{3}$/.test(currency)||![base,a,b].every(v=>Number.isFinite(v)&&v>0)||
          ![n,m].every(v=>Number.isSafeInteger(v)&&v>0)||estimates[ticker]?.observed>observed||incoming[ticker]){
          skipped++;continue
        }
        incoming[ticker]={observed,source:'CSV',cik:all.find(r=>r.ticker===ticker)?.finance?.cik??undefined,current:{currency,avg:a,base,n,growth:100*(a/base-1)},
          next:{currency,avg:b,base:a,n:m,growth:100*(b/a-1)}}
      }
      if(all[0]?.market?.live)await backup('auto')
      const saved=save({...local,...incoming})
      status('CSV反映 '+num(Object.keys(incoming).length)+' 件　形式不一致・古い値・重複など '+num(skipped)+' 件'+(saved?'':'　この画面内のみ反映'))
    }catch{status('CSVを読み取れません。列名と文字コードを確認してください。')}
  }
  return <Modal title="アナリスト売上予想の補充" close={close}>
    <p>Yahoo Finance の今期・翌期の通期売上予想を <a href="https://www.tigzig.com/apis/yahoo-finance" target="_blank" rel="noreferrer">Tigzig API</a> 経由で取得します。銘柄記号を12件ずつ送信します。取得には時間がかかり、配信元の利用制限や予想のない銘柄があります。</p>
    <p>全{num(all.length)}銘柄のうち両期の有効な予想がそろうのは {num(all.length-missing.length)}銘柄です。不足分には期限切れも含みます。照会結果は順次保存します。</p>
    <div className="gx-import">
      {online?<>{([
        [focus.ticker+' を更新',[focus]],['逆DCF基礎ありの不足分',active],
        ['全銘柄の不足分',missing],['全銘柄を更新',all]
      ] as [string,Row[]][]).map(([label,rows])=><button key={label} className="secondary" onClick={()=>refresh(rows)}
        disabled={busy||!rows.length}>{label}（{num(rows.length)}）</button>)}</>:<p>オンラインでの補充は Start.cmd から起動してください。</p>}
      {busy&&<button className="secondary" onClick={source.stop}>照会を中断</button>}
      {!busy&&source.pending.length>0&&<button className="secondary" onClick={()=>refresh(source.pending)}>続きから照会（{num(source.pending.length)}）</button>}
    </div>
    <p role="status" className="warn">{source.message}</p>
    <h3>手元にあるコンセンサス予想を取り込む</h3>
    <p>UTF-8のCSVまたはタブ区切りファイルを選びます。前期実績、今期平均、翌期平均の金額は同じ通貨の原単位で入力します。各期の集計人数と取得日が必須です。組み込みデータより古い値は反映しません。</p>
    <div className="gx-import">
      <button className="secondary" onClick={()=>saveCSV([['ticker','observed','currency','year_ago','current','next','current_n','next_n'],
        ...all.map(r=>[r.ticker])],'market-atlas-sales-template.csv')}>全銘柄のひな形CSV</button>
      <input type="file" accept=".csv,.tsv" aria-label="売上予想CSV" disabled={busy} onChange={e=>{
        const f=e.currentTarget.files?.[0];if(f)importSales(f);e.currentTarget.value=''
      }}/>
    </div>
    <p>保存済みの予想は取得日が新しい順で採用します。CSVから入力した値には「CSV」と表示します。照会先にCSVの内容や予測の前提は送信しません。</p>
  </Modal>
}
