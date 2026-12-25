# s-100

A reader for IHO S-100 datasets and the IHO portrayal that draws them, for
Signal K chart provider plugins (the reader) and chart plotters such as
Freeboard-SK (the portrayal). Today it covers S-101 ENCs and S-102, S-104,
S-111 and S-122. Not for
navigation.

## Module map (`src/`)

- `iso8211.ts` — ISO/IEC 8211 reader (S-100 Part 10a encoding).
- `s101.ts` — an S-101 cell as plain records: features, information types,
  attributes, spatial records, with coordinates in degrees.
- `s101-records.ts` — the records of one base or update file, with codes
  already turned into names (each file has its own code tables).
- `s101-update.ts` — applies update files (`.001`, …) to their base cell
  (S-100 Part 10a record and field instructions) and checks their sequence.
- `lua-data.ts` — the dataset and the feature catalogue as Lua table
  constructors, so the rules never call back into JS for data.
- `portray.ts` — runs the catalogue's Lua rules (S-100 Part 9a) in wasmoon;
  `lua/host.lua` answers the catalogue's `Host*` calls from those tables.
- `catalogue.ts` — packs a portrayal catalogue (the files its
  `portrayal_catalogue.xml` lists) and the feature catalogue into the one
  object the portrayal and `render.ts` read, with the feature catalogue's
  names for showing a feature to a person; runs in Node and the browser.
- `instructions.ts` — parses the drawing instructions the rules emit.
- `geometry.ts` — feature geometry in lon/lat from the spatial records.
- `render.ts` — drawing instructions as OpenLayers features and styles:
  symbols per palette, line styles with the symbols along them, area
  fills, text, light sectors,
  viewing groups, scale minimum.
- `worker.ts`, `portray-client.ts` — parsing and portrayal in a web worker,
  and the page's side of it; the engine starts on the first portrayal and
  can be released to give its memory back; a portrayal that broke its Lua
  state (a WebAssembly trap, or `Portrayer.usable()` false) drops it, and
  the next one starts a new one; after a load whose portrayal failed, a
  `rerun` asks for the cell again.
- `portrayal-cache.ts` — a key for a cell's portrayal (its files, the
  catalogue's rules and the context parameters) and its instructions as one
  string, for pages that keep portrayals instead of running the rules again.
- `hdf5.ts` — what the HDF5 products share: the file in h5wasm's memory,
  attributes, fill values, and compound members read as raw bytes, since
  h5wasm's own reading makes an array per record.
- `s102.ts` — S-102 depth grids.
- `coverage-fill.ts` — a coverage as an RGBA image from the coverage
  instructions a catalogue's rules emit (S-102 depth shades and the like),
  or the symbol a node gets (S-111 arrows).
- `depth.ts` — an S-102 grid's extent and its depth contours (marching
  squares) as lon/lat lines.
- `xslt.ts` — runs an XSLT portrayal catalogue (S-104, S-111, S-122 1.0) and
  reads its display list into drawing items; `xsl:include`s are resolved
  from the packed rules. `catalogue.ts` packs an XSLT catalogue's rules by
  following `main.xsl`'s includes, not the listing, whose letter case can
  differ from the files'.
- `gml.ts` — an S-100 GML dataset (Part 10b; S-122): features, information
  types, attributes, associations and geometry in lon/lat;
  `gmlXsltFeatures` for the XSLT rules, `buildGeometryFeatures`
  (`render.ts`) to draw them; for a Lua catalogue (S-122 2.0)
  `gmlDatasetToLua` (`lua-data.ts`), the worker's `loadGml` and
  `buildGmlFeatures`, which draws a `SpatialReference` through
  `gmlSpatialGeometries`. A feature whose geometry cannot be read is left
  out and named in the dataset's `errors`.
- `time-series.ts` — time series coverages on a grid or at positions, read
  a time at a time; `s104.ts` (water levels) and `s111.ts` (surface
  currents) are built on it.
- `time-series-write.ts` — writes such a coverage on a regular grid as
  HDF5, laid out as GDAL's S-104/S-111 writers do, or at fixed stations
  (data coding format 1), one feature instance per series, asking for the
  values a time at a time; `writeS104` (`s104.ts`)
  and `writeS111` (`s111.ts`) are built on it. h5wasm applies one filter
  per dataset, so values are deflated without shuffle. h5wasm writes neither
  enumeration types nor variable-length strings inside a compound, so
  enumerations hold their integer codes and Group_F holds fixed-length
  strings. h5wasm's dtypes are struct codes (`<f` float32, `<d` float64):
  `<f8` silently means float32.
