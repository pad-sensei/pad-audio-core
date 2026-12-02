// Reed EP: dimensionless pickup, linear electric output, no mechanical noise.
export const REED_EP_RATE = 48000;
export const reedFrequency = midi => 440 * 2 ** ((midi - 69) / 12);
// Shared UI/DSP/renderer schema. Numeric values are stored in coefficient units.
export const REED_EP_PARAMS = Object.freeze({
  level: ['Level', 0.3838857337258191, 0, 1, 0.001, 'knob'],
  bark: ['Bark', 0.85, 0.50, 1.30, 0.01],
  pickupPos: ['Pickup Pos', -0.28, -0.55, -0.10, 0.01],
  touch: ['Touch', 1.5, 1.3, 1.7, 0.01],
  velFloor: ['Vel Floor', 0.03, 0.02, 0.05, 0.001],
  decay: ['Decay', 1, 0.5, 2, 0.01, '×'],
  release: ['Release', 1, 0.5, 2, 0.01, '×'],
  elecHP: ['Elec HP', 880, 440, 1320, 1, 'Hz'],
  electrics: ['Electrics', 'legacy', ['legacy', 'node']],
  elecNoise: ['Elec Noise', false],
  elecHum: ['Elec Hum', 0.1, 0, 1, 0.01, 'knob'],
  speaker: ['Speaker', false],
  reverbOn: ['Reverb', false],
  reverbAmount: ['Rev Amount', 0.5, 0, 2, 0.01, 'knob'],
  reverbDecay: ['Rev Decay', 0.5, 0, 1, 0.01, 'knob'],
  reverbStereo: ['Reverb Stereo', false],
  tremoloOn: ['Trem On/Off', false],
  tremoloMode: ['Trem Mode', 'optical', ['off', 'simple', 'optical']],
  tremoloDepth: ['T. Depth', 0.7, 0, 1, 0.01, 'knob'],
  tremoloFreq: ['T. Spd', 6, 1, 8, 0.01, 'Hz'],
  tremoloStereo: ['Trem Stereo', 'off', ['off', '90', '180']],
  autoOn: ['Auto Filter', false],
  autoModel: ['Filter Model', 'moog', ['moog', 'crybaby', 'vox']],
  autoSensitivity: ['Sensitivity', .50, 0, 1, .01, 'knob'],
  autoAmount: ['Env Amount', 0, 0, 1, .01, 'knob'],
  autoCutoff: ['Cutoff / Peak', 500, 15, 12000, 1, 'Hz'],
  autoResonance: ['Resonance / Q', .50, 0, 1, .01, 'knob'],
  autoDrive: ['Filter Drive', .25, 0, 1, .01, 'knob'],
  autoSmooth: ['Env Smooth', false],
  autoMix: ['Filter Mix', 1, 0, 1, .01, 'knob'],
  compOn: ['Comp dbx160', false],
  compThr: ['Comp Thr', -18, -50, 10, 0.5, 'dB'],
  compRatio: ['Comp Ratio', 4, 1, 120, 0.5, ':1'],
  compGain: ['Comp Out', 0, -20, 20, 0.5, 'dB'],
  phaserOn: ['Phaser P90', false],
  phaserRate: ['Phaser Rate', 0.5, 0.05, 10, 0.01, 'Hz'],
  phaserStages: ['Phaser Stages', '4', ['2', '4', '6']],
  phaserR28: ['Phaser R28', true],
  phaserMix: ['Phaser Mix', 0.5, 0, 1, 0.01, 'knob'],
  phaserStereo: ['Phaser Stereo', 'off', ['off', '90', '180']],
  chorusOn: ['Chorus CE-1', false],
  chorusMode: ['Chorus Mode', 'chorus', ['chorus', 'vibrato']],
  chorusInt: ['Chorus Intensity', 0.4, 0, 1, 0.01, 'knob'],
  chorusDepth: ['Chorus Depth', 1, 0, 1, 0.01, 'knob'],
  chorusMix: ['Chorus Mix', 0.5, 0, 1, 0.01, 'knob'],
  chorusStereo: ['Chorus Stereo', false],
  vibRate: ['Vibrato Rate', 5.5, 3.1, 11.1, 0.1, 'Hz'],
  vibDepth: ['Vibrato Depth', 0.5, 0, 1, 0.01, 'knob'],
  echoOn: ['Tape Echo RE-201', false],
  echoMode: ['Mode Selector', '1', Array.from({ length: 12 }, (_, i) => String(i + 1))],
  echoRate: ['Repeat Rate', .50, 0, 1, .01, 'knob'],
  echoIntensity: ['Intensity', .50, 0, 1, .01, 'knob'],
  echoVolume: ['Echo Volume', .50, 0, 1, .01, 'knob'],
  echoBass: ['Echo Bass', .50, 0, 1, .01, 'knob'],
  echoTreble: ['Echo Treble', .50, 0, 1, .01, 'knob'],
  echoStereo: ['Echo Stereo', false],
  eqLow: ['EQ Low', 0.5, 0, 1, 0.01, 'knob'],
  eqHigh: ['EQ High', 0.5, 0, 1, 0.01, 'knob'],
  ampOn: ['Tube Amp', false],
  ampDrive: ['Amp Drive', 0.30, 0, 1, 0.01, 'knob'],
  ampBright: ['Amp Bright', true],
  ampBass: ['Amp Bass', 0.50, 0, 1, 0.01, 'knob'],
  ampMid: ['Amp Mid', 0.50, 0, 1, 0.01, 'knob'],
  ampTreble: ['Amp Treble', 0.60, 0, 1, 0.01, 'knob'],
});
export const REED_EP_DEFAULTS = Object.freeze(Object.fromEntries(
  Object.entries(REED_EP_PARAMS).map(([key, [, value]]) => [key, value])));

// The effects chain (dbx 160 / Phase 90 / CE-1 + output EQ) is an
// independent module, shared with any other engine in
// pad-audio-core; it is imported here for this engine's use and
// re-exported so existing consumers of this file keep working.
import { OnePole, ReedEpEffects, ReedEpOutputEq, TubeAmpUnit, tickV3ReverbDriver, tickV4BMixer, tickReedPowerAmp, tickReedPreamp } from './effects-chain.js';
export { jfetChannelResistance, Phase90Phaser, Ce1Chorus, Dbx160Compressor, ReedEpEffects, ReedEpOutputEq, TubeAmpUnit } from './effects-chain.js';
const TABLE_LAST = 2048;
const softEdge = y => 0.08 * Math.log1p(Math.exp(y / 0.08));
const overlap = z => softEdge(z + 0.7) - softEdge(z) - softEdge(z - 0.3) + softEdge(z - 1);
// Asymmetric 2D electrostatic comb-slot capacitance C(z) + 1/d proximity law
function pickup2D(z, reg) {
  const w = 0.42 - 0.07 * reg;
  const slot = 1 / Math.pow(1 + ((z - 0.18) / w) ** 2, 0.85);
  const prox = 0.20 / Math.max(0.26, 1.0 - 0.36 * Math.max(-1.8, Math.min(1.6, z)));
  return (slot + prox) * 0.72;
}

// 203720-S-3: R17 board trim and R18 limit LED current, independently
// of the front-panel 50k pot. The LED anode faces the +15 V rail.
export function reedEpLedCurrent(collector, trim) {
  const volts = 15 - collector;
  const series = 680 + trim;
  // Shockley plus KVL. Proxy Vf anchor: Excelitas VTL5C3/4 at 20 mA;
  // ideality 2 at room temperature, not identified for LG-1.
  const nv = 2 * 0.02585;
  const saturation = 0.020 / Math.expm1(1.65 / nv);
  let current = Math.max(0, (volts - 1.65) / series);
  for (let i = 0; i < 4; i++) {
    const error = series * current + nv * Math.log1p(current / saturation) - volts;
    current = Math.max(0, current - error / (series + nv / (current + saturation)));
  }
  return current;
}

export class ReedEpPhotocell {
  constructor(rate) { this.dt = 1 / rate; this.reset(); }
  reset() { this.free = this.trapped = 0; }
  tick(current) {
    // Excess carrier populations in units of the free density at proxy
    // 10 lux. Photon generation follows current, not drive voltage.
    const n = this.free, t = this.trapped;
    // Relative mono-/bimolecular rates give the proxy's decade slope.
    // Common rate scale sets the response order without separate up/down poles.
    const trapping = 145.75 * n * (0.65 - t) - 79.5 * t;
    this.free += this.dt * (127.2 * (current / 0.002) - 95.4 * n - 31.8 * n * n - trapping);
    this.trapped += this.dt * trapping;
    return 1 / (1 / 3e6 + this.free * (1 / 40000 - 1 / 3e6));
  }
}

