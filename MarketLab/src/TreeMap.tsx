import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { group, hierarchy, scaleLinear, treemap, treemapSquarify } from 'd3'

type Stock = {
  id: string; ticker: string; name: string; group: string
  cap: number | null; change: number | null
}
type Props = {
  scale:number
  rows: Stock[]; selected: Set<string>; focused: string | null
  onFocus: (id: string) => void; onHover: (id: string | null) => void
  onPickGroup: (group: string) => void
}
type Datum = { name: string; stock?: Stock; children?: Datum[] }
type Rect = { x0: number; y0: number; x1: number; y1: number }
type Tile = Rect & { stock: Stock }
type Sector = Rect & { name: string; bar: number; tiles: Tile[] }
type Hit = { id: string; x: number; y: number }

const palette = [
  '#226679', '#4b5591', '#246e65', '#796044', '#486689', '#71608b',
  '#326b7a', '#73546d', '#385c83', '#2c6868', '#6d587f', '#53687a',
]
const changeColor = scaleLinear<string>()
  .domain([-3, -1, 0, 1, 3])
  .range(['#bf385a', '#8c4157', '#394858', '#15695f', '#07896f']).clamp(true)
const pct = (v: number | null) => v === null || !Number.isFinite(v) ? '—' :
  (v > 0 ? '+' : '') + v.toFixed(2) + '%'
function usd(v: number | null) {
  if (v === null || !Number.isFinite(v)) return '—'
  for (const [scale, unit] of [[1e12,'T'], [1e9,'B'], [1e6,'M'], [1e3,'K']] as const) {
    if (v >= scale) return '$' + (v / scale).toFixed(v >= scale * 100 ? 0 : 2) + unit
  }
  return '$' + v.toFixed(0)
}

function layout(rows: Stock[], width: number, height: number, scale:number) {
  const usable = rows.filter(row => row.cap !== null && Number.isFinite(row.cap) && row.cap > 0)
  const hasChange = scale > 0
  const groups = group(usable, row => row.group)
  const color = new Map([...groups.keys()].sort().map((key, i) => [key, palette[i % palette.length]]))
  const root = hierarchy<Datum>({
    name: '市場',
    children: Array.from(groups, ([name, stocks]) => ({
      name, children: stocks.map(stock => ({ name: stock.ticker, stock })),
    })),
  }).sum(node => node.stock?.cap ?? 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  const header = (node: Rect) => node.x1 - node.x0 >= 42 && node.y1 - node.y0 >= 42 ? Math.min(30,Math.max(20,width/68)) : 0
  const tree = treemap<Datum>().size([width, height]).tile(treemapSquarify.ratio(1.22))
    .paddingInner(node => node.depth === 0 ? 3 : 0)
    .paddingTop(node => node.depth === 1 ? header(node) : 0)(root)
  const sectors: Sector[] = (tree.children ?? []).map(node => ({
    x0: node.x0, y0: node.y0, x1: node.x1, y1: node.y1, name: node.data.name, bar: header(node),
    tiles: (node.children ?? []).map(c => ({
      x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, stock: c.data.stock!,
    })),
  }))
  const tiles = sectors.flatMap(s => s.tiles)
  const byId = new Map(tiles.map(t => [t.stock.id, t]))
  return { sectors, tiles, byId, hasChange, color, scale }
}

function draw(ctx: CanvasRenderingContext2D, chart: ReturnType<typeof layout>, selected: Set<string>) {
  const { sectors, hasChange, color } = chart
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const sector of sectors) {
    const gradient = ctx.createLinearGradient(sector.x0, sector.y0, sector.x1, sector.y1)
    gradient.addColorStop(0, color.get(sector.name)!)
    gradient.addColorStop(1, '#283c51')
    for (const { stock, x0, x1, y0, y1 } of sector.tiles) {
      const w = x1 - x0, h = y1 - y0
      if (w <= 0 || h <= 0) continue
      const inset = Math.min(.55, w * .055, h * .055)
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
      const active = selected.has(stock.id)
      const reported = stock.change !== null && Number.isFinite(stock.change)
      ctx.globalAlpha = active ? 1 : .20
      ctx.fillStyle = !hasChange ? gradient : reported ? changeColor(stock.change! * 3 / chart.scale) : '#28384a'
      ctx.fillRect(x0 + inset, y0 + inset, w - 2 * inset, h - 2 * inset)
      if (hasChange && !reported && w > 5 && h > 5) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(x0 + inset, y0 + inset, w - 2 * inset, h - 2 * inset)
        ctx.clip()
        ctx.strokeStyle = '#9db6ca30'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let x = x0; x < x1 + h; x += 6) {
          ctx.moveTo(x, y0)
          ctx.lineTo(x - h, y1)
        }
        ctx.stroke()
        ctx.restore()
      }
      if (w < 15 || h < 14) continue
      let fontSize = Math.floor(Math.min(30, 9 + Math.min(w, h) * .145, h * .62))
      ctx.font = '700 ' + fontSize + 'px "Segoe UI", sans-serif'
      const tickerWidth = ctx.measureText(stock.ticker).width
      if (tickerWidth > w - 5) {
        fontSize = Math.floor(fontSize * (w - 5) / tickerWidth)
        if (fontSize < 10) continue
      }
      const extra = hasChange ? pct(stock.change) : usd(stock.cap)
      const small = Math.max(10, Math.round(fontSize * .61))
      ctx.font = '500 ' + small + 'px "Segoe UI", sans-serif'
      const detail = h >= fontSize + small + 9 && ctx.measureText(extra).width <= w - 5
      if (detail) {
        ctx.fillStyle = '#e7f1f5'
        ctx.fillText(extra, cx, cy + (fontSize + 4) / 2, w - 4)
      }
      ctx.fillStyle = '#f5fbff'
      ctx.font = '700 ' + fontSize + 'px "Segoe UI", sans-serif'
      ctx.fillText(stock.ticker, cx, cy - (detail ? small / 2 + 1 : 0), w - 4)
    }
  }
  ctx.globalAlpha = 1
}

