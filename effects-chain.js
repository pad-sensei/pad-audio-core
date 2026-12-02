// ---------------------------------------------------------------------
// Effects chain: circuit models of the three units named for the
// 1970s rig — dbx 160 compressor, MXR Phase 90 (block logo), BOSS
// CE-1 chorus — plus the output EQ (MK1 panel Baxandall law).
//
// This module is engine-independent: it imports nothing and knows
// nothing about the reed EP engine. Any engine in pad-audio-core
// drives it the same way — the reed EP today, the MK1 epiano engine
// when it adopts the chain:
//
//   const effects = new ReedEpEffects(rate);   // comp -> phaser -> chorus
//   const eq = new ReedEpOutputEq(rate);       // final output stage
//   effects.configure({ phaserOn: true, ... }); // plain values, see
//   eq.configure({ eqLow: 0.5, eqHigh: 0.5 });  // REED_EP_PARAMS keys
//   y = eq.tick(effects.tick(x));               // per sample
//
// Stereo hosts call effects.tickStereo(x, pair). The mono Phase 90
// can split via an optional phase-offset mod, and the CE-1 can split
// into its two jacks. Hosts with a pre-split line call tickPair for
// independent channel processing. CE-1 stereo takes the pair mean.

// Fixed order comp -> phaser -> chorus. In the reed EP the chain is
// inserted post-tremolo and its output feeds both the cabinet and
// the spring send (pedals in front of the amp); the module itself is
// position-agnostic. Every stage defaults off, and with all stages
// off the chain is never ticked, so a host render stays
// byte-identical to a build without the chain. Sources and patent
// status: Vault, AI管理プロジェクト/PAD DAW/調査管理/
// エフェクト段_回路モデリング_P90_CE1_dbx160.md
// ---------------------------------------------------------------------

// Shared one-pole primitive (bilinear, prewarped). Also used by the
// reed EP engine (electrics / output HP), which imports it from
// here so the primitive lives in exactly one place.
class OnePole {
  constructor(rate, fc, high) {
    this.configure(rate, fc, high);
    this.reset();
  }
  configure(rate, fc, high) {
    const k = Math.tan(Math.PI * fc / rate);
    this.b = high ? 1 / (1 + k) : k / (1 + k);
    this.a = (1 - k) / (1 + k);
    this.sign = high ? -1 : 1;
  }
  tick(x) {
    const y = this.b * (x + this.sign * this.x) + this.a * this.y;
    this.x = x;
    this.y = Math.abs(y) < 1e-20 ? 0 : y;
    return this.y;
  }
  reset() { this.x = this.y = 0; }
}

export { OnePole };

// ---------------------------------------------------------------------
// x4 oversampling for the two modulation stages (internal rate
// 192 kHz at the 48 kHz host rate). Both are phase/delay processors
// whose character lives in the top octave, and at the host rate the
// discrete-time forms depart from the circuits there, in opposite
// directions (measured 2026-11-29, fxdiag/diagA2 + diagB2):
//  - CE-1: the wet path's lowpasses are bilinear/RBJ forms that dive
//    to zero at the host Nyquist, where the analog RC poles are only
//    7-23 dB down. Against the same model run at 192 kHz, the 48 kHz
//    wet measures -3.5 dB at 12 kHz, -10..-12 dB at 16 kHz and
//    -28..-38 dB at 20 kHz (frozen clock), and the swept wet loses
//    5 dB (12-16 kHz) to 9 dB (16-20 kHz) of band energy — the top
//    octave of the wet, i.e. the comb's shimmer, is missing.
//  - Phase 90: the bilinear allpass phase runs ahead of the analog
//    prototype and the R28 loop carried a one-sample delay the
//    circuit does not have; together they leave the output
//    +1.5..+4 dB too bright above 14 kHz at every sweep position
//    and the top notch shallow and displaced (-12.3 dB measured
//    against the analog -16.6 dB at fc = 3 kHz).
// Running both stages at x4 makes their filters and phase law track
// the circuits (residual < ~0.5 dB to 20 kHz); the phaser also
// solves its feedback loop without the delay (see the class
// comment). The resampler pair is a 129-tap Kaiser-windowed sinc
// (cutoff 22 kHz at the internal rate, >50 dB image/fold rejection,
// flat to 20 kHz — a first 65-tap version still cost -1.1 dB at
// 18 kHz and -5.3 dB at 20 kHz in its transition band) and adds a
// constant 32 host samples (0.67 ms) of latency inside each
// oversampled stage. The chorus's dry path is not resampled and
// stays sample-exact.
// ---------------------------------------------------------------------
const FX_OS = 4;

// Fast linearly-interpolated LUTs for hot 192 kHz / per-sample nonlinearities
// and LFO sines. Accuracy: fastTanh < 1e-7 (>130 dB SNR), fastSin < 2e-6 (>110 dB SNR).
const TANH_MAX = 6.0;
const TANH_N = 4096;
const TANH_SCALE = TANH_N / (2 * TANH_MAX);
const TANH_LUT = new Float64Array(TANH_N + 2);
for (let i = 0; i <= TANH_N + 1; i++) {
  TANH_LUT[i] = Math.tanh(-TANH_MAX + (i / TANH_N) * (2 * TANH_MAX));
}
function fastTanh(x) {
  if (x <= -TANH_MAX) return -1;
  if (x >= TANH_MAX) return 1;
  const p = (x + TANH_MAX) * TANH_SCALE;
  const i = p | 0;
  return TANH_LUT[i] + (p - i) * (TANH_LUT[i + 1] - TANH_LUT[i]);
}

const SIN_N = 2048;
const SIN_MASK = SIN_N - 1;
const SIN_SCALE = SIN_N / (2 * Math.PI);
const SIN_LUT = new Float64Array(SIN_N + 1);
for (let i = 0; i <= SIN_N; i++) {
  SIN_LUT[i] = Math.sin((i / SIN_N) * 2 * Math.PI);
}
function fastSin(rad) {
  let p = rad * SIN_SCALE;
  if (p < 0) p = (p % SIN_N) + SIN_N;
  const i = (p | 0) & SIN_MASK;
  const f = p - Math.floor(p);
  return SIN_LUT[i] + f * (SIN_LUT[i + 1] - SIN_LUT[i]);
}

// Bit-exact polyphase + power-of-2 ring-buffer implementation of the 129-tap
// Kaiser-windowed sinc x4 resampler pair (zero per-sample allocation / shift).
class FxResamplerPair {
  constructor(iRate) {
    const N = 129, half = (N - 1) / 2;
    const fc = 22000 / iRate; // cycles per internal sample
    const beta = 6.0;
    const i0 = x => {
      let s = 1, t = 1;
      for (let k = 1; k < 26; k++) { t *= (x * x) / (4 * k * k); s += t; }
      return s;
    };
    const den = i0(beta);
    this.h = new Float64Array(N);
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const m = i - half;
      const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
      const r = m / half;
      const w = i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / den;
      this.h[i] = sinc * w;
      sum += this.h[i];
    }
    const scale = FX_OS / sum; // interpolator: polyphase branches sum to 1
    for (let i = 0; i < N; i++) this.h[i] *= scale;
    this.half = half;

    // Precompute the 4 polyphase branches for pushIn
    this.polyH = new Array(FX_OS);
    this.polyLag = new Array(FX_OS);
    for (let j = 0; j < FX_OS; j++) {
      const coeffs = [], lags = [];
      for (let i = -half; i <= half; i++) {
        const d = (j + 1) - i;
        if ((d & 3) === 0) {
          coeffs.push(this.h[i + half]);
          lags.push(17 - (d >> 2));
        }
      }
      this.polyH[j] = Float64Array.from(coeffs);
      this.polyLag[j] = Int32Array.from(lags);
    }

    // Pre-scaled decimator taps (h[t] / FX_OS)
    this.hDec = new Float64Array(N);
    for (let i = 0; i < N; i++) this.hDec[i] = this.h[i] / FX_OS;

    // Power-of-2 ring buffers (zeroed on reset so k < 0 reads 0 naturally)
    this.xBuf = new Float64Array(64);  // mask 63 (max lag = 32)
    this.xPos = 0;
    this.nIn = 0;
    this._out = new Float64Array(FX_OS);

    this.wBuf = new Float64Array(256); // mask 255 (needs 129 taps)
    this.wPos = 0;
    this.mIn = 0;
    this.kOut = 0;
  }
  reset() {
    this.xBuf.fill(0); this.xPos = 0; this.nIn = 0;
    this.wBuf.fill(0); this.wPos = 0; this.mIn = 0; this.kOut = 0;
  }
  pushIn(x) {
    const xb = this.xBuf;
    const pos = this.xPos;
    xb[pos] = x;
    this.xPos = (pos + 1) & 63;
    this.nIn++;
    const out = this._out;
    for (let j = 0; j < FX_OS; j++) {
      const ph = this.polyH[j];
      const pl = this.polyLag[j];
      let s = 0;
      for (let t = 0, len = ph.length; t < len; t++) {
        s += ph[t] * xb[(pos - pl[t]) & 63];
      }
      out[j] = s;
    }
    return out;
  }
  pushOut(w) {
    const wb = this.wBuf;
    const pos = this.wPos;
    wb[pos] = w;
    this.wPos = (pos + 1) & 255;
    const m = this.mIn++;
    if (4 * this.kOut + this.half > m) return null;
    // Symmetric 129-tap FIR: hd[t] === hd[128 - t], halving multiplications to 65.
    const hd = this.hDec;
    let s = hd[64] * wb[(pos - 64) & 255];
    for (let t = 0; t < 64; t++) {
      s += hd[t] * (wb[(pos - t) & 255] + wb[(pos - 128 + t) & 255]);
    }
    this.kOut++;
    return s;
  }
}

// Phase 90 JFET variable resistance, both Shichman-Hodges regions
// (DAFx-24, Giampiccolo et al., eqs. (11)/(14)-(16), and the
// authors' reference code nJFETresistanceApprox.m). Device
// constants are their WDF fit to a measured 2N5952: Vp = -2.021 V,
// IS0 = 5.367 mA, lambda = 4e-3. With vov = Vgs - Vp:
//   |Vds| <= vov (ohmic):      R = 1 / (k*(vov - |Vds|/2)),
//                              k = 2*IS0/Vp^2
//   |Vds| >  vov (saturation): R = |Vds| / (IS0*(1 - Vgs/Vp)^2
//                              * (1 + lambda*|Vds|))
// The two regions meet at |Vds| = vov (to within lambda*vov). The
// branch voltage here is a magnitude by construction (the drain
// sits at the op-amp (+) node, the source at the +5.1 V reference),
// so |Vds| is the symmetric extension of the paper's signed
// convention. Below pinch-off (vov <= 0) the channel is cut off;
// the value is capped where the parallel 24k dominates anyway.
// The first build used the ohmic form alone: at mid-sweep with a
// hot signal it over-pinned R at the 24 kohm ceiling where the
// device in saturation conducts far more (the paper's
// signal-dependent sweep distortion, strongest at the bottom of
// the sweep).
const JFET_VP = -2.021;
const JFET_IS0 = 5.367e-3;
const JFET_LAMBDA = 4e-3;
const JFET_BETA = 2 * JFET_IS0 / JFET_VP ** 2; // 2*IS0/Vp^2
export function jfetChannelResistance(vgs, vds, vp = JFET_VP) {
  const vov = vgs - vp;
  if (vov <= 0) return 20e6; // cut off
  const a = Math.abs(vds);
  const beta = vp === JFET_VP ? JFET_BETA : 2 * JFET_IS0 / vp ** 2;
  if (a <= vov) return Math.min(20e6, Math.max(50, 1 / (beta * (vov - a / 2))));
  const isat = JFET_IS0 * (1 - vgs / vp) ** 2 * (1 + JFET_LAMBDA * a);
  return Math.min(20e6, Math.max(50, a / isat));
}

