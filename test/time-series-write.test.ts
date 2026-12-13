// S-104 and S-111 written by this package and read back with its reader.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openS104, waterLevelTrends, writeS104, WaterLevelTrend } from '../src/s104.ts'
import { openS111, writeS111 } from '../src/s111.ts'
import { basicTime, DataDynamicity } from '../src/time-series-write.ts'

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
