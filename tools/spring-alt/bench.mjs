// 1) Correctness: PartitionedConvolver vs direct (FFT) convolution,
//    allowing for the fixed 2S pipeline delay.
// 2) Load: mirror of the springBench protocol in
//    tools/reed-ep-render/check.mjs (48 kHz, 128-sample blocks, MIDI
//    65-96 = 32 voices, velocity 120, 3000 blocks x 3 runs, alternating
//    order), with the convolver fed from the DSP output block.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReedEpDSP } from '../../reed-ep-dsp.js';
import { PartitionedConvolver } from './convolver.mjs';
import { convolveSame } from './fft.mjs';
import { readWav } from './audioutil.mjs';

// Deterministic PRNG for the correctness test.
let seed = 1234567;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;

{
  const ir = new Float64Array(5000);
  for (let i = 0; i < ir.length; i++) ir[i] = rnd() * Math.exp(-i / 900);
  const x = new Float64Array(32768);
  for (let i = 0; i < x.length; i++) x[i] = rnd();
  const ref = convolveSame(x, ir);
  const conv = new PartitionedConvolver(ir);
  const inp = new Float32Array(128), outp = new Float32Array(128);
  const got = new Float64Array(x.length);
  for (let start = 0; start < x.length; start += 128) {
    inp.set(x.subarray(start, start + 128));
    conv.process(inp, outp);
    got.set(outp, start);
  }
  const LAT = 2048;
  let maxDiff = 0;
  for (let t = LAT; t < x.length; t++) maxDiff = Math.max(maxDiff, Math.abs(got[t] - ref[t - LAT]));
  console.log(JSON.stringify({ test: 'convolver-vs-direct', maxDiff }));
  assert(maxDiff < 1e-3, 'convolver mismatch');
}

const here = dirname(fileURLToPath(import.meta.url));
const kernel = readWav(join(here, '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut', 'kernel_decay050.wav')).samples;
console.log(JSON.stringify({ kernelSamples: kernel.length, partitions: Math.ceil(kernel.length / 1024) }));

const on = (midi, id, velocity = 120) => ({ type: 'on', midi, id, velocity });
const off = id => ({ type: 'off', id });
const out = new Float32Array(128);
const wet = new Float32Array(128);

function bench(withConv, run) {
  const instrument = new ReedEpDSP({ params: { reverbOn: false } });
  const conv = withConv ? new PartitionedConvolver(kernel) : null;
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
    if (conv) { conv.process(out, wet); assert(wet.every(Number.isFinite)); }
    if (block >= 0) times.push(performance.now() - start);
    assert(out.every(Number.isFinite));
    assert.equal(instrument.voices.filter(v => v.active).length, 32);
  }
  times.sort((a, b) => a - b);
  const p99_ms = times[Math.ceil(times.length * .99) - 1];
  console.log(JSON.stringify({
    withConv, run, targetVoices: 32, rate: 48000, block: 128,
    blocks: times.length, p99_ms, max_ms: times.at(-1),
    deadlineMisses: times.filter(t => t > 128 / 48).length,
  }));
  return p99_ms;
}
for (let run = 0; run < 3; run++) for (const enabled of run % 2 ? [true, false] : [false, true])
  bench(enabled, run);
console.log('Alt-spring convolver correctness and timing measurement done');
