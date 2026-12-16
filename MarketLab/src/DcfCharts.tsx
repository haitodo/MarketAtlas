import {useState} from 'react'
import {Table2} from 'lucide-react'
import {compact,num,pct,type Row,type Financials} from './model'
import {forecast,invalidScenario,limits,project,reverseGrowth,type Basis,type Scenario} from './dcf'
import {annualWindow} from './trends'
import {Modal} from './Panels'

export type Run=NonNullable<ReturnType<typeof project>>
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
export const money=(n:number)=>Math.abs(n)<1?'$'+num(n,4):dollars.format(n)
export const amount=(n:number)=>'$'+compact(n*1e6)
export const round=(v:number)=>Math.round(v*1e6)/1e6
export const sharePrice=(n:number)=>n>0?money(n):'残余なし'

function steps(key:'wacc'|'growth'|'target',center:number,step:number,count=7){
  const [min,max]=limits[key]
  const lower=Math.min((count-1)/2,Math.floor((center-min)/step))
  const upper=Math.min(count-1,Math.floor((max-center)/step))
  const start=center-Math.max(lower,count-1-upper)*step
  return Array.from({length:count},(_,i)=>round(start+i*step))
}
export function Sensitivity({base,s,change}:{base:Basis,s:Scenario,change:(next:Scenario)=>void}){
  const [axis,choose]=useState<'wacc'|'target'>('wacc')
  const [scale,setScale]=useState(5)
  const [asGap,toggle]=useState(false)
  const [over,point]=useState<number|null>(null)
  const x=steps('growth',s.growth,scale)
  const y=steps(axis,s[axis],axis==='wacc'?scale/5:scale).reverse()
  const cells=y.flatMap(v=>x.map(growth=>{
    const test={...s,growth,[axis]:v}
    return {test,run:project(base,test)}
  }))
  const inspect=over!=null?cells[over]:null
  const yName=axis==='wacc'?'割引率':'到達営業利益率'
  return <section className="panel dc-map">
    <div className="dc-heading"><h3>株価の感応度</h3>
      <div className="segments">{(['wacc','target'] as const).map(k=><button key={k}
        className={axis===k?'active':''} aria-pressed={axis===k} onClick={()=>choose(k)}>
        {k==='wacc'?'割引率':'営業利益率'}</button>)}</div>
      <select aria-label="感応度の表示" value={asGap?'gap':'price'} onChange={e=>toggle(e.target.value==='gap')}>
        <option value="price">試算株価</option><option value="gap">株価との差</option>
      </select>
    </div>
    <div className="dc-map-legend"><span>↑ {yName}</span><span>売上成長率 →</span>
      <label>横の刻み <select aria-label="感応度の横の刻み" value={scale} onChange={e=>setScale(+e.target.value)}>
        {[1,2,5,10].map(n=><option key={n} value={n}>{n}pt</option>)}</select></label>
    </div>
    <div className="dc-matrix" onMouseLeave={()=>point(null)}>
      <span/>{x.map(g=><b key={g}>{num(g,2)}%</b>)}
      {y.map((v,i)=><div className="dc-matrix-row" key={i}>
        <b>{num(v,2)}%</b>
        {cells.slice(i*7,i*7+7).map(({test,run},j)=>{
          const label=run?sharePrice(run.price)+(run.price>0?' · '+pct(run.gap):''):'割引率が永久成長率以下'
          const info='成長率 '+num(test.growth)+'% · '+yName+' '+num(v)+'% · '+label
          const color=!run?'':(run.gap>=0?'54,193,166':'240,141,91')
          const alpha=run?.gap==null?0:Math.min(.55,.06+Math.abs(run.gap)/170)
          return <button key={j} disabled={!run} aria-label={info} title={info}
            aria-pressed={Math.abs(test.growth-s.growth)<1e-5&&Math.abs(v-s[axis])<1e-5}
            style={{background:run?'rgba('+color+','+alpha+')':undefined}}
            onFocus={()=>point(i*7+j)} onMouseEnter={()=>point(i*7+j)} onBlur={()=>point(null)}
            onClick={()=>{change(test);point(null)}}>
            {!run?'—':run.price<=0?'残余なし':asGap?(run.gap>0?'+':'')+num(run.gap,1)+'%':money(run.price)}
          </button>
        })}
      </div>)}
    </div>
    <div className="dc-read">{inspect?
      <>成長率 {num(inspect.test.growth)}%　{yName} {num(inspect.test[axis])}%　
        {inspect.run?<b>{sharePrice(inspect.run.price)}　{inspect.run.price>0?pct(inspect.run.gap):''}</b>:'計算できない組み合わせ'}</>:
      'マスを選ぶと、横と縦の前提を同時に変更できます。'}</div>
    <div className="dc-legend"><span className="dc-amber">■ 基準株価を下回る</span><span className="dc-teal">■ 上回る・同値</span>
      <span>白枠は現在の前提</span></div>
  </section>
}

