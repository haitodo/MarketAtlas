import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { scaleLinear, scaleLog } from 'd3'
import './parallel.css'

type Axis = { key: string; label: string; format: (v: number) => string; log?: boolean }
type Row = { id: string; label: string; values: Record<string, number | null> }
type Range = [number, number]
type Props = {
  axes: Axis[]
  rows: Row[]
  selected: Set<string>
  focused: string | null
  brushes: Record<string, Range>
  rankScale?: boolean
  onBrush: (key: string, range: Range | null) => void
  onHover: (id: string | null) => void
  onFocus: (id: string) => void
}

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
const valid = (v: number | null | undefined, log?: boolean): v is number =>
  typeof v === 'number' && Number.isFinite(v) && (!log || v > 0)

// Collapse ties to one knot at their empirical midrank. A monotone piecewise
// scale lets both brush edges and keyboard steps stay in the original units.
function percentileScale(values: number[], top: number, bottom: number) {
  const n = values.length
  values.sort((a, b) => a - b)
  const domain: number[] = [], pixels: number[] = []
  for (let i = 0, j = 0; i < n; i = j) {
    while (j < n && values[j] === values[i]) j++
    domain.push(values[i])
    pixels.push(bottom - (bottom - top) * (i + j) / (2 * n))
  }
  return scaleLinear().domain(domain).range(pixels).clamp(true)
}

// Every axis uses the fixed reference population, never just the selected rows.
function geometry(axes: Axis[], rows: Row[], width: number, height: number, rankScale = false) {
  const margin = Math.min(Math.max(65,width*.058), width / (2 * Math.max(axes.length, 1)))
  const wrapLabels = height >= 185 && axes.some(a => a.label.length * 14 > 2 * margin - 4)
  const top = wrapLabels ? 58 : 40
  const bottom = Math.max(top + 1, height - 23)
  const step = (width - 2 * margin) / Math.max(axes.length - 1, 1)
  const cols = axes.map((axis, i) => {
    let lo = Infinity, hi = -Infinity, count = 0
    const values: number[] = []
    for (const row of rows) {
      const v = row.values[axis.key]
      if (!valid(v, axis.log)) continue
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
      if (rankScale) values.push(v)
      count++
    }
    const x = axes.length === 1 ? width / 2 : margin + i * step
    const scale = rankScale && lo < hi
      ? percentileScale(values, top, bottom)
      : (axis.log ? scaleLog() : scaleLinear())
        .domain(count ? [lo, hi] : [1, 2]).range([bottom, top]).clamp(true)
    // Inverting a log domain at the ends can lose a few ulps and exclude an extreme.
    const fromY = (y: number) => y <= top ? hi : y >= bottom ? lo : scale.invert(y)
    return { ...axis, x, lo, hi, count, scale, fromY }
  })
  const indices = new Map<string, number>()
  const ys = new Float32Array(rows.length * cols.length)
  rows.forEach((r, j) => {
    indices.set(r.id, j)
    cols.forEach((col, k) => {
      const val = r.values[col.key]
      ys[j * cols.length + k] = valid(val, col.log) ? col.scale(val) : NaN
    })
  })
  return { top, bottom, margin, step, cols, indices, ys, wrapLabels }
}
type Layout = ReturnType<typeof geometry>
type Drag = { key: string; pointer: number; start: number; end: number }
type Hit = { id: string; x: number; y: number }

function draftRange(col: Layout['cols'][number], drag: Drag | null, current: Range | undefined) {
  if (drag?.key !== col.key || Math.abs(drag.start - drag.end) < 3) return current
  return [col.fromY(Math.max(drag.start, drag.end)), col.fromY(Math.min(drag.start, drag.end))]
}

// The canvas is redrawn only for changes to the population, scales or selection.
// Hover feedback and the in-progress brush are drawn by the SVG layer.
function paint(canvas: HTMLCanvasElement, g: Layout, width: number, height: number,
               rows: Row[], selected: Set<string>) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.round(width * ratio), h = Math.round(height * ratio)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const n = g.cols.length
  const subset = selected.size < rows.length
  const drawGroup = (active: boolean) => {
    const count = active ? selected.size : rows.length - selected.size
    if (!count) return
    ctx.strokeStyle = active ? (subset ? '#4edac4' : '#6cacf6') : '#8299b1'
    ctx.lineWidth = count <= 8 ? 1.7 : 1
    ctx.globalAlpha = active
      ? Math.min(.9, (subset ? .49 : .36) * Math.pow(90 / count, .68))
      : Math.min(.1, .105 * Math.pow(90 / count, .65))
    for (let i = 0; i < rows.length; i++) {
      if (selected.has(rows[i].id) !== active) continue
      ctx.beginPath()
      let connected = false
      for (let k = 0; k < n; k++) {
        const y = g.ys[i * n + k]
        if (!Number.isFinite(y)) {
          // A missing observation breaks the line instead of creating a false zero.
          connected = false
          continue
        }
        const x = g.cols[k].x
        if (connected) ctx.lineTo(x, y)
        else {
          ctx.moveTo(x, y)
          if (k === n - 1 || !Number.isFinite(g.ys[i * n + k + 1])) {
            ctx.lineTo(x + 1, y)
          }
        }
        connected = true
      }
      ctx.stroke()
    }
  }
  if (subset) drawGroup(false)
  drawGroup(true)
}

