import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { ReedAutoFilter, Mf101Detector, RolandTapeEcho, RE201_TAPS, RE201_HEAD_M,
  re201Speed, re201SpeedError, re201Magnetise, wahTank } from '../../effects-chain.js';
import { ReedEpDSP, REED_EP_DEFAULTS as defaults } from '../../reed-ep-dsp.js';

const rate = 48000, tau = 2 * Math.PI;
const close = (x, y, e) => assert(Math.abs(x - y) <= e, `${x} != ${y} ± ${e}`);
const settings = patch => ({ ...defaults, ...patch });
const db = x => 20 * Math.log10(x);
function amplitude(f, fn, from = 4000, n = 4800) {
  let re = 0, im = 0;
  for (let i = 0; i < from + n; i++) {
    const t = tau * f * i / rate;
    const y = fn(Math.sin(t));
    if (i >= from) { re += y * Math.cos(t); im += y * Math.sin(t); }
  }
  return 2 * Math.hypot(re, im) / n;
}
export function checkNewUnits({ springKernels, springStereoKernels, cabinetKernel }) {
  const af = p => {
    const f = new ReedAutoFilter(rate);
    f.configure(settings(p)); return f;
  };
  const ladderDb = [];
  for (const freq of [100, 435, 1000, 2000, 4000]) {
    const a = af({ autoCutoff: 1000, autoResonance: 0 });
    const gain = amplitude(freq, x => { a.update(0); return a.channel(.001 * x, false) / .001; });
    const ideal = -40 * Math.log10(1 + (freq / 1000) ** 2);
    close(db(gain), ideal, .22);
    ladderDb.push(db(gain));
  }
  const ring = res => {
    const a = af({ autoCutoff: 600, autoResonance: res });
    a.update(0); a.channel(.1, false);
    for (let i = 0; i < 30000; i++) a.channel(0, false);
    let power = 0;
    for (let i = 0; i < 4800; i++) power += a.channel(0, false) ** 2;
    return Math.sqrt(power / 4800);
  };
  const lowRing = ring(.5), highRing = ring(1);
  assert(lowRing < 1e-8 && highRing > .01);
  const wah = {};
  for (const model of ['crybaby', 'vox']) {
    wah[model] = [wahTank(model, 1, .5), wahTank(model, 0, .5)];
    for (const [i, t] of wah[model].entries()) {
      const a = af({ autoModel: model, autoCutoff: i ? 2200 : 180 });
      const gain = amplitude(t.f, x => { a.update(0); return a.channel(.001 * x, false) / .001; }, 4000, 48000);
      close(gain, t.q, .015);
    }
  }
  assert(Math.abs(wah.crybaby[0].f - wah.vox[0].f) > 20);
  assert(Math.abs(wah.crybaby[0].q - wah.vox[0].q) > .2);
  // v21 schematic sync — pinned bands updated with the model values.
  // Vox emitter 470 -> 510 ohm (ElectroSmash teardown of the V847
  // reissue) moves Vox f/q; inductor DC resistance 15 ohm
  // (ElectroSmash typ for these units) adds tank loss to both wahs.
  // Cry Baby f is set by Re = 390 ohm and the wiper law only, so it
  // must not move. See wurli-schematic-sync-result.md.
  close(wah.crybaby[0].f, 348.49, .5);
  close(wah.crybaby[0].q, 5.92, .06);
  close(wah.vox[0].f, 391.69, .6);
  close(wah.vox[0].q, 6.48, .07);
  close(wah.crybaby[1].f, 1634.65, 1);
  close(wah.vox[1].f, 1723.93, 1.5);
  const detector = [];
  for (const smooth of [false, true]) {
    const e = new Mf101Detector(rate); e.configure(smooth);
    const c = smooth ? 267e-9 : 47e-9, duration = r => Math.round(r * c * rate);
    for (let i = 0; i < duration(1e4); i++) e.tick(.1);
    close(e.value, .1 * (1 - Math.exp(-duration(1e4) / (1e4 * c * rate))), 1e-9);
    for (let i = 0; i < 10000; i++) e.tick(.1);
    for (let i = 0; i < duration(2670e3); i++) e.tick(0);
    close(e.value, .1 / Math.E, .00001);
    detector.push({ smooth, attackMs: 1e7 * c, smallReleaseMs: 2670e6 * c });
  }
  const sweep = {};
  for (const autoModel of ['moog', 'crybaby', 'vox']) {
    sweep[autoModel] = [.01, .12].map(x => {
      const a = af({ autoModel, autoCutoff: 500, autoAmount: .6 });
      for (let i = 0; i < 1000; i++) a.update(x);
      return autoModel === 'moog' ? a.f : Math.atan(a.g) * rate / Math.PI;
    });
    assert(sweep[autoModel][1] > 1.1 * sweep[autoModel][0]);
  }
  const echo = p => {
    const e = new RolandTapeEcho(rate); e.modulation = false;
    e.configure(settings({ echoOn: true, echoIntensity: 0, echoVolume: 1, ...p }));
    return e;
  };
  // Read each actual audio tap, rather than only comparing the bit table.
  assert.deepEqual(RE201_TAPS, [1, 2, 4, 6, 1, 2, 4, 3, 6, 5, 7, 0]);
  const timing = [];
  for (const echoRate of [0, .5, 1]) {
    const d = RE201_HEAD_M / re201Speed(echoRate);
    for (const [i, mask] of RE201_TAPS.entries()) {
      const e = echo({ echoRate, echoMode: String(i + 1) });
      const peaks = [0, 0, 0], found = [-1, -1, -1];
      for (let n = 0; n < Math.ceil(3 * d * rate) + 64; n++) {
        const x = n === 0 ? .05 : 0, y = Math.abs(e.mono(x) - x);
        const h = Math.round(n / (d * rate));
        if (h >= 1 && h <= 3 && Math.abs(n - h * d * rate) < 64 && y > peaks[h - 1])
          { peaks[h - 1] = y; found[h - 1] = n; }
      }
      for (let h = 0; h < 3; h++) {
        if (mask & (1 << h)) {
          assert(peaks[h] > .003);
          close(found[h] - 32, (h + 1) * d * rate, 5);
        } else assert(peaks[h] < .0001);
      }
      if (i === 10) timing.push({ echoRate, delayMs: found.map(n => (n - 32) / 48) });
    }
  }
  let errPower = 0, errPeak = 0;
  for (let i = 0; i < rate * 20; i++) {
    const a = re201SpeedError(i / rate);
    errPower += a * a;
    errPeak = Math.max(errPeak, Math.abs(a));
  }
  assert(errPeak > .001 && errPeak < .002);
  // The per-head pitch ratio is v(now)/v(record), not v(now) alone.
  const d = RE201_HEAD_M / re201Speed(.5);
  let pitchPeak = 0;
  for (let i = rate; i < rate * 3; i++) {
    const t = i / rate, a = re201SpeedError(t), b = re201SpeedError(t - d);
    pitchPeak = Math.max(pitchPeak, Math.abs(1200 * Math.log2((1 + a) / (1 + b))));
  }
  assert(pitchPeak > .5 && pitchPeak < 4);
  const measuredPitch = modulation => {
    const e = echo({ echoMode: '1' });
    e.modulation = modulation;
    let prev = 0, crossed = 0, peak = 0;
    for (let n = 0; n < rate * 3; n++) {
      const x = .01 * Math.sin(tau * 400 * n / rate), y = e.mono(x) - x;
      if (prev < 0 && y >= 0) {
        const t = n - y / (y - prev);
        if (crossed && n >= rate) peak = Math.max(peak, Math.abs(1200 * Math.log2(120 / (t - crossed))));
        crossed = t;
      }
      prev = y;
    }
    return peak;
  };
  const pitchMeasuredPeak = measuredPitch(true), pitchFrozenPeak = measuredPitch(false);
  assert(pitchFrozenPeak < .03);
  close(pitchMeasuredPeak, pitchPeak, .20);
  // v21: motor ballistics follow the Rochester measurement (Downing &
  // Terjesen 2016) — time constant 1.07 s when the tape speeds up
  // (delay time decreasing), 1.89 s when it slows down. Replaces the
  // symmetric 80 ms construction value. Measured as the 1-1/e
  // crossing of the speed step response.
  const motorTau = (fromRate, toRate) => {
    const e = echo({ echoRate: fromRate, echoMode: '1' });
    const s0 = e.speed;
    e.configure(settings({ echoOn: true, echoIntensity: 0, echoVolume: 1,
      echoRate: toRate, echoMode: '1' }));
    const threshold = s0 + (e.targetSpeed - s0) * (1 - 1 / Math.E);
    let n = 0;
    while (n < rate * 6 && (e.targetSpeed > s0 ? e.speed < threshold : e.speed > threshold)) { e.mono(0); n++; }
    assert(n < rate * 6);
    return n / rate;
  };
  const motorTauUp = motorTau(0, 1), motorTauDown = motorTau(1, 0);
  close(motorTauUp, 1.07, .07);
  close(motorTauDown, 1.89, .12);
  const saturation = [.001, .05, .25, .5, 1].map(x => ({ x, y: re201Magnetise(x) }));
  close(saturation[0].y, .001, 1e-7);
  assert(saturation[3].y < .30 && saturation[4].y < .30);
  const kneeHarmonic = x => {
    let fundamental = 0, h3 = 0;
    for (let i = 0; i < 4096; i++) {
      const t = tau * i / 4096, y = re201Magnetise(x * Math.sin(t));
      fundamental += y * Math.sin(t); h3 += y * Math.sin(3 * t);
    }
    return Math.abs(h3 / fundamental);
  };
  assert(kneeHarmonic(.5) > .08 && kneeHarmonic(.025) < .002);
  const repeatBands = [1000, 6000].map(hz => {
    const e = echo({ echoRate: .5, echoIntensity: .70 });
    const n0 = Math.round(d * rate) + 32;
    const power = [0, 0, 0];
    for (let i = 0; i < 3 * n0 + 2000; i++) {
      const x = i < 1440 ? .005 * Math.sin(tau * hz * i / rate) * Math.sin(Math.PI * i / 1440) ** 2 : 0;
      const y = e.mono(x) - x;
      for (let j = 0; j < 3; j++) if (i >= (j + 1) * n0 && i < (j + 1) * n0 + 2000)
        power[j] += y * y;
    }
    return power.map(x => Math.sqrt(x));
  });
  const repeatRelativeDb = repeatBands[1].map((a, i) => db(a / repeatBands[0][i]));
  assert(repeatRelativeDb[1] < repeatRelativeDb[0] - 3 && repeatRelativeDb[2] < repeatRelativeDb[1] - 3);
  const feedbackTail = intensity => {
    const e = echo({ echoMode: '11', echoIntensity: intensity });
    let peak = 0;
    for (let i = 0; i < rate * 2; i++) {
      const x = i < 720 ? .05 * Math.sin(tau * 500 * i / rate) : 0, y = e.mono(x);
      if (i > rate * 1.8) peak = Math.max(peak, Math.abs(y));
    }
    return peak;
  };
  const feedbackMidTail = feedbackTail(.5), feedbackHighTail = feedbackTail(1);
  assert(feedbackMidTail < .001 && feedbackHighTail > .03 && feedbackHighTail < .71);
  const toneDb = [];
  for (const [key, hz] of [['echoBass', 100], ['echoTreble', 5000]]) {
    const toneGain = v => {
      const e = echo({ [key]: v });
      return amplitude(hz, x => e.toneL.tick(x), 4000, 48000);
    };
    const vals = [0, 1].map(v => db(toneGain(v) / toneGain(.5)));
    close(vals[0], -10, 1.1); close(vals[1], 10, 1.1);
    toneDb.push({ key, hz, vals });
  }
  const monoEcho = echo({ echoMode: '11' }), stereoEcho = echo({ echoMode: '11', echoStereo: true });
  const pair = new Float64Array(2);
  let stereoWidth = 0, foldError = 0;
  for (let i = 0; i < 24000; i++) {
    const x = i < 500 ? .08 * Math.sin(i * .11) : 0;
    pair[0] = pair[1] = x; stereoEcho.pair(pair);
    foldError = Math.max(foldError, Math.abs(.5 * (pair[0] + pair[1]) - monoEcho.mono(x)));
    stereoWidth = Math.max(stereoWidth, Math.abs(pair[0] - pair[1]));
  }
  assert(stereoWidth > .01 && foldError < 1e-12);
  console.log(JSON.stringify({ newUnits: { ladderDb, lowRing, highRing, wah, detector, sweep, timing,
    flutterPeakPct: errPeak * 100, flutterRmsPct: 100 * Math.sqrt(errPower / (20 * rate)), pitchPeak, pitchMeasuredPeak, pitchFrozenPeak,
    saturation, thd3Small: kneeHarmonic(.025), thd3Large: kneeHarmonic(.5),
    motorTauUp, motorTauDown,
    repeatRelativeDb, feedbackMidTail, feedbackHighTail, toneDb, stereoWidth, foldError } }));
  const p = { autoOn: true, autoModel: 'moog', autoAmount: .6, echoOn: true, echoMode: '11', echoStereo: true,
    tremoloOn: true, tremoloMode: 'optical', tremoloStereo: '180',
    compOn: true, phaserOn: true, phaserStereo: '180', chorusOn: true, chorusStereo: true,
    reverbOn: true, reverbStereo: true, speaker: true, eqLow: .75, eqHigh: .25 };
  const l = new Float32Array(128), r = new Float32Array(128);
  for (let run = 0; run < 2; run++) {
    const inst = new ReedEpDSP({ params: p, springKernels, springStereoKernels, cabinetKernel });
    const times = [];
    for (let b = -512; b < 3000; b++) {
      const t = performance.now();
      if (b % 128 === 0) {
        inst.event({ type: 'panic' }); inst.event({ type: 'sustain', value: 127 });
        for (let midi = 65; midi <= 96; midi++) inst.event({ type: 'on', midi, velocity: 120, id: midi });
      } else if (b % 4 === 0) {
        const midi = 96 - ((b >> 2) & 15);
        inst.event({ type: 'off', id: midi }); inst.event({ type: 'on', midi, velocity: 120, id: midi });
      }
      inst.renderStereo(l, r);
      if (b >= 0) times.push(performance.now() - t);
      assert(l.every(Number.isFinite) && r.every(Number.isFinite));
      assert.equal(inst.voices.filter(v => v.active).length, 32);
    }
    times.sort((a, b) => a - b);
    const p99_ms = times[Math.ceil(times.length * .99) - 1];
    console.log(JSON.stringify({ newUnitsAllStereo: true, run, voices: 32, blocks: times.length,
      p99_ms, max_ms: times.at(-1), deadlineMisses: times.filter(x => x > 128 / 48).length }));
    assert(p99_ms <= 128 / 48);
  }
  console.log('v21 schematic-sync anchors passed');
}
