// S-104 water level (HDF5, S-100 Part 10c): heights and trends over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'
import { FILL, stepValues, writeTimeSeries } from './time-series-write.ts'
import type { Grid, StepValues, TimeSeriesOutput } from './time-series-write.ts'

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

interface Levels<H, T> {
  /** Metres above the file's `verticalDatum` per node, per time; NaN where there is no data. */
  heights: H
  /** A `WaterLevelTrend` per node, per time; worked out from the heights where left out. */
  trends?: T
}

/**
 * One feature instance of an S-104 file; S-104 2.0 has water levels on a
 * regular grid only. Its values are one array per time, or a function asked
 * for each time once, in order.
 */
export interface WaterLevelSeries extends Levels<StepValues, StepValues<Uint8Array>> {
  grid: Grid
  times: string[]
  dataDynamicity: TimeSeriesOutput['dataDynamicity']
}

interface WaterLevelFileOptions {
  /** The S-100 vertical datum code the heights are above, such as 23 (LAT) or 3 (MSL). */
  verticalDatum: number
  /** Metres per hour below which the level counts as steady; 0.2 where left out. */
  trendThreshold?: number
  /** Heights are rounded to multiples of this many metres before they are written, such as 0.01. */
  precision?: number
}

/** An S-104 file with one feature instance. */
export interface WaterLevelOutput
  extends TimeSeriesOutput, Levels<Float32Array[], Uint8Array[]>, WaterLevelFileOptions {}

/** An S-104 file with several feature instances, such as one per data source. */
export interface WaterLevelFile extends WaterLevelFileOptions {
  /** When the dataset was issued, as an ISO 8601 UTC time. */
  issued: string
  series: WaterLevelSeries[]
}

const HEIGHT_CS = 6499
const S100_DATUM = 1
const ABOVE_DATUM = 2
const NEAREST = 1
const COMMON_POINT_ALL = 4
const DEFAULT_TREND_THRESHOLD = 0.2
const HOUR_MS = 3_600_000

/** Writes an S-104 2.0 dataset on a regular grid as HDF5 bytes, for `openS104` and GDAL alike. */
export async function writeS104(output: WaterLevelOutput | WaterLevelFile): Promise<Uint8Array> {
  const file = 'series' in output ? output : { ...output, series: [output] }
  const threshold = file.trendThreshold ?? DEFAULT_TREND_THRESHOLD
  const heights = file.series.map((s) =>
    keptAround(stepValues(s.heights, s.times.length, 'height'))
  )
  const trends = file.series.map((s, i) => {
    if (s.trends !== undefined) {
      return stepValues(s.trends, s.times.length, 'trend')
    }
    const instants = s.times.map((t) => Date.parse(t))
    return (t: number) => trendAt(heights[i], instants, t, threshold)
  })
  return await writeTimeSeries(file, {
    name: 'WaterLevel',
    productSpecification: 'INT.IHO.S-104.2.0',
    rootAttributes: [
      { name: 'verticalCS', value: HEIGHT_CS, dtype: '<i' },
      { name: 'verticalCoordinateBase', value: ABOVE_DATUM, dtype: '<B' },
      { name: 'verticalDatumReference', value: S100_DATUM, dtype: '<B' },
      { name: 'verticalDatum', value: file.verticalDatum, dtype: '<i' },
      { name: 'waterLevelTrendThreshold', value: threshold, dtype: '<f' }
    ],
    containerAttributes: [{ name: 'commonPointRule', value: COMMON_POINT_ALL, dtype: '<B' }],
    gridAttributes: [{ name: 'interpolationType', value: NEAREST, dtype: '<B' }],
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
        values: (t, s = 0) => heights[s](t),
        precision: file.precision,
        range: { min: 'minDatasetHeight', max: 'maxDatasetHeight', dtype: '<f' }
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
        values: (t, s = 0) => trends[s](t)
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
  return heights.map((_, t) => trendAt((i) => heights[i], instants, t, threshold))
}

function trendAt(
  heightAt: (time: number) => Float32Array,
  instants: number[],
  t: number,
  threshold: number
): Uint8Array {
  const before = Math.max(0, t - 1)
  const after = Math.min(instants.length - 1, t + 1)
  const trend = new Uint8Array(heightAt(t).length)
  if (before === after) {
    return trend
  }
  const earlier = heightAt(before)
  const later = heightAt(after)
  const hours = (instants[after] - instants[before]) / HOUR_MS
  for (let i = 0; i < trend.length; i++) {
    const rate = (later[i] - earlier[i]) / hours
    trend[i] = Number.isNaN(rate)
      ? WaterLevelTrend.Unknown
      : rate === 0 || Math.abs(rate) < threshold
        ? WaterLevelTrend.Steady
        : rate > 0
          ? WaterLevelTrend.Increasing
          : WaterLevelTrend.Decreasing
  }
  return trend
}

// Heights asked a time at a time are each asked once; a trend needs the times either side.
function keptAround(heightAt: (time: number) => Float32Array): (time: number) => Float32Array {
  const kept = new Map<number, Float32Array>()
  return (time) => {
    let heights = kept.get(time)
    if (heights === undefined) {
      // A copy, as a function may fill the same array for every time.
      heights = heightAt(time).slice()
      kept.set(time, heights)
      for (const t of kept.keys()) {
        if (t < time - 2) {
          kept.delete(t)
        }
      }
    }
    return heights
  }
}
