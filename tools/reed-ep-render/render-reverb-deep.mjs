// Reverb extension comparison renders (2026-11-29): the previous
// maximum settings against the two extension settings -- deeper
// (Rev Amount 2.0 at Decay 0.85) and longer (Rev Decay 1.00, the
// halved-damping 10 s kernel, at Amount 1.0) -- on the standard
// reverb materials. Wet/tail measurements use the same definitions
// as render.mjs --reverb-comparison, but the renders carry a 12 s
// tail so the long setting's tail is fully captured. Band shares of
// the wet signal are reported for an early window (last event to
// +2 s) and a late window (+4 s to +8 s).
// Output: build/wurli-reverb-deep/<material>_<condition>.wav and
// measurements.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReedEpDSP, REED_EP_DEFAULTS, REED_EP_RATE as rate } from '../../reed-ep-dsp.js';
import { readWav } from '../spring-alt/audioutil.mjs';
import { fft, nextPow2 } from '../spring-alt/fft.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
const lutDir = join(root, 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);
const cabinetKernel = readWav(join(root, 'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;
const outDir = join(root, 'build', 'wurli-reverb-deep');
mkdirSync(outDir, { recursive: true });

const at = time => Math.round(time * rate);
// Material specs copied 1:1 from render.mjs (phrase/solo definitions).
function phraseEvents(sequence, pedal = []) {
  const events = pedal.map(([time, value]) => ({ frame: at(time), type: 'sustain', value }));
  let id = 0;
  for (const [time, duration, vel, keys] of sequence) for (const midi of keys) {
    events.push({ frame: at(time), type: 'on', midi, velocity: vel, id: ++id },
      { frame: at(time + duration), type: 'off', midi, id });
  }
  return events.sort((a, b) => a.frame - b.frame);
}
const TAIL = 12;
const materials = [
  { name: 'pedal_chords', seconds: 3 + TAIL, events: phraseEvents(
    [[0.1, 0.22, 85, [48, 55, 58, 63]], [0.4, 0.17, 98, [55, 60, 64, 69]],
     [0.68, 0.14, 100, [55, 59, 62, 65]], [1.1, 0.8, 65, [60]]],
    [[0.05, 127], [1.3, 0]]) },
  { name: 'practice_phrase', seconds: 3 + TAIL, events: phraseEvents(
    [[0.1, 0.23, 35, [48, 55, 58, 63]], [0.48, 0.23, 42, [53, 57, 60, 63]],
     [0.85, 0.23, 50, [46, 53, 56, 60]], [1.23, 0.17, 120, [51, 55, 58, 62]],
     [1.48, 0.15, 105, [62]], [1.72, 0.25, 42, [48, 55, 58, 63]]]) },
  { name: 'C4_v65', seconds: 9.1 + TAIL, events: [
    { frame: at(0.1), type: 'on', midi: 60, velocity: 65, id: 1 },
    { frame: at(8.1), type: 'off', midi: 60, id: 1 }] },
];

function render(spec, overrides = {}) {
  const settings = { ...REED_EP_DEFAULTS, ...overrides };
  const hasWet = settings.reverbOn && settings.reverbAmount;
  const dsp = new ReedEpDSP({ springKernels, cabinetKernel,
    params: hasWet ? settings : { ...settings, level: 1 } });
  const out = new Float32Array(at(spec.seconds));
  let start = 0;
  for (const e of spec.events) {
    dsp.render(out, start, e.frame);
    dsp.event(e);
    start = e.frame;
  }
  dsp.render(out, start, out.length);
  return out;
}
function peak(x) { let p = 0; for (const s of x) p = Math.max(p, Math.abs(s)); return p; }
function wav(name, x) {
  const b = Buffer.alloc(56 + 4 * x.length);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36); b.writeUInt32LE(4, 40); b.writeUInt32LE(x.length, 44);
  b.write('data', 48); b.writeUInt32LE(x.length * 4, 52);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 56 + i * 4);
  writeFileSync(join(outDir, name + '.wav'), b);
}

const BANDS = [[0, 250], [250, 1000], [1000, 3000], [3000, 6000], [6000, 24000]];
function bandShares(wet, fromFrame, seconds) {
  const seg = wet.subarray(fromFrame, Math.min(wet.length, fromFrame + Math.round(seconds * rate)));
  const n = nextPow2(seg.length);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < seg.length; i++)
    re[i] = seg[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (seg.length - 1)));
  fft(re, im, false);
  const sums = BANDS.map(() => 0);
  for (let bin = 1; bin < n / 2; bin++) {
    const f = bin * rate / n;
    const p = re[bin] * re[bin] + im[bin] * im[bin];
    for (let b = 0; b < BANDS.length; b++)
      if (f >= BANDS[b][0] && f < BANDS[b][1]) { sums[b] += p; break; }
  }
  const total = sums.reduce((a, b) => a + b, 0);
  return sums.map(s => total ? +(s / total).toFixed(4) : 0);
}

const conditions = [
  ['current_max', { reverbDecay: 0.85, reverbAmount: 1.0 }],
  ['new_deep', { reverbDecay: 0.85, reverbAmount: 2.0 }],
  ['new_long', { reverbDecay: 1.00, reverbAmount: 1.0 }],
];
const level = REED_EP_DEFAULTS.level;
const measurements = [];
for (const spec of materials) {
  const off = render(spec).map(x => x * level);
  wav(spec.name + '_off', off);
  const lastEvent = spec.events.at(-1).frame;
  for (const [tag, params] of conditions) {
    const out = render(spec, { reverbOn: true, ...params });
    wav(spec.name + '_' + tag, out);
    const wet = out.map((x, i) => x - off[i]);
    const wetPeak = peak(wet);
    // Same tail definition as render.mjs: from the wet peak after the
    // final event, the last crossing of -60 dB relative to that peak.
    let tailPeak = 0, tailFrame = lastEvent;
    for (let i = lastEvent; i < wet.length; i++) {
      if (Math.abs(wet[i]) > tailPeak) { tailPeak = Math.abs(wet[i]); tailFrame = i; }
    }
    let lastAbove = wet.length - 1;
    if (tailPeak) while (lastAbove > tailFrame) {
      if (Math.abs(wet[lastAbove]) >= tailPeak * 0.001) break;
      lastAbove--;
    }
    const entry = { name: spec.name, condition: tag, ...params,
      peak: peak(out), wetPeak,
      tail60_s: tailPeak && lastAbove < wet.length - 1 ? (lastAbove + 1 - tailFrame) / rate : null,
      bandsEarly: bandShares(wet, lastEvent, 2),
      bandsLate: bandShares(wet, lastEvent + Math.round(4 * rate), 4) };
    measurements.push(entry);
    console.log(JSON.stringify(entry));
  }
}
// Kernel tail-end levels: is the 10 s kernel's end far enough down
// that the truncation is inaudible?
const kernelStats = {};
for (const [tag, k] of [['decay085', springKernels[2]], ['decay100', springKernels[3]]]) {
  const kp = peak(k);
  const endPeak = peak(k.subarray(k.length - Math.round(0.5 * rate)));
  kernelStats[tag] = { samples: k.length, peak: kp,
    lastHalfSecondPeakDb: +(20 * Math.log10(endPeak / kp)).toFixed(1) };
}
console.log(JSON.stringify({ kernelStats }));
writeFileSync(join(outDir, 'measurements.json'), JSON.stringify({
  rate, level, bands: BANDS, conditions: Object.fromEntries(conditions),
  kernelStats, measurements }, null, 2) + '\n');
console.log('DONE', outDir);
