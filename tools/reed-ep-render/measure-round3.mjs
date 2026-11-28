// Dump equal-length native / 8x reference inputs for analyze-round3.py.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [modulePath, output] = process.argv.slice(2);
if (!modulePath || !output) throw new Error('Usage: node measure-round3.mjs DSP_MODULE OUTPUT_RAW');
const { ReedEpDSP } = await import(pathToFileURL(modulePath).href);
const grid = new Set([33, 36, 52, 53, 60, 72, 84, 96]);
const buffers = [];
for (let midi = 33; midi <= 96; midi++) {
  for (const velocity of grid.has(midi) ? [30, 65, 95, 120] : [95, 120]) {
    for (const multiple of [1, 8]) {
      const rate = 48000 * multiple;
      const dsp = new ReedEpDSP({ evaluationRate: rate });
      const x = new Float32Array(rate / 5);
      const pickup = new Float32Array(x.length);
      dsp.event({ type: 'on', midi, velocity, id: 1 });
      dsp.render(x, 0, x.length, pickup);
      buffers.push(Buffer.from(x.buffer), Buffer.from(pickup.buffer));
    }
  }
}
writeFileSync(output, Buffer.concat(buffers));
