import { checkNewUnits } from './check-fx-newunits.mjs';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { ReedEpDSP, ReedEpTremolo, jfetChannelResistance, Phase90Phaser, Ce1Chorus, Dbx160Compressor, ReedEpOutputEq } from '../../reed-ep-dsp.js';
import { readWav, hpf318 } from '../spring-alt/audioutil.mjs';
import { convolveSame } from '../spring-alt/fft.mjs';

// Spring LUT kernels (canonical WAV form).
const lutDir = join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);

// Cabinet IR kernel (canonical WAV form).
const cabinetKernel = readWav(join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', 'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;

const on = (midi, id, velocity = 120) => ({ type: 'on', midi, id, velocity });
const off = id => ({ type: 'off', id });
const dsp = new ReedEpDSP();
const out = new Float32Array(128);
dsp.event(on(32, 1));
dsp.event(on(97, 2));
dsp.render(out);
assert(out.every(x => x === 0));
dsp.event(on(60, 3));
dsp.render(out, 12);
assert(out.slice(0, 13).every(x => x === 0));
assert(out[13] > 0);
const v = dsp.voices.find(v => v.id === 3);
dsp.event({ type: 'sustain', value: 64 });
dsp.event(off(3));
assert.equal(v.d, v.k.hold);
dsp.event({ type: 'sustain', value: 63 });
assert.equal(v.d, v.k.release);
dsp.event(on(60, 4));
const latest = dsp.voices.find(v => v.id === 4);
dsp.event(off(3));
assert(!latest.up);
assert(dsp.tails.some(t => t.active));
dsp.render(out, 0, 96);
assert(!dsp.tails.some(t => t.active));
dsp.event({ type: 'panic' });
dsp.render(out);
assert(out.every(x => x === 0));
assert(!dsp.pedal);

for (let i = 0; i < 32; i++) dsp.event(on(33+i, 10+i, i === 0 ? 20 : 120));
dsp.event(off(16));
dsp.event(on(75, 50));
assert(!dsp.voices.some(v => v.active && v.id === 16));
dsp.event(on(76, 51));
assert(!dsp.voices.some(v => v.active && v.id === 10));

// Exact agreement independent of renderer block boundaries.
const a = new ReedEpDSP(), b = new ReedEpDSP();
const x = new Float32Array(1024), y = new Float32Array(x.length);
a.event(on(84, 1));
b.event(on(84, 1));
a.render(x);
for (let i = 0; i < y.length; i += 128) b.render(y,i,i+128);
assert.deepEqual(x,y);

for (const n of [16,32]) {
  dsp.event({ type: 'panic' });
  const times = [];
  let id = 0;
  for (let block = -250; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      dsp.event({ type: 'panic' });
      dsp.event({ type: 'sustain', value: 127 });
      for (let i = 0; i < n; i++) dsp.event(on(33+i, ++id));
    } else if (block % 4 === 0) {
      dsp.event(off(id));
      dsp.event(on(33 + (n === 16 || block % 8 === 0 ? 0 : n + (block >> 3) % 2), ++id));
    }
    dsp.render(out);
    if (block >= 0) times.push(performance.now()-start);
    assert(out.every(Number.isFinite));
  }
  times.sort((a,b) => a-b);
  console.log(JSON.stringify({ targetVoices:n, block:128, blocks:times.length, p99_ms:times[Math.ceil(times.length*.99)-1],
    max_ms:times.at(-1), deadlineMisses:times.filter(t=>t>128/48).length }));
}
console.log('DSP assertions passed');

const runtime = new ReedEpDSP();
const table = runtime.pickup;
runtime.event({ type: 'params', params: { level: 0.2, decay: 2, release: 0.5 } });
assert.equal(runtime.pickup, table);
runtime.event(on(60, 1));
const live = runtime.voices.find(v => v.active);
assert.equal(live.d, live.k.hold);
runtime.event({ type: 'params', params: { decay: 0.5, bark: 1.3, pickupPos: -0.1 } });
assert.equal(live.d, live.k.hold);
assert.notEqual(runtime.pickup, table);
assert.equal(runtime.pickup.length, 2049);
const updated = runtime.pickup;
runtime.setParams({ bark: 1.3, pickupPos: -0.1, level: NaN });
assert.equal(runtime.pickup, updated);
assert.equal(runtime.params.level, 0.2);

for (const tremoloMode of ['simple', 'optical']) for (const tremoloFreq of [1, 8]) {
  const instrument = new ReedEpDSP({ params: {
    tremoloOn: true, tremoloMode, tremoloFreq, tremoloDepth: 1, speaker: true,
  } });
  const times = [];
  let id = 0, peak = 0;
  for (let block = -250; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      instrument.event({ type: 'panic' });
      instrument.event({ type: 'sustain', value: 127 });
      for (let i = 0; i < 32; i++) instrument.event(on(33 + i, ++id));
    } else if (block % 4 === 0) {
      instrument.event(off(id));
      instrument.event(on(33 + (block % 8 === 0 ? 0 : 32 + (block >> 3) % 2), ++id));
    }
    instrument.render(out);
    if (block >= 0) times.push(performance.now() - start);
    for (const x of out) { assert(Number.isFinite(x)); peak = Math.max(peak, Math.abs(x)); }
  }
  instrument.event({ type: 'panic' });
  assert.equal(instrument.tremolo.phase, 0);
  assert.equal(instrument.tremolo.photocell.free, 0);
  assert.equal(instrument.tremolo.photocell.trapped, 0);
  for (let i = 0; i < 10; i++) {
    instrument.render(out);
    assert(out.every(x => x === 0));
  }
  assert(peak > 0.01 && peak < 8);
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  assert(p99_ms <= 128 / 48, 'Tremolo DSP exceeded the p99 quantum deadline');
  console.log(JSON.stringify({ tremoloMode, tremoloFreq, depth: 1, targetVoices: 32,
    block: 128, blocks: times.length, peak, p99_ms, max_ms: times.at(-1),
    deadlineMisses: times.filter(t => t > 128 / 48).length, panicSilent: true }));
}

const sweep = new ReedEpDSP().tremolo;
let prior = 1;
for (const [tremoloOn, tremoloMode, tremoloDepth] of [
  [true, 'optical', 1], [true, 'simple', 1], [true, 'simple', 0.2], [false, 'simple', 1],
]) {
  sweep.configure({ tremoloOn, tremoloMode, tremoloDepth, tremoloFreq: 8 });
  for (let i = 0; i < 9600; i++) {
    const gain = sweep.tick();
    assert(Math.abs(gain - prior) < 0.002);
    assert(gain > 0 && Number.isFinite(gain));
    prior = gain;
  }
}
assert.equal(prior, 1);
console.log('Runtime parameters and tremolo assertions passed');

