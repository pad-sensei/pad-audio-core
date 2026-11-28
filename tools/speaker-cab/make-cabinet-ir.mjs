// Wurlitzer 200A speaker/cabinet: offline physical model -> IR LUT.
//
// The transfer solved here is: power-amp output voltage -> sound
// pressure at the player's position (on axis, propagation delay
// removed), for the 200A's own speaker system. It is a linear
// (small-signal) model, solved per frequency bin on a DFT grid and
// turned into a 48 kHz impulse response by inverse FFT. No measured
// or third-party IR is used anywhere: every factor below is either
// a documented fact about the instrument or a labelled estimate for
// its driver class.
//
// Documented facts (OpenWurli docs/research/output-stage.md sec.5,
// which cites the 203720 schematic, vendors and repair sources):
//   - Two 4"x8" oval drivers, 16 ohm each, wired in parallel (8 ohm).
//   - 200A production drivers: ceramic magnet (most units), screwed
//     to the ABS plastic lid; the lid is the baffle and is open at
//     the back (NOT a sealed enclosure).
//   - Baffle step for the ~24" lid: ~100-150 Hz; below it the open
//     baffle's front/rear cancellation adds ~6 dB/oct of rolloff.
//   - Free-air resonance of a small 4x8" oval driver: typically
//     100-150 Hz; combined LF rolloff ~18 dB/oct below ~80 Hz.
//   - Voice-coil inductance of this driver class puts the HF corner
//     around 8-12 kHz; similar drivers are specified 120 Hz-10 kHz.
//   - The power amp is a solid-state class-AB design (~20 W) with
//     global negative feedback, i.e. a low output impedance; the
//     prototype's chain already treats the amp as linear, so the amp
//     enters here only as a small series output resistance.
//
// Estimates for the driver class (no published Thiele-Small
// measurement of the actual vintage driver exists; OpenWurli sec.5.3
// states the same). Each value is the middle of the range quoted in
// the sources above or typical for small ceramic full-range drivers:
//   Sd  = 0.011 m^2  (4x8" ellipse is 162 cm^2 gross; effective cone
//                     area after the surround is ~110 cm^2)
//   Re  = 13.5 ohm   (16 ohm nominal, DC ~0.84x nominal)
//   Le  = 0.22 mH    (corner Re/(2*pi*Le) ~ 9.8 kHz, inside 8-12 kHz)
//   Fs  = 130 Hz     (inside the documented 100-150 Hz range)
//   Mms = 8 g        (paper cone of this size, typically 6-10 g)
//   Qms = 3.0, Qts = 0.9 (typical for this class of driver)
//   f_ob = 120 Hz    (baffle step, inside the documented 100-150 Hz)
//   Zout = 0.15 ohm  (NFB solid-state amp, order-of-magnitude)
//
// Model (per driver, then volume velocities summed):
//   Ze = (Re + Zout) + j*w*Le
//   Zm = Rms + j*(w*Mms - 1/(w*Cms)),  Cms from Fs and Mms,
//   Rms from Qms, Bl from Qes (1/Qts = 1/Qes + 1/Qms).
//   I = V / (Ze + Bl^2/Zm);  v = Bl*I/Zm;  U = Sd*v.
//   Open baffle: no box compliance (free-air loading). The dipole
//   cancellation enters as the first-order shelf
//   H_ob = (j f/f_ob)/(1 + j f/f_ob)  (6 dB/oct below f_ob).
//   Radiation: half-space on-axis pressure p = j*w*rho0*U/(2*pi*r),
//   r = 1 m, propagation phase removed (a cab IR carries colour, not
//   listening distance). Two drivers share the voltage, so U doubles.
//   Normalisation: |H(1 kHz)| = 1, matching the prototype's
//   dimensionless level convention.
//
// Not modelled (see the report): cone breakup modes (enters only
// as the smooth 11 kHz Butterworth limit above), lid panel
// resonances (mentioned in the sources but nowhere quantified),
// speaker nonlinearity (excursion/thermal), mutual radiation
// coupling between the two drivers, air-load mass (~8% of Mms).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fft } from '../spring-alt/fft.mjs';
import { writeWav } from '../spring-alt/audioutil.mjs';

const RATE = 48000;
const N = 32768; // DFT grid for the solve (0.683 s, 1.46 Hz steps)

const P = {
  drivers: 2,
  sd: 0.011,          // m^2 per driver
  re: 13.5,           // ohm DC
  le: 0.22e-3,        // H
  zout: 0.15,         // ohm
  fs: 130,            // Hz free-air resonance
  mms: 0.008,         // kg
  qms: 3.0,
  qts: 0.9,
  fOb: 120,           // Hz open-baffle step
  rho0: 1.18,         // kg/m^3
  r: 1,               // m reference distance (normalised out)
};
const qes = 1 / (1 / P.qts - 1 / P.qms);
const cms = 1 / ((2 * Math.PI * P.fs) ** 2 * P.mms);
const rms = 2 * Math.PI * P.fs * P.mms / P.qms;
const bl = Math.sqrt(2 * Math.PI * P.fs * P.mms * P.re / qes);
const vas = cms * P.rho0 * 343 ** 2 * P.sd ** 2; // report only (open baffle)
const derived = { qes, cms, rms, bl, vasLitres: vas * 1000,
  leCornerHz: P.re / (2 * Math.PI * P.le) };

