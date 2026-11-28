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
export function jfetChannelResistance(vgs, vds) {
  const vov = vgs - JFET_VP;
  if (vov <= 0) return 20e6; // cut off
  const a = Math.abs(vds);
  if (a <= vov) return Math.min(20e6, Math.max(50, 1 / (JFET_BETA * (vov - a / 2))));
  const isat = JFET_IS0 * (1 - vgs / JFET_VP) ** 2 * (1 + JFET_LAMBDA * a);
  return Math.min(20e6, Math.max(50, a / isat));
}

export class Phase90Phaser {
  // Allpass stages: C = 47 nF, R = 24 kohm in parallel with the
  // JFET channel, unity-gain op-amp buffers (R3 = R4 = 10 kohm).
  // Each stage is (sRC - 1)/(sRC + 1); it is integrated through its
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
  // exposes the stage count (2/4/6, default 4 = the unit) and the
  // R28 feedback (default on = block logo) for experimentation.
  constructor(rate) {
    this.rate = rate;
    this.rateHz = 0.5;
    this.stages = 4;
    this.feedback = true;
    this.phase = 0;
    this.hpIn = new OnePole(rate, 33, true);
    this.hpOut = new OnePole(rate, 22.6, true);
    this.vx = [0, 0, 0, 0, 0, 0];
    this.uPrev = [0, 0, 0, 0, 0, 0];
    this.yLastPrev = 0;
  }
  reset() {
    this.phase = 0;
    this.hpIn.reset();
    this.hpOut.reset();
    this.vx.fill(0);
    this.uPrev.fill(0);
    this.yLastPrev = 0;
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
  tick(x) {
    this.phase += this.rateHz / this.rate;
    if (this.phase >= 1) this.phase -= 1;
    const vgs = this.gateVoltage();
    let u = this.hpIn.tick(x);
    const dry = u;
    const n = this.stages;
    for (let k = 0; k < n; k++) {
      const rJ = jfetChannelResistance(vgs, this.uPrev[k] - this.vx[k]);
      const rEff = 24000 * rJ / (24000 + rJ);
      const q = 2 * this.rate * rEff * 47e-9;
      const vx = (u + this.uPrev[k] - (1 - q) * this.vx[k]) / (1 + q);
      let y = 2 * vx - u;
      if (k === 1 && this.feedback) y += (10 / 24) * (vx - this.yLastPrev); // R28 node injection: (2+g)Vx - u - g*y4
      this.vx[k] = vx;
      this.uPrev[k] = u;
      u = y;
      if (k === n - 1) this.yLastPrev = y;
    }
    // The output stage is the pedal's PNP summing amplifier:
    // -(dry + wet)/2 through equal resistors, times the stage's
    // measured gain of 1.788; it inverts, like the unit.
    return this.hpOut.tick(-1.788 * 0.5 * (dry + u));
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

class Ce1PreEmphasis {
  // The CE-1's pre-BBD shelf: R13 (22 kohm) with C08 (6.8 nF)
  // across it, over R15 (10 kohm). Exact network gain is
  // 0.3125*(1 + s/wz)/(1 + s/wp) with the zero at
  // 1/(2*pi*R13*C08) = 1064 Hz and the pole at
  // 1/(2*pi*(R13||R15)*C08) = 3405 Hz. Normalised to unity at DC
  // (the divider's 0.3125 low-frequency gain belongs to the unit's
  // level bookkeeping, already carried by the wet-gain
  // normalisation), and written as A - (A - 1)/(1 + s/wp) with
  // A = wp/wz = (R13 + R15)/R15 = 3.2, so it reuses the shared
  // one-pole primitive for the pole.
  constructor(rate) { this.lp = new OnePole(rate, 3405, false); }
  reset() { this.lp.reset(); }
  tick(x) { return 3.2 * x - 2.2 * this.lp.tick(x); }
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
  // equal level. Not modelled: the Q12 noise killer and the stereo
  // second output. The chain is mono.
  constructor(rate) {
    this.rate = rate;
    this.mode = 'chorus';
    this.intensity = 0.4;
    this.depth = 1;
    this.vibRateHz = 5.5;
    this.vibDepth = 0.5;
    this.shelf = new Ce1PreEmphasis(rate);
    this.pre = new BiquadLowpass(rate, 8000);
    // Post-BBD lowpass network, one one-pole per documented R/C
    // pair, in signal order: R41/C26, R42/C28, R43/C29, R44/C27.
    this.post = [1539.5, 23405, 10610.3, 22574]
      .map(fc => new OnePole(rate, fc, false));
    this.fifo = new Float32Array(BBD_STAGES);
    this.write = 0;
    this.held = 0;
    this.clockPhase = 0;
    this.lfoPhase = 0;
    this.prePrev = 0;
  }
  reset() {
    this.shelf.reset();
    this.pre.reset();
    for (const p of this.post) p.reset();
    this.fifo.fill(0);
    this.write = 0;
    this.held = 0;
    this.clockPhase = 0;
    this.lfoPhase = 0;
    this.prePrev = 0;
  }
  clockHz() {
    if (this.mode === 'vibrato') {
      const periodUs = CE1_PERIOD_MID_US
        + this.vibDepth * CE1_PERIOD_HALF_US * Math.sin(2 * Math.PI * this.lfoPhase);
      return 1e6 / periodUs;
    }
    const p = this.lfoPhase;
    const tri = p < 0.5 ? -1 + 4 * p : 3 - 4 * p;
    let vc = CE1_CTL_CENTER_V + this.depth * CE1_CTL_SWING_V * tri;
    if (vc < CE1_CTL_CLAMP_V) vc = CE1_CTL_CLAMP_V; // D05
    return 1e6 / (CE1_PERIOD_MIN_US + (vc - CE1_CTL_CLAMP_V) * CE1_PERIOD_PER_V);
  }
  tick(x) {
    const rateHz = this.mode === 'vibrato' ? this.vibRateHz
      : 0.42 * (3.0 / 0.42) ** this.intensity;
    this.lfoPhase += rateHz / this.rate;
    if (this.lfoPhase >= 1) this.lfoPhase -= 1;
    const fClk = this.clockHz();
    const preOut = this.pre.tick(this.shelf.tick(x));
    const step = fClk / this.rate;
    const prevPhase = this.clockPhase;
    this.clockPhase += step;
    const ticks = Math.floor(this.clockPhase);
    for (let j = 0; j < ticks; j++) {
      const frac = Math.min(1, Math.max(0, (j + 1 - prevPhase) / step));
      const v = this.prePrev + (preOut - this.prePrev) * frac;
      this.held = this.fifo[this.write];
      this.fifo[this.write] = v;
      this.write = (this.write + 1) & 255;
    }
    this.clockPhase -= ticks;
    this.prePrev = preOut;
    let wet = this.held;
    for (const p of this.post) wet = p.tick(wet);
    return this.mode === 'vibrato' ? wet : x + wet;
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
    return x * 10 ** ((this.outputGainDb - this.grDb) / 20);
  }
}

export class ReedEpEffects {
  constructor(rate) {
    this.comp = new Dbx160Compressor(rate);
    this.phaser = new Phase90Phaser(rate);
    this.chorus = new Ce1Chorus(rate);
    this.compOn = this.phaserOn = this.chorusOn = false;
  }
  get active() { return this.compOn || this.phaserOn || this.chorusOn; }
  configure(p) {
    if ('compOn' in p) this.compOn = !!p.compOn;
    if ('compThr' in p) this.comp.thresholdDb = p.compThr;
    if ('compRatio' in p) this.comp.ratio = p.compRatio;
    if ('compGain' in p) this.comp.outputGainDb = p.compGain;
    if ('phaserOn' in p) this.phaserOn = !!p.phaserOn;
    if ('phaserRate' in p) this.phaser.rateHz = p.phaserRate;
    if ('phaserStages' in p) {
      const n = Number(p.phaserStages);
      if (n === 2 || n === 4 || n === 6) this.phaser.stages = n;
    }
    if ('phaserR28' in p) this.phaser.feedback = !!p.phaserR28;
    if ('chorusOn' in p) this.chorusOn = !!p.chorusOn;
    if ('chorusMode' in p) this.chorus.mode = p.chorusMode;
    if ('chorusInt' in p) this.chorus.intensity = p.chorusInt;
    if ('chorusDepth' in p) this.chorus.depth = p.chorusDepth;
    if ('vibRate' in p) this.chorus.vibRateHz = p.vibRate;
    if ('vibDepth' in p) this.chorus.vibDepth = p.vibDepth;
  }
  reset() {
    this.comp.reset();
    this.phaser.reset();
    this.chorus.reset();
  }
  tick(x) {
    if (this.compOn) x = this.comp.tick(x);
    if (this.phaserOn) x = this.phaser.tick(x);
    if (this.chorusOn) x = this.chorus.tick(x);
    return x;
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
    this.low = shelfCoeffs(false, 200, 0, rate);
    this.high = shelfCoeffs(true, 2000, 0, rate);
    this.reset();
  }
  get active() { return this.lowDb !== 0 || this.highDb !== 0; }
  configure(p) {
    if ('eqLow' in p) {
      const db = (p.eqLow - 0.5) * 24;
      if (db !== this.lowDb) { this.lowDb = db; this.low = shelfCoeffs(false, 200, db, this.rate); }
    }
    if ('eqHigh' in p) {
      const db = (p.eqHigh - 0.5) * 24;
      if (db !== this.highDb) { this.highDb = db; this.high = shelfCoeffs(true, 2000, db, this.rate); }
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