// Verify the LUT spring against direct convolution of the calibrated
// chain: send = input / Level -> RC HPF 318 -> kernel -> 0.5 return,
// with exactly one block (128 samples) of wet-path latency.
{
  const instrument = new ReedEpDSP({ springKernels });
  const spring = instrument.spring;
  const level = instrument.params.level;
  assert.equal(spring.sendScale, 1 / level);
  const pcm = Float32Array.from({ length: 48000 }, (_, i) =>
    i < 5000 ? .2 * Math.sin(i * .13) + .05 * Math.cos(i * .03) : 0);
  const send = hpf318(Float64Array.from(pcm, x => x / level));
  const anchor = convolveSame(send, springKernels[1]); // decay 0.50
  let maxDiff = 0;
  for (let i = 0; i < pcm.length; i++) {
    const wet = spring.tick(pcm[i]);
    const expected = i >= 128 ? 0.5 * anchor[i - 128] : 0;
    if (Math.abs(wet - expected) > maxDiff) maxDiff = Math.abs(wet - expected);
  }
  assert(maxDiff < 1e-5, 'LUT spring anchor mismatch: ' + maxDiff);
  console.log(JSON.stringify({ lutSpringAnchor: 'decay050', maxDiff }));

  // A midpoint decay interpolates the two neighbouring anchor kernels.
  const mid = new ReedEpDSP({ springKernels, params: { reverbDecay: 0.675 } });
  assert(Math.abs(mid.spring.weights[1] - 0.5) < 1e-12
    && Math.abs(mid.spring.weights[2] - 0.5) < 1e-12);
  const upper = convolveSame(send, springKernels[2]); // decay 0.85
  let midDiff = 0;
  for (let i = 0; i < pcm.length; i++) {
    const wet = mid.spring.tick(pcm[i]);
    const expected = i >= 128 ? 0.25 * (anchor[i - 128] + upper[i - 128]) : 0;
    if (Math.abs(wet - expected) > midDiff) midDiff = Math.abs(wet - expected);
  }
  assert(midDiff < 1e-5, 'LUT spring interpolation mismatch: ' + midDiff);
  console.log(JSON.stringify({ lutSpringMidpoint: 'decay0675', maxDiff: midDiff }));

  // The extension anchor at decay 1.00 (10 s kernel, damping halved)
  // also matches direct convolution, with all weight on the 4th kernel.
  const top = new ReedEpDSP({ springKernels, params: { reverbDecay: 1 } });
  assert.deepEqual(top.spring.weights, [0, 0, 0, 1]);
  const topRef = convolveSame(send, springKernels[3]); // decay 1.00
  let topDiff = 0;
  for (let i = 0; i < pcm.length; i++) {
    const wet = top.spring.tick(pcm[i]);
    const expected = i >= 128 ? 0.5 * topRef[i - 128] : 0;
    if (Math.abs(wet - expected) > topDiff) topDiff = Math.abs(wet - expected);
  }
  assert(topDiff < 1e-5, 'LUT spring extension anchor mismatch: ' + topDiff);
  console.log(JSON.stringify({ lutSpringAnchor: 'decay100', maxDiff: topDiff }));

  // The LUT is 48 kHz only: at other rates the wet path stays silent
  // and the render equals the reverb-off render.
  const wetRate = new ReedEpDSP({ evaluationRate: 44100, springKernels,
    params: { reverbOn: true } });
  const dryRate = new ReedEpDSP({ evaluationRate: 44100 });
  for (const d of [wetRate, dryRate]) d.event(on(60, 1));
  const bufA = new Float32Array(4800), bufB = new Float32Array(4800);
  wetRate.render(bufA);
  dryRate.render(bufB);
  assert.deepEqual(bufA, bufB);
  console.log('LUT spring convolution, interpolation and rate assertions passed');
}

// Verify the cabinet against direct convolution of its IR kernel,
// with exactly one block (128 samples) of latency -- the same
// convention as the spring. Without a kernel the speaker stage is a
// bypass (never silence), and at other rates the kernel does not
// apply.
{
  const instrument = new ReedEpDSP({ cabinetKernel });
  const cab = instrument.cabinet;
  assert(cab.engine, 'cabinet engine not built from kernel');
  const pcm = Float32Array.from({ length: 48000 }, (_, i) =>
    i < 5000 ? .2 * Math.sin(i * .13) + .05 * Math.cos(i * .03) : 0);
  const direct = convolveSame(pcm, cabinetKernel);
  let maxDiff = 0;
  for (let i = 0; i < pcm.length; i++) {
    const y = cab.tick(pcm[i]);
    const expected = i >= 128 ? direct[i - 128] : 0;
    if (Math.abs(y - expected) > maxDiff) maxDiff = Math.abs(y - expected);
  }
  assert(maxDiff < 1e-5, 'cabinet convolution mismatch: ' + maxDiff);
  console.log(JSON.stringify({ cabinetConvolution: 'direct', maxDiff }));

  const bypass = new ReedEpDSP({ params: { speaker: true } });
  const plain = new ReedEpDSP();
  for (const d of [bypass, plain]) d.event(on(60, 1));
  const bufA = new Float32Array(4800), bufB = new Float32Array(4800);
  bypass.render(bufA);
  plain.render(bufB);
  assert.deepEqual(bufA, bufB);

  const cabRate = new ReedEpDSP({ evaluationRate: 44100, cabinetKernel,
    params: { speaker: true } });
  const dryRate2 = new ReedEpDSP({ evaluationRate: 44100 });
  for (const d of [cabRate, dryRate2]) d.event(on(60, 1));
  const bufC = new Float32Array(4800), bufD = new Float32Array(4800);
  cabRate.render(bufC);
  dryRate2.render(bufD);
  assert.deepEqual(bufC, bufD);
  console.log('Cabinet convolution, bypass and rate assertions passed');
}

function cabinetBench(speakerOn, reverbOn, run) {
  const instrument = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { speaker: speakerOn, reverbOn } });
  const times = [];
  for (let block = -512; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      instrument.event({ type: 'panic' });
      instrument.event({ type: 'sustain', value: 127 });
      for (let midi = 65; midi <= 96; midi++) instrument.event(on(midi, midi));
    } else if (block % 4 === 0) {
      const midi = 96 - ((block >> 2) & 15);
      instrument.event(off(midi));
      instrument.event(on(midi, midi));
    }
    instrument.render(out);
    if (block >= 0) times.push(performance.now() - start);
    assert(out.every(Number.isFinite));
    assert.equal(instrument.voices.filter(v => v.active).length, 32);
  }
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  console.log(JSON.stringify({ speakerOn, reverbOn, run, targetVoices: 32, rate: 48000, block: 128,
    blocks: times.length, p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(t => t > 128 / 48).length }));
  assert(p99_ms <= 128 / 48, 'Cabinet DSP exceeded the p99 quantum deadline');
}
for (let run = 0; run < 2; run++) {
  cabinetBench(true, false, run);
  cabinetBench(true, true, run);
}
console.log('Cabinet timing assertions passed');

function renderSpring(instrument, frames) {
  const buf = new Float32Array(frames);
  instrument.render(buf);
  return buf;
}
const active = new ReedEpDSP({ springKernels, params: { reverbOn: true, speaker: true } });
const dry = new ReedEpDSP({ params: { speaker: true } });
for (const instrument of [active, dry]) instrument.event(on(72, 1));
assert.notDeepEqual(renderSpring(active, 10000), renderSpring(dry, 10000));
active.setParams({ reverbAmount: .8 });
const priorAmount = active.reverbAmount;
renderSpring(active, 1);
assert(active.reverbAmount > priorAmount && active.reverbAmount - priorAmount < .002);
renderSpring(active, 960);
assert.equal(active.reverbAmount, .8);
active.setParams({ reverbDecay: .85 });
assert.equal(active.spring.decay, .85);
assert.deepEqual(active.spring.targets, [0, 0, 1, 0]);
active.event({ type: 'panic' });
assert.equal(active.spring.decay, .85);
assert.deepEqual(active.spring.targets, [0, 0, 1, 0]);
assert(renderSpring(active, 24000).every(x => x === 0));

for (const patch of [{ reverbAmount: 0 }, { reverbOn: false }]) {
  const wetThenDry = new ReedEpDSP({ springKernels, params: { reverbOn: true, tremoloOn: true, speaker: true } });
  const alwaysDry = new ReedEpDSP({ params: { tremoloOn: true, speaker: true } });
  for (const instrument of [wetThenDry, alwaysDry]) {
    instrument.event(on(72, 1));
    renderSpring(instrument, 10000);
    instrument.setParams(patch);
  }
  wetThenDry.spring.tick = () => { throw new Error('Bypass called the tank'); };
  assert.deepEqual(renderSpring(wetThenDry, 24000), renderSpring(alwaysDry, 24000));
}

