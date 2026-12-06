import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size, { maskable = false } = {}) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const scale = maskable ? 0.72 : 1.0;
  const offset = (size * (1 - scale)) / 2;

  const toLocal = (px) => ((px - offset) / (size * scale)) * 512;

  // Colors
  const bg = [15, 23, 42, 255]; // #0F172A
  const border = [51, 65, 85, 255]; // #334155
  const fg = [248, 250, 252, 255]; // #F8FAFC

  const distSeg = (px, py, x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  };

  const roundedRectSdf = (x, y, cx, cy, hw, hh, r) => {
    const qx = Math.abs(x - cx) - hw + r;
    const qy = Math.abs(y - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter byte
    for (let x = 0; x < size; x++) {
      const lx = toLocal(x + 0.5);
      const ly = toLocal(y + 0.5);
      let color = bg;

      // Subtle inner frame
      const frameDist = Math.abs(roundedRectSdf(lx, ly, 256, 256, 164, 164, 72));
      if (frameDist <= 7) {
        color = border;
      }

      // Organic connected dual-node mark
      const d1 = Math.hypot(lx - 204, ly - 216);
      const d2 = Math.hypot(lx - 322, ly - 286);
      const dBridge = distSeg(lx, ly, 204, 216, 322, 286);

      if (d1 <= 54 || d2 <= 64 || dBridge <= 23) {
        color = fg;
      }
      if (d1 <= 20 || d2 <= 24) {
        color = bg;
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = color[0];
      raw[idx + 1] = color[1];
      raw[idx + 2] = color[2];
      raw[idx + 3] = color[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve("public");
fs.mkdirSync(outDir, { recursive: true });

fs.writeFileSync(path.join(outDir, "apple-touch-icon.png"), renderIconPng(180));
fs.writeFileSync(path.join(outDir, "pwa-192x192.png"), renderIconPng(192));
fs.writeFileSync(path.join(outDir, "pwa-512x512.png"), renderIconPng(512));
fs.writeFileSync(
  path.join(outDir, "pwa-maskable-512x512.png"),
  renderIconPng(512, { maskable: true })
);

console.log("Generated PWA & Windows desktop icons in public/");
