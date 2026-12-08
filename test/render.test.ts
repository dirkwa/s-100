import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Stylist, type Catalogue } from '../src/render.ts'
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