export class Phase90Phaser {
  // Allpass stages: C = 47 nF, R = 24 kohm in parallel with the
  // JFET channel, unity-gain op-amp buffers (R3 = R4 = 10 kohm).
  // Each stage is (1 - sRC)/(1 + sRC); it is integrated through its
  // physical state, the capacitor voltage Vx, with y = 2*Vx - u.
  // The state equation is C*dVx/dt = (u - Vx)/R_eff, so the voltage
  // across the R//JFET branch is (u - Vx) — in the unit the JFET
  // drain sits at the op-amp (+) node and its source at the +5.1 V
  // zener reference (ElectroSmash §5.2: VS = VZENER), and that node
  // voltage is the branch voltage. The JFET resistance is evaluated
  // from the previous sample's branch voltage (uPrev - Vx; explicit
  // evaluation, the same one-sample lag the state integration
  // already carries).
  //
  // Fix (2026-11-28): the first build passed Vx itself as Vds. Vx
  // carries the full low-frequency signal, so near pinch-off the
  // -|Vds|/2 term crushed the drive at every signal peak and the
  // channel resistance switched between ~2.5 kohm and ~24 kohm
  // within a few samples around each zero crossing of Vx — dense
  // crackle (ブツブツ) at twice the signal rate, localised to the
  // near-pinch-off part of every LFO sweep (measured: 498-1547
  // click samples in 6 s of full-scale sine; zero after the fix).
  // The notch anchors are unchanged.
  //
  // Block-logo feedback: R28 = 24 kohm from the last stage's output
  // into stage 2's (-) summing node, applied with one sample of
  // loop delay. (The script-logo original has no R28.) Input HP
  // 33 Hz (C5 into the bias network), output HP 22.6 Hz (C2 47 nF
  // into R2 150 kohm).
  //
  // Resonance fix (2026-11-29): the node equation at stage 2's (-)
  // terminal is y2 = (1 + R10/(R11||R28)) * Vx - (R10/R11) * u -
  // (R10/R28) * y4. With R10 = R11 = 10 kohm and R28 = 24 kohm the
  // non-inverting (Vx) path gain is 2 + 10/24 while R28 is
  // connected, not 2. The previous form subtracted the feedback at
  // stage 2's output and kept the factor 2: the loop denominator
  // 1 + (10/24) * A^2 still boosted the resonant peak, but the
  // notch filling and broad wet lift the node injection produces
  // were lost, so the frozen notches measured 11-19 dB deeper than
  // the circuit's and the swept mid-band gain swing was 14.1 dB
  // against the corrected form's 12.6 dB (ElectroSmash's
  // simulation of the real circuit: peak prominence +3.7 dB;
  // corrected form +3.8 dB, previous form +4.0 dB with unfilled
  // notches). Heard as the sweep's vocal resonance being stronger
  // than the unit's. The tick() term below is the node equation
  // rearranged: y2 += (10/24) * (Vx - y4).
  //
  // LFO fix (2026-11-28): the first build swung Vgs symmetrically
  // over [-2.2, 0] V — a constructed +-1.1 V about a +4.0 V bias.
  // The circuit's LFO does nothing of the kind. The DAFx-24 paper
  // validates its model with a triangle of offset 3.25 V, amplitude
  // 0.15 V, duty cycle 65%; the authors' LTspice export of the LFO
  // circuit (LFO.txt, 96001 points) reads VG = 3.10-3.40 V, rising
  // for 65% of the period and falling for 35%; Faust's vaeffects
  // mxrPhase90 (validated against ngspice of the reference
  // schematic) uses the same law and notes the corners sweep about
  // 330 Hz to 3.3 kHz. Against the +5.1 V zener source reference
  // that is Vgs in [-2.00, -1.70] V: fc sweeps 328 Hz to 3.0 kHz
  // and both notches stay inside the audible band for essentially
  // the whole cycle — the classic whoosh. The old law swept fc
  // from 141 Hz to 18.1 kHz and dwelt above 4 kHz (past the EP's
  // energy) for over half of every cycle, so the notches were
  // inaudible most of the time while the wet path's phase rotation
  // wandered over a huge range — heard as a smeared, delay-like
  // copy rather than a phaser sweep. (ElectroSmash's prose about
  // gate volts spanning "a few volts" describes the range the
  // bias trimmer must cover across JFET batches, VGS(off) being
  // specified -1.3 to -3.5 V — not the fixed AC swing of a trimmed
  // unit; the fitted device here, Vp = -2.021 V, pairs with the
  // 3.25 V centre.) The output stage is the pedal's PNP summing
  // amplifier: dry and wet through equal 150 kohm resistors into a
  // stage of measured gain -1.788 (Faust, from ngspice), inverting
  // like the unit.
  // The unit's only panel control is Rate; the model additionally
  // exposes the stage count (2/4/6, default 4 = the unit), the
  // R28 feedback (default on = block logo), and a Mix control
  // (2026-11-29: a deliberate panel addition the unit does not
  // have, kept because it is useful in practice; its default 0.5
  // is exactly the summing amplifier's equal dry/wet blend, so
  // the default sound is the circuit's).
  // Oversampling (2026-11-29): the stage runs internally at x4 the
  // host rate (see the FxResamplerPair note). At 48 kHz the bilinear
  // stages' phase runs ahead of the analog prototype in the top
  // octave and the output measured +1.5..+4 dB bright above 14 kHz
  // with the top notch shallow; at x4 the frozen responses track
  // the analog node equations to < ~0.5 dB through 20 kHz. The R28
  // loop is also solved exactly below: given the stage states, each
  // stage's output is affine in its input (y = alpha*u + beta), so
  // the loop equation from the resonance fix — y2 = (2+g)Vx - u -
  // g*yLast with Vx = (y2_pre + u)/2 — is a scalar linear equation
  // in y2 once the downstream stages are composed into yLast =
  // P*y2 + Q. The previous form applied the feedback with the last
  // stage's previous-sample output, a one-sample loop delay the
  // circuit does not have (worth up to ~3.6 dB of response error at
  // 8-14 kHz at the host rate).
  //
  // Stage mismatch (2026-11-29): until now all four stages shared
  // one C, one R and one fitted JFET, so the four stage corners
  // coincided exactly and the composite notches sat at the exact
  // harmonic positions of a single corner, evenly deep — a
  // regularity no physical unit has. The pedal's four 2N5952s are
  // unmatched commodity devices (the datasheet's VGS(off) spread
  // is -1.3 to -3.5 V across a batch) and its 47 nF capacitors are
  // period film parts. Each stage now carries a fixed, documented
  // spread: C within +/-5%, and Vp within +/-0.03 V of the fitted
  // device — small, because the four devices in one unit are
  // same-batch parts and the unit's bias trim absorbs the batch
  // offset; what remains is the relative spread, and at the sweep
  // bottom (vov ~ 0.02 V) even +/-0.03 V is plainly audible in
  // how the stages wake up one by one. (A first pass at
  // +/-0.08 V spread the bottom corners ~3x apart and smeared
  // the sweep's bottom away — beyond what a trimmed unit does.)
  // The notch frequencies and depths become slightly uneven, as
  // in a unit. The spreads are constants, not per-load randomness,
  // so renders stay reproducible.
  // Per-stage spread (see the mismatch note above): Vp offsets in
  // volts against the fitted device, C as a factor of 47 nF.
  static VP_SPREAD = [0.00, -0.03, 0.02, -0.01, 0.03, -0.02];
  static C_SPREAD = [1.00, 0.96, 1.04, 0.98, 1.02, 0.97];
  constructor(rate) {
    this.rate = rate;
    this.iRate = rate * FX_OS;
    this.rateHz = 0.5;
    this.stages = 4;
    this.feedback = true;
    this.mix = 0.5;
    this.phase = 0;
    this.hpIn = new OnePole(this.iRate, 33, true);
    this.hpOut = new OnePole(this.iRate, 22.6, true);
    this.vx = new Float64Array(6);
    this.uPrev = new Float64Array(6);
    this._alpha = new Float64Array(6);
    this._beta = new Float64Array(6);
    this._vp = Float64Array.from(Phase90Phaser.VP_SPREAD, d => JFET_VP + d);
    this._jBeta = Float64Array.from(this._vp, vp => 2 * JFET_IS0 / (vp * vp));
    this._cScale = Float64Array.from(Phase90Phaser.C_SPREAD, c => 2 * this.iRate * 47e-9 * c);
    this.rs = new FxResamplerPair(this.iRate);
  }
  reset() {
    this.phase = 0;
    this.hpIn.reset();
    this.hpOut.reset();
    this.vx.fill(0);
    this.uPrev.fill(0);
    this.rs.reset();
  }
  gateVoltage() {
    // VG = 3.25 + 0.15*tri65(phase) in gate volts, returned as Vgs
    // against the +5.1 V zener source reference: Vgs in
    // [-2.00, -1.70] V. tri65 rises -1 -> +1 over the first 65% of
    // the cycle and falls over the remaining 35% (the LFO's
    // charge/discharge asymmetry, per the LTspice export).
    const p = this.phase;
    const tri = p < 0.65 ? -1 + 2 * (p / 0.65) : 1 - 2 * ((p - 0.65) / 0.35);
    return 3.25 + 0.15 * tri - 5.1;
  }
  tickInternal(x) {
    this.phase += this.rateHz / this.iRate;
    if (this.phase >= 1) this.phase -= 1;
    const vgs = this.gateVoltage();
    let u = this.hpIn.tick(x);
    const dry = u;
    const n = this.stages;
    const g = 10 / 24;
    // Affine stage coefficients from the current states. The JFET
    // resistance keeps the established explicit evaluation (the
    // previous internal sample's branch voltage).
    const alpha = this._alpha, beta = this._beta;
    const vx = this.vx, uPrev = this.uPrev;
    const vps = this._vp, jBetas = this._jBeta, cScales = this._cScale;
    for (let k = 0; k < n; k++) {
      const vp = vps[k];
      const vov = vgs - vp;
      let rJ;
      if (vov <= 0) {
        rJ = 20e6;
      } else {
        const a = Math.abs(uPrev[k] - vx[k]);
        if (a <= vov) {
          rJ = 1 / (jBetas[k] * (vov - 0.5 * a));
        } else {
          const r = 1 - vgs / vp;
          rJ = a / (JFET_IS0 * r * r * (1 + JFET_LAMBDA * a));
        }
        if (rJ > 20e6) rJ = 20e6;
        else if (rJ < 50) rJ = 50;
      }
      const rEff = 24000 * rJ / (24000 + rJ);
      const qk = cScales[k] * rEff;
      const inv = 1 / (1 + qk);
      alpha[k] = (1 - qk) * inv;
      beta[k] = 2 * (uPrev[k] - (1 - qk) * vx[k]) * inv;
    }
    // Compose the stages after stage 2 (index 1) into yLast =
    // P*y2 + Q and solve the R28 loop equation for y2.
    let y2 = null;
    if (this.feedback && n >= 2) {
      let P = 1, Q = 0;
      for (let k = 2; k < n; k++) { Q = alpha[k] * Q + beta[k]; P = alpha[k] * P; }
      const u2in = alpha[0] * u + beta[0]; // stage 1 output = stage 2's input
      const num = (alpha[1] + g * (alpha[1] + 1) / 2) * u2in
        + beta[1] * (1 + g / 2) - g * Q;
      y2 = num / (1 + g * P);
    }
    let inp = u;
    for (let k = 0; k < n; k++) {
      const yPre = alpha[k] * inp + beta[k];
      const y = (k === 1 && y2 !== null) ? y2 : yPre;
      this.vx[k] = (yPre + inp) / 2;
      this.uPrev[k] = inp;
      inp = y;
    }
    // The output stage is the pedal's PNP summing amplifier:
    // -(dry + wet)/2 through equal resistors, times the stage's
    // measured gain of 1.788; it inverts, like the unit. The Mix
    // control scales the two feeds around that equal blend
    // (coefficients 2(1-m) and 2m, both exactly 1 at the default
    // m = 0.5, so the default output is bit-identical).
    return this.hpOut.tick(-1.788 * 0.5 * (2 * (1 - this.mix) * dry + 2 * this.mix * inp));
  }
  tick(x) {
    const subs = this.rs.pushIn(x);
    let out = 0;
    for (let j = 0; j < FX_OS; j++) {
      const v = this.rs.pushOut(this.tickInternal(subs[j]));
      if (v !== null) out = v;
    }
    return out;
  }
}

