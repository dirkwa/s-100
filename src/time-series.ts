// Time series coverages (S-100 Part 10c): values for each node at each
// time, on a regular grid (data coding format 2) or at listed positions (3).
// S-104 water levels and S-111 surface currents are both kept this way.
import type { Dataset, Group } from 'h5wasm'
import { attr, fillValues, number, openH5, readMembers, text } from './hdf5.ts'
import type { H5File, H5Module, OpenH5 } from './hdf5.ts'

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

export interface TimeSeries<V> {
  /** West, south, east, north in degrees. */
  bounds: [number, number, number, number]
  /** Grid nodes run row by row from the south, points in the order listed. */
  geometry: CoverageGeometry
  /** The S-100 vertical datum code of its values: its own where it gives one, else the dataset's. */
  verticalDatum: number | undefined
  /** Each time's instant, as an ISO 8601 UTC time, oldest first. */
  times: string[]
  /** The values of every node at `times[index]`. */
  read: (index: number) => V
}

export interface TimeSeriesDataset<V> {
  productSpecification: string
  issueDate: string
  issueTime: string
  /** The S-100 vertical datum code, where the product gives one. */
  verticalDatum: number | undefined
  series: TimeSeries<V>[]
  /** Frees the dataset's memory; `read` fails after it. */
  close: () => void
}

/** One time's records as the product's arrays; `fills` holds each attribute's fill value. */
export type Values<V> = (module: H5Module, records: Dataset, fills: Map<string, number>) => V

const GRID = 2
const POINTS = 3
// Longitude and latitude in degrees, what `CoverageGeometry` and `bounds` give.
const WGS84 = 4326

/** `20251117T061500Z` as `2025-11-17T06:15:00Z`. */
export function isoTime(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : value
}

/**
 * Opens the time series coverages of `feature` (a feature container such as
 * `WaterLevel`). Values are read a time at a time, as a dataset holds days
 * of them.
 */
export async function openTimeSeries<V>(
  bytes: Uint8Array,
  feature: string,
  values: Values<V>
): Promise<TimeSeriesDataset<V>> {
  const h5 = await openH5(bytes)
  try {
    const { file } = h5
    const container = file.get(feature) as Group | null
    if (!container) {
      throw new Error(`not a ${feature} dataset`)
    }
    const format = number(attr(container.attrs, 'dataCodingFormat'))
    if (format !== GRID && format !== POINTS) {
      throw new Error(`${feature}: data coding format ${String(format)} is not supported`)
    }
    const crs = attr(file.attrs, 'horizontalCRS')
    if (crs !== undefined && number(crs) !== WGS84) {
      throw new Error(`${feature}: horizontal CRS ${String(number(crs))} is not supported`)
    }
    const bounds = boundsOf(file)
    const fills = fillValues(file, feature)
    const rootDatum = optionalNumber(attr(file.attrs, 'verticalDatum'))
    const series = container
      .keys()
      .filter((k) => k.startsWith(`${feature}.`))
      .sort()
      .map((k) =>
        instance(h5, container.get(k) as Group, format, bounds, rootDatum, (m, r) =>
          values(m, r, fills)
        )
      )
    return {
      productSpecification: text(attr(file.attrs, 'productSpecification')),
      issueDate: text(attr(file.attrs, 'issueDate')),
      issueTime: text(attr(file.attrs, 'issueTime')),
      verticalDatum: rootDatum,
      series,
      close: h5.close
    }
  } catch (err) {
    h5.close()
    throw err
  }
}

function boundsOf(file: H5File): [number, number, number, number] {
  const a = (name: string) => number(attr(file.attrs, name))
  return [
    a('westBoundLongitude'),
    a('southBoundLatitude'),
    a('eastBoundLongitude'),
    a('northBoundLatitude')
  ]
}

function optionalNumber(value: unknown): number | undefined {
  return value === undefined ? undefined : number(value)
}

function instance<V>(
  h5: OpenH5,
  group: Group,
  format: number,
  bounds: [number, number, number, number],
  rootDatum: number | undefined,
  values: (module: H5Module, records: Dataset) => V
): TimeSeries<V> {
  const geometry = format === GRID ? grid(group) : positions(h5.module, group)
  const nodes =
    geometry.kind === 'grid' ? geometry.columns * geometry.rows : geometry.longitude.length
  // Ordered by time, as group names need not be zero-padded.
  const steps = group
    .keys()
    .filter((k) => /^Group_\d+$/.test(k))
    .map((name) => ({
      name,
      time: isoTime(text(attr((group.get(name) as Group).attrs, 'timePoint')))
    }))
    .sort((p, q) => (p.time < q.time ? -1 : p.time > q.time ? 1 : 0))
  const groups = steps.map((s) => s.name)
  return {
    bounds,
    verticalDatum: optionalNumber(attr(group.attrs, 'verticalDatum')) ?? rootDatum,
    geometry,
    times: steps.map((s) => s.time),
    read: (index) => {
      const name = groups[index] as string | undefined
      const records = name === undefined ? null : (group.get(`${name}/values`) as Dataset | null)
      if (!records || records.metadata.total_size !== nodes) {
        throw new Error(`${group.path}: no ${String(nodes)} values at time ${String(index)}`)
      }
      return values(h5.module, records)
    }
  }
}

function grid(group: Group): CoverageGeometry {
  const a = (name: string) => number(attr(group.attrs, name))
  const columns = a('numPointsLongitudinal')
  const rows = a('numPointsLatitudinal')
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) {
    throw new Error(`${group.path}: no grid of ${String(columns)} x ${String(rows)} nodes`)
  }
  return {
    kind: 'grid',
    origin: [a('gridOriginLongitude'), a('gridOriginLatitude')],
    spacing: [a('gridSpacingLongitudinal'), a('gridSpacingLatitudinal')],
    columns,
    rows
  }
}

function positions(module: H5Module, group: Group): CoverageGeometry {
  const records = group.get('Positioning/geometryValues') as Dataset | null
  if (!records) {
    throw new Error(`${group.path}: no positions`)
  }
  const { longitude, latitude } = readMembers(module, records, {
    longitude: 'f64',
    latitude: 'f64'
  })
  return { kind: 'points', longitude, latitude }
}
