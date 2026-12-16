// S-104 and S-111 written by this package and read back with its reader.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openS104, waterLevelTrends, writeS104, WaterLevelTrend } from '../src/s104.ts'
import { openS111, writeS111 } from '../src/s111.ts'
import type { SurfaceCurrentSeries } from '../src/s111.ts'
import { basicTime, DataDynamicity, writeTimeSeries } from '../src/time-series-write.ts'
import { attr, number, openH5 } from '../src/hdf5.ts'
import type { Group } from 'h5wasm'

const grid = {
  origin: [166.4, -22.3] as [number, number],
  spacing: [0.01, 0.005] as [number, number],
  columns: 3,
  rows: 2
}
const times = ['2026-12-13T00:00:00Z', '2026-12-13T01:00:00Z', '2026-12-13T02:00:00Z']
const issued = '2026-12-12T23:15:00Z'
const heights = (offset: number) =>
  Float32Array.from([1, 1.1, 1.2, 1.3, NaN, 1.5], (v) => v + offset)
const { Unknown, Increasing, Decreasing, Steady } = WaterLevelTrend

const waterLevels = (overrides: Partial<Parameters<typeof writeS104>[0]> = {}) =>
  writeS104({
    grid,
    times,
    issued,
    dataDynamicity: DataDynamicity.HydrodynamicForecast,
    verticalDatum: 23,
    heights: [heights(0), heights(0.5), heights(0.6)],
    ...overrides
  })

test('writes S-104 water levels that read back as written', async () => {
  const ds = await openS104(await waterLevels())
  try {
    assert.equal(ds.productSpecification, 'INT.IHO.S-104.2.0')
    assert.equal(ds.issueDate, '20261212')
    assert.equal(ds.issueTime, '231500Z')
    assert.equal(ds.verticalDatum, 23)
    assert.equal(ds.series.length, 1)
    const [s] = ds.series
    assert.deepEqual(s.geometry, { kind: 'grid', ...grid })
    assert.deepEqual(
      s.bounds.map((v) => Number(v.toFixed(3))),
      [166.4, -22.3, 166.42, -22.295]
    )
    assert.deepEqual(s.times, times)
    const second = s.read(1)
    assert.deepEqual(Array.from(second.height), Array.from(heights(0.5)))
    assert.ok(Number.isNaN(second.height[4]), 'no data stays NaN')
    assert.deepEqual(Array.from(second.trend), [2, 2, 2, 2, 0, 2])
    assert.deepEqual(Array.from(s.read(2).trend), [3, 3, 3, 3, 0, 3])
  } finally {
    ds.close()
  }
})

test('keeps the trends it is given', async () => {
  const given = [0, 1, 2].map(() => Uint8Array.from([1, 2, 3, 0, 1, 2]))
  const ds = await openS104(await waterLevels({ trends: given }))
  try {
    assert.deepEqual(Array.from(ds.series[0].read(0).trend), [1, 2, 3, 0, 1, 2])
  } finally {
    ds.close()
  }
})

test('works out trends from the rate between neighbouring times', () => {
  const series = [[0], [0.15], [0.5], [0.4], [NaN]].map((h) => Float32Array.from(h))
  const at = ['00', '01', '02', '03', '04'].map((h) => `2026-12-13T${h}:00:00Z`)
  const trends = waterLevelTrends(series, at, 0.2).map((t) => t[0])
  // 0.15 m/h at the start, 0.25 m/h, 0.125 m/h, NaN, NaN.
  assert.deepEqual(trends, [Steady, Increasing, Steady, Unknown, Unknown])
  assert.deepEqual(
    waterLevelTrends([Float32Array.from([2]), Float32Array.from([1])], at.slice(0, 2), 0.2).map(
      (t) => t[0]
    ),
    [Decreasing, Decreasing]
  )
  assert.deepEqual(
    waterLevelTrends([Float32Array.from([1])], at.slice(0, 1), 0.2).map((t) => t[0]),
    [Unknown],
    'one time has no trend'
  )
  assert.deepEqual(
    waterLevelTrends([Float32Array.from([1]), Float32Array.from([1])], at.slice(0, 2), 0).map(
      (t) => t[0]
    ),
    [Steady, Steady],
    'an unchanged level is steady even with no threshold'
  )
})

