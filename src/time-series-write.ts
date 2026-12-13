// Writes time series coverages (S-100 Part 10c) on a regular grid, laid out
// as GDAL's S-104 and S-111 writers lay them out, so GDAL, this package's
// reader and ECDIS read them alike. h5wasm writes no enumeration types, so
// the enumerated attributes are stored as their integer codes.
import h5wasm from 'h5wasm'
import type { Group } from 'h5wasm'
import type { H5File } from './hdf5.ts'
import { nodeCount } from './coverage.ts'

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

export interface TimeSeriesOutput {
  grid: Grid
  /** Each time's instant, as an ISO 8601 UTC time, in the order of the values. */
  times: string[]
  dataDynamicity: DataDynamicity
  /** When the dataset was issued, as an ISO 8601 UTC time. */
  issued: string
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
  values: (time: number) => Float32Array | Uint8Array
}

export interface Feature {
  /** The feature container, such as `WaterLevel`. */
  name: string
  productSpecification: string
  /** Root attributes the product adds to the common ones. */
  rootAttributes: Attribute[]
  /** Feature container attributes the product adds. */
  containerAttributes: Attribute[]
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

/** Writes one feature instance of `feature` on `output.grid` as an HDF5 file's bytes. */
export async function writeTimeSeries(
  output: TimeSeriesOutput,
  feature: Feature
): Promise<Uint8Array> {
  checkOutput(output)
  const module = await h5wasm.ready
  const path = `/s100-write-${String(++files)}.h5`
  try {
    const file = new h5wasm.File(path, 'w')
    try {
      write(file, output, feature)
    } finally {
      file.close()
    }
    return module.FS.readFile(path)
  } finally {
    if (module.FS.analyzePath(path).exists) {
      module.FS.unlink(path)
    }
  }
}

function checkOutput({ grid, times }: TimeSeriesOutput): void {
  const { columns, rows, spacing } = grid
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) {
    throw new Error(`no grid of ${String(columns)} x ${String(rows)} nodes`)
  }
  if (!(spacing[0] > 0 && spacing[1] > 0)) {
    throw new Error('grid spacing must be positive')
  }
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

function write(file: H5File, output: TimeSeriesOutput, feature: Feature): void {
  const { grid } = output
  const [west, south] = grid.origin
  const east = west + (grid.columns - 1) * grid.spacing[0]
  const north = south + (grid.rows - 1) * grid.spacing[1]
  const issued = basicTime(output.issued)
  setAttributes(file, [
    { name: 'productSpecification', value: feature.productSpecification },
    { name: 'issueDate', value: issued.slice(0, 8) },
    { name: 'issueTime', value: issued.slice(9) },
    { name: 'horizontalCRS', value: WGS84, dtype: '<i' },
    { name: 'westBoundLongitude', value: west, dtype: '<f' },
    { name: 'eastBoundLongitude', value: east, dtype: '<f' },
    { name: 'southBoundLatitude', value: south, dtype: '<f' },
    { name: 'northBoundLatitude', value: north, dtype: '<f' },
    ...feature.rootAttributes
  ])
  groupF(file, feature)
  const container = file.create_group(feature.name)
  setAttributes(container, [
    { name: 'dataCodingFormat', value: REGULAR_GRID, dtype: '<B' },
    { name: 'dimension', value: 2, dtype: '<B' },
    { name: 'dataOffsetCode', value: BARYCENTRE, dtype: '<B' },
    { name: 'horizontalPositionUncertainty', value: -1, dtype: '<f' },
    { name: 'verticalUncertainty', value: -1, dtype: '<f' },
    { name: 'numInstances', value: 1, dtype: '<I' },
    { name: 'sequencingRule.type', value: LINEAR, dtype: '<B' },
    { name: 'sequencingRule.scanDirection', value: 'Longitude, Latitude' },
    ...feature.containerAttributes
  ])
  container.create_dataset({ name: 'axisNames', data: ['Latitude', 'Longitude'] })
  const instance = container.create_group(`${feature.name}.01`)
  const times = output.times.map(basicTime)
  setAttributes(instance, [
    { name: 'dataDynamicity', value: output.dataDynamicity, dtype: '<B' },
    { name: 'gridOriginLongitude', value: west, dtype: '<d' },
    { name: 'gridOriginLatitude', value: south, dtype: '<d' },
    { name: 'gridSpacingLongitudinal', value: grid.spacing[0], dtype: '<d' },
    { name: 'gridSpacingLatitudinal', value: grid.spacing[1], dtype: '<d' },
    { name: 'numPointsLongitudinal', value: grid.columns, dtype: '<I' },
    { name: 'numPointsLatitudinal', value: grid.rows, dtype: '<I' },
    { name: 'westBoundLongitude', value: west, dtype: '<f' },
    { name: 'eastBoundLongitude', value: east, dtype: '<f' },
    { name: 'southBoundLatitude', value: south, dtype: '<f' },
    { name: 'northBoundLatitude', value: north, dtype: '<f' },
    { name: 'startSequence', value: '0,0' },
    { name: 'numberOfTimes', value: times.length, dtype: '<I' },
    { name: 'numGRP', value: times.length, dtype: '<I' },
    { name: 'dateTimeOfFirstRecord', value: times[0] },
    { name: 'dateTimeOfLastRecord', value: times[times.length - 1] }
  ])
  instance.create_dataset({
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
  const nodes = nodeCount({ kind: 'grid', ...grid })
  times.forEach((time, index) => {
    const step = instance.create_group(`Group_${String(index + 1).padStart(3, '0')}`)
    setAttributes(step, [{ name: 'timePoint', value: time }])
    step.create_dataset({
      name: 'values',
      data: new Map(feature.members.map((m) => [m.attribute.code, member(m, index, nodes)])),
      dtype: feature.members.map((m) => [m.attribute.code, m.dtype]),
      shape: [grid.rows, grid.columns],
      chunks: [grid.rows, grid.columns],
      compression: 'gzip',
      compression_opts: DEFLATE_LEVEL
    })
  })
}

function member(m: Member, time: number, nodes: number): Float32Array | Uint8Array {
  const values = m.values(time)
  if (values.length !== nodes) {
    throw new Error(
      `${m.attribute.code}: ${String(values.length)} values at time ${String(time)}, not ${String(nodes)}`
    )
  }
  if (values instanceof Float32Array) {
    return values.map((v) => (Number.isNaN(v) ? FILL : v))
  }
  return values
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
