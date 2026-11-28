import { ReedEpDSP, REED_EP_RATE } from './reed-ep-dsp.js';

class ReedEpProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    if (sampleRate !== REED_EP_RATE) throw new Error('リード EP requires 48 kHz');
    const { speaker, params, events = [], springKernels, cabinetKernel } = options.processorOptions || {};
    this.dsp = new ReedEpDSP({ speaker, params, springKernels, cabinetKernel });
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
    const out = channels[0];
    if (!out) return true;
    let offset = 0;
    while (this.events.length && this.events[0].frame < currentFrame + out.length) {
      const event = this.events.shift();
      const next = Math.max(offset, event.frame - currentFrame);
      this.dsp.render(out, offset, next);
      this.dsp.event(event);
      offset = next;
    }
    this.dsp.render(out, offset);
    for (let i = 1; i < channels.length; i++) channels[i].set(out);
    return true;
  }
}
registerProcessor('reed-ep-worklet-processor', ReedEpProcessor);