test('writes S-111 surface currents that read back as written', async () => {
  const speed = Float32Array.from([0.5, 1, NaN, 2, 3, 4])
  const direction = Float32Array.from([0, 90, NaN, 180, 270, 359.9])
  const ds = await openS111(
    await writeS111({
      grid,
      times: times.slice(0, 1),
      issued,
      dataDynamicity: DataDynamicity.AstronomicalPrediction,
      depth: { kind: 'layerAverage', thickness: 1 },
      speeds: [speed],
      directions: [direction]
    })
  )
  try {
    assert.equal(ds.productSpecification, 'INT.IHO.S-111.2.0')
    assert.equal(ds.verticalDatum, undefined)
    const [s] = ds.series
    assert.deepEqual(s.geometry, { kind: 'grid', ...grid })
    const values = s.read(0)
    assert.deepEqual(Array.from(values.speed), Array.from(speed))
    assert.deepEqual(Array.from(values.direction), Array.from(direction))
  } finally {
    ds.close()
  }
})

test('gives S-111 at a depth its vertical datum', async () => {
  const zeros = new Float32Array(6)
  const ds = await openS111(
    await writeS111({
      grid,
      times: times.slice(0, 1),
      issued,
      dataDynamicity: DataDynamicity.HydrodynamicForecast,
      depth: { kind: 'heightOrDepth', depth: 2, verticalDatum: 3 },
      speeds: [zeros],
      directions: [zeros]
    })
  )
  try {
    assert.equal(ds.verticalDatum, 3)
  } finally {
    ds.close()
  }
})

test('refuses a grid without nodes, times out of order and values that do not fit', async () => {
  await assert.rejects(waterLevels({ grid: { ...grid, columns: 0 } }), /no grid of 0 x 2 nodes/)
  await assert.rejects(waterLevels({ grid: { ...grid, spacing: [0, 0.1] } }), /spacing/)
  await assert.rejects(
    waterLevels({ times: [times[0], times[0], times[2]] }),
    /times must increase/
  )
  await assert.rejects(
    waterLevels({
      times: ['2026-12-13T12:00:00.100Z', '2026-12-13T12:00:00.900Z', '2026-12-13T12:00:01Z']
    }),
    /times must increase by whole seconds/
  )
  await assert.rejects(waterLevels({ times: ['tomorrow', times[1], times[2]] }), /ISO 8601/)
  await assert.rejects(
    waterLevels({ heights: [heights(0), heights(0)] }),
    /2 height arrays for 3 times/
  )
  await assert.rejects(
    waterLevels({ heights: [heights(0), heights(0), new Float32Array(5)] }),
    /waterLevelHeight: 5 values at time 2, not 6/
  )
  await assert.rejects(waterLevels({ times: [], heights: [] }), /no times/)
})

test('writes instants as S-100 basic times', () => {
  assert.equal(basicTime('2026-12-13T01:02:03Z'), '20261213T010203Z')
  assert.equal(basicTime('2026-12-13T12:00:00.250+11:00'), '20261213T010000Z')
  assert.throws(() => basicTime('noon'), /not a time/)
})

const stations = { longitude: [166.43, 166.45, 167.1], latitude: [-22.27, -22.3, -22.6] }

async function containerAttributes(bytes: Uint8Array, feature: string) {
  const h5 = await openH5(bytes)
  try {
    const { attrs } = h5.file.get(feature) as Group
    const values = new Map(Object.keys(attrs).map((name) => [name, attr(attrs, name)]))
    return (name: string) => values.get(name)
  } finally {
    h5.close()
  }
}

