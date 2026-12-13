// S-111 surface currents (HDF5, S-100 Part 10c): speed and direction over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'
import { FILL, writeTimeSeries } from './time-series-write.ts'
import type { TimeSeriesOutput } from './time-series-write.ts'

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

export interface SurfaceCurrentOutput extends TimeSeriesOutput {
  depth: CurrentDepth
  /** Knots per node, one array per time; NaN where there is no data. */
  speeds: Float32Array[]
  /** Degrees true the current flows towards, per node, one array per time; NaN where there is no data. */
  directions: Float32Array[]
}

const HEIGHT_OR_DEPTH = 1
const LAYER_AVERAGE = 2
const ABOVE_DATUM = 2
const DEPTH_CS = 6498
const S100_DATUM = 1
const DISCRETE = 10
const COMMON_POINT_HIGH = 3

/** Writes an S-111 2.0 dataset on a regular grid as HDF5 bytes, for `openS111` and GDAL alike. */
export async function writeS111(output: SurfaceCurrentOutput): Promise<Uint8Array> {
  const { speeds, directions, depth } = output
  if (speeds.length !== output.times.length || directions.length !== output.times.length) {
    throw new Error(
      `speeds and directions must hold one array for each of the ${String(output.times.length)} times`
    )
  }
  let min = Infinity
  let max = -Infinity
  for (const s of speeds) {
    for (const v of s) {
      if (v < min) min = v
      if (v > max) max = v
    }
  }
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
  return await writeTimeSeries(output, {
    name: 'SurfaceCurrent',
    productSpecification: 'INT.IHO.S-111.2.0',
    rootAttributes: [
      ...vertical,
      { name: 'verticalCoordinateBase', value: ABOVE_DATUM, dtype: '<B' }
    ],
    containerAttributes: [
      { name: 'commonPointRule', value: COMMON_POINT_HIGH, dtype: '<B' },
      { name: 'interpolationType', value: DISCRETE, dtype: '<B' },
      { name: 'minDatasetCurrentSpeed', value: Number.isFinite(min) ? min : FILL, dtype: '<d' },
      { name: 'maxDatasetCurrentSpeed', value: Number.isFinite(max) ? max : FILL, dtype: '<d' }
    ],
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
        values: (t) => speeds[t]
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
        values: (t) => directions[t]
      }
    ],
    uncertainty: ['surfaceCurrentSpeed', 'surfaceCurrentDirection']
  })
}
