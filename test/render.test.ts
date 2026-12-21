import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFeatures, PX_PER_MM, Stylist, type Catalogue } from '../src/render.ts'
import type { S101Dataset } from '../src/s101.ts'
import { parseInstructions } from '../src/instructions.ts'
import type Style from 'ol/style/Style.js'

// OpenLayers makes an image element for every icon; Node has none. This one loads at once.
class LoadedImage {
  onload: (() => void) | null = null
  addEventListener() {}
  removeEventListener() {}
  set src(_: string) {
    this.onload?.()
  }
}
Object.assign(globalThis, { Image: LoadedImage, HTMLImageElement: LoadedImage })

const catalogue = {
  palettes: { Day: { CHBLK: '#000000', CHMGD: '#c045d1' } },
  symbols: {
    BOYLAT13: '<svg viewBox="0 0 2 2"></svg>',
    EMRESAR1: '<svg viewBox="-0.32 -0.32 0.65 2.14"></svg>'
  },
  lineStyles: {
    RESARE51: {
      interval: 5.1,
      width: 0.64,
      color: 'CHMGD',
      dashes: [[2, 3]],
      symbols: [['EMRESAR1', 3.5]]
    }
  }
} as unknown as Catalogue

/** Where a line style's symbols land when its renderer draws `coords` at a pixel ratio of 1. */
function drawnSymbols(style: Style, coords: number[][] | number[][][]): number[][] {
  const at: number[][] = []
  let origin = [0, 0]
  let angle = 0
  const context = {
    save() {},
    restore() {},
    translate(x: number, y: number) {
      origin = [x, y]
    },
    rotate(a: number) {
      angle = a
    },
    drawImage() {
      at.push([...origin.map((v) => Math.round(v * 10) / 10), Math.round(angle * 1000) / 1000])
    }
  }
  const renderer = style.getRenderer()
  assert.ok(renderer)
  renderer(coords, { context, pixelRatio: 1 } as unknown as Parameters<typeof renderer>[1])
  return at
}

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

test("repeats a line style's symbols along the line, in step with its dashes and turned with it", () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const [stroke, symbols] = stylist.style(line)
  assert.deepEqual(
    stroke
      .getStroke()
      ?.getLineDash()
      ?.map((v) => Math.round((v / PX_PER_MM) * 100) / 100),
    [3, 2.1]
  )
  // Mid-dash, 1.5 mm after each dash starts, every 5.1 mm.
  assert.deepEqual(
    drawnSymbols(symbols, [
      [0, 0],
      [50, 0],
      [50, 30]
    ]),
    [
      [5.7, 0, 0],
      [24.9, 0, 0],
      [44.2, 0, 0],
      [50, 13.5, 1.571]
    ]
  )
})

test('draws the symbols on every part of a boundary', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const [, symbols] = stylist.style(line)
  const part = [
    [0, 0],
    [10, 0]
  ]
  assert.equal(drawnSymbols(symbols, [part, part]).length, 2)
})

test('a simple line style has no symbols', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('LineInstruction:_simple_')
  assert.equal(stylist.style(line).length, 1)
})