// Complex transfer at frequency f (Hz), V = 1.
function transfer(f) {
  if (f <= 0) return [0, 0];
  const w = 2 * Math.PI * f;
  // Ze = (Re+Zout) + j w Le
  const zeR = P.re + P.zout, zeI = w * P.le;
  // Zm = Rms + j (w Mms - 1/(w Cms))
  const zmR = rms, zmI = w * P.mms - 1 / (w * cms);
  // motional impedance Bl^2 / Zm
  const bl2 = bl * bl, den = zmR * zmR + zmI * zmI;
  const moR = bl2 * zmR / den, moI = -bl2 * zmI / den;
  // I = 1 / (Ze + motional)
  const tR = zeR + moR, tI = zeI + moI;
  const td = tR * tR + tI * tI;
  const iR = tR / td, iI = -tI / td;
  // v = Bl * I / Zm
  const vR = bl * (iR * zmR + iI * zmI) / den;
  const vI = bl * (iI * zmR - iR * zmI) / den;
  // U total for both drivers; p = j w rho0 U / (2 pi r)
  const uR = P.drivers * P.sd * vR, uI = P.drivers * P.sd * vI;
  const k = w * P.rho0 / (2 * Math.PI * P.r);
  let pR = -k * uI, pI = k * uR;
  // Open-baffle dipole shelf: (j x)/(1 + j x), x = f/fOb
  const x = f / P.fOb, od = 1 + x * x;
  const oR = x * x / od, oI = x / od;
  let hR = pR * oR - pI * oI, hI = pR * oI + pI * oR;
  // Cone-breakup / band limit as a causal analog factor: 2nd-order
  // Butterworth LP at 11 kHz. The sources put this driver class's
  // breakup at 5-8 kHz and its specified band up to ~10 kHz, on top
  // of the voice-coil corner (~9.8 kHz here). Keeping the limit
  // inside the analog transfer (instead of a zero-phase frequency
  // taper) keeps the IR causal: without it the transfer falls only
  // as 1/f (pressure follows cone acceleration through Le), whose
  // step-at-zero IR rings algebraically under any band limit.
  const wc = 2 * Math.PI * 11000;
  const a = wc * wc - w * w, b = Math.SQRT2 * wc * w;
  const dd = a * a + b * b;
  const lR = wc * wc * a / dd, lI = -wc * wc * b / dd;
  const rR = hR * lR - hI * lI, rI = hR * lI + hI * lR;
  return [rR, rI];
}

// Solve on the DFT grid and normalise at 1 kHz.
const Hre = new Float64Array(N), Him = new Float64Array(N);
for (let k = 1; k <= N / 2; k++) {
  const [re, im] = transfer(k * RATE / N);
  Hre[k] = re; Him[k] = im;
  if (k < N / 2) { Hre[N - k] = re; Him[N - k] = -im; }
}
Him[N / 2] = 0; // Nyquist bin must be real for a real impulse response
const [nR, nI] = transfer(1000);
const norm = 1 / Math.hypot(nR, nI);
for (let k = 0; k < N; k++) { Hre[k] *= norm; Him[k] *= norm; }

// Response table before synthesis (for the report / CSV).
const responseRows = [];
for (let k = 1; k <= N / 2; k++) {
  const f = k * RATE / N;
  responseRows.push([f, 20 * Math.log10(Math.hypot(Hre[k], Him[k])),
    Math.atan2(Him[k], Hre[k]) * 180 / Math.PI]);
}

// Inverse FFT -> impulse response.
fft(Hre, Him, true);
let maxImag = 0;
for (const s of Him) maxImag = Math.max(maxImag, Math.abs(s));
const full = Float64Array.from(Hre);
if (process.env.CAB_DEBUG) {
  console.error('maxImag after IFFT:', maxImag);
  for (let w0 = 0; w0 < full.length; w0 += 2048) {
    let m = 0;
    for (let n = w0; n < Math.min(full.length, w0 + 2048); n++)
      m = Math.max(m, Math.abs(full[n]));
    console.error(`t=${(w0 / RATE).toFixed(3)}s windowPeak=${m.toExponential(3)}`);
  }
}

