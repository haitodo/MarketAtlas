import {useEffect,useMemo,useState,type RefObject} from 'react'
import {ArrowDown,ArrowUp,ChartScatter,ChevronLeft,CircleHelp,Download,Plus,X} from 'lucide-react'
import {fmt,num,saveCSV,type Axis,type Financials,type Row,type Universe} from './model'
import {Modal,Pin} from './Panels'
import {describe,diagnostics,difference,features,isEligible,matchPeers,minObservations,outcomes,
  peerIndex,peerScopes,presets,valid,weightsFor,type Match,type PeerScope,type Weight} from './peerModel'
import PeerHistory from './PeerHistory'
import './peers.css'

type Index=ReturnType<typeof peerIndex>
export type PeerSettings={weights:Weight[],scope:PeerScope,k:number,metric:string,view:string,sort:[string,number]}
type Props={
  u:Universe,data:Financials,base:Row,selected:Set<string>,
  settings:RefObject<PeerSettings|null>,
  pick:(row:Row)=>void,close:()=>void,detail:(row:Row)=>void,apply:(ids:Set<string>)=>void
}
const scopes=Object.keys(peerScopes) as PeerScope[]
const sizes=[5,10,15,20,30]
const views=['比較軸',...Object.keys(diagnostics)]
const signed=(v:number|null,unit:string)=>v==null?'—':(v>0?'+':'')+num(v,1)+unit
const raw=(row:Row,key:string)=>valid(key,row.values[key])?row.values[key]:null
const industry=(r:Row,data:Financials)=>data.profiles?.[r.ticker]?.industry||r.market?.industry||'業種不明'

function Distribution({index,matches,axis,base,other,stats}:{
  index:Index,matches:Match[],axis:Axis,base:Row,other?:Row,stats:ReturnType<typeof describe>
}){
  const key=axis.key
  const left=(v:number)=>index.percentile(key,v)+'%'
  const {low,median,high}=stats
  return <span className="mx-dist" title={median==null?'有効値が5社未満':('中央50%　'+fmt(axis,low)+' 〜 '+fmt(axis,high))}>
    {low!=null&&high!=null&&<i className="mx-band" style={{left:left(low),right:100-index.percentile(key,high)+'%'}}/>}
    {matches.map(({row})=>{
      const n=raw(row,key)
      return n==null?null:<i key={row.id} className="mx-dot" style={{left:left(n)}} title={row.ticker+'　'+fmt(axis,n)}/>
    })}
    {median!=null&&<i className="mx-med" style={{left:left(median)}}/>}
    {other&&raw(other,key)!=null&&<i className="mx-other" style={{left:left(other.values[key]!)}}/>}
    {raw(base,key)!=null&&<i className="mx-base" style={{left:left(base.values[key]!)}}/>}
  </span>
}

