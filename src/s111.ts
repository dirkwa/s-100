// S-111 surface currents (HDF5, S-100 Part 10c): speed and direction over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'
import { FILL, stepValues, writeTimeSeries } from './time-series-write.ts'
import type { StepValues, TimeSeriesInstance, TimeSeriesOutput } from './time-series-write.ts'

export interface SurfaceCurrent {
  /** Knots; NaN where there is no data. */
  speed: Float32Array
  /** Degrees true the current flows towards; NaN where there is no data. */
  direction: Float32Array
}

export type S111Dataset = TimeSeriesDataset<SurfaceCurrent>

/** Opens an S-111 dataset from its bytes; `close` it when done. */
export function openS111(bytes: Uint8Array): Promise<S111Dataset> {
  return openTimeSeries(bytes, 'SurfaceCurrent', (module, records, fills) => {
    const { surfaceCurrentSpeed, surfaceCurrentDirection } = readMembers(module, records, {
      surfaceCurrentSpeed: 'f32',
      surfaceCurrentDirection: 'f32'
    })
    fillToNaN(surfaceCurrentSpeed, fills.get('surfaceCurrentSpeed'))
    fillToNaN(surfaceCurrentDirection, fills.get('surfaceCurrentDirection'))
    return { speed: surfaceCurrentSpeed, direction: surfaceCurrentDirection }
  })
}

/** The water the currents describe: a layer's average, or the current at one depth or height. */
export type CurrentDepth =
  | {
      kind: 'layerAverage'
      /** The layer's thickness in metres below the surface. */ thickness: number
    }
  | {
      kind: 'heightOrDepth'
      /** Metres below `verticalDatum`. */
      depth: number
      /** The S-100 vertical datum code. */
      verticalDatum: number
    }

interface Currents<V> {
  /** Knots per node, per time; NaN where there is no data. */
  speeds: V
  /** Degrees true the current flows towards, per node, per time; NaN where there is no data. */
  directions: V
}

/** Values are rounded to multiples of these before they are written, so that they compress better. */
export interface CurrentPrecision {
  /** Knots, such as 0.01. */
  speed?: number
  /** Degrees, such as 1. */
  direction?: number
}

/** One feature instance of an S-111 file, on a grid or at fixed stations. */
/** Its values are one array per time, or a function asked for each time once, in order. */
export type SurfaceCurrentSeries = TimeSeriesInstance & Currents<StepValues>

/** An S-111 file with one feature instance on a grid. */
export interface SurfaceCurrentOutput extends TimeSeriesOutput, Currents<Float32Array[]> {
  depth: CurrentDepth
  precision?: CurrentPrecision
}

/** An S-111 file with several feature instances, such as one per data source. */
export interface SurfaceCurrentFile {
  /** When the dataset was issued, as an ISO 8601 UTC time. */
  issued: string
  depth: CurrentDepth
  series: SurfaceCurrentSeries[]
  precision?: CurrentPrecision
}

const HEIGHT_OR_DEPTH = 1
const LAYER_AVERAGE = 2
const ABOVE_DATUM = 2
const DEPTH_CS = 6498
const S100_DATUM = 1
const DISCRETE = 10
const COMMON_POINT_HIGH = 3

/**
 * Writes an S-111 2.0 dataset as HDF5 bytes, for `openS111` and, on a
 * grid, GDAL alike.
 */
export async function writeS111(
  output: SurfaceCurrentOutput | SurfaceCurrentFile
): Promise<Uint8Array> {
  const file = 'series' in output ? output : { ...output, series: [output] }
  const { depth, precision } = file
  const speeds = file.series.map((s) => stepValues(s.speeds, s.times.length, 'speed'))
  const directions = file.series.map((s) => stepValues(s.directions, s.times.length, 'direction'))
  const vertical =
    depth.kind === 'heightOrDepth'
      ? [
          { name: 'depthTypeIndex', value: HEIGHT_OR_DEPTH, dtype: '<B' as const },
          { name: 'surfaceCurrentDepth', value: depth.depth, dtype: '<f' as const },
          { name: 'verticalCS', value: DEPTH_CS, dtype: '<i' as const },
          { name: 'verticalDatumReference', value: S100_DATUM, dtype: '<B' as const },
          { name: 'verticalDatum', value: depth.verticalDatum, dtype: '<i' as const }
        ]
      : [
          { name: 'depthTypeIndex', value: LAYER_AVERAGE, dtype: '<B' as const },
          { name: 'surfaceCurrentDepth', value: depth.thickness, dtype: '<f' as const }
        ]
  return await writeTimeSeries(file, {
    name: 'SurfaceCurrent',
    stations: true,
    productSpecification: 'INT.IHO.S-111.2.0',
    rootAttributes: [
      ...vertical,
      { name: 'verticalCoordinateBase', value: ABOVE_DATUM, dtype: '<B' }
    ],
    containerAttributes: [{ name: 'commonPointRule', value: COMMON_POINT_HIGH, dtype: '<B' }],
    gridAttributes: [{ name: 'interpolationType', value: DISCRETE, dtype: '<B' }],
    members: [
      {
        attribute: {
          code: 'surfaceCurrentSpeed',
          name: 'Surface Current Speed',
          unit: 'knot',
          fill: FILL.toFixed(2),
          datatype: 'H5T_FLOAT',
          lower: '0.00',
          upper: '99.00',
          closure: 'geSemiInterval'
        },
        dtype: '<f',
        values: (t, s = 0) => speeds[s](t),
        precision: precision?.speed,
        range: { min: 'minDatasetCurrentSpeed', max: 'maxDatasetCurrentSpeed', dtype: '<d' }
      },
      {
        attribute: {
          code: 'surfaceCurrentDirection',
          name: 'Surface Current Direction',
          unit: 'degree',
          fill: FILL.toFixed(1),
          datatype: 'H5T_FLOAT',
          lower: '0.0',
          upper: '359.9',
          closure: 'closedInterval'
        },
        dtype: '<f',
        values: (t, s = 0) => directions[s](t),
        precision: precision?.direction,
        period: 360
      }
    ],
    uncertainty: ['surfaceCurrentSpeed', 'surfaceCurrentDirection']
  })
}
