/* ============================================================
   SpotiBai — PWA icon generator (pure Node, no dependencies)
   Renders the green-circle logo to PNG at several sizes:
     icons/icon-192.png, icons/icon-512.png        (dark backdrop)
     icons/icon-512-maskable.png                   (full-bleed, safe)
     icons/apple-touch-icon.png                    (180, dark)
   Run: node scripts/make-icons.js
   ============================================================ */
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

/* ---------------- PNG encoding ---------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter: none
    rgba.copy
      ? rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4)
      : raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------- logo geometry (from the 24x24 brand SVG) ------------- */
const DARK = [18, 18, 18, 255]; // #121212
const GREEN = [29, 185, 84, 255]; // #1DB954
const BLACK = [0, 0, 0, 255];

// Three arcs as cubic beziers, normalized to the 24x24 logo box.
const ARCS = [
  [[6.4, 9.4], [10.3, 8.2], [14.8, 8.6], [17.9, 10.7]],
  [[7.2, 12.7], [10.3, 11.8], [13.9, 12.1], [16.5, 13.7]],
  [[8.0, 15.9], [10.4, 15.2], [13.2, 15.4], [15.4, 16.7]],
].map((pts) => pts.map(([x, y]) => [x / 24, y / 24]));

function bezierPoint(p, t) {
  const u = 1 - t;
  return [
    u * u * u * p[0][0] + 3 * u * u * t * p[1][0] + 3 * u * t * t * p[2][0] + t * t * t * p[3][0],
    u * u * u * p[0][1] + 3 * u * u * t * p[1][1] + 3 * u * t * t * p[2][1] + t * t * t * p[3][1],
  ];
}

function renderIcon(size, mode) {
  // mode: "app" = dark square + green circle; "maskable" = full-bleed green
  const D = mode === "maskable" ? 0.6 : 0.72; // logo box as fraction of canvas
  const R = D / 2;
  const strokeHalf = (1.55 / 24) * D * 0.5; // half stroke width in canvas units
  const SS = 3; // supersampling

  // Pre-sample polylines in canvas-space + bboxes
  const polylines = ARCS.map((arc) => {
    const pts = [];
    for (let i = 0; i <= 48; i++) {
      const [u, v] = bezierPoint(arc, i / 48);
      pts.push([0.5 + (u - 0.5) * D, 0.5 + (v - 0.5) * D]);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const pad = strokeHalf + 1 / size;
    return {
      pts,
      bbox: [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad],
    };
  });

  const sample = (x, y) => {
    let col = mode === "maskable" ? GREEN : DARK;
    if (mode === "app") {
      const d = Math.hypot(x - 0.5, y - 0.5);
      // soft circle edge
      if (d <= R) {
        const edge = Math.min(1, (R - d) * size * 0.5 + 0.5);
        col = blend(DARK, GREEN, edge);
      }
    }
    for (const line of polylines) {
      const [x0, y0, x1, y1] = line.bbox;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      let best = Infinity;
      for (const [px, py] of line.pts) {
        const dd = (x - px) * (x - px) + (y - py) * (y - py);
        if (dd < best) best = dd;
      }
      if (Math.sqrt(best) <= strokeHalf) {
        const cov = Math.min(1, (strokeHalf - Math.sqrt(best)) * size * 0.5 + 0.5);
        col = blend(col, BLACK, cov);
      }
    }
    return col;
  };

  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          const c = sample(x, y);
          r += c[0]; g += c[1]; b += c[2]; a += c[3];
        }
      }
      const n = SS * SS;
      const o = (py * size + px) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

function blend(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
    Math.round(a[3] + (b[3] - a[3]) * t),
  ];
}

/* ---------------- generate ---------------- */
const OUT = path.join(__dirname, "..", "icons");
fs.mkdirSync(OUT, { recursive: true });

const targets = [
  ["icon-192.png", 192, "app"],
  ["icon-512.png", 512, "app"],
  ["icon-512-maskable.png", 512, "maskable"],
  ["apple-touch-icon.png", 180, "app"],
];

for (const [name, size, mode] of targets) {
  const rgba = renderIcon(size, mode);
  const png = encodePNG(size, size, rgba);
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`icons/${name}  ${size}x${size}  ${png.length} bytes`);
}
