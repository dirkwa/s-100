// Loads a cell in the demo (optionally CPU throttled), changes the safety contour and the palette,
// then drags the map and reports load timings and frame times while dragging.
// node tools/bench.mjs <cell> [throttle] [tag] [extra hash, e.g. &layer=vector] [port]
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [, , cell, throttle = '1', tag = 'run', hash = '', port = '8765'] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
p.on('pageerror', (e) => console.log('pageerror', e.message));
if (throttle !== '1') {
  const c = await p.context().newCDPSession(p);
  await c.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) });
  // Chromium cannot throttle workers: their timings stay at full speed.
}
await p.goto(`http://localhost:${port}/#cell=${cell}${hash}`);
await p.waitForFunction(() => window.__poc?.ready, null, { timeout: 300000 });
await p.waitForTimeout(1000);
await p.screenshot({ path: `/tmp/${tag}-day.png` });
await p.evaluate(() => {
  const s = document.getElementById('safety');
  s.value = '5';
  s.dispatchEvent(new Event('change'));
});
await p.waitForFunction(() => window.__poc.timings['re-portrayal'] !== undefined, null, { timeout: 300000 });
await p.waitForTimeout(1000);
await p.selectOption('#palette', 'Night');
await p.waitForFunction(() => window.__poc.timings['palette total'] !== undefined, null, { timeout: 300000 });
await p.waitForTimeout(1000);
await p.evaluate(() => {
  window.__frames = [];
  let last = performance.now();
  const tick = (t) => {
    window.__frames.push(t - last);
    last = t;
    if (window.__frames.length < 100000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
await p.mouse.move(400, 500);
await p.mouse.down();
for (let i = 0; i < 60; i++) {
  await p.mouse.move(400 + i * 6, 500 - i * 3);
  await p.waitForTimeout(16);
}
await p.mouse.up();
const frames = await p.evaluate(() => window.__frames.slice(1));
frames.sort((a, b) => a - b);
const med = Math.round(frames[Math.floor(frames.length / 2)]);
const p95 = Math.round(frames[Math.floor(frames.length * 0.95)]);
console.log(tag, JSON.stringify(await p.evaluate(() => window.__poc.timings)), `drag frames ${frames.length}, median ${med} ms, p95 ${p95} ms`);
await b.close();