function WeightEditor({u,base,weights,set}:{
  u:Universe,base:Row,weights:Weight[],set:(w:Weight[])=>void
}){
  const available=features.filter(k=>u.map.has(k))
  const has=(k:string)=>weights.some(w=>w.key===k)
  const next=available.find(k=>!has(k)&&raw(base,k)!=null)??available.find(k=>!has(k))
  const preset=Object.keys(presets).find(name=>weights.every(w=>w.weight===3)&&presets[name].join()===weights.map(w=>w.key).join())
  const replace=(i:number,w:Weight)=>set(weights.map((old,j)=>i===j?w:old))
  return <>
    <div className="mx-heading"><h3>似ている企業を探す</h3>
      <select aria-label="比較軸のセット" value={preset??''} onChange={e=>set(weightsFor(e.target.value))}>
        <option value="" disabled>カスタム</option>
        {Object.keys(presets).map(s=><option key={s}>{s}</option>)}
      </select>
    </div>
    <div className="mx-caption"><span>比較軸</span><span>重み 0〜5</span></div>
    <div className="mx-weights">{weights.map(({key,weight},i)=>{
      const axis=u.map.get(key),missing=raw(base,key)==null
      return <div className={'mx-weight'+(weight===0?' off':'')} key={key}>
        <select aria-label={'比較軸 '+(i+1)} title={axis?.method} value={key} onChange={e=>replace(i,{key:e.target.value,weight})}>
          {available.map(k=><option value={k} key={k} disabled={key!==k&&has(k)}>{u.map.get(k)?.label}{raw(base,k)==null?'（欠損）':''}</option>)}
        </select>
        <input type="range" min="0" max="5" step="1" value={weight} aria-label={axis?.label+'の重み'}
          onChange={e=>replace(i,{key,weight:Number(e.target.value)})}/>
        <b className={weight&&missing?'warn':''}>{weight}</b>
        <button className="icon-action" disabled={weights.length<=2} aria-label={axis?.label+'を外す'} onClick={()=>set(weights.filter(w=>w.key!==key))}><X size={14}/></button>
      </div>
    })}</div>
    <div className="mx-actions">
      <button className="secondary" disabled={weights.length>=7||!next} onClick={()=>next&&set([...weights,{key:next,weight:3}])}><Plus size={14}/>軸を追加</button>
      <button className="text-action" onClick={()=>set(weightsFor('事業構造'))}>初期の6軸に戻す</button>
    </div>
  </>
}

function Methods({close}:{close:()=>void}){
  return <Modal title="多軸比較の計算方法" close={close}>
    <h3>1　比較先を決める</h3>
    <p>現在の絞り込みに残った銘柄から基準企業自身と同じ発行体をすべて除きます。CIK不明・SPAC候補は除外し、同じCIKの複数銘柄は記号の辞書順で最初の1件にまとめます。「区分要確認」を含みます。必要に応じて「普通株等のみ」で絞り込んでください。</p>
    <p>各指標を絞り込み前の全対象発行体の中で0〜100の順位に変換します。同値は平均順位です。基準企業との順位差を2乗し、指定した重みで平均して平方根を取ります。距離が小さい順に選び、同距離なら記号順です。重み0の軸は不使用。正の重みがある全軸の値を必要とします。2〜7軸を指定できます。</p>
    <h3>2　評価や値動きを比べる</h3>
    <p>業種横断・同セクター・同業種それぞれで近い順に選びます。分類不明は同一分類とみなしません。比較軸に株価や倍率は含めません。評価指標が欠損でも企業を入れ替えず、その指標の集計から外します。5社未満のときは中央値・中央50%・差を表示しません。</p>
    <p>倍率の差は（基準企業 ÷ 中央値 − 1）× 100、株価騰落率などの差は基準企業 − 中央値（pt）です。帯は25〜75パーセンタイル。線は中央値、横位置は全対象での順位です。決算月や会計基準、業種ごとの収益の定義は異なります。差は割安・割高の判定や将来収益の予測には使えません。</p>
    <h3>3　業績の持続性を確認する</h3>
    <p>売上高が正で同じ開示通貨の4期を使用します。隣接期末は349〜380日差で、最新期末月が横断比較と一致し、米ドルの場合は直近売上の差が1%以内の履歴に限定します。52・53週決算などで米ドル売上が一致するときは翌月7日まで照合します。売上成長率は年率換算、最低増収率は3回の前年比の最小値、営業利益率差は3期前との差、累計FCF率は直近3期のFCF合計 ÷ 売上高合計です。</p>
    <p>SEC開示などの収録値には訂正、再編や会計範囲の変更が含まれます。株価更新に連動しない収録時点の倍率・日足を使用します。人材・技術の得点は推定を含み、企業ごとに根拠が異なります。指標名にカーソルを合わせると定義を読めます。</p>
  </Modal>
}

