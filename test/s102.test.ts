// S-102 depth grids, on a made-up dataset (tools/s102-fixture.py).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import h5wasm from 'h5wasm'
import { readS102 } from '../src/s102.ts'

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`data/s102/${name}`, import.meta.url)))
const SAMPLE = fixture('sample.h5')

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

test("takes each value's fill from the feature information", async () => {
  const [g] = (await readS102(fixture('other-fill.h5'))).grids
  assert.ok(Number.isNaN(g.depth[5]))
  assert.ok(Number.isNaN(g.uncertainty[5]))
  assert.equal(g.depth[4], 4)
  assert.equal(g.uncertainty[4], 0.5)
})

test('reads a file without the optional uncertainty, as GDAL writes one band', async () => {
  const [g] = (await readS102(fixture('depth-only.h5'))).grids
  assert.deepEqual(Array.from(g.depth.subarray(0, 4)), [1.5, 2, 2.5, 3])
  assert.ok(Number.isNaN(g.depth[5]))
  assert.equal(g.uncertainty.length, g.depth.length)
  assert.ok(g.uncertainty.every(Number.isNaN))
})

test('reads one dataset after another', async () => {
  const [a, b] = await Promise.all([readS102(SAMPLE), readS102(SAMPLE)])
  assert.deepEqual(Array.from(a.grids[0].depth), Array.from(b.grids[0].depth))
})

test('refuses a file that is not S-102, and does not keep it', async () => {
  const { FS } = await h5wasm.ready
  const files = () => (FS.readdir('/') as string[]).length
  const before = files()
  await assert.rejects(readS102(new Uint8Array([1, 2, 3])))
  assert.equal(files(), before)
})
