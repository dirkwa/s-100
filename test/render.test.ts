import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFeatures, PX_PER_MM, scaleAt, Stylist, type Catalogue } from '../src/render.ts'
import type { S101Dataset } from '../src/s101.ts'
import { parseInstructions } from '../src/instructions.ts'
import type Style from 'ol/style/Style.js'

// OpenLayers makes an image element for every icon; Node has none. This one loads at once, unless
// a test holds the loads back.
const heldLoads: (() => void)[] = []
let holdLoads = false
let imagesMade = 0
class LoadedImage {
  onload: (() => void) | null = null
  constructor() {
    imagesMade++
  }
  addEventListener() {}
  removeEventListener() {}
  set src(_: string) {
    if (holdLoads) heldLoads.push(() => this.onload?.())
    else this.onload?.()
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

/**
 * Where a line style's symbols land when its renderer draws `coords`, on a canvas of `canvas` pixels
 * if given; `hit` draws them as hit detection does, at a display pixel ratio of 2.
 */
function drawnSymbols(
  style: Style,
  coords: number[][] | number[][][],
  { canvas, hit }: { canvas?: [number, number]; hit?: boolean } = {}
): number[][] {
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
    },
    canvas: canvas && { width: canvas[0], height: canvas[1] }
  }
  const renderer = hit ? style.getHitDetectionRenderer() : style.getRenderer()
  assert.ok(renderer)
  renderer(coords, { context, pixelRatio: hit ? 2 : 1 } as unknown as Parameters<
    typeof renderer
  >[1])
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

test('places symbols only near the canvas, where they fall along the whole line', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const [, symbols] = stylist.style(line)
  const far = [
    [-2e7, 50],
    [100, 50]
  ]
  const clipped = drawnSymbols(symbols, far, { canvas: [100, 100] })
  assert.ok(clipped.length < 10)
  const step = 5.1 * PX_PER_MM
  for (const [x] of clipped) {
    const fromStart = x + 2e7 - 5.7
    assert.ok(
      Math.abs(fromStart / step - Math.round(fromStart / step)) < 0.01,
      `${x} is off the repeat`
    )
    assert.ok(x > -10 && x < 110, `${x} is far off the canvas`)
  }
  assert.ok(clipped.some(([x]) => x > 0 && x < 100))
})

test('keeps a symbol whose pivot lies far outside it when the symbol reaches the canvas', () => {
  const offset = {
    ...catalogue,
    symbols: { ...catalogue.symbols, EMRESAR1: '<svg viewBox="10 0 1 1"></svg>' },
    lineStyles: {
      RESARE51: { ...catalogue.lineStyles.RESARE51, dashes: [], symbols: [['EMRESAR1', 0]] }
    }
  } as unknown as Catalogue
  const stylist = new Stylist(offset, 'Day')
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const [, symbols] = stylist.style(line)
  const path = [
    [-30, 50],
    [-10, 50]
  ]
  assert.ok(drawnSymbols(symbols, path, { canvas: [100, 100] }).length > 0)
})

test('hit detection draws the symbols in CSS pixels', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const [, symbols] = stylist.style(line)
  const coords = [
    [0, 0],
    [50, 0]
  ]
  assert.deepEqual(drawnSymbols(symbols, coords, { hit: true }), drawnSymbols(symbols, coords))
})

test('draws a line style symbol once its image has loaded, and asks for a redraw then', () => {
  const stylist = new Stylist(catalogue, 'Day')
  let redraws = 0
  stylist.onPatternReady = () => redraws++
  const [line] = parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')
  const coords = [
    [0, 0],
    [50, 0]
  ]
  holdLoads = true
  try {
    const [, symbols] = stylist.style(line)
    assert.deepEqual(drawnSymbols(symbols, coords), [])
    const made = imagesMade
    for (const load of heldLoads.splice(0)) load()
    assert.equal(redraws, 1)
    assert.equal(drawnSymbols(symbols, coords).length, 3)
    assert.equal(imagesMade, made)
  } finally {
    holdLoads = false
  }
})

test('a simple line style has no symbols', () => {
  const stylist = new Stylist(catalogue, 'Day')
  const [line] = parseInstructions('LineInstruction:_simple_')
  assert.equal(stylist.style(line).length, 1)
})

test('scaleAt counts a pixel as the CSS pixel symbols are sized by', () => {
  const metresPerPixel = 25.4 / 96 / 1000
  assert.equal(Math.round(scaleAt(metresPerPixel * 10_000, 0)), 10_000)
  assert.equal(Math.round(scaleAt(metresPerPixel * 20_000, 60)), 10_000)
})
