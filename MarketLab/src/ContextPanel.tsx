import {useMemo, useRef, useEffect, useState} from 'react'
import {bisectCenter, scaleLinear, scaleUtc, utcFormat} from 'd3'
import {ArrowUpRight, ChevronLeft, ChevronRight, Search} from 'lucide-react'
import './context-panel.css'

export type ContextData = {
  metrics: Record<string, {label:string, method:string, source:string, unit:string}>
  series: [string,string,number,string][]
}

type Row = ContextData['series'][number]
const rates = ['us_treasury_10y','us_treasury_2y','policy_rate']
const spreads = ['credit_market_oas_hy','credit_market_oas_ig']
const task = 'task_exposure_observed'
const model = 'ai_benchmark_model_horizon'
const industry = 'industry_portfolio_return'
const factor = 'factor_return'
const adoption = 'industry_ai_adoption'
const groups: [string,string[]][] = [
  ['金利・信用', [...rates, ...spreads]],
  ['物価・為替', ['inflation','fx_jpy_per_usd']],
  ['業種・因子', [industry,factor,adoption]],
  ['AIの能力・利用', [model,task]]
]
const names: Record<string,string> = {
  NoDur:'非耐久消費財', Durbl:'耐久消費財', Manuf:'製造', Enrgy:'エネルギー',
  Chems:'化学', BusEq:'事業機器・ソフトウェア', Telcm:'通信', Utils:'公益',
  Shops:'卸売・小売・サービス', Hlth:'ヘルスケア', Money:'金融', Other:'その他',
  'Mkt-RF':'市場超過収益', SMB:'規模', HML:'バリュー', RMW:'収益性', CMA:'投資'
}
const units: Record<string,string> = {percent:'%', 'basis points':' bp','JPY/USD':' 円',minutes:' 分',fraction:''}
const fmt = (n:number) => n.toLocaleString('ja-JP')
const label = (s:string) => names[s] ? names[s] + ' · ' + s : s
const color = ['#56ddc0','#f3b876']
const count = 8

function Ranking({rows,isTask}:{rows:Row[],isTask:boolean}) {
  const [query,setQuery] = useState('')
  const [page,setPage] = useState(0)
  const [sort,setSort] = useState('high')
  const results = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/)
    return rows.filter(r => terms.every(term => r[3].toLowerCase().includes(term))).sort((a,b) =>
      (sort === 'new' ? b[1].localeCompare(a[1]) : sort === 'low' ? a[2] - b[2] : b[2] - a[2])
      || a[3].localeCompare(b[3]))
  }, [query,rows,sort])
  const max = useMemo(() => rows.reduce((a,b)=>Math.max(a,b[2]),0),[rows]) || 1
  const start = page*count
  const metric = isTask ? '観測曝露（0〜1）' : '成功時間（分）'
  return <>
    <div className="ctx-row">
      <label className="ctx-find"><Search size={15}/>
        <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}
          aria-label={isTask?'タスクを検索':'モデルを検索'}
          placeholder={isTask?'英語でタスクを検索  例  software':'モデル名を検索'}/>
      </label>
      <select value={sort} aria-label="並び順" onChange={e=>{setSort(e.target.value);setPage(0)}}>
        <option value="high">値が高い順</option><option value="low">値が低い順</option>
        {!isTask && <option value="new">公開が新しい順</option>}
      </select>
    </div>
    <div className="ctx-row ctx-pager">
      <small aria-live="polite">{results.length ? fmt(start+1)+'–'+fmt(Math.min(start+count,results.length))+' / ' : ''}{fmt(results.length)} 件</small>
      <small>{metric}</small>
      <button className="secondary" aria-label="前のページ" disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={15}/></button>
      <button className="secondary" aria-label="次のページ" disabled={start+count>=results.length} onClick={()=>setPage(page+1)}><ChevronRight size={15}/></button>
    </div>
    {results.length===0 && <p>一致する項目がありません。検索語を短くしてお試しください。</p>}
    {results.slice(start,start+count).map((r,i)=>
      <div className="ctx-rank" key={r[3]}>
        <small>{fmt(start+i+1)}</small>
        <div>{r[3]}{!isTask && <small>{r[1]} 公開</small>}</div>
        <div><b>{isTask?fmtExposure(r[2]):fmt(r[2])}</b>
          <div className="ctx-meter"><div style={{width:(r[2]/max*100)+'%'}}/></div>
        </div>
      </div>)}
  </>
}
function fmtExposure(v:number) {
  return v.toLocaleString('ja-JP',{maximumFractionDigits:6})
}

