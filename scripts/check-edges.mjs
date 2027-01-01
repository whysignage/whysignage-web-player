// Run with Playwright and its Chromium + WebKit browsers installed locally.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';

const engines = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const source = readFileSync(new URL('../src/renderer/iframe.ts', import.meta.url), 'utf8');
const script = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
for (const name of ['chromium', 'webkit']) {
  const browser = await engines[name].launch({
    executablePath: name === 'chromium' ? process.env.CHROMIUM_PATH : process.env.WEBKIT_PATH,
  });
  try {
    for (const deviceScaleFactor of [1, 1.25, 2, 2.75, 3]) {
      const page = await browser.newPage({ viewport: { width: 400, height: 560 }, deviceScaleFactor });
      await page.route('**/*', route => route.fulfill({
        contentType: 'text/html',
        body: '<style>html,body{background:#091932;margin:0}</style>',
      }));
      await page.setContent('<style>body{background:black;margin:20px}div{margin-bottom:10px}</style>');
      await page.addScriptTag({ content: 'window.exports = {};\n' + script });
      await page.evaluate(async () => {
        const renderer = new window.exports.IframeZoneRenderer();
        for (const [width, height] of [[337.5, 320], [337, 180.5]]) {
          const box = document.body.appendChild(document.createElement('div'));
          box.style.cssText = 'width:' + width + 'px;height:' + height + 'px';
          const frame = renderer.mount(box, String(width), { src: 'https://fixture.test/' });
          await new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
        }
      });
      const png = await page.screenshot();
      const result = await page.evaluate(async data => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
        let bright = 0;
        const blue = [0, 0];
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
          if (Math.min(r, g, b) > 110) bright++;
          if (Math.abs(r-9)<10 && Math.abs(g-25)<10 && Math.abs(b-50)<10)
            blue[i/4/img.width < img.height*345/560 ? 0 : 1]++;
        }
        return { bright, coverage: blue.map(n => n/(img.width*img.height)) };
      }, png.toString('base64'));
      console.log(name, deviceScaleFactor, result);
      assert.equal(result.bright, 0);
      assert.ok(result.coverage[0] > 0.46 && result.coverage[1] > 0.25);
      await page.close();
    }
  } finally { await browser.close(); }
}