export default function PeerLab({u,data,base,selected,pick,close,detail,apply,settings}:Props){
  const [weights,set]=useState(()=>settings.current?.weights??weightsFor('事業構造'))
  const [scope,chooseScope]=useState<PeerScope>(()=>settings.current?.scope??'any')
  const [k,limit]=useState(()=>settings.current?.k??10)
  const [metric,chooseMetric]=useState(()=>settings.current?.metric??outcomes[0])
  const [pin,lock]=useState('')
  const [prev,back]=useState<Row|null>(null)
  const [view,switchView]=useState(()=>settings.current?.view??views[0])
  const [sort,order]=useState<[string,number]>(()=>settings.current?.sort??['distance',1])
  useEffect(()=>{settings.current={weights,scope,k,metric,view,sort}},[settings,weights,scope,k,metric,view,sort])
  const [method,explain]=useState(false)
  const index=useMemo(()=>peerIndex(u.rows),[u])
  const pool=useMemo(()=>index.candidates(base,selected),[base,selected,index])
  const {groups,active,missing}=useMemo(()=>matchPeers(index,pool,base,weights),[index,pool,base,weights])
  const axis=u.map.get(metric)!
  const stamp=(axis.unit==='multiple'?u.map.get('market_cap_usd_m'):axis)?.method?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]
  const sets=scopes.map(key=>{
    const matches=groups[key].slice(0,k)
    const stats=describe(matches,metric)
    return {key,matches,stats,diff:difference(raw(base,metric),stats.median,axis.unit==='multiple')}
  })
  const {matches}=sets.find(g=>g.key===scope)!
  const other=(matches.find(m=>m.row.id===pin)??matches[0])?.row
  const keys=(diagnostics[view]??weights.map(w=>w.key)).filter(key=>u.map.has(key))
  const cols=[metric,...keys.filter(key=>key!==metric)]
  const diffs=sets.map(g=>g.diff).filter((n):n is number=>n!=null)
  const flip=diffs.some(n=>n<0)&&diffs.some(n=>n>0)
  const diffUnit=axis.unit==='multiple'?'%':'pt'
  const sortKey=cols.includes(sort[0])?sort[0]:'distance'
  const dir=sort[0]===sortKey?sort[1]:1
  const sorted=matches.slice().sort((a,b)=>{
    const x=sortKey==='distance'?a.distance:raw(a.row,sortKey)
    const y=sortKey==='distance'?b.distance:raw(b.row,sortKey)
    return x==null?(y==null?0:1):y==null?-1:dir*(x-y)
  })
  const label=(r:Row,key:string)=>fmt(u.map.get(key),raw(r,key))
  const anchor=(r:Row)=>{back(base);lock('');pick(r)}
  const sortButton=(key:string)=><th key={key} aria-sort={key!==sortKey?'none':dir===1?'ascending':'descending'}>
    <button onClick={()=>order([key,key===sortKey?-dir:1])}>{key==='distance'?'距離':u.map.get(key)?.label}
      {key===sortKey&&(dir===1?<ArrowUp size={14}/>:<ArrowDown size={14}/>)}</button></th>
  const save=()=>{
    const fields=[...new Set([...weights.map(w=>w.key),...cols])]
    const exportRow=(r:Row,distance:number|null)=>[
      data.asOf,base.ticker,peerScopes[scope],k,metric,weights.map(w=>w.key+'='+w.weight).join(' '),
      r.ticker,r.name,r.finance?.cik,r.finance?.end,r.finance?.url,r.market?.kind,r.groups.sector,industry(r,data),distance,...fields.map(key=>raw(r,key))]
    saveCSV([['as_of','reference','scope','k','outcome','weights','ticker','name','cik','period_end','source_url','kind','sector','industry','distance_pt',...fields],
      exportRow(base,null),...sorted.map(m=>exportRow(m.row,m.distance))],'market-atlas-peers-'+base.ticker+'.csv')
  }
  return <section className="mx" aria-label="多軸比較">
    <div className="mx-head">
      <h2>多軸比較</h2><small>基準</small><strong>{base.ticker}</strong><Pin id={base.id}/>
      <b className="truncate" title={base.name}>{base.name}</b>
      <span className="truncate">{base.groups.sector} · {industry(base,data)}</span>
      <span>決算 {base.finance?.end??'—'}</span>
      {base.market?.kind==='区分要確認'&&<span className="warn">区分要確認</span>}
      {!selected.has(base.id)&&<span className="warn">絞り込み外</span>}
      <div className="spacer"/>
      {prev&&prev.id!==base.id&&<button className="text-action" onClick={()=>anchor(prev)}><ChevronLeft size={13}/>{prev.ticker} に戻る</button>}
      <button className="secondary" onClick={()=>explain(true)}><CircleHelp size={14}/>計算方法</button>
      <button className="secondary" onClick={()=>detail(base)}>{base.ticker} の決算</button>
      <button className="secondary" onClick={close}><X size={14}/>比較を閉じる</button>
    </div>
    <div className="mx-grid">
      <section className="panel mx-settings">
        <WeightEditor u={u} base={base} weights={weights} set={set}/>
        <div className="mx-check">
          <div>絞り込み内の他社 <b>{num(pool.length)} 社</b></div>
          <div>比較可能な他社（{active.length} 軸） <b>{num(groups.any.length)} 社</b></div>
          {!isEligible(base)?<p className="warn">CIK不明・SPAC候補は比較対象外です。上の検索欄から別の銘柄を選んでください。</p>:
            active.length<2?<p className="warn">2軸以上の重みを1以上にしてください。</p>:
            missing.length?<p className="warn">{base.ticker} に {missing.map(w=>u.map.get(w.key)?.label).join('、')} がありません。
              <button className="text-action" onClick={()=>set(weights.map(w=>missing.includes(w)?{...w,weight:0}:w))}>欠損軸の重みを0にする</button></p>:
            <p>全対象 {num(index.size)} 社の順位で比較。重み0で計算から外せます。</p>}
        </div>
        {groups[scope].length>=minObservations&&raw(base,metric)!=null&&<div className="mx-sensitivity">
          <span>社数を変えたときの差　·　{peerScopes[scope]}</span>
          <div>{sizes.map(n=>{
            const {median,n:count}=describe(groups[scope].slice(0,n),metric)
            const delta=difference(raw(base,metric),median,axis.unit==='multiple')
            return <button key={n} aria-pressed={k===n} title={'有効 '+count+'社 · 中央値 '+fmt(axis,median)}
              onClick={()=>limit(n)}><span>{n}社</span><b>{n>groups[scope].length?'—':signed(delta,diffUnit)}</b></button>
          })}</div>
        </div>}
      </section>
      <div className="mx-center">
        <section className="panel mx-groups">
          <div className="mx-heading">
            <h3>比較先で変わる評価</h3>
            <select aria-label="評価指標" title={axis.method} value={metric} onChange={e=>chooseMetric(e.target.value)}>
              {outcomes.map(key=><option key={key} value={key}>{u.map.get(key)?.label}</option>)}</select>
            <b className="mx-mint">{base.ticker}　{label(base,metric)}</b>
            <label>近い順に <select aria-label="比較社数" value={k} onChange={e=>limit(+e.target.value)}>
              {sizes.map(n=><option key={n} value={n}>{n}社</option>)}</select></label>
          </div>
          <div className="mx-group-row mx-caption"><span>比較先を選択</span><span>低い ← 全体の順位 → 高い</span><span>有効 / 選出</span><span>中央値</span><span>基準との差</span></div>
          {sets.map(({key,matches:ms,stats,diff})=><button className="mx-group-row" key={key} aria-pressed={key===scope}
            aria-label={peerScopes[key]} onClick={()=>chooseScope(key)}>
            <b>{peerScopes[key]}</b>
            <Distribution {...{index,axis,base,stats}} matches={ms}/>
            <span>{stats.n} / {ms.length}社</span><b>{fmt(axis,stats.median)}</b>
            <b>{signed(diff,diffUnit)}</b>
          </button>)}
          <div className="mx-notes" role="status">{raw(base,metric)==null?
            '基準企業の値がありません。評価指標を変更できます。':flip?
            <b className="warn">比較先によって中央値の上・下が逆転します。</b>:
            diffs.length<3?'有効値が'+minObservations+'社未満の集団は中央値と差を表示しません。':
            axis.unit==='multiple'?'差は基準企業が中央値を上回る・下回る割合です。':'差は基準企業の値から中央値を引いた値です。'}
            <span>{stamp} 収録市況 · 株価更新の対象外</span></div>
        </section>
        <section className="panel mx-profile">
          <div className="mx-heading"><h3>{peerScopes[scope]}の中で比較</h3>
            <div className="segments">{views.map(name=><button key={name} className={view===name?'active':''} aria-pressed={view===name}
              onClick={()=>switchView(name)}>{name}</button>)}</div>
          </div>
          <div className="mx-profile-row mx-caption">
            <span>指標</span><span>全体での順位</span><b className="mx-mint">{base.ticker}</b><b className="mx-gold">{other?.ticker??'—'}</b><span>中央値</span><span>有効</span>
          </div>
          {keys.map(key=>{
            const a=u.map.get(key)!,stats=describe(matches,key)
            return <div className="mx-profile-row" key={key}>
              <span className="truncate" title={a.label+' · '+a.method}>{a.label}</span>
              <Distribution {...{index,axis:a,base,other,stats,matches}}/>
              <b className="mx-mint">{label(base,key)}</b>
              <b className="mx-gold">{other?label(other,key):'—'}</b>
              <span>{fmt(a,stats.median)}</span><small>{stats.n}社</small>
            </div>
          })}
          <div className="mx-legend"><span className="mx-mint">◆ 基準</span><span className="mx-gold">● 選択企業</span>
            <span>● 比較先</span><span>帯　中央50%</span><span>白線　中央値</span></div>
        </section>
      </div>
      <PeerHistory {...{data,base,other,anchor,detail}}/>
    </div>
    <section className="panel mx-list">
      <div className="mx-heading">
        <h3>{peerScopes[scope]}　{matches.length}社</h3>
        <span>候補 {num(groups[scope].length)} 社から選出　·　行を選ぶと推移と順位が連動</span>
        <div className="spacer"/>
        <button className="secondary" disabled={!matches.length} onClick={save}><Download size={14}/>比較CSV</button>
        <button className="primary" disabled={!matches.length} onClick={()=>apply(new Set([base.id,...sorted.map(m=>m.row.id)]))}>
          <ChartScatter size={15}/>この組で絞り込む</button>
      </div>
      <div className="mx-table">
        {!matches.length?<p>比較できる企業がありません。重み、比較先、上部の絞り込みを確認してください。</p>:
        <table><thead><tr><th>銘柄</th><th>企業名</th><th>業種</th><th>決算月</th>{sortButton('distance')}{cols.map(sortButton)}</tr></thead>
          <tbody>{sorted.map(({row,distance})=>
            <tr key={row.id} className={other?.id===row.id?'selected':''} onClick={()=>lock(row.id)}>
              <td><button aria-pressed={row.id===other?.id} onClick={()=>lock(row.id)}>{row.ticker}</button></td>
              <td><span className="truncate" title={row.name}>{row.name}</span></td>
              <td><span className="truncate" title={industry(row,data)}>{industry(row,data)}</span></td>
              <td>{row.finance?.end??'—'}</td><td>{num(distance,2)} pt</td>
              {cols.map(key=><td key={key} title={u.map.get(key)?.label}>{label(row,key)}</td>)}
            </tr>)}</tbody></table>}
      </div>
    </section>
    {method&&<Methods close={()=>explain(false)}/>}
  </section>
}
