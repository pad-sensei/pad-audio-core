import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ReedEpDSP, REED_EP_DEFAULTS, REED_EP_RATE as rate } from '../../reed-ep-dsp.js';
import { readWav } from '../spring-alt/audioutil.mjs';
import { fft, nextPow2 } from '../spring-alt/fft.mjs';

// Spring LUT kernels (canonical WAV form), shared by every render.
const lutDir = join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);

// Cabinet IR kernel (canonical WAV form), shared by every render.
const cabinetKernel = readWav(join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', 'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;

const dir = process.argv[2];
if (!dir) throw new Error('Usage: node render.mjs OUTPUT_DIR [PARAMS_JSON] [--tremolo-comparison] [--reverb-comparison] [--speaker-comparison] [--effects-comparison] [--eq-comparison]');
const args = process.argv.slice(3);
const params = JSON.parse(args.find(arg => !arg.startsWith('--')) ?? '{}');
const effectiveParams = new ReedEpDSP({ params }).params;
const comparison = args.includes('--tremolo-comparison');
mkdirSync(dir, { recursive: true });
const cases = [];
const at = time => Math.round(time * rate);
function solo(key, midi, velocity, group) {
  cases.push({ name: key + '_v' + velocity, key, midi, velocity, group, seconds: 9.1,
    events: [{ frame: at(0.1), type: 'on', midi, velocity, id: 1 },
      { frame: at(8.1), type: 'off', midi, id: 1 }] });
}
for (const [key, midi] of Object.entries({ A1: 33, C2: 36, E3: 52, F3: 53, C4: 60, C5: 72, C6: 84, C7: 96 }))
  for (const v of [30, 65, 95, 120]) solo(key, midi, v, 'grid');
for (const [key, midi] of Object.entries({ E3: 52, C4: 60, C6: 84 }))
  for (const v of [20, 40, 64, 90, 110, 127]) solo(key, midi, v, 'holdout');
solo('G3', 55, 65, 'unused-key');
solo('B4', 71, 95, 'unused-key');

function phrase(name, sequence, pedal = []) {
  const events = pedal.map(([time, value]) => ({ frame: at(time), type: 'sustain', value }));
  let id = 0;
  for (const [time, duration, vel, keys] of sequence) for (const midi of keys) {
    events.push({ frame: at(time), type: 'on', midi, velocity: vel, id: ++id },
      { frame: at(time + duration), type: 'off', midi, id });
  }
  events.sort((a, b) => a.frame - b.frame);
  cases.push({ name, group: 'phrase', seconds: 3, events });
}
phrase('practice_phrase', [[0.1, 0.23, 35, [48,55,58,63]], [0.48, 0.23, 42, [53,57,60,63]],
  [0.85, 0.23, 50, [46,53,56,60]], [1.23, 0.17, 120, [51,55,58,62]],
  [1.48, 0.15, 105, [62]], [1.72, 0.25, 42, [48,55,58,63]]]);
phrase('repeat_16ths', Array.from({ length: 12 }, (_, i) => [0.1 + i * 0.125, 0.085, i % 4 === 0 ? 110 : 55, [60]]));
phrase('pedal_chords', [[0.1, 0.22, 85, [48,55,58,63]], [0.4, 0.17, 98, [55,60,64,69]],
  [0.68, 0.14, 100, [55,59,62,65]], [1.1, 0.8, 65, [60]]], [[0.05,127],[1.3,0]]);
phrase('headroom_chord', [[0.1, 1, 127, [48,55,60,64,67,72,76,79]]]);

function render(spec, multiple = 1, pickup = null, overrides = {}) {
  const settings = { ...effectiveParams, ...overrides };
  const hasWet = settings.reverbOn && settings.reverbAmount;
  // Only the dry path commutes with Level. Keep its historical Float32
  // rounding order, but feed the actual playing level into the nonlinear V3.
  const dsp = new ReedEpDSP({ evaluationRate: rate * multiple, springKernels, cabinetKernel,
    params: hasWet ? settings : { ...settings, level: 1 } });
  const out = new Float32Array(at(spec.seconds) * multiple);
  let start = 0;
  for (const e of spec.events) {
    const end = e.frame * multiple;
    dsp.render(out, start, end, pickup);
    dsp.event(e);
    start = end;
  }
  dsp.render(out, start, out.length, pickup);
  return out;
}
function peak(x) { let p = 0; for (const s of x) p = Math.max(p, Math.abs(s)); return p; }
const fileGain = (settings = effectiveParams) => settings.reverbOn && settings.reverbAmount ? 1 : settings.level;
function wav(name, x, level = fileGain()) {
  const b = Buffer.alloc(56 + 4 * x.length);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36); b.writeUInt32LE(4, 40); b.writeUInt32LE(x.length, 44);
  b.write('data', 48); b.writeUInt32LE(x.length * 4, 52);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i] * level, 56 + i * 4);
  writeFileSync(join(dir, name + '.wav'), b);
}
function midi(spec) {
  // 120 BPM, 24000 ticks per quarter -> one tick per 48 kHz sample.
  const vlq = n => { const bytes = [n & 127]; while ((n >>= 7)) bytes.unshift((n & 127) | 128); return bytes; };
  const track = [0, 0xff, 0x51, 3, 7, 0xa1, 0x20];
  let start = 0;
  for (const e of spec.events) {
    track.push(...vlq(e.frame - start), ...(e.type === 'on' ? [0x90, e.midi, e.velocity]
      : e.type === 'off' ? [0x80, e.midi, 0] : [0xb0, 64, e.value]));
    start = e.frame;
  }
  track.push(...vlq(at(spec.seconds) - start), 0xff, 0x2f, 0);
  const header = Buffer.from('4d54686400000006000000015dc04d54726b00000000', 'hex');
  header.writeUInt32BE(track.length, 18);
  writeFileSync(join(dir, spec.name + '.mid'), Buffer.concat([header, Buffer.from(track)]));
}
const rendered = cases.map(spec => ({ spec, out: render(spec) }));
const largestChord = Math.max(...rendered.filter(item => item.spec.group === 'phrase').map(item => peak(item.out)));
const gain = effectiveParams.level;
for (const { spec, out } of rendered) {
  wav(spec.name, out);
  midi(spec);
}
for (const spec of cases.filter(s => /^C[67]_v120$/.test(s.name))) {
  const high = render(spec, 8);
  const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', '384000', '-ac', '1', '-i', 'pipe:0',
    '-af', 'aresample=48000:filter_size=128:cutoff=0.98', '-f', 'f32le', 'pipe:1'],
    { input: Buffer.from(high.buffer), maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.error || result.stderr.toString());
  wav(spec.name + '_8x', new Float32Array(Uint8Array.from(result.stdout).buffer));
}
for (const v of [30, 65, 120]) {
  const spec = cases.find(s => s.name === 'C4_v' + v);
  const pickup = new Float32Array(at(spec.seconds));
  render(spec, 1, pickup);
  wav(spec.name + '_pickup', pickup);
}
writeFileSync(join(dir, 'conditions.json'), JSON.stringify({ rate, output: 'mono electric, float32',
  params: effectiveParams, gain, largestChord, reference: null, cases }, null, 2));