function feedbackGain(depth, cell) {
  // At audio midband C5/C6 couple emitter and preamp output to the
  // divider. The LDR shunts the lower pot segment; 18k shunts the upper.
  const upper = 50000 * (1 - depth);
  const lower = 50000 * depth;
  const shunt = upper / (1 + upper / 18000) + lower / (1 + lower / cell);
  return 1 + 56000 / shunt;
}
const bypassGain = feedbackGain(0, Infinity);
// Solve the diode offline at fixed voltages/trim points, then interpolate in
// circuit coordinates. No light envelope is stored in this table.
const ledTable = Array.from({ length: 33 }, (_, j) => Float64Array.from({ length: 257 },
  (_, i) => reedEpLedCurrent(5.9 + 5.75 * (i / 128 - 1), 4700 * (1 - j / 32))));
function ledDrive(sine, depth) {
  const u = 256 * sine, w = 32 * depth;
  const i = Math.min(255, u | 0), j = Math.min(31, w | 0);
  const a = ledTable[j], b = ledTable[j + 1];
  const lo = a[i] + (u - i) * (a[i + 1] - a[i]);
  const hi = b[i] + (u - i) * (b[i + 1] - b[i]);
  return lo + (w - j) * (hi - lo);
}

export class ReedEpTremolo {
  constructor(rate) {
    this.ramp = 1 / Math.round(rate * 0.020);
    // The ganged circuit is steep near the top of the pot. Dezipper its
    // control separately from the unchanged simple-mode 20 ms ramp.
    this.opticalRamp = 1 / Math.round(rate * 0.180);
    this.rate = rate;
    this.photocell = new ReedEpPhotocell(rate);
    this.photocellR = new ReedEpPhotocell(rate);
    this.reset();
  }
  reset() {
    this.phase = 0;
    this.photocell.reset();
    this.photocellR.reset();
    this.simple = this.optical = 0;
  }
  configure({ tremoloOn, tremoloMode, tremoloDepth, tremoloFreq, tremoloStereo }) {
    this.phaseOffset = tremoloStereo === '90' ? Math.PI / 2 : tremoloStereo === '180' ? Math.PI : 0;
    this.simpleTarget = tremoloOn && tremoloMode === 'simple' ? tremoloDepth : 0;
    this.opticalTarget = tremoloOn && tremoloMode === 'optical' ? tremoloDepth : 0;
    this.phaseStep = 2 * Math.PI * tremoloFreq / this.rate;
  }
  tick() {
    if (!(this.simple || this.optical || this.simpleTarget || this.opticalTarget)) return 1;
    const step = this.ramp;
    this.simple += Math.max(-step, Math.min(step, this.simpleTarget - this.simple));
    const opticalStep = this.opticalRamp;
    this.optical += Math.max(-opticalStep, Math.min(opticalStep, this.opticalTarget - this.optical));
    const sine = 0.5 + 0.5 * Math.sin(this.phase);
    this.phase += this.phaseStep;
    if (this.phase >= 2 * Math.PI) this.phase -= 2 * Math.PI;
    // TR4 collector trace: approximately sinusoidal, 11.5 Vpp at 5.9 V.
    // Depth gangs a virtual R17 board trim (4.7k -> 0) with the real front
    // pot (ground -> LDR). Only the latter can disconnect the modulation.
    const cell = this.photocell.tick(ledDrive(sine, this.optical));
    return (1 - 0.5 * this.simple * (1 - sine)) *
      (this.optical === 0 ? 1 : feedbackGain(this.optical, cell) / bypassGain);
  }
  tickStereo(out) {
    if (!this.phaseOffset) {
      const g = this.tick();
      out[0] = g;
      out[1] = g;
      return;
    }
    if (!(this.simple || this.optical || this.simpleTarget || this.opticalTarget)) {
      out[0] = out[1] = 1;
      return;
    }
    const phaseR = this.phase + this.phaseOffset;
    out[0] = this.tick(); // The original ramps, phase advance and left LDR.
    const sineR = 0.5 + 0.5 * Math.sin(phaseR);
    const cellR = this.photocellR.tick(ledDrive(sineR, this.optical));
    out[1] = (1 - 0.5 * this.simple * (1 - sineR)) *
      (this.optical === 0 ? 1 : feedbackGain(this.optical, cellR) / bypassGain);
  }
}

// Constant cross-section cantilever: f ∝ L⁻² and effective mass ∝ L.
// At constant hammer impulse, A = J/(m_eff*ω) ∝ f⁻¹/². The short
// quadratic splice starts at MIDI 73 and preserves the legacy low keys.
function trebleDisplacement(midi) {
  if (midi < 64) return 1 + 0.85 * ((64 - midi) / 31);
  const n = midi - 72;
  if (n <= 0) return 1;
  const excess = n < 4 ? n * n / 8 : n - 2;
  return 2 ** (-excess / 24);
}


// 200A reed-bar electrics (schematic 203720-S-3; OpenWurli corrected
// topology): pickup plate node A -> R-1 -> TR-1 base node B, solved in
// volts with a backward-Euler companion. The R-1/C-2 pole sits past
// Nyquist, where trapezoidal rings at z = -1; OpenWurli's SPICE deck pins
// BE for the same reason. Signal forcing is d/dt[C(t)*Vp(t)] at the plate
// (reed grounded). C-1 is a short at audio, so C-2 parallels the plate
// capacitance through R-1. The preamp after node B is linear at playing
// levels (its own H2 measures -94..-102 dBc, ~40 dB below its clipping
// knee), so only its ~17 kHz closed-loop bandwidth (C-4 Miller) is kept.
// Noise sources are Norton injections at their physical nodes, densities
// per root-Hz scaled by sqrt(rate/2) per sample, from a seeded LCG so
// renders stay reproducible.
const ELEC = {
  vp: 147,           // polarizing volts (service manual)
  kappa: 0.377e-12,  // F per pickup-table unit. Set so the C4 ff
                     // fundamental at the base is ~10 mV (OpenWurli
                     // preamp-circuit section 6.2 anchor). This is an
                     // electrical scale for the dimensionless table, NOT
                     // the geometric per-reed capacitance (2-4 pF est.):
                     // the table's modulation depth has no pF measurement.
  cPlate: 240e-12,   // total rest plate capacitance incl. strays (LOW confidence)
  rFeed: 1e6,        // R-2: polarizing feed; Johnson current source at A
  rSeries: 22e3,     // R-1: plate -> base; series Johnson voltage
  rBase: 150e3,      // R-3 (470k) || TR-1 input impedance (~220k) -> ~2.3 kHz pickup HPF
  cBase: 220e-12,    // C-2 at the base node
  iBase: 0.165e-6,   // TR-1 base current (hardware DC anchors) -> shot noise at B
  bandHz: 17000,     // preamp closed-loop bandwidth
  rippleMax: 5e-3,   // Vp ripple peak at Elec Hum = 1 (calibrated for NODE_SCALE=22.5)
};
const NODE_SCALE = 22.5;

