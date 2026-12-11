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

// Lua run once per engine. The catalogue's modules keep every feature they
// build until they are loaded again, about 10 kB each, and WebAssembly memory
// never shrinks: what they leave behind is dropped before the next dataset
// loads and once a portrayal is done, and globals they replaced (such as
// `error`, which S100Scripting.lua wraps) get their own values back.
const RESET_LUA = `
local KEEP = { OUT = true, ERRORS = true }
local function snapshot()
  local values = {}
  for name, value in pairs(_G) do
    if not KEEP[name] then values[name] = value end
  end
  return values
end
local base, data
function PortrayalReset()
  for name in pairs(package.loaded) do
    if not BASE_MODULES[name] then package.loaded[name] = nil end
  end
  for name in pairs(_G) do
    if data[name] == nil and not KEEP[name] then _G[name] = nil end
  end
  for name, value in pairs(data) do _G[name] = value end
  collectgarbage('collect')
end
function PortrayalDataLoaded() data = snapshot() end
function PortrayalForget()
  data = base
  PortrayalReset()
end
base = snapshot()
data = base`

export class Portrayer {
  private engine?: LuaEngine
  private readonly factory: LuaFactory
  private readonly files: PortrayalFiles
  constructor(files: PortrayalFiles, wasmUri?: string) {
    this.files = files
    this.factory = new LuaFactory(wasmUri)
  }

  async init(): Promise<void> {
    for (const [name, src] of Object.entries(this.files.rules))
      await this.factory.mountFile(`/rules/${name}`, src)
    this.engine = await this.factory.createEngine({ injectObjects: false, enableProxy: false })
    await this.engine.doString(
      `package.path = '/rules/?.lua' BASE_MODULES = {} for name in pairs(package.loaded) do BASE_MODULES[name] = true end`
    )
    await this.engine.doString(this.files.host)
    await this.engine.doString(RESET_LUA)
  }

  /**
   * Frees the Lua state. The WebAssembly module stays loaded while this
   * Portrayer is kept, for `init()` to start a new state; a worker that
   * drops the Portrayer too gives that memory back.
   */
  close(): void {
    this.engine?.global.close()
    this.engine = undefined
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
    // each portrayal loads them afresh.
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
      `OUT = {} ERRORS = {} PortrayalReset() require 'main' PortrayalInitializeContextParameters({${cps}}) PortrayalMain()`
    )
    const out = (await lua.doString(`return table.concat(OUT, '\\n')`)) as string
    const errors = (await lua.doString(`return table.concat(ERRORS, '\\n')`)) as string
    await lua.doString(`OUT = nil ERRORS = nil PortrayalReset()`)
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
