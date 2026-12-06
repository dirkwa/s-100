import Map from 'ol/Map.js'
import View from 'ol/View.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorImageLayer from 'ol/layer/VectorImage.js'
import VectorSource from 'ol/source/Vector.js'
import { transformExtent } from 'ol/proj.js'
import { toLonLat } from 'ol/proj.js'
import type Feature from 'ol/Feature.js'
import type { FeatureLike } from 'ol/Feature.js'
import type { S101Dataset } from '../src/s101.ts'
import type { ContextParameter } from '../src/portray.ts'
import { PortrayalClient } from '../src/portray-client.ts'
import {
  AUGMENTED_RENDER_BUFFER,
  buildFeatures,
  scaleAt,
  Stylist,
  type Catalogue
} from '../src/render.ts'
import type { DrawItem } from '../src/instructions.ts'

function $(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error(`no element #${id}`)
  return el
}
const input = (id: string) => $(id) as HTMLInputElement
const select = (id: string) => $(id) as HTMLSelectElement
const timings: Record<string, number> = {}
const log = (k: string, v: number) => {
  timings[k] = Math.round(v)
  $('timings').textContent = Object.entries(timings)
    .map(([a, b]) => `${a}: ${b} ms`)
    .join('\n')
}
;(window as unknown as { __poc: unknown }).__poc = { timings, ready: false }

const t0 = performance.now()
const cat = (await (await fetch('assets/catalogue.json')).json()) as Catalogue
log('catalogue fetch', performance.now() - t0)

const t = performance.now()
const portrayer = new PortrayalClient(new URL('worker.js', location.href))
await portrayer.init(cat.rules, cat.hostLua, new URL('glue.wasm', location.href).href)
log('lua init', performance.now() - t)

let stylist = new Stylist(cat, 'Day')
let showInfo = false
// #noscalemin draws every object whatever the scale.
const ignoreScaleMin = new URLSearchParams(location.hash.slice(1)).has('noscalemin')

const source = new VectorSource<Feature>()
// The scale is worked out once per render and view position, not per feature.
let scaleRes = 0
let scale = 0
const style = (f: FeatureLike, res: number) => {
  const item = f.get('item') as DrawItem
  if (!showInfo && item.viewingGroups.some((g) => g >= 90000)) return undefined
  if (!ignoreScaleMin && item.scaleMinimum !== undefined && item.scaleMinimum < 2147483647) {
    if (res !== scaleRes) {
      scaleRes = res
      scale = scaleAt(res, toLonLat(center())[1])
    }
    if (scale > item.scaleMinimum) return undefined
  }
  return stylist.style(item)
}
// The image layer draws the chart once and moves that picture while panning, which a Pi can keep up with.
const imageMode = new URLSearchParams(location.hash.slice(1)).get('layer') !== 'vector'
const layer = imageMode
  ? new VectorImageLayer({ source, style, imageRatio: 2, renderBuffer: AUGMENTED_RENDER_BUFFER })
  : new VectorLayer({
      source,
      style,
      renderBuffer: AUGMENTED_RENDER_BUFFER,
      updateWhileInteracting: false
    })
const map = new Map({ target: 'map', layers: [layer], view: new View({ center: [0, 0], zoom: 2 }) })
const center = () => map.getView().getCenter() ?? [0, 0]
map.getView().on('change:center', () => (scaleRes = 0))
stylist.onPatternReady = () => {
  layer.changed()
}

let current: S101Dataset | undefined

function params(): ContextParameter[] {
  const sc = input('safety').value
  return cat.context.map((p) => {
    if (p.name === 'SafetyContour' || p.name === 'SafetyDepth') return { ...p, value: sc }
    if (p.name === 'IgnoreScaleMinimum') return { ...p, value: String(ignoreScaleMin) }
    return p
  })
}

async function draw(ds: S101Dataset, instructions: globalThis.Map<string, string>) {
  const t = performance.now()
  const { features } = buildFeatures(ds, instructions)
  source.clear(true)
  source.addFeatures(features)
  log('build features', performance.now() - t)
  $('stats').textContent =
    `${ds.features.size} objects, ${instructions.size} portrayed, ${features.length} drawing items`
  await renderTime('render')
}

function renderTime(key: string): Promise<void> {
  const t = performance.now()
  return new Promise((resolve) => {
    map.once('rendercomplete', () => {
      log(key, performance.now() - t)
      resolve()
    })
    map.render()
  })
}