export class ReedEpElectrics {
  constructor(rate) {
    this.rate = rate;
    this.band = new OnePole(rate, ELEC.bandHz, false);
    this.dcBlock = new OnePole(rate, 22, true);
    this.seed = 987654321;
    this.reset();
  }
  reset() {
    this.u = 0; this.w = 0;
    this.cPrev = ELEC.cPlate; this.vpPrev = ELEC.vp;
    this.phase = 0;
    this.band.reset();
    this.dcBlock.reset();
  }
  gauss() {
    let x = 0;
    while (x === 0) {
      this.seed = (this.seed * 48271) % 2147483647;
      x = this.seed / 2147483647;
    }
    this.seed = (this.seed * 48271) % 2147483647;
    return Math.sqrt(-2 * Math.log(x)) *
      Math.cos(2 * Math.PI * (this.seed / 2147483647));
  }
  tick(dCtable, noise, hum, level) {
    const dt = 1 / this.rate;
    const cA = ELEC.cPlate + ELEC.kappa * dCtable;
    // Half-wave 150 V rail: ripple at mains frequency plus harmonics.
    const ph = this.phase;
    const vp = ELEC.vp + hum * ELEC.rippleMax *
      (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph));
    this.phase += 2 * Math.PI * 60 * dt;
    if (this.phase >= 2 * Math.PI) this.phase -= 2 * Math.PI;
    const forcing = (this.vpPrev * (cA - this.cPrev) +
      this.cPrev * (vp - this.vpPrev)) / dt;
    let rhsA = cA / dt * this.u + forcing;
    let rhsB = ELEC.cBase / dt * this.w;
    if (noise) {
      const s = Math.sqrt(this.rate / 2), kT = 4 * 1.380649e-23 * 300;
      rhsA += Math.sqrt(kT / ELEC.rFeed) * s * this.gauss();
      rhsB += Math.sqrt(kT / ELEC.rBase) * s * this.gauss() +
        Math.sqrt(2 * 1.602176634e-19 * ELEC.iBase) * s * this.gauss();
      const e1 = Math.sqrt(kT * ELEC.rSeries) * s * this.gauss() / ELEC.rSeries;
      rhsA += e1; rhsB -= e1;
    }
    const g11 = cA / dt + 1 / ELEC.rFeed + 1 / ELEC.rSeries;
    const g22 = ELEC.cBase / dt + 1 / ELEC.rBase + 1 / ELEC.rSeries;
    const g12 = 1 / ELEC.rSeries;
    const det = g11 * g22 - g12 * g12;
    this.u = (rhsA * g22 + rhsB * g12) / det;
    this.w = (g11 * rhsB + g12 * rhsA) / det;
    this.cPrev = cA; this.vpPrev = vp;
    const rawPre = this.band.tick(this.w) * NODE_SCALE;
    const preDrive = 0.50;
    const sat = this.dcBlock.tick(tickReedPreamp(rawPre * preDrive) / preDrive);
    return sat * level;
  }
}

// Spring reverb: alternative physical model — Parker & Bilbao
// (DAFx-09), the Fletcher simplification of Wittrick's helical-spring
// theory — solved offline into impulse-response LUTs and played back
// by partitioned convolution. No delay-line waveguide, no allpass
// dispersion, no feedback loop: the Abel & Berners structure
// (US8391504B1, used by the previous MK1 port) is not part of this
// chain. LUT generation and validation: tools/spring-alt/; kernels:
// build/wurli-spring-alt/lut/ (canonical WAV) and
// assets/spring-lut/ (raw float32 the worklet engine fetches).
//
// Chain (48 kHz only): the DSP feeds this class the post-electric,
// post-tremolo signal at playing level. tick() restores the level-1
// internal send point the LUT was calibrated against (divide by the
// current Level), applies the RC one-pole 318 Hz send HPF of the
// calibration chain, convolves with the decay-interpolated kernel,
// and returns 0.5 * wet — the same return convention as the MK1 port.
// The MK1 V3 drive stage is not in this chain: it is a drive stage,
// not the spring body (spring-alt report §6).
//
// Decay: the LUT holds exact physics at four anchors
// (0.30 / 0.50 / 0.85 / 1.00). Between anchors the kernels are linearly
// interpolated — for an LTI system that is exactly the crossfade of
// the two anchor responses — with the interpolation weight ramped
// over 20 ms so knob turns never click. Outside the anchor range the
// nearest anchor is used as-is. (This replaces the MK1 setDecay
// mapping; the initial 0.50 state is now the 0.50 anchor itself,
// whose high-frequency T60 target is 0.55 s, not the MK1
// constructor's 0.5 s.) The first three anchors are the calibrated
// 4AB3C1B-class spring; the 1.00 anchor is a prototype-only extension
// (2026-11-29): the 0.85 spring with every damping coefficient
// halved, doubling every T60 (low band 4.05 -> 8.10 s), on a 10 s
// kernel so the tail is not truncated. Rev Amount likewise runs to
// 2.0 instead of 1.0: above 1.0 the wet return exceeds the previous
// maximum (tick() returns Amount x 0.5 x wet), also as an extension.
// Defaults are unchanged (Amount 0.5, Decay 0.50 anchor).
//
// Latency: tick() is sample-based but the convolution runs in
// 128-sample blocks, and the kernel is split at 4096 samples. The
// head uses zero-latency partitioning (partition = one block); the
// tail uses 1024-sample partitioning whose 2048-sample pipeline
// delay is pre-compensated by shifting the tail kernel left by the
// same amount (zeros before the head boundary). Total added wet-path
// latency is exactly one block (128 samples, 2.7 ms) against main
// arrivals of ~32/40 ms inside the IR itself — no predelay-like
// shift. At rates other than 48 kHz the LUT does not apply (the
// higher evaluation rates are for offline alias comparisons with
// the reverb off): tick() returns 0.
const _fftPlanCache = new Map();
function getFftPlan(n) {
  let plan = _fftPlanCache.get(n);
  if (plan) return plan;
  const bitrev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    bitrev[i] = j;
  }
  const cosFwd = new Float64Array(n >> 1);
  const sinFwd = new Float64Array(n >> 1);
  for (let k = 0; k < (n >> 1); k++) {
    const a = -2 * Math.PI * k / n;
    cosFwd[k] = Math.cos(a);
    sinFwd[k] = Math.sin(a);
  }
  plan = { bitrev, cosFwd, sinFwd, invN: 1 / n };
  _fftPlanCache.set(n, plan);
  return plan;
}
function reedEpFft(re, im, invert) {
  const n = re.length;
  const { bitrev, cosFwd, sinFwd, invN } = getFftPlan(n);
  for (let i = 1; i < n; i++) {
    const j = bitrev[i];
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  const sign = invert ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, tw = 0; k < half; k++, tw += step) {
        const cwr = cosFwd[tw], cwi = sign * sinFwd[tw];
        const ik = i + k, ikh = ik + half;
        const ur = re[ik], ui = im[ik];
        const vr = re[ikh] * cwr - im[ikh] * cwi;
        const vi = re[ikh] * cwi + im[ikh] * cwr;
        re[ik] = ur + vr; im[ik] = ui + vi;
        re[ikh] = ur - vr; im[ikh] = ui - vi;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] *= invN; im[i] *= invN; }
}

const SPRING_LUT_ANCHORS = [0.30, 0.50, 0.85, 1.00];
const SPRING_HEAD_SAMPLES = 4096;
const SPRING_TAIL_DELAY = 2048; // 2 * tail partition (1024)
const SPRING_BLOCK = 128;
const springKernelCache = new WeakMap();

function springDecayWeights(d) {
  const A = SPRING_LUT_ANCHORS;
  const w = new Array(A.length).fill(0);
  if (d <= A[0]) { w[0] = 1; return w; }
  if (d >= A[A.length - 1]) { w[A.length - 1] = 1; return w; }
  for (let i = 0; i < A.length - 1; i++) {
    if (d <= A[i + 1]) {
      const t = (d - A[i]) / (A[i + 1] - A[i]);
      w[i] = 1 - t;
      w[i + 1] = t;
      return w;
    }
  }
  return w;
}

// FFT spectra of one kernel, split into head partitions (128 samples,
// FFT 256) and tail partitions (1024 samples, FFT 2048) of the
// delay-compensated tail kernel. Shared across DSP instances through
// the WeakMap above (keyed by the kernel array itself).
function prepareSpringKernel(kernel) {
  let prepared = springKernelCache.get(kernel);
  if (prepared) return prepared;
  const head = [];
  {
    const F = 2 * SPRING_BLOCK;
    const re = new Float64Array(F), im = new Float64Array(F);
    const count = Math.ceil(Math.min(SPRING_HEAD_SAMPLES, kernel.length) / SPRING_BLOCK);
    for (let p = 0; p < count; p++) {
      re.fill(0); im.fill(0);
      const n = Math.min(SPRING_BLOCK, kernel.length - p * SPRING_BLOCK);
      for (let i = 0; i < n; i++) re[i] = kernel[p * SPRING_BLOCK + i];
      reedEpFft(re, im, false);
      head.push({ re: re.slice(), im: im.slice() });
    }
  }
  const tail = [];
  {
    const g = new Float32Array(Math.max(0, kernel.length - SPRING_TAIL_DELAY));
    for (let j = SPRING_HEAD_SAMPLES - SPRING_TAIL_DELAY; j < g.length; j++)
      g[j] = kernel[j + SPRING_TAIL_DELAY];
    const S = 1024, F = 2 * S;
    const re = new Float64Array(F), im = new Float64Array(F);
    const count = Math.ceil(g.length / S);
    for (let p = 0; p < count; p++) {
      re.fill(0); im.fill(0);
      const n = Math.min(S, g.length - p * S);
      for (let i = 0; i < n; i++) re[i] = g[p * S + i];
      reedEpFft(re, im, false);
      tail.push({ re: re.slice(), im: im.slice() });
    }
  }
  prepared = { head, tail };
  springKernelCache.set(kernel, prepared);
  return prepared;
}