class BiquadLowpass {
  // RBJ lowpass; Q = 1/sqrt(2) gives the 2-pole Butterworth shape.
  constructor(rate, fc) {
    const w = 2 * Math.PI * fc / rate;
    const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = (1 - cos) / 2 / a0;
    this.b1 = (1 - cos) / a0;
    this.b2 = this.b0;
    this.a1 = -2 * cos / a0;
    this.a2 = (1 - alpha) / a0;
    this.reset();
  }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  tick(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2
      - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

const BBD_STAGES = 256; // MN3002: 512 stages, two-phase -> 256 stored samples
const BBD_CLOCK_LO = BBD_STAGES / 4.1e-3; // 62.4 kHz at the 4.1 ms end
const BBD_CLOCK_HI = BBD_STAGES / 1.3e-3; // 196.9 kHz at the 1.3 ms end
// CE-1 clock control, per the drawing as read by the Swell Amps
// schematic simulator: the integrator's +-10 V triangle reaches the
// clock's control line through R79 (4.7 kohm) against R78 (8.2 kohm
// from +14 V), which scales it x0.63 and centres it on 4.8 V; diode
// D05 then clamps the line at -0.5 V, flattening the short-delay
// end of every sweep (about 8% of each chorus cycle dwells at the
// minimum period). The four-transistor multivibrator itself is the
// simulator's stand-in: the clock PERIOD rises in a straight line
// with the control voltage, 5 us at -0.5 V to 16 us at about
// 10.8 V — the drawing's 5-16 us. The control voltage sets how far
// each timing node is lifted per cycle, which is what makes the
// period (not the frequency) the near-linear quantity.
const CE1_CTL_CENTER_V = 4.8;
const CE1_CTL_SWING_V = 6.3; // 0.63 x the +-10 V triangle
const CE1_CTL_CLAMP_V = -0.5; // D05
const CE1_PERIOD_MIN_US = 5; // period at the clamp voltage
const CE1_PERIOD_PER_V = 11 / 11.3; // us per volt, to 16 us at 10.8 V
// Vibrato shares the generator in the period domain: its swing is
// centred on the period midpoint of the documented clock endpoints.
const CE1_PERIOD_MID_US = (1e6 / BBD_CLOCK_HI + 1e6 / BBD_CLOCK_LO) / 2;
const CE1_PERIOD_HALF_US = (1e6 / BBD_CLOCK_LO - 1e6 / BBD_CLOCK_HI) / 2;

// CE-1 input stage and BBD saturation (2026-11-29). Until now the
// chorus was linear end to end: the signal reached the chip
// through ideal filters and the dry path was the untouched digital
// input. The unit is not built that way. Everything — dry
// included — passes the input amplifier (IC-1, a TA7136 preamp IC
// behind the level control and the high/low sensitivity switch;
// the electronic bypass keeps it in circuit), and the MN3002
// itself is a saturating device (datasheet THD 0.4% typ) whose
// input the peak-level lamp watches: the lamp lights when the
// BBD input exceeds 3 Vp-p (service notes §2-2). On a dark source
// like the reed EP, that saturation is also the only mechanism
// that puts energy ABOVE the source's own band into the wet —
// harmonics of the pre-emphasised band, swept by the comb —
// which is where the unit's sparkle on such a source comes from;
// a linear wet can only attenuate what is already there. The
// stage therefore runs in volts:
//   CE1_PREAMP_V — volts at IC-1's output per unit of the
//     dimensionless line signal, with the LEVEL control's
//     default position folded in. IC-1 itself is a gain of 48
//     (34 dB; R11 470 kohm against R12 10 kohm, the low cut near
//     34 Hz from C07 in its feedback divider) — the unit's
//     working signal level is volts, not the input's millivolts:
//     the dry leaves through a ~1/10 tap (R47/R49) and the wet
//     branch through the R13/R15 divider's 0.3125, and the
//     output stage makes both back up, so in this normalised
//     chain the tap and the makeup cancel and what the constant
//     carries is the operating point. It is calibrated once so
//     the standard pedal_chords phrase peaks at 1.5 V at the
//     chip feed, the peak-lamp point (measured with
//     ce1-calibrate.mjs); IC-1's output then peaks at 4.4 V on
//     that phrase, as the circuit's own levels imply.
//   IC-1 — a soft saturation at +/-11 V, the output swing of a
//     1458/7136-class device on the unit's +/-13/+14 V rails,
//     behind the 34 Hz feedback-divider highpass. At the
//     calibrated operating point it softens the single hottest
//     peak by just under 1 dB and ordinary peaks by much less —
//     on the dry path too, as the unit's does; there is no
//     clean dry in this unit.
//   BBD — Vs = 1.8 V in Vs*tanh(v/Vs), solved so the law passes
//     the datasheet's 0.4% THD at a 0.4 V peak sine (the nominal
//     test level's order) and reaches ~5% THD with -1.3 dB of
//     fundamental compression at the 1.5 V peak-lamp point —
//     the edge of the chip's clean range, by construction.
// Not modelled, deliberately: a compander — the service notes'
// parts list contains none (noise handling is the Q12 noise
// killer, a FET shunt that conducts when IC-1's output falls
// below 10 mV); BBD noise (the unit's S/N is 60 dB, 75 dB with
// the killer — a hiss floor, not the character at issue); and
// clock feedthrough, which the Q10 filter exists to remove.
// Checked and eliminated in the same audit (2026-11-29): the x4
// resampler pair as a dulling suspect — its loopback measures
// flat within +/-0.01 dB to 19 kHz; and the post-BBD network's
// follower-feedback ladder as an EQ suspect — a nodal analysis
// of the drawn ladder (R41/C26, R42/C28, R43/C29, R44/C27 with
// Q10 as a unity follower) is darker than the one-pole cascade
// at 2-6 kHz and brighter only above 12 kHz, where the wet is
// already 20+ dB down, and the cascade is the closer match to
// the simulator's own wet anchor (-3 dB near 4.5 kHz). The
// cascade stays.
const CE1_PREAMP_V = 15.30;
const CE1_RAIL_V = 11;
const CE1_BBD_VS = 1.8;
const ce1Ic1Saturate = v => CE1_RAIL_V * fastTanh(v / CE1_RAIL_V);
const ce1BbdSaturate = v => CE1_BBD_VS * fastTanh(v / CE1_BBD_VS);

class Ce1PreEmphasis {
  // The CE-1's pre-BBD shelf: R13 (22 kohm) with C08 (6.8 nF)
  // across it, over R15 (10 kohm). Exact network gain is
  // 0.3125*(1 + s/wz)/(1 + s/wp) with the zero at
  // 1/(2*pi*R13*C08) = 1064 Hz and the pole at
  // 1/(2*pi*(R13||R15)*C08) = 3405 Hz, written as
  // 0.3125*(A - (A - 1)/(1 + s/wp)) with A = wp/wz =
  // (R13 + R15)/R15 = 3.2, so it reuses the shared one-pole
  // primitive for the pole. The 0.3125 is kept, not normalised
  // away: it is the wet branch's share of IC-1's output in the
  // circuit's own level structure (see the CE1_PREAMP_V note),
  // and the wet return divides it back out.
  constructor(rate) { this.lp = new OnePole(rate, 3405, false); }
  reset() { this.lp.reset(); }
  tick(x) { return 0.3125 * (3.2 * x - 2.2 * this.lp.tick(x)); }
}

export class Ce1Chorus {
  // BOSS CE-1 (Roland service notes, Dec 1976): MN3002 clocked at
  // 60-200 kHz, i.e. 1.3-4.1 ms of delay. Chorus: triangle LFO, and
  // the Intensity knob is rate only (0.42-3.0 Hz; the service
  // notes' 2.4 s slowest period is the bottom end) — the clock
  // swing is fixed at the full range. Vibrato: sine LFO (period
  // 325-90 ms = 3.1-11.1 Hz per the service notes), Depth scales
  // the clock swing, and the output is the wet signal alone.
  // Clock law (revised 2026-11-28): the control path is modelled
  // as drawn — R79/R78 scaling, the D05 clamp, and the stand-in
  // multivibrator whose PERIOD is linear in the control voltage
  // (see the CE1_CTL_* constants). The first build instead swung
  // the clock FREQUENCY linearly between the endpoints, a
  // construction with no circuit source: with delay = 256/f the
  // delay slope grows as 1/f^2, so the wet signal's pitch
  // deviation bunched into bursts at the long-delay end —
  // measured +-28 cents peak at the default Intensity (0.92 Hz)
  // and +-83 cents at 3 Hz, against +-13 / +-35 cents for the
  // drawn control path — and the delay dwelt at the short end
  // (cycle mean 2.19 ms against a 2.70 ms midpoint). That is the
  // "too thick, pitch falls apart" the listening check reported.
  // The panel's Chorus Depth scales the LFO feed around the
  // control centre (1 = the unit's fixed full swing); it is a
  // panel construction in the same style as the phaser's stage
  // count, not a control the unit has. The vibrato centre/depth
  // law remains a construction from the documented clock
  // endpoints, now in the period domain; the service notes
  // publish no vibrato delay range, and the simulator anchors
  // vibrato Depth 0 near 1.5 ms instead — a documented divergence,
  // left as built.
  // Wet path, per the drawing (part values and behaviour as read
  // by the Swell Amps circuit simulator): a pre-emphasis shelf
  // before the chip — R13 (22 kohm) with C08 (6.8 nF) across it
  // over R15 (10 kohm), zero at 1064 Hz, pole at 3405 Hz, +10.1 dB
  // at the top — then the pre-BBD lowpass network (R14/C12/R16/
  // C11, documented rolloff above ~8 kHz; also the clock
  // anti-alias filter), modelled as a 2-pole Butterworth at 8 kHz.
  // After the chip, a second lowpass undoes the lift: R41 (22
  // kohm) with C26 (4.7 nF) starts the cut at ~1.5 kHz and the
  // Q10 follower sections (R42/C28, R43/C29, R44/C27) finish it —
  // the wet side is down 3 dB near 4.5 kHz in the simulator. It is
  // modelled as one one-pole section per documented R/C pair (the
  // follower-feedback topology is approximated). The net wet has
  // the unit's presence: roughly +2 dB at 2-3 kHz, -3 dB near
  // 5 kHz. The first build had a plain 8 kHz Butterworth on both
  // sides and no shelf — a monotonically dark wet that does not
  // sound like the unit. The BBD core follows Holters &
  // Parker (DAFx-18, 2018): samples enter a 256-cell FIFO at clock
  // ticks — the pre-filtered signal linearly interpolated at tick
  // instants, the filters doubling as the resampling interpolators
  // — and leave after exactly 256 ticks, held between ticks. The
  // chip's -6 dB insertion loss (Roland drawing: 4 Vpp in, 2 Vpp
  // out) is made up in the CE-1's output stage, so the wet gain is
  // unity at low frequencies and the chorus mix is dry + wet at
  // equal level. Not modelled: the Q12 noise killer. The stereo
  // second output is modelled as the unit's two-jack split (see
  // tickStereo below); the tick() above remains the mono jack
  // with the stereo jack empty, i.e. the mix itself.
  // Oversampling (2026-11-29): the wet chain — shelf, pre-filter,
  // BBD, post network — runs internally at x4 the host rate (see
  // the FxResamplerPair note). At 48 kHz the bilinear/RBJ lowpasses
  // dive to zero at the host Nyquist where the circuit's RC poles
  // are only part-way down, and the frozen-clock wet measured
  // -3.5 dB at 12 kHz to -31 dB at 20 kHz against the same model at
  // 192 kHz; the FIFO's 256 ticks and the clock law are unchanged,
  // so the delay law and the pitch trajectory are the chip's own.
  // The chorus's dry path is added at the host rate, unresampled.
  // The resampler pair adds a constant 32 host samples (0.67 ms)
  // to the wet path only.
  // Input stage (2026-11-29): the chain runs in volts through
  // the IC-1 model and the BBD saturation law, in the circuit's
  // own level structure (see the CE1_PREAMP_V note above), and
  // the dry path passes the same input amplifier at the host
  // rate — in the unit there is no clean dry: the split happens
  // after the preamp, at a node running at several volts.
  constructor(rate) {
    this.rate = rate;
    this.iRate = rate * FX_OS;
    this.mode = 'chorus';
    this.intensity = 0.4;
    this.depth = 1;
    this.mix = 0.5;
    this.stereo = false;
    this.dw = new Float64Array(2); // scratch: [dry, wet] components
    this.vibRateHz = 5.5;
    this.vibDepth = 0.5;
    this.shelf = new Ce1PreEmphasis(this.iRate);
    this.pre = new BiquadLowpass(this.iRate, 8000);
    // Post-BBD lowpass network, one one-pole per documented R/C
    // pair, in signal order: R41/C26, R42/C28, R43/C29, R44/C27.
    this.post = [1539.5, 23405, 10610.3, 22574]
      .map(fc => new OnePole(this.iRate, fc, false));
    this.fifo = new Float32Array(BBD_STAGES);
    this.write = 0;
    this.held = 0;
    this.clockPhase = 0;
    this.lfoPhase = 0;
    this.prePrev = 0;
    this.preampHp = new OnePole(this.iRate, 34, true);
    this.preampHpDry = new OnePole(rate, 34, true);
    this.rs = new FxResamplerPair(this.iRate);
  }
  reset() {
    this.shelf.reset();
    this.pre.reset();
    this.preampHp.reset();
    this.preampHpDry.reset();
    for (const p of this.post) p.reset();
    this.fifo.fill(0);
    this.write = 0;
    this.held = 0;
    this.clockPhase = 0;
    this.lfoPhase = 0;
    this.prePrev = 0;
    this.rs.reset();
  }
  clockHz() {
    if (this.mode === 'vibrato') {
      const periodUs = CE1_PERIOD_MID_US
        + this.vibDepth * CE1_PERIOD_HALF_US * fastSin(2 * Math.PI * this.lfoPhase);
      return 1e6 / periodUs;
    }
    const p = this.lfoPhase;
    const tri = p < 0.5 ? -1 + 4 * p : 3 - 4 * p;
    let vc = CE1_CTL_CENTER_V + this.depth * CE1_CTL_SWING_V * tri;
    if (vc < CE1_CTL_CLAMP_V) vc = CE1_CTL_CLAMP_V; // D05
    return 1e6 / (CE1_PERIOD_MIN_US + (vc - CE1_CTL_CLAMP_V) * CE1_PERIOD_PER_V);
  }
  tickWetInternal(x) {
    let rateHz;
    if (this.mode === 'vibrato') {
      rateHz = this.vibRateHz;
    } else {
      if (this._cachedInt !== this.intensity) {
        this._cachedInt = this.intensity;
        this._cachedRateHz = 0.42 * (3.0 / 0.42) ** this.intensity;
      }
      rateHz = this._cachedRateHz;
    }
    this.lfoPhase += rateHz / this.iRate;
    if (this.lfoPhase >= 1) this.lfoPhase -= 1;
    const fClk = this.clockHz();
    const vPre = ce1Ic1Saturate(this.preampHp.tick(x * CE1_PREAMP_V));
    const preOut = this.pre.tick(this.shelf.tick(vPre));
    const step = fClk / this.iRate;
    const prevPhase = this.clockPhase;
    this.clockPhase += step;
    const ticks = this.clockPhase | 0;
    for (let j = 0; j < ticks; j++) {
      let frac = (j + 1 - prevPhase) / step;
      if (frac < 0) frac = 0; else if (frac > 1) frac = 1;
      const v = this.prePrev + (preOut - this.prePrev) * frac;
      this.held = this.fifo[this.write];
      this.fifo[this.write] = ce1BbdSaturate(v);
      this.write = (this.write + 1) & 255;
    }
    this.clockPhase -= ticks;
    this.prePrev = preOut;
    let wet = this.held;
    const post = this.post;
    for (let i = 0, len = post.length; i < len; i++) wet = post[i].tick(wet);
    return wet / (CE1_PREAMP_V * 0.3125);
  }
  // One sample, split into the unit's two output components:
  // dw[0] = the dry component, dw[1] = the wet component, each at
  // the level it carries in the mono mix (before the Mix scaling).
  // The dry is computed only in chorus mode, exactly as the mono
  // tick always has: in vibrato the dry path is not ticked, so
  // its filter state does not advance.
  tickDryWet(x) {
    const subs = this.rs.pushIn(x);
    let wet = 0;
    for (let j = 0; j < FX_OS; j++) {
      const v = this.rs.pushOut(this.tickWetInternal(subs[j]));
      if (v !== null) wet = v;
    }
    this.dw[1] = wet;
    if (this.mode !== 'vibrato') {
      this.dw[0] = ce1Ic1Saturate(this.preampHpDry.tick(x * CE1_PREAMP_V)) / CE1_PREAMP_V;
    }
    return this.dw;
  }
  tick(x) {
    const dw = this.tickDryWet(x);
    // Chorus output: dry + wet at equal level (the unit's fixed
    // blend). The Mix control (2026-11-29: a deliberate panel
    // addition the unit does not have, like Chorus Depth) scales
    // the two around that blend -- coefficients 2(1-m) and 2m,
    // both exactly 1 at the default m = 0.5, so the default
    // output is bit-identical. Vibrato is wet-only by definition
    // and ignores Mix. The dry passes the input amplifier first
    // (see the input-stage note): at ordinary levels it comes
    // back unchanged to ~0.02 dB.
    if (this.mode === 'vibrato') return dw[1];
    return 2 * (1 - this.mix) * dw[0] + 2 * this.mix * dw[1];
  }
  // Stereo output (2026-11-29): the unit's own two-jack
  // arrangement, as drawn (Roland service notes, circuit diagram;
  // part values as read by the Swell Amps schematic simulator;
  // the same split is documented for Universal Audio's licensed
  // CE-1 model as its "classic mode (L=direct, R=delay)"). The
  // DRY signal -- IC-1's output through the R47/R49 ~1/10 tap,
  // R52 and R91, against the R51 load -- feeds the MONO jack.
  // The WET signal -- C30, R48, R90 and the Q13 effect switch,
  // against the R54 load, through R92 -- feeds the STEREO jack.
  // The stereo jack's switch contact joins the wet to the mono
  // jack when nothing is plugged into it, and that joining IS
  // the mono mix above (R91 and R92 mix the two equally at the
  // jack). So with both jacks in use the mono jack carries the
  // dry alone and the stereo jack the wet alone; the spread is
  // the dry in one amplifier and the modulated copy in the
  // other, the JC-120 arrangement this circuit came from. The
  // CE-1 has no inverted-wet second output -- the dry +/- wet
  // pair belongs to later Boss stereo choruses, not to this
  // unit. Here out[0] is the mono jack and out[1] the stereo
  // jack, each component at the level it carries in the mono
  // mix, the panel Mix scaling the two sides around that (both
  // unity at the default). Vibrato keeps its established law
  // (wet only) on both jacks: its direct cut is upstream of the
  // split, so there is no dry component to separate.
  tickStereo(x, out) {
    if (this.stereo && this.mode === 'chorus') {
      const dw = this.tickDryWet(x);
      out[0] = 2 * (1 - this.mix) * dw[0];
      out[1] = 2 * this.mix * dw[1];
      return;
    }
    const y = this.tick(x);
    out[0] = y;
    out[1] = y;
  }
}

export class Dbx160Compressor {
  // dbx 160 (original): feedforward Blackmer VCA under the
  // true-RMS detector of US3681618. Figures from the 160/161
  // manual: hard knee only (OverEasy belongs to later models),
  // ratio 1:1 to 120:1 (panel top; effectively infinity),
  // threshold 10 mV-3 V, attack to 63% in 15/5/3 ms for
  // +10/+20/+30 dB steps, release 120 dB/s linear in dB. The
  // attack law tau(step) = 1.67 ms + 1333/step^2 ms passes exactly
  // through the three documented points; the step is the
  // gain-reduction error at the onset of an attack, held for that
  // attack (the largest error seen since the last release). A 4 ms
  // power-domain averager in front of the gain computer plays the
  // detector's timing-capacitor role. Threshold is in dB against
  // the prototype's full scale (0 dB = amplitude 1.0); the panel's
  // volt range has no meaning for the dimensionless line signal.
  // Not modelled: VCA distortion (manual: 2nd harmonic 0.075% at
  // infinite ratio — below this prototype's noise concerns).
  constructor(rate) {
    this.rate = rate;
    this.thresholdDb = -18;
    this.ratio = 4;
    this.outputGainDb = 0;
    this.msCoef = 1 - Math.exp(-1 / (rate * 0.004));
    this.reset();
  }
  reset() {
    this.ms = 0;
    this.grDb = 0;
    this.grPeakDb = 0;
    this.attackStepDb = 0;
  }
  tick(x) {
    this.ms += this.msCoef * (x * x - this.ms);
    const levelDb = 10 * Math.log10(Math.max(this.ms, 1e-12));
    const over = levelDb - this.thresholdDb;
    const target = over > 0 ? over * (1 - 1 / this.ratio) : 0;
    if (target > this.grDb) {
      const err = target - this.grDb;
      if (err > this.attackStepDb) this.attackStepDb = err;
      const tauMs = 1.67 + 1333 / (this.attackStepDb * this.attackStepDb);
      this.grDb += err * (1 - Math.exp(-1000 / (this.rate * tauMs)));
    } else {
      this.grDb = Math.max(target, this.grDb - 120 / this.rate);
      if (target <= 0) this.attackStepDb = 0;
    }
    // GR meter readout state (display only; never feeds the audio
    // path): the peak gain reduction since the host last read it.
    if (this.grDb > this.grPeakDb) this.grPeakDb = this.grDb;
    return x * 10 ** ((this.outputGainDb - this.grDb) / 20);
  }
}

// v20 circuit reductions. Component provenance and unmeasured fits are in
// the Vault note ウーリー試作_オートフィルターとテープエコー.
const rcHz = (r, c) => 1 / (2 * Math.PI * r * c);
export class Mf101Detector {
  constructor(rate) { this.rate = rate; this.reset(); }
  configure(smooth) {
    const c = 47e-9 + (smooth ? 220e-9 : 0); // C36 + switched C39
    // U9B/D7 charges the cap; R42/R41/D3 are the discharge path,
    // not the attack resistor. 10k is an effective source/charge fit.
    this.attack = -Math.expm1(-1 / (this.rate * 10e3 * c));
    this.tail = -Math.expm1(-1 / (this.rate * 2670e3 * c));
    this.bleed = -Math.expm1(-1 / (this.rate * 470e3 * c));
  }
  reset() { this.value = 0; }
  tick(x) {
    const target = Math.abs(x);
    if (target > this.value) this.value += this.attack * (target - this.value);
    else {
      // Piecewise-linear D3, 0.62 V/(4 V per normalized envelope).
      const threshold = .62 / 4 * 2670 / 2200;
      const tail = Math.min(this.value, threshold);
      const drop = tail * this.tail + (this.value - tail) * this.bleed;
      this.value = Math.max(target, this.value - drop);
    }
    return this.value;
  }
}
class Mf101Ladder {
  constructor(rate) { this.rate = rate; this.z = new Float64Array(4); }
  reset() { this.z.fill(0); }
  tick(x, poleHz, feedback) {
    // C41-44 differential capacitor current balance, gm/C = It/(4 Vt C).
    // Bias current is set by the panel/CV; z and x are in units of 2 Vt.
    const a = 2 * Math.PI * poleHz / (4 * this.rate), z = this.z;
    for (let sub = 0; sub < 4; sub++) {
      const t0 = fastTanh(z[0]), t1 = fastTanh(z[1]), t2 = fastTanh(z[2]), t3 = fastTanh(z[3]);
      const m0 = fastTanh(z[0] + .5 * a * (fastTanh(x - feedback * z[3]) - t0));
      const m1 = fastTanh(z[1] + .5 * a * (t0 - t1));
      const m2 = fastTanh(z[2] + .5 * a * (t1 - t2));
      const p3 = z[3] + .5 * a * (t2 - t3), m3 = fastTanh(p3);
      z[0] += a * (fastTanh(x - feedback * p3) - m0);
      z[1] += a * (m0 - m1); z[2] += a * (m1 - m2); z[3] += a * (m2 - m3);
    }
    return z[3];
  }
}
// GCB95 R4/R9/L1/C5/R5 and V847 R6/R5/T1/C4/R11. AC-reduced Q1
// common-emitter/Q2 follower loop: the follower drives the far end of C
// opposite the tank voltage (Miller multiplication). Wiper window, r_e
// and reflected damping include the unspecified mechanical/operating point.
// The V847 emitter resistor is 510 ohm in the ElectroSmash teardown of
// the reissue (470 ohm is the Clyde-era value the clones keep); the
// GCB-95 stays at 390 ohm. The inductor is not ideal: its DC resistance
// (ElectroSmash: 10-100 ohm, typ 15 ohm on these modern units; Keen gives
// 40-75 ohm describes vintage inductors) enters as the parallel loss
// L/(C*Rdc) at resonance.
const WAH_L = 0.5;       // 500 mH inductor
const WAH_DCR = 15;
export function wahTank(model, travel, resonance) {
  const u = Math.max(0, Math.min(1, 1 - travel));
  const re = model === 'vox' ? 510 : 390;
  const av = 22000 / (re + 52);
  // 100k Hot Potz ICAR taper compensating for 1/sqrt(1 + av*wiper) Miller law
  const wiper = 0.0036 + 0.82 * ((1 - u) ** 2.15);
  const cf = model === 'vox' ? 8.6e-9 : 10e-9;
  const cEff = cf * (1 + av * wiper);
  const f = 1 / (2 * Math.PI * Math.sqrt(WAH_L * cEff));
  const rq = 22000 + 82000 * resonance;
  const rLoad = re * (18 + 38 * resonance);
  const rTank = 1 / (1 / rq + 1 / rLoad + (cEff * WAH_DCR) / WAH_L);
  const qRaw = rTank * Math.sqrt(cEff / WAH_L);
  const q = Math.max(4.6 * (0.5 + 0.5 * resonance), Math.min(8.5, qRaw * 1.25));
  return { f, q, u };
}
class WahTank {
  constructor(rate = 48000) {
    this.hf = new OnePole(rate, 7200, false);
    this.reset();
  }
  reset() { this.ic1 = this.ic2 = 0; this.hf.reset(); }
  tick(x, g, q, u = 0.5) {
    const k = 1 / q, a = 1 / (1 + g * (g + k));
    const v1 = a * (this.ic1 + g * (x - this.ic2)), v2 = this.ic2 + g * v1;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    const bp = k * v1;
    const hp = x - bp - v2;
    const makeup = 2.9 * (1 + 2.9 * (u ** 1.45));
    const hpMix = (0.42 + 0.24 * u) / q;
    const y = -(bp * makeup + hp * hpMix * makeup);
    return this.hf.tick(y);
  }
}
export class ReedAutoFilter {
  constructor(rate) {
    this.rate = rate;
    this.detector = new Mf101Detector(rate);
    this.l = new Mf101Ladder(rate); this.r = new Mf101Ladder(rate);
    this.wl = new WahTank(rate); this.wr = new WahTank(rate);
  }
  reset() { this.detector.reset(); this.l.reset(); this.r.reset(); this.wl.reset(); this.wr.reset(); }
  configure(p) {
    if (this.model !== p.autoModel) this.reset();
    this.model = p.autoModel;
    this.detector.configure(p.autoSmooth);
    this.base = p.autoCutoff; this.amount = p.autoAmount;
    this.res = p.autoResonance; this.sensitivity = 10 ** (2 * p.autoSensitivity - 0.1);
    // P2 is audio taper; 10% nominal resistance at mid travel.
    const driveGain = 1 + 50000 * p.autoDrive ** (Math.log(.1) / Math.log(.5)) / 1500;
    this.drive = driveGain * .18;
    this.detDrive = this.model === 'moog' ? driveGain / 2 : 1;
    this.feedback = 4.6 * this.res ** .63;
    this.mix = p.autoMix;
  }
  update(detectorInput) {
    const env = Math.min(1, this.detector.tick(detectorInput * this.sensitivity * this.detDrive));
    if (this.model === 'moog') {
      // MF-101's Cutoff is the resonant frequency; four open-loop poles
      // give -3 dB at 0.435*fp when resonance is down.
      this.f = Math.min(this.rate * .26, this.base * 2 ** (5 * this.amount * env));
    } else {
      const travel = Math.min(1, Math.max(0, 1 - Math.log(this.base / 180) / Math.log(2200 / 180) - this.amount * env));
      const { f, q, u } = wahTank(this.model, travel, this.res);
      this.g = Math.tan(Math.PI * f / this.rate); this.q = q; this.u = u;
    }
  }
  channel(x, right) {
    if (!this.mix) return x;
    if (this.model === 'moog') {
      const y = (right ? this.r : this.l).tick(x * this.drive, this.f, this.feedback);
      return x + this.mix * (y / this.drive - x);
    }
    const y = (right ? this.wr : this.wl).tick(x, this.g, this.q, this.u);
    return x + this.mix * (y - x);
  }
}

// Roland OP-14B mode selector. Position 12 is dry, since the spring
// branch isn't in this module. Positions 5–11 keep their echo contacts.
export const RE201_TAPS = Object.freeze([1, 2, 4, 6, 1, 2, 4, 3, 6, 5, 7, 0]);
export const RE201_HEAD_M = .026; // inferred pitch, not dimensioned in Fig. 6
export const re201Speed = knob => .12 + .28 * knob; // service notes p.18
const TAPE_WOW = [0.65, .00135], TAPE_FLUTTER = [12.7, .00042]; // unweighted construction fit
export function re201SpeedError(t) {
  return TAPE_WOW[1] * Math.sin(2 * Math.PI * TAPE_WOW[0] * t) +
    TAPE_FLUTTER[1] * Math.sin(2 * Math.PI * TAPE_FLUTTER[0] * t);
}
// Symmetric biased magnetisation loop averaged over the ultrasonic bias.
// H/Hs = input/knee; low-level gain is normalised independently.
const re201MagGain = .25 / (2 * (1 - Math.tanh(.38) ** 2));
export function re201Magnetise(x) {
  const b = .38, k = .25, u = x / k;
  return re201MagGain * (fastTanh(u + b) + fastTanh(u - b));
}
export class RolandTapeEcho {
  constructor(rate) {
    this.rate = rate;
    this.recBias = new FxResamplerPair(rate * FX_OS);
    this.recCoupling = new OnePole(rate, rcHz(27000 + 1000, 1e-6), true); // R35/R36/C31
    const q3Loop = (27000 + 1000) * (1 + 15); // Q3 midband gain, reduced
    this.recEQ = new OnePole(rate * FX_OS, rcHz(1e6 * q3Loop / (1e6 + q3Loop), 100e-12), false); // R38/C32
    this.recEmphasis = new OnePole(rate * FX_OS, rcHz(1000 * 180 / 1180, 68e-9), false); // Q4 R47/C35
    this.recEmphasisGain = 1180 / 180; // 180 Ω effective r_e plus reflected driver
    this.pbCoupling = new OnePole(rate, rcHz(82000 * 56000 / 138000, 1e-6), true); // C51,R61||R62
    // Motor ballistics measured on a real unit (Downing & Terjesen,
    // Rochester 2016): tape speed approaches its target with tau
    // 1.07 s when speeding up (delay time decreasing) and 1.89 s
    // when slowing down (delay time increasing).
    this.motorKUp = -Math.expm1(-1 / (1.07 * rate));
    this.motorKDown = -Math.expm1(-1 / (1.89 * rate));
    this.wStep = 2 * Math.PI * TAPE_WOW[0] / rate;
    this.fStep = 2 * Math.PI * TAPE_FLUTTER[0] / rate;
    this.pbLoss = this.pbLoss2 = this.sideLoss = this.sideLoss2 = 0;
    this.lossScale = 2 * Math.PI * 3600 / (.26 * rate); // effective magnetic gap fit
    this.lossK = 0;
    this.toneL = new ReedEpOutputEq(rate); this.toneR = new ReedEpOutputEq(rate);
    // Uniform spatial grid, as dense as the audio grid at minimum speed.
    this.cellsPerM = rate / .118;
    this.headCells = RE201_HEAD_M * this.cellsPerM;
    this.tape = null;
    this.enabled = false;
    this.modulation = true;
    this.reset();
  }
  reset() {
    this.tape?.fill(0);
    this.pos = this.last = this.sideIn = 0;
    this.phaseW = this.phaseF = 0;
    this.speed = this.targetSpeed ?? .26;
    this.recCoupling.reset(); this.recEQ.reset(); this.recEmphasis.reset(); this.recBias.reset();
    this.pbCoupling.reset();
    this.pbLoss = this.pbLoss2 = this.sideLoss = this.sideLoss2 = 0;
    this.toneL.reset(); this.toneR.reset();
  }
  configure(p) {
    const nextMask = RE201_TAPS[Number(p.echoMode) - 1];
    if (p.echoOn && !this.tape)
      this.tape = new Float32Array(Math.ceil(3 * this.headCells) + 32);
    this.targetSpeed = re201Speed(p.echoRate);
    if (this.enabled !== p.echoOn || Boolean(this.mask) !== Boolean(nextMask)) this.reset();
    this.enabled = p.echoOn; this.mask = nextMask;
    // VR5/VR12 interaction is reduced to a calibrated curve. At the
    // midpoint even the three-head gain sum is below unity; near the
    // top it can sustain, as the service/operation notes describe.
    this.fb = 1.22 * p.echoIntensity ** 2.6;
    this.volume = p.echoVolume * 10 ** (3 / 20); // service p.16–17 relative levels
    this.stereo = p.echoStereo;
    const lowDb = (p.echoBass - .5) * 21, highDb = (p.echoTreble - .5) * 21;
    for (const tone of [this.toneL, this.toneR]) {
      if (tone.lowDb !== lowDb) {
        tone.lowDb = lowDb;
        tone.low = shelfCoeffs(false, rcHz(10000, 39e-9 + 39e-9), lowDb, this.rate);
      }
      if (tone.highDb !== highDb) {
        tone.highDb = highDb;
        tone.high = shelfCoeffs(true, rcHz(10000 + 4700, 3.9e-9), highDb, this.rate);
      }
    }
  }
  head(h) {
    let p = this.pos - h * this.headCells;
    if (p < 0) p += this.tape.length;
    const i = Math.floor(p), f = p - i;
    const a = this.tape[i], b = this.tape[(i + 1) % this.tape.length];
    return a + f * (b - a);
  }
  process(x) {
    // One common playback amplifier, and a feedback take-off before the
    // Echo Volume or tone stack. Stereo panning only splits that wet output.
    const a = this.mask & 1 ? this.head(1) : 0;
    const b = this.mask & 2 ? this.head(2) : 0;
    const c = this.mask & 4 ? this.head(3) : 0;
    this.sideIn = a - c - .6 * b;
    const sum = a + b + c;
    const pole = this.lossScale * this.speed;
    this.lossK = pole / (1 + pole); // backward Euler, loss follows wavelength v/f
    this.pbLoss += this.lossK * (sum - this.pbLoss);
    this.pbLoss2 += this.lossK * (this.pbLoss - this.pbLoss2);
    const playback = this.pbCoupling.tick(this.pbLoss2);
    // The common transistor playback amp runs out of swing if several
    // loud heads sum at once. This normalized rail is a construction
    // value, not a fit to OP-14B clipping measurements.
    const wet = .50 * fastTanh(playback / .50);
    const inSignal = this.recCoupling.tick(x + this.fb * wet);
    const input = this.recBias.pushIn(inSignal);
    let magnet = 0;
    for (let i = 0; i < FX_OS; i++) {
      const q3 = this.recEQ.tick(input[i]), slow = this.recEmphasis.tick(q3);
      magnet = this.recBias.pushOut(re201Magnetise(slow + this.recEmphasisGain * (q3 - slow))) ?? magnet;
    }
    this.speed += (this.targetSpeed - this.speed) *
      (this.targetSpeed < this.speed ? this.motorKDown : this.motorKUp);
    const err = this.modulation
      ? TAPE_WOW[1] * fastSin(this.phaseW) + TAPE_FLUTTER[1] * fastSin(this.phaseF) : 0;
    this.phaseW += this.wStep; this.phaseF += this.fStep;
    if (this.phaseW >= 2 * Math.PI) this.phaseW -= 2 * Math.PI;
    if (this.phaseF >= 2 * Math.PI) this.phaseF -= 2 * Math.PI;
    const step = this.speed * (1 + err) * this.cellsPerM / this.rate;
    const p0 = this.pos, end = p0 + step, n = this.tape.length;
    for (let i = Math.floor(p0) + 1; i <= end; i++)
      this.tape[i % n] = this.last + (magnet - this.last) * (i - p0) / step;
    this.pos = end >= n ? end - n : end;
    this.last = magnet;
    return wet;
  }
  mono(x) { return this.mask ? x + this.volume * this.toneL.tick(this.process(x)) : x; }
  pair(out) {
    if (!this.mask) return;
    const x = .5 * (out[0] + out[1]);
    const wet = this.process(x);
    // Stereo mod: same heads/timing, M/S wet with separate early-vs-late
    // head signal. Mono fold-down is unchanged; dry image is untouched.
    this.sideLoss += this.lossK * (this.sideIn - this.sideLoss);
    this.sideLoss2 += this.lossK * (this.sideLoss - this.sideLoss2);
    const side = this.stereo ? .55 * this.sideLoss2 : 0;
    out[0] += this.volume * this.toneL.tick(wet + side);
    out[1] += this.volume * this.toneR.tick(wet - side);
  }
}

export class ReedEpEffects {
  constructor(rate) {
    this.auto = new ReedAutoFilter(rate);
    this.echo = new RolandTapeEcho(rate);
    this.autoOn = this.echoOn = false;
    this.comp = new Dbx160Compressor(rate);
    this.compR = new Dbx160Compressor(rate);
    this.phaser = new Phase90Phaser(rate);
    this.phaserR = new Phase90Phaser(rate);
    this.chorus = new Ce1Chorus(rate);
    this.chorusR = new Ce1Chorus(rate);
    this.phaserOffset = 0;
    this.compOn = this.phaserOn = this.chorusOn = false;
  }
  get active() { return this.autoOn || this.compOn || this.phaserOn || this.chorusOn || this.echoOn; }
  configure(p) {
    if ('autoOn' in p) {
      if (this.autoOn !== p.autoOn) this.auto.reset();
      this.autoOn = p.autoOn; this.auto.configure(p);
    }
    if ('echoOn' in p) { this.echoOn = p.echoOn; this.echo.configure(p); }
    if ('compOn' in p) this.compOn = !!p.compOn;
    if ('compThr' in p) this.comp.thresholdDb = this.compR.thresholdDb = p.compThr;
    if ('compRatio' in p) this.comp.ratio = this.compR.ratio = p.compRatio;
    if ('compGain' in p) this.comp.outputGainDb = this.compR.outputGainDb = p.compGain;
    if ('phaserOn' in p) this.phaserOn = !!p.phaserOn;
    if ('phaserRate' in p) this.phaser.rateHz = this.phaserR.rateHz = p.phaserRate;
    if ('phaserStages' in p) {
      const n = Number(p.phaserStages);
      if (n === 2 || n === 4 || n === 6) this.phaser.stages = this.phaserR.stages = n;
    }
    if ('phaserR28' in p) this.phaser.feedback = this.phaserR.feedback = !!p.phaserR28;
    if ('phaserStereo' in p)
      this.phaserOffset = p.phaserStereo === '90' ? 0.25 : p.phaserStereo === '180' ? 0.5 : 0;
    if ('phaserMix' in p) this.phaser.mix = this.phaserR.mix = p.phaserMix;
    if ('chorusOn' in p) this.chorusOn = !!p.chorusOn;
    if ('chorusMode' in p) this.chorus.mode = this.chorusR.mode = p.chorusMode;
    if ('chorusInt' in p) this.chorus.intensity = this.chorusR.intensity = p.chorusInt;
    if ('chorusDepth' in p) this.chorus.depth = this.chorusR.depth = p.chorusDepth;
    if ('chorusMix' in p) this.chorus.mix = this.chorusR.mix = p.chorusMix;
    if ('chorusStereo' in p) this.chorus.stereo = this.chorusR.stereo = !!p.chorusStereo;
    if ('vibRate' in p) this.chorus.vibRateHz = this.chorusR.vibRateHz = p.vibRate;
    if ('vibDepth' in p) this.chorus.vibDepth = this.chorusR.vibDepth = p.vibDepth;
  }
  // Read-only GR meter readout for the dbx 160 stage, mirroring the
  // unit's gain-reduction meter: the current gain reduction and the
  // peak since the previous read, in dB. Reading clears the peak
  // (it restarts from the current value). While the compressor is
  // off the readout is zero and the peak is not consumed. Display
  // only -- no parameter is added and nothing here affects audio.
  readGrMeter() {
    if (!this.compOn) return { current: 0, peak: 0 };
    const meter = { current: this.comp.grDb, peak: this.comp.grPeakDb };
    this.comp.grPeakDb = this.comp.grDb;
    return meter;
  }
  reset() {
    if (this.autoOn) this.auto.reset();
    if (this.echoOn) this.echo.reset();
    this.comp.reset();
    this.compR.reset();
    this.phaser.reset();
    this.phaserR.reset();
    this.chorus.reset();
    this.chorusR.reset();
  }
  tick(x) {
    if (this.autoOn) { this.auto.update(x); x = this.auto.channel(x, false); }
    if (this.compOn) x = this.comp.tick(x);
    if (this.phaserOn) x = this.phaser.tick(x);
    if (this.chorusOn) x = this.chorus.tick(x);
    return this.echoOn ? this.echo.mono(x) : x;
  }
  // True while the chain's output is a genuine stereo pair: the
  // chorus is on, its stereo mode is on, and it is in chorus mode
  // (vibrato has no dry component to split).
  get stereoActive() {
    return this.chorusOn && this.chorus.stereo && this.chorus.mode === 'chorus';
  }
  // The compressor stays mono on this route. The phase-offset mod
  // can split at the phaser, before the CE-1 stage.
  tickStereo(x, out) {
    if (this.autoOn) { this.auto.update(x); x = this.auto.channel(x, false); }
    this.tickStereoBeforeEcho(x, out);
    if (this.echoOn) this.echo.pair(out);
  }
  tickStereoBeforeEcho(x, out) {
    if (this.compOn) x = this.comp.tick(x);
    if (this.phaserOn && this.phaserOffset) {
      this.alignPhaserRight();
      const l = this.phaser.tick(x), r = this.phaserR.tick(x);
      if (this.stereoActive) {
        this.chorus.tickStereo((l + r) * 0.5, out);
      } else {
        out[0] = this.chorusOn ? this.chorus.tick(l) : l;
        out[1] = this.chorusOn ? this.chorusR.tick(r) : r;
      }
      return;
    }
    if (this.phaserOn) x = this.phaser.tick(x);
    if (this.chorusOn) { this.chorus.tickStereo(x, out); return; }
    out[0] = x;
    out[1] = x;
  }
  alignPhaserRight() {
    const phase = this.phaser.phase + this.phaserOffset;
    this.phaserR.phase = phase >= 1 ? phase - 1 : phase;
  }
  tickPair(inL, inR, out) {
    if (this.autoOn) {
      this.auto.update((inL + inR) * .5);
      inL = this.auto.channel(inL, false); inR = this.auto.channel(inR, true);
    }
    this.tickPairBeforeEcho(inL, inR, out);
    if (this.echoOn) this.echo.pair(out);
  }
  tickPairBeforeEcho(inL, inR, out) {
    if (this.compOn) {
      // This mod uses two independent detectors, not a stereo-linked comp.
      inL = this.comp.tick(inL);
      inR = this.compR.tick(inR);
    }
    if (this.phaserOn) {
      if (this.phaserOffset) this.alignPhaserRight();
      inL = this.phaser.tick(inL);
      inR = this.phaserR.tick(inR);
    }
    if (this.chorusOn) {
      if (this.stereoActive) {
        this.chorus.tickStereo((inL + inR) * 0.5, out);
        return;
      }
      inL = this.chorus.tick(inL);
      inR = this.chorusR.tick(inR);
    }
    out[0] = inL;
    out[1] = inR;
  }
}

// ---------------------------------------------------------------------
// Output EQ: the MK1 panel convention (Bass/Treble on MK1, Low/High
// here). MK1's amp Baxandall pair (Source/EPianoWorkletProcessor:
// tsBass/tsTreble) maps a normalised knob to (knob - 0.5) * 24 dB,
// i.e. +/-12 dB, flat at centre, through RBJ shelves at 200 Hz (low)
// and 2000 Hz (high) with alpha = sin(w0)/2 * sqrt(2) (S = 1) and
// Direct Form II transposed processing (EPiano::biquadLowShelf /
// biquadHighShelf / biquadProcess). The same formulas and law are
// used here, as a two-band output stage after the dry+wet sum. At
// centre (both gains 0 dB) the stage is never ticked, so the render
// stays byte-identical to the previous build.
// ---------------------------------------------------------------------
function shelfCoeffs(high, freq, gainDb, rate) {
  // Transcribed 1:1 from MK1 EPiano::biquadLowShelf/biquadHighShelf.
  const A = 10 ** (gainDb / 40);
  const w0 = 2 * Math.PI * freq / rate;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin * 0.5 * Math.SQRT2; // S = 1
  const sqA = Math.sqrt(A);
  if (!high) {
    const a0 = (A + 1) + (A - 1) * cos + 2 * sqA * alpha;
    return {
      b0: A * ((A + 1) - (A - 1) * cos + 2 * sqA * alpha) / a0,
      b1: 2 * A * ((A - 1) - (A + 1) * cos) / a0,
      b2: A * ((A + 1) - (A - 1) * cos - 2 * sqA * alpha) / a0,
      a1: -2 * ((A - 1) + (A + 1) * cos) / a0,
      a2: ((A + 1) + (A - 1) * cos - 2 * sqA * alpha) / a0,
    };
  }
  const a0 = (A + 1) - (A - 1) * cos + 2 * sqA * alpha;
  return {
    b0: A * ((A + 1) + (A - 1) * cos + 2 * sqA * alpha) / a0,
    b1: -2 * A * ((A - 1) + (A + 1) * cos) / a0,
    b2: A * ((A + 1) + (A - 1) * cos - 2 * sqA * alpha) / a0,
    a1: 2 * ((A - 1) - (A + 1) * cos) / a0,
    a2: ((A + 1) - (A - 1) * cos - 2 * sqA * alpha) / a0,
  };
}

export class ReedEpOutputEq {
  constructor(rate) {
    this.rate = rate;
    this.lowDb = 0;
    this.highDb = 0;
    this.low = shelfCoeffs(false, 280, 0, rate);
    this.high = shelfCoeffs(true, 1500, 0, rate);
    this.reset();
  }
  get active() { return this.lowDb !== 0 || this.highDb !== 0; }
  configure(p) {
    if ('eqLow' in p) {
      const db = (p.eqLow - 0.5) * 28;
      if (db !== this.lowDb) { this.lowDb = db; this.low = shelfCoeffs(false, 280, db, this.rate); }
    }
    if ('eqHigh' in p) {
      const db = (p.eqHigh - 0.5) * 28;
      if (db !== this.highDb) { this.highDb = db; this.high = shelfCoeffs(true, 1500, db, this.rate); }
    }
  }
  reset() { this.ls0 = this.ls1 = this.hs0 = this.hs1 = 0; }
  tick(x) {
    const c = this.low;
    let y = c.b0 * x + this.ls0;
    this.ls0 = c.b1 * x - c.a1 * y + this.ls1;
    this.ls1 = c.b2 * x - c.a2 * y;
    const d = this.high;
    const z = d.b0 * y + this.hs0;
    this.hs0 = d.b1 * y - d.a1 * z + this.hs1;
    this.hs1 = d.b2 * y - d.a2 * z;
    return z;
  }
}

// ---------------------------------------------------------------------
// Vintage 100W silver-panel twin tube guitar amp (2x12" open-back):
//   - Koren 12AX7 preamp LUT (1024-pt, Newton-solved load line)
//   - Exact 3rd-order passive TMB Tone Stack (Yeh & Smith DAFx-06 bilinear)
//   - Koren 6L6GC push-pull power tube LUT (1024-pt) + dynamic B+ power supply sag
//     + output transformer low-end magnetic flux saturation
//   - 256-tap 2x12" open-back speaker cabinet impulse response (minimum-phase
//     IFFT cepstrum with baffle diffraction ripples & cone breakup modes)
//   - Also exports V3 12AT7 Koren LUT for tube-driven spring reverb drip.
// ---------------------------------------------------------------------
const TUBE_LUT_N = 1024;
const TUBE_LUT_MASK = TUBE_LUT_N - 1;

function evalTubeLut(lut, x) {
  const pos = (x * 0.5 + 0.5) * TUBE_LUT_MASK;
  if (pos <= 0) return lut[0];
  if (pos >= TUBE_LUT_MASK) return lut[TUBE_LUT_MASK];
  const i = pos | 0;
  return lut[i] + (pos - i) * (lut[i + 1] - lut[i]);
}

function normalizeTubeLut(lut) {
  const c = TUBE_LUT_N >> 1;
  const dx = 2 / TUBE_LUT_MASK;
  const slope = (lut[c + 1] - lut[c - 1]) / (2 * dx);
  if (slope > 1e-6) {
    for (let i = 0; i < TUBE_LUT_N; i++) lut[i] /= slope;
  }
  return lut;
}

// Koren 12AX7 triode with resistive plate load (Vb=250V, Rp=100k, Vgk_bias=-1.5V)
const LUT_12AX7 = (() => {
  const lut = new Float32Array(TUBE_LUT_N);
  const mu = 100, ex = 1.4, kG1 = 1060, kP = 600, kVB = 300;
  const Vb = 250, Rp = 100e3, Vbias = -1.5, swing = 2.8;
  const solveVp = (Vgk) => {
    // Grid conduction soft clamp above 0V
    const vg = Vgk > 0 ? Vgk * 0.08 : Vgk;
    let vp = 150;
    for (let it = 0; it < 12; it++) {
      const sq = Math.sqrt(kVB + vp * vp);
      const arg = kP * (1 / mu + vg / sq);
      const e1 = arg > 30 ? arg / kP : Math.log1p(Math.exp(arg)) / kP;
      const ip = e1 > 0 ? (e1 ** ex) / kG1 : 0;
      const f = vp + ip * Rp - Vb;
      // Numerical derivative for Newton step
      const vp2 = vp + 0.5;
      const sq2 = Math.sqrt(kVB + vp2 * vp2);
      const arg2 = kP * (1 / mu + vg / sq2);
      const e12 = arg2 > 30 ? arg2 / kP : Math.log1p(Math.exp(arg2)) / kP;
      const ip2 = e12 > 0 ? (e12 ** ex) / kG1 : 0;
      const df = ((vp2 + ip2 * Rp - Vb) - f) / 0.5;
      vp = Math.max(5, Math.min(Vb, vp - f / (df || 1)));
    }
    return vp;
  };
  const vpRest = solveVp(Vbias);
  for (let i = 0; i < TUBE_LUT_N; i++) {
    const x = (i / TUBE_LUT_MASK) * 2 - 1;
    // Invert plate swing so positive input gives positive output with authentic triode asymmetry
    lut[i] = -(solveVp(Vbias + x * swing) - vpRest) / 110;
  }
  return normalizeTubeLut(lut);
})();

// Koren 12AT7 paralleled spring reverb driver (Class A bias Vbias=-3.8V, Vp=420V, unity-center normalized)
export const LUT_12AT7_V3 = (() => {
  const lut = new Float32Array(TUBE_LUT_N);
  const mu = 60, ex = 1.35, kG1 = 460, kP = 300, kVB = 300;
  const Vbias = -3.8, swing = 3.8, Vp = 420;
  const raw = new Float32Array(TUBE_LUT_N);
  for (let i = 0; i < TUBE_LUT_N; i++) {
    const x = (i / TUBE_LUT_MASK) * 2 - 1;
    let vg = Vbias + x * swing;
    if (vg > 0.2) vg = 0.2 + (vg - 0.2) * 0.08;
    const arg = kP * (1 / mu + vg / Math.sqrt(kVB + Vp * Vp));
    const e1 = arg > 30 ? arg / kP : Math.log1p(Math.exp(arg)) / kP;
    raw[i] = e1 > 0 ? 2 * (e1 ** ex) / kG1 : 0;
  }
  const rest = raw[TUBE_LUT_N >> 1];
  for (let i = 0; i < TUBE_LUT_N; i++) lut[i] = raw[i] - rest;
  return normalizeTubeLut(lut);
})();

export function tickV3ReverbDriver(x) {
  return evalTubeLut(LUT_12AT7_V3, x);
}

// V4B 12AX7 nonlinear dry+wet spring-reverb mixing tube (creates organic bloom/intermodulation)
export function tickV4BMixer(x) {
  return evalTubeLut(LUT_12AX7, x * 1.15) / 1.15;
}

// Vintage reed-EP built-in solid-state Class AB silicon power amp LUT (1024-pt)
// Models complementary silicon output pair with subtle AB crossover warmth & 22V rail knee.
const LUT_REED_POWERAMP = (() => {
  const lut = new Float32Array(TUBE_LUT_N);
  for (let i = 0; i < TUBE_LUT_N; i++) {
    const x = ((i / TUBE_LUT_MASK) * 2 - 1) * 1.4;
    // Slight Class AB crossover nonlinearity near 0 + crisp silicon rail saturation
    const ab = x * (0.94 + 0.06 * Math.tanh(Math.abs(x) * 8));
    // Asymmetric positive/negative beta mismatch (adds subtle 2nd harmonic bite)
    lut[i] = ab >= 0 ? Math.tanh(ab * 1.15) / 1.15 : Math.tanh(ab * 1.08) / 1.08;
  }
  return normalizeTubeLut(lut);
})();

export function tickReedPowerAmp(x) {
  return evalTubeLut(LUT_REED_POWERAMP, x);
}

// 2-stage direct-coupled NPN BJT preamp LUT (Ebers-Moll asymmetric common-emitter curve, 1024-pt)
// Models the warm asymmetric 2nd + 3rd harmonic saturation when amplifying the electrostatic pickup.
const LUT_REED_PREAMP = (() => {
  const lut = new Float32Array(TUBE_LUT_N);
  for (let i = 0; i < TUBE_LUT_N; i++) {
    const x = ((i / TUBE_LUT_MASK) * 2 - 1) * 1.6;
    // Asymmetric BJT exponential onset + collector-rail soft saturation
    const ebers = x >= 0
      ? Math.tanh(x * 1.35 + 0.28 * x * x) / 1.35
      : Math.tanh(x * 1.05 - 0.14 * x * x) / 1.05;
    lut[i] = ebers;
  }
  const rest = lut[TUBE_LUT_N >> 1];
  for (let i = 0; i < TUBE_LUT_N; i++) lut[i] -= rest;
  return normalizeTubeLut(lut);
})();

export function tickReedPreamp(x) {
  return evalTubeLut(LUT_REED_PREAMP, x);
}

// Koren 6L6GC Class AB push-pull power tube pair LUT (stiff silver-panel headroom + warm knee)
const LUT_6L6GC_PP = (() => {
  const lut = new Float32Array(TUBE_LUT_N);
  const tube = (v) => {
    // 6L6GC beam tetrode conduction with soft screen-grid knee
    const vg = v + 0.18; // Class AB idle bias
    if (vg <= 0) return 0;
    const a = vg * 1.45;
    return (a ** 1.38) / (1 + 0.42 * (a ** 1.38));
  };
  for (let i = 0; i < TUBE_LUT_N; i++) {
    const x = ((i / TUBE_LUT_MASK) * 2 - 1) * 1.5;
    // Slight 3% push-pull tube mismatch adds subtle musical 2nd harmonic warmth
    lut[i] = tube(x) - 0.97 * tube(-x);
  }
  const rest = lut[TUBE_LUT_N >> 1];
  for (let i = 0; i < TUBE_LUT_N; i++) lut[i] -= rest;
  return normalizeTubeLut(lut);
})();

// Synthesize a 256-tap minimum-phase 2x12" open-back bright speaker cabinet IR at init
// (includes open-back dipole cancellation, baffle diffraction ripples, and cone breakup modes)
function buildTwin2x12CabinetIR(rate) {
  const N = 512, taps = 256;
  const logMag = new Float64Array(N);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let k = 0; k <= N / 2; k++) {
    const f = (k * rate) / N;
    // 1. Open-back 2x12" low-end dipole cancellation (<88 Hz) + enclosure resonance (~112 Hz)
    const hp2 = f < 1 ? 1e-4 : (f * f) / Math.sqrt((f * f - 88 * 88) ** 2 + (f * 88 / 0.82) ** 2);
    // 2. Natural 12" cone rolloff above ~5.4 kHz (3rd-order acoustic rolloff)
    const lp = 1 / ((1 + (f / 5400) ** 2) ** 1.35);
    // 3. Real 2x12" open-back baffle diffraction & cone-breakup spectral fingerprint (dB)
    let db = 0;
    db += 1.8 * Math.exp(-(((f - 115) / 38) ** 2));    // warm open-back thump
    db -= 2.4 * Math.exp(-(((f - 310) / 95) ** 2));    // rear-wave cancellation dip
    db += 1.6 * Math.exp(-(((f - 620) / 140) ** 2));   // woody baffle diffraction bump
    db -= 1.8 * Math.exp(-(((f - 1150) / 210) ** 2));  // cone-edge notch
    db += 2.6 * Math.exp(-(((f - 2450) / 520) ** 2));  // bright upper-mid articulation
    db += 3.2 * Math.exp(-(((f - 3850) / 580) ** 2));  // aluminum-dustcap glass/chime
    db -= 3.5 * Math.exp(-(((f - 5100) / 420) ** 2));  // breakup notch before rolloff
    const mag = Math.max(1e-5, hp2 * lp * (10 ** (db / 20)));
    const lm = Math.log(mag);
    logMag[k] = lm;
    if (k > 0 && k < N / 2) logMag[N - k] = lm;
  }
  // Real cepstrum -> minimum-phase spectrum via DFT/IDFT (one-time init, N=512 takes <2 ms)
  const cep = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    let s = 0;
    const w = (2 * Math.PI * n) / N;
    for (let k = 0; k < N; k++) s += logMag[k] * Math.cos(w * k);
    cep[n] = s / N;
  }
  // Minimum-phase causal window in cepstrum domain
  const wCep = new Float64Array(N);
  wCep[0] = cep[0];
  for (let n = 1; n < N / 2; n++) wCep[n] = 2 * cep[n];
  wCep[N / 2] = cep[N / 2];
  // Forward DFT of windowed cepstrum -> complex log spectrum -> exp -> IDFT = min-phase IR
  for (let k = 0; k < N; k++) {
    let sr = 0, si = 0;
    const w = (2 * Math.PI * k) / N;
    for (let n = 0; n <= N / 2; n++) {
      sr += wCep[n] * Math.cos(w * n);
      si -= wCep[n] * Math.sin(w * n);
    }
    const e = Math.exp(sr);
    re[k] = e * Math.cos(si);
    im[k] = e * Math.sin(si);
  }
  const ir = new Float32Array(taps);
  let energy = 0;
  for (let n = 0; n < taps; n++) {
    let s = 0;
    const w = (2 * Math.PI * n) / N;
    for (let k = 0; k < N; k++) s += re[k] * Math.cos(w * k) - im[k] * Math.sin(w * k);
    // Gentle cosine fade on last 32 taps to avoid truncation ringing
    const win = n >= taps - 32 ? 0.5 * (1 + Math.cos(Math.PI * (n - (taps - 32)) / 32)) : 1;
    ir[n] = (s / N) * win;
    energy += ir[n] * ir[n];
  }
  // Normalize RMS energy to ~1.0
  const norm = 1 / Math.sqrt(energy || 1);
  for (let n = 0; n < taps; n++) ir[n] *= norm;
  return ir;
}

