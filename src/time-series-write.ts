// Writes time series coverages (S-100 Part 10c) on a regular grid, laid out
// as GDAL's S-104 and S-111 writers lay them out, so GDAL, this package's
// reader and ECDIS read them alike, or at fixed stations (data coding
// format 1), which GDAL does not read. h5wasm writes no enumeration types,
// so the enumerated attributes are stored as their integer codes, and
// applies one filter to a dataset, so values are deflated without shuffle.
import h5wasm from 'h5wasm'
import type { Group } from 'h5wasm'
import type { H5File } from './hdf5.ts'

/** How the values came about (S-100 Part 10c `dataDynamicity`). */
export const DataDynamicity = {
  Observation: 1,
  AstronomicalPrediction: 2,
  AnalysisOrHybrid: 3,
  HydrodynamicForecast: 5
} as const

export type DataDynamicity = (typeof DataDynamicity)[keyof typeof DataDynamicity]

/** A regular lon/lat grid; nodes run row by row from the south-west node, as the reader gives them. */
export interface Grid {
  /** Longitude and latitude of the first node, the south-west corner. */
  origin: [number, number]
  /** Degrees between nodes, east and north. */
  spacing: [number, number]
  columns: number
  rows: number
}

/** Positions of fixed stations, one entry per station, in the order of the values. */
export interface Stations {
  longitude: ArrayLike<number>
  latitude: ArrayLike<number>
}

interface Timing {
  /** Each time's instant, as an ISO 8601 UTC time, in the order of the values. */
  times: string[]
  dataDynamicity: DataDynamicity
}

/**
 * One feature instance: values on a regular grid, or at fixed stations
 * (data coding format 1, one group per time). All instances of a file are
 * laid out alike, as the feature container states one data coding format.
 */
export type TimeSeriesInstance = Timing &
  ({ grid: Grid; stations?: undefined } | { stations: Stations; grid?: undefined })

/** One feature instance on a grid, with the file's issue time. */
export interface TimeSeriesOutput extends Timing {
  grid: Grid
  /** When the dataset was issued, as an ISO 8601 UTC time. */
  issued: string
}

/** Several feature instances in one file, such as one per data source. */
export interface TimeSeriesFile {
  /** When the dataset was issued, as an ISO 8601 UTC time. */
  issued: string
  series: TimeSeriesInstance[]
}

/** Values per time: one array per time, or a function asked for each time once, in order. */
export type StepValues<T extends Float32Array | Uint8Array = Float32Array> =
  T[] | ((time: number) => T)

/** `values` as a function of the time, checked to hold one array per time. */
export function stepValues<T extends Float32Array | Uint8Array>(
  values: StepValues<T>,
  times: number,
  what: string
): (time: number) => T {
  if (typeof values === 'function') {
    return values
  }
  if (values.length !== times) {
    throw new Error(`${String(values.length)} ${what} arrays for ${String(times)} times`)
  }
  return (time) => values[time]
}

/** One attribute of the feature (S-100 Part 10c Group_F): its code, name, unit, fill, type and limits. */
export interface FeatureAttribute {
  code: string
  name: string
  unit: string
  fill: string
  datatype: 'H5T_FLOAT' | 'H5T_ENUM'
  lower: string
  upper: string
  closure: string
}

/** One member of each node's record: its attribute, its storage and the value per node and time. */
export interface Member {
  attribute: FeatureAttribute
  dtype: '<f' | '<B'
  /** The values of every node of feature instance `series` (0 for the first) at a time; asked once per time, in order. */
  values: (time: number, series?: number) => Float32Array | Uint8Array
  /** Float values are rounded to multiples of this, so that they compress better. */
  precision?: number
  /** Rounded values reaching this wrap to 0, as directions do at 360. */
  period?: number
  /** Container attributes that get the smallest and largest value written, and their storage. */
  range?: { min: string; max: string; dtype: '<f' | '<d' }
}

