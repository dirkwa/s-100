// S-111 surface currents (HDF5, S-100 Part 10c): speed and direction over time.
import { fillToNaN, readMembers } from './hdf5.ts'
import { openTimeSeries } from './time-series.ts'
import type { TimeSeriesDataset } from './time-series.ts'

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
