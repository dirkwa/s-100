// Drawing items to OpenLayers features and styles.
import Feature from 'ol/Feature.js'
import type { FeatureLike } from 'ol/Feature.js'
import type Geometry from 'ol/geom/Geometry.js'
import Circle from 'ol/geom/Circle.js'
import Point from 'ol/geom/Point.js'
import MultiPoint from 'ol/geom/MultiPoint.js'
import LineString from 'ol/geom/LineString.js'
import MultiLineString from 'ol/geom/MultiLineString.js'
import Polygon from 'ol/geom/Polygon.js'
import { fromLonLat, toLonLat } from 'ol/proj.js'
import { Fill, Icon, Stroke, Style, Text } from 'ol/style.js'
import { featureGeom, parseSpatialId, spatialGeom, unmaskedLines, type Geom } from './geometry.ts'
import { parseInstructions, type AugmentedPath, type DrawItem } from './instructions.ts'
import type { Feature as S101Feature, S101Dataset } from './s101.ts'
import type { GmlFeature } from './gml.ts'
import { gmlSpatialGeometries } from './lua-data.ts'

export const PX_PER_MM = 96 / 25.4
const MM_PER_METRE = 1000
/** Screen-sized augmented paths of the S-101 catalogue reach at most 26 mm from their light; a layer drawing them needs this render buffer. */
export const AUGMENTED_RENDER_BUFFER = Math.ceil(30 * PX_PER_MM)
const PT_TO_PX = 96 / 72

export interface LineStyleDef {
  interval: number
  width: number
  color: string
  dashes: [number, number][]
  symbols: [string, number][]
}

export interface AreaFillDef {
  symbol: string
  v1: [number, number]
  v2: [number, number]
}

export interface Catalogue {
  rules: Record<string, string>
  palettes: Partial<Record<string, Record<string, string>>>
  symbols: Partial<Record<string, string>>
  lineStyles: Partial<Record<string, LineStyleDef>>
  areaFills: Partial<Record<string, AreaFillDef>>
  context: { name: string; type: string; value: string }[]
  fcLua: string
  hostLua: string
  /** Missing in catalogues packed by releases before 0.3.0. */
  names?: CatalogueNames
}

/** The feature catalogue's names, for showing a feature to a person. */
export interface CatalogueNames {
  /** Feature and information types by code. */
  types: Record<string, string>
  /** Simple and complex attributes by code. */
  attributes: Record<string, string>
  /** Listed value labels: attribute code, then value code. */
  values: Record<string, Record<string, string>>
}

function toOl(g: Geom): Geometry {
  switch (g.type) {
    case 'Point':
      return new Point(fromLonLat(g.coord))
    case 'MultiPoint':
      return new MultiPoint(g.coords.map((c) => fromLonLat(c)))
    case 'LineString':
      return g.lines.length === 1
        ? new LineString(g.lines[0].map((c) => fromLonLat(c)))
        : new MultiLineString(g.lines.map((l) => l.map((c) => fromLonLat(c))))
    case 'Polygon':
      return new Polygon(g.rings.map((r) => r.map((c) => fromLonLat(c))))
  }
}

function asLines(g: Geometry): Geometry {
  if (g instanceof Polygon) return new MultiLineString(g.getCoordinates())
  return g
}

function asPoint(g: Geometry): Geometry {
  if (g instanceof Polygon) return g.getInteriorPoint()
  if (g instanceof LineString) return new Point(g.getCoordinateAt(0.5))
  if (g instanceof MultiLineString) {
    const first = g.getLineString(0)
    return first ? new Point(first.getCoordinateAt(0.5)) : g
  }
  return g
}

/**
 * A ground-sized path gets a circle covering its reach, so the layer selects it while any part is in view;
 * the style draws it from the circle's centre.
 */
function augmentedGeometry(anchor: Geometry, path: AugmentedPath): Geometry {
  if (!path.geographic || !(anchor instanceof Point)) return anchor
  const reach = Math.max(...path.segments.map((s) => (s.type === 'ray' ? s.length : s.radius)))
  const center = anchor.getCoordinates()
  const mapUnitsPerMetre = 1 / Math.cos((toLonLat(center)[1] * Math.PI) / 180)
  return new Circle(center, reach * mapUnitsPerMetre)
}