test('writes S-111 at fixed stations, one group per time', async () => {
  const bytes = await writeS111({
    issued,
    depth: { kind: 'layerAverage', thickness: 1 },
    series: [
      {
        stations,
        times: times.slice(0, 2),
        dataDynamicity: DataDynamicity.AstronomicalPrediction,
        speeds: [Float32Array.from([0.5, 1, NaN]), Float32Array.from([0.6, 1.1, 2])],
        directions: [Float32Array.from([10, 20, NaN]), Float32Array.from([11, 21, 31])]
      }
    ]
  })
  const ds = await openS111(bytes)
  try {
    const [s] = ds.series
    assert.deepEqual(s.geometry, {
      kind: 'points',
      longitude: Float64Array.from(stations.longitude),
      latitude: Float64Array.from(stations.latitude)
    })
    assert.deepEqual(
      s.bounds.map((v) => Number(v.toFixed(2))),
      [166.43, -22.6, 167.1, -22.27]
    )
    assert.deepEqual(s.times, times.slice(0, 2))
    assert.deepEqual(Array.from(s.read(1).speed), [0.6, 1.1, 2].map(Math.fround))
    assert.ok(Number.isNaN(s.read(0).direction[2]))
  } finally {
    ds.close()
  }
  const container = await containerAttributes(bytes, 'SurfaceCurrent')
  assert.equal(number(container('dataCodingFormat')), 1)
  assert.equal(container('interpolationType'), undefined, 'only gridded values interpolate')
  assert.equal(container('sequencingRule.type'), undefined)
  assert.equal(number(container('maxDatasetCurrentSpeed')), Math.fround(2))
})

test('writes one feature instance per series', async () => {
  const other = {
    origin: [167, -22.8] as [number, number],
    spacing: [0.1, 0.1] as [number, number],
    columns: 2,
    rows: 1
  }
  const bytes = await writeS111({
    issued,
    depth: { kind: 'layerAverage', thickness: 1 },
    series: [
      {
        grid,
        times: times.slice(0, 1),
        dataDynamicity: DataDynamicity.HydrodynamicForecast,
        speeds: [new Float32Array(6).fill(1)],
        directions: [new Float32Array(6)]
      },
      {
        grid: other,
        times: times.slice(1),
        dataDynamicity: DataDynamicity.AstronomicalPrediction,
        speeds: [Float32Array.from([3, 4]), Float32Array.from([5, 6])],
        directions: [new Float32Array(2), new Float32Array(2)]
      }
    ]
  })
  const ds = await openS111(bytes)
  try {
    assert.equal(ds.series.length, 2)
    assert.deepEqual(ds.series[1].geometry, { kind: 'grid', ...other })
    assert.deepEqual(ds.series[1].times, times.slice(1))
    assert.deepEqual(Array.from(ds.series[1].read(1).speed), [5, 6])
    assert.deepEqual(
      ds.series[0].bounds.map((v) => Number(v.toFixed(3))),
      [166.4, -22.8, 167.1, -22.295],
      'the file bounds hold every instance'
    )
  } finally {
    ds.close()
  }
  const container = await containerAttributes(bytes, 'SurfaceCurrent')
  assert.equal(number(container('numInstances')), 2)
  assert.equal(number(container('minDatasetCurrentSpeed')), 1)
  assert.equal(number(container('maxDatasetCurrentSpeed')), 6)
})

test('asks for the values a time at a time, each once and in order', async () => {
  const asked: number[] = []
  const all = [heights(0), heights(0.5), heights(0.6)]
  // One array filled again for every time, as a streaming source may do.
  const buffer = new Float32Array(6)
  const ds = await openS104(
    await writeS104({
      issued,
      verticalDatum: 23,
      series: [
        {
          grid,
          times,
          dataDynamicity: DataDynamicity.HydrodynamicForecast,
          heights: (t) => {
            asked.push(t)
            buffer.set(all[t])
            return buffer
          }
        }
      ]
    })
  )
  try {
    assert.deepEqual(asked, [0, 1, 2])
    const fromArrays = waterLevelTrends(all, times, 0.2)
    for (let t = 0; t < times.length; t++) {
      assert.deepEqual(Array.from(ds.series[0].read(t).height), Array.from(all[t]))
      assert.deepEqual(Array.from(ds.series[0].read(t).trend), Array.from(fromArrays[t]))
    }
  } finally {
    ds.close()
  }
})

