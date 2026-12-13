// S-104 water level (HDF5, S-100 Part 10c): heights and trends over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'
import { FILL, writeTimeSeries } from './time-series-write.ts'
import type { TimeSeriesOutput } from './time-series-write.ts'

/** The values of `WaterLevel.trend`; 0 where the trend is unknown. */
export const WaterLevelTrend = { Unknown: 0, Decreasing: 1, Increasing: 2, Steady: 3 } as const

export interface WaterLevel {
  /** Metres above the series' `verticalDatum`; NaN where there is no data. */
  height: Float32Array
  /** A `WaterLevelTrend` value per node. */
  trend: Uint8Array
}

export type S104Dataset = TimeSeriesDataset<WaterLevel>

/** Opens an S-104 dataset from its bytes; `close` it when done. */
export function openS104(bytes: Uint8Array): Promise<S104Dataset> {
  return openTimeSeries(bytes, 'WaterLevel', (module, records, fills) => {
    const { waterLevelHeight, waterLevelTrend } = readMembers(module, records, {
      waterLevelHeight: 'f32',
      waterLevelTrend: 'u8'
    })
    fillToNaN(waterLevelHeight, fills.get('waterLevelHeight'))
    return { height: waterLevelHeight, trend: waterLevelTrend }
  })
}

export interface WaterLevelOutput extends TimeSeriesOutput {
  /** The S-100 vertical datum code the heights are above, such as 23 (LAT) or 3 (MSL). */
  verticalDatum: number
  /** Metres above `verticalDatum` per node, one array per time; NaN where there is no data. */
  heights: Float32Array[]
  /** A `WaterLevelTrend` per node, one array per time; worked out from the heights where left out. */
  trends?: Uint8Array[]
  /** Metres per hour below which the level counts as steady; 0.2 where left out. */
  trendThreshold?: number
}

const HEIGHT_CS = 6499
const S100_DATUM = 1
const ABOVE_DATUM = 2
const NEAREST = 1
const COMMON_POINT_ALL = 4
const DEFAULT_TREND_THRESHOLD = 0.2
const HOUR_MS = 3_600_000

/** Writes an S-104 2.0 dataset on a regular grid as HDF5 bytes, for `openS104` and GDAL alike. */
export async function writeS104(output: WaterLevelOutput): Promise<Uint8Array> {
  const threshold = output.trendThreshold ?? DEFAULT_TREND_THRESHOLD
  const { heights } = output
  if (heights.length !== output.times.length) {
    throw new Error(
      `${String(heights.length)} height arrays for ${String(output.times.length)} times`
    )
  }
  const trends = output.trends ?? waterLevelTrends(heights, output.times, threshold)
  let min = Infinity
  let max = -Infinity
  for (const h of heights) {
    for (const v of h) {
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  return await writeTimeSeries(output, {
    name: 'WaterLevel',
    productSpecification: 'INT.IHO.S-104.2.0',
    rootAttributes: [
      { name: 'verticalCS', value: HEIGHT_CS, dtype: '<i' },
      { name: 'verticalCoordinateBase', value: ABOVE_DATUM, dtype: '<B' },
      { name: 'verticalDatumReference', value: S100_DATUM, dtype: '<B' },
      { name: 'verticalDatum', value: output.verticalDatum, dtype: '<i' },
      { name: 'waterLevelTrendThreshold', value: threshold, dtype: '<f' }
    ],
    containerAttributes: [
      { name: 'commonPointRule', value: COMMON_POINT_ALL, dtype: '<B' },
      { name: 'interpolationType', value: NEAREST, dtype: '<B' },
      { name: 'minDatasetHeight', value: Number.isFinite(min) ? min : FILL, dtype: '<f' },
      { name: 'maxDatasetHeight', value: Number.isFinite(max) ? max : FILL, dtype: '<f' }
    ],
    members: [
      {
        attribute: {
          code: 'waterLevelHeight',
          name: 'Water Level Height',
          unit: 'metre',
          fill: FILL.toFixed(2),
          datatype: 'H5T_FLOAT',
          lower: '-99.99',
          upper: '99.99',
          closure: 'closedInterval'
        },
        dtype: '<f',
        values: (t) => heights[t]
      },
      {
        attribute: {
          code: 'waterLevelTrend',
          name: 'Water Level Trend',
          unit: '',
          fill: '0',
          datatype: 'H5T_ENUM',
          lower: '',
          upper: '',
          closure: ''
        },
        dtype: '<B',
        values: (t) => trends[t]
      }
    ],
    uncertainty: ['uncertainty']
  })
}

/**
 * Each node's trend at each time from the rate between the neighbouring
 * times (one-sided at the ends): steady below `threshold` metres per hour.
 */
export function waterLevelTrends(
  heights: Float32Array[],
  times: string[],
  threshold: number
): Uint8Array[] {
  const instants = times.map((t) => Date.parse(t))
  return heights.map((_, t) => {
    const before = Math.max(0, t - 1)
    const after = Math.min(heights.length - 1, t + 1)
    const trend = new Uint8Array(heights[t].length)
    if (before === after) {
      return trend
    }
    const hours = (instants[after] - instants[before]) / HOUR_MS
    for (let i = 0; i < trend.length; i++) {
      const rate = (heights[after][i] - heights[before][i]) / hours
      trend[i] = Number.isNaN(rate)
        ? WaterLevelTrend.Unknown
        : rate === 0 || Math.abs(rate) < threshold
          ? WaterLevelTrend.Steady
          : rate > 0
            ? WaterLevelTrend.Increasing
            : WaterLevelTrend.Decreasing
    }
    return trend
  })
}
