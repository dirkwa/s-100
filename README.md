# s-100

S-100 charts for Signal K: a reader for IHO S-100 datasets and the IHO
portrayal that draws them, for chart provider plugins and chart plotters.
[signalk-charts-provider-simple](https://github.com/dirkwa/signalk-charts-provider-simple)
serves S-100 exchange sets with it, and
[Freeboard-SK](https://github.com/SignalK/freeboard-sk) draws them with it.
Not for navigation.

## What it covers

| Product                                             | Read   | Drawn with the IHO catalogue                                 | Written     |
| --------------------------------------------------- | ------ | ------------------------------------------------------------ | ----------- |
| S-101 ENC (ISO 8211, with update files)             | `s101` | Lua rules, in a web worker                                   |             |
| S-102 bathymetric surface (HDF5)                    | `s102` | Lua rules, as a coverage image; own safety contour (`depth`) |             |
| S-104 water level (HDF5)                            | `s104` | XSLT rules                                                   | `writeS104` |
| S-111 surface currents (HDF5)                       | `s111` | XSLT rules                                                   | `writeS111` |
| S-122 marine protected areas and other GML products | `gml`  | XSLT (Edition 1.0) or Lua (Edition 2.0) rules                |             |

The IHO portrayal catalogues run unmodified: the Lua ones (S-100 Part 9a)
in [wasmoon](https://github.com/ceifa/wasmoon), Lua 5.4 in WebAssembly,
the XSLT ones in
[xslt-processor](https://github.com/DesignLiquido/xslt-processor). What
they emit becomes OpenLayers features and styles in the Day, Dusk or Night
palette. HDF5 is read and written with
[h5wasm](https://github.com/usnistgov/h5wasm). Everything is JavaScript
and WebAssembly, so it runs the same in Node and in the browser, with no
native build.

## Install

```sh
npm install @dirkwa/s-100
```

Each module is its own entry point, `@dirkwa/s-100/<module>`
(`@dirkwa/s-100/s101`, `@dirkwa/s-100/portray-client`, …), built to
JavaScript with type declarations; `@dirkwa/s-100/lua/host.lua` is the
portrayal host. OpenLayers is a peer dependency, needed only by `render`,
`geometry` and the worker client. Versions follow semantic versioning, so
`^1.0.0` takes every release without a breaking change.

## Use

The portrayal needs the IHO catalogues, which this package does not ship
(see [IHO material](#iho-material)). `buildCatalogue` packs a portrayal
catalogue and its feature catalogue into one JSON-safe object, from
whatever reads their files. A chart provider does that once and serves the
result; a plotter fetches it.

### Read a cell and pack the catalogue (Node)

```ts
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { buildCatalogue } from '@dirkwa/s-100/catalogue'
import { readS101 } from '@dirkwa/s-100/s101'

const require = createRequire(import.meta.url)
const catalogue = await buildCatalogue({
  readPortrayal: (path) => readFile(join(portrayalCatalogueDir, path), 'utf8'),
  featureCatalogue: await readFile('S-101_FC.xml', 'utf8'),
  hostLua: await readFile(require.resolve('@dirkwa/s-100/lua/host.lua'), 'utf8')
})

// A base cell with its update files, in order; the updates are merged in.
const cell = readS101(await readFile('101CA00P468N0712W.000'), [
  await readFile('101CA00P468N0712W.001')
])
console.log(cell.name, cell.edition, cell.features.size)
```

### Draw a cell in a plotter (browser)

Parsing and the Lua rules run in a web worker. Bundlers only bundle a
worker they find as `new Worker(new URL(...))` in the app's own code, so
the app has a one-line worker file, `s101.worker.ts`:

```ts
import '@dirkwa/s-100/worker'
```

```ts
import { PortrayalClient } from '@dirkwa/s-100/portray-client'
import { buildFeatures, Stylist, type Catalogue } from '@dirkwa/s-100/render'
import type { DrawItem } from '@dirkwa/s-100/instructions'

const client = new PortrayalClient(
  new Worker(new URL('./s101.worker.ts', import.meta.url), { type: 'module' })
)
// wasmoon's glue.wasm, copied from node_modules/wasmoon/dist/ to the app's assets.
await client.init(catalogue.rules, catalogue.hostLua, '/assets/glue.wasm')

// The mariner's settings are the catalogue's context parameters.
const params = catalogue.context.map((p) =>
  p.name === 'SafetyContour' ? { ...p, value: '10' } : p
)
const { ds, instructions } = await client.load(cellBytes, catalogue.fcLua, params)

const stylist = new Stylist(catalogue, 'Day')
source.addFeatures(buildFeatures(ds, instructions).features) // an OpenLayers VectorSource
layer.setStyle((f) => stylist.style(f.get('item') as DrawItem))

// A changed setting portrays the loaded cell again without parsing it.
const again = await client.rerun(params)
source.clear(true)
source.addFeatures(buildFeatures(ds, again.instructions).features)
```

Each feature carries its drawing item as `item`, with its viewing groups
and scale minimum, so the page decides what to show at which scale
(`scaleAt`). `client.release()` gives the Lua engine's memory back between
cells. `portrayal-cache` gives a key and a compact form for a cell's
portrayal, for a page that keeps portrayals (in IndexedDB, say) instead of
running the rules again; `client.parse` then reads the cell alone.

### Load it at run time from a chart provider (browser)

A plotter can draw with the library its chart provider ships instead of
bundling it, so a fix reaches the boat with the chart provider's update.
`dist/runtime/` (`@dirkwa/s-100/runtime/*`) holds every module above as an
ES module of its own, `glue.wasm`, and `runtime.json`
(`RuntimeManifest` in `runtime`): `api` (the major version), `version`,
`modules` and `luaWasm`. A provider serves the folder; the plotter loads
from it:

```ts
const base = new URL('runtime/1.5.0/', cellListUrl) // as the provider names it
const manifest = await (await fetch(new URL('runtime.json', base))).json()
if (manifest.api !== 1) throw new Error('unsupported S-100 runtime')
const load = (m: string) => import(/* @vite-ignore */ new URL(`${m}.js`, base).href)

// The runtime carries no OpenLayers: render draws with the page's classes.
const { useOpenLayers } = await load('ol')
useOpenLayers({
  Feature,
  Point,
  MultiPoint,
  LineString,
  MultiLineString,
  Polygon,
  Circle,
  fromLonLat,
  toLonLat,
  Fill,
  Icon,
  Stroke,
  Style,
  Text
})
const { buildFeatures, Stylist } = await load('render')
const { PortrayalClient } = await load('portray-client')
const client = new PortrayalClient(new URL('worker.js', base))
await client.init(catalogue.rules, catalogue.hostLua, new URL(manifest.luaWasm, base).href)
```

A browser starts a worker only from the page's own origin, so the provider
serves the runtime on the plotter's origin, as a Signal K server serves
both. A worker of the plotter's own loads modules the same way. Types come from
the package as a dev dependency (`import type`).

### Safety contour from S-102 depths

```ts
import { readS102 } from '@dirkwa/s-100/s102'
import { depthContour, gridExtent } from '@dirkwa/s-100/depth'

const s102 = await readS102(bytes)
for (const grid of s102.grids) {
  gridExtent(grid) // west, south, east, north
  const lines = depthContour(grid, 10) // lon/lat polylines at 10 m
}
```

The depth shades come from the S-102 catalogue's Lua rules
(`coverageImage` in `coverage-fill`).

### Write and read S-111 currents (a forecast plugin)

```ts
import { openS111, writeS111 } from '@dirkwa/s-100/s111'
import { DataDynamicity } from '@dirkwa/s-100/time-series-write'
import { nearestTime } from '@dirkwa/s-100/coverage'

const bytes = await writeS111({
  issued: '2026-12-20T18:00:00Z',
  grid: { origin: [166.2, -22.5], spacing: [0.01, 0.01], columns, rows },
  times,
  dataDynamicity: DataDynamicity.HydrodynamicForecast,
  depth: { kind: 'layerAverage', thickness: 1 },
  speeds, // knots per node, one Float32Array per time
  directions, // degrees true per node, one Float32Array per time
  precision: { speed: 0.01, direction: 1 }
})

const s111 = await openS111(bytes)
try {
  const [series] = s111.series
  const { speed, direction } = series.read(nearestTime(series.times, Date.now()))
} finally {
  s111.close()
}
```

`writeS104` and `openS104` do the same for water levels. Files on a grid
are laid out as GDAL 3.13's S-104 and S-111 writers lay them out, so GDAL
reads them too. A file can hold several feature instances (`series`); a
series entry also takes its values as a function of the time, asked once
per time in order, so a long forecast never sits in memory whole. S-111
can also be written at fixed stations.

## Not yet

- S-104 and S-111 data coding formats other than 1 (fixed stations), 2
  (regular grid) and 3 (ungeorectified grid): such a dataset is refused.
- Arcs and circles in GML products: a curve is read as straight segments
  between its positions.

## Developing

See [`docs/development.md`](docs/development.md) for the setup with the
IHO catalogues, the demo, the tests and the benchmark, and
[`AGENTS.md`](AGENTS.md) for the module map and the contracts.

## IHO material

The S-101 portrayal and feature catalogues are IHO material. Anything that
ships or uses them carries this notice (also in [`NOTICE`](NOTICE)):

> Material from IHO S-101 ENC Product Specification Edition 2.1.0. – November 2026 (Portrayal Catalogue & Feature Catalogue) is reproduced with the permission of the IHO Secretariat (Permission No 17/2026) acting for the International Hydrographic Organization (IHO), which does not accept responsibility for the correctness of the material as reproduced: in case of doubt, the IHO's authentic text shall prevail. The incorporation of material sourced from IHO shall not be construed as constituting an endorsement by IHO of this product.

The official version of both catalogues is the one in the
[IHO GI Registry](https://registry.iho.int).

## Licence

Apache-2.0
