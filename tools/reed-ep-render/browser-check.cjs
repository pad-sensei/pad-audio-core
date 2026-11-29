const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const decayTags = ['030', '050', '085', '100'];
const kernelName = (side, tag) => 'kernel' + side + '_decay' + tag + '.f32';
const params4 = { phaserOn: true, phaserStereo: '180', reverbOn: true, reverbStereo: true };
const { chromium } = require(process.env.REED_PLAYWRIGHT || 'playwright');
(async () => {
  const br = await chromium.launch({executablePath:process.env.REED_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  try {
    const page = await br.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.REED_AUDITION_URL || 'http://127.0.0.1:8768/tools/reed-ep-render/');
    const stereoAssetResponses = Promise.all(['A', 'B'].flatMap(side => decayTags.map(tag =>
      page.waitForResponse(response => response.url().endsWith('/assets/spring-lut/' + kernelName(side, tag))
        && response.ok(), { timeout: 10000 }))));
    await Promise.all([page.getByRole('button', {name:'試奏開始'}).click(), stereoAssetResponses]);
    await page.getByText('試奏できます').waitFor({timeout:10000});
    assert.equal(await page.locator('#tremoloOn').isChecked(), false);
    assert.equal(await page.locator('#speaker').isChecked(), false);
    assert.equal(await page.locator('#reverbOn').isChecked(), false);
    assert.equal(await page.locator('#reverbAmount').inputValue(), '0.5');
    assert.equal(await page.locator('#reverbDecay').inputValue(), '0.5');
    const params3 = { tremoloOn: true, tremoloMode: 'optical', tremoloDepth: 0.9,
      tremoloFreq: 5, tremoloStereo: '180' };
    const keys3 = [48, 52, 55, 58, 63, 67];
    const events3 = [
      ...keys3.map((midi, i) => ({ frame: 29, type: 'on', midi, velocity: 120, id: i + 1 })),
      ...keys3.map((_, i) => ({ frame: 5800, type: 'off', id: i + 1 })),
      { frame: 13025, type: 'panic' },
    ];
    const { channels3, ...result } = await page.evaluate(async ({ params3, events3 }) => {
      const analyser = audioCtx.createAnalyser();
      const rms = () => {
        const y = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(y);
        return Math.sqrt(y.reduce((s,x)=>s+x*x,0)/y.length);
      };
      const wait = n => new Promise(r=>setTimeout(r,n));
      masterBus.connect(analyser);
      receiveMidi({data:[0x90,60,95]});
      await wait(180);
      const held = rms();
      receiveMidi({data:[0xb0,64,127]});
      receiveMidi({data:[0x90,60,0]});
      await wait(240);
      const pedaled = rms();
      receiveMidi({data:[0xb0,64,0]});
      await wait(420);
      const released = rms();
      noteOn(60, 1);
      noteOn(60, .8);
      await wait(120);
      const repeated = rms();
      noteOffAll();
      await wait(120);
      const panic = rms();
      const setLevel = value => {
        const input = document.querySelector('#level');
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      document.querySelector('#tremoloOn').click();
      receiveMidi({data:[0x90,60,95]});
      await wait(180);
      const tremolo = rms();
      setLevel(0);
      await wait(120);
      const mutedLevel = rms();
      setLevel(0.3838857337258191);
      await wait(120);
      const restoredLevel = rms();
      noteOffAll();
      await wait(100);
      const tremoloPanic = rms();
      document.querySelector('#reverbOn').click();
      receiveMidi({data:[0x90,72,120]});
      await wait(240);
      receiveMidi({data:[0x80,72,0]});
      await wait(160);
      const springTail = rms();
      noteOffAll();
      await wait(150);
      const springPanic = rms();
      const unsupported = await reedEpWorkletInit(new OfflineAudioContext(1,128,44100), null);
      const { ReedEpDSP } = await import('../../reed-ep-dsp.js');
      const kernelNames = ['kernel_decay030.f32', 'kernel_decay050.f32', 'kernel_decay085.f32', 'kernel_decay100.f32'];
      const kernelBuffers = await Promise.all(kernelNames.map(async name =>
        (await (await fetch('../../assets/spring-lut/' + name)).arrayBuffer())));
      const springKernels = kernelBuffers.map(b => new Float32Array(b));
      const cabinetBuffer = await (await fetch('../../assets/speaker-cab/cabinet.f32')).arrayBuffer();
      const cabinetKernel = new Float32Array(cabinetBuffer);
      // Load the browser worklet in an offline context and schedule within quanta.
      const frames = 24576;
      const context = new OfflineAudioContext(2, frames, 48000);
      await context.audioWorklet.addModule('../../reed-ep-worklet-processor.js');
      const params = { bark: 1.1, pickupPos: -0.2, level: .45, speaker: true,
        touch: 1.6, velFloor: .04, decay: 1.5, release: .7, elecHP: 640,
        tremoloOn: true, tremoloMode: 'optical', tremoloDepth: .9, tremoloFreq: 7, reverbOn: true };
      const events = [{frame: 29,type:'on',midi:60,velocity:95,id:1},
        {frame:110,type:'params',params:{bark:0.6, tremoloMode:'simple'}},
        {frame:161,type:'off',id:1},{frame:265,type:'on',midi:96,velocity:120,id:2},
        {frame:3800,type:'params',params:{reverbAmount:.8,reverbDecay:.85}},
        {frame:5800,type:'off',id:2},{frame:13025,type:'panic'}];
      const node = new AudioWorkletNode(context,'reed-ep-worklet-processor',{
        numberOfInputs:0, outputChannelCount:[2], processorOptions:{events,params,springKernels:kernelBuffers,cabinetKernel:cabinetBuffer}});
      node.connect(context.destination);
      const rendered = await context.startRendering();
      const dsp = new ReedEpDSP({ params, springKernels, cabinetKernel });
      const out = new Float32Array(frames);
      let offset = 0;
      for (const event of events) {
        dsp.render(out,offset,event.frame);
        dsp.event(event);
        offset = event.frame;
      }
      dsp.render(out,offset);
      const maxErr = Math.max(...out.map((x,i)=>Math.abs(x-rendered.getChannelData(0)[i])));
      const stereoErr = Math.max(...out.map((_,i)=>Math.abs(rendered.getChannelData(0)[i]-rendered.getChannelData(1)[i])));
      // Stereo scenario: chorus on + Chorus Stereo on (plus the
      // speaker and the spring, the full downstream). The worklet
      // must produce genuinely different channels, and each must
      // match the node-side renderStereo exactly.
      const frames2 = 24576;
      const context2 = new OfflineAudioContext(2, frames2, 48000);
      await context2.audioWorklet.addModule('../../reed-ep-worklet-processor.js');
      const params2 = { chorusOn: true, chorusStereo: true, speaker: true, reverbOn: true };
      const events2 = [{frame:29,type:'on',midi:60,velocity:95,id:1},
        {frame:5800,type:'off',id:1},{frame:13025,type:'panic'}];
      const node2 = new AudioWorkletNode(context2,'reed-ep-worklet-processor',{
        numberOfInputs:0, outputChannelCount:[2], processorOptions:{events:events2,params:params2,springKernels:kernelBuffers,cabinetKernel:cabinetBuffer}});
      node2.connect(context2.destination);
      const rendered2 = await context2.startRendering();
      const dsp2 = new ReedEpDSP({ params: params2, springKernels, cabinetKernel });
      const outL = new Float32Array(frames2), outR = new Float32Array(frames2);
      let offset2 = 0;
      for (const event of events2) {
        dsp2.renderStereo(outL,outR,offset2,event.frame);
        dsp2.event(event);
        offset2 = event.frame;
      }
      dsp2.renderStereo(outL,outR,offset2);
      const maxErrL = Math.max(...outL.map((x,i)=>Math.abs(x-rendered2.getChannelData(0)[i])));
      const maxErrR = Math.max(...outR.map((x,i)=>Math.abs(x-rendered2.getChannelData(1)[i])));
      const lrDiff = Math.max(...outL.map((x,i)=>Math.abs(x-outR[i])));
      const frames3 = 24576;
      const context3 = new OfflineAudioContext(2, frames3, 48000);
      await context3.audioWorklet.addModule('../../reed-ep-worklet-processor.js');
      const node3 = new AudioWorkletNode(context3,'reed-ep-worklet-processor',{
        numberOfInputs:0, outputChannelCount:[2], processorOptions:{events:events3,params:params3,springKernels:kernelBuffers,cabinetKernel:cabinetBuffer}});
      node3.connect(context3.destination);
      const rendered3 = await context3.startRendering();
      const channels3 = [Array.from(rendered3.getChannelData(0)), Array.from(rendered3.getChannelData(1))];
      return {rate:audioCtx.sampleRate, held,pedaled,released,repeated,panic,tremolo,mutedLevel,restoredLevel,tremoloPanic,springTail,springPanic,unsupported,maxErr,stereoErr,maxErrL,maxErrR,lrDiff,channels3};
    }, { params3, events3 });
    const { ReedEpDSP } = await import('../../reed-ep-dsp.js');
    const dsp3 = new ReedEpDSP({ params: params3 });
    const l3 = new Float32Array(channels3[0].length), r3 = new Float32Array(l3.length);
    let start3 = 0;
    for (const event of events3) {
      dsp3.renderStereo(l3, r3, start3, event.frame);
      dsp3.event(event);
      start3 = event.frame;
    }
    dsp3.renderStereo(l3, r3, start3);
    result.maxErrL3 = result.maxErrR3 = result.tremLrDiff = 0;
    for (let i = 0; i < l3.length; i++) {
      result.maxErrL3 = Math.max(result.maxErrL3, Math.abs(l3[i] - channels3[0][i]));
      result.maxErrR3 = Math.max(result.maxErrR3, Math.abs(r3[i] - channels3[1][i]));
      result.tremLrDiff = Math.max(result.tremLrDiff, Math.abs(l3[i] - r3[i]));
    }
    assert.equal(await page.locator('#phaserStereo').inputValue(), 'off');
    assert.equal(await page.locator('#reverbStereo').isChecked(), false);
    const events4 = [
      ...keys3.map((midi, i) => ({ frame: 29, type: 'on', midi, velocity: 120, id: i + 1 })),
      ...keys3.map((_, i) => ({ frame: 9600, type: 'off', id: i + 1 })),
    ];
    const frames4 = 32768;
    const channels4 = await page.evaluate(async ({ params, events, frames, tags }) => {
      const load = side => Promise.all(tags.map(async tag => {
        const response = await fetch('../../assets/spring-lut/kernel' + side + '_decay' + tag + '.f32');
        if (!response.ok) throw new Error(response.url + ': ' + response.status);
        return response.arrayBuffer();
      }));
      const [springKernels, a, b] = await Promise.all([load(''), load('A'), load('B')]);
      const render = async params => {
        const context = new OfflineAudioContext(2, frames, 48000);
        await context.audioWorklet.addModule('../../reed-ep-worklet-processor.js');
        const node = new AudioWorkletNode(context, 'reed-ep-worklet-processor', {
          numberOfInputs: 0, outputChannelCount: [2],
          processorOptions: { events, params, springKernels, springStereoKernels: { a, b } },
        });
        node.connect(context.destination);
        const output = await context.startRendering();
        return [Array.from(output.getChannelData(0)), Array.from(output.getChannelData(1))];
      };
      return { wet: await render(params), dry: await render({ ...params, reverbOn: false }) };
    }, { params: params4, events: events4, frames: frames4, tags: decayTags });
    const load4 = side => decayTags.map(tag => {
      const buffer = readFileSync(join(__dirname, '../../assets/spring-lut', kernelName(side, tag)));
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    });
    const dsp4 = new ReedEpDSP({ params: params4, springKernels: load4(''),
      springStereoKernels: { a: load4('A'), b: load4('B') } });
    const l4 = new Float32Array(frames4), r4 = new Float32Array(frames4);
    let start4 = 0;
    for (const event of events4) {
      dsp4.renderStereo(l4, r4, start4, event.frame);
      dsp4.event(event);
      start4 = event.frame;
    }
    dsp4.renderStereo(l4, r4, start4);
    result.maxErrL4 = result.maxErrR4 = result.phaserLrDiff = result.reverbTailLrDiff = 0;
    for (let i = 0; i < frames4; i++) {
      result.maxErrL4 = Math.max(result.maxErrL4, Math.abs(l4[i] - channels4.wet[0][i]));
      result.maxErrR4 = Math.max(result.maxErrR4, Math.abs(r4[i] - channels4.wet[1][i]));
      const dryDiff = channels4.dry[0][i] - channels4.dry[1][i];
      if (i < 9600) result.phaserLrDiff = Math.max(result.phaserLrDiff, Math.abs(dryDiff));
      if (i >= 19200)
        result.reverbTailLrDiff = Math.max(result.reverbTailLrDiff,
          Math.abs(channels4.wet[0][i] - channels4.wet[1][i] - dryDiff));
    }
    assert.equal(result.maxErrL4, 0);
    assert.equal(result.maxErrR4, 0);
    assert(result.phaserLrDiff > 0.02);
    assert(result.reverbTailLrDiff > 0);
    // Real panel commits the new controls to the live worklet.
    for (const key of ['autoOn', 'echoOn', 'echoStereo'])
      assert.equal(await page.locator('#' + key).isChecked(), false);
    assert.equal(await page.locator('#echoMode option').count(), 12);
    assert.equal(await page.locator('#autoModel option').count(), 3);
    await page.locator('#tremoloOn').uncheck();
    await page.locator('#reverbOn').uncheck();
    await page.locator('#autoModel').selectOption('vox');
    await page.locator('#autoOn').check();
    await page.locator('#echoMode').selectOption('11');
    await page.locator('#echoOn').check();
    await page.locator('#echoStereo').check();
    const live = await page.evaluate(async () => {
      const split = audioCtx.createChannelSplitter(2);
      const left = audioCtx.createAnalyser(), right = audioCtx.createAnalyser();
      masterBus.connect(split); split.connect(left, 0); split.connect(right, 1);
      const a = new Float32Array(left.fftSize), b = new Float32Array(right.fftSize);
      const capture = () => {
        left.getFloatTimeDomainData(a); right.getFloatTimeDomainData(b);
        let power = 0, difference = 0;
        for (let i = 0; i < a.length; i++) {
          power += a[i] ** 2 + b[i] ** 2; difference += (a[i] - b[i]) ** 2;
        }
        return { power: Math.sqrt(power / a.length), difference: Math.sqrt(difference / a.length) };
      };
      const wait = ms => new Promise(r => setTimeout(r, ms));
      noteOn(60, 1); await wait(120); noteOff(60); await wait(100);
      const tail = capture();
      noteOffAll(); await wait(120);
      const afterPanic = capture();
      masterBus.disconnect(split); split.disconnect();
      return { tail, afterPanic };
    });
    assert(live.tail.power > .0003 && live.tail.difference > .0001);
    assert.deepEqual(live.afterPanic, { power: 0, difference: 0 });
    result.newUnitsLive = live;

    const params5 = { autoOn: true, autoModel: 'moog', autoMix: .8, autoAmount: .6,
      echoOn: true, echoMode: '11', echoIntensity: .63, echoStereo: true };
    const events5 = [
      { frame: 29, type: 'on', midi: 60, velocity: 105, id: 1 },
      { frame: 2400, type: 'off', id: 1 },
      { frame: 19999, type: 'panic' },
    ];
    const frames5 = 32768;
    const channels5 = await page.evaluate(async ({ params5, events5, frames5 }) => {
      const render = async params => {
        const ctx = new OfflineAudioContext(2, frames5, 48000);
        await ctx.audioWorklet.addModule('../../reed-ep-worklet-processor.js');
        const node = new AudioWorkletNode(ctx, 'reed-ep-worklet-processor', {
          numberOfInputs: 0, outputChannelCount: [2], processorOptions: { events: events5, params },
        });
        node.connect(ctx.destination);
        const a = await ctx.startRendering();
        return [Array.from(a.getChannelData(0)), Array.from(a.getChannelData(1))];
      };
      return { active: await render(params5), dry: await render({ autoOn: false, echoOn: false }) };
    }, { params5, events5, frames5 });
    const d5 = new ReedEpDSP({ params: params5 });
    const l5 = new Float32Array(frames5), r5 = new Float32Array(frames5);
    let prev5 = 0;
    for (const e of events5) {
      d5.renderStereo(l5, r5, prev5, e.frame); d5.event(e); prev5 = e.frame;
    }
    d5.renderStereo(l5, r5, prev5);
    let maxErrL5 = 0, maxErrR5 = 0, autoDiff = 0, echoTail = 0, stereo5 = 0, panic5 = 0;
    for (let i = 0; i < frames5; i++) {
      const l = channels5.active[0][i], r = channels5.active[1][i];
      maxErrL5 = Math.max(maxErrL5, Math.abs(l - l5[i]));
      maxErrR5 = Math.max(maxErrR5, Math.abs(r - r5[i]));
      if (i < 2400) autoDiff = Math.max(autoDiff, Math.abs(l - channels5.dry[0][i]));
      if (i > 9700 && i < 19999) echoTail = Math.max(echoTail, Math.abs(l));
      stereo5 = Math.max(stereo5, Math.abs(l - r));
      if (i >= 19999) panic5 = Math.max(panic5, Math.abs(l), Math.abs(r));
    }
    assert.equal(maxErrL5, 0); assert.equal(maxErrR5, 0); assert.equal(panic5, 0);
    assert(autoDiff > .005 && echoTail > .001 && stereo5 > .001);
    result.newUnitsOffline = { maxErrL5, maxErrR5, autoDiff, echoTail, stereo5, panic5 };
    assert.deepEqual(errors, []);
    assert.equal(result.rate,48000);
    assert(result.held > 0.01 && result.pedaled > 0.01 && result.released < .0001);
    assert(result.repeated > 0.01 && result.panic === 0);
    assert(result.tremolo > 0.005 && result.mutedLevel === 0 && result.restoredLevel > 0.005 && result.tremoloPanic === 0);
    assert(result.springTail > .00001 && result.springPanic === 0);
    assert.equal(result.unsupported,false);
    assert.equal(result.maxErr,0);
    assert.equal(result.stereoErr,0);
    assert.equal(result.maxErrL,0);
    assert.equal(result.maxErrR,0);
    assert(result.lrDiff > 0.02, 'stereo chorus channels do not differ in the browser render');
    assert.equal(result.maxErrL3,0);
    assert.equal(result.maxErrR3,0);
    assert(result.tremLrDiff > 0.02, 'stereo tremolo channels do not differ in the browser render');
    console.log(br.version(), JSON.stringify(result));
  } finally {await br.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
