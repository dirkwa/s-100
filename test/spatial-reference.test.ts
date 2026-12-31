import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toLonLat } from 'ol/proj.js'
import type LineString from 'ol/geom/LineString.js'
import { buildFeatures } from '../src/render.ts'
import type { S101Dataset } from '../src/s101.ts'
import { parseInstructions } from '../src/instructions.ts'

const ds = {
  features: new Map([
    [1, { id: 1, code: 'DepthArea', attrs: [], spas: [], inas: [], fasc: [], masks: [] }]
  ]),
  curves: new Map([[7, { coords: [166, -22, 166.1, -22, 166.1, -22.1], inas: [] }]])
} as unknown as S101Dataset

function drawnLine(instructions: string): number[][] {
  const { features } = buildFeatures(ds, new Map([['1', instructions]]))
  const line = features[0].getGeometry() as LineString
  return line.getCoordinates().map((c) => toLonLat(c).map((v) => Math.round(v * 10) / 10))
}

test('marks a spatial reference against its own direction, and only then', () => {
  const [forward] = parseInstructions('SpatialReference:Curve|7;LineInstruction:_simple_')
  const [back] = parseInstructions('SpatialReference:Curve|7,false;LineInstruction:_simple_')
  assert.equal(forward.spatialForward, undefined)
  assert.deepEqual(back.spatialForward, [false])
})

test('draws a curve referenced against its own direction the other way round', () => {
  assert.deepEqual(drawnLine('SpatialReference:Curve|7;LineInstruction:_simple_'), [
    [166, -22],
    [166.1, -22],
    [166.1, -22.1]
  ])
  assert.deepEqual(drawnLine('SpatialReference:Curve|7,false;LineInstruction:_simple_'), [
    [166.1, -22.1],
    [166.1, -22],
    [166, -22]
  ])
})
