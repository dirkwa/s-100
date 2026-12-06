// An S-102 depth grid drawn the way S-52 shades depth areas, and its depth
// contours, so a plotter can show the grid with the mariner's own safety
// contour and redraw both when it changes.
import type { S102Grid } from './s102.ts'

/** The mariner's depths, in metres, as S-52 uses them for depth shades. */
export interface DepthContours {
  shallow: number
  safety: number
  deep: number
}

/** The S-52 colour tokens of the depth shades, from drying to deep water. */
export const DEPTH_SHADES = ['DEPIT', 'DEPVS', 'DEPMS', 'DEPMD', 'DEPDW'] as const
export type DepthShade = (typeof DEPTH_SHADES)[number]

/**
 * The shade of a depth (metres below the datum; negative dries). With two
 * shades only, water is shallow or deep at the safety contour.
 */
export function depthShade(depth: number, c: DepthContours, twoShades = false): DepthShade {
  if (depth < 0) return 'DEPIT'
  if (twoShades) return depth < c.safety ? 'DEPVS' : 'DEPDW'
  if (depth < c.shallow) return 'DEPVS'
  if (depth < c.safety) return 'DEPMS'
  if (depth < c.deep) return 'DEPMD'
  return 'DEPDW'
}

/** West, south, east, north in degrees, around the grid's cells: each node is a cell's centre. */
export function gridExtent(grid: S102Grid): [number, number, number, number] {
  const [lon, lat] = grid.origin
  const [dx, dy] = grid.spacing
  return [lon - dx / 2, lat - dy / 2, lon + (grid.columns - 0.5) * dx, lat + (grid.rows - 0.5) * dy]
}

export interface DepthImage {
  width: number
  height: number
  /** RGBA, row by row from the north; nodes without data are transparent. */
  data: Uint8ClampedArray<ArrayBuffer>
}

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i
const RGB = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,[^)]*)?\)$/i

function rgb(colour: string | undefined, token: string): [number, number, number] {
  const hex = colour ? HEX.exec(colour) : null
  if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]
  const css = colour ? RGB.exec(colour) : null
  if (css) return [Number(css[1]), Number(css[2]), Number(css[3])]
  throw new Error(`depth shade ${token}: no #rrggbb or rgb() colour`)
}

/**
 * The grid as an image, one pixel per node, in the shades' colours of a
 * palette (`Catalogue.palettes[name]`, or any colours as #rrggbb or rgb()).
 */
export function depthImage(
  grid: S102Grid,
  contours: DepthContours,
  palette: Partial<Record<string, string>>,
  twoShades = false
): DepthImage {
  const colours = Object.fromEntries(DEPTH_SHADES.map((t) => [t, rgb(palette[t], t)])) as Record<
    DepthShade,
    [number, number, number]
  >
  const { columns: width, rows: height, depth } = grid
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = height - 1 - y
    for (let x = 0; x < width; x++) {
      const d = depth[row * width + x]
      if (Number.isNaN(d)) continue
      const [r, g, b] = colours[depthShade(d, contours, twoShades)]
      const at = (y * width + x) * 4
      data[at] = r
      data[at + 1] = g
      data[at + 2] = b
      data[at + 3] = 255
    }
  }
  return { width, height, data }
}

type Edge = 'bottom' | 'right' | 'top' | 'left'

// Marching squares: per corner pattern (top-left 8, top-right 4,
// bottom-right 2, bottom-left 1; set where shallower than the contour), the
// edges each contour segment joins. The saddles 5 and 10 depend on the
// cell's centre and are decided where they occur.
const SEGMENTS: (Edge[][] | null)[] = [
  [],
  [['left', 'bottom']],
  [['bottom', 'right']],
  [['left', 'right']],
  [['right', 'top']],
  null,
  [['bottom', 'top']],
  [['left', 'top']],
  [['left', 'top']],
  [['bottom', 'top']],
  null,
  [['right', 'top']],
  [['left', 'right']],
  [['bottom', 'right']],
  [['left', 'bottom']],
  []
]

/**
 * The lines where the grid crosses `level` metres, as lon/lat polylines;
 * a closed line ends where it starts. Nodes without data stop a line.
 */
export function depthContour(grid: S102Grid, level: number): [number, number][][] {
  const { columns, rows, depth } = grid
  const [lon0, lat0] = grid.origin
  const [dx, dy] = grid.spacing
  const at = (r: number, c: number) => depth[r * columns + c]
  const points = new Map<string, [number, number]>()
  const segments: [string, string][] = []

  const edgePoint = (r: number, c: number, edge: Edge): string => {
    // Each edge by its lower-left node, so the cells on both sides name it alike.
    const [r0, c0, r1, c1] =
      edge === 'bottom'
        ? [r, c, r, c + 1]
        : edge === 'top'
          ? [r + 1, c, r + 1, c + 1]
          : edge === 'left'
            ? [r, c, r + 1, c]
            : [r, c + 1, r + 1, c + 1]
    const key = `${String(r0)},${String(c0)},${r0 === r1 ? 'h' : 'v'}`
    if (!points.has(key)) {
      const a = at(r0, c0)
      const t = (level - a) / (at(r1, c1) - a)
      points.set(key, [lon0 + (c0 + t * (c1 - c0)) * dx, lat0 + (r0 + t * (r1 - r0)) * dy])
    }
    return key
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const bl = at(r, c)
      const br = at(r, c + 1)
      const tr = at(r + 1, c + 1)
      const tl = at(r + 1, c)
      if (Number.isNaN(bl) || Number.isNaN(br) || Number.isNaN(tr) || Number.isNaN(tl)) continue
      const index =
        (tl < level ? 8 : 0) | (tr < level ? 4 : 0) | (br < level ? 2 : 0) | (bl < level ? 1 : 0)
      let pairs = SEGMENTS[index]
      if (!pairs) {
        // The shallow corners meet through the centre, or the deep ones do.
        const shallowMeet = (bl + br + tr + tl) / 4 < level
        const cutsTopLeftAndBottomRight = index === 5 ? shallowMeet : !shallowMeet
        pairs = cutsTopLeftAndBottomRight
          ? [
              ['bottom', 'right'],
              ['left', 'top']
            ]
          : [
              ['left', 'bottom'],
              ['right', 'top']
            ]
      }
      for (const [a, b] of pairs) {
        segments.push([edgePoint(r, c, a), edgePoint(r, c, b)])
      }
    }
  }
  return chain(segments, points)
}

/** Joins segments that share an end into polylines. */
function chain(segments: [string, string][], points: Map<string, [number, number]>) {
  const byPoint = new Map<string, number[]>()
  segments.forEach(([a, b], i) => {
    for (const p of [a, b]) byPoint.set(p, [...(byPoint.get(p) ?? []), i])
  })
  const used = new Uint8Array(segments.length)
  const next = (p: string): string | undefined => {
    const i = byPoint.get(p)?.find((s) => !used[s])
    if (i === undefined) return undefined
    used[i] = 1
    return segments[i][0] === p ? segments[i][1] : segments[i][0]
  }
  const lines: [number, number][][] = []
  // Open lines first, from their ends, so none is started in its middle.
  const starts = [...byPoint.keys()].filter((p) => byPoint.get(p)?.length === 1)
  for (const start of [...starts, ...segments.map(([a]) => a)]) {
    const keys = [start]
    for (let p = next(start); p !== undefined; p = next(p)) keys.push(p)
    if (keys.length > 1) lines.push(keys.map((k) => points.get(k) ?? [NaN, NaN]))
  }
  return lines
}
