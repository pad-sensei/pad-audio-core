// Output-level measurement + level comparison WAVs (defaults unchanged).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ReedEpDSP, REED_EP_DEFAULTS, REED_EP_RATE as rate } from '../../reed-ep-dsp.js';

const outDir = process.argv[2];
if (!outDir) throw new Error('Usage: node measure-level.mjs OUTPUT_DIR');
mkdirSync(outDir, { recursive: true });
const at = t => Math.round(t * rate);
const L0 = REED_EP_DEFAULTS.level;
const gains = [
  ['asis', 1, L0],
  ['p3db', 10 ** (3 / 20), L0 * 10 ** (3 / 20)],
  ['p6db', 10 ** (6 / 20), L0 * 10 ** (6 / 20)],
];

function renderEvents(events, seconds, level) {
  const dsp = new ReedEpDSP({ params: { level } });
  const out = new Float32Array(at(seconds));
  let start = 0;
  for (const e of events) {
    dsp.render(out, start, e.frame);
    dsp.event(e);
    start = e.frame;
  }
  dsp.render(out, start, out.length);
  return out;
}
function soloEvents(midi, velocity) {
  return [{ frame: at(0.1), type: 'on', midi, velocity, id: 1 },
          { frame: at(8.1), type: 'off', midi, id: 1 }];
}
function phraseEvents(sequence, pedal = []) {
  const events = pedal.map(([t, v]) => ({ frame: at(t), type: 'sustain', value: v }));
  let id = 0;
  for (const [t, dur, vel, keys] of sequence) for (const midi of keys) {
    events.push({ frame: at(t), type: 'on', midi, velocity: vel, id: ++id },
                { frame: at(t + dur), type: 'off', midi, id });
  }
  return events.sort((a, b) => a.frame - b.frame);
}
const PHRASES = {
  practice_phrase: { seconds: 3, events: phraseEvents([[0.1,0.23,35,[48,55,58,63]],[0.48,0.23,42,[53,57,60,63]],[0.85,0.23,50,[46,53,56,60]],[1.23,0.17,120,[51,55,58,62]],[1.48,0.15,105,[62]],[1.72,0.25,42,[48,55,58,63]]]) },
  pedal_chords: { seconds: 3, events: phraseEvents([[0.1,0.22,85,[48,55,58,63]],[0.4,0.17,98,[55,60,64,69]],[0.68,0.14,100,[55,59,62,65]],[1.1,0.8,65,[60]]], [[0.05,127],[1.3,0]]) },
};
function stats(x, from = 0, to = x.length) {
  let peak = 0, sum = 0, n = 0;
  for (let i = from; i < to; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; sum += x[i] * x[i]; n++; }
  return { peak, rms: Math.sqrt(sum / n) };
}
const db = v => (20 * Math.log10(v)).toFixed(2);

// --- Measurements at the current default level ---
const rows = [];
for (const [key, midi] of Object.entries({ C2: 36, C4: 60, C6: 84 }))
  for (const v of [30, 65, 95, 120]) {
    const x = renderEvents(soloEvents(midi, v), 9.1, L0);
    const whole = stats(x), body = stats(x, at(0.1), at(3.1));
    rows.push({ kind: 'solo', key, midi, velocity: v, peak: whole.peak, peakDbFS: +db(whole.peak), rmsWhole: whole.rms, rmsBody: body.rms, rmsBodyDbFS: +db(body.rms) });
  }
for (const [name, spec] of Object.entries(PHRASES)) {
  const x = renderEvents(spec.events, spec.seconds, L0);
  const whole = stats(x);
  rows.push({ kind: 'phrase', key: name, peak: whole.peak, peakDbFS: +db(whole.peak), rmsWhole: whole.rms, rmsWholeDbFS: +db(whole.rms) });
}

// --- Comparison WAVs: current / +3 dB / +6 dB (Level param only, no renormalization) ---
function wav(name, x) {
  const b = Buffer.alloc(56 + 4 * x.length);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36); b.writeUInt32LE(4, 40); b.writeUInt32LE(x.length, 44);
  b.write('data', 48); b.writeUInt32LE(x.length * 4, 52);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 56 + i * 4);
  writeFileSync(join(outDir, name + '.wav'), b);
}
const cmpCases = [
  ['practice_phrase', PHRASES.practice_phrase],
  ['pedal_chords', PHRASES.pedal_chords],
  ['C4_v65', { seconds: 9.1, events: soloEvents(60, 65) }],
  ['C4_v120', { seconds: 9.1, events: soloEvents(60, 120) }],
];
const cmp = [];
for (const [name, spec] of cmpCases)
  for (const [tag, g, level] of gains) {
    const x = renderEvents(spec.events, spec.seconds, level);
    wav(`${name}_${tag}`, x);
    const s = stats(x);
    cmp.push({ name, gain: tag, level, peak: s.peak, peakDbFS: +db(s.peak) });
  }

writeFileSync(join(outDir, 'level-measurements.json'), JSON.stringify({ baseLevel: L0, gains: gains.map(([tag, g, level]) => ({ tag, gainLinear: g, level })), measurements: rows, comparison: cmp }, null, 2) + '\n');
console.log('base level', L0);
for (const r of rows) console.log(r.kind, r.key, r.velocity ?? '', 'peak', r.peak.toFixed(6), r.peakDbFS + 'dBFS', 'rmsBody/rms', (r.rmsBody ?? r.rmsWhole).toFixed(6));
for (const c of cmp) console.log('cmp', c.name, c.gain, 'level', c.level.toFixed(6), 'peak', c.peak.toFixed(6), c.peakDbFS + 'dBFS');