export interface Feature {
  /** The feature container, such as `WaterLevel`. */
  name: string
  productSpecification: string
  /** Root attributes the product adds to the common ones. */
  rootAttributes: Attribute[]
  /** Feature container attributes the product adds. */
  containerAttributes: Attribute[]
  /** Feature container attributes for gridded values only. */
  gridAttributes?: Attribute[]
  /** Whether the product allows values at fixed stations; refused where not. */
  stations?: boolean
  members: Member[]
  /** Each member's uncertainty record (`name`, `value`); -1 for unknown. */
  uncertainty: string[]
}

export interface Attribute {
  name: string
  value: number | string
  dtype?: '<f' | '<d' | '<B' | '<I' | '<i'
}

// The fill value written in place of NaN, as Group_F states it.
export const FILL = -9999
const WGS84 = 4326
const FIXED_STATIONS = 1
const REGULAR_GRID = 2
const BARYCENTRE = 5
const LINEAR = 1
const DEFLATE_LEVEL = 6

let files = 0

/** The S-100 basic time (`20260101T000000Z`) of an ISO 8601 instant. */
export function basicTime(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) {
    throw new Error(`not a time: ${iso}`)
  }
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')
}

/**
 * Writes `feature` as an HDF5 file's bytes: one feature instance per
 * series. Values are asked for one time at a time and written at once, so
 * only the compressed file grows with the number of times.
 */
export async function writeTimeSeries(
  output: TimeSeriesOutput | TimeSeriesFile,
  feature: Feature
): Promise<Uint8Array> {
  const file = 'series' in output ? output : { issued: output.issued, series: [output] }
  checkFile(file, feature)
  const module = await h5wasm.ready
  const path = `/s100-write-${String(++files)}.h5`
  try {
    const h5 = new h5wasm.File(path, 'w')
    try {
      write(h5, file, feature)
    } finally {
      h5.close()
    }
    return module.FS.readFile(path)
  } finally {
    if (module.FS.analyzePath(path).exists) {
      module.FS.unlink(path)
    }
  }
}

function checkFile({ series }: TimeSeriesFile, feature: Feature): void {
  if (series.length === 0) {
    throw new Error('no series')
  }
  if (series.length > 99) {
    throw new Error(`${String(series.length)} series; a file holds at most 99`)
  }
  const atStations = series.filter((s) => s.stations !== undefined).length
  if (atStations > 0 && !feature.stations) {
    throw new Error(`${feature.productSpecification} has no values at fixed stations`)
  }
  if (atStations > 0 && atStations < series.length) {
    throw new Error('series of one file must all be on grids or all at stations')
  }
  for (const m of feature.members) {
    if (m.precision !== undefined && !(m.precision > 0 && Number.isFinite(m.precision))) {
      throw new Error(`${m.attribute.code}: precision must be a positive number`)
    }
  }
  series.forEach(checkSeries)
}

function checkSeries(series: TimeSeriesInstance): void {
  if (series.stations) {
    checkStations(series.stations)
  } else {
    checkGrid(series.grid)
  }
  const { times } = series
  if (times.length === 0) {
    throw new Error('no times')
  }
  if (times.some((t) => Number.isNaN(Date.parse(t)))) {
    throw new Error('times must be ISO 8601 instants')
  }
  // Compared as written: S-100 times are whole seconds, and basic times of one width sort as text.
  const written = times.map(basicTime)
  for (let i = 1; i < written.length; i++) {
    if (written[i] <= written[i - 1]) {
      throw new Error('times must increase by whole seconds')
    }
  }
}

function checkGrid({ columns, rows, spacing }: Grid): void {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) {
    throw new Error(`no grid of ${String(columns)} x ${String(rows)} nodes`)
  }
  if (!(spacing[0] > 0 && spacing[1] > 0)) {
    throw new Error('grid spacing must be positive')
  }
}

function checkStations({ longitude, latitude }: Stations): void {
  if (longitude.length === 0 || longitude.length !== latitude.length) {
    throw new Error(
      `${String(longitude.length)} station longitudes and ${String(latitude.length)} latitudes`
    )
  }
  for (let i = 0; i < longitude.length; i++) {
    if (!Number.isFinite(longitude[i]) || !(Math.abs(latitude[i]) <= 90)) {
      throw new Error(`station ${String(i)} has no position`)
    }
  }
}

