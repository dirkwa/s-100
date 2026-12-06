// S-102 depth grids, on a made-up dataset (tools/s102-fixture.py).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readS102 } from '../src/s102.ts'

const SAMPLE = new Uint8Array(readFileSync(new URL('data/s102/sample.h5', import.meta.url)))

test('reads the depth grid with its geometry, no data as NaN', async () => {
  const ds = await readS102(SAMPLE)
  assert.equal(ds.productSpecification, 'INT.IHO.S-102.3.0.0')
  assert.equal(ds.issueDate, '20260101')
  assert.equal(ds.verticalDatum, 12)
  assert.equal(ds.grids.length, 1)
  const [g] = ds.grids
  assert.deepEqual([g.columns, g.rows], [4, 3])
  assert.deepEqual(g.origin, [10, 50])
  assert.deepEqual(g.spacing, [0.001, 0.001])
  assert.deepEqual(Array.from(g.depth.subarray(0, 4)), [1.5, 2, 2.5, 3])
  assert.ok(Number.isNaN(g.depth[5]))
  assert.ok(Number.isNaN(g.uncertainty[5]))
  assert.equal(g.uncertainty[0], 0.5)
  assert.equal(g.depth[11], 9)
})

test('reads one dataset after another', async () => {
  const [a, b] = await Promise.all([readS102(SAMPLE), readS102(SAMPLE)])
  assert.deepEqual(Array.from(a.grids[0].depth), Array.from(b.grids[0].depth))
})

test('refuses a file that is not S-102', async () => {
  await assert.rejects(readS102(new Uint8Array([1, 2, 3])))
})
