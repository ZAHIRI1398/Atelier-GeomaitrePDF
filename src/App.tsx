import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  Eraser,
  FileUp,
  Grid3X3,
  Gauge,
  BookOpenText,
  CornerDownRight,
  Minus,
  MousePointer2,
  Pentagon,
  PenLine,
  Printer,
  RotateCcw,
  Ruler,
  CircleDot,
  SeparatorVertical,
  Square,
  Trash2,
  TriangleRight,
  Type,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  Rows3,
  ChevronDown,
  Palette,
} from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import Instruments from './Instruments'
import Compass from './Compass'
import type { CompassState } from './Compass'
import type { InstrumentKind, InstrumentsState } from './Instruments'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

type Tool = 'reader' | 'select' | 'line' | 'segment' | 'midpoint' | 'parallel' | 'perpendicular' | 'ruler' | 'compass' | 'setSquare' | 'protractor' | 'point' | 'text' | 'eraser' | 'polygon'

type PdfWord = { id: string; text: string; x: number; y: number; w: number; h: number; line: number }
type ReaderBox = { x1: number; y1: number; x2: number; y2: number }

type Shape =
  | { id: string; type: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; label: string }
  | { id: string; type: 'segment'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; label: string; ray?: boolean }
  | { id: string; type: 'circle'; cx: number; cy: number; r: number; color: string; width: number; label: string }
  | { id: string; type: 'triangle'; x: number; y: number; w: number; h: number; color: string; width: number; label: string }
  | { id: string; type: 'arc'; cx: number; cy: number; r: number; start: number; sweep: number; color: string; width: number; label: string }
  | { id: string; type: 'polygon'; points: Array<{ x: number; y: number }>; color: string; width: number; label: string; fill?: string }
  | { id: string; type: 'point'; x: number; y: number; color: string; label: string }
  | { id: string; type: 'text'; x: number; y: number; color: string; text: string; size: number }

const tools: Array<{ id: Tool; name: string; hint: string; icon: typeof MousePointer2 }> = [
  { id: 'reader', name: 'Lecture', hint: 'Lire un mot ou une phrase du PDF', icon: BookOpenText },
  { id: 'select', name: 'Sélection', hint: 'Déplacer et inspecter', icon: MousePointer2 },
  { id: 'line', name: 'Droite', hint: 'Construire une droite infinie', icon: Minus },
  { id: 'segment', name: 'Segment', hint: 'Tracer un segment entre deux points', icon: Minus },
  { id: 'midpoint', name: 'Milieu', hint: 'Trouver le milieu d\'un segment', icon: SeparatorVertical },
  { id: 'parallel', name: 'Parallèle', hint: 'Droite parallèle à une droite passant par un point', icon: Rows3 },
  { id: 'perpendicular', name: 'Perpendiculaire', hint: 'Droite perpendiculaire à une droite passant par un point', icon: CornerDownRight },
  { id: 'ruler', name: 'Latte', hint: 'Tracer une droite mesurée', icon: Ruler },
  { id: 'compass', name: 'Vrai compas', hint: 'Tracer un arc de cercle ou un cercle', icon: PenLine },
  { id: 'setSquare', name: 'Équerre', hint: 'Créer angle droit / triangle', icon: TriangleRight },
  { id: 'protractor', name: 'Rapporteur', hint: 'Mesurer et construire un angle', icon: Gauge },
  { id: 'point', name: 'Point', hint: 'Marquer un point', icon: CircleDot },
  { id: 'polygon', name: 'Polygone', hint: 'Relier des points pour tracer un polygone', icon: Pentagon },
  { id: 'text', name: 'Texte', hint: 'Annoter la figure', icon: Type },
  { id: 'eraser', name: 'Gomme', hint: 'Supprimer un objet', icon: Eraser },
]

const colors = ['#0f172a', '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#eab308', '#db2777', '#0891b2', '#78350f']
// Remplissage des polygones : 'auto' = couleur du contour en très pâle, 'none' = vide
const fillColors = ['#fde047', '#fdba74', '#fca5a5', '#f9a8d4', '#c4b5fd', '#93c5fd', '#67e8f9', '#86efac', '#d6d3d1']
const PROTRACTOR_CM = 6 // rayon du rapporteur (voir Instruments.tsx)
const A4 = { width: 840, height: 1188 }

function distance(x1: number, y1: number, x2: number, y2: number) {
  return Math.hypot(x2 - x1, y2 - y1)
}

function lineDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const a = px - x1
  const b = py - y1
  const c = x2 - x1
  const d = y2 - y1
  const dot = a * c + b * d
  const lenSq = c * c + d * d
  const param = lenSq !== 0 ? dot / lenSq : -1
  const xx = param < 0 ? x1 : param > 1 ? x2 : x1 + param * c
  const yy = param < 0 ? y1 : param > 1 ? y2 : y1 + param * d
  return distance(px, py, xx, yy)
}

function infiniteLineDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len === 0) return Infinity
  return Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len
}

function lineThroughPoint(point: { x: number; y: number }, angle: number, stage: { width: number; height: number }, color: string, width: number, label: string): Shape {
  const len = Math.hypot(stage.width, stage.height) * 1.2
  return {
    id: crypto.randomUUID(),
    type: 'line',
    x1: point.x - Math.cos(angle) * len,
    y1: point.y - Math.sin(angle) * len,
    x2: point.x + Math.cos(angle) * len,
    y2: point.y + Math.sin(angle) * len,
    color,
    width,
    label,
  }
}

function boxesIntersect(a: { x: number; y: number; w: number; h: number }, b: ReaderBox) {
  const minX = Math.min(b.x1, b.x2)
  const maxX = Math.max(b.x1, b.x2)
  const minY = Math.min(b.y1, b.y2)
  const maxY = Math.max(b.y1, b.y2)
  return a.x < maxX && a.x + a.w > minX && a.y < maxY && a.y + a.h > minY
}

function drawReaderHighlights(ctx: CanvasRenderingContext2D, words: PdfWord[], selectedIds: string[], box: ReaderBox | null) {
  ctx.save()
  for (const word of words) {
    if (!selectedIds.includes(word.id)) continue
    ctx.fillStyle = 'rgba(250, 204, 21, .38)'
    ctx.strokeStyle = 'rgba(234, 179, 8, .85)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.roundRect(word.x - 2, word.y - 2, word.w + 4, word.h + 4, 4)
    ctx.fill()
    ctx.stroke()
  }
  if (box) {
    const x = Math.min(box.x1, box.x2)
    const y = Math.min(box.y1, box.y2)
    const w = Math.abs(box.x2 - box.x1)
    const h = Math.abs(box.y2 - box.y1)
    ctx.fillStyle = 'rgba(59, 130, 246, .13)'
    ctx.strokeStyle = 'rgba(37, 99, 235, .9)'
    ctx.setLineDash([8, 6])
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 6)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()

}

type GridType = 'none' | 'cm' | 'small' | 'seyes' | 'dots' | 'rhombus' | 'iso'

const gridTypes: Array<{ id: GridType; name: string; hint: string }> = [
  { id: 'none', name: 'Aucun', hint: 'Feuille blanche' },
  { id: 'cm', name: 'Carreaux de 1 cm', hint: 'Quadrillage centimétrique' },
  { id: 'small', name: 'Petits carreaux', hint: 'Carreaux de 5 mm' },
  { id: 'seyes', name: 'Grands carreaux', hint: 'Seyès : 8 mm, lignes tous les 2 mm' },
  { id: 'dots', name: 'Points', hint: 'Un point tous les 1 cm' },
  { id: 'rhombus', name: 'Losanges', hint: 'Losanges de 1 cm de côté (angles de 60°)' },
  { id: 'iso', name: 'Triangles', hint: 'Triangles équilatéraux de 1 cm de côté' },
]

// Famille de droites parallèles de direction `angle`, espacées de `gap`,
// qui passent toutes par des points du réseau (même origine 0,0)
function drawLineFamily(ctx: CanvasRenderingContext2D, width: number, height: number, angle: number, gap: number) {
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  const nx = -dy
  const ny = dx
  const proj = [0, width * nx, height * ny, width * nx + height * ny]
  const lo = Math.floor(Math.min(...proj) / gap)
  const hi = Math.ceil(Math.max(...proj) / gap)
  const len = Math.hypot(width, height)
  ctx.beginPath()
  for (let k = lo; k <= hi; k++) {
    const cx = nx * k * gap
    const cy = ny * k * gap
    // point de la droite le plus proche du centre de la page, puis ± len
    const t = (width / 2 - cx) * dx + (height / 2 - cy) * dy
    const px = cx + dx * t
    const py = cy + dy * t
    ctx.moveTo(px - dx * len, py - dy * len)
    ctx.lineTo(px + dx * len, py + dy * len)
  }
  ctx.stroke()
}

