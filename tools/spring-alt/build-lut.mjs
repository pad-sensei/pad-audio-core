// Build the impulse-response LUT for the alternative (modal) spring:
//  - validates the model against the measured Leem Pro KA-1210 Spring 3
//    geometry published in DAFx-09 Table 2;
//  - synthesises IRs for springs A/B at three decay settings;
//  - applies ONE overall gain calibration so the wet peak on the shared
//    comparison material (pedal_chords) matches the existing MK1 spring
//    render (0.015098, build/wurli-prototype-v5/reverb/measurements.json).
//    This scalar stands in for the unknown transducer coupling gain;
//    nothing per-frequency is fitted.
// Outputs: build/wurli-spring-alt/lut/{ir_spring{A,B}_decay{030,050,085}.wav,
//          kernel_decay{030,050,085}.wav, manifest.json}
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPRING_A, SPRING_B, LEEM3, synthesizeIR, analyzeIR, fcFromModes, decayParams } from './spring-model.mjs';
import { readWav, writeWav, hpf318, peak } from './audioutil.mjs';
import { convolveSame } from './fft.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
const lutDir = join(root, 'build', 'wurli-spring-alt', 'lut');
mkdirSync(lutDir, { recursive: true });
const v5reverb = join(root, 'build', 'wurli-prototype-v5', 'reverb');
const condPath = join(root, 'build', 'wurli-prototype-v5', 'conditions.json');
const LEVEL = existsSync(condPath) ? JSON.parse(readFileSync(condPath, 'utf8')).params.level : 0.3838857337258191;
const TARGET_WET_PEAK = 0.015098; // MK1 spring, pedal_chords, default (v5 measurements.json)

const manifest = { generated: 'spring-alt/build-lut.mjs', rate: 48000, irSeconds: 5, level: LEVEL, springs: {}, decays: {} };

function springEntry(geo) {
  return {
    R: geo.R, rWire: geo.rWire, HL: geo.HL, N: geo.N,
    L: geo.L, pitch: geo.pitch, alphaDeg: geo.alpha * 180 / Math.PI, kappa: geo.kappa,
    TD_formula_ms: geo.TD * 1000, FC_formula_Hz: geo.FC, FC_from_modes_Hz: fcFromModes(geo),
  };
}

// --- Validation against published measured geometry (Leem Spring 3) ---
{
  const { ir, usedModes } = synthesizeIR(LEEM3, 0.5);
  const an = analyzeIR(ir, 48000, LEEM3.TD);
  manifest.validation = {
    spring: 'Leem Pro KA-1210 Spring 3 (DAFx-09 Table 2)',
    geometry: springEntry(LEEM3),
    modes: usedModes,
    analysis: an,
    TD_measured_ms: an.echoLagMs,
    TD_formula_ms: LEEM3.TD * 1000,
  };
  console.log('VALIDATION', JSON.stringify(manifest.validation, null, 1));
}

// --- Raw IRs at default decay, then the single-scalar calibration ---
const rawA = synthesizeIR(SPRING_A, 0.5);
const rawB = synthesizeIR(SPRING_B, 0.5);
manifest.springs.A = { ...springEntry(SPRING_A), modes: rawA.usedModes, analysis: analyzeIR(rawA.ir, 48000, SPRING_A.TD) };
manifest.springs.B = { ...springEntry(SPRING_B), modes: rawB.usedModes, analysis: analyzeIR(rawB.ir, 48000, SPRING_B.TD) };
console.log('SPRING A', JSON.stringify(manifest.springs.A, null, 1));
console.log('SPRING B', JSON.stringify(manifest.springs.B, null, 1));

const dry = readWav(join(v5reverb, 'pedal_chords_off.wav')).samples;
const send = hpf318(Float64Array.from(dry, s => s / LEVEL));
const wetMix = (irA, irB) => {
  const wa = convolveSame(send, irA), wb = convolveSame(send, irB);
  const out = new Float64Array(send.length);
  for (let i = 0; i < out.length; i++) out[i] = 0.25 * (wa[i] + wb[i]); // Amount 0.5 x return 0.5
  return out;
};
const rawPeak = peak(wetMix(rawA.ir, rawB.ir));
const gain = TARGET_WET_PEAK / rawPeak;
manifest.calibration = { material: 'pedal_chords', rawWetPeak: rawPeak, targetWetPeak: TARGET_WET_PEAK, gain };
console.log('CALIBRATION', JSON.stringify(manifest.calibration));

// --- Full LUT ---
for (const decay of [0.30, 0.50, 0.85]) {
  const tag = 'decay' + String(Math.round(decay * 100)).padStart(3, '0');
  const irA = decay === 0.5 ? rawA : synthesizeIR(SPRING_A, decay);
  const irB = decay === 0.5 ? rawB : synthesizeIR(SPRING_B, decay);
  const a = Float32Array.from(irA.ir, s => s * gain);
  const b = Float32Array.from(irB.ir, s => s * gain);
  writeWav(join(lutDir, `ir_springA_${tag}.wav`), a);
  writeWav(join(lutDir, `ir_springB_${tag}.wav`), b);
  const kernel = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) kernel[i] = a[i] + b[i];
  writeWav(join(lutDir, `kernel_${tag}.wav`), kernel);
  manifest.decays[tag] = { decay, ...decayParams(decay) };
  console.log('WROTE', tag);
}
writeFileSync(join(lutDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('DONE', lutDir);
