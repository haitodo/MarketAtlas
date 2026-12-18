import {useEffect,useState} from 'react'
import {BookmarkPlus,ChevronLeft,ChevronRight,CircleHelp,Download,ExternalLink,RotateCcw,Table2,X} from 'lucide-react'
import {num,pct,saveCSV,type Financials,type Row} from './model'
import {Modal,Pin,persist,stored} from './Panels'
import {initialScenario,invalidScenario,limits,operatingPeriods,project,reverse,
  type Basis,type Scenario,type ReverseKey} from './dcf'
import {amount,AnalysisTables,AvailableResults,money,Projection,round,Sensitivity,sharePrice,type Run} from './DcfCharts'
import './dcf.css'
import type {Launch} from './growthModel'

const fields:Record<keyof Scenario,string>={
  growth:'売上成長率',target:'到達営業利益率',wacc:'割引率（WACC）',years:'予測期間',
  terminal:'永久成長率',roic:'安定期ROIC',tax:'実効税率',turnover:'追加売上 ÷ 再投資'
}
const titles:Record<keyof Basis,string>={price:'基準株価',sales:'基準売上高',margin:'現在の営業利益率',shares:'普通株数',netDebt:'純負債',other:'その他の純資産調整'}
const units={price:'USD',sales:'百万USD',margin:'%',shares:'百万株',netDebt:'百万USD',other:'百万USD'}
const reverseNames={growth:'必要な売上成長率',target:'必要な到達営業利益率',wacc:'株価に合う割引率'}
const reverseKeys=Object.keys(reverseNames) as ReverseKey[]
const basisKeys=Object.keys(titles) as (keyof Basis)[]
const scenarioKeys=Object.keys(fields) as (keyof Scenario)[]
const allowed=(k:keyof Basis,v:number|null)=>v!=null&&Number.isFinite(v)&&
  (k==='margin'||k==='netDebt'||k==='other'||v>0)
const showRate=(v:number)=>num(v,2)+'%'

