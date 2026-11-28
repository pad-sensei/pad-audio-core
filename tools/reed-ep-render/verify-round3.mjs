import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ReedEpDSP, ReedEpTremolo, ReedEpPhotocell, reedEpLedCurrent } from '../../reed-ep-dsp.js';

const [v3, v4, oldPath] = process.argv.slice(2);
if (!oldPath) throw new Error('Usage: node verify-round3.mjs V3_DIR V4_DIR V3_DSP_MODULE');
const old = await import(pathToFileURL(oldPath).href);
const { cases } = JSON.parse(readFileSync(join(v3,'conditions.json')));
const { heldChord } = JSON.parse(readFileSync(join(v3,'tremolo','conditions.json')));
const wavs = [...readdirSync(v3), ...readdirSync(join(v3,'tremolo')).map(s=>'tremolo/'+s)].filter(p=>p.endsWith('.wav') || p.endsWith('.mid'));
const hash = data => createHash('sha256').update(data).digest('hex');
const csv = ['file,max_midi,must_match,byte_match,max_sample_delta,v3_sha256,v4_sha256'];
for (const p of wavs.sort()) {
  const a = readFileSync(join(v3,p)), b = readFileSync(join(v4,p));
  const s = p.replace(/^tremolo\//,'').replace(/\.(wav|mid)$/,'').replace(/_(8x|pickup|off|optical|simple)$/,'');
  const spec = s === 'held_chord' ? heldChord : cases.find(c=>c.name===s);
  assert(spec,p);
  const maxMidi = Math.max(...spec.events.filter(e=>e.type==='on').map(e=>e.midi));
  const mustMatch = p.endsWith('.mid') || (maxMidi <= 72 && !p.endsWith('_optical.wav'));
  const equal = a.equals(b);
  assert(!mustMatch || equal,p);
  let max = 0;
  if (!equal) {
    assert(a.subarray(0,56).equals(b.subarray(0,56)));
    for (let i=56;i<a.length;i+=4) max = Math.max(max,Math.abs(a.readFloatLE(i)-b.readFloatLE(i)));
  }
  csv.push([p,maxMidi,mustMatch,equal,max,hash(a),hash(b)].join(','));
}
writeFileSync(join(v4,'baseline-diff.csv'),csv.join('\n')+'\n');
const low = ['midi,velocity,frames,sha256'];
for (let midi=33;midi<=72;midi++) for (const velocity of [30,65,95,120]) {
  const pair = [old.ReedEpDSP,ReedEpDSP].map(DSP => {
    const dsp = new DSP(), samples = new Float32Array(24000);
    dsp.event({ type:'on',midi,velocity,id:1 });
    dsp.render(samples,0,14400);
    dsp.event({ type:'off',id:1 });
    dsp.render(samples,14400);
    return Buffer.from(samples.buffer);
  });
  assert(pair[0].equals(pair[1]), `MIDI ${midi} v${velocity}`);
  low.push([midi,velocity,24000,hash(pair[0])].join(','));
}
writeFileSync(join(v4,'all-low-keys.csv'),low.join('\n')+'\n');

function cycle(Ctor, tremoloMode, tremoloDepth) {
  const t = new Ctor(48000);
  t.configure({tremoloOn:true,tremoloMode,tremoloDepth,tremoloFreq:6});
  for(let i=0;i<96000;i++) t.tick();
  const y = Array.from({length:8000},()=>t.tick());
  const min = Math.min(...y), max = Math.max(...y);
  function span(start, first, last, direction) {
    const crossing = fraction => {
      const target=min+fraction*(max-min);
      for(let j=1;j<=y.length;j++) {
        const a=y[(start+j-1)%y.length], b=y[(start+j)%y.length];
        if (direction*(a-target)<0 && direction*(b-target)>=0) return j-1+(target-a)/(b-a);
      }
      throw new Error('missing cycle crossing');
    };
    return (crossing(last)-crossing(first))/48;
  }
  return {min,max,depth_dB:20*Math.log10(max/min),
    rise_ms:span(y.indexOf(min),.1,.9,1), fall_ms:span(y.indexOf(max),.9,.1,-1)};
}
const cells = [];
for (const [version,Ctor] of [['v3',old.ReedEpTremolo],['v4',ReedEpTremolo]]) {
  for (const [mode,depth] of [['simple',.7],['optical',.7],['optical',1]])
    cells.push({version,mode,depth,...cycle(Ctor,mode,depth)});
}
const c = new ReedEpPhotocell(48000);
const step = Array.from({length:192000},(_,i)=>1/c.tick(i<96000?.002:0));
const g0=1/3e6, g1=1/40000;
const at = (offset,f,d) => step.findIndex((v,i)=>i>=offset && d*(v-g0-f*(g1-g0))>=0);
const rise=(at(0,.9,1)-at(0,.1,1))/48, fall=(at(96000,.1,-1)-at(96000,.9,-1))/48;
assert(rise > 0 && fall > rise);
let bright;
for(let i=0;i<96000;i++) bright = c.tick(.020);
const led = [.15,11.65].map(v=>reedEpLedCurrent(v,4700*(1-.7)));
const report = {cycle:cells, cell:{rise_ms:rise,fall_ms:fall,R10:1/step[95999],R100:bright,
  gamma:Math.log10(1/(step[95999]*bright))}, ledCurrent_A:led};
writeFileSync(join(v4,'tremolo','measurements.json'),JSON.stringify(report,null,2)+'\n');
assert(csv.length === 125, 'missing v3 cases');

function bench(DSP, mode) {
  const out = new Float32Array(128);
  const dsp = new DSP({params:{tremoloOn:mode==='optical',tremoloMode:'optical',tremoloFreq:8,tremoloDepth:1}});
  const times=[];
  for(let b=-500;b<3000;b++) {
    const t0=performance.now();
    if (b%128===0) {
      dsp.event({type:'panic'});
      dsp.event({type:'sustain',value:127});
      for(let k=65;k<=96;k++) dsp.event({type:'on',midi:k,id:k,velocity:120});
    } else if (b%4===0) {
      const midi=96-((b>>2)&15);
      dsp.event({type:'off',id:midi});
      dsp.event({type:'on',midi,id:midi,velocity:120});
    }
    dsp.render(out);
    if (b>=0) times.push(performance.now()-t0);
    assert(out.every(Number.isFinite));
  }
  times.sort((a,b)=>a-b);
  return {p99_ms:times[2969],max_ms:times.at(-1),misses:times.filter(x=>x>128/48).length};
}
const benches=[];
for (const mode of ['off','optical']) for(let run=0;run<3;run++) {
  const order=run%2?[['v4',ReedEpDSP],['v3',old.ReedEpDSP]]:[['v3',old.ReedEpDSP],['v4',ReedEpDSP]];
  for(const [version,DSP] of order) benches.push({version, mode, run, ...bench(DSP,mode)});
}
writeFileSync(join(v4,'dsp-treble-benchmark.json'),JSON.stringify(benches,null,2)+'\n');