// Block engine for the LUT kernels over one shared input.
// Head: zero-latency partitioned convolution (partition = block).
// Tail: uniform partitioned convolution (partition 1024, FFT 2048,
// multiply-accumulate spread over the 8 callbacks of each partition
// period), the structure validated in tools/spring-alt/convolver.mjs,
// with one frequency-domain delay line shared by all the kernels.
class LutSpringEngine {
  constructor(prepared) {
    this.prepared = prepared;
    this.nK = prepared.length;
    // Head state.
    this.headMax = Math.max(...prepared.map(p => p.head.length));
    this.headRing = new Array(this.headMax).fill(null);
    this.headCount = 0;
    this.prevBlock = new Float64Array(SPRING_BLOCK);
    // Tail state.
    this.S = 1024;
    this.F = 2048;
    this.fdl = new Map();
    this.inBuf = new Float64Array(this.S);
    this.prevBuf = new Float64Array(this.S);
    this.inPos = 0;
    this.blockIndex = -1;
    this.outPos = 0;
    this.maxP = Math.max(...prepared.map(p => p.tail.length));
    this.kernels = prepared.map(p => ({
      H: p.tail,
      P: p.tail.length,
      chunk: Math.ceil(p.tail.length / (this.S / SPRING_BLOCK)),
      job: null,
      Yre: new Float64Array(this.F),
      Yim: new Float64Array(this.F),
      outQueue: [],
    }));
    // Scratch.
    this._wre = new Float64Array(2 * SPRING_BLOCK);
    this._wim = new Float64Array(2 * SPRING_BLOCK);
    this._hre = prepared.map(() => new Float64Array(2 * SPRING_BLOCK));
    this._him = prepared.map(() => new Float64Array(2 * SPRING_BLOCK));
    this._headTmp = prepared.map(() => new Float32Array(SPRING_BLOCK));
    this._tailTmp = prepared.map(() => new Float32Array(SPRING_BLOCK));
  }

  reset() {
    this.headRing.fill(null);
    this.headCount = 0;
    this.prevBlock.fill(0);
    this.fdl.clear();
    this.inBuf.fill(0);
    this.prevBuf.fill(0);
    this.inPos = 0;
    this.blockIndex = -1;
    this.outPos = 0;
    for (const k of this.kernels) {
      k.job = null;
      k.outQueue.length = 0;
    }
  }

  // input: Float32Array(128) of send samples. outputs: one
  // Float32Array(128) per kernel, overwritten with its wet block.
  processBlock(input, outputs) {
    this.processHead(input);
    this.processTail(input);
    for (let k = 0; k < this.nK; k++) {
      const out = outputs[k], h = this._headTmp[k], t = this._tailTmp[k];
      for (let i = 0; i < SPRING_BLOCK; i++) out[i] = h[i] + t[i];
    }
    this.prevBlock.set(input);
  }

  processHead(input) {
    const re = this._wre, im = this._wim;
    re.fill(0); im.fill(0);
    for (let i = 0; i < SPRING_BLOCK; i++) {
      re[i] = this.prevBlock[i];
      re[SPRING_BLOCK + i] = input[i];
    }
    reedEpFft(re, im, false);
    this.headRing[this.headCount % this.headMax] = { re: re.slice(), im: im.slice() };
    this.headCount++;
    const F = 2 * SPRING_BLOCK;
    for (let k = 0; k < this.nK; k++) {
      const Yre = this._hre[k], Yim = this._him[k];
      Yre.fill(0); Yim.fill(0);
      const H = this.prepared[k].head;
      for (let p = 0; p < H.length; p++) {
        const wi = this.headCount - 1 - p;
        if (wi < 0) break;
        const spec = this.headRing[wi % this.headMax];
        if (!spec) continue;
        const sr = spec.re, si = spec.im, hr = H[p].re, hi = H[p].im;
        for (let bin = 0; bin < F; bin++) {
          Yre[bin] += sr[bin] * hr[bin] - si[bin] * hi[bin];
          Yim[bin] += sr[bin] * hi[bin] + si[bin] * hr[bin];
        }
      }
      reedEpFft(Yre, Yim, true);
      const out = this._headTmp[k];
      for (let i = 0; i < SPRING_BLOCK; i++) out[i] = Yre[SPRING_BLOCK + i];
    }
  }

  processTail(input) {
    const S = this.S, F = this.F;
    // 1) Emit one block from each kernel's output queue.
    let advance = false;
    for (let k = 0; k < this.nK; k++) {
      const head = this.kernels[k].outQueue[0];
      const out = this._tailTmp[k];
      for (let i = 0; i < SPRING_BLOCK; i++) out[i] = head ? head[this.outPos + i] : 0;
      if (head) advance = true;
    }
    if (advance) {
      this.outPos += SPRING_BLOCK;
      if (this.outPos === S) {
        for (const k of this.kernels) k.outQueue.shift();
        this.outPos = 0;
      }
    }
    // 2) Spread each kernel's partition job over this quantum.
    for (const k of this.kernels) {
      if (!k.job) continue;
      const Yre = k.Yre, Yim = k.Yim;
      const end = Math.min(k.P, k.job.pNext + k.chunk);
      for (let p = k.job.pNext; p < end; p++) {
        const spec = this.fdl.get(k.job.outBlock - 1 - p);
        if (!spec) continue;
        const H = k.H[p];
        const sr = spec.re, si = spec.im, hr = H.re, hi = H.im;
        for (let bin = 0; bin < F; bin++) {
          Yre[bin] += sr[bin] * hr[bin] - si[bin] * hi[bin];
          Yim[bin] += sr[bin] * hi[bin] + si[bin] * hr[bin];
        }
      }
      k.job.pNext = end;
    }
    // 3) Accumulate input; on partition completion, finalise the jobs
    //    (IFFT), publish the new window spectrum, start the next jobs.
    this.inBuf.set(input, this.inPos);
    this.inPos += SPRING_BLOCK;
    if (this.inPos === S) {
      this.inPos = 0;
      this.blockIndex++;
      for (const k of this.kernels) {
        if (!k.job) continue;
        reedEpFft(k.Yre, k.Yim, true);
        const blk = new Float32Array(S);
        for (let i = 0; i < S; i++) blk[i] = k.Yre[S + i]; // overlap-save: last S
        k.outQueue.push(blk);
        k.job = null;
      }
      const re = new Float64Array(F), im = new Float64Array(F);
      re.set(this.prevBuf, 0);
      re.set(this.inBuf, S);
      reedEpFft(re, im, false);
      this.fdl.set(this.blockIndex - 1, { re, im });
      for (const key of this.fdl.keys())
        if (key < this.blockIndex - 1 - this.maxP) this.fdl.delete(key);
      this.prevBuf.set(this.inBuf);
      for (const k of this.kernels) {
        k.Yre.fill(0);
        k.Yim.fill(0);
        k.job = { outBlock: this.blockIndex, pNext: 0 };
      }
    }
  }
}

class ReedEpSpring {
  constructor(fs) {
    this.rate = fs;
    // Set by ReedEpDSP.setParams: restores the level-1 send point.
    this.sendScale = 1;
    // Stage 1 (send): 318 Hz HPF. Stage 2 (return): 750 Hz HPF + 1.9 kHz metallic chime shelf.
    this.hpfA = 1 - Math.exp(-2 * Math.PI * 318 / fs);
    this.hpfLow = 0;
    this.retHpfA = 1 - Math.exp(-2 * Math.PI * 750 / fs);
    this.retLowL = 0;
    this.retLowR = 0;
    this.chimA = 1 - Math.exp(-2 * Math.PI * 1900 / fs);
    this.chimLowL = 0;
    this.chimLowR = 0;
    this.decay = REED_EP_DEFAULTS.reverbDecay;
    this.weights = springDecayWeights(this.decay);
    this.targets = this.weights.slice();
    this.rampFrom = this.weights.slice();
    this.rampPos = 1;
    this.rampStep = 1 / Math.max(1, Math.round(fs * 0.020));
    this.engine = null; // built by setKernels
    this.stereo = false;
    this.engineA = this.engineB = null;
    this.inBuf = new Float32Array(SPRING_BLOCK);
    this.inPos = 0;
    this.outPos = 0;
    this.outBlocks = SPRING_LUT_ANCHORS.map(() => new Float32Array(SPRING_BLOCK));
    this.pristine = true;
  }