if (comparison) {
  const settings = { level: REED_EP_DEFAULTS.level, tremoloFreq: 6, tremoloDepth: 0.7 };
  const chord = { name: 'held_chord', seconds: 9.1, events: [48, 55, 60, 63].flatMap((midi, i) => [
    { frame: at(0.1), type: 'on', midi, velocity: 65, id: i + 1 },
    { frame: at(8.1), type: 'off', id: i + 1 },
  ]).sort((a, b) => a.frame - b.frame) };
  mkdirSync(join(dir, 'tremolo'), { recursive: true });
  for (const spec of [cases.find(s => s.name === 'practice_phrase'), chord, cases.find(s => s.name === 'C4_v65')])
    for (const mode of spec.name === 'C4_v65' ? ['optical'] : ['off', 'simple', 'optical']) {
      const patch = { ...settings, tremoloOn: mode !== 'off', tremoloMode: mode };
      wav('tremolo/' + spec.name + '_' + mode, render(spec, 1, null, patch), fileGain({ ...effectiveParams, ...patch }));
    }
  writeFileSync(join(dir, 'tremolo', 'conditions.json'), JSON.stringify({
    params: new ReedEpDSP({ params: { ...params, ...settings } }).params, heldChord: chord,
    modes: ['off', 'simple', 'optical'],
  }, null, 2));
}
if (comparison) {
  mkdirSync(join(dir, 'treble'), { recursive: true });
  phrase('treble_phrase', [[0.1, 0.18, 65, [72, 79]], [0.32, 0.14, 95, [84]], [0.51, 0.14, 120, [88]],
    [0.70, 0.18, 120, [96]], [0.94, 0.14, 95, [91]], [1.12, 0.22, 120, [84, 88, 96]], [1.55, 0.35, 65, [72, 79]]]);
  const spec = cases.pop();
  wav('treble/' + spec.name, render(spec));
  midi({ ...spec, name: 'treble/' + spec.name });
  writeFileSync(join(dir, 'treble', 'conditions.json'), JSON.stringify(spec, null, 2));
}
console.log(cases.length + ' model WAV/MIDI pairs; common gain=' + gain);

