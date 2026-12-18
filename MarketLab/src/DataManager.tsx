import {useCallback,useEffect,useRef,useState} from 'react'
import {Archive,ArrowUpRight,Database,RefreshCw} from 'lucide-react'
import {Modal,persist,stored} from './Panels'
import {num,type Dataset,type Row} from './model'
import './manager.css'
import {applySettings,backup,exportSettings,settings} from './backup'

type Result={count?:number,error?:string,failed?:number,finished?:number,added?:string[],removed?:string[],renames?:Record<string,string>,unchecked?:number,issuerSource?:string}
const names:Record<string,string>={directory:'上場名簿・株数照合',quotes:'株価・出来高',earnings:'SEC 決算',estimates:'売上予想'}
type Status={
 backups:string[],
 stage:string,progress:{done?:number,count?:number,total?:number},results:Record<string,Result>,last:Record<string,number>,
 due:Record<string,number>,busy:boolean,stopping:boolean,total:number,error:string,generation:number,revision:string,
 sec:{total:number,done:number,waiting:number,phase:string,ended?:number,failed:number,skipped:number,applied:number,retryAt?:number}
}
const stamp=(t?:number)=>t?new Date(t*1000).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',year:'numeric'}):'未実行'
const now=()=>Date.now()/1000
const savedView=new URLSearchParams(location.search).has('saved')
export default function DataManager({d,focus,loading}:{d:Dataset,focus:{current:Row|null},loading:boolean}){
 const [state,set]=useState<Status>()
 const [opened,show]=useState(false)
 const [error,warn]=useState('')
 const [posting,post]=useState(false)
 const [choice,choose]=useState('')
 const [message,notify]=useState('')
 const [auto,toggle]=useState(()=>stored('autoUpdate',false))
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
 const issue=error||s?.error||d.market.meta.updateIssue
 const disabled=!s||s.busy||posting||loading||!!s.error||!d.finance
 const held=d.market.rows.filter(r=>r.valuationIssue||r.dcfIssue)
 const main=stage?(s?.stopping?'停止中':names[stage]||'準備中'):dirty?'更新を反映':issue?'要確認':'データ管理'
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
       {stage&&<div role="status" className="op-progress">{main}　{counts?.total?num(counts.done??0)+' / '+num(counts.total):'処理中'}
         <progress max={counts?.total||1} value={counts?.total?counts.done:undefined}/></div>}
       {dirty&&<div className="op-apply">取得済みのデータを確認できます。<a href="/?saved=1" target="_blank" rel="noreferrer">最新の保存分を開く <ArrowUpRight size={14}/></a></div>}
       <table><thead><tr><th>更新対象</th><th>最終成功</th><th>最新の処理結果</th><th>次回目安</th><th/></tr></thead>
        <tbody>{Object.entries(names).map(([key,name])=>{
          const result=s?.results[key],due=s?.due[key],earnings=key==='earnings'
          const success=earnings&&sec?.phase==='done'?sec.ended:s?.last[key]
          return <tr key={key}><th>{name}</th><td>{stamp(success)}</td>
            <td className={result?.error?'op-warn':''} title={result?.error}>{stage===key?'更新中':result?.error?'要確認':earnings&&sec?
              num(sec.done)+' / '+num(sec.total)+' 社':result?.count!=null?num(result.count)+' / '+num(s!.total):'—'}</td>
            <td>{!due||due<=now()?'更新可':stamp(due)}</td>
            <td><button className="secondary" disabled={disabled} onClick={()=>load(key)}>{result?.error?'再試行':'更新'}</button></td></tr>
        })}</tbody></table>
       {s&&Object.entries(s.results).map(([key,r])=>r.error&&<p key={key} className="op-warn">{names[key]}　{r.error}</p>)}
       {change?.issuerSource==='previous'?<p role="status" className="op-warn">SEC発行体一覧を取得できず、記号・社名・株式区分が一致する銘柄だけ前回の番号を使用しました。未確認 {num(change.unchecked??0)} 銘柄は評価保留です。運用手順の「発行体番号の補充」も利用できます。</p>:
        change?.issuerSource&&change.issuerSource!=='SEC'&&<p>発行体番号の読込元　{change.issuerSource}</p>}
       <div className="op-grid">{[['評価保留',held.length],['決算反映',sec?.applied],['SEC数値待ち',sec?.waiting],['SEC取得失敗（社）',sec?.failed]].map(([k,n])=>
          <div key={k}>{k}<strong>{n==null?'—':num(Number(n))}</strong></div>)}</div>
       <p>自動評価の期限は株価7日、名簿市況14日、株数・純負債450日、通期548日、予想45日です。新しい通期提出前の予想も比較から外します。</p>
       {!!held.length&&<details><summary>評価を保留した銘柄と理由</summary><div className="op-items">{held.map(r=><div key={r.ticker}><b>{r.ticker}</b>{r.valuationIssue||r.dcfIssue}</div>)}</div></details>}
       {change?.added&&<details><summary>名簿の変更　追加 {change.added.length}　掲載終了 {change.removed?.length}　発行体未確認 {change.unchecked}</summary>
        <div className="op-items"><p>追加　{change.added.join(' ')||'なし'}</p><p>掲載終了　{change.removed?.join(' ')||'なし'}</p>
        <p>記号変更　{Object.entries(change.renames??{}).map(a=>a.join(' → ')).join('、')||'なし'}</p></div></details>}
       <label className="op-auto"><input type="checkbox" checked={auto} onChange={e=>{toggle(e.target.checked);persist('autoUpdate',e.target.checked)}}/>
         起動時に期限が来た項目を更新する</label>
       <p>株価・決算は毎日、名簿・予想は7日ごとが目安です。銘柄記号を Yahoo Finance と Tigzig に、発行体番号を SEC に照会します。全件の決算確認は約20分かかります。画面を閉じてもサーバーで処理を続けます。</p>
       <p><Archive size={14}/> SBI 掲載・参入障壁・経営者・企業風土・AI 調査は収録時点の資料です。調査の内容は自動で書き換えません。</p>
       <details><summary>バックアップと復元　{num(s?.backups.length??0)} 件</summary>
         <p>名簿・株価・決算・予想と、このブラウザーの保存銘柄・比較設定・逆DCFの保存前提を一緒に保存します。更新前の自動保存は直近14件を保持します。</p>
         <div className="op-actions">
           <button className="secondary" disabled={posting||loading||s?.busy} onClick={()=>save('manual')}>今すぐ保存</button>
           <select aria-label="復元時点" value={point||''} onChange={e=>choose(e.target.value)}>
             {s?.backups.map(n=><option key={n} value={n}>{n.slice(0,8)}　{n.slice(9,15)}　{n.includes('manual')?'手動':n.includes('before')?'復元前':'自動'}</option>)}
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
