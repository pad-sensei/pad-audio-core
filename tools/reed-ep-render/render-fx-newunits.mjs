// v20 auto-filter and RE-201 tape-only comparison. No loudness normalization.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReedEpDSP, REED_EP_DEFAULTS, REED_EP_RATE as rate } from '../../reed-ep-dsp.js';
import { readWav } from '../spring-alt/audioutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const lutDir = join(here, '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);
const loadSpring = side => ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `ir_spring${side}_decay${tag}.wav`)).samples);
const springStereoKernels = { a: loadSpring('A'), b: loadSpring('B') };
const cabinetKernel = readWav(join(here, '..', '..', '..', '..',
  'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;

const dir = process.argv[2];
if (!dir) throw new Error('Usage: node render-fx-newunits.mjs OUTPUT_DIR');
mkdirSync(dir, { recursive: true });
const at = time => Math.round(time * rate);

// Materials: the same specs as render.mjs.
const materials = [];
{
  const events = [{ frame: at(0.1), type: 'on', midi: 60, velocity: 65, id: 1 },
    { frame: at(8.1), type: 'off', midi: 60, id: 1 }];
  materials.push({ name: 'C4_v65', seconds: 9.1, events });
}
function phrase(name, sequence, pedal = []) {
  const events = pedal.map(([time, value]) => ({ frame: at(time), type: 'sustain', value }));
  let id = 0;
  for (const [time, duration, vel, keys] of sequence) for (const midi of keys) {
    events.push({ frame: at(time), type: 'on', midi, velocity: vel, id: ++id },
      { frame: at(time + duration), type: 'off', midi, id });
  }
  events.sort((a, b) => a.frame - b.frame);
  materials.push({ name, seconds: 3, events });
}
phrase('practice_phrase', [[0.1, 0.23, 35, [48,55,58,63]], [0.48, 0.23, 42, [53,57,60,63]],
  [0.85, 0.23, 50, [46,53,56,60]], [1.23, 0.17, 120, [51,55,58,62]],
  [1.48, 0.15, 105, [62]], [1.72, 0.25, 42, [48,55,58,63]]]);
phrase('pedal_chords', [[0.1, 0.22, 85, [48,55,58,63]], [0.4, 0.17, 98, [55,60,64,69]],
  [0.68, 0.14, 100, [55,59,62,65]], [1.1, 0.8, 65, [60]]], [[0.05,127],[1.3,0]]);

const conditions = [
  { name: 'off', params: {} },
  ...['moog', 'crybaby', 'vox'].map(autoModel => ({
    name: 'auto_' + autoModel,
    params: { autoOn: true, autoModel, autoAmount: .58, autoCutoff: 300, autoResonance: .58 },
  })),
  { name: 'echo_1_mono', params: { echoOn: true, echoMode: '1', echoRate: .7 } },
  { name: 'echo_4_slow', params: { echoOn: true, echoMode: '4', echoRate: .18, echoIntensity: .66 } },
  { name: 'echo_11_mono', params: { echoOn: true, echoMode: '11', echoRate: .60 } },
  { name: 'echo_11_stereo', params: { echoOn: true, echoMode: '11', echoRate: .60, echoStereo: true } },
  { name: 'echo_11_dark', params: { echoOn: true, echoMode: '11', echoRate: .60, echoTreble: 0, echoBass: .68 } },
];
for (const spec of materials) spec.seconds += 1;

function renderStereoPair(spec, overrides) {
  const dsp = new ReedEpDSP({ springKernels, springStereoKernels, cabinetKernel,
    params: { ...REED_EP_DEFAULTS, ...overrides } });
  const n = at(spec.seconds);
  const l = new Float32Array(n), r = new Float32Array(n);
  let start = 0;
  for (const e of spec.events) {
    dsp.renderStereo(l, r, start, e.frame);
    dsp.event(e);
    start = e.frame;
  }
  dsp.renderStereo(l, r, start, n);
  return { l, r };
}

function wavStereo(name, l, r) {
  const n = l.length;
  const b = Buffer.alloc(56 + 8 * n);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36); b.writeUInt32LE(4, 40); b.writeUInt32LE(n, 44);
  b.write('data', 48); b.writeUInt32LE(n * 8, 52);
  for (let i = 0; i < n; i++) {
    b.writeFloatLE(l[i], 56 + i * 8);
    b.writeFloatLE(r[i], 56 + i * 8 + 4);
  }
  writeFileSync(join(dir, name + '.wav'), b);
}

function stats(l, r) {
  let peakL = 0, peakR = 0, sumL = 0, sumR = 0, maxDiff = 0, dot = 0;
  for (let i = 0; i < l.length; i++) {
    peakL = Math.max(peakL, Math.abs(l[i]));
    peakR = Math.max(peakR, Math.abs(r[i]));
    sumL += l[i] * l[i]; sumR += r[i] * r[i];
    maxDiff = Math.max(maxDiff, Math.abs(l[i] - r[i]));
    dot += l[i] * r[i];
  }
  const rmsL = Math.sqrt(sumL / l.length), rmsR = Math.sqrt(sumR / l.length);
  return { peakL, peakR, rmsL, rmsR, maxDiff,
    correlation: dot / (Math.sqrt(sumL * sumR) || 1) };
}

const measurements = {};
for (const spec of materials) {
  measurements[spec.name] = {};
  for (const cond of conditions) {
    const { l, r } = renderStereoPair(spec, cond.params);
    wavStereo(spec.name + '_' + cond.name, l, r);
    measurements[spec.name][cond.name] = stats(l, r);
    console.log(spec.name, cond.name, JSON.stringify(measurements[spec.name][cond.name]));
  }
}
writeFileSync(join(dir, 'measurements.json'), JSON.stringify({
  rate, output: 'stereo interleaved float32; all conditions use renderStereo',
  note: 'RE-201 has one mono tape path. Stereo only pans wet heads; no RE-201 spring or BBD.',
  conditions: conditions.map(c => ({ name: c.name, params: c.params })),
  measurements }, null, 2));
console.log('wrote', dir);