// Truncation. The transfer is causal by construction (the band
// limit is an analog factor inside it), so the negative-time half
// of the DFT buffer should hold only numerical residue -- it is
// measured and reported as a causality check. Within the causal
// half, keep whole 128-sample blocks up to the length after which
// the remaining energy is below -80 dB of the causal total
// (minimum 4096, maximum 16384 samples), then fade the last 512
// samples (raised cosine) and verify the truncated response
// against the target.
const HALF = full.length / 2;
let total = 0, precursor = 0;
for (let n = 0; n < HALF; n++) total += full[n] * full[n];
for (let n = HALF; n < full.length; n++) precursor += full[n] * full[n];
let tail = total, cut = 16384;
for (let n = 0; n < HALF; n++) {
  tail -= full[n] * full[n];
  if (n + 1 >= 4096 && tail / total < 1e-8) { cut = n + 1; break; }
}
cut = Math.min(16384, Math.ceil(cut / 128) * 128);
const kernel = new Float32Array(cut);
const fade = 512;
for (let n = 0; n < cut; n++) {
  let g = 1;
  if (n >= cut - fade) {
    const t = (n - (cut - fade)) / fade;
    g = 0.5 + 0.5 * Math.cos(Math.PI * t);
  }
  kernel[n] = full[n] * g;
}
let kept = 0;
for (const s of kernel) kept += s * s;

// Verify: DFT of the truncated kernel vs the target response.
const Vre = new Float64Array(N), Vim = new Float64Array(N);
for (let n = 0; n < cut; n++) Vre[n] = kernel[n];
fft(Vre, Vim, false);
let maxDevDb = 0, maxDevAt = 0, maxAbsErrDb = -Infinity;
for (let k = 1; k <= N / 2; k++) {
  const f = k * RATE / N;
  if (f < 30 || f > 15000) continue;
  const got = Math.hypot(Vre[k], Vim[k]);
  // Compare against the analytic target (Hre/Him now hold h(t)).
  const [aR, aI] = transfer(f);
  const want = Math.hypot(aR, aI) * norm;
  // Relative deviation only where the response itself is within
  // 20 dB of the passband (below that the speaker emits almost
  // nothing and a ratio is meaningless); everywhere, also track the
  // absolute error referred to the 1 kHz level.
  if (want > 0.1) {
    const dev = Math.abs(20 * Math.log10(got / want));
    if (dev > maxDevDb) { maxDevDb = dev; maxDevAt = f; }
  }
  const absErr = 20 * Math.log10(Math.abs(got - want));
  if (absErr > maxAbsErrDb) maxAbsErrDb = absErr;
}
let kernelPeak = 0;
for (const s of kernel) kernelPeak = Math.max(kernelPeak, Math.abs(s));

const here = dirname(fileURLToPath(import.meta.url));
const core = join(here, '..', '..');
const lutDir = join(core, '..', '..', 'build', 'wurli-speaker', 'lut');
const assetDir = join(core, 'assets', 'speaker-cab');
mkdirSync(lutDir, { recursive: true });
mkdirSync(assetDir, { recursive: true });
writeWav(join(lutDir, 'cabinet_ir.wav'), kernel, RATE);
writeFileSync(join(assetDir, 'cabinet.f32'), Buffer.from(kernel.buffer));
const model = {
  source: 'Offline physical model solved for this prototype (tools/speaker-cab/make-cabinet-ir.mjs). No measured or third-party IR.',
  facts: 'Two 4x8in oval drivers, 16 ohm each in parallel (8 ohm); ceramic magnet (most 200A units); ABS lid as open-backed baffle. OpenWurli docs/research/output-stage.md sec.5.',
  bandLimit: 'Causal analog 2nd-order Butterworth LP at 11 kHz inside the transfer (cone breakup / band limit for this driver class), on top of the voice-coil Le corner at ~9.8 kHz.',
  params: P,
  derived: { qes, cms_m_per_N: cms, rms_kg_per_s: rms, bl_Tm: bl,
    vas_litres: vas * 1000, le_corner_hz: derived.leCornerHz },
  rate: RATE,
  kernel: { samples: cut, seconds: cut / RATE, peak: kernelPeak,
    energyKept: kept / total,
    precursorEnergyDiscarded: precursor / (total + precursor),
    maxRelativeDeviationDb_whereTargetAboveMinus20dB: maxDevDb,
    maxRelativeDeviationAtHz: maxDevAt,
    maxAbsoluteErrorDbRe1kHz_30Hz_15kHz: maxAbsErrDb },
  responseAt: [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map(f => {
    const row = responseRows.reduce((a, b) => Math.abs(b[0] - f) < Math.abs(a[0] - f) ? b : a);
    return { hz: f, db: +row[1].toFixed(2) };
  }),
};
writeFileSync(join(lutDir, 'model.json'), JSON.stringify(model, null, 2) + '\n');
writeFileSync(join(assetDir, 'manifest.json'), JSON.stringify({
  source: 'build/wurli-speaker/lut/cabinet_ir.wav',
  format: 'float32 LE, mono, 48000 Hz, no header',
  files: { 'cabinet.f32': { samples: cut, seconds: cut / RATE } },
}, null, 2) + '\n');
const csv = ['hz,mag_db,phase_deg', ...responseRows
  .filter((_, i) => i % 4 === 0)
  .map(([f, db, ph]) => `${f.toFixed(1)},${db.toFixed(2)},${ph.toFixed(1)}`)].join('\n');
writeFileSync(join(lutDir, 'response.csv'), csv + '\n');
console.log(JSON.stringify(model, null, 2));