type Bounds = [number, number, number, number]

/** A longitude in [-180, 180). */
function west180(lon: number): number {
  return lon >= -180 && lon < 180 ? lon : ((((lon + 180) % 360) + 360) % 360) - 180
}

/** A longitude in (-180, 180]. */
function east180(lon: number): number {
  return -west180(-lon)
}

/** Degrees eastward from `west`, at least 0. */
interface Arc {
  west: number
  span: number
}

/**
 * The smallest stretch of longitude holding every arc, as ISO 19115 bounds
 * (which S-100 uses): both in -180..180, west greater than east where it
 * crosses the antimeridian.
 */
function longitudeBounds(arcs: Arc[]): [number, number] {
  if (arcs.some((a) => a.span >= 360)) {
    return [-180, 180]
  }
  // Degrees east of the antimeridian, merged where they touch or overlap.
  const sorted = arcs
    .map((a) => ({ from: west180(a.west) + 180, span: a.span }))
    .sort((p, q) => p.from - q.from)
  const merged: { from: number; to: number }[] = []
  for (const { from, span } of sorted) {
    const last = merged[merged.length - 1] as { from: number; to: number } | undefined
    if (last && from <= last.to) {
      last.to = Math.max(last.to, from + span)
    } else {
      merged.push({ from, to: from + span })
    }
  }
  // An interval reaching past 360 swallows those it wraps onto.
  for (;;) {
    const last = merged[merged.length - 1]
    if (merged.length < 2 || last.to - 360 < merged[0].from) {
      break
    }
    last.to = Math.max(last.to, merged[0].to + 360)
    merged.shift()
  }
  const first = merged[0]
  const last = merged[merged.length - 1]
  if (last.to - first.from >= 360) {
    return [-180, 180]
  }
  // The bounds start after the widest gap and end before it.
  let widest = first.from + 360 - last.to
  let west = first.from
  let east = last.to
  for (let i = 1; i < merged.length; i++) {
    const gap = merged[i].from - merged[i - 1].to
    if (gap > widest) {
      widest = gap
      west = merged[i].from
      east = merged[i - 1].to + 360
    }
  }
  // Shifting by 180 and back costs a few ulps; bounds are written as float32.
  const westBound = west180(roundOff(west - 180))
  // A single longitude keeps one value; the conversions differ at ±180.
  const point = west === east || west === east - 360
  return [westBound, point ? westBound : east180(roundOff(east - 180))]
}

function roundOff(degrees: number): number {
  return Math.round(degrees * 1e9) / 1e9
}

/** The longitudes a series covers: its stations, or its grid's columns. */
function arcsOf(series: TimeSeriesInstance): Arc[] {
  if (series.stations) {
    return Array.from(series.stations.longitude, (west) => ({ west, span: 0 }))
  }
  const { origin, spacing, columns } = series.grid
  return [{ west: origin[0], span: (columns - 1) * spacing[0] }]
}

function latitudesOf(series: TimeSeriesInstance): [number, number] {
  if (series.stations) {
    const { latitude } = series.stations
    let south = Infinity
    let north = -Infinity
    for (let i = 0; i < latitude.length; i++) {
      south = Math.min(south, latitude[i])
      north = Math.max(north, latitude[i])
    }
    return [south, north]
  }
  const { origin, spacing, rows } = series.grid
  return [origin[1], origin[1] + (rows - 1) * spacing[1]]
}

/** Bounds of series together, from what they cover rather than from their own bounds. */
function boundsOf(series: TimeSeriesInstance[]): Bounds {
  const [west, east] = longitudeBounds(series.flatMap(arcsOf))
  const latitudes = series.map(latitudesOf)
  return [
    west,
    Math.min(...latitudes.map((l) => l[0])),
    east,
    Math.max(...latitudes.map((l) => l[1]))
  ]
}

