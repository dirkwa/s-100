// A coverage drawn as its portrayal says (S-100 Part 9a `CoverageFill`):
// each node in the colour of the lookup entry its value falls in.
import type { CoverageLookup, CoverageSymbol } from './instructions.ts'

export interface CoverageImage {
  width: number
  height: number
  /** RGBA, row by row from the north; nodes without data or entry are transparent. */
  data: Uint8ClampedArray<ArrayBuffer>
}

/** Whether `value` lies in the entry's range. */
export function inLookup(value: number, e: CoverageLookup): boolean {
  const { lower = -Infinity, upper = Infinity } = e
  switch (e.closure) {
    case 'openInterval':
      return value > lower && value < upper
    case 'geLtInterval':
      return value >= lower && value < upper
    case 'gtLeInterval':
      return value > lower && value <= upper
    case 'closedInterval':
      return value >= lower && value <= upper
    case 'gtSemiInterval':
      return value > lower
    case 'geSemiInterval':
      return value >= lower
    case 'ltSemiInterval':
      return value < upper
    case 'leSemiInterval':
      return value <= upper
  }
}

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i
const RGB = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,[^)]*)?\)$/i

function rgb(colour: string | undefined, token: string): [number, number, number] {
  const hex = colour ? HEX.exec(colour) : null
  if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]
  const css = colour ? RGB.exec(colour) : null
  if (css) return [Number(css[1]), Number(css[2]), Number(css[3])]
  throw new Error(`colour ${token}: no #rrggbb or rgb() colour`)
}

/**
 * A grid of `columns` x `rows` values (row by row from the south, as S-100
 * stores them) as an image, one pixel per node, in the entries' colours of a
 * palette (`Catalogue.palettes[name]`). The first entry a value falls in wins.
 */
export function coverageImage(
  values: Float32Array,
  columns: number,
  rows: number,
  lookups: CoverageLookup[],
  palette: Partial<Record<string, string>>
): CoverageImage {
  const colours = lookups.map((e) => {
    if (e.color === undefined) return undefined
    const [r, g, b] = rgb(palette[e.color], e.color)
    // Part 9a transparency runs from 0 (opaque) to 1 (invisible).
    return [r, g, b, Math.round(255 * (1 - (e.transparency ?? 0)))]
  })
  const data = new Uint8ClampedArray(columns * rows * 4)
  for (let y = 0; y < rows; y++) {
    const row = rows - 1 - y
    for (let x = 0; x < columns; x++) {
      const v = values[row * columns + x]
      if (Number.isNaN(v)) continue
      const i = lookups.findIndex((e) => inLookup(v, e))
      const colour = i < 0 ? undefined : colours[i]
      if (colour) data.set(colour, (y * columns + x) * 4)
    }
  }
  return { width: columns, height: rows, data }
}

/** A coverage symbol placed at a node: which, turned clockwise from north by `rotation` degrees, and scaled. */
export interface PlacedSymbol {
  reference: string
  rotation: number
  scale: number
}

/**
 * The symbol at a node whose attributes are `values`, from the entry its
 * `attribute` value falls in, or none (no value, no entry, or an entry
 * without a symbol).
 */
export function coverageSymbol(
  values: Partial<Record<string, number>>,
  attribute: string,
  lookups: CoverageLookup[]
): PlacedSymbol | undefined {
  const v = values[attribute]
  if (v === undefined || Number.isNaN(v)) return undefined
  const symbol = lookups.find((e) => inLookup(v, e))?.symbol
  return symbol && placed(symbol, values)
}

/** None where the symbol turns with a value the node lacks: it would point nowhere. */
function placed(
  s: CoverageSymbol,
  values: Partial<Record<string, number>>
): PlacedSymbol | undefined {
  const turn = s.rotationAttribute === undefined ? 0 : values[s.rotationAttribute]
  if (turn === undefined || Number.isNaN(turn)) return undefined
  const size = s.scaleAttribute === undefined ? undefined : values[s.scaleAttribute]
  return {
    reference: s.reference,
    rotation: turn * s.rotationFactor,
    scale: size === undefined || Number.isNaN(size) ? s.defaultScaleFactor : size * s.scaleFactor
  }
}