function TimeView({id,data,byMetric}:{id:string,data:ContextData,byMetric:Map<string,Row[]>}) {
  const keys = rates.includes(id) ? rates : spreads.includes(id) ? spreads : null
  const metric = data.metrics[id]
  const monthly = [industry,factor,'inflation'].includes(id)
  const options = useMemo(() => {
    const rows = byMetric.get(id) || []
    if (keys) return keys.filter(k=>byMetric.has(k))
    return [...new Set(rows.map(r=>r[3]))].sort()
  }, [id,keys,byMetric])
  const title = (value:string) => keys ? data.metrics[value].label : label(value)
  const desired = ({[factor]:'Mkt-RF',[industry]:'BusEq',[adoption]:'51 情報'} as Record<string,string>)[id]
  const [first,setFirst] = useState(keys ? id : options.includes(desired) ? desired : options[0])
  const [second,setSecond] = useState(keys ? options.find(k=>k!==id) || '' : '')
  const [period,setPeriod] = useState(0)
  const [cursor,setCursor] = useState<number|null>(null)
  const area = useRef<HTMLDivElement>(null)
  const [width,setWidth] = useState(520)
  useEffect(() => {
    const observer = new ResizeObserver(([e])=>setWidth(Math.max(216,e.contentRect.width)))
    if(area.current) observer.observe(area.current)
    return ()=>observer.disconnect()
  },[])
  const series = useMemo(() => {
    const selected = [first,second].filter(Boolean)
    const lines = selected.map(k => {
      const rows = byMetric.get(keys?k:id) || []
      return new Map(rows.filter(r=>keys || r[3]===k).map(r=>[Date.parse(r[1]),r[2]]))
    })
    const dates = [...new Set(lines.flatMap(line=>[...line.keys()]))].sort((a,b)=>a-b)
    const end = dates.at(-1)!
    const start = new Date(end)
    start.setUTCFullYear(start.getUTCFullYear()-period)
    const days = dates.filter(d=>!period || d>=start.getTime())
    const values = lines.flatMap(line=>days.flatMap(d=>line.has(d)?[line.get(d)!]:[]))
    const low = Math.min(...values), high = Math.max(...values)
    const margin = Math.max((high-low)*.06,.01)
    const y = scaleLinear().domain([low-margin,high+margin]).range([209,15]).nice(5)
    const x = scaleUtc().domain([days[0],end]).range([46,width-12])
    const paths = lines.map(line=>{
      let prev = 0, part = ''
      const points: [number,number][] = []
      for(const d of days) {
        const v = line.get(d)
        if(v===undefined) continue
        const gap = (d-prev)/86400000 > (monthly?40:id===adoption?20:5)
        const px=x(d),py=y(v)
        part += (gap?'M':'L')+px.toFixed(2)+','+py.toFixed(2)
        if(days.length<=80 || gap) points.push([px,py])
        prev = d
      }
      return {part,points}
    })
    return {selected,lines,days,x,y,paths}
  },[first,second,byMetric,id,keys,period,width,monthly])
  const {selected,lines,days,x,y,paths} = series
  const active = cursor===null ? days.length-1 : Math.max(0,Math.min(cursor,days.length-1))
  const day = days[active]
  const unit = units[metric.unit] ?? ' '+metric.unit
  const formatDay = (d:number) => new Date(d).toISOString().slice(0,monthly?7:10)
  const ticks = x.ticks(Math.max(2,Math.floor(width/98))).filter(t=>x(t)<width-26)
  const dateFormat = utcFormat((days.at(-1)!-days[0]) / 86400000 > 1400?'%Y':'%Y.%m')
  return <>
    {options.length>1 && <div className="ctx-select">
      {!keys && <label><i style={{background:color[0]}}/>
        <select value={first} aria-label="主系列" onChange={e=>{
          if(second===e.target.value)setSecond(first)
          setFirst(e.target.value);setCursor(null)
        }}>{options.map(k=><option key={k} value={k}>{title(k)}</option>)}</select>
      </label>}
      <label><i style={{background:color[1]}}/>
        <select aria-label="比較系列" value={second} onChange={e=>{setSecond(e.target.value);setCursor(null)}}>
          <option value="">比較を追加</option>
          {options.filter(k=>k!==first).map(k=><option key={k} value={k}>{title(k)}</option>)}
        </select>
      </label>
    </div>}
    <div className="ctx-row ctx-span">
      <small>{formatDay(days[0])} – {formatDay(days.at(-1)!)}</small>
      <div>{[1,3,5,0].map(n=><button key={n} aria-pressed={period===n}
        onClick={()=>{setPeriod(n);setCursor(null)}}>{n?n+'年':'全期間'}</button>)}</div>
    </div>
    <div className="ctx-row ctx-readout">
      <small>{formatDay(day)}</small>
      {selected.map((k,i)=>{
        const value = lines[i].get(day)
        return <div key={k}><span>{keys||options.length===1?(keys?title(k):metric.label):title(k)}</span>
          <b style={{color:color[i]}}>{value===undefined?'—':fmt(value)+unit}</b></div>
      })}
    </div>
    <div className="ctx-plot" ref={area}>
      <svg width="100%" height="242" role="slider" aria-label="グラフの観測日" aria-valuemin={0}
        aria-valuemax={days.length-1} aria-valuenow={active} aria-valuetext={formatDay(day)}
        tabIndex={0} onKeyDown={e=>{
          const next:Record<string,number> = {ArrowLeft:active-1,ArrowRight:active+1,Home:0,End:days.length-1}
          if(Object.hasOwn(next,e.key)){e.preventDefault();setCursor(Math.min(days.length-1,Math.max(0,next[e.key])))}
        }}
        onPointerMove={e=>setCursor(bisectCenter(days,+x.invert(e.clientX-e.currentTarget.getBoundingClientRect().left)))}
        onPointerDown={e=>setCursor(bisectCenter(days,+x.invert(e.clientX-e.currentTarget.getBoundingClientRect().left)))}
        onPointerLeave={e=>{if(e.pointerType==='mouse')setCursor(null)}}>
        {y.ticks(5).map(v=><g key={v}><line x1={46} x2={width-12} y1={y(v)} y2={y(v)} stroke={v===0?'#55677a':'#23313f'}/>
          <text x={39} y={y(v)+4} textAnchor="end">{fmt(v)}</text></g>)}
        {ticks.map(t=><text x={x(t)} y={230} key={+t} textAnchor="middle">{dateFormat(t)}</text>)}
        {paths.map(({part,points},i)=><g key={i} fill={color[i]}>
          <path d={part} fill="none" stroke={color[i]} strokeWidth={1.65} strokeLinejoin="round"/>
          {points.map(([cx,cy],j)=><circle key={j} cx={cx} cy={cy} r={2.1}/>)}</g>)}
        <line x1={x(day)} x2={x(day)} y1={10} y2={210} stroke="#849bb1" strokeDasharray="3 3"/>
        {lines.map((line,i)=>line.has(day) && <circle key={i} cx={x(day)} cy={y(line.get(day)!)} r={4.3} stroke="#0e1722" fill={color[i]}/>)}
      </svg>
    </div>
    <small className="ctx-caption">グラフ上を移動・タップ、または左右キーで値を確認できます。欠測日は補完していません。</small>
    {keys && second && <Source metric={data.metrics[second]}/>}
  </>
}

