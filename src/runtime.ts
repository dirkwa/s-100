// The browser runtime: this library's modules built for loading at run time
// from a chart provider, so a plotter draws with the library the provider
// ships instead of one it bundles.
import type Feature from 'ol/Feature.js'
import type Circle from 'ol/geom/Circle.js'
import type LineString from 'ol/geom/LineString.js'
import type MultiLineString from 'ol/geom/MultiLineString.js'
import type MultiPoint from 'ol/geom/MultiPoint.js'
import type Point from 'ol/geom/Point.js'
import type Polygon from 'ol/geom/Polygon.js'
import type { fromLonLat, toLonLat } from 'ol/proj.js'
import type { Fill, Icon, Stroke, Style, Text } from 'ol/style.js'

export interface RuntimeManifest {
  // The package's major version: a plotter loads only an API it knows.
  api: number
  version: string
  // Module names, each served as `<name>.js` beside the manifest.
  modules: string[]
  // The Lua engine's WebAssembly, beside the manifest, for `Portrayer` and
  // the worker's `init`.
  luaWasm: string
}

// The runtime does not carry OpenLayers: features and styles must be the
// page's own classes, so `render` takes them from the page through
// `useOpenLayers` (module `ol`) before it draws.
export interface OpenLayersParts {
  Feature: typeof Feature
  Circle: typeof Circle
  LineString: typeof LineString
  MultiLineString: typeof MultiLineString
  MultiPoint: typeof MultiPoint
  Point: typeof Point
  Polygon: typeof Polygon
  fromLonLat: typeof fromLonLat
  toLonLat: typeof toLonLat
  Fill: typeof Fill
  Icon: typeof Icon
  Stroke: typeof Stroke
  Style: typeof Style
  Text: typeof Text
}