test('rounds values to the precision asked for', async () => {
  const bytes = await writeS111({
    grid,
    times: times.slice(0, 1),
    issued,
    dataDynamicity: DataDynamicity.HydrodynamicForecast,
    depth: { kind: 'layerAverage', thickness: 1 },
    precision: { speed: 0.01, direction: 1 },
    speeds: [Float32Array.from([0.123, 0.126, 2.004, NaN, 0, 1.2345])],
    directions: [Float32Array.from([359.7, 0.4, 180.5, NaN, 12.49, 90])]
  })
  const ds = await openS111(bytes)
  try {
    const { speed, direction } = ds.series[0].read(0)
    assert.deepEqual(
      Array.from(speed).map((v) => Number(v.toFixed(4))),
      [0.12, 0.13, 2, NaN, 0, 1.23]
    )
    assert.deepEqual(Array.from(direction), [0, 0, 181, NaN, 12, 90], '360 wraps to 0')
  } finally {
    ds.close()
  }
  const container = await containerAttributes(bytes, 'SurfaceCurrent')
  assert.equal(Number(number(container('maxDatasetCurrentSpeed')).toFixed(4)), 2)
})

test('keeps values that rounding would lose to the float32 range', async () => {
  const ds = await openS104(
    await waterLevels({
      heights: [heights(0), heights(0), heights(0)],
      precision: Number.MIN_VALUE
    })
  )
  try {
    assert.deepEqual(Array.from(ds.series[0].read(0).height), Array.from(heights(0)))
  } finally {
    ds.close()
  }
  const largest = Float32Array.from([3.4e38, 1, 1, 1, 1, 1])
  const coarse = await openS104(
    await waterLevels({ heights: [largest, largest, largest], precision: 2e38 })
  )
  try {
    assert.equal(coarse.series[0].read(0).height[0], Math.fround(3.4e38), 'no rounding to Infinity')
  } finally {
    coarse.close()
  }
})

test('refuses mixed layouts, stations without positions and a bad precision', async () => {
  const at = (s: typeof stations) => ({
    stations: s,
    times: times.slice(0, 1),
    dataDynamicity: DataDynamicity.HydrodynamicForecast,
    speeds: [new Float32Array(s.longitude.length)],
    directions: [new Float32Array(s.longitude.length)]
  })
  const currents = (
    series: Parameters<typeof writeS111>[0] extends infer O
      ? O extends { series: infer S }
        ? S
        : never
      : never
  ) => writeS111({ issued, depth: { kind: 'layerAverage', thickness: 1 }, series })
  await assert.rejects(
    currents([
      at(stations),
      {
        ...at(stations),
        stations: undefined,
        grid,
        speeds: [new Float32Array(6)],
        directions: [new Float32Array(6)]
      }
    ]),
    /all be on grids or all at stations/
  )
  await assert.rejects(
    currents([at({ longitude: [1, 2], latitude: [1] })]),
    /2 station longitudes and 1 latitudes/
  )
  await assert.rejects(
    currents([at({ longitude: [1], latitude: [91] })]),
    /station 0 has no position/
  )
  await assert.rejects(currents([]), /no series/)
  await assert.rejects(
    waterLevels({ precision: 0 }),
    /waterLevelHeight: precision must be a positive number/
  )
  await assert.rejects(
    writeTimeSeries(
      { issued, series: [{ stations, times, dataDynamicity: DataDynamicity.Observation }] },
      {
        name: 'WaterLevel',
        productSpecification: 'INT.IHO.S-104.2.0',
        rootAttributes: [],
        containerAttributes: [],
        members: [],
        uncertainty: []
      }
    ),
    /INT.IHO.S-104.2.0 has no values at fixed stations/
  )
})

async function groupAttributes(bytes: Uint8Array, path: string) {
  const h5 = await openH5(bytes)
  try {
    const { attrs } = path === '/' ? h5.file : (h5.file.get(path) as Group)
    const values = new Map(Object.keys(attrs).map((name) => [name, attr(attrs, name)]))
    return (name: string) => values.get(name)
  } finally {
    h5.close()
  }
}

const boundsAt = async (bytes: Uint8Array, path: string) => {
  const a = await groupAttributes(bytes, path)
  return [
    'westBoundLongitude',
    'southBoundLatitude',
    'eastBoundLongitude',
    'northBoundLatitude'
  ].map((name) => Number(number(a(name)).toFixed(3)))
}

const antimeridianCurrents = (series: SurfaceCurrentSeries[]) =>
  writeS111({ issued, depth: { kind: 'layerAverage', thickness: 1 }, series })

const still = (nodes: number) => ({
  times: times.slice(0, 1),
  dataDynamicity: DataDynamicity.HydrodynamicForecast,
  speeds: [new Float32Array(nodes)],
  directions: [new Float32Array(nodes)]
})

