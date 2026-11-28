// Real-time side of the LUT approach: uniform partitioned convolution
// over the precomputed impulse-response table.
//
// Structure (partition S = 1024, FFT 2S, overlap-save):
//  - the FDL holds spectra of 2S input windows with hop S (window q is
//    input blocks q and q+1 concatenated);
//  - when input block n completes, window n-1 becomes available and the
//    output block n is fully determined: Y = sum_p FDL[n-1-p] * H[p];
//  - that multiply-accumulate (P ~ 235 partitions) is spread evenly over
//    the S/128 callbacks of the following block, then one IFFT produces
//    the output block, which is emitted during block n+2.
// Fixed wet-path pipeline delay: 2S samples (2048 @ 48 kHz = 42.7 ms),
// stated openly in the report; non-uniform partitioning would cut it
// to ~one callback block at higher implementation complexity.
// The kernel is the summed two-spring IR for one decay setting
// ("kernel table"); per-spring IRs are kept in the LUT alongside it.
import { fft } from './fft.mjs';

export class PartitionedConvolver {
  constructor(ir, { partition = 1024, block = 128 } = {}) {
    this.S = partition;
    this.F = 2 * partition;
    this.block = block;
    const S = this.S, F = this.F;
    this.P = Math.ceil(ir.length / S);
    this.H = [];
    const re = new Float64Array(F), im = new Float64Array(F);
    for (let p = 0; p < this.P; p++) {
      re.fill(0); im.fill(0);
      const n = Math.min(S, ir.length - p * S);
      for (let i = 0; i < n; i++) re[i] = ir[p * S + i];
      fft(re, im, false);
      this.H.push({ re: re.slice(), im: im.slice() });
    }
    this.fdl = new Map(); // window start block -> spectrum of [block, block+1]
    this.inBuf = new Float64Array(S);
    this.prevBuf = new Float64Array(S);
    this.inPos = 0;
    this.blockIndex = -1; // most recently completed input block
    this.outQueue = [];
    this.outPos = 0;
    this.job = null; // { outBlock, pNext, Yre, Yim }
    this.chunk = Math.ceil(this.P / (S / block));
  }

  // Process one `block`-sample quantum. input/output are Float32Array(block).
  process(input, output) {
    const S = this.S, F = this.F;
    // 1) Emit from the output queue (zeros until the pipeline fills).
    for (let i = 0; i < this.block; i++) {
      const head = this.outQueue[0];
      output[i] = head ? head[this.outPos] : 0;
      if (head && ++this.outPos === S) { this.outQueue.shift(); this.outPos = 0; }
    }
    // 2) Spread the current partition job over this quantum.
    if (this.job) {
      const { outBlock, Yre, Yim } = this.job;
      const end = Math.min(this.P, this.job.pNext + this.chunk);
      for (let p = this.job.pNext; p < end; p++) {
        const spec = this.fdl.get(outBlock - 1 - p);
        if (!spec) continue;
        const H = this.H[p];
        const sr = spec.re, si = spec.im, hr = H.re, hi = H.im;
        for (let bin = 0; bin < F; bin++) {
          Yre[bin] += sr[bin] * hr[bin] - si[bin] * hi[bin];
          Yim[bin] += sr[bin] * hi[bin] + si[bin] * hr[bin];
        }
      }
      this.job.pNext = end;
    }
    // 3) Accumulate input; on block completion, finalise the job (IFFT),
    //    publish the new window spectrum, and start the next job.
    this.inBuf.set(input, this.inPos);
    this.inPos += this.block;
    if (this.inPos === S) {
      this.inPos = 0;
      this.blockIndex++;
      if (this.job) {
        const { Yre, Yim } = this.job;
        fft(Yre, Yim, true);
        const blk = new Float32Array(S);
        for (let i = 0; i < S; i++) blk[i] = Yre[S + i]; // overlap-save: last S
        this.outQueue.push(blk);
        this.job = null;
      }
      const re = new Float64Array(F), im = new Float64Array(F);
      re.set(this.prevBuf, 0);
      re.set(this.inBuf, S);
      fft(re, im, false);
      this.fdl.set(this.blockIndex - 1, { re, im });
      for (const key of this.fdl.keys()) if (key < this.blockIndex - 1 - this.P) this.fdl.delete(key);
      this.prevBuf.set(this.inBuf);
      this.job = { outBlock: this.blockIndex, pNext: 0, Yre: new Float64Array(F), Yim: new Float64Array(F) };
    }
  }
}
