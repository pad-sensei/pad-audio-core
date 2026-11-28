// Minimal iterative radix-2 FFT (complex, Float64Array re/im pairs).
export function fft(re, im, invert) {
  const n = re.length;
  if (im.length !== n || (n & (n - 1)) !== 0) throw new Error('fft: bad length');
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (invert ? 2 : -2) * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < half; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + half] * cwr - im[i + k + half] * cwi;
        const vi = re[i + k + half] * cwi + im[i + k + half] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + half] = ur - vr; im[i + k + half] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

// Linear convolution truncated to x.length (overlap-add, FFT based).
export function convolveSame(x, h) {
  const out = new Float64Array(x.length);
  const chunk = 8192;
  const F = nextPow2(chunk + h.length);
  const hr = new Float64Array(F), hi = new Float64Array(F);
  for (let i = 0; i < h.length; i++) hr[i] = h[i];
  fft(hr, hi, false);
  const xr = new Float64Array(F), xi = new Float64Array(F);
  for (let start = 0; start < x.length; start += chunk) {
    xr.fill(0); xi.fill(0);
    const n = Math.min(chunk, x.length - start);
    for (let i = 0; i < n; i++) xr[i] = x[start + i];
    fft(xr, xi, false);
    for (let i = 0; i < F; i++) {
      const r = xr[i] * hr[i] - xi[i] * hi[i];
      xi[i] = xr[i] * hi[i] + xi[i] * hr[i];
      xr[i] = r;
    }
    fft(xr, xi, true);
    const lim = Math.min(x.length - start, n + h.length - 1);
    for (let i = 0; i < lim; i++) out[start + i] += xr[i];
  }
  return out;
}