const augmentedAnchor = (f: FeatureLike): Geometry | undefined => {
  const g = f.getGeometry()
  return g instanceof Circle ? new Point(g.getCenter()) : (g as Geometry | undefined)
}

function geometriesFor(
  ds: S101Dataset,
  f: S101Feature,
  item: DrawItem,
  own: Geometry | undefined
): Geometry[] {
  if (f.masks.length && item.kind === 'line' && !item.augmented && !item.augmentedPoint) {
    const refs = item.spatialRefs.map((id, i) => ({
      ...parseSpatialId(id),
      ornt: item.spatialForward?.[i] === false ? 2 : 1
    }))
    const lines = unmaskedLines(ds, f, refs.length ? refs : undefined)
    return lines.length ? [toOl({ type: 'LineString', lines })] : []
  }
  return itemGeometries(item, own, (id) =>
    spatialGeom(ds, { ...parseSpatialId(id), ornt: 1 })
  ).flatMap((g) => shaped(item, g) ?? [])
}

/**
 * The geometries an item stands on: its augmented point, the spatials it
 * references (curves joined into one, other spatials each apart), else its
 * feature's.
 */
function itemGeometries(
  item: DrawItem,
  own: Geometry | undefined,
  spatial: (id: string) => Geom | undefined
): Geometry[] {
  if (item.augmentedPoint) return [new Point(fromLonLat(item.augmentedPoint))]
  const parts = item.spatialRefs
    .map((id, i) => {
      const g = spatial(id)
      return g && item.spatialForward?.[i] === false ? backward(g) : g
    })
    .filter((x): x is Geom => !!x)
  if (!parts.length) return own ? [own] : []
  const lines = parts.flatMap((p) => (p.type === 'LineString' ? p.lines : []))
  const others = parts.filter((p) => p.type !== 'LineString').map(toOl)
  return lines.length ? [toOl({ type: 'LineString', lines }), ...others] : others
}

/** A line run the other way, as a rule asks for a curve referenced against its own direction. */
function backward(g: Geom): Geom {
  return g.type === 'LineString'
    ? { type: 'LineString', lines: g.lines.map((l) => l.slice().reverse()).reverse() }
    : g
}

/** The geometry an item draws on, from its feature's: boundaries for lines, a point for symbols and text. */
function shaped(item: DrawItem, g: Geometry): Geometry | undefined {
  if (item.augmented) return augmentedGeometry(asPoint(g), item.augmented)
  if (item.kind === 'line') return asLines(g)
  if (item.kind === 'point' || item.kind === 'text') return asPoint(g)
  if (!(g instanceof Polygon)) return undefined
  return g
}

export interface ChartFeatures {
  features: Feature[]
  /** viewing groups seen */
  groups: Set<number>
}

/**
 * One OL feature per drawing item; the item rides along as property `item`.
 * The symbols a feature draws alike at points of its own (a sounding's
 * digits, one per sounding) are one feature on a MultiPoint: a cell's
 * soundings are otherwise hundreds of thousands of features. Lines leave out
 * the curves their feature masks; fills, symbols and text do not.
 */
export function buildFeatures(ds: S101Dataset, instructions: Map<string, string>): ChartFeatures {
  const features: Feature[] = []
  const groups = new Set<number>()
  for (const [id, src] of instructions) {
    const f = ds.features.get(Number(id))
    if (!f) continue
    const g = featureGeom(ds, f.spas)
    const own = g ? toOl(g) : undefined
    const alike = new Map<string, { item: DrawItem; points: number[][] }>()
    for (const item of parseInstructions(src)) {
      for (const vg of item.viewingGroups) groups.add(vg)
      if (item.kind === 'point' && item.augmentedPoint && !item.augmented) {
        const { augmentedPoint, ...look } = item
        const key = JSON.stringify(look)
        const group = alike.get(key)
        if (group) group.points.push(fromLonLat(augmentedPoint))
        else alike.set(key, { item, points: [fromLonLat(augmentedPoint)] })
        continue
      }
      for (const geom of geometriesFor(ds, f, item, own))
        features.push(chartFeature(geom, item, f.code))
    }
    for (const { item, points } of alike.values()) {
      const geom = points.length === 1 ? new Point(points[0]) : new MultiPoint(points)
      features.push(chartFeature(geom, item, f.code))
    }
  }
  return { features, groups }
}