function boundAttributes([west, south, east, north]: Bounds): Attribute[] {
  return [
    { name: 'westBoundLongitude', value: west, dtype: '<f' },
    { name: 'eastBoundLongitude', value: east, dtype: '<f' },
    { name: 'southBoundLatitude', value: south, dtype: '<f' },
    { name: 'northBoundLatitude', value: north, dtype: '<f' }
  ]
}

function write(file: H5File, output: TimeSeriesFile, feature: Feature): void {
  const bounds = output.series.map((series) => boundsOf([series]))
  const all = boundsOf(output.series)
  const issued = basicTime(output.issued)
  setAttributes(file, [
    { name: 'productSpecification', value: feature.productSpecification },
    { name: 'issueDate', value: issued.slice(0, 8) },
    { name: 'issueTime', value: issued.slice(9) },
    { name: 'horizontalCRS', value: WGS84, dtype: '<i' },
    ...boundAttributes(all),
    ...feature.rootAttributes
  ])
  groupF(file, feature)
  const gridded = output.series[0].grid !== undefined
  const container = file.create_group(feature.name)
  setAttributes(container, [
    { name: 'dataCodingFormat', value: gridded ? REGULAR_GRID : FIXED_STATIONS, dtype: '<B' },
    { name: 'dimension', value: 2, dtype: '<B' },
    ...(gridded ? [{ name: 'dataOffsetCode', value: BARYCENTRE, dtype: '<B' as const }] : []),
    { name: 'horizontalPositionUncertainty', value: -1, dtype: '<f' },
    { name: 'verticalUncertainty', value: -1, dtype: '<f' },
    { name: 'numInstances', value: output.series.length, dtype: '<I' },
    ...(gridded
      ? [
          { name: 'sequencingRule.type', value: LINEAR, dtype: '<B' as const },
          { name: 'sequencingRule.scanDirection', value: 'Longitude, Latitude' },
          ...(feature.gridAttributes ?? [])
        ]
      : []),
    ...feature.containerAttributes
  ])
  container.create_dataset({ name: 'axisNames', data: ['Latitude', 'Longitude'] })
  const ranges = feature.members.map(() => ({ min: Infinity, max: -Infinity }))
  output.series.forEach((series, index) => {
    const group = container.create_group(`${feature.name}.${String(index + 1).padStart(2, '0')}`)
    writeInstance(group, series, index, bounds[index], feature, ranges)
  })
  feature.members.forEach(({ range }, m) => {
    if (range) {
      const { min, max } = ranges[m]
      setAttributes(container, [
        { name: range.min, value: Number.isFinite(min) ? min : FILL, dtype: range.dtype },
        { name: range.max, value: Number.isFinite(max) ? max : FILL, dtype: range.dtype }
      ])
    }
  })
}

