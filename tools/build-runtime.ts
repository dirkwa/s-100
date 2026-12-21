// Builds the browser runtime into dist/runtime (or the folder given): every module of src/ as an
// ES module of its own (shared code in chunks), the `ol` module standing in
// for OpenLayers, the Lua engine's WebAssembly and runtime.json.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'
import type { RuntimeManifest } from '../src/runtime.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = process.argv[2] ?? join(root, 'dist/runtime')
const olRegistry = join(root, 'tools/runtime/ol.ts')

// What the library imports from OpenLayers, by specifier: the default
// export's binding, or null for named exports of the same names.
const OL_IMPORTS: Record<string, string | null> = {
  'ol/Feature.js': 'Feature',
  'ol/geom/Circle.js': 'Circle',
  'ol/geom/LineString.js': 'LineString',
  'ol/geom/MultiLineString.js': 'MultiLineString',
  'ol/geom/MultiPoint.js': 'MultiPoint',
  'ol/geom/Point.js': 'Point',
  'ol/geom/Polygon.js': 'Polygon',
  'ol/proj.js': null,
  'ol/style.js': null
}

const pageOpenLayers: Plugin = {
  name: 'page-openlayers',
  setup(b) {
    b.onResolve({ filter: /^ol(\/|$)/ }, ({ path }) => {
      if (!(path in OL_IMPORTS)) {
        return { errors: [{ text: `${path} is not in OL_IMPORTS of tools/build-runtime.ts` }] }
      }
      return { path, namespace: 'page-openlayers' }
    })
    b.onLoad({ filter: /.*/, namespace: 'page-openlayers' }, ({ path }) => {
      const binding = OL_IMPORTS[path]
      const registry = JSON.stringify(olRegistry)
      return {
        contents: binding
          ? `export { ${binding} as default } from ${registry}`
          : `export * from ${registry}`,
        loader: 'js',
        resolveDir: root
      }
    })
  }
}

const modules = readdirSync(join(root, 'src'))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => basename(f, '.ts'))
  .sort()

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
await build({
  entryPoints: [
    ...modules.map((m) => ({ in: join(root, 'src', `${m}.ts`), out: m })),
    { in: olRegistry, out: 'ol' }
  ],
  outdir: out,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  chunkNames: 'chunks/[name]-[hash]',
  // Node-only branches of wasmoon and h5wasm, never taken in a browser.
  external: ['module', 'fs', 'path', 'url', 'child_process', 'crypto'],
  plugins: [pageOpenLayers],
  logLevel: 'warning'
})

const luaWasm = 'glue.wasm'
copyFileSync(join(root, 'node_modules/wasmoon/dist/glue.wasm'), join(out, luaWasm))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string
}
// A release that breaks any module is a major release, so the major version
// is the API a plotter checks.
const api = Number(version.split('.')[0])
const manifest: RuntimeManifest = { api, version, modules: [...modules, 'ol'], luaWasm }
writeFileSync(join(out, 'runtime.json'), JSON.stringify(manifest, null, 2) + '\n')
