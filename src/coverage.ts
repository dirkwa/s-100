// Where a time series coverage's values lie, without HDF5: pages place and
// time the values a worker read, and need not load the reader for it.

export type CoverageGeometry =
  | {
      kind: 'grid'
      /** Longitude and latitude of the first node, the south-west corner. */
      origin: [number, number]
      /** Degrees between nodes, east and north. */
      spacing: [number, number]
      columns: number
      rows: number
    }
  | {
      kind: 'points'
      longitude: Float64Array
      latitude: Float64Array
    }

/** The longitude and latitude of a coverage's node, in the order its values run. */
export function nodePosition(geometry: CoverageGeometry, index: number): [number, number] {
  if (geometry.kind === 'points') {
    return [geometry.longitude[index], geometry.latitude[index]]
  }
  const column = index % geometry.columns
  const row = Math.floor(index / geometry.columns)
  return [
    geometry.origin[0] + column * geometry.spacing[0],
    geometry.origin[1] + row * geometry.spacing[1]
  ]
}

export function nodeCount(geometry: CoverageGeometry): number {
  return geometry.kind === 'points' ? geometry.longitude.length : geometry.columns * geometry.rows
}

/** The index of the time nearest `instant` (ms since the epoch) among ISO 8601 `times`. */
export function nearestTime(times: string[], instant: number): number {
  let best = 0
  let bestGap = Infinity
  times.forEach((t, i) => {
    const gap = Math.abs(Date.parse(t) - instant)
    if (gap < bestGap) {
      best = i
      bestGap = gap
    }
  })
  return best
}
