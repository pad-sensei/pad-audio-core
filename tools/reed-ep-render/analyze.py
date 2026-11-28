"""Read local float WAVs, measure note features, optionally match a private reference."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile

RATE = 48000
EPS = 1e-12

def read(path):
    rate, y = wavfile.read(path)
    if rate != RATE or y.dtype.kind != 'f':
        raise ValueError(f'{path}: expected 48 kHz floating-point WAV')
    return np.asarray(y, dtype=float).reshape(len(y), -1)

def db(x):
    return 20 * np.log10(max(float(x), EPS))

def rms(x):
    return np.sqrt(np.mean(x*x))

def features(y, midi, off=388800, pickup=False):
    # Analysis uses channel powers, not stereo summation.
    f0 = 440 * 2**((midi-69)/12)
    envelope = np.sqrt(np.mean(y*y, axis=1))
    smooth = np.sqrt(np.convolve(envelope**2, np.ones(48)/48, 'same'))
    floor = rms(envelope[:int(.09*RATE)])
    above = smooth[4800:9600] > max(EPS, floor*10**(12/20), 1e-7)
    start = np.flatnonzero(np.convolve(above.astype(int), np.ones(24, dtype=int), 'valid') == 24)
    if not len(start):
        return {}
    start = 4800 + start[0]
    peak_i = int(np.argmax(envelope[start:start+1200]))
    peak = envelope[start+peak_i]
    rise = []
    for level in (.1, .9):
        rise.append(np.argmax(envelope[start:start+peak_i+1] >= peak*level))
    body = y[start+1200:start+7200]
    window = np.hanning(8192)
    fft_freq = np.fft.rfftfreq(32768, 1/RATE)
    fft = np.sum(abs(np.fft.rfft(y[start+1200:start+9392]*window[:,None], 32768,axis=0))**2, axis=1)
    idx = np.flatnonzero((fft_freq > f0*.93) & (fft_freq < f0*1.07))
    if not len(idx):
        return {}
    p = idx[np.argmax(fft[idx])]
    lo, mid, hi = np.log(np.maximum(fft[p-1:p+2], EPS))
    f = (p + (0.5*(lo-hi)/(lo-2*mid+hi) if lo-2*mid+hi else 0)) * RATE/32768
    def harmonics(segment, freq):
        t = np.arange(len(segment))/RATE
        w = np.hanning(len(segment))
        return [np.sqrt(np.mean(abs((w*np.exp(-2j*np.pi*freq*j*t)) @ segment)**2))*2/w.sum()
                for j in (1,2,3)]
    def ratios(z):
        return [db(q/z[0]) if z[0] > max(EPS, floor*3.16) and q > max(EPS, floor*3.16)
                else None for q in z[1:]]
    z = harmonics(body, f)
    result = {'onset_ms': (start-4800)*1000/RATE, 'peak_ms': peak_i*1000/RATE,
              'peak_db': db(peak), 'rise_10_90_ms': (rise[1]-rise[0])*1000/RATE,
              'body_rms_db': db(rms(body)), 'f0_hz': float(f),
              'h2_h1_db': ratios(z)[0], 'h3_h1_db': ratios(z)[1]}
    freq = np.fft.rfftfreq(2048, 1/RATE)
    for i in range(5):
        seg = y[start+i*480:start+(i+1)*480]
        w = np.hanning(len(seg))
        power = np.mean(abs(np.fft.rfft(seg*w[:,None], 2048, axis=0))**2, axis=1)
        power[1:-1] *= 2
        power /= 2048 * np.sum(w*w)
        result[f'attack_{i*10}ms_centroid_hz'] = np.dot(power, freq)/power.sum() if power.sum() > EPS else None
        for a,b in [(80,400),(400,2000),(2000,8000)]:
            result[f'attack_{i*10}ms_{a}_{b}Hz_db'] = db(np.sqrt(power[(freq>=a)&(freq<b)].sum()))
    times = np.arange(.15, 7.9, .125)
    n = min(8192, max(4800, round(6*RATE/f)))
    amps = np.array([harmonics(y[start+round(t*RATE):start+round(t*RATE)+n], f) for t in times])
    onset_decay = np.argmax(amps[:,0])
    keep = (np.arange(len(times)) >= onset_decay) & (amps[:,0] > max(EPS, 3.162*floor))
    if sum(keep) >= 3:
        result['hold_db_s'] = np.polyfit(times[keep], 20*np.log10(amps[keep,0]), 1)[0]
    for t in (.15, .65, 1.15, 2.15, 4.15, 6.15):
        h2,h3 = ratios(amps[np.argmin(abs(times-t))])
        result[f'h2_h1_{t:.2f}s_db'], result[f'h3_h1_{t:.2f}s_db'] = h2,h3
    # Coherent demodulation avoids treating the next zero crossing as a 20 dB drop.
    t = np.arange(len(y))/RATE
    period = max(8, round(RATE/f))
    w = np.hanning(period)
    def amplitude(frame):
        lo = frame-period//2
        hi = lo+period
        z = (w*np.exp(-2j*np.pi*f*t[lo:hi]))@y[lo:hi]
        return 2*np.sqrt(np.mean(abs(z)**2))/w.sum()
    ref = amplitude(off-period//2)
    if ref*.1 > max(EPS, floor*3.162) and not pickup:
        end = next((i for i in range(off, min(len(y)-period, off+RATE), 48)
                    if amplitude(i) <= ref*.1), None)
        result['release_20db_ms'] = (end-off)*1000/RATE if end is not None else None
    return result

def table(path, rows):
    columns = list(dict.fromkeys(key for row in rows for key in row))
    with path.open('w', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)

def main():
    p = argparse.ArgumentParser()
    p.add_argument('output', type=Path)
    p.add_argument('--reference', type=Path, help='Separate local reference directory with matching WAV names')
    args = p.parse_args()
    d = args.output
    meta = json.loads((d/'conditions.json').read_text())
    rows = []
    refs = []
    for case in meta['cases']:
        name = case['name']
        tag = {key: case[key] for key in ('name', 'group')}
        y = read(d/(name+'.wav'))
        tag['peak_dbfs'] = db(np.max(np.abs(y)))
        if 'midi' in case:
            rows.append({**tag,'midi':case['midi'],'velocity':case['velocity'],**features(y,case['midi'])})
            if args.reference and (args.reference/(name+'.wav')).is_file():
                ref_audio = read(args.reference/(name+'.wav'))
                refs.append({**tag, 'peak_dbfs': db(np.max(np.abs(ref_audio))),
                             **features(ref_audio, case['midi'])})
        else:
            rows.append({**tag, 'rms_dbfs': db(rms(y))})
    for v in (30, 65, 120):
        name = f'C4_v{v}_pickup'
        rows.append({'name':name,'group':'pickup-before-HP','midi':60,'velocity':v,
                     **features(read(d/(name+'.wav')),60,pickup=True)})
    table(d/'features.csv', rows)
    for note in ('C6', 'C7'):
        a = read(d/f'{note}_v120.wav')[6000:12000,0]
        b = read(d/f'{note}_v120_8x.wav')[6000:12000,0]
        print(f'{note} 48k vs 8x+LP, residual/signal {db(rms(a-b)/rms(b)):.2f} dB (not isolated alias)')
    if args.reference:
        table(d/'reference-features.csv', refs)
        ref = next((r for r in refs if r['name']=='C4_v65' and 'body_rms_db' in r), None)
        if ref is None:
            raise ValueError('Reference needs measurable C4_v65.wav')
        model = next(r for r in rows if r['name']=='C4_v65')
        scale = 10**((ref['body_rms_db']-model['body_rms_db'])/20)
        targets = [(read(d/(c['name']+'.wav'))*scale,c['name']) for c in meta['cases']]
        refs_audio = [(read(args.reference/(c['name']+'.wav')),c['name']) for c in meta['cases']
                      if (args.reference/(c['name']+'.wav')).is_file()]
        ceiling = max(float(np.max(np.abs(y))) for y,_ in targets+refs_audio)
        attenuation = min(1,10**(-3/20)/ceiling)
        local_compare = args.reference/'matched'
        local_compare.mkdir(exist_ok=True)
        for label, sounds in [('model', targets), ('reference', refs_audio)]:
            for y, name in sounds:
                wavfile.write(local_compare/f'{name}_{label}.wav', RATE, (attenuation*y).astype('float32'))
        print(f'One model gain {scale:.6g}; common attenuation {attenuation:.6g}')

if __name__ == '__main__':
    main()