function springBench(reverbOn, run) {
  const instrument = new ReedEpDSP({ springKernels, params: { reverbOn } });
  const times = [];
  for (let block = -512; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      instrument.event({ type: 'panic' });
      instrument.event({ type: 'sustain', value: 127 });
      for (let midi = 65; midi <= 96; midi++) instrument.event(on(midi, midi));
    } else if (block % 4 === 0) {
      const midi = 96 - ((block >> 2) & 15);
      instrument.event(off(midi));
      instrument.event(on(midi, midi));
    }
    instrument.render(out);
    if (block >= 0) times.push(performance.now() - start);
    assert(out.every(Number.isFinite));
    assert.equal(instrument.voices.filter(v => v.active).length, 32);
  }
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  console.log(JSON.stringify({ reverbOn, run, targetVoices: 32, rate: 48000, block: 128,
    blocks: times.length, p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(t => t > 128 / 48).length }));
  assert(p99_ms <= 128 / 48, 'Spring DSP exceeded the p99 quantum deadline');
}
for (let run = 0; run < 3; run++) for (const enabled of run % 2 ? [true, false] : [false, true])
  springBench(enabled, run);
console.log('Spring model, bypass, runtime controls, panic and timing assertions passed');

// --- Effects chain: Phase 90 / CE-1 / dbx 160 circuit anchors ---

// JFET channel resistance (Shichman-Hodges, DAFx-24 fit of a
// 2N5952; both regions per the paper's eqs. (11)/(14)-(16)).
assert(Math.abs(jfetChannelResistance(0, 0) - 188.3) < 4);
assert(Math.abs(jfetChannelResistance(-1.1, 0) - 413.1) < 10);
assert.equal(jfetChannelResistance(-2.2, 0), 20e6); // cut off
// Saturation region: at Vgs = -1.85 V, |Vds| = 0.34 V > vov =
// 0.171 V, so R = |Vds| / (IS0*(1 - Vgs/Vp)^2*(1 + lambda*|Vds|)).
assert(Math.abs(jfetChannelResistance(-1.85, 0.34) - 8837) < 60);

// Phase 90 LFO law: VG = 3.25 +- 0.15 V, 65/35 asymmetric triangle
// (DAFx-24 validation values; the authors' LTspice export of the
// LFO circuit; Faust vaeffects, ngspice-validated). Against the
// +5.1 V source reference: phase 0 -> Vgs = -2.00 V (bottom of the
// sweep), phase 0.325 -> -1.85 V (centre), phase 0.65 -> -1.70 V
// (top). The first build's constructed +-1.1 V symmetric swing
// (Vgs in [-2.2, 0]) swept fc from 141 Hz to 18.1 kHz and dwelt
// above the audible band for most of the cycle — no whoosh, and
// the wandering wet phase read as a delay-like smear.
{
  const probe = new Phase90Phaser(48000);
  probe.phase = 0;
  assert(Math.abs(probe.gateVoltage() - -2.0) < 1e-9);
  probe.phase = 0.65;
  assert(Math.abs(probe.gateVoltage() - -1.7) < 1e-9);
}

// Frozen-sweep notch anchors. The small-signal notch formula is
// notch1 = fc*tan(22.5 deg), fc from jfetChannelResistance(Vgs, 0)
// in parallel with 24 kohm into 47 nF, bilinear-warped. The R28
// feedback shifts the realised notch by up to ~15% and adds its
// resonant peaks, so each anchor scans a window around the formula
// value and requires a deep null inside it; the three windows must
// also come out in sweep order (bottom < centre < top), all inside
// the audible band.
// Depth note (2026-11-29, resonance fix): with R28 landed on stage
// 2's (-) node as in the circuit, the returned signal re-injects at
// the notch frequencies and the first notch is filled — at the
// sweep bottom it reaches only about -9.5 dB (analytic -9.6 dB;
// measured null 0.334 against a 1000 Hz reference that itself sits
// in the second notch's recovery skirt at 0.688, ratio 0.485). The
// previous output-subtraction form produced -27..-38 dB nulls that
// the circuit does not have, so the bottom case's depth bound is
// 0.55; centre and top keep 0.3 (measured ratios 0.233 / 0.243). Amplitudes are small-signal: 0.002 at the
// bottom (vov = 0.021 V there) and at the centre (at 0.25 the
// JFET's saturation region makes the response a describing
// function, not the LTI response the formula describes); 0.25 at
// the top (vov = 0.321 V, still ohmic at that level).
// Reference change (2026-11-29, stage mismatch): the stages now
// carry per-stage Vp/C spread, so the notch structure moves per
// unit and a reference parked inside it (1000 Hz for the bottom
// case) can itself land in a null — with the spread in, the
// 1000 Hz gain at the sweep bottom collapsed and the ratio
// inverted (>1). All three cases now reference the low passband
// at 60 Hz, below every first notch. Measured with the spread:
// nulls 137.0 / 811.8 / 1198.1 Hz (formula 135.8 / 688.3 /
// 1239.0), depth ratios vs 40 Hz 0.560 / 0.327 / 0.327 (the
// 60 Hz reference sits slightly higher in the passband, so the
// ratios here read a little lower). Bounds: 0.55 bottom (the
// R28-filled null), 0.45 centre and top.
{
  const gainAt = (phase, f, amp) => {
    const ph = new Phase90Phaser(48000);
    ph.rateHz = 0; // freeze the LFO wherever the phase is set
    ph.phase = phase;
    let acc = 0, n = 0;
    for (let i = 0; i < 48000; i++) {
      const y = ph.tick(amp * Math.sin(2 * Math.PI * f * i / 48000));
      if (i >= 36000) { acc += y * y; n++; }
    }
    return Math.sqrt(acc / n) / (amp / Math.SQRT2);
  };
  const notchIn = (phase, amp, fLo, fHi) => {
    let best = Infinity, bestF = 0;
    for (let i = 0; i <= 80; i++) {
      const f = fLo * (fHi / fLo) ** (i / 80);
      const g = gainAt(phase, f, amp);
      if (g < best) { best = g; bestF = f; }
    }
    return { f: bestF, g: best };
  };
  const formulaNotch1 = vgs => {
    const rJ = jfetChannelResistance(vgs, 0);
    const rEff = 24000 * rJ / (24000 + rJ);
    const fc = 1 / (2 * Math.PI * rEff * 47e-9);
    const fa = fc * Math.tan(Math.PI / 8);
    return 48000 / Math.PI * Math.atan(Math.PI * fa / 48000);
  };
  const cases = [
    { phase: 0, amp: 0.002, refF: 60, maxDepth: 0.55 },
    { phase: 0.325, amp: 0.002, refF: 60, maxDepth: 0.45 },
    { phase: 0.65, amp: 0.25, refF: 60, maxDepth: 0.45 },
  ];
  const found = [];
  for (const c of cases) {
    const probe = new Phase90Phaser(48000);
    probe.phase = c.phase;
    const f0 = formulaNotch1(probe.gateVoltage());
    const { f, g } = notchIn(c.phase, c.amp, f0 * 0.65, f0 * 1.5);
    const ref = gainAt(c.phase, c.refF, c.amp);
    console.log(JSON.stringify({ phaserFrozen: { phase: c.phase, formula: f0, found: f, depth: g / ref } }));
    assert(g < ref * c.maxDepth, `Phase 90 notch missing near ${f0} Hz at phase ${c.phase}`);
    found.push(f);
  }
  assert(found[0] < found[1] && found[1] < found[2], 'Phase 90 sweep order wrong');
  assert(found[0] > 80 && found[2] < 2000, 'Phase 90 sweep leaves the audible band');
}

