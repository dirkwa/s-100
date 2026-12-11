// What a page needs to keep a cell's portrayal and use it again instead of running the rules.
import type { ContextParameter } from './portray.ts'

/** What of a packed catalogue decides the drawing instructions. */
export interface PortrayalRules {
  rules: Record<string, string>
  hostLua: string
  fcLua: string
}

const catalogueDigests = new WeakMap<PortrayalRules, Promise<string>>()

/**
 * A key that changes whenever the instructions could: the cell's files
 * (base and updates, in order), the catalogue's rules, its host and
 * feature catalogue, and the context parameters. The palette is not in
 * it: palettes only colour the instructions. A catalogue's digest is
 * worked out once per object, so a packed catalogue is taken as it was
 * packed: one that changes is a new object.
 */
export async function portrayalKey(
  files: Uint8Array[],
  catalogue: PortrayalRules,
  params: ContextParameter[]
): Promise<string> {
  const parts = [await catalogueDigest(catalogue), JSON.stringify(params)]
  for (const file of files) parts.push(await digest(file))
  return digest(new TextEncoder().encode(parts.join('\n')))
}

function catalogueDigest(catalogue: PortrayalRules): Promise<string> {
  let d = catalogueDigests.get(catalogue)
  if (!d) {
    const names = Object.keys(catalogue.rules).sort()
    const text = [
      catalogue.hostLua,
      catalogue.fcLua,
      ...names.flatMap((n) => [n, catalogue.rules[n]])
    ].join('\0')
    d = digest(new TextEncoder().encode(text))
    catalogueDigests.set(catalogue, d)
  }
  return d
}

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Drawing instructions as one string, the way the rules emit them: `id\tinstructions` lines. */
export function packInstructions(instructions: Map<string, string>): string {
  let out = ''
  for (const [id, text] of instructions) out += `${id}\t${text}\n`
  return out
}

export function unpackInstructions(packed: string): Map<string, string> {
  const instructions = new Map<string, string>()
  for (const line of packed.split('\n')) {
    if (!line) continue
    const tab = line.indexOf('\t')
    instructions.set(line.slice(0, tab), line.slice(tab + 1))
  }
  return instructions
}