export default function TreeMap({ scale, rows, selected, focused, onFocus, onHover, onPickGroup }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
  const [hit, setHit] = useState<Hit | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const chart = useMemo(() => layout(rows, width, height, scale), [rows, width, height, scale])
  const hovered = hit ? chart.byId.get(hit.id) : undefined
  const pinned = focused ? chart.byId.get(focused) : undefined

  useLayoutEffect(() => {
    const el = container.current!
    const resize = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = canvas.current
    if (!el || !width || !height) return
    const dpi = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.round(width * dpi), h = Math.round(height * dpi)
    if (el.width !== w || el.height !== h) {
      el.width = w
      el.height = h
    }
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpi, 0, 0, dpi, 0, 0)
    ctx.clearRect(0, 0, width, height)
    draw(ctx, chart, selected)
  }, [chart, width, height, selected])

  const pick = (e: MouseEvent<HTMLCanvasElement>): Hit | null => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left, y = e.clientY - rect.top
    const contains = (box: Rect) => x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1
    const tile = chart.sectors.find(contains)?.tiles.find(contains)
    return tile ? { x, y, id: tile.stock.id } : null
  }
  const hover = (next: Hit | null) => {
    if (hit?.id === next?.id) return
    setHit(next)
    onHover(next?.id ?? null)
  }
  const keyboard = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === 'Escape') return hover(null)
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const tile = hovered || pinned
      if (tile) onFocus(tile.stock.id)
      return
    }
    if (!e.key.startsWith('Arrow') || !chart.tiles.length) return
    e.preventDefault()
    const current = chart.tiles.findIndex(t => t === (hovered || pinned))
    const dir = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1
    const index = current < 0 ? 0 : (current + dir + chart.tiles.length) % chart.tiles.length
    const t = chart.tiles[index]
    hover({ id: t.stock.id, x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 })
  }
  const outline = (t: Tile, hover: boolean) => {
    const w = Math.max(t.x1 - t.x0, 6), h = Math.max(t.y1 - t.y0, 6)
    return <div aria-hidden="true" style={{
      position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
      left: (t.x0 + t.x1 - w) / 2, top: (t.y0 + t.y1 - h) / 2,
      width: w, height: h, border: '2px solid ' + (hover ? '#ffffff' : '#7bffe3'),
      boxShadow: 'inset 0 0 0 1px #0f2639, 0 0 0 1px #0f263977',
    }}/>
  }
  return <div ref={container} style={{
    position: 'relative', width: '100%', height: '100%', overflow: 'hidden',
    fontVariantNumeric: 'tabular-nums', userSelect: 'none',
  }}>
    <canvas ref={canvas} tabIndex={0}
      aria-label={`時価総額で面積を示すツリーマップ、${chart.tiles.length}銘柄。矢印キーで移動し、Enterで注目銘柄を変更。`}
      style={{ display: 'block', width: '100%', height: '100%', cursor: hovered ? 'pointer' : 'default' }}
      onPointerMove={e => { if (e.pointerType !== 'touch') hover(pick(e)) }}
      onPointerLeave={() => hover(null)} onBlur={() => hover(null)} onKeyDown={keyboard}
      onClick={e => { const tile = pick(e); if (tile) onFocus(tile.id) }}/>
    {chart.sectors.map(s => {
      if (!s.bar) return null
      const count = s.tiles.reduce((n, tile) => n + +selected.has(tile.stock.id), 0)
      const active = over === s.name
      const label = s.name + '　' + count.toLocaleString('ja-JP') + ' / ' + s.tiles.length.toLocaleString('ja-JP') + '銘柄'
      return <button type="button" key={s.name} title={label + '　クリックで選択'}
        aria-label={label + ' を選択'} onClick={() => onPickGroup(s.name)}
        onPointerEnter={() => setOver(s.name)} onPointerLeave={() => setOver(null)}
        style={{
          position: 'absolute', left: s.x0, top: s.y0, width: s.x1 - s.x0, height: s.bar - .5,
          minWidth: 0, minHeight: 0, padding: '0 5px', margin: 0, border: 0, borderRadius: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, cursor: 'pointer',
          background: active ? '#294256' : '#1c2a39', color: !count ? '#7c8da2' : active ? '#8bf6e1' : '#dfeaf4',
          textAlign: 'left', fontSize: s.bar*.55, fontWeight: 550, lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden',
        }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
        {s.x1 - s.x0 > 118 && <span style={{ color: count === s.tiles.length ? '#94a9bf' : '#72e8d3', fontSize: s.bar*.5 }}>
          {count === s.tiles.length ? count : count + '/' + s.tiles.length}
        </span>}
      </button>
    })}
    {pinned && pinned !== hovered && outline(pinned, false)}
    {hovered && outline(hovered, true)}
    {hovered && hit && <div role="status" style={{
      position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
      left: Math.max(2, Math.min(width - 223, hit.x + 237 < width ? hit.x + 13 : hit.x - 235)),
      top: Math.max(2, Math.min(height - 103, hit.y >= 113 ? hit.y - 109 : hit.y + 13)),
      width: 221, maxWidth: '99%', background: '#122030f7', border: '1px solid #42566c',
      borderRadius: 7, padding: '9px 11px', boxShadow: '0 5px 18px #0006',
      color: '#dce5ee', fontSize: 12, lineHeight: '19px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
        <strong>{hovered.stock.ticker}</strong>
        {chart.hasChange && <strong style={{ color: !hovered.stock.change ? '#c3d3e2' :
          hovered.stock.change > 0 ? '#58e0bf' : '#ff91a7' }}>{pct(hovered.stock.change)}</strong>}
      </div>
      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{hovered.stock.name}</div>
      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#a3b5c7' }}>
        {hovered.stock.group}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}>
        <span>時価総額</span><strong>{usd(hovered.stock.cap)}</strong>
      </div>
    </div>}
    {!chart.tiles.length && <div style={{
      position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#8fa2b6', fontSize: 12,
    }}>表示できる時価総額データがありません</div>}
  </div>
}
