import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

// Renders Android launcher mipmap PNGs and Google Play 512x512 icon from the safe-zone
// TypeBridge adaptive foreground geometry and the monochrome Windows icon palette.

const DENSITIES = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];

const RES_DIR = resolve(import.meta.dirname, '../android/app/src/main/res');
const PLAY_ICON_PATH = resolve(import.meta.dirname, '../.local/play-store-assets/icon-512.png');

const BG = [0x20, 0x20, 0x20, 0xff];
const LETTER = [0xff, 0xff, 0xff, 0xff];
const ARROW = [0xb8, 0xb8, 0xb8, 0xff];

// Safe-zone foreground coordinates from android/app/src/main/res/drawable/ic_launcher_foreground.xml
const T_POLY = [
  [33.12, 34.2], [61.92, 34.2], [61.92, 41.4], [51.12, 41.4],
  [51.12, 73.8], [43.92, 73.8], [43.92, 41.4], [33.12, 41.4],
];

const ARROW_POLY = [
  [60.48, 52.2], [74.88, 52.2], [74.88, 69.48], [69.12, 69.48],
  [69.12, 62.28], [57.6, 73.8], [53.28, 69.48], [64.8, 57.96], [60.48, 57.96],
];

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function insideRoundedTile(nx, ny) {
  const min = 0.04;
  const max = 0.96;
  const r = 0.21;
  if (nx < min || nx > max || ny < min || ny > max) return false;
  if (nx < min + r && ny < min + r) return (nx - (min + r)) ** 2 + (ny - (min + r)) ** 2 <= r * r;
  if (nx > max - r && ny < min + r) return (nx - (max - r)) ** 2 + (ny - (min + r)) ** 2 <= r * r;
  if (nx < min + r && ny > max - r) return (nx - (min + r)) ** 2 + (ny - (max - r)) ** 2 <= r * r;
  if (nx > max - r && ny > max - r) return (nx - (max - r)) ** 2 + (ny - (max - r)) ** 2 <= r * r;
  return true;
}

function insideCircleTile(nx, ny) {
  const r = 0.46;
  return (nx - 0.5) ** 2 + (ny - 0.5) ** 2 <= r * r;
}

function sampleColor(nx, ny, shape) {
  if (shape === 'rounded' && !insideRoundedTile(nx, ny)) return [0, 0, 0, 0];
  if (shape === 'round' && !insideCircleTile(nx, ny)) return [0, 0, 0, 0];

  const scale = shape === 'full' ? 1.0 : 0.92;
  const vx = 18 + ((nx - 0.5) / scale + 0.5) * 72;
  const vy = 18 + ((ny - 0.5) / scale + 0.5) * 72;

  if (pointInPolygon(vx, vy, ARROW_POLY)) return ARROW;
  if (pointInPolygon(vx, vy, T_POLY)) return LETTER;
  return BG;
}

function renderRgba(size, shape) {
  const ss = 8;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const nx = (x + (sx + 0.5) / ss) / size;
          const ny = (y + (sy + 0.5) / ss) / size;
          const [sr, sg, sb, sa] = sampleColor(nx, ny, shape);
          const wf = sa / 255;
          r += sr * wf;
          g += sg * wf;
          b += sb * wf;
          a += sa;
        }
      }
      const n = ss * ss;
      const outA = Math.round(a / n);
      const offset = (y * size + x) * 4;
      if (outA > 0) {
        const inv = 255 / a;
        rgba[offset] = Math.min(255, Math.round(r * inv));
        rgba[offset + 1] = Math.min(255, Math.round(g * inv));
        rgba[offset + 2] = Math.min(255, Math.round(b * inv));
      }
      rgba[offset + 3] = outA;
    }
  }
  return rgba;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(filePath, size, shape) {
  mkdirSync(dirname(filePath), { recursive: true });
  const png = encodePng(size, renderRgba(size, shape));
  writeFileSync(filePath, png);
  console.log(`Generated ${filePath} (${size}x${size}, ${shape}, ${png.length} bytes)`);
}

for (const [folder, size] of DENSITIES) {
  writePng(resolve(RES_DIR, folder, 'ic_launcher.png'), size, 'rounded');
  writePng(resolve(RES_DIR, folder, 'ic_launcher_round.png'), size, 'round');
}
writePng(PLAY_ICON_PATH, 512, 'full');
