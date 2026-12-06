// Feature geometry from the spatial records, on GDAL's S-101 fixtures (see test/data/gdal/README.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readS101, RCNM } from '../src/s101.ts'
import { lineCoords } from '../src/geometry.ts'

const data = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./data/gdal/${name}`, import.meta.url)))

test('a curve runs from its begin point to its end point once', () => {
  const ds = readS101(data('curve_update.000'), [data('curve_update.001')])
  assert.deepEqual(lineCoords(ds, { rrnm: RCNM.curve, rrid: 1, ornt: 1 }), [
    [3, 50],
    [2.1, 49.1],
    [2, 49]
  ])
  assert.deepEqual(lineCoords(ds, { rrnm: RCNM.curve, rrid: 1, ornt: 2 }), [
    [2, 49],
    [2.1, 49.1],
    [3, 50]
  ])
})