function Slider({field,value,change}:{field:keyof Scenario,value:number,change:(v:number)=>void}){
  const [lo,hi,step]=limits[field]
  const [edit,draft]=useState<string|null>(null)
  const name=fields[field],unit=field==='turnover'?'倍':field==='years'?'年':'%'
  return <div className="dc-slider">
    <label>{name}<span>
      <input type="number" aria-label={name+'の入力'} value={edit??round(value)} min={lo} max={hi}
        step={field==='years'?1:'any'} title={lo+'〜'+hi+unit}
        onChange={e=>{
          const raw=e.target.value,v=Number(raw)
          draft(raw)
          if(raw!==''&&v>=lo&&v<=hi&&(field!=='years'||Number.isInteger(v)))change(v)
        }}
        onBlur={()=>draft(null)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>{unit}</span></label>
    <input type="range" aria-label={name} min={lo} max={hi} step={step} value={value}
      onChange={e=>change(Number(e.target.value))}/>
  </div>
}

function Instructions({close}:{close:()=>void}){
  return <Modal title="逆DCFの読み方と前提" close={close}>
    <h3>株価を説明する組み合わせを調べる</h3>
    <p>上部の3つの逆算値は、ほかの前提をすべて固定し、1項目ずつ基準株価に合う値を求めます。市場参加者の実際の予想は観測できません。数字を押すとその前提で再計算します。答えが複数あれば、現在の仮定に近い順に表示し、先頭の成長率で破線を描きます。</p>
    <p>株価は通常取引の取得値を優先します。未取得時は保存終値があれば日付付きで表示します。手入力中の値は「自動に戻す」まで株価更新では変わりません。決算・株数・純負債の基準日はそれぞれ異なります。最新評価では照合できない値や期限切れの値の自動入力を保留します。企業再編・分割、株式報酬や今後の増資、自社株買いには注意してください。</p>
    <h3>FCFFを使った2段階モデル</h3>
    <p>売上高は毎年一定率で成長し、営業利益率は現在から最終年の目標まで直線的に変化します。税引後営業利益は黒字部分にだけ税率を掛けて税金を引きます。赤字の繰越控除は計算しません。</p>
    <p>再投資額は増収額 ÷「追加売上 ÷ 再投資」です。2倍なら売上を2ドル増やすための純投資は1ドル。減収時の資本回収はゼロと仮定します。FCFFは税引後営業利益から再投資額を引いたものです。毎年末のFCFFを加重平均資本コスト（WACC）で割り引きます。</p>
    <p>安定期初年のFCFFは、最終年の税引後営業利益 ×（1＋永久成長率）×（1 − 永久成長率 ÷ 安定期ROIC）。これを割引率と永久成長率の差で割り、最終年末から現在まで割り引きます。事業価値は予測期間と継続価値の現在価値の合計です。</p>
    <p>試算株価は（事業価値 − 純負債 ＋ その他の純資産調整）÷ 普通株数。純負債は開示有利子負債 − 現金・同等物。別途確認できた有価証券は加算、非支配持分や優先株は控除します。それ以外の調整は初期値ゼロです。普通株主の残余がゼロ以下なら「残余なし」と表示します。</p>
    <h3>数値の出所と限界</h3>
    <p>原則として連続する直近4四半期の米ドル売上と営業利益を合算します。間隔が74〜105日の4期がそろわない場合は通期を使用します。直近通期と同じ決算月の四半期合計を照合できる場合、売上差が1%超、または営業利益率の差が1ポイント超でも通期を使用します。株数は期末開示値を優先し、普通株等の単一銘柄で開示値を照合できない場合は同一市況の時価総額 ÷ 株価から概算します。</p>
    <p>売上成長率の初期値は通期の3年年率、次に直近通期の前年比、どちらもなければ5%。到達利益率は基準利益率が正ならその値、赤字・欠損時は10%の仮定です。初期値は入力範囲に収めます。割引率9%、税率25%、永久成長率2%、安定期ROIC 12%、追加売上 ÷ 再投資2倍、期間10年は変更可能な例です。</p>
    <p>逆算範囲は売上成長率 −50〜100%、到達営業利益率 0.1〜100%、割引率 2〜30%です。金利や永久成長率が近いとき、継続価値の比率が高いときは前提のわずかな違いが試算を大きく動かします。金融・REITなど資本構造が異なる企業の評価には適しません。</p>
    <p><a href="https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/free-cash-flow-valuation" target="_blank" rel="noreferrer">CFA Institute のFCFF評価</a>　<a href="https://pages.stern.nyu.edu/adamodar/New_Home_Page/littlebook/terminalvalue.htm" target="_blank" rel="noreferrer">NYU Stern の継続価値と再投資</a></p>
  </Modal>
}

function exportRun(row:Row,b:Basis,s:Scenario,run:Run,solutions:NonNullable<ReturnType<typeof reverse>>,
  period:string,priceSource:string,manual:string[]){
  const bridge=row.finance?.dcf
  saveCSV([
    ['ticker','sales_period','price_source','manual_fields','debt_period','shares_period','share_basis','debt_source','shares_source','annual_filing'],
    [row.ticker,period,priceSource,manual.join(' '),bridge?.end,bridge?.shareEnd,bridge?.shareBasis,bridge?.url,bridge?.shareUrl??bridge?.url,row.finance?.url],
    ['USD millions, million shares, % except price and turnover',...basisKeys,...scenarioKeys],
    ['scenario',...basisKeys.map(k=>b[k]),...scenarioKeys.map(k=>s[k])],
    ['price_usd','gap_pct','explicit_pv','terminal_pv','enterprise_value','equity_value','next_fcff'],
    [run.price>0?run.price:null,run.price>0?run.gap:null,run.explicit,run.terminalPV,run.ev,run.equity,run.nextFCFF],
    ...reverseKeys.map(k=>['implied_'+k+'_pct',...solutions[k]]),
    ['year','sales','margin_pct','ebit','nopat','reinvestment','fcff','present_value'],
    ...run.years.map(y=>[y.year,y.sales,y.margin,y.ebit,y.nopat,y.reinvest,y.fcff,y.pv])
  ],'market-atlas-dcf-'+row.ticker+'.csv')
}

export type DcfDraft={ttm:boolean,edits:Partial<Record<keyof Basis,string>>,scenario:Scenario}
export default function ReverseDcf({row,data,ready,pick,close,detail,launch,drafts}:{
  drafts:Map<string,DcfDraft>
  row:Row,data:Financials,ready:Row[],pick:(r:Row)=>void,close:()=>void,detail:()=>void,launch:Launch|null
}){
  const index=ready.findIndex(r=>r.id===row.id)
  const cycle=(step:number)=>pick(ready[(index<0?(step>0?0:ready.length-1):index+step+ready.length)%ready.length])
  const bridge=row.finance?.dcf,periods=operatingPeriods(row,data)
  const draft=drafts.get(row.id)
  const [ttm,setTTM]=useState(draft?.ttm??!!periods.ttm)
  const period=ttm?periods.ttm:periods.annual
  const partialYear=!period&&row.finance?.end&&row.finance.form!=='10-Q'?row.finance:null
  const periodEnd=period?.end??partialYear?.end
  const quote=row.market
  const price=quote?.price??(quote?.live?null:quote?.dailyQuote?.price)??null
  const priceStamp=quote?.price!=null?quote.quoteSource+' · '+quote.quoteTime:price!=null?'保存終値 · '+quote?.dailyQuote?.day:'株価未取得'
  const original:Record<keyof Basis,number|null>={
    price,sales:period?.sales??(partialYear?.comparison?.y?.fields.includes('revenue_ttm_usd_m')?null:partialYear?.values.revenue_ttm_usd_m)??null,
    margin:period?.margin??partialYear?.values.operating_margin_pct??null,shares:bridge?.shares??null,
    netDebt:bridge?.debt!=null&&bridge.cash!=null?round(bridge.debt-bridge.cash):null,
    other:round((bridge?.securities??0)-(bridge?.otherClaims??0))
  }
  const [edits,edit]=useState<DcfDraft['edits']>(()=>draft?.edits??(launch?.zeroDebt?{netDebt:'0'}:{}))
  const [s,change]=useState(()=>draft?.scenario??launch?.scenario??initialScenario(row,original.margin))
  useEffect(()=>{drafts.set(row.id,{ttm,edits,scenario:s})},[drafts,row.id,ttm,edits,s])
  const [method,explain]=useState(false)
  const [tables,showTables]=useState(false)
  const [year,inspect]=useState<number|null>(null)
  const saveKey='dcf.v1.'+row.id
  const [saved,update]=useState<Scenario[]>(()=>{
    const items=stored<Scenario[]>(saveKey,[])
    return Array.isArray(items)?items.filter(item=>item&&!invalidScenario(item)).slice(0,3):[]
  })
  const storeScenarios=(items:Scenario[])=>{update(items);persist(saveKey,items)}
  const manual=Object.keys(edits)
  const input={...original}
  for(const k of basisKeys){
    const text=edits[k]
    if(text!=null)input[k]=text.trim()===''?null:Number(text)
  }
  const missing=basisKeys.filter(k=>!allowed(k,input[k]))
  const base=missing.length?null:input as Basis
  const bad=invalidScenario(s)
  const run=base?project(base,s):null
  const solutions=base&&run?reverse(base,s):null
  const impliedGrowth=solutions?.growth[0]
  const implied=base&&impliedGrowth!=null?project(base,{...s,growth:impliedGrowth}):null
  const currentEV=base?base.price*base.shares+base.netDebt-base.other:null
  const extra=base&&run?<AnalysisTables {...{base,s,change,row,data,run,implied,inspect}}/>:null
  const stamp=edits.price!=null?'手入力 · 自動株価の反映を停止中':priceStamp
  const sectorWarning=quote?.sector==='Finance'||quote?.industry==='Real Estate Investment Trusts'||quote?.kind==='SPAC候補'
  const referenceGrowth=row.values.sales_cagr_3y??row.values.revenue_yoy_pct
  const reset=()=>{edit({});setTTM(!!periods.ttm);change(initialScenario(row,(periods.ttm??periods.annual)?.margin??null))}
  const apply=(k:keyof Scenario,val:number)=>change({...s,[k]:val})
  const undo=(k:keyof Basis)=>{const copy={...edits};delete copy[k];edit(copy)}
  const warn=run&&run.terminalShare!=null&&run.terminalShare>80?'継続価値が事業価値の80%を超えています。':
    s.wacc-s.terminal<1?'割引率と永久成長率の差が1pt未満です。':''
  return <section className="dc" aria-label="逆DCFシミュレーター">
    <div className="dc-head">
      <h2>逆DCF</h2><strong>{row.ticker}</strong><Pin id={row.id}/><span className="truncate" title={row.name}>{row.name}</span>
      {(quote?.valuationIssue||quote?.dcfIssue)&&<span className="quote-warning">自動評価保留 · {quote.valuationIssue||quote.dcfIssue}</span>}
      <span>{periodEnd?periodEnd+'　'+(ttm?'直近4四半期':'通期'):'決算期未収録'}{edits.sales!=null||edits.margin!=null?' · 手動調整あり':''}</span>
      {!!ready.length&&<div className="dc-cycle" title="絞り込みと一覧の並び順に従って、基礎データのそろう銘柄に切り替えます。入力した前提は銘柄ごとにこの画面を再読み込みするまで保持します。">
        <button className="secondary" aria-label="逆DCFの前の銘柄" onClick={()=>cycle(-1)}><ChevronLeft size={15}/></button>
        <span>データあり {index>=0?num(index+1)+' / ':''}{num(ready.length)}銘柄</span>
        <button className="secondary" aria-label="逆DCFの次の銘柄" onClick={()=>cycle(1)}><ChevronRight size={15}/></button>
      </div>}
      {base&&currentEV!=null&&<div className="dc-market">基準株価での時価総額 <b>{amount(base.price*base.shares)}</b>
        事業価値 <b>{amount(currentEV)}</b> 売上比 <b>{num(currentEV/base.sales)}倍</b></div>}
      <div className="spacer"/>
      <button className="secondary dc-more" disabled={!extra} onClick={()=>showTables(true)}><Table2 size={14}/>実績・逆算表</button>
      <button className="secondary" onClick={()=>explain(true)}><CircleHelp size={15}/>計算方法</button>
      <button className="secondary" onClick={reset}><RotateCcw size={14}/>初期値に戻す</button>
      <button className="secondary" disabled={!run} onClick={()=>base&&run&&solutions&&exportRun(row,base,s,run,solutions,(ttm?'TTM ':'FY ')+(periodEnd??''),stamp,manual)}><Download size={15}/>試算CSV</button>
      <button className="secondary" onClick={detail}>決算を見る</button>
      <button className="secondary" onClick={close}><X size={14}/>逆DCFを閉じる</button>
    </div>
    {sectorWarning&&<div className="dc-warning">金融・REIT・SPAC候補は一般事業会社向けのFCFFモデルに適さないため、試算の解釈には注意してください。</div>}
    {periods.conflict&&<div className="dc-warning">同じ期間の四半期合計と通期開示で、売上高または営業利益率に差があるため通期を使用します。</div>}
    {input.margin!=null&&Math.abs(input.margin)>100&&<div className="dc-warning">営業損益の絶対額が売上高を超えています。一時的な損益や開示上の売上区分を確認してください。</div>}
    <section className="dc-summary panel">
      <div><span>基準株価</span><strong>{input.price!=null&&input.price>0?money(input.price):'—'}</strong>
        <small title={stamp}>{stamp}</small></div>
      <div><span>試算株価</span><strong className="dc-teal">{run?sharePrice(run.price):'—'}</strong>
        <small>{run&&run.price>0?'基準株価比 '+pct(Math.abs(run.gap)<.005?0:run.gap):'普通株主の残余 ÷ 株数'}</small></div>
      {reverseKeys.map(k=>{
        const values=solutions?.[k]??[],diff=values.length?values[0]-s[k]:0
        return <div className="dc-implied" key={k}>
          <span>{reverseNames[k]}{values.length>1?'（複数解）':''}</span>
          <div>{values.length?values.map(v=><button key={v} onClick={()=>apply(k,v)} title={fields[k]+'の前提に反映'}
             aria-label={reverseNames[k]+' '+showRate(v)+' を反映'}>{showRate(v)}<small>↙</small></button>):
             <b>{solutions?'範囲内に解なし':'—'}</b>}</div>
          <small>{values.length?Math.abs(diff)<.005?'仮定との差は0.005pt未満':
            '仮定 '+showRate(s[k])+' と '+(diff>0?'+':'')+num(diff,2)+'pt の差':
            limits[k][0]+'〜'+limits[k][1]+'%で逆算'}</small>
        </div>
      })}
    </section>
    <div className="dc-instruction">各逆算値はほかの前提を固定して計算します。<span className="dc-amber">数値を押すと、その前提を反映します。</span>
      {warn&&<b className="warn">{warn}</b>}
      {base&&implied&&<span className="dc-hurdle">基準売上 <b>{amount(base.sales)}</b> → {s.years}年後の必要売上
        <b className="dc-amber"> {amount(implied.years.at(-1)!.sales)}（{num(implied.years.at(-1)!.sales/base.sales)}倍）</b></span>}
    </div>
    <div className="dc-stage">
      <section className="panel dc-controls">
        <div className="dc-heading"><h3>予測の前提</h3>
          <span>{row.values.sales_cagr_3y!=null?'過去3年の年率':'通期前年比'} {referenceGrowth==null?'—':showRate(referenceGrowth)}</span></div>
        {scenarioKeys.map(k=><Slider key={k} field={k} value={s[k]} change={v=>apply(k,v)}/>)}
        <div className="dc-explainer">{s.years}年で営業利益率を {input.margin==null?'—':showRate(input.margin)} から {showRate(s.target)} へ変更。
          増収 $1 に対する再投資額は {money(1/s.turnover)} です。</div>
      </section>
      {base&&run?<><Sensitivity {...{base,s,change}}/><Projection base={base} run={run} implied={implied} growth={impliedGrowth} year={year}/></>:
        <section className="dc-unavailable panel" role="status"><h3>{bad?'前提を調整してください':'基礎データを確認してください'}</h3>
          <p>{bad||(missing.length?missing.map(k=>titles[k]).join('、')+' が未収録または無効です。下の入力欄で補えます。':'入力の桁を確認してください。')}</p>
          {missing.includes('netDebt')&&!bad&&<>
            {bridge?.cash!=null&&bridge.debt==null&&<p>{bridge.end} の開示で現金等 {num(bridge.cash)} 百万USD
              {bridge.debtPart&&<>、{bridge.debtPart[0]} {num(bridge.debtPart[1])} 百万USD</>} を確認。債務総額は未確認です。
              {bridge.url&&<a target="_blank" rel="noreferrer" href={bridge.url}> 提出書類を開く <ExternalLink size={13}/></a>}</p>}
            <button className="secondary" onClick={()=>edit({...edits,netDebt:'0'})}>純負債を0と仮定して試す</button>
          </>}
          <span>開示通貨やADRの換算比率を確認し、金額は百万米ドル、株数は米国上場株換算の百万株で入力してください。</span>
          {!bad&&ready.length>0&&<div className="dc-suggestions">基礎データのある銘柄で試す
            {ready.slice(0,7).map(r=><button key={r.id} className="secondary" onClick={()=>pick(r)}>{r.ticker}</button>)}</div>}
          {!bad&&<AvailableResults {...{row,data,s,change}} sales={input.sales} margin={input.margin}/>}
        </section>}
    </div>
    {tables&&extra?<Modal title="実績・年次予測・必要な成長率" close={()=>{showTables(false);inspect(null)}}>{extra}</Modal>:extra}
    <div className="dc-bottom">
      <section className="panel dc-basis">
        <div className="dc-heading"><h3>基礎データ</h3>
          <div className="segments">{['直近4四半期','通期'].map((label,i)=><button key={label} className={ttm===!i?'active':''}
            aria-pressed={ttm===!i} disabled={!(i?periods.annual:periods.ttm)} onClick={()=>{
              setTTM(!i);const copy={...edits};delete copy.sales;delete copy.margin;edit(copy)
            }}>{label}</button>)}</div>
          <span>{manual.length?'手入力 '+manual.length+' 項目':'数値は編集できます'}</span>
          <button disabled={!manual.length} className="text-action" onClick={()=>edit({})}>自動に戻す</button>
          {row.finance?.url&&<a target="_blank" rel="noreferrer" href={row.finance.url}>通期等の開示 <ExternalLink size={12}/></a>}
          {bridge?.url&&<a target="_blank" rel="noreferrer" href={bridge.url}>残高の開示 <ExternalLink size={12}/></a>}
          {bridge?.shareUrl&&bridge.shareUrl!==bridge.url&&<a target="_blank" rel="noreferrer" href={bridge.shareUrl}>株数の開示 <ExternalLink size={12}/></a>}
        </div>
        <div className="dc-inputs">{basisKeys.map(k=><div key={k} className={missing.includes(k)?'missing':edits[k]!=null?'edited':''}>
          <label>{titles[k]} <small>{units[k]}</small></label>
          <div><input aria-label={titles[k]} type="number" step="any" placeholder="未収録" aria-invalid={missing.includes(k)}
            value={edits[k]??(original[k]!=null?round(original[k]!):'')}
            onChange={e=>edit({...edits,[k]:e.target.value})}/>
            {edits[k]!=null&&<button aria-label={titles[k]+'を自動に戻す'} onClick={()=>undo(k)}><RotateCcw size={13}/></button>}</div>
        </div>)}</div>
        <div className="dc-explainer">
          {bridge?.shares&&<>株数 {bridge.shareEnd} {bridge.shareBasis==='estimate'?'時価総額と同時点株価から概算':'開示値'}。 </>}
          {bridge?.debt!=null&&bridge.cash!=null&&<>{bridge.end} の開示債務 {amount(bridge.debt)} − 現金等 {amount(bridge.cash)}。 </>}
          {bridge?.debt==null&&bridge?.cash!=null&&<>{bridge.end} の現金等 {amount(bridge.cash)}、債務総額未確認。 </>}
          {bridge?.note??'その他調整は初期値0。有価証券・優先株・非支配持分などを必要に応じて調整してください。'}
        </div>
      </section>
      <section className="panel dc-saved">
        <div className="dc-heading"><h3>前提を比較</h3>
          <button className="secondary" disabled={!!bad||saved.length>=3} onClick={()=>storeScenarios([...saved,s])}><BookmarkPlus size={14}/>前提を保存 {saved.length}/3</button>
        </div>
        {!saved.length?<p>成長率や利益率を変える前に保存すると、現在の基礎データで試算株価を比較できます。</p>:
         <div className="dc-snapshots"><small>売上成長率 ／ 到達利益率 ／ 割引率　·　選択で前提を復元</small>
           {saved.map((snap,i)=>{
             const value=base?project(base,snap):null
             return <div key={i}><button onClick={()=>change(snap)} aria-label={'前提'+(i+1)+'を復元'}>
               {showRate(snap.growth)} ／ {showRate(snap.target)} ／ {showRate(snap.wacc)} <b>{value?sharePrice(value.price):'—'}</b>
             </button><button onClick={()=>storeScenarios(saved.filter((_,j)=>i!==j))} aria-label={'前提'+(i+1)+'を削除'}><X size={14}/></button></div>
           })}
         </div>}
      </section>
    </div>
    {method&&<Instructions close={()=>explain(false)}/>}
  </section>
}
