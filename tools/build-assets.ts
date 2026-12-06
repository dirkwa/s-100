// Packs a portrayal catalogue (rules, colours, symbols, line styles, area fills) and the feature catalogue for the browser.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { catalogueToLua, type FeatureCatalogue } from '../src/lua-data.ts'

const [pcDir, fcJson, outDir] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })

const rules: Record<string, string> = {}
for (const f of readdirSync(join(pcDir, 'Rules')))
  if (f.endsWith('.lua')) rules[f] = readFileSync(join(pcDir, 'Rules', f), 'utf8')

const cp = readFileSync(join(pcDir, 'ColorProfiles', 'colorProfile.xml'), 'utf8')
const palettes: Record<string, Record<string, string>> = {}
for (const m of cp.matchAll(/<palette name="([^"]+)"[^>]*>([\s\S]*?)<\/palette>/g)) {
  const pal: Record<string, string> = {}
  for (const it of m[2].matchAll(
    /<item token="([^"]+)">[\s\S]*?<srgb>\s*<red>(\d+)<\/red>\s*<green>(\d+)<\/green>\s*<blue>(\d+)<\/blue>/g
  )) {
    pal[it[1]] =
      '#' + [it[2], it[3], it[4]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')
  }
  palettes[m[1]] = pal
}

const symbols: Record<string, string> = {}
for (const f of readdirSync(join(pcDir, 'Symbols'))) {
  if (!f.endsWith('.svg')) continue
  symbols[f.slice(0, -4)] = readFileSync(join(pcDir, 'Symbols', f), 'utf8')
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<metadata>[\s\S]*?<\/metadata>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const num = (s: string, tag: string) => {
  const m = s.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))
  return m ? Number(m[1]) : undefined
}

const lineStyles: Record<string, unknown> = {}
for (const f of readdirSync(join(pcDir, 'LineStyles'))) {
  if (!f.endsWith('.xml')) continue
  const s = readFileSync(join(pcDir, 'LineStyles', f), 'utf8')
  const pen = s.match(/<pen width="([^"]+)">\s*<color>([^<]+)<\/color>/)
  lineStyles[f.slice(0, -4)] = {
    interval: num(s, 'intervalLength'),
    width: pen ? Number(pen[1]) : 0.32,
    color: pen ? pen[2] : 'CHBLK',
    dashes: [...s.matchAll(/<dash>\s*<start>([^<]+)<\/start>\s*<length>([^<]+)<\/length>/g)].map(
      (d) => [Number(d[1]), Number(d[2])]
    ),
    symbols: [...s.matchAll(/<symbol reference="([^"]+)">\s*<position>([^<]+)<\/position>/g)].map(
      (d) => [d[1], Number(d[2])]
    )
  }
}

const areaFills: Record<string, unknown> = {}
for (const f of readdirSync(join(pcDir, 'AreaFills'))) {
  if (!f.endsWith('.xml')) continue
  const s = readFileSync(join(pcDir, 'AreaFills', f), 'utf8')
  const sym = s.match(/<symbol reference="([^"]+)"/)
  const v1 = s.match(/<v1>\s*<x>([^<]+)<\/x>\s*<y>([^<]+)<\/y>/)
  const v2 = s.match(/<v2>\s*<x>([^<]+)<\/x>\s*<y>([^<]+)<\/y>/)
  if (sym && v1 && v2)
    areaFills[f.slice(0, -4)] = {
      symbol: sym[1],
      v1: [Number(v1[1]), Number(v1[2])],
      v2: [Number(v2[1]), Number(v2[2])]
    }
}

const pc = readFileSync(join(pcDir, 'portrayal_catalogue.xml'), 'utf8')
const context = [...pc.matchAll(/<parameter id="([^"]+)"[^>]*>([\s\S]*?)<\/parameter>/g)].map(
  (m) => ({
    name: m[1],
    type: m[2].match(/<type>([^<]+)<\/type>/)?.[1] ?? 'String',
    value: m[2].match(/<default>([^<]*)<\/default>/)?.[1] ?? ''
  })
)

writeFileSync(
  join(outDir, 'catalogue.json'),
  JSON.stringify({
    rules,
    palettes,
    symbols,
    lineStyles,
    areaFills,
    context,
    fcLua: catalogueToLua(JSON.parse(readFileSync(fcJson, 'utf8')) as FeatureCatalogue),
    hostLua: readFileSync(new URL('../lua/host.lua', import.meta.url), 'utf8')
  })
)
console.log({
  rules: Object.keys(rules).length,
  palettes: Object.keys(palettes),
  symbols: Object.keys(symbols).length,
  lineStyles: Object.keys(lineStyles).length,
  areaFills: Object.keys(areaFills).length,
  context: context.length
})
