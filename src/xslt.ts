// Runs an IHO S-100 XSLT portrayal catalogue (S-100 Part 9, as the S-104
// and S-111 catalogues are written) over a dataset, and reads the display
// list it writes into the same drawing items the Lua rules give.
import { Xslt, XmlParser, type XDocument, type XNode } from 'xslt-processor'
import type { CoverageLookup, CoverageSymbol, DrawItem, IntervalClosure } from './instructions.ts'

/** A feature as the rules see it: `<code id primitive>` with one child element per attribute. */
export interface XsltFeature {
  id: string
  code: string
  primitive: 'Point' | 'Curve' | 'Surface' | 'Coverage'
  /** A simple attribute's value, or its values where it has several. */
  attributes?: Partial<Record<string, string | number | (string | number)[]>>
}

const ELEMENT = 1
const ATTRIBUTE = 2
const TEXT = 3
const NAME = /^[A-Za-z_][\w.-]*$/

/** The dataset document the catalogue's `main.xsl` matches (`Dataset/Features/*`). */
export function xsltDataset(features: XsltFeature[]): string {
  const xml = features.map((f) => {
    const attributes = Object.entries(f.attributes ?? {})
      .flatMap(([name, value]) =>
        (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(
          (v) => `<${element(name)}>${escape(String(v))}</${name}>`
        )
      )
      .join('')
    return `<${element(f.code)} id="${escape(f.id)}" primitive="${f.primitive}">${attributes}</${f.code}>`
  })
  return `<Dataset><Features>${xml.join('')}</Features></Dataset>`
}

function element(name: string): string {
  if (!NAME.test(name)) throw new Error(`not an XML name: ${name}`)
  return name
}

function escape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Runs a catalogue's XSLT rules; `rules` maps rule file names to their text. */
export class XsltPortrayer {
  private readonly stylesheet: XDocument
  private readonly parser = new XmlParser()
  private readonly xslt = new Xslt()

  constructor(rules: Partial<Record<string, string>>, main = 'main.xsl') {
    this.stylesheet = included(this.parser, rules, main, new Set())
  }

  /** The drawing items of each feature, by feature id. */
  async portray(datasetXml: string): Promise<Map<string, DrawItem[]>> {
    const out = await this.xslt.xsltProcess(this.parser.xmlParse(datasetXml), this.stylesheet)
    return displayListItems(this.parser.xmlParse(out))
  }
}

const XSLT_NS = 'http://www.w3.org/1999/XSL/Transform'

/**
 * The stylesheet with its `xsl:include`s replaced by the top-level elements
 * of the files they name, which is what an include means; done here because
 * the rules come from a packed catalogue, not from URLs. Each element keeps
 * the namespace declarations of the stylesheet it came from.
 */
function included(
  parser: XmlParser,
  rules: Partial<Record<string, string>>,
  name: string,
  seen: Set<string>
): XDocument {
  const text = rules[name]
  if (text === undefined) throw new Error(`rule file ${name} missing from the catalogue`)
  if (seen.has(name)) throw new Error(`rule file ${name} includes itself`)
  const inner = new Set(seen).add(name)
  const doc = parser.xmlParse(text)
  const sheet = stylesheetElement(doc, name)
  for (const include of children(sheet).filter(isXslt('include'))) {
    const href = attribute(include, 'href')
    if (href === undefined) throw new Error(`an xsl:include in ${name} names no file`)
    const from = stylesheetElement(included(parser, rules, href, inner), href)
    const bindings = namespaceDeclarations(from)
    // The processor resolves prefixes in patterns and expressions from the
    // main stylesheet's element, so the bindings go there too.
    for (const [declaration, uri] of bindings) {
      const bound = attribute(sheet, declaration)
      if (bound === undefined) sheet.setAttribute(declaration, uri)
      else if (bound !== uri) {
        throw new Error(`${href} binds ${declaration} to ${uri}, ${name} to ${bound}`)
      }
    }
    for (const element of children(from)) {
      for (const [declaration, uri] of bindings) {
        if (!element.hasAttribute(declaration)) element.setAttribute(declaration, uri)
      }
      sheet.insertBefore(element, include)
      rehome(element, doc)
    }
    sheet.removeChild(include)
  }
  return doc
}

/** Moving a node leaves its subtree's document behind; the processor finds templates through it. */
function rehome(node: XNode, doc: XDocument): void {
  node.ownerDocument = doc
  for (const child of node.childNodes) rehome(child, doc)
}

function isXslt(localName: string) {
  return (node: XNode) => node.localName === localName && node.namespaceUri === XSLT_NS
}

function stylesheetElement(doc: XNode, name: string): XNode {
  const sheet = children(doc).find((n) => isXslt('transform')(n) || isXslt('stylesheet')(n))
  if (!sheet) throw new Error(`rule file ${name} is no XSLT stylesheet`)
  return sheet
}

function namespaceDeclarations(element: XNode): [string, string][] {
  return element.childNodes
    .filter((n) => n.nodeType === ATTRIBUTE && /^xmlns(:|$)/.test(n.nodeName))
    .map((n) => [n.nodeName, String(n.nodeValue)])
}

/**
 * A display list (S-100 Part 9 presentation model) as drawing items by
 * feature id. Point, line, area, text and coverage instructions are read;
 * the others are left out.
 */
export function displayListItems(doc: XNode): Map<string, DrawItem[]> {
  const items = new Map<string, DrawItem[]>()
  const list = children(doc)[0] as XNode | undefined
  for (const instruction of list ? children(list) : []) {
    const item = drawItem(instruction)
    const feature = text(child(instruction, 'featureReference'))
    if (!item || feature === undefined) continue
    const forFeature = items.get(feature)
    if (forFeature) forFeature.push(item)
    else items.set(feature, [item])
  }
  return items
}

function drawItem(node: XNode): DrawItem | undefined {
  const viewingGroup = number(child(node, 'viewingGroup'))
  const base = {
    viewingGroups: viewingGroup === undefined ? [] : [viewingGroup],
    priority: number(child(node, 'drawingPriority')) ?? 0,
    spatialRefs: []
  }
  switch (node.nodeName) {
    case 'pointInstruction': {
      const symbol = child(node, 'symbol')
      if (!symbol) return undefined
      return {
        ...base,
        kind: 'point',
        ref: attribute(symbol, 'reference') ?? '',
        rotation: Number(attribute(symbol, 'rotation') ?? 0)
      }
    }
    case 'lineInstruction': {
      const style = child(node, 'lineStyle')
      if (style) return { ...base, ...simpleLine(style) }
      const reference = child(node, 'lineStyleReference')
      const ref = reference && attribute(reference, 'reference')
      return ref === undefined ? undefined : { ...base, kind: 'line', ref }
    }
    case 'areaInstruction': {
      const fill = child(node, 'colorFill')
      const color = fill && child(fill, 'color')
      if (color) {
        return {
          ...base,
          kind: 'fill',
          ref: text(color) ?? '',
          transparency: Number(attribute(color, 'transparency') ?? 0)
        }
      }
      const reference = child(node, 'areaFillReference')
      const ref = reference && attribute(reference, 'reference')
      return ref === undefined ? undefined : { ...base, kind: 'pattern', ref }
    }
    case 'textInstruction': {
      const point = child(node, 'textPoint')
      const element = point && child(point, 'element')
      if (!point || !element) return undefined
      const offset = child(point, 'offset')
      const font = child(element, 'fontCharacteristics')
      return {
        ...base,
        kind: 'text',
        ref: '',
        text: text(child(element, 'text')) ?? '',
        fontSize: number(child(element, 'bodySize')) ?? 10,
        fontColor: text(child(element, 'foreground')) ?? 'CHBLK',
        italic: text(font && child(font, 'slant')) === 'Italic',
        hAlign: attribute(point, 'horizontalAlignment') ?? 'Start',
        vAlign: attribute(point, 'verticalAlignment') ?? 'Baseline',
        offset: offset ? [number(child(offset, 'x')) ?? 0, number(child(offset, 'y')) ?? 0] : [0, 0]
      }
    }
    case 'coverageInstruction': {
      const fill = child(node, 'coverageFill')
      const code = text(fill && child(fill, 'attributeCode'))
      if (!fill || code === undefined) return undefined
      return {
        ...base,
        kind: 'coverage',
        ref: code,
        attribute: code,
        lookups: children(fill)
          .filter((n) => n.nodeName === 'lookup')
          .map(lookup)
      }
    }
    default:
      return undefined
  }
}

/**
 * An inline line style as a simple line: its pen and its first dash, the
 * dash and gap repeating along the line as `intervalLength` lays them out.
 */
function simpleLine(style: XNode): Pick<DrawItem, 'kind' | 'ref' | 'width' | 'color' | 'dash'> {
  const pen = child(style, 'pen')
  const dash = child(style, 'dash')
  const interval = number(child(style, 'intervalLength')) ?? 0
  const length = number(dash && child(dash, 'length'))
  return {
    kind: 'line',
    ref: '_simple_',
    width: optional(pen && attribute(pen, 'width')) ?? 0.32,
    color: text(pen && child(pen, 'color')) ?? 'CHBLK',
    dash: length !== undefined && interval > length ? [length, interval - length] : undefined
  }
}

function lookup(node: XNode): CoverageLookup {
  const range = child(node, 'range')
  const color = child(node, 'color')
  const symbol = child(node, 'symbol')
  return {
    label: text(child(node, 'label')) ?? '',
    lower: optional(range && attribute(range, 'lower')),
    upper: optional(range && attribute(range, 'upper')),
    closure:
      (range && (attribute(range, 'closure') as IntervalClosure | undefined)) ?? 'closedInterval',
    ...(color && {
      color: text(color) ?? '',
      transparency: Number(attribute(color, 'transparency') ?? 0)
    }),
    ...(symbol && { symbol: coverageSymbol(symbol) })
  }
}

function coverageSymbol(node: XNode): CoverageSymbol {
  return {
    reference: attribute(node, 'reference') ?? '',
    rotationAttribute: text(child(node, 'rotationAttribute')),
    rotationFactor: number(child(node, 'rotationFactor')) ?? 1,
    scaleAttribute: text(child(node, 'scaleAttribute')),
    scaleFactor: number(child(node, 'scaleFactor')) ?? 1,
    defaultScaleFactor: optional(attribute(node, 'defaultScaleFactor')) ?? 1
  }
}

function children(node: XNode): XNode[] {
  return node.childNodes.filter((n) => n.nodeType === ELEMENT)
}

function child(node: XNode, name: string): XNode | undefined {
  return children(node).find((n) => n.nodeName === name)
}

function attribute(node: XNode, name: string): string | undefined {
  const value: unknown = node.getAttributeValue(name)
  return typeof value === 'string' ? value : undefined
}

function text(node: XNode | undefined): string | undefined {
  if (!node) return undefined
  const parts = node.childNodes.filter((n) => n.nodeType === TEXT).map((n) => String(n.nodeValue))
  return parts.length ? parts.join('').trim() : undefined
}

function number(node: XNode | undefined): number | undefined {
  return optional(text(node))
}

function optional(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isNaN(n) ? undefined : n
}
