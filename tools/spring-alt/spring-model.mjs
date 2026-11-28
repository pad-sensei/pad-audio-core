// Alternative spring-reverb model: direct modal simulation of the spring's
// own mechanics. No allpass filters, no delay-line waveguide, no fitted
// dispersion anywhere.
//
// Physics: Fletcher's simplification of Wittrick's helical-spring theory,
// as presented by Parker & Bilbao, "Spring Reverberation: A Physical
// Perspective", DAFx-09 (system (1)). Two coupled fields along the wire
// arc-length coordinate s:
//   u = tangential displacement, v = radial (curvature-direction) displacement
//   u_tt = (E/rho) ( u_ss - kappa * v_s )
//   v_tt = -(E r^2 / 4 rho) ( v_ssss + 2 kappa^2 v_ss + kappa^4 v )
//          + (E kappa / rho) ( u_s - kappa v )
// kappa = helix curvature (~1/R). Dispersion emerges from the bending
// term and the curvature coupling; it is not inserted by any filter.
//
// Solution: with ends v = 0, membrane force N = EA(u_s - kappa v) = 0,
// the spatial eigenfunctions are u ~ cos(beta s), v ~ sin(beta s),
// beta = m pi / L. Each wavenumber gives a 2x2 eigenproblem whose lower
// branch is the audio-range mode (the upper branch sits above ~300 kHz).
// The impulse response is the modal sum
//   h(t) = sum_m  R_m exp(-sigma_m t) cos(omega_m t),
//   R_m = w_m * U_m^2 * (-1)^m / M_m,  M_m = rho L / 2,
// for a tangential force applied at s = 0 and tangential velocity read
// at s = L (the transducer arrangement of a real tank, cf. DAFx-09 §2, §4).
// Damping follows McQuillan & van Walstijn (JAES 2025):
// sigma(omega) = sigma0 + sigma2 * omega^2, with sigma0/sigma2 set from
// the same T60 targets the existing MK1 spring uses.

export const STEEL = { E: 211e9, rho: 7800 }; // DAFx-09 Appendix A values

export function deriveGeometry(g) {
  const { R, rWire, HL, N } = g;
  const L = Math.hypot(2 * Math.PI * R * N, HL); // unwound wire length, DAFx-09 eq. (3)
  const pitch = HL / N;
  const alpha = Math.atan2(pitch, 2 * Math.PI * R); // helix pitch angle
  const kappa = Math.cos(alpha) ** 2 / R; // helix curvature
  const cbar = Math.sqrt(STEEL.E / STEEL.rho);
  // DAFx-09 eq. (2): round-trip echo spacing; eq. (4): transition frequency.
  const TD = 4 * L * R / (rWire * cbar);
  const FC = cbar * 3 * rWire / (16 * Math.sqrt(5) * Math.PI * R * R);
  return { ...g, L, pitch, alpha, kappa, TD, FC };
}

// Target springs: 4AB3C1B class (Vault research note: coil diameter
// 4.4-6.1 mm, wire 0.35 mm). Turn counts are chosen so the echo spacing
// TD from DAFx-09 eq. (2) lands on the existing model's 66 / 82 ms.
export const SPRING_A = deriveGeometry({ name: 'A', R: 2.50e-3, rWire: 0.175e-3, HL: 0.300, N: 382 });
export const SPRING_B = deriveGeometry({ name: 'B', R: 3.00e-3, rWire: 0.175e-3, HL: 0.300, N: 330 });
// Validation spring: Leem Pro KA-1210 Spring 3, measured geometry in
// DAFx-09 Table 2 (helix length 16.3 cm, diameter 0.46 cm, 351 turns,
// wire diameter 0.035 cm).
export const LEEM3 = deriveGeometry({ name: 'Leem3', R: 2.30e-3, rWire: 0.175e-3, HL: 0.163, N: 351 });

export function computeModes(geo, { fMax = 14000 } = {}) {
  const { E, rho } = STEEL;
  const { L, rWire, kappa } = geo;
  const c2 = E / rho;
  const B = E * rWire * rWire / (4 * rho);
  const modes = [];
  for (let m = 1; m <= 20000; m++) {
    const beta = m * Math.PI / L;
    const a = c2 * beta * beta;
    const b = c2 * kappa * beta;
    const d = B * (beta * beta - kappa * kappa) ** 2 + c2 * kappa * kappa;
    const tr = a + d;
    const det = a * d - b * b; // == c2 * beta^2 * B * (beta^2-kappa^2)^2 >= 0
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const lam = tr / 2 - disc; // lower (audio-range) branch
    const omega = Math.sqrt(Math.max(0, lam));
    const f = omega / (2 * Math.PI);
    // Eigenvector of [[a,b],[b,d]] for lam: (a-lam) U + b V = 0.
    let U = b, V = lam - a;
    const nrm = Math.hypot(U, V);
    if (nrm === 0) { U = 1; V = 0; } else { U /= nrm; V /= nrm; }
    if (U < 0) { U = -U; V = -V; }
    modes.push({ m, beta, omega, f, U, V });
    if (beta > kappa && f > fMax) break;
  }
  return modes;
}