// Phase 90 crackle regression (2026-11-28): with the LFO running
// and a full-scale sustained sine, the output must not contain
// click-like jumps. The first build evaluated the JFET resistance
// from the capacitor voltage Vx itself instead of the branch
// voltage (u - Vx); near pinch-off the resistance then switched
// between ~2.5 kohm and ~24 kohm around each zero crossing of Vx
// and the render crackled at twice the signal rate (measured
// 498-1547 click samples in 6 s at 65-220 Hz). Every stage-count /
// feedback combination must stay click-free, and the defaults must
// stay at the unit's own values (4 stages, R28 on).
{
  const clickCount = (stages, feedback, freq) => {
    const ph = new Phase90Phaser(48000);
    ph.stages = stages; ph.feedback = feedback;
    const n = 4 * 48000;
    const ds = new Float64Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const y = ph.tick(Math.sin(2 * Math.PI * freq * i / 48000));
      ds[i] = Math.abs(y - prev); prev = y;
    }
    const sorted = Float64Array.from(ds).sort();
    const med = sorted[Math.floor(sorted.length / 2)];
    let clicks = 0;
    for (let i = 1; i < n; i++) if (ds[i] > Math.max(12 * med, 0.02)) clicks++;
    return clicks;
  };
  for (const stages of [2, 4, 6]) for (const feedback of [true, false]) {
    for (const freq of [65.4, 220]) {
      assert.equal(clickCount(stages, feedback, freq), 0,
        `Phase 90 crackle: stages=${stages} fb=${feedback} f=${freq}`);
    }
  }
  const dflt = new Phase90Phaser(48000);
  assert.equal(dflt.stages, 4);
  assert.equal(dflt.feedback, true);
  console.log('Phase 90 crackle regression and stage/feedback assertions passed');
}

// CE-1 BBD transport: with the clock frozen at the 129.7 kHz centre,
// an impulse must cross the 256-tick FIFO in ~1.97 ms. Since the
// 2026-11-29 oversampling the wet path also crosses the resampler
// pair, a constant 32 host samples (0.67 ms) of interface latency
// that is not part of the transport; it is subtracted here so the
// anchor keeps measuring the FIFO itself (measured raw peak
// 2.73 ms, net 2.06 ms; the FIFO and the clock law are unchanged).
{
  const ch = new Ce1Chorus(48000);
  ch.clockHz = () => 129681;
  let peakAt = -1, peakVal = 0;
  for (let i = 0; i < 9600; i++) {
    const y = ch.tick(i === 100 ? 1 : 0);
    if (i > 100 && Math.abs(y) > peakVal) { peakVal = Math.abs(y); peakAt = i; }
  }
  const delayMs = (peakAt - 100 - 32) / 48;
  console.log(JSON.stringify({ ce1FrozenDelayMs: delayMs }));
  assert(delayMs > 1.6 && delayMs < 2.4, 'CE-1 BBD delay out of range: ' + delayMs);

  // Vibrato mode is wet-only. Its 100 Hz gain is the circuit's,
  // not unity: IC-1's feedback-divider low cut (C07/R12, ~34 Hz)
  // sits in the shared input path, worth x0.947 at 100 Hz, and
  // the stage's soft saturation takes a little more at this
  // amplitude (0.15 in = 2.3 V at IC-1's output) -- together
  // ~0.91, measured 0.908. (Was a DC test until 2026-11-29: the
  // input stage's highpass blocks DC, as the unit's capacitors
  // do, so the gain is measured on a 100 Hz sine instead. The
  // anchor was re-centred when the level structure became the
  // circuit's own (gain-48 preamp, 2026-11-29); before that the
  // preamp was a unity stage and the same test read ~1.00.)
  const vb = new Ce1Chorus(48000);
  vb.mode = 'vibrato';
  vb.clockHz = () => 129681;
  let acc = 0, n = 0;
  for (let i = 0; i < 48000; i++) {
    const y = vb.tick(0.15 * Math.sin(2 * Math.PI * 100 * i / 48000));
    if (i >= 36000) { acc += y * y; n++; }
  }
  const vbGain = Math.sqrt(acc / n) / (0.15 / Math.SQRT2);
  assert(Math.abs(vbGain - 0.91) < 0.04, 'CE-1 vibrato wet gain: ' + vbGain);
}

// CE-1 wet-path EQ (2026-11-28): with the clock frozen, the wet
// signal (vibrato mode = wet only) must show the documented shape
// — the pre-BBD shelf (R13/C08 over R15) surviving the post-BBD
// network (R41/C26 cutting from ~1.5 kHz) as a presence lift
// around 1-2 kHz, and the wet down ~5.6 dB at 6 kHz (the simulator
// of the drawing puts the wet -3 dB near 4.5 kHz). The first
// build's two 8 kHz Butterworths gave a flat midrange and only
// -2.3 dB at 6 kHz: a dark, distant wet that does not read as a
// CE-1.
{
  // Test amplitude 0.1 since 2026-11-29: the stage runs in volts
  // (CE1_VFS = 4.5 V per unit), so the old full-scale sine put
  // 4.5 V into an input specified at 80 mV sensitivity and drove
  // the BBD law into deep overload — the anchor would measure
  // saturation, not the EQ shape. At 0.1 (0.45 V) the chip feed
  // stays in the law's nominal region even at the shelf's top.
  const wetGain = f => {
    const c = new Ce1Chorus(48000);
    c.mode = 'vibrato';
    c.clockHz = () => 129681;
    let acc = 0, n = 0;
    for (let i = 0; i < 48000; i++) {
      const y = c.tick(0.1 * Math.sin(2 * Math.PI * f * i / 48000));
      if (i >= 36000) { acc += y * y; n++; }
    }
    return Math.sqrt(acc / n) / (0.1 / Math.SQRT2);
  };
  const g100 = wetGain(100), g2000 = wetGain(2000), g6000 = wetGain(6000);
  console.log(JSON.stringify({ ce1WetEq: { g100, g2000, g6000 } }));
  assert(g2000 > g100 * 1.04 && g2000 < g100 * 1.3, 'CE-1 presence lift missing: ' + g2000 / g100);
  assert(g6000 < g100 * 0.68 && g6000 > g100 * 0.38, 'CE-1 post rolloff wrong: ' + g6000 / g100);
}

// CE-1 clock law (2026-11-28 revision): the drawn control path —
// R79/R78 scaling (x0.63, centre 4.8 V), D05 clamp at -0.5 V, and a
// multivibrator stand-in whose PERIOD is linear in the control
// voltage. Anchors: delay endpoints 1.28 / 4.17 ms, a dwell at the
// minimum delay from the clamp, and the wet pitch deviation at the
// default Intensity staying near +-10 cents (the superseded
// frequency-linear law peaked at +-28 cents, bursting at the
// long-delay end). Chorus Depth scales the swing around the centre.
{
  const probe = new Ce1Chorus(48000);
  const delayAt = p => { probe.lfoPhase = p; return 256000 / probe.clockHz(); };
  const M = 1440, delays = [];
  for (let i = 0; i < M; i++) delays.push(delayAt(i / M));
  const dMin = Math.min(...delays), dMax = Math.max(...delays);
  const dwell = delays.filter(d => d < 1.33).length / M;
  console.log(JSON.stringify({ ce1Law: { dMin, dMax, dwell } }));
  assert(Math.abs(dMin - 1.28) < 0.03, 'CE-1 min delay (clamp): ' + dMin);
  assert(dMax > 4.05 && dMax < 4.3, 'CE-1 max delay: ' + dMax);
  assert(dwell > 0.04 && dwell < 0.14, 'CE-1 clamp dwell fraction: ' + dwell);
  // Pitch deviation from the trajectory at Intensity 0.4 (0.923 Hz).
  let peak = 0;
  for (let i = 0; i < M; i++) {
    const slope = (delays[(i + 1) % M] - delays[i]) * M * 0.923 / 1000; // s/s
    peak = Math.max(peak, Math.abs(1200 * Math.log2(1 - slope)));
  }
  console.log(JSON.stringify({ ce1LawPeakCents: peak }));
  assert(peak > 6 && peak < 17, 'CE-1 pitch deviation peak: ' + peak);
  // Depth 0 freezes the clock; depth 0.5 narrows the swing and no
  // longer reaches the clamp.
  probe.depth = 0;
  assert(Math.abs(delayAt(0) - delayAt(0.5)) < 1e-9, 'CE-1 depth 0 not frozen');
  probe.depth = 0.5;
  const half = Array.from({ length: M }, (_, i) => delayAt(i / M));
  assert(Math.max(...half) < 3.6 && Math.min(...half) > 1.6,
    'CE-1 depth 0.5 swing: ' + Math.min(...half) + '-' + Math.max(...half));
  probe.depth = 1;
}

