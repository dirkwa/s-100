import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Feature from 'ol/Feature.js'
import Circle from 'ol/geom/Circle.js'
import LineString from 'ol/geom/LineString.js'
import MultiLineString from 'ol/geom/MultiLineString.js'
import MultiPoint from 'ol/geom/MultiPoint.js'
import Point from 'ol/geom/Point.js'
import Polygon from 'ol/geom/Polygon.js'
import { fromLonLat, toLonLat } from 'ol/proj.js'
import { Fill, Icon, Stroke, Style, Text } from 'ol/style.js'
import type { RuntimeManifest } from '../src/runtime.ts'
import type * as RenderModule from '../src/render.ts'
import type * as InstructionsModule from '../src/instructions.ts'

const out = mkdtempSync(join(tmpdir(), 's100-runtime-'))
execFileSync(process.execPath, [
  fileURLToPath(new URL('../tools/build-runtime.ts', import.meta.url)),
  out
])
const load = (name: string): Promise<unknown> => import(pathToFileURL(join(out, `${name}.js`)).href)

test.after(() => {
  rmSync(out, { recursive: true, force: true })
})

test('lists every module, the Lua engine and the major version as its API', () => {
  const manifest = JSON.parse(readFileSync(join(out, 'runtime.json'), 'utf8')) as RuntimeManifest
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string
  }
  assert.equal(manifest.version, pkg.version)
  assert.equal(manifest.api, Number(pkg.version.split('.')[0]))
  for (const m of ['render', 'worker', 's102', 'ol']) assert.ok(manifest.modules.includes(m))
  assert.ok(readFileSync(join(out, manifest.luaWasm)).length > 0)
})

test("draws with the page's OpenLayers classes", async () => {
  const ol = (await load('ol')) as { useOpenLayers: (parts: object) => void }
  ol.useOpenLayers({
    ...{ Feature, Circle, LineString, MultiLineString, MultiPoint, Point, Polygon },
    ...{ fromLonLat, toLonLat, Fill, Icon, Stroke, Style, Text }
  })
  const render = (await load('render')) as typeof RenderModule
  const { parseInstructions } = (await load('instructions')) as typeof InstructionsModule
  const items = new Map([
    ['f1', parseInstructions('ViewingGroup:26010;DrawingPriority:12;LineInstruction:RESARE51')]
  ])
  const geometry = {
    type: 'LineString' as const,
    lines: [
      [
        [166, -22],
        [166.1, -22.1]
      ] as [number, number][]
    ]
  }
  const { features } = render.buildGeometryFeatures([{ id: 'f1', code: 'RESARE', geometry }], items)
  assert.equal(features.length, 1)
  assert.ok(features[0] instanceof Feature)
  assert.ok(features[0].getGeometry() instanceof LineString)
})