  // kernels: [decay030, decay050, decay085, decay100] (48 kHz), as Float32Arrays
  // or raw ArrayBuffers (the worklet's processorOptions path delivers
  // buffers). Without kernels (or at other rates) the reverb stays
  // silent.
  prepareKernels(kernels) {
    const list = Array.isArray(kernels) ? kernels.map(k =>
      k instanceof Float32Array ? k
      : k instanceof ArrayBuffer ? new Float32Array(k) : null) : null;
    if (this.rate !== REED_EP_RATE || !list || list.length !== SPRING_LUT_ANCHORS.length
        || list.some(k => !k || k.length === 0)) return null;
    return list;
  }

  setKernels(kernels) {
    const list = this.prepareKernels(kernels);
    this.engine = list ? new LutSpringEngine(list.map(prepareSpringKernel)) : null;
    if (this.engine && !(this.stereo && this.engineA && this.engineB)) this.reset();
  }

  // Stereo return is a mod: the real 4AB3C1B-class tank is mono.
  setStereoKernels(kernelsA, kernelsB) {
    const a = this.prepareKernels(kernelsA), b = this.prepareKernels(kernelsB);
    const wasStereo = this.engineA && this.engineB;
    this.engineA = a && b ? new LutSpringEngine(a.map(prepareSpringKernel)) : null;
    this.engineB = a && b ? new LutSpringEngine(b.map(prepareSpringKernel)) : null;
    if (this.engineA) {
      this.outBlocksA = SPRING_LUT_ANCHORS.map(() => new Float32Array(SPRING_BLOCK));
      this.outBlocksB = SPRING_LUT_ANCHORS.map(() => new Float32Array(SPRING_BLOCK));
    } else {
      this.outBlocksA = this.outBlocksB = null;
    }
    if (this.stereo && (wasStereo || this.engineA)) this.reset();
  }

  setDecay(value) {
    this.decay = value;
    this.targets = springDecayWeights(value);
    if (this.pristine) {
      this.weights = this.targets.slice();
      this.rampFrom = this.targets.slice();
      this.rampPos = 1;
    } else {
      this.rampFrom = this.weights.slice();
      this.rampPos = 0;
    }
  }

  reset() {
    this.hpfLow = 0;
    this.retLowL = 0;
    this.retLowR = 0;
    this.chimLowL = 0;
    this.chimLowR = 0;
    this.inBuf.fill(0);
    this.inPos = 0;
    this.outPos = 0;
    for (const b of this.outBlocks) b.fill(0);
    this.weights = this.targets.slice();
    this.rampFrom = this.targets.slice();
    this.rampPos = 1;
    if (this.engine) this.engine.reset();
    if (this.engineA) {
      this.engineA.reset();
      this.engineB.reset();
      for (const b of this.outBlocksA) b.fill(0);
      for (const b of this.outBlocksB) b.fill(0);
    }
    this.pristine = true;
  }

  tick(x) {
    if (!this.engine) return 0;
    this.pristine = false;
    const s = x * this.sendScale;
    this.hpfLow += this.hpfA * (s - this.hpfLow);
    const hpSend = s - this.hpfLow;
    this.inBuf[this.inPos] = tickV3ReverbDriver(hpSend * 0.85) / 0.85;
    if (this.rampPos < 1) {
      this.rampPos = Math.min(1, this.rampPos + this.rampStep);
      const t = this.rampPos;
      for (let k = 0; k < this.weights.length; k++)
        this.weights[k] = this.rampFrom[k] + (this.targets[k] - this.rampFrom[k]) * t;
    }
    const w = this.weights, pos = this.outPos;
    let acc = 0;
    for (let k = 0; k < w.length; k++) acc += w[k] * this.outBlocks[k][pos];
    const rawWet = 0.5 * acc;
    this.retLowL += this.retHpfA * (rawWet - this.retLowL);
    const hpWet = rawWet - this.retLowL;
    this.chimLowL += this.chimA * (hpWet - this.chimLowL);
    const wet = hpWet * 0.85 + (hpWet - this.chimLowL) * 4.8;
    this.inPos++;
    this.outPos++;
    if (this.inPos === SPRING_BLOCK) {
      this.engine.processBlock(this.inBuf, this.outBlocks);
      this.inPos = 0;
      this.outPos = 0;
    }
    return wet;
  }

  // Duplicate the send/bookkeeping to leave the reference mono tick intact.
  tickStereo(x, out) {
    if (!this.stereo || !this.engineA || !this.engineB) {
      const wet = this.tick(x);
      out[0] = wet;
      out[1] = wet;
      return;
    }
    this.pristine = false;
    const s = x * this.sendScale;
    this.hpfLow += this.hpfA * (s - this.hpfLow);
    const hpSend = s - this.hpfLow;
    this.inBuf[this.inPos] = tickV3ReverbDriver(hpSend * 0.85) / 0.85;
    if (this.rampPos < 1) {
      this.rampPos = Math.min(1, this.rampPos + this.rampStep);
      const t = this.rampPos;
      for (let k = 0; k < this.weights.length; k++)
        this.weights[k] = this.rampFrom[k] + (this.targets[k] - this.rampFrom[k]) * t;
    }
    const w = this.weights, pos = this.outPos;
    let left = 0, right = 0;
    for (let k = 0; k < w.length; k++) {
      left += w[k] * this.outBlocksA[k][pos];
      right += w[k] * this.outBlocksB[k][pos];
    }
    // Use unity per calibrated spring: (A + B) / 2 matches the mono
    // return, which applies 0.5 to the pre-summed A+B kernel.
    this.retLowL += this.retHpfA * (left - this.retLowL);
    this.retLowR += this.retHpfA * (right - this.retLowR);
    const hpL = left - this.retLowL;
    const hpR = right - this.retLowR;
    this.chimLowL += this.chimA * (hpL - this.chimLowL);
    this.chimLowR += this.chimA * (hpR - this.chimLowR);
    out[0] = hpL * 0.85 + (hpL - this.chimLowL) * 4.8;
    out[1] = hpR * 0.85 + (hpR - this.chimLowR) * 4.8;
    this.inPos++;
    this.outPos++;
    if (this.inPos === SPRING_BLOCK) {
      this.engineA.processBlock(this.inBuf, this.outBlocksA);
      this.engineB.processBlock(this.inBuf, this.outBlocksB);
      this.inPos = 0;
      this.outPos = 0;
    }
  }
}

// Speaker/cabinet: the 200A's own speaker system as an offline
// physical model solved into an impulse-response LUT, played back
// by partitioned convolution with the same block structure as the
// spring (head partitions of one block, tail partitions of 1024
// with the pipeline delay pre-compensated; total added latency is
// exactly one block, 128 samples -- the same offset the spring wet
// path has from the same signal point, so dry and wet stay aligned
// when both are on).
//
// The model (tools/speaker-cab/make-cabinet-ir.mjs; canonical WAV
// in build/wurli-speaker/lut/, browser asset in
// assets/speaker-cab/): power-amp output voltage -> on-axis sound
// pressure for two 4"x8" oval drivers (16 ohm each in parallel,
// ceramic magnet) on the ABS lid as an open-backed baffle. Solved
// from the Thiele-Small equivalent circuit (free-air loading; the
// lid is open at the back), an open-baffle dipole shelf at the
// documented ~120 Hz baffle step, half-space radiation, and a
// causal 11 kHz Butterworth limit for cone breakup. Facts are from
// OpenWurli docs/research/output-stage.md sec.5; the TS parameters
// are labelled estimates for the driver class (no published
// measurement of the actual driver exists). No measured or
// third-party IR is used.
//
// This stage REPLACES the former box EQ (one-pole HP 30 Hz / LP
// 5.5 kHz), which was a placeholder for exactly this response: the
// IR already contains the band edges, so stacking the EQ would
// count the HF rolloff and the LF shelf twice. The `speaker`
// parameter and its place in the chain (post-tremolo dry path) are
// unchanged. At rates other than 48 kHz, or before the kernel
// arrives, tick() passes the signal through unchanged (a series
// stage must not silence the instrument; the spring's silent-wet
// convention does not apply here).
class CabinetEngine {
  constructor(prepared) {
    this.prepared = prepared;
    // Head state.
    this.headMax = prepared.head.length;
    this.headRing = new Array(this.headMax).fill(null);
    this.headCount = 0;
    this.prevBlock = new Float64Array(SPRING_BLOCK);
    // Tail state.
    this.S = 1024;
    this.F = 2048;
    this.fdl = new Map();
    this.inBuf = new Float64Array(this.S);
    this.prevBuf = new Float64Array(this.S);
    this.inPos = 0;
    this.blockIndex = -1;
    this.outPos = 0;
    this.maxP = prepared.tail.length;
    this.H = prepared.tail;
    this.P = prepared.tail.length;
    this.chunk = Math.ceil(this.P / (this.S / SPRING_BLOCK));
    this.job = null;
    this.Yre = new Float64Array(this.F);
    this.Yim = new Float64Array(this.F);
    this.outQueue = [];
    // Scratch.
    this._wre = new Float64Array(2 * SPRING_BLOCK);
    this._wim = new Float64Array(2 * SPRING_BLOCK);
    this._hre = new Float64Array(2 * SPRING_BLOCK);
    this._him = new Float64Array(2 * SPRING_BLOCK);
    this._headTmp = new Float32Array(SPRING_BLOCK);
    this._tailTmp = new Float32Array(SPRING_BLOCK);
  }