// dbx 160: static curve, attack law, release slope (manual figures).
{
  const mk = (thr, ratio) => {
    const c = new Dbx160Compressor(48000);
    c.thresholdDb = thr; c.ratio = ratio;
    return c;
  };
  const runDb = (comp, seconds, amp, freq = 200) => {
    let acc = 0, n = 0;
    const total = Math.round(seconds * 48000);
    for (let i = 0; i < total; i++) {
      const y = comp.tick(amp * Math.sin(2 * Math.PI * freq * i / 48000));
      if (i >= total - 4800) { acc += y * y; n++; }
    }
    return 10 * Math.log10(acc / n);
  };
  // Sine at RMS -10 dBFS, threshold -18, ratio 4 -> GR = 6 dB.
  const outDb = runDb(mk(-18, 4), 1.0, Math.SQRT2 * 10 ** (-10 / 20));
  assert(Math.abs(outDb - (-16)) < 0.8, 'dbx 160 static curve: ' + outDb);
  // Below threshold the VCA is at unity.
  const under = runDb(mk(-18, 4), 1.0, Math.SQRT2 * 10 ** (-30 / 20));
  assert(Math.abs(under - (-30)) < 0.4, 'dbx 160 below threshold: ' + under);
  // +10 dB step at ~infinite ratio: 63% of the gain reduction in
  // ~15 ms per the manual (tolerance covers the RMS averager).
  const atk = mk(-18, 120);
  const amp = Math.SQRT2 * 10 ** (-8 / 20);
  let cross = -1;
  for (let i = 0; i < 4800; i++) {
    atk.tick(amp * Math.sin(2 * Math.PI * 200 * i / 48000));
    if (cross < 0 && atk.grDb >= 0.63 * 10 * (1 - 1 / 120)) cross = i / 48;
  }
  console.log(JSON.stringify({ dbx160: { staticOutDb: outDb, attack10dB_ms: cross } }));
  assert(cross > 6 && cross < 30, 'dbx 160 attack timing: ' + cross);
  // Release is 120 dB/s linear in dB: 50 ms of silence returns 6 dB.
  const rel = mk(-18, 4);
  runDb(rel, 0.5, Math.SQRT2 * 10 ** (-6 / 20));
  const before = rel.grDb;
  for (let i = 0; i < 2400; i++) rel.tick(0);
  console.log(JSON.stringify({ dbx160Release: { before, after: rel.grDb } }));
  assert(Math.abs((before - rel.grDb) - 6) < 1.5, 'dbx 160 release slope');
}

// GR meter readout (display only): silence reads zero; a loud chord
// drives current/peak up to the compressor's own grDb; reading
// clears the peak back to the current value; with the stage off the
// readout is zero.
{
  const inst = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { compOn: true, compThr: -40, compRatio: 4 } });
  assert.deepEqual(inst.readGrMeter(), { current: 0, peak: 0 });
  for (const [midi, id] of [[48, 1], [55, 2], [60, 3]]) inst.event(on(midi, id, 120));
  const buf = new Float32Array(9600);
  inst.render(buf);
  const m1 = inst.readGrMeter();
  assert(m1.current > 1, 'GR meter current: ' + m1.current);
  assert.equal(m1.current, inst.effects.comp.grDb);
  assert(m1.peak >= m1.current, 'GR meter peak below current');
  const m2 = inst.readGrMeter();
  assert.equal(m2.current, m1.current);
  assert.equal(m2.peak, m2.current, 'GR meter peak not cleared to current');
  inst.setParams({ compOn: false });
  assert.deepEqual(inst.readGrMeter(), { current: 0, peak: 0 });
  console.log(JSON.stringify({ grMeter: m1 }));
}

// Mix controls (panel additions the units do not have): the
// defaults sit exactly on the circuits' fixed blends, so explicit
// 0.5 renders identically to the implicit default; moving a Mix
// changes its stage's blend; vibrato (wet-only) ignores Chorus Mix.
{
  const base = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { phaserOn: true, chorusOn: true } });
  assert.equal(base.effects.phaser.mix, 0.5);
  assert.equal(base.effects.chorus.mix, 0.5);
  const explicit = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { phaserOn: true, chorusOn: true, phaserMix: 0.5, chorusMix: 0.5 } });
  for (const d of [base, explicit]) d.event(on(60, 1));
  const a = new Float32Array(48000), b = new Float32Array(48000);
  base.render(a);
  explicit.render(b);
  assert.deepEqual(b, a);
  const render1 = params => {
    const d = new ReedEpDSP({ springKernels, cabinetKernel, params });
    d.event(on(60, 1));
    const buf = new Float32Array(48000);
    d.render(buf);
    return buf;
  };
  assert.notDeepEqual(render1({ phaserOn: true, phaserMix: 0 }),
    render1({ phaserOn: true }));
  assert.notDeepEqual(render1({ chorusOn: true, chorusMix: 1 }),
    render1({ chorusOn: true }));
  assert.deepEqual(render1({ chorusOn: true, chorusMode: 'vibrato', chorusMix: 0 }),
    render1({ chorusOn: true, chorusMode: 'vibrato' }));
  console.log('Mix default-identity and vibrato assertions passed');
}

// CE-1 stereo output (2026-11-29): the unit's two jacks as drawn
// -- mono jack = dry alone, stereo jack = wet alone (see
// Ce1Chorus.tickStereo). Anchors: the split sums back to the mono
// mix exactly (the mono mix IS the two components added, through
// the jack's switch contact); each side equals its component at
// its mono-mix level (L = the mix-0 render halved, R = the mix-1
// render halved); stereo off duplicates the mono tick; vibrato
// ignores the split (wet on both jacks).
{
  const N = 48000;
  const drive = i => 0.2 * Math.sin(2 * Math.PI * 220 * i / 48000)
    + 0.1 * Math.sin(2 * Math.PI * 1244 * i / 48000);
  const mkChorus = patch => { const c = new Ce1Chorus(48000); Object.assign(c, patch); return c; };
  const mono = mkChorus({}), split = mkChorus({ stereo: true }),
    dryRef = mkChorus({ mix: 0 }), wetRef = mkChorus({ mix: 1 }),
    offC = mkChorus({ stereo: false });
  const pair = new Float64Array(2), pairOff = new Float64Array(2);
  let maxSumErr = 0, maxLErr = 0, maxRErr = 0, maxDiff = 0, maxOffErr = 0;
  for (let i = 0; i < N; i++) {
    const x = drive(i);
    const yMono = mono.tick(x);
    split.tickStereo(x, pair);
    offC.tickStereo(x, pairOff);
    const yDry = dryRef.tick(x), yWet = wetRef.tick(x);
    maxSumErr = Math.max(maxSumErr, Math.abs(pair[0] + pair[1] - yMono));
    maxLErr = Math.max(maxLErr, Math.abs(pair[0] - yDry * 0.5));
    maxRErr = Math.max(maxRErr, Math.abs(pair[1] - yWet * 0.5));
    maxDiff = Math.max(maxDiff, Math.abs(pair[0] - pair[1]));
    maxOffErr = Math.max(maxOffErr, Math.abs(pairOff[0] - yMono), Math.abs(pairOff[1] - yMono));
  }
  console.log(JSON.stringify({ ce1Stereo: { maxSumErr, maxLErr, maxRErr, maxDiff, maxOffErr } }));
  assert.equal(maxSumErr, 0, 'CE-1 stereo split does not sum to the mono mix');
  assert.equal(maxLErr, 0, 'CE-1 stereo L is not the dry component');
  assert.equal(maxRErr, 0, 'CE-1 stereo R is not the wet component');
  assert(maxDiff > 0.05, 'CE-1 stereo channels do not differ');
  assert.equal(maxOffErr, 0, 'CE-1 stereo off is not the mono tick duplicated');
  const vb = mkChorus({ mode: 'vibrato', stereo: true });
  const vbMono = mkChorus({ mode: 'vibrato' });
  const pv = new Float64Array(2);
  let vbErr = 0;
  for (let i = 0; i < N; i++) {
    const x = drive(i);
    vb.tickStereo(x, pv);
    vbErr = Math.max(vbErr, Math.abs(pv[0] - vbMono.tick(x)), Math.abs(pv[1] - pv[0]));
  }
  assert.equal(vbErr, 0, 'CE-1 vibrato stereo is not wet on both jacks');
  console.log('CE-1 stereo split assertions passed');
}