if (args.includes('--reverb-comparison')) {
  mkdirSync(join(dir, 'reverb'), { recursive: true });
  const measurements = [];
  const settings = REED_EP_DEFAULTS;
  for (const name of ['pedal_chords', 'practice_phrase', 'C4_v65', 'headroom_chord']) {
    const source = cases.find(s => s.name === name);
    const spec = { ...source, seconds: source.seconds + 5 };
    const off = render(spec, 1, null, settings).map(x => x * settings.level);
    for (const [mode, reverbDecay] of [['off', 0.5], ['spring_default', 0.5], ['spring_long', 0.85]]) {
      const enabled = mode !== 'off';
      const out = enabled ? render(spec, 1, null, { ...settings, reverbOn: true, reverbDecay }) : off;
      if (name !== 'headroom_chord') wav('reverb/' + name + '_' + mode, out, 1);

      const wet = out.map((x, i) => x - off[i]);
      const wetPeak = peak(wet);
      const lastEvent = source.events.at(-1).frame;
      // -60 dB relative to the wet peak after the final MIDI event.
      // Use the last crossing to avoid counting a dip between echoes.
      let tailPeak = 0, tailFrame = lastEvent;
      for (let i = lastEvent; i < wet.length; i++) {
        if (Math.abs(wet[i]) > tailPeak) {
          tailPeak = Math.abs(wet[i]);
          tailFrame = i;
        }
      }
      let lastAbove = wet.length - 1;
      if (tailPeak) while (lastAbove > tailFrame) {
        if (Math.abs(wet[lastAbove]) >= tailPeak * 0.001) break;
        lastAbove--;
      }
      measurements.push({ name, mode, seconds: spec.seconds, peak: peak(out), wetPeak, tailPeak,
        tailPeak_s: tailPeak ? tailFrame / rate : null,
        tail60_s: tailPeak && lastAbove < wet.length - 1 ? (lastAbove + 1 - tailFrame) / rate : null });
    }
  }
  writeFileSync(join(dir, 'reverb', 'measurements.json'), JSON.stringify({ rate, level: settings.level,
    reverbAmount: settings.reverbAmount, measurements }, null, 2) + '\n');
}

if (args.includes('--effects-comparison')) {
  mkdirSync(join(dir, 'effects'), { recursive: true });
  const settings = REED_EP_DEFAULTS;
  const variants = {
    off: {},
    comp: { compOn: true },
    phaser: { phaserOn: true },
    chorus: { chorusOn: true },
    vibrato: { chorusOn: true, chorusMode: 'vibrato', vibDepth: 0.7 },
    all: { compOn: true, phaserOn: true, chorusOn: true },
  };
  const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const measurements = [];
  for (const name of ['pedal_chords', 'practice_phrase', 'C4_v65']) {
    const spec = cases.find(s => s.name === name);
    for (const [variant, patch] of Object.entries(variants)) {
      const out = render(spec, 1, null, { ...settings, ...patch }).map(v => v * settings.level);
      wav('effects/' + name + '_fx_' + variant, out, 1);
      measurements.push({ name, variant, peak: peak(out), rms: rms(out) });
    }
  }
  writeFileSync(join(dir, 'effects', 'measurements.json'), JSON.stringify({ rate,
    level: settings.level, params: settings, variants, measurements }, null, 2) + '\n');
}

