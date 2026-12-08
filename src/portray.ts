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
  }

  async portray(
    datasetLua: string,
    catalogueLua: string,
    params: ContextParameter[]
  ): Promise<PortrayalResult> {
    const lua = this.engine
    if (!lua) throw new Error('init() first')
    const t0 = performance.now()
    await lua.doString(catalogueLua)
    await lua.doString(datasetLua)
    // The catalogue's modules cache features by id (PortrayalAPI.lua's
    // featureCache), and ids repeat between datasets: loading them afresh
    // keeps one dataset's features out of the next one's portrayal.
    await lua.doString(
      `for name in pairs(package.loaded) do if not BASE_MODULES[name] then package.loaded[name] = nil end end typeInfo = nil require 'main'`
    )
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
    await lua.doString(`OUT = {} ERRORS = {}`)
    const cps = params
      .map(
        (p) =>
          `PortrayalCreateContextParameter('${p.name}','${luaParameterType(p.type)}','${p.value.replace(/'/g, "\\'")}')`
      )
      .join(',')
    const t1 = performance.now()
    await lua.doString(`PortrayalInitializeContextParameters({${cps}}) PortrayalMain()`)
    const out = (await lua.doString(`return table.concat(OUT, '\\n')`)) as string
    const errors = (await lua.doString(`return table.concat(ERRORS, '\\n')`)) as string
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
