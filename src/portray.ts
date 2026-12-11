// Runs an IHO S-100 Lua portrayal catalogue over a dataset in wasmoon.
import { LuaFactory, type LuaEngine } from 'wasmoon'

export interface ContextParameter {
  name: string
  type: string
  value: string
}

export interface PortrayalFiles {
  /** Rule file name (without directory) to Lua source. */
  rules: Record<string, string>
  host: string
}

export interface PortrayalResult {
  /** feature id to drawing instruction string */
  instructions: Map<string, string>
  errors: string[]
  ms: { load: number; portray: number }
}

/**
 * Features portrayed with one load of the catalogue. The catalogue's
 * modules keep every feature they build until they are loaded again, about
 * 10 kB each: portraying a large cell in one go grows the engine's memory,
 * which WebAssembly never gives back, past what an iPad allows a page.
 */
export const BATCH_SIZE = 4000

// Lua run once per engine: what the catalogue's modules leave behind is
// dropped between batches, keeping the host, the dataset and the catalogue.
const BATCHES_LUA = `
local hostFeatureIDs = HostGetFeatureIDs
function HostGetFeatureIDs() return FEATURE_BATCH or hostFeatureIDs() end
local kept = { OUT = true, ERRORS = true, FEATURE_BATCH = true }
function PortrayalReset()
  for name in pairs(package.loaded) do
    if not BASE_MODULES[name] then package.loaded[name] = nil end
  end
  for name in pairs(_G) do
    if not DATA_GLOBALS[name] and not kept[name] then _G[name] = nil end
  end
  collectgarbage('collect')
end
function PortrayalDataLoaded()
  DATA_GLOBALS = {}
  for name in pairs(_G) do DATA_GLOBALS[name] = true end
end
function PortrayalForget()
  DATA_GLOBALS = BASE_GLOBALS
  PortrayalReset()
end
-- TextPlacement features go in every batch: one is drawn only in the batch
-- of the feature it places the text of.
local function batches(size)
  local ids = DS and DS.FI
  if not ids or #ids <= size then return { false } end
  local placements, list = {}, {}
  for _, id in ipairs(ids) do
    if DS.F[id].c == 'TextPlacement' then placements[#placements + 1] = id end
  end
  for first = 1, #ids, size do
    local batch = {}
    for i = first, math.min(first + size - 1, #ids) do
      if DS.F[ids[i]].c ~= 'TextPlacement' then batch[#batch + 1] = ids[i] end
    end
    for _, id in ipairs(placements) do batch[#batch + 1] = id end
    list[#list + 1] = batch
  end
  return list
end
function PortrayalInBatches(size, initialize)
  OUT = {} ERRORS = {}
  for _, batch in ipairs(batches(size)) do
    PortrayalReset()
    FEATURE_BATCH = batch or nil
    require 'main'
    initialize()
    PortrayalMain()
  end
  FEATURE_BATCH = nil
  PortrayalReset()
end
BASE_GLOBALS = {}
for name in pairs(_G) do BASE_GLOBALS[name] = true end
BASE_GLOBALS.BASE_GLOBALS = true
BASE_GLOBALS.DATA_GLOBALS = true
DATA_GLOBALS = BASE_GLOBALS`

export class Portrayer {
  private engine?: LuaEngine
  private readonly factory: LuaFactory
  private readonly files: PortrayalFiles
  private readonly batchSize: number

  constructor(files: PortrayalFiles, wasmUri?: string, batchSize = BATCH_SIZE) {
    this.files = files
    this.factory = new LuaFactory(wasmUri)
    this.batchSize = batchSize
  }

  async init(): Promise<void> {
    for (const [name, src] of Object.entries(this.files.rules))
      await this.factory.mountFile(`/rules/${name}`, src)
    this.engine = await this.factory.createEngine({ injectObjects: false, enableProxy: false })
    await this.engine.doString(
      `package.path = '/rules/?.lua' BASE_MODULES = {} for name in pairs(package.loaded) do BASE_MODULES[name] = true end`
    )
    await this.engine.doString(this.files.host)
    await this.engine.doString(BATCHES_LUA)
  }

  async portray(
    datasetLua: string,
    catalogueLua: string,
    params: ContextParameter[]
  ): Promise<PortrayalResult> {
    const lua = this.engine
    if (!lua) throw new Error('init() first')
    const t0 = performance.now()
    // The last dataset goes before the next one loads, so the two never
    // share the engine's memory. The catalogue's modules cache features by
    // id (PortrayalAPI.lua's featureCache), and ids repeat between datasets:
    // each batch loads them afresh.
    await lua.doString('PortrayalForget()')
    await lua.doString(catalogueLua)
    await lua.doString(datasetLua)
    await lua.doString('PortrayalDataLoaded()')
    const load = performance.now() - t0
    const r = await this.rerun(params)
    r.ms.load = load
    return r
  }

  /** Portrays the loaded dataset again, e.g. after a context parameter changed. */
  async rerun(params: ContextParameter[]): Promise<PortrayalResult> {
    const lua = this.engine
    if (!lua) throw new Error('init() first')
    const t0 = performance.now()
    const cps = params
      .map(
        (p) =>
          `PortrayalCreateContextParameter('${p.name}','${luaParameterType(p.type)}','${p.value.replace(/'/g, "\\'")}')`
      )
      .join(',')
    const t1 = performance.now()
    await lua.doString(
      `PortrayalInBatches(${this.batchSize}, function() PortrayalInitializeContextParameters({${cps}}) end)`
    )
    const out = (await lua.doString(`return table.concat(OUT, '\\n')`)) as string
    const errors = (await lua.doString(`return table.concat(ERRORS, '\\n')`)) as string
    await lua.doString(`OUT = nil ERRORS = nil collectgarbage('collect')`)
    const t2 = performance.now()
    const instructions = new Map<string, string>()
    for (const line of out.split('\n')) {
      if (!line) continue
      const tab = line.indexOf('\t')
      instructions.set(line.slice(0, tab), line.slice(tab + 1))
    }
    return {
      instructions,
      errors: errors ? errors.split('\n') : [],
      ms: { load: t1 - t0, portray: t2 - t1 }
    }
  }
}

/**
 * A catalogue's parameter type (Part 9, `Boolean`, `Double`, `String`) as
 * the Lua portrayal API takes it (Part 9a, `boolean`, `real`, `text`); not
 * every catalogue's API converts it itself.
 */
export function luaParameterType(type: string): string {
  const lower = type.toLowerCase()
  return lower === 'double' ? 'real' : lower === 'string' ? 'text' : lower
}
