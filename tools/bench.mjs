import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
const [,, cell, throttle = '1', tag = 'x', hash = ''] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
p.on('pageerror', e => console.log('pageerror', e.message));
if (throttle !== '1') { const c = await p.context().newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) }); }
await p.goto(`http://localhost:8765/#cell=${cell}${hash}`);
await p.waitForFunction(() => window.__poc?.ready, null, { timeout: 300000 });
await p.waitForTimeout(1000);
await p.screenshot({ path: `/tmp/${tag}-day.png` });
await p.evaluate(async () => { const s = document.getElementById('safety'); s.value = '5'; s.dispatchEvent(new Event('change')); });
await p.waitForFunction(() => window.__poc.timings['re-portrayal'] !== undefined, null, { timeout: 300000 });
await p.waitForTimeout(2000);
await p.screenshot({ path: `/tmp/${tag}-sc5.png` });
await p.selectOption('#palette', 'Night');
await p.waitForFunction(() => window.__poc.timings['palette total'] !== undefined, null, { timeout: 300000 });
await p.waitForTimeout(1000);
await p.screenshot({ path: `/tmp/${tag}-night.png` });
// pan benchmark: 10 pans, render time each
const pans = await p.evaluate(async () => { const m = window.__poc.map; const v = m.getView(); const out=[]; for (let i=0;i<8;i++){ const c=v.getCenter(); v.setCenter([c[0]+ (i%2?-1:1)*v.getResolution()*300, c[1]]); const t=performance.now(); await new Promise(r=>m.once('rendercomplete',r)); out.push(Math.round(performance.now()-t)); } return out; });
console.log(tag, JSON.stringify(await p.evaluate(() => window.__poc.timings)), 'pans', pans.join(','));
console.log(await p.textContent('#stats'));
await b.close();