- `coverage.ts` — where those values lie and when, without HDF5: each
  node's position and the time nearest an instant, for pages that get the
  values from a worker.
- `runtime.ts` — the types of the browser runtime: `tools/build-runtime.ts`
  builds every module into `dist/runtime/` (published, `runtime/*`) as an
  ES module of its own, for a chart provider to serve and a plotter to load
  at run time. OpenLayers stays out: each `ol/*` import resolves to a live
  binding in `tools/runtime/ol.ts`, set by the page through `useOpenLayers`
  (module `ol`); a new `ol/*` import in `render.ts` must be added there and
  to `OL_IMPORTS`, or the build fails.
- `demo/` — a page that loads a cell, portrays it and shows timings.
- `tools/` — the demo's catalogue (`build-assets.ts`), the
  Playwright benchmark (`bench.ts`) and the made-up HDF5 test files
  (`s102-fixture.py`, `time-series-fixtures.py`, h5py).

## Contracts

- **Semantic versioning.** The public API is everything a consumer can
  reach: every export of every `src/` module, `lua/host.lua`, the worker's
  messages, the packed catalogue's shape (chart providers keep packed
  catalogues on disk) and the runtime's layout (`runtime.json`, one
  `<module>.js` per module, the `ol` module), which plotters load from
  whatever version their chart provider ships. A change that breaks any of it is a `type!` PR
  (a major release); new exports are `feat`.
- **The IHO catalogues stay unmodified and out of the repository.** The
  S-101 portrayal and feature catalogues are IHO material; the IHO allows
  passing them on unmodified (Permission No 17/2026) with the notice in
  `NOTICE`, which every product shipping or using them must show. They are
  read from the IHO's repositories (Edition 2.1.0) or the IHO registry by whoever runs `catalogue.ts`.
  Never commit them, their packed output (`demo/assets`) or cells
  (`demo/data`); test fixtures are made up.
- **The rules see the dataset only through `host.lua`.** A rule that needs
  more data gets it from the tables `lua-data.ts` writes, never by patching
  a rule.

## Gotchas

- **ESM with `.ts` imports.** Relative imports name the `.ts` file; Node
  (22.18+) strips the types, so tests and tools run without a build step,
  and esbuild bundles the demo. Node does not strip types under
  `node_modules`, so the package ships `dist/` (`npm run build`, run by
  `prepack`), with the imports rewritten to `.js`.
- **Every `src/` module is a public entry point** (`@dirkwa/s-100/<module>`
  through the `./*` export). Renaming or removing one breaks consumers.
- **Chromium cannot throttle workers.** CPU-throttled timings in
  `tools/bench.ts` only apply to the main thread.
- **Coordinates are stored as integers** scaled by the cell's CMFX/CMFY/CMFZ;
  divide only when building the dataset.

## Commands

- `npm run format` — prettier + eslint --fix
- `npm run ci-lint` — read-only lint + format check (what CI runs)
- `npm run typecheck` — tsc over `src/`, `demo/main.ts`, `tools/` and `test/`
- `npm test` — node's test runner over `test/*.test.ts`
- `npm run build` — tsc → `dist/` (JavaScript and type declarations), then
  the browser runtime → `dist/runtime/`
- `npm run demo` — build the demo and serve it on port 8765 (needs the
  catalogue assets, see `docs/development.md`)

## Workflow

- Conventional commits and PR titles: `<type>(<scope>): <subject>`. PR
  titles become the release notes, credited to the PR's author.
- One logical change per PR. Branch names `feat/…`, `fix/…`, `chore/…`.
- **Squash-merge PRs.** The release gate reads commit subjects, so the PR
  title must be the commit subject on `main`.
- **Releases are release-please.** Releasable merges (`feat`, `fix`, `perf`,
  `revert`, `type!`, `build(deps)`) update a standing `chore: release X.Y.Z`
  PR; merging it tags, creates the GitHub Release and dispatches
  `publish.yml`, which publishes `@dirkwa/s-100` to npm through OIDC trusted
  publishing (no `NPM_TOKEN`); npm must list `publish.yml` of this
  repository as the package's trusted publisher. A publish that failed is
  repeated by running `publish.yml` again on the release tag. Never edit
  the version by hand; steer a bump
  with a `Release-As: X.Y.Z` footer. There is no `CHANGELOG.md`: the
  Releases page is the changelog.
- No AI attribution in commits or PRs.
