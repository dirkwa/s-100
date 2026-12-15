# s-100

S-100 charts for Signal K: a reader for IHO S-100 datasets and the IHO
portrayal that draws them, for chart provider plugins and chart plotters.

**Status: proof of concept.** It reads S-101 ENC cells and draws them with
the official IHO S-101 portrayal catalogue, unmodified, in the browser.
Not for navigation.

## What it does

- `src/iso8211.ts`, `src/s101.ts`: ISO 8211 reader and the S-101 dataset
  (features, information types, attributes, spatial records).
- `src/s101-records.ts`, `src/s101-update.ts`: update files (`.001`,
  `.002`, ...) merged into their base cell as S-100 Part 10a describes:
  records inserted, deleted or modified, down to single attributes,
  associations and coordinates; a cancelled cell is left empty. An update
  that does not fit the cell is rejected with an error. The demo loads the
  updates it finds beside a cell.
- `src/lua-data.ts`, `lua/host.lua`, `src/portray.ts`: runs the catalogue's
  Lua rules (S-100 Part 9a) in [wasmoon](https://github.com/ceifa/wasmoon)
  (Lua 5.4 in WebAssembly). The dataset is handed to Lua as tables, and
  `host.lua` answers the catalogue's `Host*` calls from them.
- `src/catalogue.ts`: packs a portrayal catalogue and the feature
  catalogue into one object for the portrayal and the renderer, from
  whatever reads their files (disk, HTTP), in Node or the browser.
- `src/instructions.ts`, `src/geometry.ts`, `src/render.ts`: the drawing
  instructions as OpenLayers features and styles: SVG symbols coloured per
  palette (Day, Dusk, Night), line styles, area fills, text, viewing groups,
  scale minimum.
- `src/worker.ts`, `src/portray-client.ts`: the same in a web worker.
- `src/s102.ts`: S-102 bathymetric surfaces (HDF5) through
  [h5wasm](https://github.com/usnistgov/h5wasm): each coverage's depth and
  uncertainty grid with its origin and spacing, no data as NaN. A million
  nodes take about 150 ms in Node.
- `src/coverage-fill.ts`: a coverage drawn as the portrayal catalogue says
  (`CoverageColor`, `LookupEntry` and `CoverageFill` instructions, S-100
  Part 9a), with the colours of the catalogue's palette, as an RGBA image.
  The S-102 catalogue runs unchanged in `portray.ts`, with the mariner's
  contours as its context parameters.
- `src/depth.ts`: an S-102 grid's extent, and the contour at any depth as
  lon/lat lines, so a plotter draws its own safety contour from the grid.
  A 1000 x 1000 grid takes 25-40 ms per contour in Node.
- `src/s104.ts`, `src/s111.ts`: S-104 water levels (height and trend) and
  S-111 surface currents (speed and direction), on a regular grid or at
  listed positions, with the time of each step. A dataset holds days of
  them, so `openS104`/`openS111` read one time at a time (`read(index)`)
  and must be `close`d. `src/coverage.ts` places a node (`nodePosition`)
  and finds the time step nearest an instant (`nearestTime`) without
  loading HDF5.
- `writeS104` and `writeS111` write such datasets on a regular grid, laid
  out as GDAL 3.13's S-104 and S-111 writers lay them out: forecasts or
  tide predictions a plugin turns into files a chart provider serves. A
  water level trend left out is worked out from the neighbouring times.
  h5wasm writes no enumeration types, so the enumerated attributes hold
  their integer codes; GDAL reads the files all the same.
  - A file can hold several feature instances (`series`), such as one per
    data source, each with its own times and `dataDynamicity`.
  - S-111 can also be written at fixed stations (data coding format 1,
    one group per time), which this reader reads and GDAL does not; S-104
    2.0 has water levels on a grid only.
  - Values can be given as a function of the time, asked once per time in
    order, so a long forecast never sits in memory whole, and rounded to a
    `precision` so that they compress better (h5wasm deflates without the
    shuffle filter, as it applies one filter to a dataset).
- `src/xslt.ts`: runs an XSLT portrayal catalogue (the S-104, S-111 and
  S-122 catalogues are written so) unchanged, with
  [xslt-processor](https://github.com/DesignLiquido/xslt-processor), and
  reads the display list it writes into the same drawing items as the Lua
  rules give: lines (inline styles or named ones) and area fills, S-111
  arrows as coverage symbols (`coverageSymbol` in
  `src/coverage-fill.ts` picks each node's symbol, rotation and scale),
  S-104 heights as text. About 20 ms per run in Node.
- `src/gml.ts`: S-100 GML datasets (S-100 Part 10b, the encoding of
  S-122 marine protected areas and the other GML products): features and
  information types with their attributes and associations, and geometry
  in lon/lat, inline or linked, curves joined and turned as their
  orientation says. `gmlXsltFeatures` hands the features to the XSLT
  rules, and `buildGeometryFeatures` (`src/render.ts`) draws what the
  rules return. The S-122 catalogue runs unchanged; it lists one rule file
  in another letter case than its includes and the file itself, so an
  XSLT catalogue's rules are packed by following `main.xsl`'s includes.
  S-122 Edition 2.0 has a Lua catalogue instead: `gmlDatasetToLua`
  (`src/lua-data.ts`) gives the rules the dataset as they read an S-101
  cell, each feature with spatials of its own, and `buildGmlFeatures`
  draws what they emit; the worker does both (`loadGml`). An enumeration
  written with its code (`<restriction code="7">Entry Prohibited</...>`,
  as Edition 2.0 writes them) reads as the code, and a member without a
  geometry property as an information type, since GML 5.0 lists both in
  `members`.
- `demo/`: a page that loads a cell, portrays it and shows the timings;
  the safety contour can be changed live.

## Measurements

Two CHS sample cells near Québec, Chromium on a desktop, and with the CPU
throttled 4x (roughly a Raspberry Pi 5):

|                                                        | desktop     | 4x throttled |
| ------------------------------------------------------ | ----------- | ------------ |
| 1,195 objects: parse, portray, draw                    | 0.7 s       | 2.8 s        |
| 4,889 objects: parse, portray, draw                    | 1.3 s       | 6.0 s        |
| safety contour changed, portrayed again                | 0.07-0.34 s | 0.4-1.8 s    |
| dragging the map, slowest 5 % of frames (image layer)  | 17 ms       | 17 ms        |
| dragging the map, slowest 5 % of frames (vector layer) | 33 ms       | 200 ms       |

Parsing and portrayal run in a web worker (`src/worker.ts`,
`src/portray-client.ts`), so the page stays responsive meanwhile.
Chromium cannot throttle workers, so the throttled load times above were
measured with everything on the main thread. The demo draws with a vector
image layer: the chart is drawn once and the picture moves while panning;
`#layer=vector` switches to the plain vector layer.

## Use

```sh
npm install @dirkwa/s-100
```

Each module is its own entry point, `@dirkwa/s-100/<module>`
(`@dirkwa/s-100/s101`, `@dirkwa/s-100/portray`, `@dirkwa/s-100/render`,
…), built to JavaScript with type declarations;
`@dirkwa/s-100/lua/host.lua` is the portrayal host. OpenLayers is a
peer dependency, needed only by `render`, `geometry` and the worker client.
Versions follow semantic versioning, so `^1.0.0` takes every release
without a breaking change.

## Not yet

Line style symbols, S-104 and S-111 station time series (data coding
formats 7 and 8), and GML products' arcs and circles (their curves are read
as straight segments only).

## Setup

The catalogue and the data are not in this repository.

1. Portrayal and feature catalogue, Edition 2.1.0, from the IHO's own
   repositories: `PortrayalCatalog` of
   [S-101_Portrayal-Catalogue](https://github.com/iho-ohi/S-101_Portrayal-Catalogue)
   at tag `v2.1.0`, and `S-101FC/version 2.1.0/` of
   [S-101-Documentation-and-FC](https://github.com/iho-ohi/S-101-Documentation-and-FC).
   The IHO allows them to be passed on unmodified with the notice below.
2. `S101_PC="<path to PortrayalCatalog>" S101_FC="<path to the feature catalogue XML>" npm run assets`
   (quoted: the feature catalogue's folder name has a space).
3. Sample data: the Canadian Hydrographic Service's unencrypted S-100
   datasets; put `.000` cells in `demo/data/` and list them in
   `demo/index.html`.
4. `npm run demo`, then open http://localhost:8765/.

`npm test` runs the tests; the update fixtures are GDAL's (MIT), see
`test/data/gdal/README.md`.

`tools/bench.ts` runs the demo in Playwright, optionally CPU throttled:
`node tools/bench.ts <cell> <throttle> <tag>`.

## IHO material

The S-101 portrayal and feature catalogues are IHO material. Anything that
ships or uses them carries this notice (also in [`NOTICE`](NOTICE)):

> Material from IHO S-101 ENC Product Specification Edition 2.1.0. – November 2026 (Portrayal Catalogue & Feature Catalogue) is reproduced with the permission of the IHO Secretariat (Permission No 17/2026) acting for the International Hydrographic Organization (IHO), which does not accept responsibility for the correctness of the material as reproduced: in case of doubt, the IHO's authentic text shall prevail. The incorporation of material sourced from IHO shall not be construed as constituting an endorsement by IHO of this product.

The official version of both catalogues is the one in the
[IHO GI Registry](https://registry.iho.int).

## Licence

Apache-2.0
