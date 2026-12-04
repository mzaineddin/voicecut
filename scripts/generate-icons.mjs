/**
 * Generates crisp PNG PWA & Apple Touch icons (180x180, 192x192, 512x512)
 * using only Node built-in zlib/fs so there are zero native image dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (1 + width * 4);
    raw[rowOffset] = 0;
    rgba.copy(raw, rowOffset + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function blendPixel(rgba, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const alpha = clamp(a, 0, 1);
  const inv = 1 - alpha;
  rgba[idx] = Math.round(r * alpha + rgba[idx] * inv);
  rgba[idx + 1] = Math.round(g * alpha + rgba[idx + 1] * inv);
  rgba[idx + 2] = Math.round(b * alpha + rgba[idx + 2] * inv);
  rgba[idx + 3] = 255;
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay || 1), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const s = size / 512;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / s;
      const py = (y + 0.5) / s;
      const idx = (y * size + x) * 4;

      // Deep dark gradient background
      const t = (px + py) / 1024;
      rgba[idx] = Math.round(23 * (1 - t) + 11 * t);
      rgba[idx + 1] = Math.round(25 * (1 - t) + 12 * t);
      rgba[idx + 2] = Math.round(32 * (1 - t) + 15 * t);
      rgba[idx + 3] = 255;

      // Teal waveform bars
      const bars = [
        [95, 256, 11, 38],
        [133, 256, 11, 84],
        [379, 256, 11, 84],
        [417, 256, 11, 38],
      ];
      for (const [cx, cy, hw, hh] of bars) {
        const d = sdRoundedBox(px, py, cx, cy, hw, hh, hw);
        const a = clamp(0.5 - d * s, 0, 1);
        if (a > 0) blendPixel(rgba, size, x, y, 34, 134, 122, a);
      }

      // Red center circle
      const cd = Math.hypot(px - 256, py - 256) - 102;
      const ca = clamp(0.5 - cd * s, 0, 1);
      if (ca > 0) {
        const gt = clamp((py - 154) / 204, 0, 1);
        const cr = Math.round(255 * (1 - gt) + 225 * gt);
        const cg = Math.round(59 * (1 - gt) + 29 * gt);
        const cb = Math.round(86 * (1 - gt) + 72 * gt);
        blendPixel(rgba, size, x, y, cr, cg, cb, ca);
      }

      // White microphone capsule
      const md = sdRoundedBox(px, py, 256, 234, 24, 42, 24);
      const ma = clamp(0.5 - md * s, 0, 1);
      if (ma > 0) blendPixel(rgba, size, x, y, 255, 255, 255, ma);

      // White microphone arc (bottom semicircle y >= 258, radius 48, thickness 14)
      let arcD = 999;
      if (py >= 258) {
        arcD = Math.abs(Math.hypot(px - 256, py - 258) - 48) - 7;
      } else {
        const leftEnd = Math.hypot(px - 208, py - 258) - 7;
        const rightEnd = Math.hypot(px - 304, py - 258) - 7;
        arcD = Math.min(leftEnd, rightEnd);
      }
      const stemD = sdSegment(px, py, 256, 306, 256, 332) - 7;
      const baseD = sdSegment(px, py, 232, 332, 280, 332) - 7;
      const strokeD = Math.min(arcD, stemD, baseD);
      const sa = clamp(0.5 - strokeD * s, 0, 1);
      if (sa > 0) blendPixel(rgba, size, x, y, 255, 255, 255, sa);
    }
  }

  return encodePNG(size, size, rgba);
}

const outDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(outDir, { recursive: true });
for (const [name, size] of [
  ['apple-touch-icon.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
]) {
  fs.writeFileSync(path.join(outDir, name), renderIcon(size));
  console.log(`Generated public/${name} (${size}x${size})`);
}