async function loadCell(name: string) {
  ;(window as unknown as { __poc: { ready: boolean } }).__poc.ready = false
  let t = performance.now()
  const bytes = new Uint8Array(await (await fetch(`data/${name}`)).arrayBuffer())
  const updates: Uint8Array[] = []
  // Update files sit beside the cell as .001, .002, ...; the first one missing ends the list.
  for (let n = 1; n < 1000; n++) {
    const res = await fetch(`data/${name.replace(/\.000$/, '')}.${String(n).padStart(3, '0')}`)
    if (res.status === 404) break
    if (!res.ok) throw new Error(`update ${n} of ${name}: HTTP ${res.status}`)
    updates.push(new Uint8Array(await res.arrayBuffer()))
  }
  log('cell fetch', performance.now() - t)
  t = performance.now()
  const r = await portrayer.load(bytes, cat.fcLua, params(), updates)
  const ds = r.ds
  current = ds
  console.info(
    `${name}: edition ${ds.edition}, ${ds.updates} update(s) applied${ds.cancelled ? ', cancelled' : ''}`
  )
  log('S-101 parse', r.ms.parse)
  log('to Lua', r.ms.toLua)
  log('Lua load', r.ms.luaLoad)
  log('portrayal', r.ms.portray)
  log('worker round trip', performance.now() - t)
  if (r.errors.length) console.warn('portrayal errors', r.errors)
  let minx = 180,
    miny = 90,
    maxx = -180,
    maxy = -90
  for (const p of ds.points.values()) {
    minx = Math.min(minx, p.x)
    maxx = Math.max(maxx, p.x)
    miny = Math.min(miny, p.y)
    maxy = Math.max(maxy, p.y)
  }
  for (const c of ds.curves.values())
    for (let i = 0; i < c.coords.length; i += 2) {
      minx = Math.min(minx, c.coords[i])
      maxx = Math.max(maxx, c.coords[i])
      miny = Math.min(miny, c.coords[i + 1])
      maxy = Math.max(maxy, c.coords[i + 1])
    }
  const view = new URLSearchParams(location.hash.slice(1)).get('c')
  if (view) {
    const [lon, lat, z] = view.split(',').map(Number)
    map.getView().setCenter(fromLonLatArr([lon, lat]))
    map.getView().setZoom(z)
  } else if (minx <= maxx)
    map.getView().fit(transformExtent([minx, miny, maxx, maxy], 'EPSG:4326', 'EPSG:3857'))
  await draw(ds, r.instructions)
  log('total load', performance.now() - t0Load)
  ;(window as unknown as { __poc: { ready: boolean } }).__poc.ready = true
}

import { fromLonLat } from 'ol/proj.js'
const fromLonLatArr = (c: number[]) => fromLonLat(c)
let t0Load = performance.now()

// Listeners cannot wait for a promise, so failures are logged here.
const onChange = (id: string, handler: () => Promise<void>) => {
  $(id).addEventListener('change', () => {
    handler().catch((err: unknown) => {
      console.error(err)
    })
  })
}

onChange('safety', async () => {
  if (!current) return
  const ds = current
  const r = await portrayer.rerun(params())
  log('re-portrayal', r.ms.portray)
  await draw(ds, r.instructions)
})
onChange('palette', async () => {
  const t = performance.now()
  stylist = new Stylist(cat, select('palette').value)
  stylist.onPatternReady = () => {
    layer.changed()
  }
  document.body.style.background = stylist.color('NODTA')
  $('map').style.background = stylist.color('NODTA')
  layer.changed()
  await renderTime('palette switch')
  log('palette total', performance.now() - t)
})
$('info').addEventListener('change', () => {
  showInfo = input('info').checked
  layer.changed()
})
$('cell').addEventListener('change', () => {
  t0Load = performance.now()
  void loadCell(select('cell').value)
})
map.on('moveend', () => {
  const v = map.getView()
  const lat = toLonLat(center())[1]
  $('scale').textContent = `1:${Math.round(scaleAt(v.getResolution() ?? 1, lat)).toLocaleString()}`
})
$('map').style.background = stylist.color('NODTA')
;(window as unknown as { __poc: { map: Map } }).__poc.map = map
;(window as unknown as { __poc: { renderTime: typeof renderTime } }).__poc.renderTime = renderTime
const hp = new URLSearchParams(location.hash.slice(1))
const cellParam = hp.get('cell')
if (cellParam) select('cell').value = cellParam
const paletteParam = hp.get('palette')
if (paletteParam) {
  select('palette').value = paletteParam
  $('palette').dispatchEvent(new Event('change'))
}
const safetyParam = hp.get('safety')
if (safetyParam) input('safety').value = safetyParam
await loadCell(select('cell').value)