// DSP stereo path: with the chorus stereo off, renderStereo is
// bit-identical to render() on both channels -- the try-out page
// renders through this path now, so the mono sound must not move.
// With it on, the channels are the two components (checked on the
// bare path as L = the chorusMix-0 mono render halved, R = the
// chorusMix-1 mono render halved), and the full downstream
// (speaker + spring + EQ) stays finite, differs across channels,
// and carries the spring tail in both channels after note-off.
{
  const mkDsp = params => {
    const d = new ReedEpDSP({ springKernels, cabinetKernel, params });
    d.event(on(60, 1, 95));
    d.event(on(64, 2, 80));
    return d;
  };
  const N = 48000;
  const twin = params => {
    const a = mkDsp(params), b = mkDsp(params);
    const m = new Float32Array(N), l = new Float32Array(N), r = new Float32Array(N);
    a.render(m);
    b.renderStereo(l, r);
    return { m, l, r };
  };
  const full = { speaker: true, reverbOn: true, reverbAmount: 0.8,
    compOn: true, phaserOn: true, chorusOn: true, eqLow: 0.7, eqHigh: 0.3 };
  const offRes = twin(full);
  assert.deepEqual(offRes.l, offRes.m, 'renderStereo L (stereo off) differs from render()');
  assert.deepEqual(offRes.r, offRes.m, 'renderStereo R (stereo off) differs from render()');
  const onRes = twin({ chorusOn: true, chorusStereo: true });
  const dryRes = twin({ chorusOn: true, chorusMix: 0 });
  const wetRes = twin({ chorusOn: true, chorusMix: 1 });
  let maxLR = 0, errL = 0, errR = 0;
  for (let i = 0; i < N; i++) {
    maxLR = Math.max(maxLR, Math.abs(onRes.l[i] - onRes.r[i]));
    errL = Math.max(errL, Math.abs(onRes.l[i] - dryRes.m[i] * 0.5));
    errR = Math.max(errR, Math.abs(onRes.r[i] - wetRes.m[i] * 0.5));
  }
  console.log(JSON.stringify({ dspStereo: { maxLR, errL, errR } }));
  assert(maxLR > 0.02, 'DSP stereo channels do not differ');
  assert.equal(errL, 0, 'DSP stereo L is not the dry component downstream');
  assert.equal(errR, 0, 'DSP stereo R is not the wet component downstream');
  const stFull = mkDsp({ ...full, chorusStereo: true });
  const l = new Float32Array(N * 2), r = new Float32Array(N * 2);
  stFull.renderStereo(l, r, 0, N);
  stFull.event(off(1)); stFull.event(off(2));
  stFull.renderStereo(l, r, N, N * 2);
  assert(l.every(Number.isFinite) && r.every(Number.isFinite));
  let tailL = 0, tailR = 0, diffFull = 0;
  for (let i = N + 24000; i < N * 2; i++) {
    tailL = Math.max(tailL, Math.abs(l[i])); tailR = Math.max(tailR, Math.abs(r[i]));
  }
  for (let i = 0; i < N; i++) diffFull = Math.max(diffFull, Math.abs(l[i] - r[i]));
  console.log(JSON.stringify({ dspStereoFull: { diffFull, tailL, tailR } }));
  assert(diffFull > 0.02, 'DSP stereo (full chain) channels do not differ');
  assert(tailL > 1e-4 && tailR > 1e-4, 'spring tail missing from a stereo channel');
  console.log('DSP stereo path assertions passed');
}

// Integration: all-off is an exact bypass; any stage on changes the
// signal; panic silences and resets the chain.
{
  const plain = new ReedEpDSP({ springKernels, cabinetKernel });
  const fxOff = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { compOn: false, phaserOn: false, chorusOn: false } });
  for (const d of [plain, fxOff]) d.event(on(60, 1));
  const bufA = new Float32Array(4800), bufB = new Float32Array(4800);
  plain.render(bufA);
  fxOff.render(bufB);
  assert.deepEqual(bufA, bufB);
  // The comp patch lowers the threshold to -40 dB (inside the
  // panel range): a single C4 at the default Level peaks at
  // -22.5 dBFS and its 4 ms power average never crosses the
  // -18 dB default threshold, so at defaults the stage is
  // correctly idle and the buffer would be unchanged.
  for (const patch of [{ compOn: true, compThr: -40 }, { phaserOn: true }, { chorusOn: true }]) {
    const fxOn = new ReedEpDSP({ params: patch });
    fxOn.event(on(60, 1));
    const bufC = new Float32Array(4800);
    fxOn.render(bufC);
    assert.notDeepEqual(bufC, bufA);
    fxOn.event({ type: 'panic' });
    const bufD = new Float32Array(4800);
    fxOn.render(bufD);
    assert(bufD.every(x => x === 0));
  }
  console.log('Effects bypass/on/panic assertions passed');
}

// Output EQ (MK1 Baxandall law): shelf anchors and flat bypass.
// (knob - 0.5) * 24 dB -> knob 1.0 is +12 dB, 0.75 is +6 dB, 0 is
// -12 dB; low shelf 200 Hz, high shelf 2000 Hz, both flat at centre.
{
  const gainAt = (patch, f) => {
    const eq = new ReedEpOutputEq(48000);
    eq.configure(patch);
    let acc = 0, n = 0;
    for (let i = 0; i < 48000; i++) {
      const y = eq.tick(Math.sin(2 * Math.PI * f * i / 48000));
      if (i >= 43200) { acc += y * y; n++; }
    }
    return 20 * Math.log10(Math.sqrt(acc / n) * Math.SQRT2);
  };
  const flat = new ReedEpOutputEq(48000);
  flat.configure({ eqLow: 0.5, eqHigh: 0.5 });
  assert.equal(flat.active, false);
  assert(Math.abs(gainAt({ eqLow: 1 }, 40) - 12) < 0.15, 'EQ low +12 dB anchor');
  assert(Math.abs(gainAt({ eqLow: 0 }, 40) + 12) < 0.15, 'EQ low -12 dB anchor');
  assert(Math.abs(gainAt({ eqLow: 0.75 }, 40) - 6) < 0.15, 'EQ low +6 dB anchor');
  assert(Math.abs(gainAt({ eqLow: 1 }, 1000)) < 0.1, 'EQ low shelf leaks at 1 kHz');
  assert(Math.abs(gainAt({ eqHigh: 1 }, 12000) - 12) < 0.15, 'EQ high +12 dB anchor');
  assert(Math.abs(gainAt({ eqHigh: 0 }, 12000) + 12) < 0.15, 'EQ high -12 dB anchor');
  assert(Math.abs(gainAt({ eqHigh: 1 }, 200)) < 0.1, 'EQ high shelf leaks at 200 Hz');
  // Integration: explicit centre settings render byte-identically to
  // the default instrument; moving a knob changes the output.
  const plain = new ReedEpDSP({ springKernels, cabinetKernel });
  const centred = new ReedEpDSP({ springKernels, cabinetKernel,
    params: { eqLow: 0.5, eqHigh: 0.5 } });
  for (const d of [plain, centred]) d.event(on(60, 1));
  const bufA = new Float32Array(4800), bufB = new Float32Array(4800);
  plain.render(bufA);
  centred.render(bufB);
  assert.deepEqual(bufA, bufB);
  const boosted = new ReedEpDSP({ params: { eqLow: 0.75 } });
  boosted.event(on(60, 1));
  const bufC = new Float32Array(4800);
  boosted.render(bufC);
  assert.notDeepEqual(bufC, bufA);
  console.log('Output EQ shelf, centre-bypass and integration assertions passed');
}