  reset() {
    this.headRing.fill(null);
    this.headCount = 0;
    this.prevBlock.fill(0);
    this.fdl.clear();
    this.inBuf.fill(0);
    this.prevBuf.fill(0);
    this.inPos = 0;
    this.blockIndex = -1;
    this.outPos = 0;
    this.job = null;
    this.outQueue.length = 0;
  }

  // input: Float32Array(128). output: Float32Array(128) overwritten
  // with the convolved block (for the input block one period ago).
  processBlock(input, output) {
    this.processHead(input);
    this.processTail(input);
    for (let i = 0; i < SPRING_BLOCK; i++)
      output[i] = this._headTmp[i] + this._tailTmp[i];
    this.prevBlock.set(input);
  }

  processHead(input) {
    const re = this._wre, im = this._wim;
    re.fill(0); im.fill(0);
    for (let i = 0; i < SPRING_BLOCK; i++) {
      re[i] = this.prevBlock[i];
      re[SPRING_BLOCK + i] = input[i];
    }
    reedEpFft(re, im, false);
    this.headRing[this.headCount % this.headMax] = { re: re.slice(), im: im.slice() };
    this.headCount++;
    const F = 2 * SPRING_BLOCK;
    const Yre = this._hre, Yim = this._him;
    Yre.fill(0); Yim.fill(0);
    const H = this.prepared.head;
    for (let p = 0; p < H.length; p++) {
      const wi = this.headCount - 1 - p;
      if (wi < 0) break;
      const spec = this.headRing[wi % this.headMax];
      if (!spec) continue;
      const sr = spec.re, si = spec.im, hr = H[p].re, hi = H[p].im;
      for (let bin = 0; bin < F; bin++) {
        Yre[bin] += sr[bin] * hr[bin] - si[bin] * hi[bin];
        Yim[bin] += sr[bin] * hi[bin] + si[bin] * hr[bin];
      }
    }
    reedEpFft(Yre, Yim, true);
    const out = this._headTmp;
    for (let i = 0; i < SPRING_BLOCK; i++) out[i] = Yre[SPRING_BLOCK + i];
  }

  processTail(input) {
    const S = this.S, F = this.F;
    // 1) Emit one block from the output queue.
    const head = this.outQueue[0];
    const out = this._tailTmp;
    for (let i = 0; i < SPRING_BLOCK; i++) out[i] = head ? head[this.outPos + i] : 0;
    if (head) {
      this.outPos += SPRING_BLOCK;
      if (this.outPos === S) {
        this.outQueue.shift();
        this.outPos = 0;
      }
    }
    // 2) Spread the partition job over this quantum.
    if (this.job) {
      const Yre = this.Yre, Yim = this.Yim;
      const end = Math.min(this.P, this.job.pNext + this.chunk);
      for (let p = this.job.pNext; p < end; p++) {
        const spec = this.fdl.get(this.job.outBlock - 1 - p);
        if (!spec) continue;
        const H = this.H[p];
        const sr = spec.re, si = spec.im, hr = H.re, hi = H.im;
        for (let bin = 0; bin < F; bin++) {
          Yre[bin] += sr[bin] * hr[bin] - si[bin] * hi[bin];
          Yim[bin] += sr[bin] * hi[bin] + si[bin] * hr[bin];
        }
      }
      this.job.pNext = end;
    }
    // 3) Accumulate input; on partition completion, finalise the job
    //    (IFFT), publish the new window spectrum, start the next job.
    this.inBuf.set(input, this.inPos);
    this.inPos += SPRING_BLOCK;
    if (this.inPos === S) {
      this.inPos = 0;
      this.blockIndex++;
      if (this.job) {
        reedEpFft(this.Yre, this.Yim, true);
        const blk = new Float32Array(S);
        for (let i = 0; i < S; i++) blk[i] = this.Yre[S + i]; // overlap-save: last S
        this.outQueue.push(blk);
        this.job = null;
      }
      const re = new Float64Array(F), im = new Float64Array(F);
      re.set(this.prevBuf, 0);
      re.set(this.inBuf, S);
      reedEpFft(re, im, false);
      this.fdl.set(this.blockIndex - 1, { re, im });
      for (const key of this.fdl.keys())
        if (key < this.blockIndex - 1 - this.maxP) this.fdl.delete(key);
      this.prevBuf.set(this.inBuf);
      this.Yre.fill(0);
      this.Yim.fill(0);
      this.job = { outBlock: this.blockIndex, pNext: 0 };
    }
  }
}

function peakBiquad(freq, q, gainDb, rate) {
  const w0 = 2 * Math.PI * freq / rate, cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
  const A = 10 ** (gainDb / 40), a0 = 1 + alpha / A;
  return { b0: (1 + alpha * A) / a0, b1: -2 * cos / a0, b2: (1 - alpha * A) / a0, a1: -2 * cos / a0, a2: (1 - alpha / A) / a0 };
}

export class ReedEpCabinet {
  constructor(rate) {
    this.rate = rate;
    this.engine = null; // built by setKernel
    this.inBuf = new Float32Array(SPRING_BLOCK);
    this.inPos = 0;
    this.outPos = 0;
    this.outBlock = new Float32Array(SPRING_BLOCK);
    // 4x8" paper-cone oval speaker breakup & lid-cavity presence voicing
    this.dipC = peakBiquad(480, 1.0, -2.8, rate);
    this.presC = peakBiquad(2600, 0.85, 6.8, rate);
    this.airC = peakBiquad(4800, 0.9, 3.5, rate);
    this.dipS = [0, 0]; this.presS = [0, 0]; this.airS = [0, 0];
  }

  // kernel: the 48 kHz cabinet IR as a Float32Array or a raw
  // ArrayBuffer (the worklet's processorOptions path delivers
  // buffers). Without a kernel (or at other rates) the stage is a
  // bypass, never silence.
  setKernel(kernel) {
    const k = kernel instanceof Float32Array ? kernel
      : kernel instanceof ArrayBuffer ? new Float32Array(kernel) : null;
    if (this.rate !== REED_EP_RATE || !k || k.length === 0) {
      this.engine = null;
      return;
    }
    this.engine = new CabinetEngine(prepareSpringKernel(k));
    this.reset();
  }

  reset() {
    this.inBuf.fill(0);
    this.inPos = 0;
    this.outPos = 0;
    this.outBlock.fill(0);
    this.dipS[0] = this.dipS[1] = 0;
    this.presS[0] = this.presS[1] = 0;
    this.airS[0] = this.airS[1] = 0;
    if (this.engine) this.engine.reset();
  }

  tick(x) {
    let y = x;
    if (this.engine) {
      this.inBuf[this.inPos] = x;
      y = this.outBlock[this.outPos];
      this.inPos++;
      this.outPos++;
      if (this.inPos === SPRING_BLOCK) {
        this.engine.processBlock(this.inBuf, this.outBlock);
        this.inPos = 0;
        this.outPos = 0;
      }
    }
    const c1 = this.dipC, s1 = this.dipS;
    let z = c1.b0 * y + s1[0]; s1[0] = c1.b1 * y - c1.a1 * z + s1[1]; s1[1] = c1.b2 * y - c1.a2 * z;
    const c2 = this.presC, s2 = this.presS;
    let w = c2.b0 * z + s2[0]; s2[0] = c2.b1 * z - c2.a1 * w + s2[1]; s2[1] = c2.b2 * z - c2.a2 * w;
    const c3 = this.airC, s3 = this.airS;
    let out = c3.b0 * w + s3[0]; s3[0] = c3.b1 * w - c3.a1 * out + s3[1]; s3[1] = c3.b2 * w - c3.a2 * out;
    return out;
  }
}


