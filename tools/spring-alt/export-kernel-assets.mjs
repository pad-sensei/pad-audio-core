// Export the LUT kernels as raw float32 files the worklet engine can
// fetch (assets/spring-lut/). The WAV files in build/wurli-spring-alt/
// lut/ stay the canonical form; these are byte-identical sample data
// without the WAV container. Re-run after regenerating the LUT.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav } from './audioutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
const lutDir = join(root, 'build', 'wurli-spring-alt', 'lut');
const outDir = join(here, '..', '..', 'assets', 'spring-lut');
mkdirSync(outDir, { recursive: true });
const manifest = {
  source: 'build/wurli-spring-alt/lut/kernel_decay{030,050,085,100}.wav',
  stereoSources: 'build/wurli-spring-alt/lut/ir_spring{A,B}_decay{030,050,085,100}.wav',
  format: 'float32 LE, mono, 48000 Hz, no header',
  files: {},
};
for (const side of ['', 'A', 'B']) for (const tag of ['030', '050', '085', '100']) {
  const { rate, samples } = readWav(join(lutDir, `${side ? 'ir_spring' + side : 'kernel'}_decay${tag}.wav`));
  if (rate !== 48000) throw new Error('unexpected rate ' + rate);
  const buf = Buffer.alloc(samples.length * 4);
  for (let i = 0; i < samples.length; i++) buf.writeFloatLE(samples[i], i * 4);
  const name = `kernel${side}_decay${tag}.f32`;
  writeFileSync(join(outDir, name), buf);
  manifest.files[name] = { samples: samples.length, seconds: samples.length / rate };
  console.log('WROTE', name, samples.length);
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('DONE', outDir);
