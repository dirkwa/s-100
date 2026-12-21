// Stands in for OpenLayers in the runtime build: each `ol/*` import of the
// library is resolved to one of these bindings, which stay live, so classes
// set here after the modules loaded are the ones they use.
import type { OpenLayersParts } from '../../src/runtime.ts'

export let Feature: OpenLayersParts['Feature']
export let Circle: OpenLayersParts['Circle']
export let LineString: OpenLayersParts['LineString']
export let MultiLineString: OpenLayersParts['MultiLineString']
export let MultiPoint: OpenLayersParts['MultiPoint']
export let Point: OpenLayersParts['Point']
export let Polygon: OpenLayersParts['Polygon']
export let fromLonLat: OpenLayersParts['fromLonLat']
export let toLonLat: OpenLayersParts['toLonLat']
export let Fill: OpenLayersParts['Fill']
export let Icon: OpenLayersParts['Icon']
export let Stroke: OpenLayersParts['Stroke']
export let Style: OpenLayersParts['Style']
export let Text: OpenLayersParts['Text']

export function useOpenLayers(ol: OpenLayersParts): void {
  ;({
    Feature,
    Circle,
    LineString,
    MultiLineString,
    MultiPoint,
    Point,
    Polygon,
    fromLonLat,
    toLonLat,
    Fill,
    Icon,
    Stroke,
    Style,
    Text
  } = ol)
}