const CAB_IR_CACHE = new Map();
function getTwin2x12IR(rate) {
  if (!CAB_IR_CACHE.has(rate)) CAB_IR_CACHE.set(rate, buildTwin2x12CabinetIR(rate));
  return CAB_IR_CACHE.get(rate);
}

function tickBiquad(c, s, x) {
  const y = c.b0 * x + s[0];
  s[0] = c.b1 * x - c.a1 * y + s[1];
  s[1] = c.b2 * x - c.a2 * y;
  return y;
}

export class TubeAmpUnit {
  constructor(rate) {
    this.rate = rate;
    this.enabled = false;
    this.inHp = new OnePole(rate, 28, true);
    this.dcBlock = new OnePole(rate, 18, true);
    this.brightShelf = shelfCoeffs(true, 2800, 3.0, rate);
    // Dynamic B+ power-supply sag time constants (attack ~8 ms, recovery ~85 ms)
    this.sagAtk = -Math.expm1(-1 / (rate * 0.008));
    this.sagRel = -Math.expm1(-1 / (rate * 0.085));
    // Output transformer magnetic flux leaky integrator (~45 Hz corner)
    this.otLeak = Math.exp(-2 * Math.PI * 45 / rate);
    // 256-tap 2x12" open-back cabinet IR ring buffer
    this.cabIr = getTwin2x12IR(rate);
    this.cabBuf = new Float32Array(256);
    this.cabPos = 0;
    this.ts = { b0: 1, b1: 0, b2: 0, b3: 0, a1: 0, a2: 0, a3: 0 };
    this.drive = 0.3;
    this.bright = true;
    this.bass = 0.5;
    this.mid = 0.5;
    this.treble = 0.6;
    this._updateToneStack(0.5, 0.5, 0.6);
    this.reset();
  }
  reset() {
    this.inHp.reset();
    this.dcBlock.reset();
    this.bs = [0, 0];
    this.tsZ = [0, 0, 0];
    this.sagEnv = 0;
    this.otFlux = 0;
    this.cabBuf.fill(0);
    this.cabPos = 0;
  }
  _updateToneStack(bass, mid, treble) {
    // David Yeh & Julius O. Smith (DAFx-06) exact 3rd-order passive TMB equations:
    // R1 = 250k (Treble pot), R2 = 250k (Bass pot), R3 = 10k (Mid pot), R4 = 100k (Slope resistor)
    // C1 = 250 pF (Treble cap), C2 = 0.1 uF (Bass cap), C3 = 0.047 uF (Mid cap)
    const R1 = 250e3, R2 = 250e3, R3 = 10e3, R4 = 100e3;
    const C1 = 250e-12, C2 = 0.1e-6, C3 = 0.047e-6;
    // Audio taper for Bass pot (standard 10% at mid travel), linear for Mid & Treble
    const l = Math.max(0.005, Math.min(0.995, (Math.exp(3.2 * bass) - 1) / (Math.exp(3.2) - 1)));
    const m = Math.max(0.005, Math.min(0.995, mid));
    const t = Math.max(0.005, Math.min(0.995, treble));

    const b1 = t * C1 * R1 + m * C3 * R3 + l * (C1 * R2 + C2 * R2) + (C1 * R3 + C2 * R3);
    const b2 = t * (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4) - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
      + m * (C1 * C3 * R1 * R3 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
      + l * (C1 * C2 * R1 * R2 + C1 * C2 * R2 * R4 + C1 * C3 * R2 * R4)
      + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3)
      + (C1 * C2 * R1 * R3 + C1 * C2 * R3 * R4 + C1 * C3 * R3 * R4);
    const b3 = l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4)
      - m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R2 * R3 * R3)
      + m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R1 * R3 * R4 + C1 * C2 * C3 * R2 * R3 * R3)
      + t * C1 * C2 * C3 * R1 * R3 * R4
      - t * m * C1 * C2 * C3 * R1 * R3 * R4
      + t * l * C1 * C2 * C3 * R1 * R2 * R4;

    const a0 = 1;
    const a1 = C1 * R1 + C1 * R3 + C2 * R3 + C2 * R4 + C3 * R4
      + m * C3 * R3 + l * (C1 * R2 + C2 * R2);
    const a2 = m * (C1 * C3 * R1 * R3 - C2 * C3 * R3 * R4 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
      + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3)
      - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
      + l * (C1 * C2 * R2 * R4 + C1 * C2 * R1 * R2 + C1 * C3 * R2 * R4 + C2 * C3 * R2 * R4)
      + C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4 + C1 * C2 * R3 * R4 + C1 * C2 * R1 * R3 + C1 * C3 * R3 * R4 + C2 * C3 * R3 * R4;
    const a3 = l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4)
      - m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R2 * R3 * R3)
      + m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R2 * R3 * R3 + C1 * C2 * C3 * R1 * R3 * R4)
      + l * C1 * C2 * C3 * R1 * R2 * R4 + C1 * C2 * C3 * R1 * R3 * R4;

    const c = 2 * this.rate, c2 = c * c, c3 = c2 * c;
    const A0 = a0 + a1 * c + a2 * c2 + a3 * c3;
    const A1 = 3 * a0 + a1 * c - a2 * c2 - 3 * a3 * c3;
    const A2 = 3 * a0 - a1 * c - a2 * c2 + 3 * a3 * c3;
    const A3 = a0 - a1 * c + a2 * c2 - a3 * c3;
    const B0 = b1 * c + b2 * c2 + b3 * c3;
    const B1 = b1 * c - b2 * c2 - 3 * b3 * c3;
    const B2 = -b1 * c - b2 * c2 + 3 * b3 * c3;
    const B3 = -b1 * c + b2 * c2 - b3 * c3;
    this.ts = {
      b0: B0 / A0, b1: B1 / A0, b2: B2 / A0, b3: B3 / A0,
      a1: A1 / A0, a2: A2 / A0, a3: A3 / A0
    };
  }
  configure(p) {
    const on = !!p.ampOn;
    if (on !== this.enabled) { this.enabled = on; this.reset(); }
    if ('ampDrive' in p) this.drive = p.ampDrive;
    if ('ampBright' in p) this.bright = !!p.ampBright;
    const b = 'ampBass' in p ? p.ampBass : this.bass;
    const m = 'ampMid' in p ? p.ampMid : this.mid;
    const t = 'ampTreble' in p ? p.ampTreble : this.treble;
    if (b !== this.bass || m !== this.mid || t !== this.treble) {
      this.bass = b; this.mid = m; this.treble = t;
      this._updateToneStack(b, m, t);
    }
  }
  tick(x) {
    if (!this.enabled) return x;
    let s = this.inHp.tick(x);
    if (this.bright) s = tickBiquad(this.brightShelf, this.bs, s);

    // 1. Koren 12AX7 preamp LUT — calibrated for Silverface 100W/135W ultra-clean headroom:
    //    ~1-2% THD at Drive 0.1..0.35 (glassy clean), warming smoothly only above Drive 0.6.
    const preGain = 0.09 + 1.15 * (this.drive ** 2.2);
    let u = evalTubeLut(LUT_12AX7, s * preGain) / Math.max(0.09, preGain);
    u = this.dcBlock.tick(u);

    // 2. Passive 3rd-order TMB tone stack (Yeh & Smith DAFx-06)
    const ts = this.ts, z = this.tsZ;
    let y = ts.b0 * u + z[0];
    z[0] = ts.b1 * u - ts.a1 * y + z[1];
    z[1] = ts.b2 * u - ts.a2 * y + z[2];
    z[2] = ts.b3 * u - ts.a3 * y;

    // 3. Stiff SS-rectifier B+ supply + 4x 6L6GC Ultralinear high-headroom push-pull LUT
    //    (Silverface Twin stays glassy-clean and punchy until Drive is pushed high)
    const powDrive = 1.65 + 2.2 * (this.drive ** 2.0);
    const drivePow = y * powDrive;
    const draw = Math.abs(drivePow);
    this.sagEnv += (draw > this.sagEnv ? this.sagAtk : this.sagRel) * (draw - this.sagEnv);
    const bPlus = 1 / (1 + 0.12 * this.sagEnv); // stiff solid-state rectifier (minimal sag)
    let p = evalTubeLut(LUT_6L6GC_PP, drivePow * 0.42 * bPlus) / 0.42;

    // 4. Ultralinear output transformer (high headroom, clean low-end weight)
    this.otFlux = this.otFlux * this.otLeak + p * (1 - this.otLeak);
    const fluxSat = fastTanh(this.otFlux * 0.65) / 0.65;
    p = p + (fluxSat - this.otFlux) * 0.25;

    // 5. 256-tap 2x12" open-back cabinet minimum-phase IR convolution (zero-alloc ring buffer)
    const cb = this.cabBuf, ir = this.cabIr;
    const pos = this.cabPos;
    cb[pos] = p;
    this.cabPos = (pos + 1) & 255;
    let out = 0;
    for (let k = 0; k < 256; k++) {
      out += ir[k] * cb[(pos - k) & 255];
    }
    return out * (2.6 / (1 + 0.45 * (this.drive ** 1.8)));
  }
}