export class ReedEpDSP {
  constructor({ speaker, params, evaluationRate = REED_EP_RATE, springKernels, springStereoKernels, cabinetKernel } = {}) {
    // Higher rates are for offline alias comparisons only.
    const rate = evaluationRate;
    this.rate = rate;
    this.fadeSamples = Math.round(rate * 0.002);
    this.voices = Array.from({ length: 32 }, () => ({ active: false }));
    this.tails = Array.from({ length: 32 }, () => ({ active: false }));
    this.electric = new OnePole(rate, 880, true);
    this.electricsNode = new ReedEpElectrics(rate);
    this.cabinet = new ReedEpCabinet(rate);
    this.cabinetR = new ReedEpCabinet(rate);
    if (cabinetKernel) {
      this.cabinet.setKernel(cabinetKernel);
      this.cabinetR.setKernel(cabinetKernel);
    }
    this.tremolo = new ReedEpTremolo(rate);
    this.effects = new ReedEpEffects(rate);
    this.tremGain = new Float64Array(2);
    this.fxPair = new Float64Array(2); // scratch for effects.tickStereo
    this.outputEq = new ReedEpOutputEq(rate);
    this.outputEqR = new ReedEpOutputEq(rate);
    this.tubeAmp = new TubeAmpUnit(rate);
    this.tubeAmpR = new TubeAmpUnit(rate);
    this.spring = new ReedEpSpring(rate);
    if (springKernels) this.spring.setKernels(springKernels);
    if (springStereoKernels) this.setSpringStereoKernels(springStereoKernels.a, springStereoKernels.b);
    this.springPair = new Float64Array(2);
    this.reverbAmount = 0;
    this.reverbStep = 1 / Math.max(1, Math.round(rate * 0.020));
    this.params = {};
    this.explicitLevel = false;
    this.keys = Array.from({ length: 64 }, (_, i) => {
      const n = i + 33;
      const f1 = reedFrequency(n);
      const phase = 2 * Math.PI * f1 / rate;
      const baseDecay = -Math.max(3.0, 0.0052 * (f1 ** 1.12));
      const tipShift = n < 52 ? 0.94 + 0.06 * ((n - 33) / 19) : 1.0;
      const f2 = f1 * 6.267 * tipShift;
      const hasM2 = f2 < rate * 0.44;
      const phase2 = 2 * Math.PI * Math.min(rate * 0.44, f2) / rate;
      const tau2Ms = 280 * Math.pow(110 / 280, (n - 33) / 63);
      const ms = n <= 60 ? 60 * 0.5 ** ((n - 33) / 27) : 30 * 0.4 ** ((n - 60) / 36);
      return { c: Math.cos(phase), s: Math.sin(phase),
        c2: Math.cos(phase2), s2: Math.sin(phase2), d2: Math.exp(-1000 / (tau2Ms * rate)), hasM2,
        f1, f2, baseDecay, drive: trebleDisplacement(n), ms };
    });
    this.pedal = false;
    this.setParams({ ...(speaker === undefined ? {} : { speaker }), ...params });
  }
  setParams(patch = {}) {
    const prev = this.params;
    const next = { ...REED_EP_DEFAULTS, ...prev };
    for (const [key, [, value, low, high]] of Object.entries(REED_EP_PARAMS)) {
      const x = patch[key];
      if (typeof value === 'number' && Number.isFinite(x)) {
        next[key] = Math.max(low, Math.min(high, x));
        if (key === 'level') this.explicitLevel = true;
      } else if (typeof value === 'boolean' && typeof x === 'boolean') next[key] = x;
      else if (typeof value === 'string' && low.includes(x)) next[key] = x;
    }
    if (next.bark !== prev.bark || next.pickupPos !== prev.pickupPos) {
      const { bark, pickupPos } = next;
      const span = 2.0 * bark;
      this.pickupSpan = span;
      this.pickupZones = [0, 0.33, 0.67, 1.0].map(reg => {
        const center = pickup2D(pickupPos, reg);
        return Float64Array.from({ length: TABLE_LAST + 1 },
          (_, i) => pickup2D(pickupPos + span * (2 * i / TABLE_LAST - 1), reg) - center);
      });
      this.pickup = this.pickupZones[1];
      this.tableScale = TABLE_LAST / (2 * span);
      this.floor = bark * 10 ** (-90 / 20);
    }
    if (next.decay !== prev.decay || next.release !== prev.release) {
      for (const k of this.keys) {
        k.hold = 10 ** (k.baseDecay * next.decay / (20 * this.rate));
        k.release = Math.exp(-1000 / (k.ms * next.release * this.rate));
      }
      for (const bank of [this.voices, this.tails]) for (const v of bank) if (v.active)
        v.d = v.up && !this.pedal ? v.k.release : v.k.hold;
    }
    if (next.elecHP !== prev.elecHP) this.electric.configure(this.rate, next.elecHP, true);
    if (next.electrics !== prev.electrics) this.electricsNode.reset();
    if (next.speaker !== prev.speaker) { this.cabinet.reset(); this.cabinetR.reset(); }
    if (next.reverbDecay !== (prev.reverbDecay ?? REED_EP_DEFAULTS.reverbDecay))
      this.spring.setDecay(next.reverbDecay);
    this.spring.sendScale = next.level > 0 ? 1 / next.level : 1;
    const stereoChanged = next.reverbStereo !== (prev.reverbStereo ?? REED_EP_DEFAULTS.reverbStereo);
    if (stereoChanged || (!(next.reverbOn && next.reverbAmount) && prev.reverbOn && prev.reverbAmount)) {
      this.spring.stereo = next.reverbStereo;
      this.spring.reset();
      this.reverbAmount = 0;
    }
    this.params = next;
    this.tremolo.configure(next);
    this.effects.configure(next);
    this.outputEq.configure(next);
    this.outputEqR.configure(next);
    this.tubeAmp.configure(next);
    this.tubeAmpR.configure(next);
  }
  // Host-supplied spring LUT kernels ([decay030, decay050, decay085, decay100],
  // 48 kHz Float32Arrays). May arrive after construction (worklet
  // engine fetches them); the reverb is silent until they are set.
  setSpringKernels(kernels) {
    this.spring.setKernels(kernels);
  }
  setSpringStereoKernels(a, b) {
    this.spring.setStereoKernels(a, b);
  }
  // Host-supplied cabinet IR kernel (48 kHz Float32Array). May
  // arrive after construction (worklet engine fetches it); until
  // then the speaker stage is a bypass.
  setCabinetKernel(kernel) {
    this.cabinet.setKernel(kernel);
    this.cabinetR.setKernel(kernel);
  }
  // Read-only gain-reduction meter of the dbx 160 stage:
  // { current, peak } in dB (see ReedEpEffects.readGrMeter).
  readGrMeter() {
    return this.effects.readGrMeter();
  }
  retire(voice) {
    let slot = this.tails[0];
    for (const tail of this.tails) {
      if (!tail.active) { slot = tail; break; }
      if (tail.fade < slot.fade) slot = tail;
    }
    Object.assign(slot, voice);
    slot.fade = this.fadeSamples;
    voice.active = false;
  }
  event({ type, midi, velocity, id, gain, value, params }) {
    if (type === 'params') this.setParams(params);
    else if (type === 'on') {
      if (!Number.isInteger(midi) || midi < 33 || midi > 96 || !(velocity > 0)) return;
      for (const v of this.voices) if (v.active && v.midi === midi) this.retire(v);
      let slot = this.voices.find(v => !v.active);
      if (!slot) {
        slot = this.voices[0];
        for (const v of this.voices) {
          if ((v.up && !slot.up) || (v.up === slot.up && v.amp < slot.amp)) slot = v;
        }
        this.retire(slot);
      }
      const { bark, velFloor, touch } = this.params;
      const k = this.keys[midi - 33];
      const amp = bark * (velFloor + (1 - velFloor) *
        ((Math.min(127, Math.max(1, velocity)) - 1) / 126) ** touch) * k.drive;
      // MK1-derived Hertz felt-hammer contact time + Hunt-Crossley faint bell mode + Air Drag
      const velNorm = Math.max(0.08, (Math.min(127, Math.max(1, velocity)) - 1) / 126);
      const baseTcMs = 3.4 * Math.pow(2.1 / 3.4, (midi - 33) / 63);
      const onsetMs = Math.max(2.0, Math.min(5.2, baseTcMs * Math.pow(velNorm, -0.26)));
      const onsetLen = Math.max(96, Math.round(this.rate * onsetMs / 1000));
      const u2 = 2 * k.f2 * (onsetMs / 1000);
      const hcEnv = u2 <= 1 ? 1 : 1 / Math.pow(u2, 2.35);
      const amp2 = k.hasM2 ? amp * Math.min(0.0032, 0.0028 * Math.min(1, hcEnv * 14)) : 0;
      const dragK = 0.85 / this.rate;
      Object.assign(slot, { active: true, midi, id, gain, amp, x: 0, y: amp, x2: 0, y2: amp2, k, d: k.hold, dragK, up: false, fade: 0, onsetPos: 0, onsetLen });
    } else if (type === 'off') {
      for (const v of this.voices) if (v.active && v.id === id && !v.up) {
        v.up = true;
        if (!this.pedal) v.d = v.k.release;
      }
    } else if (type === 'sustain') {
      this.pedal = value >= 64;
      if (!this.pedal) for (const v of this.voices) if (v.active && v.up) v.d = v.k.release;
    } else if (type === 'panic') {
      this.pedal = false;
      for (const v of this.voices) v.active = false;
      for (const v of this.tails) v.active = false;
      this.electric.reset();
      this.electricsNode.reset();
      this.cabinet.reset();
      this.cabinetR.reset();
      this.tremolo.reset();
      this.effects.reset();
      this.outputEq.reset();
      this.outputEqR.reset();
      this.tubeAmp.reset();
      this.tubeAmpR.reset();
      this.spring.reset();
      this.reverbAmount = 0;
    }
  }
  tickVoice(v) {
    let disp = v.x + (v.x2 || 0);
    if (v.onsetPos < v.onsetLen) {
      const t = v.onsetPos / v.onsetLen;
      // Smooth raised-cosine felt contact ramp (0 -> 1)
      disp *= 0.5 - 0.5 * Math.cos(Math.PI * t);
      v.onsetPos++;
    }
    const at = Math.max(0, Math.min(TABLE_LAST, (disp + (this.pickupSpan || this.params.bark)) * this.tableScale));
    const i = Math.min(TABLE_LAST - 1, at | 0);
    const zone = Math.min(3, ((v.midi - 33) >> 4));
    const table = this.pickupZones ? this.pickupZones[zone] : this.pickup;
    const gain = !this.explicitLevel && Number.isFinite(v.gain) ? v.gain : this.params.level;
    const raw = table[i] + (at - i) * (table[i + 1] - table[i]);
    v.lastRaw = raw;
    v.lastWeight = gain === 0 ? 0 : gain / (this.params.level || gain);
    const out = raw * gain;
    const x = v.x;
    const dEff = v.up ? v.d : v.d / (1 + v.dragK * v.amp);
    v.x = (x * v.k.c + v.y * v.k.s) * dEff;
    v.y = (v.y * v.k.c - x * v.k.s) * dEff;
    if (v.y2 || v.x2) {
      const x2 = v.x2;
      v.x2 = (x2 * v.k.c2 + v.y2 * v.k.s2) * v.k.d2;
      v.y2 = (v.y2 * v.k.c2 - x2 * v.k.s2) * v.k.d2;
      if (Math.abs(v.x2) + Math.abs(v.y2) < 1e-7) { v.x2 = 0; v.y2 = 0; }
    }
    v.amp *= dEff;
    if (v.amp <= this.floor) v.active = false;
    return out;
  }
  render(out, start = 0, end = out.length, pickupOut = null) {
    const { speaker, reverbOn, reverbAmount } = this.params;
    const spring = reverbOn && reverbAmount ? this.spring : null;
    const node = this.params.electrics === 'node' ? this.electricsNode : null;
    for (let i = start; i < end; i++) {
      let sum = 0, rawSum = 0;
      for (const v of this.voices) if (v.active) {
        sum += this.tickVoice(v);
        if (node) rawSum += v.lastRaw * v.lastWeight;
      }
      for (const v of this.tails) if (v.active) {
        const fade = v.fade / this.fadeSamples;
        sum += this.tickVoice(v) * fade;
        if (node) rawSum += v.lastRaw * v.lastWeight * fade;
        if (--v.fade === 0) v.active = false;
      }
      if (pickupOut) pickupOut[i] = sum;
      const electric = node
        ? node.tick(rawSum, this.params.elecNoise, this.params.elecHum,
            this.params.level) * this.tremolo.tick()
        : this.electric.tick(sum) * this.tremolo.tick();
      let line = electric;
      if (this.effects.active) line = this.effects.tick(line);
      if (this.tubeAmp.enabled) line = this.tubeAmp.tick(line);
      const dry = speaker && !this.tubeAmp.enabled ? this.cabinet.tick(tickReedPowerAmp(line * 1.15) / 1.15) : line;
      let y;
      if (spring) {
        const step = this.reverbStep;
        this.reverbAmount += Math.max(-step, Math.min(step, reverbAmount - this.reverbAmount));
        y = tickV4BMixer(dry + this.reverbAmount * spring.tick(line));
      } else {
        y = dry;
      }
      out[i] = this.outputEq.active ? this.outputEq.tick(y) : y;
    }
  }
  // Stereo form of render(). Tremolo and the Phase 90 mod may split
  // the line before the CE-1's dry/left and wet/right jack split.
  // Cabinet and output EQ keep independent state with shared settings.
  // Spring: send the line midpoint. Return mono wet to both channels
  // by default, or one spring per channel in the optional stereo mod.
  // render() remains the mono reference.
  renderStereo(outL, outR, start = 0, end = outL.length, pickupOut = null) {
    const { speaker, reverbOn, reverbAmount } = this.params;
    const spring = reverbOn && reverbAmount ? this.spring : null;
    const node = this.params.electrics === 'node' ? this.electricsNode : null;
    const pair = this.fxPair;
    const splitTremolo = this.params.tremoloStereo !== 'off';
    for (let i = start; i < end; i++) {
      let sum = 0, rawSum = 0;
      for (const v of this.voices) if (v.active) {
        sum += this.tickVoice(v);
        if (node) rawSum += v.lastRaw * v.lastWeight;
      }
      for (const v of this.tails) if (v.active) {
        const fade = v.fade / this.fadeSamples;
        sum += this.tickVoice(v) * fade;
        if (node) rawSum += v.lastRaw * v.lastWeight * fade;
        if (--v.fade === 0) v.active = false;
      }
      if (pickupOut) pickupOut[i] = sum;
      let lineL, lineR;
      if (splitTremolo) {
        const src = node
          ? node.tick(rawSum, this.params.elecNoise, this.params.elecHum, this.params.level)
          : this.electric.tick(sum);
        this.tremolo.tickStereo(this.tremGain);
        lineL = src * this.tremGain[0];
        lineR = src * this.tremGain[1];
        if (this.effects.active) {
          this.effects.tickPair(lineL, lineR, pair);
          lineL = pair[0];
          lineR = pair[1];
        }
      } else {
        const electric = node
          ? node.tick(rawSum, this.params.elecNoise, this.params.elecHum,
              this.params.level) * this.tremolo.tick()
          : this.electric.tick(sum) * this.tremolo.tick();
        lineL = lineR = electric;
        if (this.effects.active) {
          this.effects.tickStereo(electric, pair);
          lineL = pair[0];
          lineR = pair[1];
        }
      }
      if (this.tubeAmp.enabled) {
        lineL = this.tubeAmp.tick(lineL);
        lineR = this.tubeAmpR.tick(lineR);
      }
      const dryL = speaker && !this.tubeAmp.enabled ? this.cabinet.tick(tickReedPowerAmp(lineL * 1.15) / 1.15) : lineL;
      const dryR = speaker && !this.tubeAmp.enabled ? this.cabinetR.tick(tickReedPowerAmp(lineR * 1.15) / 1.15) : lineR;
      let yL, yR;
      if (spring) {
        const step = this.reverbStep;
        this.reverbAmount += Math.max(-step, Math.min(step, reverbAmount - this.reverbAmount));
        spring.tickStereo((lineL + lineR) * 0.5, this.springPair);
        yL = tickV4BMixer(dryL + this.reverbAmount * this.springPair[0]);
        yR = tickV4BMixer(dryR + this.reverbAmount * this.springPair[1]);
      } else {
        yL = dryL;
        yR = dryR;
      }
      outL[i] = this.outputEq.active ? this.outputEq.tick(yL) : yL;
      outR[i] = this.outputEq.active ? this.outputEqR.tick(yR) : yR;
    }
  }
}
