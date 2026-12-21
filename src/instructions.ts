// S-100 Part 9a drawing instructions to a flat list of drawing items.

export type ItemKind = 'point' | 'line' | 'fill' | 'pattern' | 'text' | 'coverage'

export interface DrawItem {
  kind: ItemKind
  viewingGroups: number[]
  priority: number
  scaleMinimum?: number
  scaleMaximum?: number
  /** spatial ids replacing the feature geometry */
  spatialRefs: string[]
  /** Whether each of `spatialRefs` is drawn in its own direction (S-100 Part 9a `forward`); left out when all are. */
  spatialForward?: boolean[]
  augmentedPoint?: [number, number]
  ref: string
  color?: string
  transparency?: number
  width?: number
  dash?: number[]
  rotation?: number
  offset?: [number, number]
  fontSize?: number
  fontColor?: string
  italic?: boolean
  hAlign?: string
  vAlign?: string
  text?: string
  /** a path around the feature's point, for light sectors */
  augmented?: AugmentedPath
  /** `coverage`: the coverage attribute coloured, and how its values map to colours */
  attribute?: string
  lookups?: CoverageLookup[]
}

/** How a lookup entry's bounds hold (S-100 Part 9a, the closures of its intervals). */
export type IntervalClosure =
  | 'openInterval'
  | 'geLtInterval'
  | 'gtLeInterval'
  | 'closedInterval'
  | 'gtSemiInterval'
  | 'geSemiInterval'
  | 'ltSemiInterval'
  | 'leSemiInterval'

/** A coverage value range and its colour (`LookupEntry` and the `CoverageColor` before it) or its symbol. */
export interface CoverageLookup {
  label: string
  lower?: number
  upper?: number
  closure: IntervalClosure
  color?: string
  transparency?: number
  symbol?: CoverageSymbol
}

/** A symbol drawn at each node a lookup entry covers (S-100 Part 9 coverage symbols). */
export interface CoverageSymbol {
  reference: string
  /** The attribute whose value, times `rotationFactor`, turns the symbol clockwise from north. */
  rotationAttribute?: string
  rotationFactor: number
  /** The attribute whose value, times `scaleFactor`, scales the symbol; without it, `defaultScaleFactor`. */
  scaleAttribute?: string
  scaleFactor: number
  defaultScaleFactor: number
}

/** Angles are true bearings in degrees, a negative extent anticlockwise; lengths are metres on the ground when `geographic`, else millimetres on the screen. */
export type AugmentedSegment =
  | { type: 'ray'; bearing: number; length: number }
  | { type: 'arc'; centre: [number, number]; radius: number; start: number; extent: number }

/** `localCentres`: arc centres are millimetres from the feature's point (x right, y up), else they are not supported and arcs centre on the point. */
export interface AugmentedPath {
  segments: AugmentedSegment[]
  geographic: boolean
  localCentres?: boolean
}

