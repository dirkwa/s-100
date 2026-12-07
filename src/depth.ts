// Where an S-102 grid lies and its depth contours, so a plotter can draw the
// mariner's safety contour from the grid and redraw it when it changes. The
// grid's colours come from the S-102 portrayal (`coverage-fill.ts`).
import type { S102Grid } from './s102.ts'

/** West, south, east, north in degrees, around the grid's cells: each node is a cell's centre. */
export function gridExtent(grid: S102Grid): [number, number, number, number] {
  const [lon, lat] = grid.origin
  const [dx, dy] = grid.spacing
  return [lon - dx / 2, lat - dy / 2, lon + (grid.columns - 0.5) * dx, lat + (grid.rows - 0.5) * dy]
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
  const seen = new Set<string>()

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
    const a = at(r0, c0)
    const b = at(r1, c1)
    // A crossing on a node is that node's, whichever edge reaches it, so the lines through it join.
    if (a === level || b === level) {
      const [nr, nc] = a === level ? [r0, c0] : [r1, c1]
      const key = `${String(nr)},${String(nc)}`
      if (!points.has(key)) points.set(key, [lon0 + nc * dx, lat0 + nr * dy])
      return key
    }
    const key = `${String(r0)},${String(c0)},${r0 === r1 ? 'h' : 'v'}`
    if (!points.has(key)) {
      const t = (level - a) / (b - a)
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
        const p = edgePoint(r, c, a)
        const q = edgePoint(r, c, b)
        const pair = p < q ? `${p}|${q}` : `${q}|${p}`
        // Two cells share a segment along their common edge when its nodes lie on the level.
        if (p !== q && !seen.has(pair)) {
          seen.add(pair)
          segments.push([p, q])
        }
      }
    }
  }
  return chain(segments, points)
}

/** Joins segments that share an end into polylines. */
function chain(segments: [string, string][], points: Map<string, [number, number]>) {
  const byPoint = new Map<string, number[]>()
  segments.forEach(([a, b], i) => {
    for (const p of [a, b]) {
      const list = byPoint.get(p)
      if (list) list.push(i)
      else byPoint.set(p, [i])
    }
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
