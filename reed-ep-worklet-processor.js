import { ReedEpDSP, REED_EP_RATE } from './reed-ep-dsp.js';

class ReedEpProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    if (sampleRate !== REED_EP_RATE) throw new Error('リード EP requires 48 kHz');
    const { speaker, params, events = [], springKernels, cabinetKernel } = options.processorOptions || {};
    this.dsp = new ReedEpDSP({ speaker, params, springKernels, cabinetKernel });
    this.grBlocks = 0;
    // Initial events support offline hosts without a MessagePort startup race.
    this.events = events.slice().sort((a, b) => a.frame - b.frame);
    this.port.onmessage = ({ data }) => {
      // Spring LUT kernels arrive out of band (fetched by the engine);
      // they are not timeline events.
      if (data.type === 'springKernels') {
        this.dsp.setSpringKernels(data.kernels);
        return;
      }
      // The cabinet IR kernel arrives the same way.
      if (data.type === 'cabinetKernel') {
        this.dsp.setCabinetKernel(data.kernel);
        return;
      }
      // A panic invalidates pending events posted before it, including future notes.
      if (data.type === 'panic') this.events = this.events.filter(event => event.type === 'params');
      this.events.push(data);
      this.events.sort((a, b) => a.frame - b.frame);
    };
  }
  process(_inputs, [channels]) {
    const outL = channels[0];
    if (!outL) return true;
    // The DSP renders the stereo pair directly: with the CE-1
    // chorus's stereo mode on, the channels genuinely differ
    // (dry left, wet right); every other configuration is the
    // mono render duplicated, bit-identical. A single-channel
    // output falls back to the mono render, which is the pair's
    // left signal.
    const outR = channels[1] || null;
    const render = outR
      ? (from, to) => this.dsp.renderStereo(outL, outR, from, to)
      : (from, to) => this.dsp.render(outL, from, to);
    let offset = 0;
    while (this.events.length && this.events[0].frame < currentFrame + outL.length) {
      const event = this.events.shift();
      const next = Math.max(offset, event.frame - currentFrame);
      render(offset, next);
      this.dsp.event(event);
      offset = next;
    }
    render(offset, outL.length);
    for (let i = 2; i < channels.length; i++) channels[i].set(outL);
    // GR meter feed for the page (read-only): the dbx 160 stage's
    // current/peak gain reduction, posted every 8 blocks (~21 ms).
    if (++this.grBlocks >= 8) {
      this.grBlocks = 0;
      const { current, peak } = this.dsp.readGrMeter();
      this.port.postMessage({ type: 'grMeter', current, peak });
    }
    return true;
  }
}
registerProcessor('reed-ep-worklet-processor', ReedEpProcessor);
