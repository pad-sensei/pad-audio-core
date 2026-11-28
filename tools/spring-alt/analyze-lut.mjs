// Deeper IR diagnostics for the record: detrended-envelope echo spacing,
// main (25%) arrival, and spectral energy fractions. Gain-invariant.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav } from './audioutil.mjs';
import { fft } from './fft.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
const lutDir = join(root, 'build', 'wurli-spring-alt', 'lut');
const rate = 48000;

function envelope(ir, ds = 48) {
  const n = Math.floor(ir.length / ds);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = 0; j < ds; j++) m = Math.max(m, Math.abs(ir[i * ds + j]));
    env[i] = m;
  }
  return env; // 1 kHz
}

function analyze(name, file, TDpred) {
  const ir = readWav(join(lutDir, file)).samples;
  const env = envelope(ir);
  // Detrend: divide by 31 ms moving average.
  const W = 31, detr = new Float64Array(env.length);
  let run = 0;
  for (let i = 0; i < env.length; i++) {
    run += env[i];
    if (i - W >= 0) run -= env[i - W];
    const avg = run / Math.min(i + 1, W);
    detr[i] = avg > 0 ? env[i] / avg - 1 : 0;
  }
  const seg = detr.subarray(0, 2000);
  const autoc = lag => { let s = 0; for (let i = 0; i + lag < seg.length; i++) s += seg[i] * seg[i + lag]; return s; };
  let unLag = -1, unVal = -Infinity, reLag = -1, reVal = -Infinity;
  for (let lag = 10; lag <= 200; lag++) {
    const v = autoc(lag);
    if (v > unVal) { unVal = v; unLag = lag; }
    if (lag >= 0.6 * TDpred * 1000 && lag <= 1.4 * TDpred * 1000 && v > reVal) { reVal = v; reLag = lag; }
  }
  // Strongest envelope peaks, min separation 20 ms, first 1.5 s.
  const peaks = [];
  for (let i = 2; i < 1500; i++) {
    if (env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] > 0.15 * Math.max(...env.subarray(0, 1500))) {
      if (!peaks.length || i - peaks[peaks.length - 1] >= 20) peaks.push(i);
    }
  }
  const envPeak = Math.max(...env);
  let mainArrival = -1;
  for (let i = 0; i < env.length; i++) if (env[i] > 0.25 * envPeak) { mainArrival = i; break; }
  // Spectral energy fractions via FFT.
  const F = 262144;
  const re = new Float64Array(F), im = new Float64Array(F);
  for (let i = 0; i < ir.length; i++) re[i] = ir[i];
  fft(re, im, false);
  let tot = 0, e100 = 0, e300 = 0, eFc = 0;
  for (let bin = 1; bin < F / 2; bin++) {
    const f = bin * rate / F, e = re[bin] * re[bin] + im[bin] * im[bin];
    tot += e;
    if (f < 100) e100 += e;
    if (f < 300) e300 += e;
  }
  console.log(JSON.stringify({
    name, TDpred_ms: TDpred * 1000,
    echoLag_unrestricted_ms: unLag, echoLag_near_TD_ms: reLag,
    envelopePeaks_ms: peaks.slice(0, 10), mainArrival25_ms: mainArrival,
    energyBelow100Hz: e100 / tot, energyBelow300Hz: e300 / tot,
  }, null, 1));
}

analyze('springA', 'ir_springA_decay050.wav', 0.06600751389865394);
analyze('springB', 'ir_springB_decay050.wav', 0.08210485436515013);

// Band-split echo structure: the paper's picture is LF dispersive echoes
// repeating at TD plus a faster HF echo train. Check both bands.
function bandPeaks(name, file) {
  const ir = readWav(join(lutDir, file)).samples;
  const a = 1 - Math.exp(-2 * Math.PI * 800 / rate);
  const lp = new Float64Array(ir.length);
  let low = 0;
  for (let i = 0; i < ir.length; i++) { low += a * (ir[i] - low); lp[i] = low; }
  const hp = Float64Array.from(ir, (s, i) => s - lp[i]);
  for (const [band, sig] of [['LF<800Hz', lp], ['HF>800Hz', hp]]) {
    const env = envelope(sig);
    const pk = Math.max(...env.subarray(0, 1500));
    const peaks = [];
    for (let i = 2; i < 800; i++) {
      if (env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] > 0.3 * pk) {
        if (!peaks.length || i - peaks[peaks.length - 1] >= 12) peaks.push(i);
      }
    }
    console.log(JSON.stringify({ name, band, peaks_ms: peaks.slice(0, 10) }));
  }
}
bandPeaks('springA', 'ir_springA_decay050.wav');
bandPeaks('springB', 'ir_springB_decay050.wav');
