// Packs a portrayal catalogue and the feature catalogue into demo/assets/catalogue.json for the demo.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildCatalogue } from '../src/catalogue.ts'

const [pcDir, fcXml, outDir] = process.argv.slice(2)
if (!pcDir || !fcXml || !outDir) {
  console.error('usage: build-assets.ts <S101_Portrayal dir> <S-101_FC.xml> <out dir>')
  process.exit(1)
}

const cat = await buildCatalogue({
  readPortrayal: (path) => readFile(join(pcDir, path), 'utf8'),
  featureCatalogue: readFileSync(fcXml, 'utf8'),
  hostLua: readFileSync(new URL('../lua/host.lua', import.meta.url), 'utf8')
})
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'catalogue.json'), JSON.stringify(cat))
console.log({
  rules: Object.keys(cat.rules).length,
  palettes: Object.keys(cat.palettes),
  symbols: Object.keys(cat.symbols).length,
  lineStyles: Object.keys(cat.lineStyles).length,
  areaFills: Object.keys(cat.areaFills).length,
  context: cat.context.length
})