export function parseInstructions(src: string): DrawItem[] {
  const items: DrawItem[] = []
  let vg: number[] = []
  let priority = 0
  let scaleMinimum: number | undefined
  let scaleMaximum: number | undefined
  let spatialRefs: string[] = []
  let spatialForward: boolean[] = []
  let augmentedPoint: [number, number] | undefined
  let simple: { width: number; color: string; dash?: number[] } = { width: 0.32, color: 'CHBLK' }
  let dash: number[] | undefined
  let interval: number
  let augmented: AugmentedPath | undefined
  let pendingSegments: AugmentedSegment[] = []
  let rotation = 0
  let offset: [number, number] = [0, 0]
  let fontSize = 10
  let fontColor = 'CHBLK'
  let italic = false
  let hAlign = 'Start'
  let vAlign = 'Baseline'
  let coverageColor = { color: '', transparency: 0 }
  let lookups: CoverageLookup[] = []

  const base = (kind: ItemKind, ref: string): DrawItem => ({
    kind,
    viewingGroups: vg,
    priority,
    scaleMinimum,
    scaleMaximum,
    spatialRefs,
    ...(spatialForward.includes(false) ? { spatialForward } : {}),
    augmentedPoint,
    ref
  })

  for (const part of src.split(';')) {
    const colon = part.indexOf(':')
    const cmd = colon < 0 ? part : part.slice(0, colon)
    const arg = colon < 0 ? '' : part.slice(colon + 1)
    const args = arg.split(',')
    switch (cmd) {
      case 'ViewingGroup':
        vg = args.map(Number).filter((n) => !Number.isNaN(n))
        break
      case 'DrawingPriority':
        priority = Number(arg)
        break
      case 'ScaleMinimum':
        scaleMinimum = Number(arg)
        break
      case 'ScaleMaximum':
        scaleMaximum = Number(arg)
        break
      case 'SpatialReference':
        spatialRefs = [...spatialRefs, args[0]]
        spatialForward = [...spatialForward, args[1] !== 'false']
        break
      case 'AugmentedPoint':
        augmentedPoint = [Number(args[1]), Number(args[2])]
        augmented = undefined
        break
      case 'ClearGeometry':
        spatialRefs = []
        spatialForward = []
        augmentedPoint = undefined
        augmented = undefined
        pendingSegments = []
        break
      case 'AugmentedRay':
        augmentedPoint = undefined
        augmented = {
          segments: [{ type: 'ray', bearing: Number(args[1]), length: Number(args[3]) }],
          geographic: args[2] === 'GeographicCRS'
        }
        break
      case 'ArcByRadius':
        pendingSegments = [
          ...pendingSegments,
          {
            type: 'arc',
            centre: [Number(args[0]) || 0, Number(args[1]) || 0],
            radius: Number(args[2]),
            start: args[3] ? Number(args[3]) : 0,
            extent: args[4] ? Number(args[4]) : 360
          }
        ]
        break
      case 'AugmentedPath':
        augmentedPoint = undefined
        augmented = pendingSegments.length
          ? {
              segments: pendingSegments,
              geographic: args[2] === 'GeographicCRS',
              localCentres: args[0] !== 'GeographicCRS'
            }
          : undefined
        pendingSegments = []
        break
      case 'LineStyle':
        if (args[0] === '_simple_') {
          interval = Number(args[1]) || 0
          simple = {
            width: Number(args[2]) || 0.32,
            color: args[3] || 'CHBLK',
            dash: dash && interval > dash[1] ? [dash[1], interval - dash[1]] : undefined
          }
        }
        dash = undefined
        break
      case 'Dash':
        dash = [Number(args[0]), Number(args[1])]
        break
      case 'Rotation':
        rotation = Number(args[1]) || 0
        break
      case 'LocalOffset':
        offset = [Number(args[0]) || 0, Number(args[1]) || 0]
        break
      case 'FontSize':
        fontSize = Number(arg)
        break
      case 'FontColor':
        fontColor = args[0]
        break
      case 'FontSlant':
        italic = arg === 'Italics'
        break
      case 'TextAlignHorizontal':
        hAlign = arg
        break
      case 'TextAlignVertical':
        vAlign = arg
        break
      case 'PointInstruction':
        items.push({ ...base('point', arg), rotation, offset })
        break
      case 'LineInstruction':
        if (arg === '_simple_') {
          items.push({
            ...base('line', arg),
            width: simple.width,
            color: simple.color,
            dash: simple.dash,
            augmented
          })
        } else items.push({ ...base('line', arg), augmented })
        break
      case 'ColorFill':
        items.push({ ...base('fill', args[0]), transparency: Number(args[1]) || 0 })
        break
      case 'AreaFillReference':
        items.push(base('pattern', arg))
        break
      case 'CoverageColor':
        coverageColor = { color: args[0], transparency: Number(args[1]) || 0 }
        break
      case 'LookupEntry':
        lookups = [
          ...lookups,
          {
            label: args[0],
            lower: bound(args[1]),
            upper: bound(args[2]),
            closure: args[3] as IntervalClosure,
            ...coverageColor
          }
        ]
        break
      case 'CoverageFill':
        items.push({ ...base('coverage', args[0]), attribute: args[0], lookups })
        lookups = []
        break
      case 'TextInstruction':
        items.push({
          ...base('text', ''),
          text: arg,
          fontSize,
          fontColor,
          italic,
          hAlign,
          vAlign,
          offset
        })
        break
    }
  }
  return items
}

function bound(text: string | undefined): number | undefined {
  return text === undefined || text === '' ? undefined : Number(text)
}
