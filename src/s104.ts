// S-104 water level (HDF5, S-100 Part 10c): heights and trends over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'

/** The values of `WaterLevel.trend`; 0 where the trend is unknown. */
export const WaterLevelTrend = { Unknown: 0, Decreasing: 1, Increasing: 2, Steady: 3 } as const

export interface WaterLevel {
  /** Metres above the dataset's vertical datum; NaN where there is no data. */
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