// Worst-case load: 32 voices + tremolo + speaker + spring + all
// three effects stages + output EQ off-centre.
function effectsBench(run) {
  const instrument = new ReedEpDSP({ springKernels, cabinetKernel, params: {
    speaker: true, reverbOn: true, tremoloOn: true, tremoloMode: 'optical',
    compOn: true, phaserOn: true, chorusOn: true, eqLow: 0.75, eqHigh: 0.25 } });
  const times = [];
  for (let block = -512; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      instrument.event({ type: 'panic' });
      instrument.event({ type: 'sustain', value: 127 });
      for (let midi = 65; midi <= 96; midi++) instrument.event(on(midi, midi));
    } else if (block % 4 === 0) {
      const midi = 96 - ((block >> 2) & 15);
      instrument.event(off(midi));
      instrument.event(on(midi, midi));
    }
    instrument.render(out);
    if (block >= 0) times.push(performance.now() - start);
    assert(out.every(Number.isFinite));
    assert.equal(instrument.voices.filter(v => v.active).length, 32);
  }
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  console.log(JSON.stringify({ effectsAllOn: true, run, targetVoices: 32, rate: 48000, block: 128,
    blocks: times.length, p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(t => t > 128 / 48).length }));
  assert(p99_ms <= 128 / 48, 'Effects DSP exceeded the p99 quantum deadline');
}
for (let run = 0; run < 2; run++) effectsBench(run);
console.log('Effects timing assertions passed');

// Stereo worst case: the same load through renderStereo with the
// chorus splitting (a second cabinet engine and a second output
// EQ instance are live).
function stereoBench(run) {
  const instrument = new ReedEpDSP({ springKernels, cabinetKernel, params: {
    speaker: true, reverbOn: true, tremoloOn: true, tremoloMode: 'optical',
    compOn: true, phaserOn: true, chorusOn: true, chorusStereo: true, eqLow: 0.75, eqHigh: 0.25 } });
  const outR = new Float32Array(128);
  const times = [];
  for (let block = -512; block < 3000; block++) {
    const start = performance.now();
    if (block % 128 === 0) {
      instrument.event({ type: 'panic' });
      instrument.event({ type: 'sustain', value: 127 });
      for (let midi = 65; midi <= 96; midi++) instrument.event(on(midi, midi));
    } else if (block % 4 === 0) {
      const midi = 96 - ((block >> 2) & 15);
      instrument.event(off(midi));
      instrument.event(on(midi, midi));
    }
    instrument.renderStereo(out, outR);
    if (block >= 0) times.push(performance.now() - start);
    assert(out.every(Number.isFinite) && outR.every(Number.isFinite));
    assert.equal(instrument.voices.filter(v => v.active).length, 32);
  }
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  console.log(JSON.stringify({ stereoAllOn: true, run, targetVoices: 32, rate: 48000, block: 128,
    blocks: times.length, p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(t => t > 128 / 48).length }));
  assert(p99_ms <= 128 / 48, 'Stereo DSP exceeded the p99 quantum deadline');
}
for (let run = 0; run < 2; run++) stereoBench(run);
console.log('Stereo timing assertions passed');

// Stereo tremolo mod anchors. Collect independent failures so all measurements
// are available in one run, then fail the check if any gate is unmet.
{
  const failures = [];
  const anchor = (name, verify) => {
    try { verify(); } catch (error) { failures.push(new Error(name, { cause: error })); }
  };
  const rate = 48000, start = rate / 2, end = start + 2 * rate;
  for (const [mode, phaseOffset] of [['off', 0], ['90', Math.PI / 2], ['180', Math.PI]]) {
    const params = { tremoloOn: true, tremoloMode: 'optical', tremoloDepth: 0.7, tremoloFreq: 6 };
    const make = tremoloStereo => {
      const t = new ReedEpTremolo(rate);
      t.configure({ ...params, tremoloStereo });
      return t;
    };
    const stereo = make(mode), left = make('off'), right = make('off');
    const pair = new Float64Array(2);
    let errL = 0, errR = 0, meanMono = 0, meanPair = 0;
    for (let i = 0; i < end; i++) {
      // The spec derives R from the current L phase on every sample. Independent
      // accumulation changes floating-point addition and wrap order, not the intended phase.
      if (mode !== 'off') right.phase = stereo.phase + phaseOffset;
      stereo.tickStereo(pair);
      const mono = left.tick();
      errL = Math.max(errL, Math.abs(pair[0] - mono));
      errR = Math.max(errR, Math.abs(pair[1] - right.tick()));
      if (i >= start) { meanMono += mono; meanPair += (pair[0] + pair[1]) * 0.5; }
    }
    meanMono /= end - start;
    meanPair /= end - start;
    const deviationPct = 100 * (meanPair / meanMono - 1);
    console.log(JSON.stringify({ tremoloStereo: mode, errL, errR, meanMono, meanPair, deviationPct }));
    anchor(mode === 'off' ? 'a' : 'b ' + mode, () => {
      assert.equal(errL, 0, 'Left differs from the mono tick');
      assert.equal(errR, 0, 'Right differs from the mono tick at the specified phase');
    });
    anchor('c ' + mode, () => assert(Math.abs(deviationPct) <= 10, 'Pair mean differs by more than 10%'));
  }

  const full = { speaker: true, reverbOn: true, reverbAmount: 0.8,
    compOn: true, phaserOn: true, chorusOn: true, eqLow: 0.7, eqHigh: 0.3 };
  const make = (params, chord = false) => {
    const d = new ReedEpDSP({ springKernels, cabinetKernel, params: { tremoloOn: true, ...params } });
    if (chord) {
      [48, 52, 55, 58, 63, 67].forEach((midi, i) => d.event(on(midi, i + 1, 120)));
    } else {
      d.event(on(60, 1, 95));
      d.event(on(64, 2, 80));
    }
    return d;
  };
  const N = 48000;
  const twin = (monoParams, stereoParams, chord = false) => {
    const m = new Float32Array(N), l = new Float32Array(N), r = new Float32Array(N);
    make(monoParams, chord).render(m);
    make(stereoParams, chord).renderStereo(l, r);
    return { m, l, r };
  };
  anchor('d', () => {
    const p = { ...full, tremoloStereo: 'off' };
    const { m, l, r } = twin(p, p);
    assert.deepEqual(l, m);
    assert.deepEqual(r, m);
    console.log('Tremolo stereo off: both channels exactly equal mono');
  });
  anchor('e', () => {
    const { m, l, r } = twin({}, { tremoloStereo: '180' }, true);
    let maxDiff = 0, monoPower = 0, pairPower = 0;
    for (let i = 0; i < N; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(l[i] - r[i]));
      monoPower += m[i] ** 2;
      pairPower += ((l[i] + r[i]) * 0.5) ** 2;
    }
    const monoRms = Math.sqrt(monoPower / N), pairRms = Math.sqrt(pairPower / N);
    const deviationPct = 100 * (pairRms / monoRms - 1);
    console.log(JSON.stringify({ tremoloStereoBare: { maxDiff, monoRms, pairRms, deviationPct } }));
    assert.deepEqual(l, m);
    assert(maxDiff > 0.05, 'Bare stereo tremolo channels do not differ sufficiently');
    assert(Math.abs(deviationPct) <= 20, 'Pair RMS differs by more than 20%');
  });
  anchor('f', () => {
    const d = make({ ...full, tremoloStereo: '180', chorusStereo: true });
    const l = new Float32Array(2 * N), r = new Float32Array(2 * N);
    d.renderStereo(l, r, 0, N);
    d.event(off(1)); d.event(off(2));
    d.renderStereo(l, r, N, 2 * N);
    assert(l.every(Number.isFinite) && r.every(Number.isFinite));
    let maxDiff = 0, tailL = 0, tailR = 0;
    for (let i = 0; i < N; i++) maxDiff = Math.max(maxDiff, Math.abs(l[i] - r[i]));
    for (let i = N + 24000; i < 2 * N; i++) {
      tailL = Math.max(tailL, Math.abs(l[i]));
      tailR = Math.max(tailR, Math.abs(r[i]));
    }
    console.log(JSON.stringify({ tremoloStereoFull: { maxDiff, tailL, tailR } }));
    assert(maxDiff > 0.02);
    assert(tailL > 1e-4 && tailR > 1e-4);
  });
  function stereoTremoloBench(run, chorusStereo) {
    const instrument = new ReedEpDSP({ springKernels, cabinetKernel, params: {
      speaker: true, reverbOn: true, tremoloOn: true, tremoloMode: 'optical',
      compOn: true, phaserOn: true, chorusOn: true, chorusStereo, tremoloStereo: '180', eqLow: 0.75, eqHigh: 0.25 } });
    const outR = new Float32Array(128);
    const times = [];
    for (let block = -512; block < 3000; block++) {
      const start = performance.now();
      if (block % 128 === 0) {
        instrument.event({ type: 'panic' });
        instrument.event({ type: 'sustain', value: 127 });
        for (let midi = 65; midi <= 96; midi++) instrument.event(on(midi, midi));
      } else if (block % 4 === 0) {
        const midi = 96 - ((block >> 2) & 15);
        instrument.event(off(midi));
        instrument.event(on(midi, midi));
      }
      instrument.renderStereo(out, outR);
      if (block >= 0) times.push(performance.now() - start);
      assert(out.every(Number.isFinite) && outR.every(Number.isFinite));
      assert.equal(instrument.voices.filter(v => v.active).length, 32);
    }
    times.sort((a, b) => a - b);
    const p99_ms = times[Math.ceil(times.length * .99) - 1];
    console.log(JSON.stringify({ stereoTremoloAllOn: true, chorusStereo, run, targetVoices: 32, rate: 48000, block: 128,
      blocks: times.length, p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(t => t > 128 / 48).length }));
    assert(p99_ms <= 128 / 48, 'Stereo tremolo DSP exceeded the p99 quantum deadline');
  }
  for (const chorusStereo of [true, false]) {
    for (let run = 0; run < 2; run++) anchor('g', () => stereoTremoloBench(run, chorusStereo));
  }
  if (failures.length) throw new AggregateError(failures, 'Stereo tremolo anchors failed');
  console.log('Stereo tremolo anchors passed');
}


