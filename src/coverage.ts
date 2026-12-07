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

/**
 * `20251117T061500Z` or `20251117T061500+0100` (ISO 8601 basic) as
 * `2025-11-17T06:15:00Z` or `2025-11-17T06:15:00+01:00`, which `Date.parse`
 * reads; a time without a zone is taken as UTC, as S-100 gives times.
 */
export function isoTime(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:Z|([+-]\d{2}):?(\d{2}))?$/.exec(value)
  if (!m) return value
  const [, hours, minutes] = [m[7], m[7] as string | undefined, m[8]]
  const zone = hours === undefined ? 'Z' : `${hours}:${minutes}`
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`
}

/** The index of the time nearest `instant` (ms since the epoch) among ISO 8601 `times`, basic or extended. */
export function nearestTime(times: string[], instant: number): number {
  let best = 0
  let bestGap = Infinity
  times.forEach((t, i) => {
    const gap = Math.abs(Date.parse(isoTime(t)) - instant)
    if (gap < bestGap) {
      best = i
      bestGap = gap
    }
  })
  return best
}
