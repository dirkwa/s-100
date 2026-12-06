// Loads a cell in the demo (optionally CPU throttled), changes the safety contour and the palette,
// then drags the map and reports load timings and frame times while dragging.
// node tools/bench.ts <cell> [throttle] [tag] [extra hash, e.g. &layer=vector] [port]
import { chromium } from 'playwright'

/** What the demo page exposes for the benchmark. */
interface BenchWindow {
  __poc?: { ready: boolean; timings: Record<string, number> }
  __frames: number[]
}

const LOAD_TIMEOUT_MS = 300_000
const DRAG_STEPS = 60

const [, , cell, throttle = '1', tag = 'run', hash = '', port = '8765'] = process.argv
if (!cell) {
  console.error('usage: node tools/bench.ts <cell> [throttle] [tag] [extra hash] [port]')
  process.exit(1)
}
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1280, height: 860 } })
p.on('pageerror', (e) => {
  console.log('pageerror', e.message)
})
if (throttle !== '1') {
  const c = await p.context().newCDPSession(p)
  await c.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) })
  // Chromium cannot throttle workers: their timings stay at full speed.
}
await p.goto(`http://localhost:${port}/#cell=${cell}${hash}`)
await p.waitForFunction(() => (window as unknown as BenchWindow).__poc?.ready, null, {
  timeout: LOAD_TIMEOUT_MS
})
await p.waitForTimeout(1000)
await p.screenshot({ path: `/tmp/${tag}-day.png` })
await p.evaluate(() => {
  const s = document.getElementById('safety') as HTMLInputElement
  s.value = '5'
  s.dispatchEvent(new Event('change'))
})
await p.waitForFunction(
  () => (window as unknown as BenchWindow).__poc?.timings['re-portrayal'] !== undefined,
  null,
  { timeout: LOAD_TIMEOUT_MS }
)
await p.waitForTimeout(1000)
await p.selectOption('#palette', 'Night')
await p.waitForFunction(
  () => (window as unknown as BenchWindow).__poc?.timings['palette total'] !== undefined,
  null,
  { timeout: LOAD_TIMEOUT_MS }
)
await p.waitForTimeout(1000)
await p.evaluate(() => {
  const w = window as unknown as BenchWindow
  w.__frames = []
  let last = performance.now()
  const tick = (t: number) => {
    w.__frames.push(t - last)
    last = t
    if (w.__frames.length < 100000) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})
await p.mouse.move(400, 500)
await p.mouse.down()
for (let i = 0; i < DRAG_STEPS; i++) {
  await p.mouse.move(400 + i * 6, 500 - i * 3)
  await p.waitForTimeout(16)
}
await p.mouse.up()
const frames = await p.evaluate(() => (window as unknown as BenchWindow).__frames.slice(1))
frames.sort((x, y) => x - y)
const med = Math.round(frames[Math.floor(frames.length / 2)] ?? 0)
const p95 = Math.round(frames[Math.floor(frames.length * 0.95)] ?? 0)
console.log(
  tag,
  JSON.stringify(await p.evaluate(() => (window as unknown as BenchWindow).__poc?.timings)),
  `drag frames ${frames.length}, median ${med} ms, p95 ${p95} ms`
)
await b.close()