function nearest(g: Layout, x: number, y: number, rows: Row[], selected: Set<string>) {
  if (g.cols.length < 2 || g.step <= 0 || y < g.top - 5 || y > g.bottom + 5) return null
  const fractional = (x - g.margin) / g.step
  const k = Math.floor(fractional)
  const t = fractional - k
  if (k < 0 || k + 1 >= g.cols.length) return null
  let id: string | null = null, best = 5
  for (let i = 0; i < rows.length; i++) {
    const pos = i * g.cols.length + k
    const a = g.ys[pos], b = g.ys[pos + 1]
    const distance = Math.abs(a + t * (b - a) - y)
    if (distance < best && selected.has(rows[i].id)) {
      best = distance
      id = rows[i].id
    }
  }
  return id
}

export default function Parallel({ axes, rows, selected, focused, brushes, rankScale = false, onBrush, onHover, onFocus }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const axisGesture = useRef(false)
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
  const [hit, setHit] = useState<Hit | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const g = useMemo(() => geometry(axes, rows, width, height, rankScale), [axes, rows, width, height, rankScale])
  const { top, bottom, cols } = g
  useLayoutEffect(() => {
    const el = root.current!
    const resize = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (canvas.current && width && height) paint(canvas.current, g, width, height, rows, selected)
  }, [g, rows, selected, width, height])

  const pointer = (e: PointerEvent<SVGSVGElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
  }
  const hover = (next: Hit | null) => {
    if (next?.id === hit?.id) return
    setHit(next)
    onHover(next?.id ?? null)
  }
  const axisAt = (target: EventTarget) => (target as SVGElement).getAttribute('data-axis')
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const { x, y } = pointer(e)
    if (drag) {
      if (e.pointerId === drag.pointer) setDrag({ ...drag, end: clamp(y, top, bottom) })
      return
    }
    if (e.pointerType === 'touch') return
    const id = axisAt(e.target) === null ? nearest(g, x, y, rows, selected) : null
    hover(id === null ? null : { id, x, y })
  }
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary || e.button !== 0 || drag) return
    const key = axisAt(e.target)
    axisGesture.current = key !== null
    if (key === null) return
    hover(null)
    const y = clamp(pointer(e).y, top, bottom)
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ key, pointer: e.pointerId, start: y, end: y })
  }
  const finish = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag || drag.pointer !== e.pointerId) return
    const col = cols.find(c => c.key === drag.key)
    setDrag(null)
    if (!col) return
    const y = clamp(pointer(e).y, top, bottom)
    onBrush(col.key, !col.count || Math.abs(drag.start - y) < 3 ? null :
      [col.fromY(Math.max(y, drag.start)), col.fromY(Math.min(y, drag.start))])
  }
  const keyboard = (e: KeyboardEvent<SVGGElement>, col: Layout['cols'][number], end: 0 | 1) => {
    if (['Escape', 'Delete', 'Backspace'].includes(e.key)) {
      e.preventDefault()
      onBrush(col.key, null)
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const [lo, hi] = brushes[col.key] || [col.lo, col.hi]
    const current = end ? hi : lo
    const direction = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? -1 : 1
    const span = (bottom - top) * (e.shiftKey ? .10 : .01)
    const next = e.key === 'Home' ? col.lo : e.key === 'End' ? col.hi
      : col.fromY(col.scale(current) + direction * span)
    const lower = end ? lo : Math.min(hi, next)
    const upper = end ? Math.max(lo, next) : hi
    onBrush(col.key, lower === col.lo && upper === col.hi ? null : [lower, upper])
  }

  const rowIndex = g.indices.get(hit?.id ?? focused ?? '')
  const row = rowIndex === undefined ? null : rows[rowIndex]
  const values = cols.map(col => {
    const v = row?.values[col.key]
    return valid(v, col.log) ? { y: col.scale(v), label: col.format(v) } : null
  })
  const activeKey = drag?.key
  return <div className="ml-parallel">
    <div className={'ml-parallel-inner'+(g.wrapLabels?' wrap-labels':'')} ref={root} style={{ minWidth: `${axes.length * 7.25}em` }}>
      <canvas ref={canvas} aria-hidden="true"/>
      <svg width="100%" height="100%" role="group"
        aria-label={`平行座標、${rankScale ? '各軸の有効値内の順位、同値は平均順位' : '実数値'}。軸を上下にドラッグして範囲選択、軸をクリックして解除。矢印キーで上限と下限を調整、Escで解除。`}
        style={{ cursor: drag ? 'ns-resize' : hit ? 'pointer' : 'auto' }}
        onPointerMove={move} onPointerDown={down} onPointerUp={finish}
        onPointerCancel={() => { setDrag(null); hover(null) }}
        onLostPointerCapture={() => setDrag(null)} onPointerLeave={() => hover(null)}
        onClick={e => {
          if (axisGesture.current || axisAt(e.target) !== null || drag) return
          const rect = e.currentTarget.getBoundingClientRect()
          const id = nearest(g, e.clientX - rect.left, e.clientY - rect.top, rows, selected)
          if (id !== null) onFocus(id)
        }}>
        {cols.map(col => <g key={col.key} transform={`translate(${col.x} 0)`} pointerEvents="none">
          <line y1={top} y2={bottom} stroke={col.count ? '#5a7187' : '#344558'}
            strokeDasharray={col.count ? undefined : '3 4'}/>
          {[0, .25, .5, .75, 1].map(t => {
            const y = top + t * (bottom - top)
            return <line key={t} x1={-3} y1={y} x2={3} y2={y} stroke="#6e8193"/>
          })}
        </g>)}
        {!!row && !drag && <g pointerEvents="none">
          {values.map((val, i) => {
            const prev = values[i - 1]
            if (!val || !prev) return null
            return <line key={cols[i].key} x1={cols[i - 1].x} x2={cols[i].x}
              y1={prev.y} y2={val.y} stroke="#76f4d9" strokeWidth={2.1} />
          })}
          {values.map((val, i) => val && <circle key={cols[i].key} cx={cols[i].x}
            cy={val.y} r={3.6} stroke="#10222a" strokeWidth={1.3} fill="#8cffe6"/>)}
        </g>}
        {cols.map(col => {
          const { key, count, lo, hi, x } = col
          const editable = !!count && hi > lo
          const range = draftRange(col, drag, brushes[key])
          const min = range?.[0] ?? lo, max = range?.[1] ?? hi
          const y0 = editable ? col.scale(max) : top, y1 = editable ? col.scale(min) : bottom
          return <g key={key} transform={`translate(${x} 0)`}>
            {editable && range && <g pointerEvents="none">
              <rect x={-7} y={y0} width={14} height={Math.max(1, y1 - y0)}
                fill="#4edac4" fillOpacity=".24" stroke="#4edac4" rx={2}/>
              {[y0,y1].map((y,i) => <rect key={i} x={-8} y={y-1.6} width={16} height={3.2} rx={1.6} fill="#83f4de"/>)}
            </g>}
            {editable && ([1, 0] as const).map(end => <g key={end} role="slider" tabIndex={0}
              aria-label={col.label + (end ? ' 上限' : ' 下限')} aria-orientation="vertical"
              aria-valuemin={end ? min : lo} aria-valuemax={end ? hi : max}
              aria-valuenow={end ? max : min} aria-valuetext={col.format(end ? max : min)}
              className="ml-parallel-handle" onKeyDown={e => keyboard(e, col, end)}>
              <rect x={-10} y={(end ? y0 : y1) - 5} width={20} height={10} rx={3} fill="none" pointerEvents="none" />
            </g>)}
            {(editable || !!range) && <rect data-axis={key} className="ml-parallel-zone"
              x={-15} width={30} y={top-6} height={bottom-top+12} fill="transparent">
              <title>{col.label}　ドラッグで範囲を選択、クリックで解除</title>
            </rect>}
          </g>
        })}
      </svg>
      {cols.map((col, i) => {
        const range = draftRange(col, drag, brushes[col.key])
        const low = range?.[0] ?? col.lo, high = range?.[1] ?? col.hi
        const val = values[i]
        const compact = g.margin < 59 && col.label.length > 7
        return <div key={col.key} className={`ml-parallel-labels${range || activeKey === col.key ? ' is-filtered' : ''}`}
          style={{ left: col.x, width: 2 * g.margin - 4 }}>
          <div className={`ml-parallel-heading${compact ? ' is-compact' : ''}`}
            title={`${col.label}${rankScale ? '（同値は平均順位）' : col.log ? '（対数）' : ''}　有効 ${col.count} / ${rows.length}`}>
            {compact ? col.label.replace(/\s*\/\s*/g, '/') : col.label}{col.log && !rankScale && <small>対数</small>}
          </div>
          <span className="ml-parallel-upper">{col.count ? col.format(high) : '—'}</span>
          <span className="ml-parallel-lower">{col.count ? col.format(low) : '—'}</span>
          {row && !drag && val && <span className="ml-parallel-value"
            style={{ top: val.y > (top + bottom) / 2 ? val.y - 25 : val.y + 7 }}>{val.label}</span>}
        </div>
      })}
      {hit && row && !drag && <div className="ml-parallel-tip"
        style={{ left: clamp(hit.x, 81, width - 81), top: hit.y > (top + bottom) / 2 ? hit.y - 36 : hit.y + 15 }}>
        {row.label}
      </div>}
    </div>
  </div>
}