function drawSquares(ctx: CanvasRenderingContext2D, width: number, height: number, gap: number) {
  ctx.beginPath()
  for (let x = 0; x <= width; x += gap) { ctx.moveTo(x, 0); ctx.lineTo(x, height) }
  for (let y = 0; y <= height; y += gap) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
  ctx.stroke()
}

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number, pxPerCm: number, type: GridType = 'cm') {
  if (type === 'none') return
  ctx.save()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(59,130,246,.16)'
  if (type === 'cm') {
    drawSquares(ctx, width, height, pxPerCm)
  } else if (type === 'small') {
    drawSquares(ctx, width, height, pxPerCm / 2)
  } else if (type === 'seyes') {
    // lignes fines tous les 2 mm, lignes et colonnes marquées tous les 8 mm
    const fine = pxPerCm * 0.2
    ctx.strokeStyle = 'rgba(147,112,219,.22)'
    ctx.beginPath()
    for (let y = 0; y <= height; y += fine) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
    ctx.stroke()
    ctx.strokeStyle = 'rgba(59,130,246,.32)'
    drawSquares(ctx, width, height, pxPerCm * 0.8)
  } else if (type === 'dots') {
    ctx.fillStyle = 'rgba(37,99,235,.45)'
    for (let x = 0; x <= width; x += pxPerCm) {
      for (let y = 0; y <= height; y += pxPerCm) {
        ctx.beginPath()
        ctx.arc(x, y, 1.8, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  } else {
    // réseau de triangles équilatéraux de côté 1 cm : droites espacées de a·√3/2
    const gap = pxPerCm * Math.sqrt(3) / 2
    ctx.strokeStyle = 'rgba(59,130,246,.3)'
    drawLineFamily(ctx, width, height, Math.PI / 3, gap)
    drawLineFamily(ctx, width, height, -Math.PI / 3, gap)
    if (type === 'iso') drawLineFamily(ctx, width, height, 0, gap)
  }
  ctx.restore()
}

function GridPreview({ type }: { type: GridType }) {
  const lines: string[] = []
  const dots: Array<[number, number]> = []
  if (type === 'cm' || type === 'small' || type === 'seyes') {
    const g = type === 'cm' ? 10 : type === 'small' ? 5 : 8
    for (let v = 0; v <= 40; v += g) lines.push(`M${v} 0V30`)
    for (let v = 0; v <= 30; v += g) lines.push(`M0 ${v}H40`)
    if (type === 'seyes') for (let v = 2; v <= 30; v += 2) if (v % 8) lines.push(`M0 ${v}H40`)
  } else if (type === 'dots') {
    for (let x = 5; x <= 40; x += 10) for (let y = 5; y <= 30; y += 10) dots.push([x, y])
  } else if (type === 'rhombus' || type === 'iso') {
    const h = 8.66
    for (let k = -6; k <= 8; k++) {
      lines.push(`M${k * 10} 30L${k * 10 + 17.32} 0`)
      lines.push(`M${k * 10} 0L${k * 10 + 17.32} 30`)
    }
    if (type === 'iso') for (let y = 0; y <= 30; y += h) lines.push(`M0 ${y}H40`)
  }
  return (
    <svg viewBox="0 0 40 30" className="h-9 w-12 shrink-0 rounded-md border border-slate-300 bg-white" aria-hidden="true">
      <path d={lines.join('')} stroke={type === 'seyes' ? '#8b7bd8' : '#60a5fa'} strokeWidth="0.8" fill="none" />
      {dots.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="#2563eb" />)}
    </svg>
  )
}

function drawCompassInstrument(ctx: CanvasRenderingContext2D, center: { x: number; y: number }, pencil: { x: number; y: number }, pxPerCm: number) {
  const radius = distance(center.x, center.y, pencil.x, pencil.y)
  if (radius < 8) return
  const angle = Math.atan2(pencil.y - center.y, pencil.x - center.x)
  const hingeDistance = Math.max(78, Math.min(190, radius * 0.55))
  const hinge = {
    x: center.x + Math.cos(angle - Math.PI / 2) * hingeDistance,
    y: center.y + Math.sin(angle - Math.PI / 2) * hingeDistance,
  }
  const handleTop = {
    x: hinge.x + Math.cos(angle - Math.PI / 2) * 34,
    y: hinge.y + Math.sin(angle - Math.PI / 2) * 34,
  }

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = 'rgba(15, 23, 42, .20)'
  ctx.shadowBlur = 8
  ctx.strokeStyle = '#64748b'
  ctx.lineWidth = 11
  ctx.beginPath()
  ctx.moveTo(hinge.x, hinge.y)
  ctx.lineTo(center.x, center.y)
  ctx.moveTo(hinge.x, hinge.y)
  ctx.lineTo(pencil.x, pencil.y)
  ctx.stroke()

  ctx.shadowBlur = 0
  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(hinge.x, hinge.y)
  ctx.lineTo(center.x, center.y)
  ctx.moveTo(hinge.x, hinge.y)
  ctx.lineTo(pencil.x, pencil.y)
  ctx.stroke()

  ctx.strokeStyle = '#475569'
  ctx.lineWidth = 2
  ctx.setLineDash([8, 7])
  ctx.beginPath()
  ctx.moveTo(center.x, center.y)
  ctx.lineTo(pencil.x, pencil.y)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.arc(hinge.x, hinge.y, 13, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#fbbf24'
  ctx.beginPath()
  ctx.arc(hinge.x, hinge.y, 6, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 8
  ctx.beginPath()
  ctx.moveTo(hinge.x, hinge.y)
  ctx.lineTo(handleTop.x, handleTop.y)
  ctx.stroke()
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.roundRect(handleTop.x - 13, handleTop.y - 6, 26, 12, 6)
  ctx.fill()

  ctx.fillStyle = '#111827'
  ctx.beginPath()
  ctx.moveTo(center.x, center.y)
  ctx.lineTo(center.x - Math.cos(angle) * 10 + Math.cos(angle - Math.PI / 2) * 4, center.y - Math.sin(angle) * 10 + Math.sin(angle - Math.PI / 2) * 4)
  ctx.lineTo(center.x - Math.cos(angle) * 10 - Math.cos(angle - Math.PI / 2) * 4, center.y - Math.sin(angle) * 10 - Math.sin(angle - Math.PI / 2) * 4)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = '#2563eb'
  ctx.beginPath()
  ctx.arc(pencil.x, pencil.y, 6, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#2563eb'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, angle - 0.35, angle + 0.35)
  ctx.stroke()

  ctx.font = '700 15px Inter, system-ui'
  ctx.fillStyle = '#0f172a'
  ctx.fillText(`ouverture ${(radius / pxPerCm).toFixed(1)} cm`, (center.x + pencil.x) / 2 + 10, (center.y + pencil.y) / 2 - 12)
  ctx.restore()
}

function drawRulerInstrument(ctx: CanvasRenderingContext2D, start: { x: number; y: number }, end: { x: number; y: number }, pxPerCm: number) {
  const length = Math.max(distance(start.x, start.y, end.x, end.y), pxPerCm)
  const angle = Math.atan2(end.y - start.y, end.x - start.x)
  const height = 46
  ctx.save()
  ctx.translate(start.x, start.y)
  ctx.rotate(angle)
  ctx.shadowColor = 'rgba(15, 23, 42, .18)'
  ctx.shadowBlur = 10
  ctx.fillStyle = 'rgba(251, 191, 36, .30)'
  ctx.strokeStyle = 'rgba(180, 83, 9, .85)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(0, -height / 2, length, height, 8)
  ctx.fill()
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.strokeStyle = '#92400e'
  ctx.fillStyle = '#78350f'
  ctx.font = '700 12px Inter, system-ui'
  const totalCm = Math.floor(length / pxPerCm)
  for (let cm = 0; cm <= totalCm; cm += 1) {
    const x = cm * pxPerCm
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x, -height / 2)
    ctx.lineTo(x, -4)
    ctx.stroke()
    ctx.fillText(String(cm), x + 3, 16)
    for (let mm = 1; mm < 10; mm += 1) {
      const tickX = x + (mm * pxPerCm) / 10
      if (tickX > length) break
      const tick = mm === 5 ? 16 : 10
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(tickX, -height / 2)
      ctx.lineTo(tickX, -height / 2 + tick)
      ctx.stroke()
    }
  }
  ctx.fillStyle = '#78350f'
  ctx.font = '800 14px Inter, system-ui'
  ctx.fillText(`${(length / pxPerCm).toFixed(1)} cm`, Math.max(10, length / 2 - 28), -10)
  ctx.restore()
}

function ColorPickers({ stroke, onStroke, fill, onFill }: { stroke: string; onStroke: (c: string) => void; fill?: string; onFill?: (f: string) => void }) {
  const swatch = (active: boolean) => `h-6 w-6 shrink-0 rounded-full border-2 shadow-sm ${active ? 'border-slate-900 ring-2 ring-blue-400' : 'border-white'}`
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="inline-flex items-center gap-1" role="group" aria-label="Couleur du contour">
        <span className="font-bold text-slate-700">Contour</span>
        {colors.map((c) => <button key={c} onClick={() => onStroke(c)} className={swatch(stroke === c)} style={{ background: c }} aria-label={`Contour ${c}`} aria-pressed={stroke === c} />)}
      </span>
      {fill !== undefined && onFill && (
        <span className="inline-flex items-center gap-1" role="group" aria-label="Couleur de remplissage">
          <span className="font-bold text-slate-700">Remplissage</span>
          <button onClick={() => onFill('none')} className={`${swatch(fill === 'none')} bg-white`} title="Sans remplissage" aria-label="Sans remplissage" aria-pressed={fill === 'none'}
            style={{ backgroundImage: 'linear-gradient(135deg, transparent 45%, #dc2626 45%, #dc2626 55%, transparent 55%)' }} />
          <button onClick={() => onFill('auto')} className={swatch(fill === 'auto')} title="Comme le contour, très pâle" aria-label="Comme le contour" aria-pressed={fill === 'auto'}
            style={{ background: stroke, opacity: 0.35 }} />
          {fillColors.map((c) => <button key={c} onClick={() => onFill(c)} className={swatch(fill === c)} style={{ background: c }} aria-label={`Remplissage ${c}`} aria-pressed={fill === c} />)}
        </span>
      )}
    </span>
  )
}

// Rayon des points (sommets, extrémités, centres) : petit pour rester précis
const POINT_R = 2.5

function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, selected = false) {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = shape.color
  ctx.fillStyle = shape.color
  if (selected) {
    ctx.shadowColor = '#fbbf24'
    ctx.shadowBlur = 8
  }

  if (shape.type === 'line') {
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.moveTo(shape.x1, shape.y1)
    ctx.lineTo(shape.x2, shape.y2)
    ctx.stroke()
    const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1)
    const midX = (shape.x1 + shape.x2) / 2
    const midY = (shape.y1 + shape.y2) / 2
    ctx.translate(midX, midY)
    ctx.rotate(angle)
    ctx.beginPath()
    ctx.moveTo(shape.x2 - midX - 12, shape.y2 - midY - 5)
    ctx.lineTo(shape.x2 - midX, shape.y2 - midY)
    ctx.lineTo(shape.x2 - midX - 12, shape.y2 - midY + 5)
    ctx.stroke()
  }

  if (shape.type === 'segment') {
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.moveTo(shape.x1, shape.y1)
    ctx.lineTo(shape.x2, shape.y2)
    ctx.stroke()
    // Draw endpoints
    ctx.beginPath()
    ctx.arc(shape.x1, shape.y1, POINT_R, 0, Math.PI * 2)
    if (!shape.ray) {
      ctx.moveTo(shape.x2 + POINT_R, shape.y2)
      ctx.arc(shape.x2, shape.y2, POINT_R, 0, Math.PI * 2)
    }
    ctx.fill()
  }

  if (shape.type === 'circle') {
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.arc(shape.cx, shape.cy, Math.abs(shape.r), 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([6, 8])
    ctx.beginPath()
    ctx.moveTo(shape.cx, shape.cy)
    ctx.lineTo(shape.cx + shape.r, shape.cy)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.arc(shape.cx, shape.cy, POINT_R, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = '600 16px Inter, system-ui'
    ctx.fillText(shape.label, shape.cx + shape.r / 2 + 8, shape.cy - 8)
  }

  if (shape.type === 'triangle') {
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.moveTo(shape.x, shape.y)
    ctx.lineTo(shape.x + shape.w, shape.y)
    ctx.lineTo(shape.x, shape.y + shape.h)
    ctx.closePath()
    ctx.globalAlpha = 0.14
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.stroke()
    const marker = Math.min(24, Math.abs(shape.w) / 4, Math.abs(shape.h) / 4)
    ctx.beginPath()
    ctx.moveTo(shape.x + Math.sign(shape.w) * marker, shape.y)
    ctx.lineTo(shape.x + Math.sign(shape.w) * marker, shape.y + Math.sign(shape.h) * marker)
    ctx.lineTo(shape.x, shape.y + Math.sign(shape.h) * marker)
    ctx.stroke()
    ctx.font = '600 16px Inter, system-ui'
    ctx.fillText(shape.label, shape.x + 12, shape.y + Math.sign(shape.h) * 38)
  }

  if (shape.type === 'arc') {
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.arc(shape.cx, shape.cy, shape.r, shape.start, shape.start + shape.sweep, shape.sweep < 0)
    ctx.stroke()
    if (shape.label) {
      const mid = shape.start + shape.sweep / 2
      ctx.font = '700 18px Inter, system-ui'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(shape.label, shape.cx + Math.cos(mid) * (shape.r + 24), shape.cy + Math.sin(mid) * (shape.r + 24))
    }
  }

  if (shape.type === 'polygon') {
    if (shape.points.length < 3) return
    ctx.lineWidth = shape.width
    ctx.beginPath()
    ctx.moveTo(shape.points[0].x, shape.points[0].y)
    for (let i = 1; i < shape.points.length; i++) {
      ctx.lineTo(shape.points[i].x, shape.points[i].y)
    }
    ctx.closePath()
    if (shape.fill !== 'none') {
      const custom = shape.fill && shape.fill !== 'auto'
      ctx.fillStyle = custom ? shape.fill! : shape.color
      ctx.globalAlpha = custom ? 0.6 : 0.14
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.fillStyle = shape.color
    }
    ctx.stroke()
    ctx.beginPath()
    shape.points.forEach((p) => {
      ctx.moveTo(p.x + POINT_R, p.y)
      ctx.arc(p.x, p.y, POINT_R, 0, Math.PI * 2)
    })
    ctx.fill()
  }

  if (shape.type === 'point') {
    ctx.beginPath()
    ctx.arc(shape.x, shape.y, POINT_R, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = '700 20px Inter, system-ui'
    ctx.fillText(shape.label, shape.x + 7, shape.y - 7)
  }

  if (shape.type === 'text') {
    ctx.font = `700 ${shape.size}px Inter, system-ui`
    ctx.fillText(shape.text, shape.x, shape.y)
  }
  ctx.restore()
}

function hitTest(shape: Shape, x: number, y: number, inside = false) {
  if (shape.type === 'line') return lineDistance(x, y, shape.x1, shape.y1, shape.x2, shape.y2) < 12
  if (shape.type === 'segment') return lineDistance(x, y, shape.x1, shape.y1, shape.x2, shape.y2) < 12
  if (shape.type === 'circle') return Math.abs(distance(x, y, shape.cx, shape.cy) - Math.abs(shape.r)) < 12 || distance(x, y, shape.cx, shape.cy) < 10
  if (shape.type === 'triangle') {
    const minX = Math.min(shape.x, shape.x + shape.w)
    const maxX = Math.max(shape.x, shape.x + shape.w)
    const minY = Math.min(shape.y, shape.y + shape.h)
    const maxY = Math.max(shape.y, shape.y + shape.h)
    return x >= minX - 8 && x <= maxX + 8 && y >= minY - 8 && y <= maxY + 8
  }
  if (shape.type === 'arc') {
    const full = Math.PI * 2
    const from = shape.sweep < 0 ? shape.start + shape.sweep : shape.start
    const d = (((Math.atan2(y - shape.cy, x - shape.cx) - from) % full) + full) % full
    return Math.abs(distance(x, y, shape.cx, shape.cy) - shape.r) < 12 && d <= Math.abs(shape.sweep)
  }
  if (shape.type === 'polygon') {
    for (let i = 0; i < shape.points.length; i++) {
      const p1 = shape.points[i]
      const p2 = shape.points[(i + 1) % shape.points.length]
      if (lineDistance(x, y, p1.x, p1.y, p2.x, p2.y) < 12) return true
    }
    // Sélection : un clic à l'intérieur d'un polygone rempli le choisit aussi (pas pour la gomme)
    if (inside && shape.fill !== 'none') {
      let hit = false
      for (let i = 0, j = shape.points.length - 1; i < shape.points.length; j = i++) {
        const a = shape.points[i], b = shape.points[j]
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit
      }
      return hit
    }
    return false
  }
  if (shape.type === 'point') return distance(x, y, shape.x, shape.y) < 16
  if (shape.type === 'text') return x >= shape.x && x <= shape.x + shape.text.length * shape.size * 0.65 && y <= shape.y && y >= shape.y - shape.size
  return false
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const textInputRef = useRef<HTMLInputElement>(null)
  const [tool, setTool] = useState<Tool>('ruler')
  const [shapes, setShapes] = useState<Shape[]>([])
  const [preview, setPreview] = useState<Shape | null>(null)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null)
  const [compassPointer, setCompassPointer] = useState<{ x: number; y: number } | null>(null)
  const [toolPointer, setToolPointer] = useState<{ x: number; y: number } | null>(null)
  const [constructionBaseId, setConstructionBaseId] = useState<string | null>(null)
  const [pdfWords, setPdfWords] = useState<PdfWord[]>([])
  const [selectedWordIds, setSelectedWordIds] = useState<string[]>([])
  const [readerText, setReaderText] = useState('')
  const [readerBox, setReaderBox] = useState<ReaderBox | null>(null)
  const [readerStart, setReaderStart] = useState<{ x: number; y: number } | null>(null)
  const [readerMode, setReaderMode] = useState<'mot' | 'phrase'>('mot')
  const [readerRate, setReaderRate] = useState(0.85)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null)
  const [bg, setBg] = useState<string>('')
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [stage, setStage] = useState(A4)
  const [color, setColor] = useState('#2563eb')
  const [strokeWidth, setStrokeWidth] = useState(3)
  const [pxPerCm, setPxPerCm] = useState(38)
  const [compassOpeningCm, setCompassOpeningCm] = useState(3)
  const [useFixedCompass, setUseFixedCompass] = useState(false)
  const [protractorAngle, setProtractorAngle] = useState(60)
  const [zeroSide, setZeroSide] = useState<'right' | 'left'>('right')
  const [compassMode, setCompassMode] = useState<'arc' | 'circle'>('arc')
  const [compass, setCompass] = useState<CompassState | null>(null)
  const [instruments, setInstruments] = useState<InstrumentsState>({})
  const scrollRef = useRef<HTMLDivElement>(null)
  const [namePoints, setNamePoints] = useState(false)
  const [gridType, setGridType] = useState<GridType>('cm')
  const [zoom, setZoom] = useState(0.82)
  const [message, setMessage] = useState('Importez un PDF ou commencez sur une feuille blanche A4.')
  const [polygonPoints, setPolygonPoints] = useState<Array<{ x: number; y: number }>>([])
  const [polygonFill, setPolygonFill] = useState('auto')
  const selectedShape = shapes.find((shape) => shape.id === selectedId) ?? null
  const recolor = (change: { color?: string; fill?: string }) => {
    if (!selectedId) return
    setShapes((items) => items.map((shape) => {
      if (shape.id !== selectedId) return shape
      const next = { ...shape } as Shape
      if (change.color && 'color' in next) next.color = change.color
      if (change.fill && next.type === 'polygon') next.fill = change.fill
      return next
    }))
  }
  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number } | null>(null)
  const [textDraft, setTextDraft] = useState('')
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const navRef = useRef<HTMLElement>(null)

  const pointLabel = useMemo(() => String.fromCharCode(65 + shapes.filter((s) => s.type === 'point' && s.label).length), [shapes])

  const getPos = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * stage.width,
      y: ((event.clientY - rect.top) / rect.height) * stage.height,
    }
  }

  // Accroche aux points et aux extrémités de segments proches
  const snap = (p: { x: number; y: number }) => {
    let best = { x: p.x, y: p.y }
    let min = 12 / zoom
    const test = (x: number, y: number) => {
      const d = distance(p.x, p.y, x, y)
      if (d < min) { min = d; best = { x, y } }
    }
    shapes.forEach((shape) => {
      if (shape.type === 'point') test(shape.x, shape.y)
      if (shape.type === 'segment') {
        test(shape.x1, shape.y1)
        if (!shape.ray) test(shape.x2, shape.y2)
      }
      if (shape.type === 'polygon') shape.points.forEach((q) => test(q.x, q.y))
    })
    return best
  }

  // Rayon du rapporteur : degrés depuis la droite, quel que soit le côté du 0°
  const rayDeg = zeroSide === 'right' ? protractorAngle : 180 - protractorAngle

  const traceAngle = (what: 'ray' | 'mark' | 'text' | 'all') => {
    const p = instruments.protractor
    if (!p) return
    const rad = Math.PI / 180
    const base = (p.rot - (zeroSide === 'right' ? 0 : 180)) * rad
    const ray = (p.rot - rayDeg) * rad
    const len = (PROTRACTOR_CM + 1) * pxPerCm
    const side = (a: number): Shape => ({ id: crypto.randomUUID(), type: 'segment', x1: p.x, y1: p.y, x2: p.x + Math.cos(a) * len, y2: p.y + Math.sin(a) * len, color, width: strokeWidth, label: '', ray: true })
    const added: Shape[] = []
    if (what === 'all') added.push(side(base))
    if (what === 'all' || what === 'ray') added.push(side(ray))
    if (what !== 'ray' && protractorAngle > 0) {
      added.push({ id: crypto.randomUUID(), type: 'arc', cx: p.x, cy: p.y, r: pxPerCm * 1.3, start: base, sweep: protractorAngle * rad * (zeroSide === 'right' ? -1 : 1), color, width: strokeWidth, label: what === 'mark' ? '' : `${protractorAngle}°` })
    }
    setShapes((items) => [...items, ...added])
    setMessage(`Angle de ${protractorAngle}° : tracé ajouté.`)
  }

  const traceArc = (start: number, sweep: number, done: boolean) => {
    if (!compass) return
    const r = compassOpeningCm * pxPerCm
    const arc: Shape = { id: crypto.randomUUID(), type: 'arc', cx: compass.x, cy: compass.y, r, start, sweep, color, width: strokeWidth, label: '' }
    setPreview(done ? null : arc)
    if (done && Math.abs(sweep) * r > 3) setShapes((items) => [...items, arc])
  }

  const makeShape = useCallback(
    (start: { x: number; y: number }, end: { x: number; y: number }): Shape | null => {
      const id = crypto.randomUUID()
      switch (tool) {
        case 'ruler':
        case 'line':
        case 'segment': {
          const cm = distance(start.x, start.y, end.x, end.y) / pxPerCm
          if (tool === 'ruler') {
            return { id, type: 'segment', x1: start.x, y1: start.y, x2: end.x, y2: end.y, color, width: strokeWidth, label: `${cm.toFixed(1)} cm` }
          }
          if (tool === 'line') {
            const angle = Math.atan2(end.y - start.y, end.x - start.x)
            return lineThroughPoint(start, angle, stage, color, strokeWidth, '')
          }
          if (tool === 'segment') {
            return { id, type: 'segment', x1: start.x, y1: start.y, x2: end.x, y2: end.y, color, width: strokeWidth, label: '' }
          }
          return { id, type: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y, color, width: strokeWidth, label: '' }
        }
        case 'compass': {
          const measuredRadius = distance(start.x, start.y, end.x, end.y)
          const r = useFixedCompass ? compassOpeningCm * pxPerCm : measuredRadius
          return { id, type: 'circle', cx: start.x, cy: start.y, r, color, width: strokeWidth, label: `r = ${(r / pxPerCm).toFixed(1)} cm` }
        }
        case 'setSquare': {
          return { id, type: 'triangle', x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y, color, width: strokeWidth, label: '90°' }
        }
        default:
          return null
      }
    },
    [color, compassOpeningCm, pxPerCm, stage, strokeWidth, tool, useFixedCompass],
  )

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    // Résolution adaptée au zoom (traits nets quand la page est agrandie)
    const res = Math.min(3, Math.max(1, zoom * (window.devicePixelRatio || 1)))
    canvas.width = Math.round(stage.width * res)
    canvas.height = Math.round(stage.height * res)
    ctx.setTransform(res, 0, 0, res, 0, 0)
    ctx.clearRect(0, 0, stage.width, stage.height)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, stage.width, stage.height)

    const paintAll = () => {
      drawGrid(ctx, stage.width, stage.height, pxPerCm, gridType)
      drawReaderHighlights(ctx, pdfWords, selectedWordIds, readerBox)
      shapes.forEach((shape) => drawShape(ctx, shape, shape.id === selectedId))
      if (preview) drawShape(ctx, preview)
      if ((tool === 'parallel' || tool === 'perpendicular') && constructionBaseId) {
        const base = shapes.find((shape) => shape.id === constructionBaseId && (shape.type === 'line' || shape.type === 'segment'))
        if (base) drawShape(ctx, base, true)
      }
      if (tool === 'ruler' && dragStart && toolPointer) drawRulerInstrument(ctx, dragStart, toolPointer, pxPerCm)
      if (tool === 'compass' && dragStart && preview?.type === 'circle') {
        const pointer = compassPointer ?? { x: dragStart.x + preview.r, y: dragStart.y }
        const currentAngle = Math.atan2(pointer.y - dragStart.y, pointer.x - dragStart.x)
        const pencil = { x: dragStart.x + Math.cos(currentAngle) * preview.r, y: dragStart.y + Math.sin(currentAngle) * preview.r }
        drawCompassInstrument(ctx, dragStart, pencil, pxPerCm)
      }
      if (tool === 'polygon' && polygonPoints.length > 0) {
        ctx.save()
        ctx.strokeStyle = color
        ctx.fillStyle = color
        ctx.lineWidth = strokeWidth
        ctx.beginPath()
        ctx.moveTo(polygonPoints[0].x, polygonPoints[0].y)
        for (let i = 1; i < polygonPoints.length; i++) {
          ctx.lineTo(polygonPoints[i].x, polygonPoints[i].y)
        }
        ctx.stroke()
        ctx.beginPath()
        polygonPoints.forEach((p) => {
          ctx.moveTo(p.x + POINT_R, p.y)
          ctx.arc(p.x, p.y, POINT_R, 0, Math.PI * 2)
        })
        ctx.fill()
        ctx.restore()
      }
    }

    if (bg) {
      const image = new Image()
      image.onload = () => {
        try {
          ctx.drawImage(image, 0, 0, stage.width, stage.height)
          paintAll()
        } catch (err: any) {
          console.error('Render error (onload):', err)
          setMessage(`Erreur d'affichage : ${err?.message ?? String(err)}`)
        }
      }
      image.onerror = () => {
        try {
          paintAll()
        } catch (err: any) {
          console.error('Render error (onerror):', err)
          setMessage(`Erreur d'affichage : ${err?.message ?? String(err)}`)
        }
      }
      image.src = bg
    } else {
      try {
        paintAll()
      } catch (err: any) {
        console.error('Render error:', err)
        setMessage(`Erreur d'affichage : ${err?.message ?? String(err)}`)
      }
    }
  }, [bg, color, compassPointer, constructionBaseId, dragStart, pdfWords, polygonPoints, preview, pxPerCm, readerBox, selectedId, selectedWordIds, shapes, gridType, stage, strokeWidth, tool, toolPointer, zoom])

  useEffect(() => {
    redraw()
  }, [redraw])

  useEffect(() => {
    if (pendingTextPos) textInputRef.current?.focus()
  }, [pendingTextPos])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return
      if (tool !== 'ruler' && tool !== 'setSquare' && tool !== 'protractor') return
      const left = e.key === 'ArrowLeft' || e.key === 'q' || e.key === 'Q'
      const right = e.key === 'ArrowRight' || e.key === 'e' || e.key === 'E'
      if (!left && !right) return
      e.preventDefault()
      const step = (e.shiftKey ? 15 : 1) * (left ? -1 : 1)
      setInstruments((items) => {
        const current = items[tool]
        return current ? { ...items, [tool]: { ...current, rot: current.rot + step } } : items
      })
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [tool])

  // Page à la largeur de l'écran (au départ et à chaque nouveau PDF)
  const fitWidth = useCallback(() => {
    const box = scrollRef.current
    if (!box) return
    setZoom(Math.max(0.35, Math.min(2.5, +((box.clientWidth - 40) / stage.width).toFixed(2))))
  }, [stage.width])

  useEffect(() => {
    fitWidth()
    window.addEventListener('resize', fitWidth)
    return () => window.removeEventListener('resize', fitWidth)
  }, [fitWidth])

  // Fermer les menus en cliquant ailleurs ou avec Échap
  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: PointerEvent) => { if (!navRef.current?.contains(e.target as Node)) setOpenMenu(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenu(null) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [openMenu])

  // Pose l'instrument au milieu de la partie visible de la page
  const showInstrument = (kind: InstrumentKind) => {
    const canvas = canvasRef.current
    const box = scrollRef.current
    let center = { x: stage.width / 2, y: stage.height / 3 }
    if (canvas && box) {
      const c = canvas.getBoundingClientRect()
      const v = box.getBoundingClientRect()
      const top = Math.max(c.top, v.top, 0)
      const bottom = Math.min(c.bottom, v.bottom, window.innerHeight)
      const left = Math.max(c.left, v.left)
      const right = Math.min(c.right, v.right)
      center = {
        x: (((left + right) / 2 - c.left) / c.width) * stage.width,
        y: ((bottom > top ? (top + bottom) / 2 : c.top + c.height / 3) - c.top) / c.height * stage.height,
      }
    }
    // L'origine n'est pas au milieu de l'instrument (bord gradué, angle droit, centre)
    const shift = { ruler: { x: 0, y: -3 }, setSquare: { x: -6, y: 3.5 }, protractor: { x: 0, y: 3 } }[kind]
    const x = Math.min(stage.width, Math.max(0, center.x + shift.x * pxPerCm))
    const y = Math.min(stage.height, Math.max(0, center.y + shift.y * pxPerCm))
    setInstruments((items) => (items[kind] ? items : { ...items, [kind]: { x, y, rot: 0 } }))
  }

  const hideInstrument = (kind: InstrumentKind) => {
    setInstruments((items) => ({ ...items, [kind]: undefined }))
    setTool((current) => (current === kind ? 'select' : current))
  }

  const chooseTool = (next: Tool) => {
    setTool(next)
    if (next === 'ruler' || next === 'setSquare' || next === 'protractor') showInstrument(next)
  }

  const renderPage = useCallback(async (pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number) => {
    const pdfPage = await pdf.getPage(pageNumber)
    const viewport = pdfPage.getViewport({ scale: 1.45 })
    const offscreen = document.createElement('canvas')
    offscreen.width = viewport.width
    offscreen.height = viewport.height
    const context = offscreen.getContext('2d')!
    await pdfPage.render({ canvas: offscreen, canvasContext: context, viewport }).promise
    const textContent = await pdfPage.getTextContent()
    const words: PdfWord[] = []
    let previousY = Number.NaN
    let line = 0
    textContent.items.forEach((item, index) => {
      if (!('str' in item) || !item.str.trim()) return
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform)
      const fullText = item.str.trim()
      const itemWidth = Math.max(10, item.width * viewport.scale)
      const itemHeight = Math.max(12, Math.abs(tx[3]) || 16)
      const y = tx[5] - itemHeight
      if (Number.isNaN(previousY) || Math.abs(y - previousY) > itemHeight * 0.75) {
        line += 1
        previousY = y
      }
      const parts = fullText.split(/\s+/).filter(Boolean)
      const totalChars = parts.reduce((sum, part) => sum + part.length, 0) || 1
      let x = tx[4]
      parts.forEach((part, partIndex) => {
        const w = Math.max(8, itemWidth * (part.length / totalChars))
        words.push({ id: `${pageNumber}-${index}-${partIndex}`, text: part, x, y, w, h: itemHeight + 4, line })
        x += w + itemWidth * 0.04
      })
    })
    setPdfWords(words)
    setSelectedWordIds([])
    setReaderText('')
    setReaderBox(null)
    setStage({ width: Math.round(viewport.width), height: Math.round(viewport.height) })
    setBg(offscreen.toDataURL('image/png'))
    setMessage(`PDF chargé — page ${pageNumber}/${pdf.numPages}. Utilisez les instruments pour construire la figure.`)
  }, [])

  const openPdf = async (file: File) => {
    try {
      const data = await file.arrayBuffer()
      const loaded = await pdfjsLib.getDocument({ data }).promise
      setDoc(loaded)
      setPages(loaded.numPages)
      setPage(1)
      setShapes([])
      await renderPage(loaded, 1)
    } catch {
      setMessage('Impossible de lire ce PDF. Essayez un autre fichier.')
    }
  }

  const changePage = async (next: number) => {
    if (!doc) return
    const valid = Math.min(Math.max(next, 1), pages)
    setPage(valid)
    setShapes([])
    setSelectedId(null)
    await renderPage(doc, valid)
  }

  const makeRelatedLine = (base: Extract<Shape, { type: 'line' } | { type: 'segment' }>, point: { x: number; y: number }, relation: 'parallel' | 'perpendicular') => {
    const baseAngle = Math.atan2(base.y2 - base.y1, base.x2 - base.x1)
    const angle = relation === 'parallel' ? baseAngle : baseAngle + Math.PI / 2
    return lineThroughPoint(point, angle, stage, color, strokeWidth, '')
  }

  const speak = (text = readerText) => {
    const clean = text.trim()
    if (!clean) {
      setMessage('Sélectionnez d’abord un mot ou une phrase à lire.')
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(clean)
    utterance.lang = 'fr-FR'
    utterance.rate = readerRate
    utterance.pitch = 1
    utterance.onend = () => setIsSpeaking(false)
    utterance.onerror = () => setIsSpeaking(false)
    setIsSpeaking(true)
    window.speechSynthesis.speak(utterance)
  }

  const stopSpeaking = () => {
    window.speechSynthesis.cancel()
    setIsSpeaking(false)
  }

  const chooseReaderWords = (pos: { x: number; y: number }) => {
    const word = pdfWords.find((item) => pos.x >= item.x - 4 && pos.x <= item.x + item.w + 4 && pos.y >= item.y - 4 && pos.y <= item.y + item.h + 4)
    if (!word) {
      const textShape = [...shapes].reverse().find((shape): shape is Extract<Shape, { type: 'text' }> => shape.type === 'text' && pos.x >= shape.x && pos.x <= shape.x + shape.text.length * shape.size * 0.65 && pos.y <= shape.y && pos.y >= shape.y - shape.size)
      if (textShape) {
        setSelectedWordIds([])
        setReaderText(textShape.text)
        setMessage(`Texte sélectionné : “${textShape.text}”.`)
        speak(textShape.text)
        return
      }
      setSelectedWordIds([])
      setReaderText('')
      setMessage('Aucun mot détecté ici. Essayez de cliquer au centre du mot ou sélectionnez une zone.')
      return
    }
    const chosen = readerMode === 'mot' ? [word] : pdfWords.filter((item) => item.line === word.line).sort((a, b) => a.x - b.x)
    const text = chosen.map((item) => item.text).join(' ')
    setSelectedWordIds(chosen.map((item) => item.id))
    setReaderText(text)
    setMessage(readerMode === 'mot' ? `Mot sélectionné : “${text}”.` : `Phrase/ligne sélectionnée : “${text}”.`)
    speak(text)
  }

  const chooseReaderBox = (box: ReaderBox) => {
    const chosen = pdfWords.filter((word) => boxesIntersect(word, box)).sort((a, b) => a.line === b.line ? a.x - b.x : a.line - b.line)
    let text = chosen.map((word) => word.text).join(' ')
    if (!text) {
      const texts = [...shapes].reverse().filter((shape): shape is Extract<Shape, { type: 'text' }> => shape.type === 'text' && boxesIntersect({ x: shape.x, y: shape.y - shape.size, w: shape.text.length * shape.size * 0.65, h: shape.size }, box))
      text = texts.map((shape) => shape.text).join(' ')
    }
    setSelectedWordIds(chosen.map((word) => word.id))
    setReaderText(text)
    if (text) {
      setMessage(`Sélection lue : “${text}”.`)
      speak(text)
    } else {
      setMessage('Aucun texte trouvé dans cette zone. Le PDF est peut-être scanné comme une image.')
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getPos(event)
    // Le tracé continue même si le pointeur passe au-dessus d'un instrument
    event.currentTarget.setPointerCapture(event.pointerId)
    if (tool === 'reader') {
      setReaderStart(pos)
      setReaderBox({ x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y })
      return
    }
    if (tool === 'parallel' || tool === 'perpendicular') {
      if (!constructionBaseId) {
        const base = [...shapes]
          .reverse()
          .find((shape): shape is Extract<Shape, { type: 'line' } | { type: 'segment' }> =>
            (shape.type === 'line' && infiniteLineDistance(pos.x, pos.y, shape.x1, shape.y1, shape.x2, shape.y2) < 16) ||
            (shape.type === 'segment' && lineDistance(pos.x, pos.y, shape.x1, shape.y1, shape.x2, shape.y2) < 12),
          )
        if (base) {
          setConstructionBaseId(base.id)
          setSelectedId(base.id)
          setMessage(`Droite de base sélectionnée. Cliquez maintenant sur le point de passage pour tracer la ${tool === 'parallel' ? 'parallèle' : 'perpendiculaire'}.`)
        } else {
          setMessage('Cliquez d’abord sur une droite ou un segment existant. Astuce : utilisez l’outil “Droite” ou “Latte” pour créer une base.')
        }
        return
      }
      const base = shapes.find((shape): shape is Extract<Shape, { type: 'line' } | { type: 'segment' }> => shape.id === constructionBaseId && (shape.type === 'line' || shape.type === 'segment'))
      if (base) {
        const related = makeRelatedLine(base, pos, tool)
        setShapes((items) => [...items, { id: crypto.randomUUID(), type: 'point', x: pos.x, y: pos.y, color, label: '' }, related])
        setPreview(null)
        setConstructionBaseId(null)
        setSelectedId(null)
        setMessage(`${tool === 'parallel' ? 'Parallèle' : 'Perpendiculaire'} construite.`)
      }
      return
    }
    if (tool === 'midpoint') {
      const segment = [...shapes].reverse().find((shape): shape is Extract<Shape, { type: 'segment' }> => shape.type === 'segment' && lineDistance(pos.x, pos.y, shape.x1, shape.y1, shape.x2, shape.y2) < 12)
        if (segment) {
          const midX = (segment.x1 + segment.x2) / 2
          const midY = (segment.y1 + segment.y2) / 2
          setShapes((items) => [...items, { id: crypto.randomUUID(), type: 'point', x: midX, y: midY, color, label: '' }])
          setMessage('Milieu du segment marqué.')
        } else {
        setMessage('Cliquez sur un segment existant pour trouver son milieu.')
      }
      return
    }
    if (tool === 'point') {
      setShapes((items) => [...items, { id: crypto.randomUUID(), type: 'point', x: pos.x, y: pos.y, color, label: namePoints ? pointLabel : '' }])
      return
    }
    if (tool === 'polygon') {
      const snapDistance = 18
      const existingPoint = [...shapes].reverse().find((shape): shape is Extract<Shape, { type: 'point' }> => shape.type === 'point' && distance(pos.x, pos.y, shape.x, shape.y) < snapDistance)
      const point = existingPoint ? { x: existingPoint.x, y: existingPoint.y } : { x: pos.x, y: pos.y }
      if (polygonPoints.length >= 3) {
        const first = polygonPoints[0]
        if (distance(point.x, point.y, first.x, first.y) < snapDistance) {
          const shape = { id: crypto.randomUUID(), type: 'polygon', points: polygonPoints, color, width: strokeWidth, label: '', fill: polygonFill } as Shape
          setShapes((items) => [...items, shape])
          setPolygonPoints([])
          setMessage('Polygone tracé.')
          return
        }
      }
      setPolygonPoints((points) => [...points, point])
      setMessage(`Point ${polygonPoints.length + 1} ajouté. Cliquez sur le premier point pour fermer le polygone.`)
      return
    }
    if (tool === 'text') {
      setPendingTextPos(pos)
      setTextDraft('')
      setMessage('Position choisie — tapez le texte dans la fenêtre puis validez (Entrée).')
      return
    }
    if (tool === 'eraser') {
      setShapes((items) => items.filter((shape) => !hitTest(shape, pos.x, pos.y)))
      setSelectedId(null)
      return
    }
    if (tool === 'select') {
      const found = [...shapes].reverse().find((shape) => hitTest(shape, pos.x, pos.y)) ?? [...shapes].reverse().find((shape) => hitTest(shape, pos.x, pos.y, true))
      setSelectedId(found?.id ?? null)
      if (found) setMoving({ id: found.id, x: pos.x, y: pos.y })
      return
    }
    if (tool === 'protractor') {
      // Appui sur la page : le centre du rapporteur vient se poser là
      const c = snap(pos)
      setInstruments((items) => ({ ...items, protractor: { x: c.x, y: c.y, rot: items.protractor?.rot ?? 0 } }))
      return
    }
    if (tool === 'compass' && compassMode === 'arc') {
      const c = snap(pos)
      setDragStart(c)
      setCompass({ x: c.x, y: c.y, rot: compass?.rot ?? 0 })
      return
    }
    setDragStart(pos)
    let end = pos
    // Handle compass-specific logic
    if (tool === 'compass') {
      if (useFixedCompass) {
        end = { x: pos.x + compassOpeningCm * pxPerCm, y: pos.y }
      }
      setCompassPointer(end)
    }
    setToolPointer(end)
    const created = makeShape(pos, end)
    setPreview(created)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getPos(event)
    if (tool === 'reader' && readerStart) {
      setReaderBox({ x1: readerStart.x, y1: readerStart.y, x2: pos.x, y2: pos.y })
      return
    }
    if ((tool === 'parallel' || tool === 'perpendicular') && constructionBaseId) {
      const base = shapes.find((shape): shape is Extract<Shape, { type: 'line' } | { type: 'segment' }> => shape.id === constructionBaseId && (shape.type === 'line' || shape.type === 'segment'))
      if (base) setPreview(makeRelatedLine(base, pos, tool))
      return
    }
    if (moving) {
      const dx = pos.x - moving.x
      const dy = pos.y - moving.y
      setMoving({ ...moving, x: pos.x, y: pos.y })
      setShapes((items) =>
        items.map((shape) => {
          if (shape.id !== moving.id) return shape
          if (shape.type === 'line') return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy }
          if (shape.type === 'segment') return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy }
          if (shape.type === 'circle') return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy }
          if (shape.type === 'triangle') return { ...shape, x: shape.x + dx, y: shape.y + dy }
          if (shape.type === 'arc') return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy }
          if (shape.type === 'polygon') return { ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
          if (shape.type === 'point') return { ...shape, x: shape.x + dx, y: shape.y + dy }
          if (shape.type === 'text') return { ...shape, x: shape.x + dx, y: shape.y + dy }
          return shape
        }),
      )
      return
    }
    if (!dragStart) return
    if (tool === 'compass' && compassMode === 'arc') {
      const p = snap(pos)
      const r = distance(dragStart.x, dragStart.y, p.x, p.y)
      if (r < 12) return
      setCompass({ ...dragStart, rot: Math.atan2(p.y - dragStart.y, p.x - dragStart.x) })
      if (!useFixedCompass) setCompassOpeningCm(r / pxPerCm)
      return
    }
    if (tool === 'compass') setCompassPointer(pos)
    setToolPointer(pos)
    setPreview(makeShape(dragStart, pos))
    if (tool === 'compass' && !useFixedCompass) {
      setCompassOpeningCm(Math.max(0.2, distance(dragStart.x, dragStart.y, pos.x, pos.y) / pxPerCm))
    }
  }

  const handlePointerUp = () => {
    if (tool === 'reader') {
      if (readerStart && readerBox) {
        const moved = distance(readerBox.x1, readerBox.y1, readerBox.x2, readerBox.y2)
        if (moved < 8) chooseReaderWords(readerStart)
        else chooseReaderBox(readerBox)
      }
      setReaderStart(null)
      setReaderBox(null)
      return
    }
    if (tool === 'parallel' || tool === 'perpendicular') {
      setPreview(null)
      return
    }
    if (moving) {
      setMoving(null)
      return
    }
    if (preview) {
      const valid = preview.type === 'line' ? distance(preview.x1, preview.y1, preview.x2, preview.y2) > 8 : preview.type === 'segment' ? distance(preview.x1, preview.y1, preview.x2, preview.y2) > 8 : preview.type === 'circle' ? preview.r > 8 : preview.type === 'triangle' ? Math.abs(preview.w) > 12 && Math.abs(preview.h) > 12 : true
      if (valid) setShapes((items) => [...items, preview])
    }
    setPreview(null)
    setDragStart(null)
    setCompassPointer(null)
    setToolPointer(null)
  }

  const confirmText = () => {
    const text = textDraft.trim()
    if (pendingTextPos && text) {
      setShapes((items) => [...items, { id: crypto.randomUUID(), type: 'text', x: pendingTextPos.x, y: pendingTextPos.y, color, text, size: 24 }])
      setMessage(`Texte « ${text} » placé.`)
    }
    setPendingTextPos(null)
    setTextDraft('')
  }

  const cancelText = () => {
    setPendingTextPos(null)
    setTextDraft('')
  }

  const exportImage = () => {
    redraw()
    setTimeout(() => {
      const canvas = canvasRef.current
      if (!canvas) return
      const link = document.createElement('a')
      link.download = `construction-geometrique-page-${page}.png`
      link.href = canvas.toDataURL('image/png')
      link.click()
    }, 80)
  }

  const printPdf = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const img = canvas.toDataURL('image/png')
    const win = window.open('', '_blank')
    if (!win) return
    win.document.write(`<!doctype html><html><head><title>Construction géométrique</title><style>body{margin:0;background:#e5e7eb;display:grid;place-items:center;min-height:100vh}img{max-width:100%;height:auto;background:white;box-shadow:0 10px 40px #0003}@media print{body{background:white}img{box-shadow:none;width:100%;page-break-inside:avoid}}</style></head><body><img src="${img}" onload="window.print()" /></body></html>`)
    win.document.close()
  }

  const currentTool = tools.find((t) => t.id === tool)
  const ToolIcon = currentTool?.icon ?? MousePointer2
  const toolHelp: Record<Tool, string> = {
    reader: 'Cliquez un mot, ou glissez autour d\'une phrase : l\'application la lit à voix haute.',
    select: 'Cliquez un objet pour le choisir, glissez-le pour le déplacer.',
    line: 'Glissez pour donner la direction : la droite est prolongée sur toute la page.',
    segment: 'Cliquez sur le premier point et glissez jusqu\'au deuxième point.',
    midpoint: 'Cliquez sur un segment pour marquer son milieu.',
    parallel: '1) Cliquez une droite.  2) Cliquez le point par lequel passe la parallèle.',
    perpendicular: '1) Cliquez une droite.  2) Cliquez le point par lequel passe la perpendiculaire.',
    ruler: 'Glissez la latte pour la déplacer, ou glissez sur la page pour tracer un segment mesuré.',
    compass: compassMode === 'arc'
      ? 'Cliquez la pointe sèche, ouvrez jusqu\'à la mine, relâchez ; puis glissez le crayon bleu pour tracer l\'arc.'
      : 'Cliquez la pointe sèche, ouvrez jusqu\'à la mine, relâchez : le cercle est tracé.',
    setSquare: 'Glissez l\'équerre pour la déplacer, rond bleu (ou ←/→) pour la tourner. Pour tracer le long, choisissez Segment.',
    protractor: 'Posez le centre sur le sommet, puis réglez l\'angle avec le rond orange ou dans la barre.',
    point: 'Cliquez sur la page pour marquer un point.',
    polygon: 'Cliquez les sommets un à un ; cliquez le premier point pour fermer le polygone.',
    text: 'Cliquez sur la page à l\'endroit du texte, puis tapez-le.',
    eraser: 'Cliquez un objet pour l\'effacer.',
  }
  const drawTools: Tool[] = ['point', 'segment', 'line', 'polygon', 'midpoint', 'parallel', 'perpendicular', 'text']
  const instrumentTools: Tool[] = ['ruler', 'setSquare', 'protractor', 'compass']
  const pick = (next: Tool) => { chooseTool(next); setOpenMenu(null) }
  const toolItem = (id: Tool) => {
    const item = tools.find((t) => t.id === id)!
    const Icon = item.icon
    return (
      <button key={id} role="menuitem" onClick={() => pick(id)}
        className={`flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left transition ${tool === id ? 'bg-blue-600 text-white' : 'text-slate-800 hover:bg-slate-100'}`}>
        <Icon className="mt-0.5 h-5 w-5 shrink-0" />
        <span><span className="block font-bold">{item.name}</span><span className={`block text-xs ${tool === id ? 'text-blue-100' : 'text-slate-500'}`}>{item.hint}</span></span>
      </button>
    )
  }
  const anyInstrument = !!(instruments.ruler || instruments.setSquare || instruments.protractor)

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-slate-200 text-slate-900">
      <nav ref={navRef} className="relative z-40 flex flex-wrap items-center gap-1 bg-slate-900 px-2 py-1.5 text-white shadow-lg">
        <span className="mr-2 hidden items-center gap-2 px-1 font-black 2xl:inline-flex"><Square className="h-5 w-5 text-blue-400" /> Atelier géométrie</span>

        <NavMenu id="file" label="Fichier" icon={FileUp} openMenu={openMenu} setOpenMenu={setOpenMenu}>
          <MenuButton icon={FileUp} onClick={() => { setOpenMenu(null); fileRef.current?.click() }}>Ouvrir un PDF</MenuButton>
          <MenuButton icon={Printer} onClick={() => { setOpenMenu(null); printPdf() }}>Imprimer / enregistrer en PDF</MenuButton>
          <MenuButton icon={Download} onClick={() => { setOpenMenu(null); exportImage() }}>Télécharger l'image (PNG)</MenuButton>
        </NavMenu>

        <NavMenu id="draw" label="Tracer" icon={PenLine} active={drawTools.includes(tool)} openMenu={openMenu} setOpenMenu={setOpenMenu} wide>
          {drawTools.map(toolItem)}
        </NavMenu>

        <NavMenu id="instruments" label="Instruments" icon={Ruler} active={instrumentTools.includes(tool)} openMenu={openMenu} setOpenMenu={setOpenMenu} wide>
          {instrumentTools.map(toolItem)}
          {anyInstrument && (
            <MenuButton icon={Trash2} onClick={() => { (['ruler', 'setSquare', 'protractor'] as const).forEach((k) => instruments[k] && hideInstrument(k)); setOpenMenu(null) }}>
              Ranger les instruments
            </MenuButton>
          )}
        </NavMenu>

        <NavMenu id="style" label="Couleur" icon={Palette} openMenu={openMenu} setOpenMenu={setOpenMenu} swatch={color}>
          <div className="px-3 py-2">
            <p className="mb-2 text-sm font-bold text-slate-700">Couleur</p>
            <div className="flex flex-wrap gap-2">
              {colors.map((c) => <button key={c} onClick={() => setColor(c)} className={`h-9 w-9 rounded-full border-4 ${color === c ? 'border-blue-300' : 'border-white'} shadow`} style={{ background: c }} aria-label={`Couleur ${c}`} />)}
            </div>
            <label className="mt-4 block text-sm font-bold text-slate-700">Épaisseur du trait : {strokeWidth}</label>
            <input type="range" min="1" max="9" value={strokeWidth} onChange={(e) => setStrokeWidth(Number(e.target.value))} className="mt-1 w-full accent-blue-600" />
            <label className="mt-3 block text-sm font-bold text-slate-700">Échelle : {pxPerCm} px = 1 cm</label>
            <input type="range" min="20" max="70" value={pxPerCm} onChange={(e) => setPxPerCm(Number(e.target.value))} className="mt-1 w-full accent-blue-600" />
          </div>
        </NavMenu>

        <NavMenu id="grid" label="Quadrillage" icon={Grid3X3} openMenu={openMenu} setOpenMenu={setOpenMenu}>
          {gridTypes.map((g) => (
            <button key={g.id} role="menuitemradio" aria-checked={gridType === g.id} onClick={() => { setGridType(g.id); setOpenMenu(null) }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${gridType === g.id ? 'bg-blue-600 text-white' : 'text-slate-800 hover:bg-slate-100'}`}>
              <GridPreview type={g.id} />
              <span><span className="block font-bold">{g.name}</span><span className={`block text-xs ${gridType === g.id ? 'text-blue-100' : 'text-slate-500'}`}>{g.hint}</span></span>
            </button>
          ))}
        </NavMenu>

        <NavMenu id="reader" label="Lecture" icon={Volume2} active={tool === 'reader'} openMenu={openMenu} setOpenMenu={setOpenMenu} wide>
          {toolItem('reader')}
          <div className="px-3 py-2">
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setReaderMode('mot')} className={`rounded-xl px-2.5 py-2 text-sm font-bold ${readerMode === 'mot' ? 'bg-yellow-400 text-slate-950' : 'bg-slate-100 text-slate-700'}`}>Mot par mot</button>
              <button onClick={() => setReaderMode('phrase')} className={`rounded-xl px-2.5 py-2 text-sm font-bold ${readerMode === 'phrase' ? 'bg-yellow-400 text-slate-950' : 'bg-slate-100 text-slate-700'}`}>Phrase</button>
            </div>
            <label className="mt-3 block text-sm font-bold text-slate-700">Vitesse : {readerRate.toFixed(2)}x</label>
            <input type="range" min="0.55" max="1.2" step="0.05" value={readerRate} onChange={(e) => setReaderRate(Number(e.target.value))} className="w-full accent-yellow-500" />
            <p className="mt-2 rounded-xl bg-slate-100 p-2 text-xs text-slate-600">{readerText || 'Choisissez « Lecture », puis cliquez un mot du PDF.'}</p>
          </div>
        </NavMenu>

        <span className="mx-1 hidden h-7 w-px bg-white/20 sm:block" />
        {(['select', 'eraser'] as const).map((id) => {
          const item = tools.find((t) => t.id === id)!
          const Icon = item.icon
          return (
            <button key={id} onClick={() => pick(id)} title={item.hint} aria-pressed={tool === id}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-bold transition ${tool === id ? 'bg-blue-600 text-white' : 'hover:bg-white/10'}`}>
              <Icon className="h-5 w-5" /> {item.name}
            </button>
          )
        })}
        <button onClick={() => setShapes((s) => s.slice(0, -1))} title="Annuler le dernier tracé" className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-bold hover:bg-white/10"><RotateCcw className="h-5 w-5" /> Annuler</button>
        <button onClick={() => { if (shapes.length && window.confirm('Effacer tous les tracés de cette page ?')) { setShapes([]); setSelectedId(null) } }} title="Effacer tous les tracés" className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-bold text-red-300 hover:bg-red-500/20"><Trash2 className="h-5 w-5" /> Tout effacer</button>

        <div className="ml-auto flex items-center gap-1">
          {doc && pages > 1 && (
            <>
              <button disabled={page <= 1} onClick={() => changePage(page - 1)} className="rounded-xl px-2 py-2 font-bold hover:bg-white/10 disabled:opacity-30" aria-label="Page précédente">‹</button>
              <span className="text-sm font-bold">Page {page}/{pages}</span>
              <button disabled={page >= pages} onClick={() => changePage(page + 1)} className="rounded-xl px-2 py-2 font-bold hover:bg-white/10 disabled:opacity-30" aria-label="Page suivante">›</button>
            </>
          )}
          <button onClick={() => setZoom((z) => Math.max(0.35, +(z - 0.1).toFixed(2)))} className="rounded-xl p-2 hover:bg-white/10" aria-label="Zoom arrière"><ZoomOut className="h-5 w-5" /></button>
          <button onClick={fitWidth} className="rounded-xl px-2 py-1 text-sm font-bold hover:bg-white/10" title="Ajuster la page à la largeur de l'écran">{Math.round(zoom * 100)} %</button>
          <button onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.1).toFixed(2)))} className="rounded-xl p-2 hover:bg-white/10" aria-label="Zoom avant"><ZoomIn className="h-5 w-5" /></button>
        </div>
        <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && openPdf(e.target.files[0])} />
      </nav>

      <div className="z-30 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-300 bg-white px-3 py-1.5 text-sm shadow-sm">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 font-bold text-white"><ToolIcon className="h-4 w-4" /> {currentTool?.name}</span>
        <span className="text-slate-700">{toolHelp[tool]}</span>
        {tool === 'point' && (
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-slate-700">
            <input type="checkbox" checked={namePoints} onChange={(e) => setNamePoints(e.target.checked)} className="h-4 w-4 accent-blue-600" /> Nommer les points (A, B, C…)
          </label>
        )}
        {tool === 'polygon' && (
          <ColorPickers stroke={color} onStroke={setColor} fill={polygonFill} onFill={setPolygonFill} />
        )}
        {tool === 'select' && selectedShape && 'color' in selectedShape && (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-500">Recolorier la figure choisie :</span>
            <ColorPickers stroke={selectedShape.color} onStroke={(c) => recolor({ color: c })}
              fill={selectedShape.type === 'polygon' ? (selectedShape.fill ?? 'auto') : undefined} onFill={(f) => recolor({ fill: f })} />
          </span>
        )}
        {tool === 'compass' && (
          <span className="inline-flex flex-wrap items-center gap-2">
            {([['arc', 'Arc'], ['circle', 'Cercle']] as const).map(([mode, name]) => (
              <button key={mode} aria-pressed={compassMode === mode} onClick={() => setCompassMode(mode)} className={`rounded-lg px-3 py-1 font-bold ${compassMode === mode ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{name}</button>
            ))}
            <label className="inline-flex items-center gap-1.5 font-bold text-slate-700">Ouverture
              <input type="range" min="0.5" max="12" step="0.1" value={compassOpeningCm} onChange={(e) => setCompassOpeningCm(Number(e.target.value))} className="w-28 accent-blue-600" />
              <span className="w-14">{compassOpeningCm.toFixed(1)} cm</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-slate-700">
              <input type="checkbox" checked={useFixedCompass} onChange={() => setUseFixedCompass((v) => !v)} className="h-4 w-4 accent-blue-600" /> Bloquer l'ouverture
            </label>
          </span>
        )}
        {(tool === 'parallel' || tool === 'perpendicular') && constructionBaseId && (
          <button onClick={() => { setConstructionBaseId(null); setSelectedId(null); setPreview(null) }} className="rounded-lg bg-slate-100 px-3 py-1 font-bold text-slate-700 hover:bg-slate-200">Choisir une autre droite</button>
        )}
        {tool === 'reader' && (
          <span className="inline-flex items-center gap-1.5">
            <button onClick={() => speak()} className="rounded-lg bg-yellow-400 px-3 py-1 font-bold text-slate-950 hover:bg-yellow-300"><Volume2 className="inline h-4 w-4" /> Lire</button>
            <button onClick={stopSpeaking} className="rounded-lg bg-slate-100 px-2 py-1 hover:bg-slate-200" aria-label="Arrêter la lecture"><VolumeX className="h-4 w-4" /></button>
            {isSpeaking && <span className="font-bold text-yellow-700">Lecture en cours…</span>}
          </span>
        )}
        {instruments.protractor && (
          <span className="inline-flex flex-wrap items-center gap-1.5 font-bold text-slate-800" data-bar="angle">
            <label className="inline-flex items-center gap-1 text-amber-800">Angle :
              <input type="number" min={0} max={180} value={protractorAngle} onChange={(e) => setProtractorAngle(Math.max(0, Math.min(180, Math.round(Number(e.target.value)) || 0)))} className="w-16 rounded-lg border border-slate-300 px-2 py-0.5" />°
            </label>
            <button onClick={() => { setZeroSide(zeroSide === 'right' ? 'left' : 'right'); setProtractorAngle(180 - protractorAngle) }} className="rounded-lg border border-slate-300 px-2 py-0.5 hover:bg-slate-100">{zeroSide === 'right' ? '0° à droite' : '0° à gauche'}</button>
            {([['all', "Tracer l'angle"], ['ray', 'Tracer ce rayon'], ['mark', "Marquer l'angle"], ['text', 'Angle + texte']] as const).map(([what, name]) => (
              <button key={what} onClick={() => traceAngle(what)} className={`rounded-lg border px-2 py-0.5 ${what === 'all' ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-500' : 'border-slate-300 hover:bg-slate-100'}`}>{name}</button>
            ))}
          </span>
        )}
        <span className="ml-auto text-xs text-slate-500">{message}</span>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto p-4">
        <div className="relative mx-auto origin-top rounded bg-white shadow-2xl" style={{ width: stage.width * zoom, height: stage.height * zoom }}>
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerUp}
            className="block h-full w-full touch-none cursor-crosshair rounded"
            style={{ width: stage.width * zoom, height: stage.height * zoom }}
          />
          <Instruments
            instruments={instruments}
            stage={stage}
            pxPerCm={pxPerCm}
            zoom={zoom}
            bodyDraggable={tool === 'select' || tool === 'ruler' || tool === 'setSquare' || tool === 'protractor'}
            onChange={(kind, state) => setInstruments((items) => {
              const old = items[kind]
              if (!old) return items
              const moved = old.x !== state.x || old.y !== state.y
              return { ...items, [kind]: kind === 'protractor' && moved ? { ...state, ...snap(state) } : state }
            })}
            onClose={hideInstrument}
            rayDeg={rayDeg}
            onRay={(deg) => setProtractorAngle(zeroSide === 'right' ? deg : 180 - deg)}
          />
          {tool === 'compass' && compassMode === 'arc' && compass && (
            <Compass
              compass={compass}
              r={compassOpeningCm * pxPerCm}
              stage={stage}
              zoom={zoom}
              color={color}
              onMove={(p) => { const c = snap({ x: Math.min(stage.width, Math.max(0, p.x)), y: Math.min(stage.height, Math.max(0, p.y)) }); setCompass({ ...compass, x: c.x, y: c.y }) }}
              onTurn={(rot) => setCompass((c) => c && { ...c, rot })}
              onTrace={traceArc}
              onClose={() => setCompass(null)}
            />
          )}
        </div>
      </div>

      {pendingTextPos && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => { e.preventDefault(); confirmText() }}
            className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl"
          >
            <h3 className="mb-3 text-lg font-black text-slate-900">Texte à placer</h3>
            <input
              ref={textInputRef}
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') cancelText() }}
              placeholder="Ex. AB = 5 cm"
              className="mb-4 w-full rounded-2xl border border-slate-300 px-4 py-3 text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={cancelText} className="rounded-2xl bg-slate-100 px-4 py-2 font-bold text-slate-700 hover:bg-slate-200">Annuler</button>
              <button type="submit" className="rounded-2xl bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-500">Placer le texte</button>
            </div>
          </form>
        </div>
      )}
    </main>
  )
}

