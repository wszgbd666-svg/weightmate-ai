/**
 * Generates the app icon set without any image dependency.
 *
 * Draws a "W" mark on a green gradient at 2x and downsamples for anti-aliasing,
 * then encodes a PNG by hand (zlib + CRC32). Run: node tools/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), 'assets');

// ---------------------------------------------------------------------------
// PNG encoding
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Tiny raster canvas (unit coordinates 0..1)
// ---------------------------------------------------------------------------
class Canvas {
  constructor(size, scale = 2) {
    this.size = size;
    this.scale = scale;
    this.w = size * scale;
    this.h = size * scale;
    this.buf = Buffer.alloc(this.w * this.h * 4); // transparent
  }

  blend(x, y, [r, g, b], alpha) {
    if (alpha <= 0 || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    const a = Math.min(1, alpha);
    const dstA = this.buf[i + 3] / 255;
    const outA = a + dstA * (1 - a);
    if (outA === 0) return;
    this.buf[i] = Math.round((r * a + this.buf[i] * dstA * (1 - a)) / outA);
    this.buf[i + 1] = Math.round((g * a + this.buf[i + 1] * dstA * (1 - a)) / outA);
    this.buf[i + 2] = Math.round((b * a + this.buf[i + 2] * dstA * (1 - a)) / outA);
    this.buf[i + 3] = Math.round(outA * 255);
  }

  /** Rounded rectangle covering the full canvas (unit radius). */
  roundedRect(radius, colorAt) {
    const r = radius * this.w;
    for (let y = 0; y < this.h; y += 1) {
      for (let x = 0; x < this.w; x += 1) {
        const dx = Math.max(r - x, 0, x - (this.w - 1 - r));
        const dy = Math.max(r - y, 0, y - (this.h - 1 - r));
        const outside = Math.hypot(dx, dy) - r;
        const alpha = outside <= 0 ? 1 : Math.max(0, 1 + outside); // 1px feather
        if (alpha > 0) this.blend(x, y, colorAt(y / this.h), alpha);
      }
    }
  }

  line(x1, y1, x2, y2, width, color) {
    const ax = x1 * this.w;
    const ay = y1 * this.h;
    const bx = x2 * this.w;
    const by = y2 * this.h;
    const r = (width * this.w) / 2;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - r - 2));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx) + r + 2));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - r - 2));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(ay, by) + r + 2));
    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy || 1;

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = Math.max(0, Math.min(1, (px * vx + py * vy) / lenSq));
        const dist = Math.hypot(px - vx * t, py - vy * t);
        const alpha = dist <= r ? 1 : Math.max(0, 1 - (dist - r));
        if (alpha > 0) this.blend(x, y, color, alpha);
      }
    }
  }

  /** Box-filter downsample to the target size. */
  toBuffer() {
    const out = Buffer.alloc(this.size * this.size * 4);
    const f = this.scale;
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let sy = 0; sy < f; sy += 1) {
          for (let sx = 0; sx < f; sx += 1) {
            const i = ((y * f + sy) * this.w + (x * f + sx)) * 4;
            const alpha = this.buf[i + 3] / 255;
            r += this.buf[i] * alpha;
            g += this.buf[i + 1] * alpha;
            b += this.buf[i + 2] * alpha;
            a += alpha;
          }
        }
        const n = f * f;
        const o = (y * this.size + x) * 4;
        if (a > 0) {
          out[o] = Math.round(r / a);
          out[o + 1] = Math.round(g / a);
          out[o + 2] = Math.round(b / a);
        }
        out[o + 3] = Math.round((a / n) * 255);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Brand mark
// ---------------------------------------------------------------------------
const FROM = [22, 163, 74]; // #16A34A
const TO = [13, 148, 136]; // #0D9488
const WHITE = [255, 255, 255];

function gradientAt(t) {
  return [
    Math.round(FROM[0] + (TO[0] - FROM[0]) * t),
    Math.round(FROM[1] + (TO[1] - FROM[1]) * t),
    Math.round(FROM[2] + (TO[2] - FROM[2]) * t),
  ];
}

/** The "W" is four strokes inside a fixed box; `inset` shrinks it for the safe zone. */
function drawMark(canvas, color, inset = 0) {
  const padX = 0.235 + inset;
  const padY = 0.30 + inset * 0.6;
  const x0 = padX;
  const x1 = 1 - padX;
  const top = padY;
  const bottom = 1 - padY;
  const width = 0.072 * (1 - inset * 1.2);
  const mid = (x0 + x1) / 2;
  const inner = (x1 - x0) * 0.27;
  const pts = [
    [x0, top],
    [x0 + inner, bottom],
    [mid, top + (bottom - top) * 0.45],
    [x1 - inner, bottom],
    [x1, top],
  ];
  for (let i = 0; i < pts.length - 1; i += 1) {
    canvas.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], width, color);
  }
}

function writeIcon(name, size, { background, markInset = 0, markColor = WHITE }) {
  const canvas = new Canvas(size, 2);
  if (background) canvas.roundedRect(0.22, (t) => gradientAt(t));
  drawMark(canvas, markColor, markInset);
  const png = encodePng(size, size, canvas.toBuffer());
  const path = resolve(OUT_DIR, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, png);
  console.log(`wrote ${name} (${size}x${size}, ${(png.length / 1024).toFixed(1)} KB)`);
}

mkdirSync(OUT_DIR, { recursive: true });
writeIcon('icon.png', 1024, { background: true });
// Android adaptive foreground: transparent, content inside the 66% safe zone.
writeIcon('adaptive-icon.png', 1024, { background: false, markInset: 0.17 });
// Splash mark sits on the dark canvas colour.
writeIcon('splash-icon.png', 512, { background: false });
writeIcon('favicon.png', 48, { background: true });