/** A feature with its own geometry, as GML datasets give them (`gml.ts`). */
export interface GeometryFeature {
  id: string
  code: string
  geometry?: Geom
}

/**
 * One OL feature per drawing item of features that carry their geometry,
 * such as those of a GML dataset, with the items an XSLT catalogue gives
 * (`XsltPortrayer.portray`). The item rides along as property `item`. An
 * item's augmented point, or the spatials it references (looked up in
 * `spatials`), take the place of the feature's geometry.
 */
export function buildGeometryFeatures(
  features: GeometryFeature[],
  items: Map<string, DrawItem[]>,
  spatials: Map<string, Geom> = new Map()
): ChartFeatures {
  const out: Feature[] = []
  const groups = new Set<number>()
  for (const f of features) {
    const forFeature = items.get(f.id)
    if (!forFeature) continue
    const own = f.geometry && toOl(f.geometry)
    for (const item of forFeature) {
      for (const vg of item.viewingGroups) groups.add(vg)
      for (const g of itemGeometries(item, own, (id) => spatials.get(id))) {
        const geom = shaped(item, g)
        if (geom) out.push(chartFeature(geom, item, f.code))
      }
    }
  }
  return { features: out, groups }
}

/**
 * Features that carry their geometry, such as those of a GML dataset, drawn
 * with the instructions a Lua catalogue emitted for them
 * (`gmlDatasetToLua`, `Portrayer.portray`).
 */
export function buildGmlFeatures(
  features: GmlFeature[],
  instructions: Map<string, string>
): ChartFeatures {
  const items = new Map<string, DrawItem[]>()
  for (const [id, src] of instructions) items.set(id, parseInstructions(src))
  return buildGeometryFeatures(features, items, gmlSpatialGeometries(features))
}

function chartFeature(geometry: Geometry, item: DrawItem, code: string): Feature {
  const f = new Feature({ geometry })
  f.set('item', item, true)
  f.set('code', code, true)
  return f
}

const TEXT_ALIGN: Record<string, CanvasTextAlign> = {
  Start: 'left',
  End: 'right',
  Center: 'center'
}
const TEXT_BASELINE: Record<string, CanvasTextBaseline> = {
  Top: 'top',
  Bottom: 'bottom',
  Center: 'middle',
  Baseline: 'alphabetic'
}

/** Styles for one colour palette, cached per drawing item shape. */
export class Stylist {
  private readonly cat: Catalogue
  private readonly colors: Record<string, string>
  private readonly css: string
  private readonly styles = new Map<string, Style[]>()
  private readonly images = new Map<string, HTMLImageElement>()
  private readonly loaded = new WeakSet<HTMLImageElement>()
  private readonly icons = new Map<
    string,
    { src: string; anchor: [number, number]; size: [number, number] }
  >()

  constructor(cat: Catalogue, palette: string) {
    this.cat = cat
    const colors = cat.palettes[palette]
    if (!colors) throw new Error(`unknown palette ${palette}`)
    this.colors = colors
    const rules = Object.entries(this.colors).map(
      ([t, c]) => `.f${t}{fill:${c}}.s${t}{stroke:${c}}`
    )
    this.css = `${rules.join('')}.f0{fill:none}.sl{stroke-linecap:round;stroke-linejoin:round}.layout{display:none}`
  }

  color(token: string, transparency = 0): string {
    const hex = this.colors[token] ?? '#ff00ff'
    if (!transparency) return hex
    const a = Math.round((1 - transparency) * 255)
      .toString(16)
      .padStart(2, '0')
    return hex + a
  }

  /** A catalogue symbol in this palette's colours: an SVG data URL, its pivot as a fraction of its size, and its size in pixels. */
  icon(name: string) {
    let ic = this.icons.get(name)
    if (ic) return ic
    const svg = this.cat.symbols[name]
    if (!svg) return undefined
    const vb = /viewBox="([-\d.\s]+)"/.exec(svg)?.[1].trim().split(/\s+/).map(Number) ?? [
      0, 0, 1, 1
    ]
    const colored = svg.replace(/(<svg[^>]*>)/, `$1<style>${this.css}</style>`)
    ic = {
      src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(colored),
      anchor: [-vb[0] / vb[2], -vb[1] / vb[3]],
      size: [vb[2] * PX_PER_MM, vb[3] * PX_PER_MM]
    }
    this.icons.set(name, ic)
    return ic
  }

