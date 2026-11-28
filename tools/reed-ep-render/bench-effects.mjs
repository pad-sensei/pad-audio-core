import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { ReedEpDSP } from '../../reed-ep-dsp.js';
import { readWav } from '../spring-alt/audioutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const lutDir = join(here, '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);
const cabinetKernel = readWav(join(here, '..', '..', '..', '..',
  'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;
const on = (midi, id, velocity = 120) => ({ type: 'on', midi, id, velocity });
const off = id => ({ type: 'off', id });
const out = new Float32Array(128);

function bench(label, params, runs) {
  for (let run = 0; run < runs; run++) {
    const instrument = new ReedEpDSP({ springKernels, cabinetKernel, params });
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
    }
    times.sort((a, b) => a - b);
    console.log(JSON.stringify({ label, run,
      p99_ms: times[Math.ceil(times.length * .99) - 1],
      max_ms: times.at(-1),
      deadlineMisses: times.filter(t => t > 128 / 48).length }));
  }
}
bench('allOn', { speaker: true, reverbOn: true, tremoloOn: true, tremoloMode: 'optical',
  compOn: true, phaserOn: true, chorusOn: true }, 3);
bench('effectsOnly', { compOn: true, phaserOn: true, chorusOn: true }, 1);
bench('allOff', {}, 1);
