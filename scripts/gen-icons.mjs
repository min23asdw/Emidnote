// Generates the app icons (no network): an emerald tile with a white notebook and a rising chart line.
// The SVGs are the source; the PNGs (PWA manifest, Apple touch icon, favicon fallback) are rendered from them with the
// Playwright Chromium the e2e tests already install. Run: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUT = path.resolve(import.meta.dirname, '../public/icons');
const SIZE = 512;
const CENTER = SIZE / 2;

const GRADIENT =
  '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
  '<stop offset="0" stop-color="#10b981"/><stop offset="1" stop-color="#047857"/></linearGradient></defs>';

/** The notebook: a page with binder rings, a heading line and a rising chart arrow. `detail` false drops the small parts. */
const notebook = (detail) =>
  [
    '<rect x="128" y="100" width="268" height="312" rx="36" fill="#fff"/>',
    detail
      ? '<g fill="#047857"><circle cx="128" cy="170" r="16"/><circle cx="128" cy="256" r="16"/><circle cx="128" cy="342" r="16"/></g>'
      : '',
    detail ? '<path d="M188 160 H300" stroke="#a7f3d0" stroke-width="20" stroke-linecap="round"/>' : '',
    `<g fill="none" stroke="#059669" stroke-width="${detail ? 30 : 40}" stroke-linecap="round" stroke-linejoin="round">`,
    '<path d="M188 330 L248 268 L290 300 L352 214"/><path d="M318 206 H360 V248"/></g>',
  ].join('');

/**
 * `rounded`: the app's own rounded tile (transparent corners). Otherwise full bleed, for launchers that cut their own
 * shape (Android maskable, iOS); the glyph is scaled into the maskable safe zone, the middle 80%.
 */
function svg({ rounded, detail = true }) {
  const tile = `<rect width="${SIZE}" height="${SIZE}" rx="${rounded ? 116 : 0}" fill="url(#g)"/>`;
  const scale = rounded ? 1 : 0.82;
  const glyph = `<g transform="translate(${CENTER} ${CENTER}) scale(${scale}) translate(${-CENTER} ${-CENTER})">${notebook(detail)}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}">${GRADIENT}${tile}${glyph}</svg>\n`;
}

const SOURCES = {
  logo: svg({ rounded: true }),
  // Below ~32 px the rings and heading line turn to noise: a plainer glyph with a thicker line.
  small: svg({ rounded: true, detail: false }),
  bleed: svg({ rounded: false }),
};

const PNGS = [
  ['icon-192.png', 192, 'logo'],
  ['icon-512.png', 512, 'logo'],
  ['maskable-512.png', 512, 'bleed'],
  ['apple-touch-icon.png', 180, 'bleed'],
  ['favicon-32.png', 32, 'small'],
];

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'logo.svg'), SOURCES.logo);
fs.writeFileSync(path.join(OUT, 'favicon.svg'), SOURCES.small);

const browser = await chromium.launch();
try {
  for (const [name, size, source] of PNGS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const src = `data:image/svg+xml;base64,${Buffer.from(SOURCES[source]).toString('base64')}`;
    await page.setContent(
      `<body style="margin:0"><img src="${src}" width="${size}" height="${size}" style="display:block"></body>`,
    );
    await page.locator('img').evaluate((img) => img.decode());
    await page.screenshot({ path: path.join(OUT, name), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('icons written to', OUT);
