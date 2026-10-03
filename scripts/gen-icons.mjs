// Generates the PWA icons (no external tools, no network): an emerald tile with a white sprout-coin glyph.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = path.resolve(import.meta.dirname, '../public/icons');
fs.mkdirSync(OUT, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, { maskable }) {
  const px = Buffer.alloc(size * (size * 4 + 1));
  const bg = [5, 150, 105]; // emerald-600
  const bgDark = [4, 120, 87];
  const radius = maskable ? 0 : size * 0.22;
  const inset = maskable ? size * 0.2 : size * 0.12; // maskable safe zone
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    px[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const o = y * (size * 4 + 1) + 1 + x * 4;
      // rounded-square mask
      const dx = Math.max(Math.abs(x + 0.5 - c) - (c - radius), 0);
      const dy = Math.max(Math.abs(y + 0.5 - c) - (c - radius), 0);
      const inside = radius === 0 || dx * dx + dy * dy <= radius * radius;
      if (!inside) {
        px.writeUInt32BE(0, o);
        continue;
      }
      const t = y / size;
      let col = bg.map((v, i) => Math.round(v * (1 - t) + bgDark[i] * t));
      // coin ring + sprout stem + two leaves
      const r = (size - 2 * inset) / 2;
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const ring = d < r && d > r * 0.8;
      const stem = Math.abs(x + 0.5 - c) < r * 0.08 && y > c - r * 0.25 && y < c + r * 0.55;
      const leaf = (cx, cy) => ((x + 0.5 - cx) / (r * 0.32)) ** 2 + ((y + 0.5 - cy) / (r * 0.17)) ** 2 < 1;
      const leaves = leaf(c - r * 0.3, c - r * 0.25) || leaf(c + r * 0.3, c - r * 0.42);
      if (ring || stem || leaves) col = [255, 255, 255];
      px[o] = col[0];
      px[o + 1] = col[1];
      px[o + 2] = col[2];
      px[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(px, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [name, size, maskable] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
  ['favicon-32.png', 32, false],
]) {
  fs.writeFileSync(path.join(OUT, name), png(size, { maskable }));
}
console.log('icons written to', OUT);
