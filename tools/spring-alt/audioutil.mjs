import { readFileSync, writeFileSync } from 'node:fs';

// Tolerant float32 WAV reader (walks chunks; handles the 'fact' chunk
// written by tools/reed-ep-render/render.mjs).
export function readWav(path) {
  const b = readFileSync(path);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE')
    throw new Error('not a WAV: ' + path);
  let rate = 0, dataOff = -1, dataLen = 0, fmt = 0, channels = 1;
  for (let off = 12; off + 8 <= b.length;) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = b.readUInt16LE(off + 8);
      channels = b.readUInt16LE(off + 10);
      rate = b.readUInt32LE(off + 12);
    } else if (id === 'data') { dataOff = off + 8; dataLen = size; break; }
    off += 8 + size + (size & 1);
  }
  if (fmt !== 3 || channels !== 1 || dataOff < 0) throw new Error('unsupported WAV: ' + path);
  const n = dataLen / 4;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readFloatLE(dataOff + 4 * i);
  return { rate, samples: out };
}

// Same on-disk format as render.mjs (float32, 'fact' chunk, 56-byte header).
export function writeWav(path, x, rate = 48000) {
  const b = Buffer.alloc(56 + 4 * x.length);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36); b.writeUInt32LE(4, 40); b.writeUInt32LE(x.length, 44);
  b.write('data', 48); b.writeUInt32LE(x.length * 4, 52);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 56 + i * 4);
  writeFileSync(path, b);
}

// One-pole high-pass, AB763 reverb send (318 Hz).
export function hpf318(x, rate = 48000) {
  const a = 1 - Math.exp(-2 * Math.PI * 318 / rate);
  const out = new Float64Array(x.length);
  let low = 0;
  for (let i = 0; i < x.length; i++) { low += a * (x[i] - low); out[i] = x[i] - low; }
  return out;
}

export function peak(x) { let p = 0; for (const s of x) p = Math.max(p, Math.abs(s)); return p; }