// Phaser mod: independently tick the reference all-pass chains, deriving R
// from the current L phase each time, including across phase wrap.
{
  const { ReedEpEffects } = await import('../../effects-chain.js');
  for (const [mode, shift] of [['90', 0.25], ['180', 0.5]]) {
    const pairFx = new ReedEpEffects(48000), monoInFx = new ReedEpEffects(48000);
    const lRef = new Phase90Phaser(48000), rRef = new Phase90Phaser(48000);
    const pair = new Float64Array(2), monoIn = new Float64Array(2);
    const params = { phaserOn: true, phaserStereo: mode, phaserRate: 0.5,
      phaserStages: '6', phaserR28: true, phaserMix: 0.65 };
    pairFx.configure(params);
    monoInFx.configure(params);
    for (const ref of [lRef, rRef]) {
      ref.rateHz = 0.5;
      ref.stages = 6;
      ref.feedback = true;
      ref.mix = 0.65;
    }
    let maxErrL = 0, maxErrR = 0, maxErrMonoIn = 0, lrDiff = 0;
    for (let i = 0; i < 108000; i++) {
      const x = Math.sin(i * 0.027) * 0.4 + Math.sin(i * 0.081) * 0.1;
      rRef.phase = (lRef.phase + shift) % 1;
      const l = lRef.tick(x), r = rRef.tick(x);
      pairFx.tickPair(x, x, pair);
      monoInFx.tickStereo(x, monoIn);
      maxErrL = Math.max(maxErrL, Math.abs(pair[0] - l));
      maxErrR = Math.max(maxErrR, Math.abs(pair[1] - r));
      maxErrMonoIn = Math.max(maxErrMonoIn, Math.abs(monoIn[0] - l), Math.abs(monoIn[1] - r));
      lrDiff = Math.max(lrDiff, Math.abs(l - r));
    }
    assert.equal(maxErrL, 0);
    assert.equal(maxErrR, 0);
    assert.equal(maxErrMonoIn, 0);
    assert(lrDiff > 0);
    console.log('phaser stereo', JSON.stringify({ mode, maxErrL, maxErrR, maxErrMonoIn, lrDiff }));
  }
}

// Spring mod: compare wet-only by subtracting the identical dry render.
// Move Decay mid-note to exercise the shared 20 ms interpolation rule.
{
const loadSpring = side => ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `ir_spring${side}_decay${tag}.wav`)).samples);
const springStereoKernels = { a: loadSpring('A'), b: loadSpring('B') };
  const frames = 48000, releaseAt = 9600, tailStart = 19200;
  const capture = (params, kernels, mono = false) => {
    const d = new ReedEpDSP({ springKernels, springStereoKernels: kernels, params });
    const l = new Float32Array(frames), r = new Float32Array(frames);
    const render = (from, to) => mono ? d.render(l, from, to) : d.renderStereo(l, r, from, to);
    d.event(on(60, 1));
    render(0, 4200);
    d.setParams({ reverbDecay: 0.85 });
    render(4200, releaseAt);
    d.event(off(1));
    render(releaseAt, frames);
    return [l, r];
  };
  const [dry] = capture({}, null, true);
  const [mono] = capture({ reverbOn: true }, null, true);
  const [l, r] = capture({ reverbOn: true, reverbStereo: true }, springStereoKernels);
  const [fallbackL, fallbackR] = capture({ reverbOn: true, reverbStereo: true },
    { a: springStereoKernels.a, b: [] });
  assert.deepEqual(fallbackL, mono);
  assert.deepEqual(fallbackR, mono);
  const [monoStereoL, monoStereoR] = capture({ reverbOn: true }, springStereoKernels);
  assert.deepEqual(monoStereoL, mono);
  assert.deepEqual(monoStereoR, mono);
  let peakL = 0, peakR = 0, dot = 0, ll = 0, rr = 0, maxWetErr = 0;
  for (let i = 0; i < frames; i++) {
    const wl = l[i] - dry[i], wr = r[i] - dry[i];
    maxWetErr = Math.max(maxWetErr, Math.abs((wl + wr) * 0.5 - (mono[i] - dry[i])));
    if (i < tailStart) continue;
    peakL = Math.max(peakL, Math.abs(wl));
    peakR = Math.max(peakR, Math.abs(wr));
    dot += wl * wr;
    ll += wl * wl;
    rr += wr * wr;
  }
  const correlation = dot / Math.sqrt(ll * rr);
  const tolerance = 1e-7;
  assert(peakL > 1e-5 && peakR > 1e-5 && correlation < 1);
  assert(maxWetErr <= tolerance);
  console.log('reverb stereo', JSON.stringify({ peakL, peakR, correlation, maxWetErr, tolerance }));
  checkNewUnits({ springKernels, springStereoKernels, cabinetKernel });
}