  private pattern(name: string): CanvasPattern | string {
    const def = this.cat.areaFills[name]
    const ic = def && this.icon(def.symbol)
    if (!def || !ic) return 'rgba(0,0,0,0)'
    const w = Math.max(1, Math.round(def.v1[0] * PX_PER_MM))
    const h = Math.max(1, Math.round((def.v2[1] || def.v1[0]) * PX_PER_MM))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'rgba(0,0,0,0)'
    const img = new Image()
    img.src = ic.src
    const pat = ctx.createPattern(canvas, 'repeat')
    if (!pat) return 'rgba(0,0,0,0)'
    img.onload = () => {
      ctx.drawImage(
        img,
        w / 2 - ic.anchor[0] * ic.size[0],
        h / 2 - ic.anchor[1] * ic.size[1],
        ic.size[0],
        ic.size[1]
      )
      this.onPatternReady?.()
    }
    return pat
  }

  /** Called once an area fill's pattern or a line style's symbol has loaded, so the layer can draw again. */
  onPatternReady?: () => void

  private image(src: string): HTMLImageElement | undefined {
    let img = this.images.get(src)
    if (!img) {
      const created = new Image()
      img = created
      this.images.set(src, created)
      created.onload = () => {
        this.loaded.add(created)
        this.onPatternReady?.()
      }
      created.src = src
    }
    return this.loaded.has(img) ? img : undefined
  }

  /** The symbols a catalogue line style repeats along the line, turned with it. */
  private lineSymbols(item: DrawItem): Style | undefined {
    const ls = item.ref === '_simple_' ? undefined : this.cat.lineStyles[item.ref]
    if (!ls?.symbols.length || !(ls.interval > 0)) return undefined
    // The stroke's dash pattern starts at the first dash, so the symbols shift with it.
    const phase = ls.dashes[0]?.[0] ?? 0
    const marks = ls.symbols.flatMap(([name, position]) => {
      const icon = this.icon(name)
      return icon ? [{ icon, at: modulo(position - phase, ls.interval) }] : []
    })
    if (!marks.length) return undefined
    const draw = (coords: unknown, ctx: CanvasRenderingContext2D, scale: number) => {
      const mm = PX_PER_MM * scale
      for (const { icon, at } of marks) {
        const img = this.image(icon.src)
        if (!img) continue
        const [w, h] = [icon.size[0] * scale, icon.size[1] * scale]
        // The farthest corner from the pivot, which can lie outside the symbol's viewBox.
        const reach = Math.hypot(
          Math.max(Math.abs(icon.anchor[0]), Math.abs(1 - icon.anchor[0])) * w,
          Math.max(Math.abs(icon.anchor[1]), Math.abs(1 - icon.anchor[1])) * h
        )
        const box = canvasBox(ctx, reach)
        for (const path of pixelPaths(coords)) {
          for (const [x, y, angle] of alongPath(path, at * mm, ls.interval * mm, box)) {
            ctx.save()
            ctx.translate(x, y)
            ctx.rotate(angle)
            ctx.drawImage(img, -icon.anchor[0] * w, -icon.anchor[1] * h, w, h)
            ctx.restore()
          }
        }
      }
    }
    return new Style({
      zIndex: item.priority,
      renderer: (coords, state) => {
        draw(coords, state.context, state.pixelRatio)
      },
      // Hit detection draws in CSS pixels, while its state still carries the display's pixel ratio.
      hitDetectionRenderer: (coords, state) => {
        draw(coords, state.context, 1)
      }
    })
  }

  style(item: DrawItem): Style[] {
    const key = JSON.stringify([
      item.kind,
      item.ref,
      item.augmented,
      item.color,
      item.width,
      item.dash,
      item.rotation,
      item.offset,
      item.text,
      item.fontSize,
      item.fontColor,
      item.hAlign,
      item.vAlign,
      item.transparency,
      item.priority
    ])
    let s = this.styles.get(key)
    if (!s) {
      s = this.make(item)
      this.styles.set(key, s)
    }
    return s
  }

