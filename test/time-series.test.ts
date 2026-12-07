// S-104 water levels and S-111 surface currents, on made-up datasets (tools/time-series-fixtures.py).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openS104, WaterLevelTrend } from '../src/s104.ts'
import { openS111 } from '../src/s111.ts'
import { nearestTime, nodeCount, nodePosition } from '../src/coverage.ts'
import { isoTime } from '../src/time-series.ts'

const sample = (product: string, name = 'sample') =>
  new Uint8Array(readFileSync(new URL(`data/${product}/${name}.h5`, import.meta.url)))

test('reads S-104 water levels on their grid, a time at a time', async () => {
  const ds = await openS104(sample('s104'))
  try {
    assert.equal(ds.productSpecification, 'INT.IHO.S-104.2.0')
    assert.equal(ds.issueTime, '000000Z')
    assert.equal(ds.verticalDatum, 12)
    assert.equal(ds.series.length, 1)
    const [s] = ds.series
    assert.deepEqual(
      s.bounds.map((v) => Number(v.toFixed(3))),
      [10, 50, 10.002, 50.001]
    )
    assert.deepEqual(s.geometry, {
      kind: 'grid',
      origin: [10, 50],
      spacing: [0.001, 0.001],
      columns: 3,
      rows: 2
    })
    assert.deepEqual(s.times, ['2026-01-01T00:00:00Z', '2026-01-01T00:30:00Z'])
    const first = s.read(0)
    assert.deepEqual(
      Array.from(first.height.subarray(0, 3)).map((v) => Number(v.toFixed(2))),
      [1, 1.1, 1.2]
    )
    assert.ok(Number.isNaN(first.height[4]))
    assert.deepEqual(Array.from(first.trend), Array(6).fill(WaterLevelTrend.Increasing))
    const second = s.read(1)
    assert.equal(Number(second.height[0].toFixed(2)), 1.5)
    assert.equal(second.trend[0], WaterLevelTrend.Decreasing)
    assert.throws(() => s.read(2))
  } finally {
    ds.close()
  }
})

test('reads S-111 surface currents at their positions', async () => {
  const ds = await openS111(sample('s111'))
  try {
    assert.equal(ds.verticalDatum, undefined)
    const [s] = ds.series
    const { geometry } = s
    if (geometry.kind !== 'points') {
      assert.fail(`expected points, got ${geometry.kind}`)
    }
    assert.deepEqual(Array.from(geometry.longitude), [10, 10.001, 10.002])
    assert.deepEqual(Array.from(geometry.latitude), [50, 50.0005, 50.001])
    const first = s.read(0)
    assert.deepEqual(Array.from(first.speed.subarray(0, 2)), [0.5, 1])
    assert.deepEqual(Array.from(first.direction.subarray(0, 2)), [90, 180])
    assert.ok(Number.isNaN(first.speed[2]))
    assert.ok(Number.isNaN(first.direction[2]))
    assert.deepEqual(Array.from(s.read(1).direction), [95, 185, 270])
  } finally {
    ds.close()
  }
})

test('cannot read after close, and closing twice is harmless', async () => {
  const ds = await openS111(sample('s111'))
  ds.close()
  ds.close()
  assert.throws(() => ds.series[0].read(0))
})

test('refuses another product or no HDF5 at all', async () => {
  await assert.rejects(openS111(sample('s104')), /not a SurfaceCurrent dataset/)
  await assert.rejects(openS104(new Uint8Array([1, 2, 3])))
})

test('turns S-100 time points into ISO 8601', () => {
  assert.equal(isoTime('20251117T061500Z'), '2025-11-17T06:15:00Z')
  assert.equal(isoTime('2025-11-17'), '2025-11-17')
  assert.equal(isoTime('20251117T061500-0330'), '2025-11-17T06:15:00-03:30')
  assert.equal(isoTime('20251117T061500'), '2025-11-17T06:15:00Z')
})

test('orders times by their instant and keeps an instance its own vertical datum', async () => {
  const ds = await openS104(sample('s104', 'odd'))
  try {
    assert.equal(ds.verticalDatum, 12)
    const [own, plain] = ds.series
    assert.equal(own.verticalDatum, 23)
    assert.equal(plain.verticalDatum, 12)
    assert.deepEqual(
      own.times,
      Array.from({ length: 10 }, (_, h) => `2026-01-01T0${String(h)}:00:00Z`)
    )
    const last = own.read(9)
    assert.equal(last.height[1], 9)
    assert.ok(Number.isNaN(last.height[0]), 'a fill of -9999.99 is no data')
  } finally {
    ds.close()
  }
})

test('reads no step outside the listed times', async () => {
  const ds = await openS104(sample('s104'))
  try {
    const [s] = ds.series
    for (const index of [-1, 0.5, NaN]) {
      assert.throws(() => s.read(index))
    }
  } finally {
    ds.close()
  }
})

test('refuses a grid without nodes and a projected grid', async () => {
  await assert.rejects(openS104(sample('s104', 'bad-grid')), /no grid of -3 x -2 nodes/)
  await assert.rejects(openS111(sample('s111', 'projected')), /horizontal CRS 32619/)
})

test('places grid nodes row by row from the south, and listed points as listed', () => {
  const grid = {
    kind: 'grid' as const,
    origin: [10, 50] as [number, number],
    spacing: [0.5, 0.25] as [number, number],
    columns: 3,
    rows: 2
  }
  assert.equal(nodeCount(grid), 6)
  assert.deepEqual(nodePosition(grid, 0), [10, 50])
  assert.deepEqual(nodePosition(grid, 4), [10.5, 50.25])
  const points = {
    kind: 'points' as const,
    longitude: Float64Array.from([1, 2]),
    latitude: Float64Array.from([3, 4])
  }
  assert.equal(nodeCount(points), 2)
  assert.deepEqual(nodePosition(points, 1), [2, 4])
})

test('finds the time nearest an instant', () => {
  const times = ['2025-11-17T06:00:00Z', '2025-11-17T06:15:00Z', '2025-11-17T06:30:00Z']
  assert.equal(nearestTime(times, Date.parse('2025-11-17T06:20:00Z')), 1)
  assert.equal(nearestTime(times, Date.parse('2025-11-18T00:00:00Z')), 2)
  assert.equal(
    nearestTime(['20251117T060000Z', '20251117T061500Z'], Date.parse('2025-11-17T06:14:00Z')),
    1,
    'ISO 8601 basic format'
  )
  assert.equal(
    nearestTime(
      ['20251117T060000+0000', '20251117T071500+0100'],
      Date.parse('2025-11-17T06:14:00Z')
    ),
    1,
    'basic format with an offset'
  )
  assert.equal(nearestTime(times, 0), 0)
})