function writeInstance(
  group: Group,
  series: TimeSeriesInstance,
  index: number,
  bounds: Bounds,
  feature: Feature,
  ranges: { min: number; max: number }[]
): void {
  const times = series.times.map(basicTime)
  const { grid, stations } = series
  setAttributes(group, [
    { name: 'dataDynamicity', value: series.dataDynamicity, dtype: '<B' },
    ...(grid
      ? [
          { name: 'gridOriginLongitude', value: west180(grid.origin[0]), dtype: '<d' as const },
          { name: 'gridOriginLatitude', value: grid.origin[1], dtype: '<d' as const },
          { name: 'gridSpacingLongitudinal', value: grid.spacing[0], dtype: '<d' as const },
          { name: 'gridSpacingLatitudinal', value: grid.spacing[1], dtype: '<d' as const },
          { name: 'numPointsLongitudinal', value: grid.columns, dtype: '<I' as const },
          { name: 'numPointsLatitudinal', value: grid.rows, dtype: '<I' as const }
        ]
      : [{ name: 'numberOfStations', value: stations.longitude.length, dtype: '<I' as const }]),
    ...boundAttributes(bounds),
    ...(grid ? [{ name: 'startSequence', value: '0,0' }] : []),
    { name: 'numberOfTimes', value: times.length, dtype: '<I' },
    { name: 'numGRP', value: times.length, dtype: '<I' },
    { name: 'dateTimeOfFirstRecord', value: times[0] },
    { name: 'dateTimeOfLastRecord', value: times[times.length - 1] }
  ])
  group.create_dataset({
    name: 'uncertainty',
    data: new Map<string, unknown>([
      ['name', feature.uncertainty],
      ['value', new Float32Array(feature.uncertainty.length).fill(-1)]
    ]),
    dtype: [
      ['name', `S${String(width(feature.uncertainty))}`],
      ['value', '<f']
    ]
  })
  if (stations) {
    const positioning = group.create_group('Positioning')
    positioning.create_dataset({
      name: 'geometryValues',
      data: new Map<string, unknown>([
        ['longitude', Float64Array.from(stations.longitude, west180)],
        ['latitude', Float64Array.from(stations.latitude)]
      ]),
      dtype: [
        ['longitude', '<d'],
        ['latitude', '<d']
      ]
    })
  }
  const shape = grid ? [grid.rows, grid.columns] : [stations.longitude.length]
  const nodes = shape.reduce((a, b) => a * b, 1)
  times.forEach((time, t) => {
    const step = group.create_group(`Group_${String(t + 1).padStart(3, '0')}`)
    setAttributes(step, [{ name: 'timePoint', value: time }])
    step.create_dataset({
      name: 'values',
      data: new Map(
        feature.members.map((m, i) => [m.attribute.code, member(m, t, index, nodes, ranges[i])])
      ),
      dtype: feature.members.map((m) => [m.attribute.code, m.dtype]),
      shape,
      chunks: shape,
      compression: 'gzip',
      compression_opts: DEFLATE_LEVEL
    })
  })
}

function member(
  m: Member,
  time: number,
  series: number,
  nodes: number,
  range: { min: number; max: number }
): Float32Array | Uint8Array {
  const values = m.values(time, series)
  if (values.length !== nodes) {
    throw new Error(
      `${m.attribute.code}: ${String(values.length)} values at time ${String(time)}, not ${String(nodes)}`
    )
  }
  if (!(values instanceof Float32Array)) {
    return values
  }
  const { precision, period } = m
  const written = new Float32Array(nodes)
  for (let i = 0; i < nodes; i++) {
    let v = values[i]
    if (Number.isNaN(v)) {
      written[i] = FILL
      continue
    }
    // A precision the value cannot be rounded to in float32 leaves the value as it is.
    const steps = precision === undefined ? NaN : Math.round(v / precision)
    const rounded = precision === undefined ? NaN : Math.fround(steps * precision)
    if (Number.isFinite(rounded)) {
      v = period !== undefined && rounded >= period ? rounded - period : rounded
    }
    written[i] = v
    if (written[i] < range.min) range.min = written[i]
    if (written[i] > range.max) range.max = written[i]
  }
  return written
}

function groupF(file: H5File, feature: Feature): void {
  const group = file.create_group('Group_F')
  const columns: [keyof FeatureAttribute, string][] = [
    ['code', 'code'],
    ['name', 'name'],
    ['unit', 'uom.name'],
    ['fill', 'fillValue'],
    ['datatype', 'datatype'],
    ['lower', 'lower'],
    ['upper', 'upper'],
    ['closure', 'closure']
  ]
  const attributes = feature.members.map((m) => m.attribute)
  // Fixed-length strings: h5wasm writes no variable-length strings inside a compound.
  group.create_dataset({
    name: feature.name,
    data: new Map(columns.map(([key, column]) => [column, attributes.map((a) => a[key])])),
    dtype: columns.map(([key, column]) => [
      column,
      `S${String(width(attributes.map((a) => a[key])))}`
    ])
  })
  group.create_dataset({ name: 'featureCode', data: [feature.name] })
}

function width(texts: string[]): number {
  return Math.max(1, ...texts.map((t) => new TextEncoder().encode(t).length))
}

function setAttributes(object: H5File | Group, attributes: Attribute[]): void {
  for (const { name, value, dtype } of attributes) {
    if (typeof value === 'string') {
      object.create_attribute(name, value)
    } else {
      object.create_attribute(name, value, null, dtype ?? '<d')
    }
  }
}
