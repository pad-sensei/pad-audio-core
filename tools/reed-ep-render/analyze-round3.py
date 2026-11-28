"""Aligned 48/384 kHz measurements. Requires NumPy and SciPy."""
import argparse
import csv
import numpy as np
from scipy.signal import resample_poly, windows

def ratio(num, den):
    return 10*np.log10(max(num / max(den, 1e-30), 1e-30))

def energy(x):
    return np.dot(x, x)

def centroid(x):
    power = abs(np.fft.rfft((x - x.mean()) * windows.hann(len(x)), n=8192))**2
    return np.dot(power, np.fft.rfftfreq(8192, 1/48000)) / power.sum()

def spectrum(x, f):
    t = np.arange(len(x)) / 48000
    freq = np.arange(1, min(10, int(23000/f))+1) * f
    phase = 2*np.pi*t[:, None]*freq
    w = windows.hann(len(x))
    # Simultaneous weighted fit separates harmonics at the low end.
    a = np.column_stack((np.ones(len(x)), np.sin(phase), np.cos(phase)))
    b = np.linalg.lstsq(a*w[:, None], x*w, rcond=None)[0]
    return b[1:len(freq)+1]**2 + b[len(freq)+1:]**2

def reference(x):
    # Linear-phase, centered 128-taps-per-phase FIR; no residual time shift.
    from scipy.signal import firwin
    return resample_poly(x, 1, 8, window=firwin(1025, 0.98/8, window=('kaiser', 12)))

def rows(raw):
    pos = 0
    for midi in range(33, 97):
        vs = (30,65,95,120) if midi in {33,36,52,53,60,72,84,96} else (95,120)
        for v in vs:
            x, p, high, hp = [raw[pos+a:pos+b].astype(float) for a,b in
                [(0,9600),(9600,19200),(19200,96000),(96000,172800)]]
            pos += 172800
            f = 440 * 2**((midi-69)/12)
            body = slice(1200,7200)
            h, ph = spectrum(x[body],f), spectrum(p[body],f)
            r, rp = reference(high), reference(hp)
            yield dict(midi=midi,v=v, attack_Hz=centroid(x[:1200]), body_Hz=centroid(x[body]),
                pickup_attack_Hz=centroid(p[:1200]),pickup_body_Hz=centroid(p[body]),
                THD_dB=ratio(sum(h[1:]),h[0]), pickup_THD_dB=ratio(sum(ph[1:]),ph[0]),
                attack_diff_dB=ratio(energy((x-r)[:1200]),energy(r[:1200])),
                body_diff_dB=ratio(energy((x-r)[body]),energy(r[body])),
                pickup_attack_diff_dB=ratio(energy((p-rp)[:1200]),energy(rp[:1200])),
                pickup_body_diff_dB=ratio(energy((p-rp)[body]),energy(rp[body])),
                **{f'H{i+1}_dB':ratio(y,h[0]) for i,y in enumerate(h) if i})
    assert pos == len(raw)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input')
    parser.add_argument('output')
    args = parser.parse_args()
    data = list(rows(np.memmap(args.input, dtype='<f4', mode='r')))
    with open(args.output,'w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(data[0]))
        writer.writeheader()
        writer.writerows(data)