test('states bounds across the antimeridian with west east of east', async () => {
  // Fiji: 178.5 E to 179.5 W
  const across = {
    origin: [178.5, -18] as [number, number],
    spacing: [0.5, 0.5] as [number, number],
    columns: 5,
    rows: 2
  }
  const bytes = await antimeridianCurrents([{ grid: across, ...still(10) }])
  assert.deepEqual(await boundsAt(bytes, '/'), [178.5, -18, -179.5, -17.5])
  assert.deepEqual(
    await boundsAt(bytes, '/SurfaceCurrent/SurfaceCurrent.01'),
    [178.5, -18, -179.5, -17.5]
  )
  const instance = await groupAttributes(bytes, '/SurfaceCurrent/SurfaceCurrent.01')
  assert.equal(number(instance('gridOriginLongitude')), 178.5)
})

test('writes longitudes in -180..180', async () => {
  const east = {
    origin: [190, -18] as [number, number],
    spacing: [0.5, 0.5] as [number, number],
    columns: 2,
    rows: 1
  }
  const bytes = await antimeridianCurrents([{ grid: east, ...still(2) }])
  const instance = await groupAttributes(bytes, '/SurfaceCurrent/SurfaceCurrent.01')
  assert.equal(number(instance('gridOriginLongitude')), -170)
  assert.deepEqual(await boundsAt(bytes, '/'), [-170, -18, -169.5, -18])
})

test('bounds stations on both sides of the antimeridian by the shorter way', async () => {
  const stations = { longitude: [179.8, -179.9, 179.5], latitude: [-17, -16.5, -16] }
  const bytes = await antimeridianCurrents([{ stations, ...still(3) }])
  assert.deepEqual(await boundsAt(bytes, '/'), [179.5, -17, -179.9, -16])
  const ds = await openS111(bytes)
  try {
    assert.deepEqual(
      Array.from((ds.series[0].geometry as { longitude: Float64Array }).longitude),
      stations.longitude
    )
  } finally {
    ds.close()
  }
})

test('joins instances on both sides of the antimeridian', async () => {
  const west = {
    origin: [179, -18] as [number, number],
    spacing: [0.5, 0.5] as [number, number],
    columns: 2,
    rows: 1
  }
  const east = {
    origin: [-180, -17] as [number, number],
    spacing: [0.5, 0.5] as [number, number],
    columns: 3,
    rows: 1
  }
  const bytes = await antimeridianCurrents([
    { grid: west, ...still(2) },
    { grid: east, ...still(3) }
  ])
  assert.deepEqual(await boundsAt(bytes, '/'), [179, -18, -179, -17])
})

test('bounds a grid around the world from -180 to 180', async () => {
  const world = {
    origin: [-180, 0] as [number, number],
    spacing: [10, 10] as [number, number],
    columns: 37,
    rows: 1
  }
  const bytes = await antimeridianCurrents([{ grid: world, ...still(37) }])
  assert.deepEqual(await boundsAt(bytes, '/'), [-180, 0, 180, 0])
})

test('bounds a point on the antimeridian as that point', async () => {
  const stations = { longitude: [180], latitude: [-17] }
  const atStation = await antimeridianCurrents([{ stations, ...still(1) }])
  assert.deepEqual(await boundsAt(atStation, '/'), [-180, -17, -180, -17])
  const column = {
    origin: [-180, -18] as [number, number],
    spacing: [0.5, 0.5] as [number, number],
    columns: 1,
    rows: 2
  }
  const atColumn = await antimeridianCurrents([{ grid: column, ...still(2) }])
  assert.deepEqual(await boundsAt(atColumn, '/'), [-180, -18, -180, -17.5])
})

test('bounds the file by the stations of all instances, not by their boxes', async () => {
  const spread = { longitude: [-100, 0, 120], latitude: [-10, -10, -10] }
  const dateline = { longitude: [180], latitude: [-11] }
  const bytes = await antimeridianCurrents([
    { stations: spread, ...still(3) },
    { stations: dateline, ...still(1) }
  ])
  assert.deepEqual(await boundsAt(bytes, '/'), [120, -11, 0, -10])
})
