// Coverage portrayal: the instructions a coverage rule emits, and the image they give.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coverageImage, inLookup } from '../src/coverage-fill.ts'
import { parseInstructions, type CoverageLookup } from '../src/instructions.ts'
import { coverageDatasetToLua } from '../src/lua-data.ts'
import { luaParameterType } from '../src/portray.ts'

// As the S-102 Portrayal Catalogue's BathymetryCoverage rule emits them, with four shades.
const S102 =
  'ViewingGroup:13030;DrawingPriority:3;DisplayPlane:UnderRadar;' +
  'CoverageColor:DEPIT,0;LookupEntry:Intertidal,,0,ltSemiInterval;' +
  'CoverageColor:DEPVS,0;LookupEntry:Shallow Water,0,2,geLtInterval;' +
  'CoverageColor:DEPMS,0;LookupEntry:Medium-Shallow Water,2,5,geLtInterval;' +
  'CoverageColor:DEPMD,0.5;LookupEntry:Medium-Deep Water,5,10,geLtInterval;' +
  'CoverageColor:DEPDW,0;LookupEntry:Deep Water,10,,geSemiInterval;' +
  'CoverageFill:depth'

test('reads a coverage fill with its lookup entries and their colours', () => {
  const [item] = parseInstructions(S102)
  assert.equal(item.kind, 'coverage')
  assert.equal(item.attribute, 'depth')
  assert.deepEqual(item.viewingGroups, [13030])
  assert.deepEqual(item.lookups?.[0], {
    label: 'Intertidal',
    lower: undefined,
    upper: 0,
    closure: 'ltSemiInterval',
    color: 'DEPIT',
    transparency: 0
  })
  assert.deepEqual(
    item.lookups.map((e) => [e.color, e.lower, e.upper, e.transparency]),
    [
      ['DEPIT', undefined, 0, 0],
      ['DEPVS', 0, 2, 0],
      ['DEPMS', 2, 5, 0],
      ['DEPMD', 5, 10, 0.5],
      ['DEPDW', 10, undefined, 0]
    ]
  )
})

test('holds each interval closure', () => {
  const e = (closure: CoverageLookup['closure']): CoverageLookup => ({
    label: '',
    lower: 1,
    upper: 2,
    closure,
    color: '',
    transparency: 0
  })
  const at = (closure: CoverageLookup['closure']) => [1, 1.5, 2].map((v) => inLookup(v, e(closure)))
  assert.deepEqual(at('openInterval'), [false, true, false])
  assert.deepEqual(at('geLtInterval'), [true, true, false])
  assert.deepEqual(at('gtLeInterval'), [false, true, true])
  assert.deepEqual(at('closedInterval'), [true, true, true])
  assert.deepEqual(at('gtSemiInterval'), [false, true, true])
  assert.deepEqual(at('geSemiInterval'), [true, true, true])
  assert.deepEqual(at('ltSemiInterval'), [true, true, false])
  assert.deepEqual(at('leSemiInterval'), [true, true, true])
})

test('colours one pixel per node, north up, without data or entry transparent', () => {
  const [{ lookups = [] }] = parseInstructions(S102)
  const palette = {
    DEPIT: '#000001',
    DEPVS: '#000002',
    DEPMS: '#000003',
    DEPMD: '#000004',
    DEPDW: 'rgb(0, 0, 5)'
  }
  // Rows from the south: [-1, 7], then [1, NaN].
  const image = coverageImage(Float32Array.of(-1, 7, 1, NaN), 2, 2, lookups, palette)
  assert.deepEqual([image.width, image.height], [2, 2])
  assert.deepEqual(Array.from(image.data), [0, 0, 2, 255, 0, 0, 0, 0, 0, 0, 1, 255, 0, 0, 4, 128])
  const none = coverageImage(Float32Array.of(3), 1, 1, lookups.slice(0, 1), palette)
  assert.deepEqual(Array.from(none.data), [0, 0, 0, 0])
  assert.throws(() => coverageImage(Float32Array.of(1), 1, 1, lookups, {}), /DEPIT/)
})

test('gives the rules coverage features and parameter types they accept', () => {
  assert.equal(
    coverageDatasetToLua([{ id: '1', code: 'BathymetryCoverage' }]),
    'DS={FI={"1"},F={["1"]={c="BathymetryCoverage",a={},sp={},ia={},fa={}},},I={},SP={},SF={}}'
  )
  assert.deepEqual(['Boolean', 'Double', 'String', 'Integer', 'real'].map(luaParameterType), [
    'boolean',
    'real',
    'text',
    'integer',
    'real'
  ])
})
