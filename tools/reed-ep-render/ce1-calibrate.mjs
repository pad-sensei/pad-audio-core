// CE-1 input-stage calibration measurement (2026-11-29): renders
// the standard phrases through the full DSP with only the chorus
// on, records the peak voltage at the chip feed (the return of
// chorus.pre.tick, in volts — the BBD input before its saturation
// law) and the peak IC-1 output (reconstructed from the preamp HP
// output through the stage's saturation law, 11*tanh(v/11)).
// Target: pedal_chords peaks at +-1.5 V (3 Vp-p, the service
// notes' peak-lamp point, §2-2). CE1_PREAMP_V in effects-chain.js
// is set from this measurement.
import { ReedEpDSP, REED_EP_RATE as rate } from '../../reed-ep-dsp.js';
import { readWav } from '../spring-alt/audioutil.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lutDir = join(here, '..', '..', '..', '..', 'build', 'wurli-spring-alt', 'lut');
const springKernels = ['030', '050', '085', '100'].map(tag =>
  readWav(join(lutDir, `kernel_decay${tag}.wav`)).samples);
const cabinetKernel = readWav(join(here, '..', '..', '..', '..',
  'build', 'wurli-speaker', 'lut', 'cabinet_ir.wav')).samples;

const at = t => Math.round(t * rate);
function phraseEvents(sequence, pedal = []) {
  const events = pedal.map(([time, value]) => ({ frame: at(time), type: 'sustain', value }));
  let id = 0;
  for (const [time, duration, vel, keys] of sequence) for (const midi of keys) {
    events.push({ frame: at(time), type: 'on', midi, velocity: vel, id: ++id },
      { frame: at(time + duration), type: 'off', midi, id });
  }
  events.sort((a, b) => a.frame - b.frame);
  return events;
}
const CASES = {
  pedal_chords: { seconds: 3, events: phraseEvents(
    [[0.1, 0.22, 85, [48, 55, 58, 63]], [0.4, 0.17, 98, [55, 60, 64, 69]],
     [0.68, 0.14, 100, [55, 59, 62, 65]], [1.1, 0.8, 65, [60]]],
    [[0.05, 127], [1.3, 0]]) },
  practice_phrase: { seconds: 3, events: phraseEvents(
    [[0.1, 0.23, 35, [48, 55, 58, 63]], [0.48, 0.23, 42, [53, 57, 60, 63]],
     [0.85, 0.23, 50, [46, 53, 56, 60]], [1.23, 0.17, 120, [51, 55, 58, 62]],
     [1.48, 0.15, 105, [62]], [1.72, 0.25, 42, [48, 55, 58, 63]]]) },
  headroom_chord: { seconds: 3, events: phraseEvents(
    [[0.1, 1, 127, [48, 55, 60, 64, 67, 72, 76, 79]]]) },
};

for (const [name, spec] of Object.entries(CASES)) {
  const dsp = new ReedEpDSP({ springKernels, cabinetKernel, params: { chorusOn: true } });
  const ch = dsp.effects.chorus;
  let chipPeak = 0, hpPeak = 0;
  const origPre = ch.pre.tick.bind(ch.pre);
  ch.pre.tick = v => { const y = origPre(v); if (Math.abs(y) > chipPeak) chipPeak = Math.abs(y); return y; };
  const origHp = ch.preampHp.tick.bind(ch.preampHp);
  ch.preampHp.tick = v => { const y = origHp(v); if (Math.abs(y) > hpPeak) hpPeak = Math.abs(y); return y; };
  const out = new Float32Array(at(spec.seconds));
  let start = 0;
  for (const e of spec.events) { dsp.render(out, start, e.frame); dsp.event(e); start = e.frame; }
  dsp.render(out, start, out.length);
  const ic1Peak = 11 * Math.tanh(hpPeak / 11);
  let outPeak = 0; for (const s of out) outPeak = Math.max(outPeak, Math.abs(s));
  console.log(`${name}: chipInPeak ${chipPeak.toFixed(3)} V (${(2 * chipPeak).toFixed(2)} Vp-p), ` +
    `IC-1 out peak ${ic1Peak.toFixed(2)} V, render peak ${outPeak.toFixed(4)}`);
}