type Series='sales'|'ebit'|'fcff'
const seriesNames={sales:'売上高',ebit:'営業利益',fcff:'FCFF'}
const colors=['#62dec1','#ffbd76']
type Forecast={run:NonNullable<ReturnType<typeof forecast>>,implied:Run|null}
export function Projection({base,run,implied,growth,year}:{base:Basis,run:Run,growth:number|undefined,year:number|null,implied:Run|null}){
  const [mode,switchMode]=useState<Series>('sales')
  const [hover,point]=useState<number|null>(null)
  const [table,show]=useState(false)
  const lines=[run,implied].map(r=>r?[mode==='fcff'?null:mode==='sales'?base.sales:base.sales*base.margin/100,...r.years.map(y=>y[mode])]:[])
  const values=lines.flat().filter((v):v is number=>v!=null)
  const lo=Math.min(0,...values),hi=Math.max(0,...values),span=hi-lo||1
  const n=run.years.length,active=hover??year,last=active==null||active>n?n:active
  const y=(v:number)=>5+90*(hi-v)/span
  const x=(i:number)=>3+94*i/n
  return <section className="panel dc-trajectory">
    <div className="dc-heading">
      <h3>成長の道筋</h3><div className="segments">{(Object.keys(seriesNames) as Series[]).map(k=>
        <button key={k} aria-pressed={mode===k} className={mode===k?'active':''} onClick={()=>switchMode(k)}>{seriesNames[k]}</button>)}</div>
      <button className="secondary" onClick={()=>show(true)}><Table2 size={14}/>年次表</button>
    </div>
    <div className="dc-read">
      <b>{last===0?'基準期':last+'年目'}</b>
      {lines.map((line,j)=><span key={j} style={{color:colors[j]}}>
        {j===0?'試算 ':implied?'必要成長率 '+num(growth!)+'% の場合 ':'逆算値なし '}
        <b>{line[last]==null?'—':amount(line[last]!)}</b>
      </span>)}
    </div>
    <div className="dc-plot" onMouseLeave={()=>point(null)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {[5,27.5,50,72.5,95].map(t=><path key={t} d={'M0 '+t+' H100'} stroke="#293e50"/>)}
        <path d={'M0 '+y(0)+' H100'} stroke="#5d748a"/>
        <path d={'M'+x(last)+' 0 V100'} stroke="#758a9e" strokeDasharray="3 4"/>
        {lines.map((line,j)=><path key={j} stroke={colors[j]} strokeWidth="2.5" strokeDasharray={j?'7 4':undefined}
          fill="none" d={line.map((v,i)=>v==null?'':(line[i-1]==null?'M':'L')+x(i)+' '+y(v)).join(' ')}/>)}
      </svg>
      {[hi,(hi+lo)/2,lo].map((v,i)=><small key={i} style={{top:y(v)+'%'}}>{amount(v)}</small>)}
      {lines.map((line,j)=>line.map((v,i)=>v==null?null:<i key={i+'-'+j} style={{background:colors[j],left:x(i)+'%',top:y(v)+'%'}}/>))}
      {lines[0].map((v,i)=><button key={i} aria-label={(i?i+'年目':'基準期')+'の'+seriesNames[mode]}
        style={{left:x(i)+'%',width:Math.min(10,94/n)+'%'}} onMouseEnter={()=>point(i)}
        onFocus={()=>point(i)} onClick={()=>point(i)}>{i||'基準'}</button>)}
    </div>
    <div className="dc-explainer">{implied?'破線は営業利益率・割引率などを固定し、基準株価に届く売上成長率を使った推移です。':'現在の前提では、年率 −50〜100% の範囲に基準株価と一致する売上成長率がありません。'}</div>
    <div className="dc-value">
      <div className="dc-heading"><h3>事業価値の内訳</h3><span>現在価値</span></div>
      <div className="dc-part"><span>予測期間のFCFF</span><b>{amount(run.explicit)}</b></div>
      <div className="dc-part"><span>継続価値 {run.terminalShare!=null&&' · '+num(run.terminalShare,1)+'%'}</span><b>{amount(run.terminalPV)}</b></div>
      {run.terminalShare!=null&&run.terminalShare<=100&&<div className="dc-stack"><i style={{width:100-run.terminalShare+'%'}}/></div>}
      <div className="dc-part"><span>事業価値</span><b>{amount(run.ev)}</b></div>
      <div className="dc-part"><span>純負債の控除・その他調整</span><b>{amount(base.other-base.netDebt)}</b></div>
      <div className="dc-part dc-total"><span>普通株主に帰属する価値</span><b>{amount(run.equity)}</b></div>
    </div>
    {table&&<Modal title="年ごとの事業キャッシュフロー" close={()=>show(false)}>
      <p>単位は百万米ドル。現在価値は各年末のFCFFを割り引いた値です。必要売上は売上成長率だけを逆算した場合の売上です。</p>
      <YearTable run={run} implied={implied}/>
      <p>安定期初年のFCFF {num(run.nextFCFF)} ／ 最終年末の継続価値 {num(run.terminalValue)} ／ その現在価値 {num(run.terminalPV)}</p>
    </Modal>}
  </section>
}

function YearTable({run,implied,inspect,partial}:{inspect?:(n:number|null)=>void,partial?:boolean}&Forecast){
  const figure=(n:number)=>num(n,(inspect||partial)&&Math.abs(n)>=100?0:2)
  return <div className="dc-table"><table onMouseLeave={()=>inspect?.(null)}>
    <thead><tr>{['年','売上高','営業利益率','営業利益','税引後営業利益','再投資','FCFF','現在価値',...(partial?[]:['必要売上'])].map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{run.years.map((v,i)=><tr key={i} onMouseEnter={()=>inspect?.(v.year)}>
      <td>{v.year}</td><td>{figure(v.sales)}</td><td>{num(v.margin)}%</td>
      {[v.ebit,v.nopat,v.reinvest,v.fcff,v.pv].map((val,j)=><td key={j}>{figure(val)}</td>)}
      {!partial&&<td>{implied?figure(implied.years[i].sales):'—'}</td>}
    </tr>)}</tbody>
  </table></div>
}

type Change={s:Scenario,change:(next:Scenario)=>void}
export function AvailableResults({row,data,s,change,sales,margin}:{
  row:Row,data:Financials,sales:number|null,margin:number|null
}&Change){
  const run=sales!=null&&margin!=null?forecast({sales,margin},s):null
  if(!run&&!(row.finance&&annualWindow(data,row.finance)))return null
  return <div className="dc-partial">
    <History {...{row,data,s,change}}/>
    {run&&<section className="panel dc-partial-years">
      <div className="dc-heading"><h3>事業価値まで試算</h3><span>百万USD</span></div>
      <div className="dc-legend"><span>予測期間　<b>{amount(run.explicit)}</b></span>
        <span>継続価値の現在価値　<b>{amount(run.terminalPV)}</b></span>
        <span>事業価値　<b className="dc-teal">{amount(run.ev)}</b></span></div>
      <YearTable run={run} implied={null} partial/>
    </section>}
  </div>
}
function History({row,data,s,change}:{row:Row,data:Financials}&Change){
  const win=row.finance&&annualWindow(data,row.finance)
  const metric=(k:'growth'|'target',v:number|null)=>{
    if(v==null)return '—'
    const [lo,hi]=limits[k]
    const name=k==='growth'?'売上成長率':'到達営業利益率'
    return <button disabled={v<lo||v>hi} title={name+'に反映'} onClick={()=>change({...s,[k]:v})}>{num(v)}%</button>
  }
  return <section className="panel dc-history">
    <div className="dc-heading"><h3>通期の実績</h3><span>{win&&'百万'+win.currency}</span></div>
    {win?<><table>
      <thead><tr><th>決算月</th><th>売上高</th><th>前年比</th><th>営業利益率</th><th>FCF率</th></tr></thead>
      <tbody>{win.years.map(([date,sales,op,fcf],i)=><tr key={date}>
        <td>{String(date).replace(/(\d{4})(\d\d)\d\d/,'$1-$2')}</td>
        <td>{num(sales!,Math.abs(sales!)<100?2:0)}</td>
        <td>{metric('growth',i?100*(sales!/win.years[i-1][1]!-1):null)}</td>
        <td>{metric('target',op==null?null:100*op/sales!)}</td>
        <td>{fcf==null?'—':num(100*fcf/sales!)+'%'}</td>
      </tr>)}</tbody>
    </table>
    <div className="dc-part"><span>3年の売上成長率</span>{metric('growth',row.values.sales_cagr_3y)}</div>
    <div className="dc-part"><span>3年の最低増収率</span>{metric('growth',row.values.sales_floor_3y)}</div>
    <div className="dc-explainer">緑の実績値を選ぶと予測に反映します。実績FCF率は営業CFから設備投資を引き、売上高で割った値です。</div>
    </>:<p className="dc-explainer">比較できる連続4期の実績がありません。「決算を見る」から収録済みの期間を確認できます。</p>}
  </section>
}

function RequiredGrowth({base,s,change}:{base:Basis}&Change){
  const margins=steps('target',s.target,3,5)
  const discounts=steps('wacc',s.wacc,1,5).reverse()
  return <section className="panel dc-require">
    <div className="dc-heading"><h3>株価に必要な売上成長率</h3><span>↑ 割引率　到達営業利益率 →</span></div>
    <div className="dc-matrix">
      <span/>{margins.map(m=><b key={m}>{num(m)}%</b>)}
      {discounts.map((wacc,i)=><div key={i} className="dc-matrix-row">
        <b>{num(wacc)}%</b>
        {margins.map((target,j)=>{
          const scenario={...s,wacc,target}
          const values=invalidScenario(scenario)?undefined:reverseGrowth(base,scenario)
          const growth=values?.[0]
          const text=values?.length?values.map(g=>num(g)+'%').join(' ／ '):values?'成長率の範囲内に解なし':'無効な組み合わせ'
          const info='割引率 '+num(wacc)+'% · 到達営業利益率 '+num(target)+'% · 必要な売上成長率 '+text
          const diff=(growth??s.growth)-s.growth
          return <button key={j} title={info} aria-label={info} disabled={growth==null}
            aria-pressed={Math.abs(wacc-s.wacc)<1e-5&&Math.abs(target-s.target)<1e-5}
            style={{background:growth==null?undefined:'rgba('+(diff>0?'240,141,91':'54,193,166')+','+Math.min(.52,.07+Math.abs(diff)/40)+')'}}
            onClick={()=>growth!=null&&change({...scenario,growth})}>
            {growth==null?'—':num(growth)+'%'+(values!.length>1?' *':'')}
          </button>
        })}
      </div>)}
    </div>
    <div className="dc-legend"><span className="dc-amber">■ 仮定より高い</span><span className="dc-teal">■ 仮定以下</span><span>＊ 複数解のうち最も近い値</span></div>
    <div className="dc-explainer">マスを選ぶと、売上成長率・到達営業利益率・割引率をまとめて反映します。</div>
  </section>
}

export function AnalysisTables({base,s,change,row,data,run,implied,inspect}:{
  base:Basis,row:Row,data:Financials,inspect:(year:number|null)=>void
}&Change&Forecast){
  return <div className="dc-extra">
    <History {...{row,data,s,change}}/>
    <section className="panel dc-years">
      <div className="dc-heading"><h3>年次予測</h3>
        <span>百万USD　·　必要売上は逆算した成長率での売上高</span></div>
      <YearTable {...{run,implied,inspect}}/>
      <div className="dc-legend"><span>安定期初年のFCFF　<b>{amount(run.nextFCFF)}</b></span>
        <span>最終年末の継続価値　<b>{amount(run.terminalValue)}</b></span>
        <span>現在価値　<b>{amount(run.terminalPV)}</b></span></div>
    </section>
    <RequiredGrowth {...{base,s,change}}/>
  </div>
}
