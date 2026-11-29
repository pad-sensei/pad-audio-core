// Classic-script bridge. One node and one connection per AudioContext.
const reedEpContexts = new WeakMap();
function reedEpWorkletInit(ctx, masterDest) {
  if (ctx?.sampleRate !== 48000 || !ctx.audioWorklet) return Promise.resolve(false);
  const existing = reedEpContexts.get(ctx);
  if (existing) return existing.ready;
  const state = { node: null, nextId: 0, params: {} };
  const base = window.AUDIO_CORE_BASE || 'audio-core/';
  state.ready = Promise.resolve().then(async () => {
    await ctx.audioWorklet.addModule(base + 'reed-ep-worklet-processor.js?v=' + (window.APP_VERSION || Date.now()));
    const node = new AudioWorkletNode(ctx, 'reed-ep-worklet-processor', {
      numberOfInputs: 0, outputChannelCount: [2],
    });
    node.onprocessorerror = () => { state.node = null; state.ready = Promise.resolve(false); };
    // GR meter feed from the processor, forwarded to the page as a
    // 'reedep-gr' window event ({ current, peak } in dB).
    node.port.onmessage = ({ data }) => {
      if (data?.type === 'grMeter')
        window.dispatchEvent(new CustomEvent('reedep-gr', { detail: data }));
    };
    node.connect(masterDest);
    state.node = node;
    if (Object.keys(state.params).length) reedEpPost(ctx, { type: 'params', params: state.params });
    // Spring LUT kernels (raw float32, 48 kHz) are fetched here and
    // handed to the processor. Until they arrive — or if they cannot
    // be loaded — the reverb stays silent; the dry path is unaffected.
    (async () => {
      try {
        const names = ['kernel_decay030.f32', 'kernel_decay050.f32', 'kernel_decay085.f32', 'kernel_decay100.f32'];
        const kernels = await Promise.all(names.map(async name => {
          const response = await fetch(base + 'assets/spring-lut/' + name);
          if (!response.ok) throw new Error(name + ': ' + response.status);
          return response.arrayBuffer();
        }));
        node.port.postMessage({ type: 'springKernels', kernels }, kernels);
      } catch (error) {
        console.warn('リード EP spring LUT unavailable', error);
      }
    })();
    // Optional A/B returns. Failed loads leave the mono LUT path available.
    (async () => {
      try {
        const load = side => Promise.all(['030', '050', '085', '100'].map(async tag => {
          const name = `kernel${side}_decay${tag}.f32`;
          const response = await fetch(base + 'assets/spring-lut/' + name);
          if (!response.ok) throw new Error(name + ': ' + response.status);
          return response.arrayBuffer();
        }));
        const [kernelsA, kernelsB] = await Promise.all([load('A'), load('B')]);
        node.port.postMessage({ type: 'springStereoKernels', kernelsA, kernelsB }, [...kernelsA, ...kernelsB]);
      } catch (error) {
        console.warn('リード EP stereo spring LUT unavailable; using mono', error);
      }
    })();
    // Cabinet IR kernel (raw float32, 48 kHz), fetched the same way.
    // Until it arrives — or if it cannot be loaded — the speaker
    // stage stays a bypass; the instrument never goes silent.
    (async () => {
      try {
        const response = await fetch(base + 'assets/speaker-cab/cabinet.f32');
        if (!response.ok) throw new Error('cabinet.f32: ' + response.status);
        const kernel = await response.arrayBuffer();
        node.port.postMessage({ type: 'cabinetKernel', kernel }, [kernel]);
      } catch (error) {
        console.warn('リード EP cabinet IR unavailable', error);
      }
    })();
    return true;
  }).catch(error => {
    console.warn('リード EP unavailable', error);
    return false;
  });
  reedEpContexts.set(ctx, state);
  return state.ready;
}

function reedEpPost(ctx, event, frame = Math.round(ctx.currentTime * ctx.sampleRate)) {
  reedEpContexts.get(ctx)?.node?.port.postMessage({ ...event, frame });
}

function reedEpWorkletNoteOn(ctx, midi, velocity, gain) {
  const state = reedEpContexts.get(ctx);
  if (!state?.node || !Number.isInteger(midi) || midi < 33 || midi > 96 || !(velocity > 0)) return null;
  const id = ++state.nextId;
  reedEpPost(ctx, { type: 'on', midi, id, gain, velocity: Math.max(1, Math.min(127, Math.round(127 * velocity))) });
  return { cancel: () => reedEpPost(ctx, { type: 'off', id }) };
}

function reedEpWorkletSetParams(ctx, params) {
  const state = reedEpContexts.get(ctx);
  if (!state) return false;
  Object.assign(state.params, params);
  reedEpPost(ctx, { type: 'params', params });
  return true;
}