if (args.includes('--eq-comparison')) {
  mkdirSync(join(dir, 'eq'), { recursive: true });
  const settings = REED_EP_DEFAULTS;
  const variants = {
    off: {},
    low_up: { eqLow: 0.75 },
    low_down: { eqLow: 0.25 },
    high_up: { eqHigh: 0.75 },
    high_down: { eqHigh: 0.25 },
    both_up: { eqLow: 0.75, eqHigh: 0.75 },
  };
  const bands = [[20, 100], [100, 500], [500, 2000], [2000, 8000], [8000, 24000]];
  function bandEnergies(x) {
    const F = nextPow2(x.length);
    const re = new Float64Array(F), im = new Float64Array(F);
    for (let i = 0; i < x.length; i++) re[i] = x[i];
    fft(re, im, false);
    return bands.map(([lo, hi]) => {
      let e = 0;
      for (let k = 0; k <= F / 2; k++) {
        const f = k * rate / F;
        if (f >= lo && f < hi) e += re[k] * re[k] + im[k] * im[k];
      }
      return e;
    });
  }
  const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const measurements = [];
  for (const name of ['pedal_chords', 'practice_phrase', 'C4_v65', 'C2_v120']) {
    const spec = cases.find(s => s.name === name);
    const off = render(spec, 1, null, { ...settings }).map(v => v * settings.level);
    const eOff = bandEnergies(off);
    for (const [variant, patch] of Object.entries(variants)) {
      const out = variant === 'off' ? off
        : render(spec, 1, null, { ...settings, ...patch }).map(v => v * settings.level);
      wav('eq/' + name + '_eq_' + variant, out, 1);
      const e = bandEnergies(out);
      measurements.push({ name, variant, peak: peak(out), rms: rms(out),
        bandDbVsOff: bands.map(([lo, hi], i) =>
          ({ band: lo + '-' + hi, db: 10 * Math.log10(e[i] / eOff[i]) })) });
    }
  }
  writeFileSync(join(dir, 'eq', 'measurements.json'), JSON.stringify({ rate,
    level: settings.level, params: settings, variants, measurements }, null, 2) + '\n');
}

if (args.includes('--speaker-comparison')) {
  mkdirSync(join(dir, 'speaker'), { recursive: true });
  const settings = REED_EP_DEFAULTS;
  const bands = [[20, 100], [100, 500], [500, 2000], [2000, 8000], [8000, 24000]];
  function bandEnergies(x) {
    const F = nextPow2(x.length);
    const re = new Float64Array(F), im = new Float64Array(F);
    for (let i = 0; i < x.length; i++) re[i] = x[i];
    fft(re, im, false);
    return bands.map(([lo, hi]) => {
      let e = 0;
      for (let k = 0; k <= F / 2; k++) {
        const f = k * rate / F;
        if (f >= lo && f < hi) e += re[k] * re[k] + im[k] * im[k];
      }
      return e;
    });
  }
  const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const measurements = [];
  for (const name of ['pedal_chords', 'practice_phrase', 'C4_v65', 'C2_v120', 'C6_v95']) {
    const spec = cases.find(s => s.name === name);
    const off = render(spec, 1, null, { ...settings, speaker: false }).map(v => v * settings.level);
    const on = render(spec, 1, null, { ...settings, speaker: true }).map(v => v * settings.level);
    wav('speaker/' + name + '_off', off, 1);
    wav('speaker/' + name + '_on', on, 1);
    const eOff = bandEnergies(off), eOn = bandEnergies(on);
    measurements.push({ name, peakOff: peak(off), peakOn: peak(on),
      rmsOff: rms(off), rmsOn: rms(on),
      bandDbOnMinusOff: bands.map(([lo, hi], i) =>
        ({ band: lo + '-' + hi, db: 10 * Math.log10(eOn[i] / eOff[i]) })) });
  }
  writeFileSync(join(dir, 'speaker', 'measurements.json'), JSON.stringify({ rate,
    level: settings.level, kernelSamples: cabinetKernel.length, measurements }, null, 2) + '\n');
}
