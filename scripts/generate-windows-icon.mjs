import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

// Use the launcher geometry with the Windows monochrome palette.

const SIZES = [256, 64, 48, 32, 16];
const OUTPUT = resolve(import.meta.dirname, '../desktop/App/Assets/typebridge.ico');

const BG = [0x20, 0x20, 0x20, 0xff];
const LETTER = [0xff, 0xff, 0xff, 0xff];
const ARROW = [0xb8, 0xb8, 0xb8, 0xff];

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

function insideRoundedTile(vx, vy) {
  const r = 22;
  const min = 4;
  const max = 104;
  if (vx < min || vx > max || vy < min || vy > max) return false;
  if (vx < min + r && vy < min + r) return (vx - (min + r)) ** 2 + (vy - (min + r)) ** 2 <= r * r;
  if (vx > max - r && vy < min + r) return (vx - (max - r)) ** 2 + (vy - (min + r)) ** 2 <= r * r;
  if (vx < min + r && vy > max - r) return (vx - (min + r)) ** 2 + (vy - (max - r)) ** 2 <= r * r;
  if (vx > max - r && vy > max - r) return (vx - (max - r)) ** 2 + (vy - (max - r)) ** 2 <= r * r;
  return true;
}

// M24,26 h40 v10 h-15 v45 h-10 v-45 h-15 z
const T_POLY = [
  [24, 26], [64, 26], [64, 36], [49, 36],
  [49, 81], [39, 81], [39, 36], [24, 36]
];

// M62,51 h20 v24 h-8 v-10 l-16,16 l-6,-6 l16,-16 h-6 z
const ARROW_POLY = [
  [62, 51], [82, 51], [82, 75], [74, 75],
  [74, 65], [58, 81], [52, 75], [68, 59], [62, 59]
];

function sampleColor(vx, vy) {
  if (!insideRoundedTile(vx, vy)) return [0, 0, 0, 0];
  if (pointInPolygon(vx, vy, ARROW_POLY)) return ARROW;
  if (pointInPolygon(vx, vy, T_POLY)) return LETTER;
  return BG;
}

function renderRgba(size) {
  const ss = size <= 32 ? 6 : 4;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const vx = ((x + (sx + 0.5) / ss) / size) * 108;
          const vy = ((y + (sy + 0.5) / ss) / size) * 108;
          const [sr, sg, sb, sa] = sampleColor(vx, vy);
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
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(16 * entries.length);
  let offset = header.length + dir.length;
  for (let i = 0; i < entries.length; i++) {
    const { size, png } = entries[i];
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }
  return Buffer.concat([header, dir, ...entries.map(e => e.png)]);
}

const frames = SIZES.map(size => ({ size, png: encodePng(size, renderRgba(size)) }));
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, buildIco(frames));
console.log(`Generated ${OUTPUT} with sizes ${SIZES.join(', ')}`);