  /** Colour, width and dash in pixels of a simple or a named catalogue line style. */
  private lineLook(item: DrawItem): { color: string; width: number; dash?: number[] } {
    if (item.ref === '_simple_') {
      return {
        color: this.color(item.color ?? 'CHBLK'),
        width: (item.width ?? 0.32) * PX_PER_MM,
        dash: item.dash?.map((v) => Math.max(v, 0.01) * PX_PER_MM)
      }
    }
    const ls = this.cat.lineStyles[item.ref]
    if (!ls) return { color: '#ff00ff', width: 1 }
    const dash: number[] = []
    ls.dashes.forEach(([start, len], i) => {
      const next = i + 1 < ls.dashes.length ? ls.dashes[i + 1][0] : ls.interval + ls.dashes[0][0]
      dash.push(len * PX_PER_MM, Math.max(next - start - len, 0.01) * PX_PER_MM)
    })
    return {
      color: this.color(ls.color),
      width: ls.width * PX_PER_MM,
      dash: dash.length ? dash : undefined
    }
  }

  private augmentedStyle(item: DrawItem, path: AugmentedPath): Style {
    const { color, width, dash } = this.lineLook(item)
    return new Style({
      zIndex: item.priority,
      geometry: augmentedAnchor,
      renderer: (coords, state) => {
        const [x, y] = coords as number[]
        const mm = PX_PER_MM * state.pixelRatio
        const geometry = state.geometry
        if (!(geometry instanceof Point)) return
        const groundPerPixel =
          state.resolution * Math.cos((toLonLat(geometry.getCoordinates())[1] * Math.PI) / 180)
        const metres = state.pixelRatio / groundPerPixel
        const k = path.geographic ? metres : mm
        const ctx = state.context
        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = width * state.pixelRatio
        ctx.lineCap = 'butt'
        ctx.setLineDash(dash ? dash.map((v) => v * state.pixelRatio) : [])
        ctx.beginPath()
        for (const seg of path.segments) {
          if (seg.type === 'ray') {
            const a = screenAngle(seg.bearing)
            ctx.moveTo(x, y)
            ctx.lineTo(x + Math.cos(a) * seg.length * k, y + Math.sin(a) * seg.length * k)
          } else {
            const [ox, oy] = path.localCentres ? seg.centre : [0, 0]
            // LocalCRS is screen-aligned, but this canvas turns with the view (clockwise by state.rotation).
            const cos = Math.cos(state.rotation)
            const sin = Math.sin(state.rotation)
            const cx = x + (ox * cos - oy * sin) * mm
            const cy = y + (-ox * sin - oy * cos) * mm
            const a0 = screenAngle(seg.start)
            const a1 = a0 + (seg.extent * Math.PI) / 180
            ctx.moveTo(cx + Math.cos(a0) * seg.radius * k, cy + Math.sin(a0) * seg.radius * k)
            ctx.arc(cx, cy, seg.radius * k, a0, a1, seg.extent < 0)
          }
        }
        ctx.stroke()
        ctx.restore()
      }
    })
  }

  private make(item: DrawItem): Style[] {
    const zIndex = item.priority
    switch (item.kind) {
      case 'fill':
        return [
          new Style({ zIndex, fill: new Fill({ color: this.color(item.ref, item.transparency) }) })
        ]
      case 'pattern':
        return [new Style({ zIndex, fill: new Fill({ color: this.pattern(item.ref) }) })]
      case 'line': {
        if (item.augmented) return [this.augmentedStyle(item, item.augmented)]
        const { color, width, dash } = this.lineLook(item)
        const stroke = new Style({ zIndex, stroke: new Stroke({ color, width, lineDash: dash }) })
        const symbols = this.lineSymbols(item)
        return symbols ? [stroke, symbols] : [stroke]
      }
      case 'point': {
        const ic = this.icon(item.ref)
        if (!ic) return []
        return [
          new Style({
            zIndex,
            image: new Icon({
              src: ic.src,
              anchor: ic.anchor,
              width: ic.size[0],
              height: ic.size[1],
              rotation: ((item.rotation ?? 0) * Math.PI) / 180,
              rotateWithView: false,
              // A layer that declutters its text must still draw every
              // symbol: S-52 never drops a buoy or a rock for space.
              declutterMode: 'none',
              displacement: [
                (item.offset?.[0] ?? 0) * PX_PER_MM,
                (item.offset?.[1] ?? 0) * PX_PER_MM
              ]
            })
          })
        ]
      }
      case 'text':
        return [
          new Style({
            zIndex,
            text: new Text({
              text: item.text,
              font: `${item.italic ? 'italic ' : ''}${(item.fontSize ?? 10) * PT_TO_PX}px Roboto, Arial, sans-serif`,
              fill: new Fill({ color: this.color(item.fontColor ?? 'CHBLK') }),
              textAlign: TEXT_ALIGN[item.hAlign ?? 'Start'],
              textBaseline: TEXT_BASELINE[item.vAlign ?? 'Baseline'],
              offsetX: (item.offset?.[0] ?? 0) * PX_PER_MM,
              offsetY: -(item.offset?.[1] ?? 0) * PX_PER_MM
            })
          })
        ]
      case 'coverage':
        // Coverages are images, drawn by coverage-fill.ts, not vector styles.
        return []
    }
  }
}

