const assert = require('node:assert/strict');
const { chromium } = require(process.env.REED_PLAYWRIGHT || 'playwright');
(async () => {
  const br = await chromium.launch({executablePath:process.env.REED_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  try {
    const page = await br.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.REED_AUDITION_URL || 'http://127.0.0.1:8768/tools/reed-ep-render/');
    await page.getByRole('button', {name:'試奏開始'}).click();
    await page.getByText('試奏できます').waitFor({timeout:10000});
    assert.equal(await page.locator('#tremoloOn').isChecked(), false);
    assert.equal(await page.locator('#speaker').isChecked(), false);
    assert.equal(await page.locator('#reverbOn').isChecked(), false);
    assert.equal(await page.locator('#reverbAmount').inputValue(), '0.5');
    assert.equal(await page.locator('#reverbDecay').inputValue(), '0.5');
    const result = await page.evaluate(async () => {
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
      return {rate:audioCtx.sampleRate, held,pedaled,released,repeated,panic,tremolo,mutedLevel,restoredLevel,tremoloPanic,springTail,springPanic,unsupported,maxErr,stereoErr,maxErrL,maxErrR,lrDiff};
    });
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
    console.log(br.version(), JSON.stringify(result));
  } finally {await br.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
