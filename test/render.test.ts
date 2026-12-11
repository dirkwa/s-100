import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFeatures, Stylist, type Catalogue } from '../src/render.ts'
import type { S101Dataset } from '../src/s101.ts'
import { parseInstructions } from '../src/instructions.ts'

// OpenLayers makes an image element for every icon; Node has none.
class NoImage {
  addEventListener() {}
  removeEventListener() {}
}
Object.assign(globalThis, { Image: NoImage, HTMLImageElement: NoImage })

const catalogue = {
  palettes: { Day: { CHBLK: '#000000' } },
  symbols: { BOYLAT13: '<svg viewBox="0 0 2 2"></svg>' }
} as unknown as Catalogue

test('keeps symbols when a layer declutters, and lets its text give way', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [point, text] = parseInstructions(
    'ViewingGroup:27010;DrawingPriority:24;PointInstruction:BOYLAT13;TextInstruction:No 12'
  )
  const [symbol] = stylist.style(point)
  const [label] = stylist.style(text)
  assert.equal(symbol.getImage()?.getDeclutterMode(), 'none')
  assert.equal(label.getText()?.getDeclutterMode(), undefined)
})

test("draws a feature's alike point symbols as one feature, the others apart", () => {
  const ds = {
    features: new Map([[1, { id: 1, code: 'Sounding', attrs: [], spas: [], inas: [], fasc: [] }]])
  } as unknown as S101Dataset
  const digit = (lon: number, symbol: string) =>
    `ViewingGroup:33010;DrawingPriority:18;AugmentedPoint:GeographicCRS,${lon},-22;PointInstruction:${symbol}`
  const { features } = buildFeatures(
    ds,
    new Map([
      [
        '1',
        [digit(166.1, 'SOUNDG11'), digit(166.2, 'SOUNDG11'), digit(166.3, 'SOUNDG12')].join(';')
      ]
    ])
  )
  const drawn = features.map((f) => [
    (f.get('item') as { ref: string }).ref,
    f.getGeometry()?.getType()
  ])
  assert.deepEqual(drawn, [
    ['SOUNDG11', 'MultiPoint'],
    ['SOUNDG12', 'Point']
  ])
})
