# Developing s-100

Node 22.18 or newer, `npm ci`. The sources are TypeScript run directly by
Node (type stripping), so tests and tools need no build step.

## How a chart is drawn

```text
cell bytes (.000 + .001 …)
  → readS101 (iso8211, s101-records, s101-update)   S101Dataset: plain records
  → datasetToLua (lua-data)                          the dataset as Lua tables
  → Portrayer (portray + lua/host.lua)               the IHO Lua rules, unmodified
  → drawing instructions, one string per feature
  → parseInstructions (instructions)                 DrawItem: point, line, fill, text, coverage
  → buildFeatures + Stylist (geometry, render)       OpenLayers features and styles
```

In a page, everything up to the instructions runs in the web worker
(`worker`, `portray-client`); only `buildFeatures` and the styles run on
the main thread.

- **The rules see the dataset only through `lua/host.lua`.** When a rule
  needs more, `lua-data.ts` writes it into the tables; a rule is never
  patched.
- **XSLT catalogues** (S-104, S-111, S-122 Edition 1.0) take another path:
  `xsltDataset` writes the features as the XML the rules read,
  `XsltPortrayer` runs them and `displayListItems` turns the display list
  into the same `DrawItem`s.
- **Coverages** (S-102, S-104, S-111): the rules emit coverage
  instructions; `coverageImage` paints the grid as an RGBA image,
  `coverageSymbol` gives each node its symbol (S-111 arrows).
- **The packed catalogue** (`buildCatalogue`) is part of the public API:
  chart providers keep it on disk, so a change to its shape is a breaking
  change unless older packs still read (see `names` in `Catalogue`).

## The IHO catalogues and sample data

The catalogues and real data are not in this repository and never go into
it (`demo/assets` and `demo/data` are ignored).

1. Portrayal and feature catalogue, Edition 2.1.0, from the IHO's own
   repositories: `PortrayalCatalog` of
   [S-101_Portrayal-Catalogue](https://github.com/iho-ohi/S-101_Portrayal-Catalogue)
   at tag `v2.1.0`, and `S-101FC/version 2.1.0/` of
   [S-101-Documentation-and-FC](https://github.com/iho-ohi/S-101-Documentation-and-FC).
2. `S101_PC="<path to PortrayalCatalog>" S101_FC="<path to the feature catalogue XML>" npm run assets`
   (quoted: the feature catalogue's folder name has a space). This writes
   `demo/assets/catalogue.json` with `tools/build-assets.ts`.
3. Sample cells: the Canadian Hydrographic Service's unencrypted S-100
   datasets. Put `.000` cells (and their updates) in `demo/data/` and list
   them in the cell `<select>` of `demo/index.html`.
4. `npm run demo`, then open http://localhost:8765/. `#cell=<file>` loads
   a cell, `#layer=vector` draws with a plain vector layer instead of the
   vector image layer, `#noscalemin` ignores the scale minimum.

## Tests

`npm test` runs node's test runner over `test/*.test.ts`. Fixtures are
made up or from projects with a compatible licence, never IHO material:

- `test/data/gdal/`: S-101 base cells and updates from GDAL's test data
  (MIT, see its README), checked against the same results as GDAL's own
  test.
- `test/data/s102`, `s104`, `s111`: small HDF5 files written by
  `tools/s102-fixture.py` and `tools/time-series-fixtures.py` (h5py and
  numpy). Change the script and run it again rather than editing a file.
- Portrayal tests use small hand-written rules, not the IHO catalogue.

CI runs `npm run ci-lint`, `npm run typecheck`, `npm test`,
`npm run build` and `npm run demo:build` on Node 22 and 24; run the same
before pushing (`npm run format` fixes formatting).

## Benchmark

`node tools/bench.ts <cell> [throttle] [tag] [extra hash] [port]` loads a
cell in the demo with Playwright (Chromium, optionally CPU throttled),
changes the safety contour and the palette, drags the map and prints load
and frame times. Chromium cannot throttle workers, so throttled load
times only mean something with the portrayal on the main thread.

Measured on the proof of concept (release 0.1.0), two CHS cells near
Québec, Chromium on a desktop, and with the CPU throttled 4x (roughly a
Raspberry Pi 5), everything on the main thread:

|                                                        | desktop     | 4x throttled |
| ------------------------------------------------------ | ----------- | ------------ |
| 1,195 objects: parse, portray, draw                    | 0.7 s       | 2.8 s        |
| 4,889 objects: parse, portray, draw                    | 1.3 s       | 6.0 s        |
| safety contour changed, portrayed again                | 0.07-0.34 s | 0.4-1.8 s    |
| dragging the map, slowest 5 % of frames (image layer)  | 17 ms       | 17 ms        |
| dragging the map, slowest 5 % of frames (vector layer) | 33 ms       | 200 ms       |

## Releases

release-please, squash merges, PR titles as conventional commits; see
`AGENTS.md` (Workflow) for what releases and how a version is steered.
Every `src/` module is a public entry point, so renaming or removing one,
or changing an export's shape, is a breaking change (`type!`).