// Same T60 targets as the existing spring's setDecay map.
// sigmaScale is for extension anchors only (default 1 = the mapped
// spring itself): every damping coefficient is multiplied by
// sigmaScale, so every T60 is divided by sigmaScale (sigmaScale 0.5
// halves the loss and doubles every T60). The damping law's shape,
// sigma(omega) = s0 + s2 * omega^2 (McQuillan & van Walstijn), is
// unchanged; only the overall loss factor moves -- the same spring
// with proportionally lower material/air loss at every frequency.
export function decayParams(decay, sigmaScale = 1) {
  let T60low = 1.5 + 3 * decay;
  let T60high = 0.3 + 0.5 * decay; // T60 at 5 kHz
  let s0 = Math.log(1000) / T60low;
  let s2 = (Math.log(1000) / T60high - s0) / (2 * Math.PI * 5000) ** 2;
  if (sigmaScale !== 1) {
    s0 *= sigmaScale;
    s2 *= sigmaScale;
    T60low /= sigmaScale;
    T60high /= sigmaScale;
  }
  return { T60low, T60high, s0, s2 };
}

const TRANSDUCER_F = 6000; // bead mass + coil rolloff, order of the tank band (~5 kHz)

export function synthesizeIR(geo, decay, { seconds = 5, rate = 48000, sigmaScale = 1 } = {}) {
  const modes = computeModes(geo);
  const { s0, s2 } = decayParams(decay, sigmaScale);
  const M = STEEL.rho * geo.L / 2; // modal mass for U^2 + V^2 = 1
  const ir = new Float64Array(Math.round(seconds * rate));
  let used = 0;
  for (const mode of modes) {
    const w = 1 / (1 + (mode.f / TRANSDUCER_F) ** 2);
    const R = w * mode.U * mode.U * (mode.m % 2 === 0 ? 1 : -1) / M;
    if (R === 0) continue;
    const sigma = s0 + s2 * mode.omega * mode.omega;
    const nEnd = Math.min(ir.length, Math.ceil(12 / sigma * rate));
    const wdt = mode.omega / rate;
    for (let n = 0; n < nEnd; n++) ir[n] += R * Math.exp(-sigma * n / rate) * Math.cos(wdt * n);
    used++;
  }
  return { ir, modes, usedModes: used };
}

// Diagnostics on a synthesised IR: first arrival, pre-arrival energy,
// echo spacing from the 1 kHz envelope autocorrelation.
export function analyzeIR(ir, rate, TDpred) {
  let pk = 0;
  for (const s of ir) pk = Math.max(pk, Math.abs(s));
  let first = -1;
  for (let i = 0; i < ir.length; i++) if (Math.abs(ir[i]) > 0.02 * pk) { first = i; break; }
  const preN = Math.floor(0.7 * (TDpred / 2) * rate);
  let pre = 0, tot = 0;
  for (let i = 0; i < ir.length; i++) { tot += ir[i] * ir[i]; if (i < preN) pre += ir[i] * ir[i]; }
  const ds = 48; // -> 1 kHz envelope
  const envLen = Math.floor(Math.min(ir.length, 2.5 * rate) / ds);
  const env = new Float64Array(envLen);
  for (let i = 0; i < envLen; i++) {
    let m = 0;
    for (let j = 0; j < ds; j++) m = Math.max(m, Math.abs(ir[i * ds + j]));
    env[i] = m;
  }
  // Detrend the envelope (divide by a 31 ms moving average) before
  // autocorrelating: a plain autocorrelation of a smooth decaying
  // envelope trivially peaks at the smallest lag.
  const W = 31, detr = new Float64Array(envLen);
  let runSum = 0;
  for (let i = 0; i < envLen; i++) {
    runSum += env[i];
    if (i - W >= 0) runSum -= env[i - W];
    const avg = runSum / Math.min(i + 1, W);
    detr[i] = avg > 0 ? env[i] / avg - 1 : 0;
  }
  const seg = detr.subarray(0, 2000);
  let bestLag = -1, bestVal = -Infinity;
  for (let lag = 10; lag <= 200; lag++) {
    let s = 0;
    for (let i = 0; i + lag < seg.length; i++) s += seg[i] * seg[i + lag];
    if (s > bestVal) { bestVal = s; bestLag = lag; }
  }
  let envPeak = 0;
  for (const s of env) envPeak = Math.max(envPeak, s);
  let mainArrival = -1;
  for (let i = 0; i < envLen; i++) if (env[i] > 0.25 * envPeak) { mainArrival = i; break; }
  // Low-frequency energy fraction (< 100 Hz) via a coarse DFT of the IR.
  let lf = 0;
  const N = ir.length;
  for (let f = 1; f < 100; f++) {
    let re = 0, im = 0;
    const step = 2 * Math.PI * f / rate;
    for (let n = 0; n < N; n += 7) { re += ir[n] * Math.cos(step * n); im -= ir[n] * Math.sin(step * n); }
    lf += re * re + im * im;
  }
  return {
    peak: pk,
    firstArrivalMs: first / rate * 1000,
    mainArrival25Ms: mainArrival,
    preArrivalEnergyRatio: pre / tot,
    echoLagMs: bestLag,
    lfEnergyArbitrary: lf,
  };
}

// Transition frequency read off the model's own dispersion curve:
// the maximum of f(beta) on the beta < kappa (hump) region.
export function fcFromModes(geo) {
  const modes = computeModes(geo);
  let fc = 0;
  for (const mode of modes) if (mode.beta < geo.kappa) fc = Math.max(fc, mode.f);
  return fc;
}
