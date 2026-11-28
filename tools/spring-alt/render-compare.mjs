// Comparison renders for the alternative spring, on the same materials
// and mix convention as the existing MK1 spring renders
// (build/wurli-prototype-v5/reverb):
//   send = dry / Level  (recovers the exact internal send point, since
//          the dry path from that point is Level only, speaker EQ off)
//   send -> HPF 318 Hz (AB763 send filter) -> per-spring convolution
//   out  = dry + Amount(0.5) x 0.5 x (wetA + wetB), no renormalisation.
// Difference vs the MK1 renders: MK1's wet passes its internal V3 drive
// stage; the alternative prototype omits that circuit block on purpose
// (it is a drive stage, not part of the spring body).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav, writeWav, hpf318, peak } from './audioutil.mjs';
import { convolveSame } from './fft.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
const lutDir = join(root, 'build', 'wurli-spring-alt', 'lut');
const outDir = join(root, 'build', 'wurli-spring-alt', 'compare');
mkdirSync(outDir, { recursive: true });
const v5reverb = join(root, 'build', 'wurli-prototype-v5', 'reverb');
const manifest = JSON.parse((await import('node:fs')).readFileSync(join(lutDir, 'manifest.json'), 'utf8'));
const LEVEL = manifest.level;

const materials = [
  { name: 'pedal_chords', eventEnd: 1.9 },
  { name: 'practice_phrase', eventEnd: 1.97 },
  { name: 'C4_v65', eventEnd: 8.1 },
];
const conditions = [
  { tag: 'decay050', label: 'default' },
  { tag: 'decay085', label: 'long' },
];
const irs = {};
for (const c of conditions) {
  irs[c.tag] = {
    A: readWav(join(lutDir, `ir_springA_${c.tag}.wav`)).samples,
    B: readWav(join(lutDir, `ir_springB_${c.tag}.wav`)).samples,
  };
}

function tailSeconds(wet, rate, eventEnd) {
  const from = Math.floor(eventEnd * rate);
  let pk = 0, pkAt = -1;
  for (let i = from; i < wet.length; i++) if (Math.abs(wet[i]) > pk) { pk = Math.abs(wet[i]); pkAt = i; }
  if (pk === 0) return null;
  let last = pkAt;
  for (let i = pkAt; i < wet.length; i++) if (Math.abs(wet[i]) > pk * 1e-3) last = i;
  return (last - from) / rate;
}

const measurements = {};
for (const m of materials) {
  const dry = readWav(join(v5reverb, `${m.name}_off.wav`)).samples;
  const send = hpf318(Float64Array.from(dry, s => s / LEVEL));
  measurements[m.name] = {};
  for (const c of conditions) {
    const wa = convolveSame(send, irs[c.tag].A);
    const wb = convolveSame(send, irs[c.tag].B);
    const out = new Float32Array(dry.length);
    const wet = new Float64Array(dry.length);
    for (let i = 0; i < dry.length; i++) {
      wet[i] = 0.25 * (wa[i] + wb[i]);
      out[i] = dry[i] + wet[i];
    }
    const file = `${m.name}_alt_${c.label}.wav`;
    writeWav(join(outDir, file), out);
    measurements[m.name][c.label] = {
      file, filePeak: peak(out), wetPeak: peak(wet), tailMinus60dB_s: tailSeconds(wet, 48000, m.eventEnd),
    };
    console.log(m.name, c.label, JSON.stringify(measurements[m.name][c.label]));
  }
}
writeFileSync(join(outDir, 'measurements.json'), JSON.stringify(measurements, null, 2));
console.log('DONE', outDir);