type MenuIcon = typeof MousePointer2

function NavMenu({ id, label, icon: Icon, openMenu, setOpenMenu, active, wide, swatch, children }: {
  id: string; label: string; icon: MenuIcon; openMenu: string | null; setOpenMenu: (id: string | null) => void
  active?: boolean; wide?: boolean; swatch?: string; children: React.ReactNode
}) {
  const open = openMenu === id
  return (
    <div className="relative">
      <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpenMenu(open ? null : id)}
        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-bold transition ${open ? 'bg-white text-slate-900' : active ? 'bg-blue-600 text-white' : 'hover:bg-white/10'}`}>
        <Icon className="h-5 w-5" /> {label}
        {swatch && <span className="h-3.5 w-3.5 rounded-full border border-white/60" style={{ background: swatch }} />}
        <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" className={`absolute left-0 top-full mt-1.5 max-h-[80vh] overflow-auto rounded-2xl bg-white p-1.5 text-slate-900 shadow-2xl ring-1 ring-black/10 ${wide ? 'w-80' : 'w-72'}`}>
          {children}
        </div>
      )}
    </div>
  )
}

function MenuButton({ icon: Icon, onClick, children }: { icon: MenuIcon; onClick: () => void; children: React.ReactNode }) {
  return (
    <button role="menuitem" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left font-bold text-slate-800 hover:bg-slate-100">
      <Icon className="h-5 w-5 shrink-0 text-slate-500" /> {children}
    </button>
  )
}

export default App