/** The pixel paths a line style renderer gets: one for a line, one per part of a multi-line or boundary. */
function pixelPaths(coords: unknown): number[][][] {
  if (!Array.isArray(coords) || !Array.isArray(coords[0])) return []
  return typeof coords[0][0] === 'number' ? [coords as number[][]] : (coords as number[][][])
}

/** The canvas, grown by `pad` pixels on each side, or none for a context without one. */
function canvasBox(ctx: CanvasRenderingContext2D, pad: number): Box | undefined {
  const canvas = ctx.canvas as HTMLCanvasElement | undefined
  return canvas ? [-pad, -pad, canvas.width + pad, canvas.height + pad] : undefined
}

type Box = [number, number, number, number]

/**
 * Points `first`, `first + step`, … pixels along a path, each with the angle of its segment, left out
 * outside `box`. OpenLayers keeps a segment's far ends when it crosses the view, so a path can be
 * much longer than the canvas: the repeats before a segment's visible part are skipped by counting,
 * which keeps them where they fall along the whole path.
 */
function alongPath(
  path: number[][],
  first: number,
  step: number,
  box?: Box
): [number, number, number][] {
  const out: [number, number, number][] = []
  let next = first
  let walked = 0
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1]
    const dx = path[i][0] - x0
    const dy = path[i][1] - y0
    const length = Math.hypot(dx, dy)
    if (!length) continue
    const inside = box ? clip(x0, y0, dx, dy, box) : [0, 1]
    if (inside) {
      const start = walked + inside[0] * length
      if (next < start) next += Math.ceil((start - next) / step) * step
      const angle = Math.atan2(dy, dx)
      const end = walked + inside[1] * length
      while (next <= end) {
        const t = (next - walked) / length
        out.push([x0 + dx * t, y0 + dy * t, angle])
        next += step
      }
    }
    walked += length
  }
  return out
}

/** The part of the segment from (x0, y0) by (dx, dy) inside `box`, as fractions of it (Liang-Barsky). */
function clip(
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  box: Box
): [number, number] | undefined {
  let t0 = 0
  let t1 = 1
  const edges: [number, number][] = [
    [-dx, x0 - box[0]],
    [dx, box[2] - x0],
    [-dy, y0 - box[1]],
    [dy, box[3] - y0]
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return undefined
    } else if (p < 0) {
      t0 = Math.max(t0, q / p)
    } else {
      t1 = Math.min(t1, q / p)
    }
  }
  return t0 <= t1 ? [t0, t1] : undefined
}

function modulo(a: number, b: number): number {
  return ((a % b) + b) % b
}

/** Canvas angle of a true bearing, clockwise from east; the layer's canvas applies the view's rotation. */
function screenAngle(bearing: number): number {
  return ((bearing - 90) * Math.PI) / 180
}

/**
 * Scale denominator shown at a Web Mercator resolution and latitude, for ScaleMinimum.
 * A pixel counts as the CSS pixel the symbols are sized by (PX_PER_MM), so 1:N on the
 * screen and a symbol's millimetres agree.
 */
export function scaleAt(resolution: number, latDeg: number): number {
  return resolution * Math.cos((latDeg * Math.PI) / 180) * PX_PER_MM * MM_PER_METRE
}