function Source({metric}:{metric:ContextData['metrics'][string]}) {
  return <div className="ctx-source">
    <a href={metric.source} target="_blank" rel="noopener noreferrer">{metric.label}の出典 <ArrowUpRight size={14}/></a>
    <div>{metric.method}</div>
  </div>
}

export default function ContextPanel({data}:{data:ContextData}) {
  const byMetric = useMemo(() => {
    const index = new Map<string,Row[]>()
    for(const row of data.series) {
      if(!data.metrics[row[0]] || !Number.isFinite(row[2])) continue
      if(!index.has(row[0])) index.set(row[0],[])
      index.get(row[0])!.push(row)
    }
    return index
  },[data])
  const [selected,setSelected] = useState(rates[0])
  const id = byMetric.has(selected) ? selected : groups.flatMap(g=>g[1]).find(k=>byMetric.has(k))
  if(!id) return <p>表示できる外部データがありません。</p>
  const rows = byMetric.get(id)!
  return <div className="ctx-panel">
    <div className="ctx-row ctx-top">
      <select value={id} aria-label="外部指標" onChange={e=>setSelected(e.target.value)}>
        {groups.map(([name,ids])=><optgroup key={name} label={name}>
          {ids.filter(k=>byMetric.has(k)).map(k=><option value={k} key={k}>{data.metrics[k].label}</option>)}
        </optgroup>)}
      </select>
      <small>個別銘柄には割り当てない参考データ</small>
    </div>
    {(id===model || id===task)
      ? <Ranking rows={rows} isTask={id===task} key={id}/>
      : <TimeView id={id} byMetric={byMetric} data={data} key={id}/>}
    <Source metric={data.metrics[id]}/>
  </div>
}
