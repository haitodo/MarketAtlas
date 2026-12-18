import {useCallback,useEffect,useRef,useState} from 'react'
import {Archive,ArrowUpRight,Database,RefreshCw} from 'lucide-react'
import {Modal,persist,stored} from './Panels'
import {num,type Dataset,type Row} from './model'
import './manager.css'
import {applySettings,backup,exportSettings,settings,syncSettings} from './backup'

type Result={count?:number,error?:string,failed?:number,status?:string,source?:string,alternate?:number,uncovered?:number,missing?:string[],finished?:number,added?:string[],removed?:string[],renames?:Record<string,string>,unchecked?:number,issuerSource?:string}
const names:Record<string,string>={directory:'上場名簿・株数照合',quotes:'株価・出来高',earnings:'SEC 決算',estimates:'売上予想'}
const importNames:Record<string,string>={...names,caps:'参考時価総額'}
type Status={
 backups:string[],
 diagnostics?:{warnings:string[],size:number,quoteDate:string,historyDay?:string,historyDays:number,benchmarkDay?:string},
 stage:string,progress:{done?:number,count?:number,total?:number},results:Record<string,Result>,last:Record<string,number>,
 due:Record<string,number>,busy:boolean,stopping:boolean,total:number,error:string,generation:number,revision:string,
 sec:{total:number,done:number,waiting:number,phase:string,ended?:number,failed:number,skipped:number,applied:number,retryAt?:number}
}
const stamp=(t?:number)=>t?new Date(t*1000).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',year:'numeric'}):'未実行'
const now=()=>Date.now()/1000
const savedView=new URLSearchParams(location.search).has('saved')
function Coverage({data}:{data:Dataset}){
 const f=data.finance
 if(!f)return null
 const stocks=data.market.rows
 const references=stocks.filter(s=>s.capReference)
 const supplemented=f.rows.filter(r=>r.comparison)
 const fields=[['cap','時価総額'],['revenue','通期売上高'],['operating_income','営業利益'],['net_income_ttm_usd_m','純利益'],['q_sales','四半期売上']]
 return <details><summary>表示中の補完・未収録　参考時価総額 {num(references.length)} 銘柄　決算補足 {num(supplemented.length)} 銘柄</summary>
   <p>一覧の † にカーソルを合わせると出典と日付を確認できます。参考時価総額と決算の補足額は自動評価に使いません。</p>
   <p>時価総額は名簿の市況を優先し、不足分だけ Stock Analysis で補います。外貨建ての金額には欧州中央銀行（ECB）・国際決済銀行（BIS）の期間平均レートを使います。</p>
   {fields.map(([key,name])=>{
     const gaps=stocks.filter((s,i)=>(key==='cap'?s.cap:f.rows[i].values[key])==null)
     return <details key={key}><summary>{name}　収録 {num(stocks.length-gaps.length)} / {num(stocks.length)}　未収録 {num(gaps.length)}</summary>
       <div className="op-items">{gaps.map(s=>s.ticker).join(' ')||'未収録なし'}</div></details>
   })}
 </details>
}
export default function DataManager({d,focus,loading}:{d:Dataset,focus:{current:Row|null},loading:boolean}){
 const [state,set]=useState<Status>()
 const [opened,show]=useState(false)
 const [error,warn]=useState('')
 const [posting,post]=useState(false)
 const [choice,choose]=useState('')
 const [message,notify]=useState('')
 const [kind,select]=useState('quotes')
 const [feedback,inform]=useState('')
 const [settingsError,alert]=useState(false)
 useEffect(()=>{
   const failed=()=>alert(true)
   window.addEventListener('settings-failed',failed)
   return ()=>window.removeEventListener('settings-failed',failed)
 },[])
 const [auto,toggle]=useState(()=>stored('autoUpdate',!!d.market.meta.autoDefault))
 const initial=useRef(auto&&!savedView)
 const load=useCallback(async(action='')=>{
   if(action)post(true)
   try{
     const res=await fetch('/api/operations'+(action?'?'+new URLSearchParams({action,focus:focus.current?.ticker??''}):''),
       {cache:'no-store',...(action?{method:'POST',headers:{'X-MarketAtlas':'operations','Content-Type':'application/json'},body:JSON.stringify(settings())}:{})})
     const result=await res.json()
     if(!res.ok)throw Error(result.detail||'更新を開始できません')
     set(result);warn('')
   }catch(e){warn(e instanceof Error?e.message:'サーバーに接続できません')}
   finally{if(action)post(false)}
 },[focus])
 useEffect(()=>{void load()},[load])
 useEffect(()=>{
   const id=setInterval(()=>{if(!posting)void load()},state?.busy?2500:opened?10000:60000)
   return ()=>clearInterval(id)
 },[state?.busy,opened,posting,load])
 useEffect(()=>{
   if(!initial.current||!state||loading)return
   initial.current=false
   if(!state.busy&&!state.error&&Object.values(state.due).some(t=>t<=now()))void load('due')
 },[state,loading,load])
 const s=state,sec=s?.sec,stage=s?.stage||''
 const change=s?.results.directory
 const counts=stage==='earnings'?sec:s?.progress
 const dirty=s&&(s.generation!==d.market.meta.generation||s.revision!==d.market.meta.revision)
 const issue=error||s?.error||d.market.meta.updateIssue||(settingsError?'設定をDBに保存できません。設定をファイルに保存してください。':'')
 const diagnostics=s?.diagnostics
 const warning=diagnostics?.warnings.some(w=>!w.includes('未設定'))||Object.values(s?.results??{}).some(r=>r.error)
 const disabled=!s||s.busy||posting||loading||!!s.error||!d.finance
 const held=d.market.rows.filter(r=>r.valuationIssue||r.dcfIssue)
 const main=stage?(s?.stopping?'停止中':importNames[stage]||'準備中'):dirty?'更新を反映':issue||warning?'要確認':'データ管理'
 const point=choice||s?.backups[0]
 async function save(action:'manual'|'restore'|'import',file?:File){
   if(action!=='manual'&&!window.confirm(action==='restore'?'選択した時点のデータとブラウザー設定を復元します。現在の状態も退避します。':'現在の設定を退避して、ファイルから設定を復元します。'))return
   post(true);notify('')
   try{
     if(action==='import'&&file){
       if(file.size>12000000)throw Error('ファイルが大きすぎます')
       const doc=JSON.parse(await file.text())
       if(doc.format!=='MarketAtlas.settings/1')throw Error('設定ファイルではありません')
       await backup('manual')
       applySettings(doc.settings)
        await syncSettings(doc.settings,true)
     }else{
       const result=await backup(action==='restore'?'restore':'manual',point)
       if(action==='manual'){
         choose(result.name!);notify('保存しました。');await load();return
       }
       applySettings(result.settings!)
     }
     location.replace('/?saved=1&restored='+Date.now())
   }catch(e){notify(e instanceof Error?e.message:'処理に失敗しました')}
   finally{post(false)}
 }
 async function importCSV(file:File){
   if(!window.confirm(importNames[kind]+'を取り込みます。保存前に照合し、現在の状態を退避します。'))return
   post(true);inform('')
   try{
     if(file.size>32000000)throw Error('CSVは32MBまでです。')
     const res=await fetch('/api/import?kind='+kind,{method:'POST',headers:{'X-MarketAtlas':'import','X-MarketAtlas-Revision':d.market.meta.revision},body:file})
     const data=await res.json()
     if(!res.ok)throw Error(data.detail||'取り込みに失敗しました。')
     set(data);inform('受付済み。上の処理結果を確認してください。')
   }catch(e){inform(e instanceof Error?e.message:'取り込みに失敗しました。')}
   finally{post(false)}
 }
 const ticker=focus.current?.ticker
 return <div className="op-tools">
   <button className="secondary" onClick={()=>show(true)}><Database size={14}/>{main}</button>
   {opened&&<Modal title="データ管理" close={()=>show(false)}>
     <div className="op">
       <div className="op-head"><div><h3>米国上場株　{num(d.market.rows.length)} 銘柄</h3>
         <span>名簿 {d.market.meta.directoryCreated?.slice(0,10)??'未取得'}　·　時刻は日本時間</span></div>
         {stage?<button className="secondary" disabled={posting||s?.stopping} onClick={()=>load('stop')}>停止</button>:
         <button className="primary" disabled={disabled} onClick={()=>load('all')}><RefreshCw size={15}/>すべて更新</button>}
       </div>
       {issue&&<p role="alert" className="op-warn">{issue}</p>}
        {diagnostics?.warnings.map(w=><p key={w} className="op-warn">{w}</p>)}
       {stage&&<div role="status" className="op-progress">{main}　{counts?.total?num(counts.done??0)+' / '+num(counts.total):'処理中'}
         <progress max={counts?.total||1} value={counts?.total?counts.done:undefined}/></div>}
       {dirty&&<div className="op-apply">取得済みのデータを確認できます。<a href="/?saved=1" target="_blank" rel="noreferrer">最新の保存分を開く <ArrowUpRight size={14}/></a></div>}
       <table><thead><tr><th>更新対象</th><th>最終成功</th><th>最新の処理結果</th><th>次回目安</th><th/></tr></thead>
        <tbody>{Object.entries(names).map(([key,name])=>{
          const result=s?.results[key],due=s?.due[key],earnings=key==='earnings'
          const success=earnings&&sec?.phase==='done'&&!sec.failed&&result?.status!=='partial'?sec.ended:s?.last[key]
          return <tr key={key}><th>{name}</th><td>{stamp(success)}</td>
            <td className={result?.error||result?.status==='partial'?'op-warn':''} title={result?.error}>{stage===key?'更新中':result?.error?'失敗':<>
             {result?.status==='partial'?'部分成功 ':result?.status==='ok'?'成功 ':''}
             {result?.source==='CSV'?'CSV ':''}{earnings&&sec&&result?.source!=='CSV'?
              num(Math.max(0,(sec.done??0)-sec.failed))+' / '+num(sec.total)+' 社':result?.count!=null?num(result.count)+' / '+num(earnings?sec?.total??0:s!.total):'—'}
             {!!result?.alternate&&<small>　代替 {result.alternate}</small>}</>}</td>
            <td>{!due||due<=now()?'更新可':stamp(due)}</td>
            <td><button className="secondary" disabled={disabled} onClick={()=>load(key)}>{result?.error?'再試行':'更新'}</button></td></tr>
        })}</tbody></table>
       {s&&Object.entries(s.results).map(([key,r])=>r.error&&<p key={key} className="op-warn">{importNames[key]}　{r.error}</p>)}
       {s?.results.caps?.count&&<p>参考時価総額のCSV　{num(s.results.caps.count)} 銘柄　{stamp(s.results.caps.finished)}</p>}
        {s&&Object.entries(s.results).map(([key,r])=>!!r.missing?.length&&<details key={key}><summary>{names[key]}　未取得 {num(r.missing.length)} 件</summary><div className="op-items">{r.missing.join(' ')}</div></details>)}
        {diagnostics&&<p>名簿市況 {diagnostics.quoteDate||'未取得'}　保存日足 {diagnostics.historyDay||'未蓄積'}（{num(diagnostics.historyDays)}日）　S&amp;P 500 {diagnostics.benchmarkDay||'未取得'}　更新DB {num(diagnostics.size/1048576,1)} MB</p>}
       {change?.issuerSource==='previous'?<p role="status" className="op-warn">SEC発行体一覧を取得できず、記号・社名・株式区分が一致する銘柄だけ前回の番号を使用しました。未確認 {num(change.unchecked??0)} 銘柄は評価保留です。運用手順の「発行体番号の補充」も利用できます。</p>:
        change?.issuerSource&&change.issuerSource!=='SEC'&&<p>発行体番号の読込元　{change.issuerSource}</p>}
       <div className="op-grid">{[['評価保留',held.length],['決算反映',sec?.applied],['SEC数値待ち',sec?.waiting],['SEC取得失敗（社）',sec?.failed]].map(([k,n])=>
          <div key={k}>{k}<strong>{n==null?'—':num(Number(n))}</strong></div>)}</div>
       {!loading&&<Coverage data={d}/>}
       <p>自動評価の期限は株価7日、名簿市況14日、株数・純負債450日、通期548日、予想45日です。新しい通期提出前の予想も比較から外します。</p>
       {!!held.length&&<details><summary>評価を保留した銘柄と理由</summary><div className="op-items">{held.map(r=><div key={r.ticker}><b>{r.ticker}</b>{r.valuationIssue||r.dcfIssue}</div>)}</div></details>}
       {change?.added&&<details><summary>名簿の変更　追加 {change.added.length}　掲載終了 {change.removed?.length}　発行体未確認 {change.unchecked}</summary>
        <div className="op-items"><p>追加　{change.added.join(' ')||'なし'}</p><p>掲載終了　{change.removed?.join(' ')||'なし'}</p>
        <p>記号変更　{Object.entries(change.renames??{}).map(a=>a.join(' → ')).join('、')||'なし'}</p></div></details>}
       <label className="op-auto"><input type="checkbox" checked={auto} onChange={e=>{toggle(e.target.checked);persist('autoUpdate',e.target.checked)}}/>
         起動時に期限が来た項目を更新する（起動中も自動点検）</label>
       <p>株価・決算は毎日、名簿・予想は7日ごとが目安です。銘柄記号を Yahoo Finance・Tigzig・Stock Analysis に、発行体番号を SEC に照会します。全件の決算確認は約20分かかります。画面を閉じてもサーバーで処理を続けます。</p>
       <p><Archive size={14}/> SBI掲載・参入障壁・経営者・従業員・空売り・企業風土・取引関係は2026年12月収録の調査資料です。AIの1年予測は2027年12月17日までです。</p>
       <details><summary>CSV取り込みと履歴の書き出し</summary>
         <p>UTF-8、金額は米ドルの原単位、日付は YYYY-MM-DD。CIKで照合します。名簿は全件、他の項目は1銘柄から。列の説明は同梱の運用手順にあります。</p>
         <div className="op-actions">
           <select aria-label="取り込み対象" value={kind} onChange={e=>select(e.target.value)}>
             {Object.entries(importNames).map(([k,v])=><option value={k} key={k}>{v}</option>)}
           </select>
           <a href={'/api/template?kind='+kind} download>ひな形CSV</a>
           <label>取り込むCSV <input type="file" accept=".csv" disabled={disabled||!!dirty} onChange={e=>{
             const f=e.currentTarget.files?.[0];if(f)void importCSV(f);e.currentTarget.value=''
           }}/></label>
         </div>
         {ticker&&<p><a href={'/api/history?ticker='+encodeURIComponent(ticker)} download={ticker+'-history.json'}>{ticker} の更新履歴を保存（日足・予想・決算・月別指標 JSON）</a></p>}
         <p role="status">{feedback}</p>
       </details>
       <details><summary>バックアップと復元　{num(s?.backups.length??0)} 件</summary>
         <p>名簿・株価・決算・予想・履歴・保存銘柄・比較設定・逆DCFの保存前提を一緒に保存します。更新前14件、日次14日、月次12か月、年次と手動は無期限です。</p>
         <div className="op-actions">
           <button className="secondary" disabled={posting||loading||s?.busy} onClick={()=>save('manual')}>今すぐ保存</button>
           <select aria-label="復元時点" value={point||''} onChange={e=>choose(e.target.value)}>
             {s?.backups.map(n=><option key={n} value={n}>{n.slice(0,8)}　{n.slice(9,15)}　{n.includes('manual')?'手動':n.includes('before')?'復元前':n.includes('daily')?'日次':n.includes('monthly')?'月次':n.includes('yearly')?'年次':'自動'}</option>)}
           </select>
           <button className="secondary" disabled={!point||posting||loading||s?.busy} onClick={()=>save('restore')}>この時点に復元</button>
         </div>
         <div className="op-actions">
           <button className="secondary" onClick={exportSettings}>設定をファイルに保存</button>
           <label className="secondary">設定ファイルを復元<input hidden disabled={posting||loading||s?.busy} type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void save('import',f);e.target.value=''}}/></label>
         </div>
         <p role="status">{message}</p>
       </details>
     </div>
   </Modal>}
 </div>
}
