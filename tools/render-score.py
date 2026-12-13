# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "soundfile", "imageio-ffmpeg"]
# ///
"""铁血旌旗 • 100 BPM, D minor. Run with uv run tools/render-score.py PATH_TO_SAMPLES."""
from functools import cache
from pathlib import Path
import subprocess
import sys

import imageio_ffmpeg
import numpy as np
from scipy import signal
import soundfile as sf

BANK = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[1] / 'audio'
SR, BEAT = 32000, 0.6

# Concert MIDI pitches, verified against the recordings (octave naming varies).
PATCH = {
    'bass': ('CelloEns_susvib_C1_v1_1', 36),
    'cello': ('CelloEns_susvib_C3_v1_1', 60),
    'bows': ('CelloEns_spic_C1_v2_5', 36),
    'spicc': ('CelloEns_spic_C3_v2_4', 60),
    'viola': ('VlnEns_susVib_D3_v1', 62),
    'violin': ('VlnEns_susVib_A3_v2', 69),
    'flute': ('LDFlute_expvib_D4_v1_1', 74),
    'harp': ('KSHarp_A4_mf1', 69),
    'horn': ('MOHorn_sus_C3_v2_1', 60),
    'call': ('MOHorn_sus_C3_v3_1', 60),
    'brass': ('7TbnEns_Sus_Bb2_fff', 46),
    'stab': ('7TbnEns_Stac_Bb2_mf_2', 46),
    'trumpet': ('trumpet_loud_F5_1', 77),
    'tuba': ('Tuba2_sus_A#0_v3_1', 34),
    'drum': ('timpani_3_hit_fff4', 50),
    'snare': ('snare3_f_1', 60),
    'cym': ('cymbal_crash1_ff3', 60),
    'bell': ('glock_medium_C6_01', 96),
}


@cache
def sample(part):
    raw, rate = sf.read(BANK / (PATCH[part][0] + '.wav'), always_2d=True, dtype='float32')
    wave = raw.mean(axis=1)
    first = np.argmax(abs(wave) > abs(wave).max() * .035)
    wave = wave[max(0, first - int(.012 * rate)):]
    power = np.sqrt(np.mean(wave[:rate] ** 2))
    return wave / max(power, abs(wave).max() / 9), rate


@cache
def pitch(part, key):
    wave, rate = sample(part)
    ratio = SR / rate * 2 ** ((PATCH[part][1] - key) / 12)
    return signal.resample_poly(wave[:rate*6], round(512 * ratio), 512)


def note(part, key, at, length, volume, pan=0):
    wave = pitch(part, key)
    pos = round(SR * (BEAT * at + rng.uniform(0, .016)))
    n = min(len(wave), round(SR * length * BEAT), len(mix) - pos)
    env = np.ones(n, dtype='float32')
    fade = min(round(.17 * SR), n // 3)
    env[:96] = np.linspace(0, 1, 96)
    env[-fade:] = np.linspace(1, 0, fade)
    if length >= 2 and part in ('violin', 'viola', 'horn', 'bass', 'call'):
        env *= .76 + .28 * np.sin(np.linspace(0, np.pi, n))
    voice = wave[:n] * env * volume * rng.uniform(.95, 1.05)
    mix[pos:pos+n] += voice[:, None] * np.sqrt([1-pan, 1+pan])


# One bar per chord. Each melody entry is a sequence of (pitch, beats) pairs.
CHORDS = {
    'd': (38, 53, 57, 62), 'b': (34, 53, 58, 62), 'F': (41, 53, 57, 60),
    'C': (36, 52, 55, 60), 'g': (31, 50, 55, 58), 'A': (33, 52, 57, 61),
    'a': (33, 52, 57, 60), 'D': (38, 54, 57, 62)
}
CHANGES = 'dbFCgbdA' 'dbCFgbaa' 'bgdCbgCA' 'dbFCgbdA'
THEME = [
    [(62,1.5),(65,.5),(69,2)], [(70,1),(69,.5),(65,.5),(62,2)],
    [(60,1),(65,1),(69,1.5),(72,.5)], [(67,3),(64,1)],
    [(62,1.5),(67,.5),(70,1),(69,1)], [(65,2),(62,1),(65,1)],
    [(69,1),(65,.5),(64,.5),(62,1),(57,1)], [(61,2.5),(57,.5),(60,.5),(61,.5)],
    [(62,2),(69,1),(72,1)], [(74,1.5),(72,.5),(70,1),(65,1)],
    [(67,1.5),(64,.5),(60,1),(64,1)], [(65,3),(69,1)],
    [(70,1),(69,.5),(67,.5),(62,2)], [(65,2),(70,1),(74,1)],
    [(72,1.5),(69,.5),(64,2)], [(0,2),(57,1),(60,1)],
    [(62,3),(65,1)], [(67,2),(70,2)], [(69,2.5),(65,.5),(62,1)], [(64,3),(60,1)],
    [(58,1),(62,1),(65,2)], [(67,1.5),(69,.5),(70,2)],
    [(72,1),(67,1),(64,1),(67,1)], [(69,2),(73,2)],
    [(74,1.5),(72,.5),(69,1),(65,1)], [(70,1.5),(69,.5),(65,2)],
    [(69,1),(72,1),(77,1.5),(76,.5)], [(72,2),(67,1),(64,1)],
    [(67,1),(70,1),(74,1),(72,1)], [(70,1.5),(65,.5),(62,1),(65,1)],
    [(69,1),(65,1),(62,2)], [(64,1.5),(61,.5),(57,2)]
]


def harmony(chord, at, length, power):
    root, low, mid, top = CHORDS[chord]
    note('bass', root, at, length+.2, .35, .2)
    note('cello', low, at, length+.1, .18, .35)
    note('viola', mid, at, length+.25, .16, -.22)
    note('violin', top+12, at, length+.1, .095, -.46)
    if power:
        note('tuba', root, at, length, .19)
        note('brass', root+12, at, length*.65, .07*power, .32)


def march(level):
    for bar, (chord, melody) in enumerate(zip(CHANGES, THEME, strict=True)):
        root, low, mid, top = CHORDS[chord]
        at = bar*4
        # Thinner middle eight, then the full ensemble in the last eight bars.
        bridge = 16 <= bar < 24
        harmony(chord, at, 4, level)
        pos = at
        for key, beats in melody:
            if key and (level or bar % 8 not in (3, 6)):
                lead = 'flute' if bridge else ('horn' if not level else 'call')
                note(lead, key + (12 if bridge else 0), pos, beats+.09, .52, -.13)
                if level:
                    note('violin', key+12, pos+.025, beats+.1, .115*level, -.41)
                if level == 2 and (bar < 8 or bar >= 24):
                    note('trumpet', key+12, pos, beats, .16, .18)
            pos += beats
        if not level or bridge:
            for j, key in enumerate([low, mid, top, mid+12, low+12, top]):
                note('harp', key, at+j*.5, 2.2, .18 if j == 0 else .11, -.25)
        if level:
            for j, key in enumerate([root, root+12, mid, low, root, mid, top, mid]):
                if bridge and j % 2: continue
                note('bows' if key < 46 else 'spicc', key, at+j*.5, .79,
                     [.29,.13,.16,.24,.17,.14,.23,.12][j], .1)
                if level == 2 and not bridge:
                    note('spicc', key+12 if key < 50 else key, at+j*.5+.25, .42, .10, -.32)
            for j in ([0, 2.5] if level == 1 else [0, 1.5, 2.5, 3.5]):
                note('stab', root+12, at+j, .84, .15, .29)
        if level or bar % 2 == 0:
            note('drum', root+5, at, 3, .44 if level else .21)
        if level:
            note('drum', root+12, at+2.5, 1.8, .26)
            if level == 2: note('drum', root+5, at+1.5, 1.9, .29)
        if level or bar % 4 == 3:
            for j in ([1, 3, 3.75] if level < 2 else [1, 1.75, 2.75, 3, 3.5, 3.75]):
                note('snare', 57+bar%3, at+j, .9, (.12 if j % 1 == 0 else .055) * (level or .5), .25)
        if bar % 8 == 0:
            note('cym', 57, at, 6, .115 if level else .04, .43)
            note('bell', top+24, at, 4, .065, -.37)


def ending(name):
    progression, line = {
        'win': ('bCD', [62,65,70,72,74]),
        'loss': ('gbd', [70,67,65,62,57]),
        'draw': ('bCd', [65,62,64,67,62])
    }[name]
    for chord, at, dur in zip(progression, [0,2,4], [2,2,4.5]):
        harmony(chord, at, dur, 2 if name == 'win' else 0)
        note('drum', CHORDS[chord][0]+5, at, 3, .38 if name == 'win' else .17)
    for i, key in enumerate(line):
        note('call' if name == 'win' else 'horn', key, i, 4 if i == 4 else 1.1, .54)
        if name == 'win':
            note('trumpet', key+12, i, 4 if i == 4 else 1, .23, -.3)
    if name == 'win': note('cym', 60, 4, 7, .19, .4)


def render(name, level=None):
    global mix, rng
    rng = np.random.default_rng(172)
    cue = name in ('charge', 'capture')
    frames = round(SR * (2.4 if cue else 76.8 if level is not None else 7.2))
    mix = np.zeros((frames+SR*5, 2), 'float32')
    if cue:
        line = [57,57,62] if name == 'charge' else [62,65,69]
        for i, key in enumerate(line):
            note('call', key, i*.5, 1.6 if i == 2 else .56, .5)
            note('stab', key-12, i*.5, .7, .16)
        note('drum', 43, 0, 2, .51)
    elif level is not None: march(level)
    else: ending(name)
    # Stereo room, then fold the decay back over the downbeat of the loop.
    for channel in mix.T:
        t = np.arange(SR*2) / SR
        impulse = rng.normal(size=t.size) * np.exp(-t*3.3)
        impulse[:int(.027*SR)] = 0
        impulse = signal.sosfilt(signal.butter(2, 5300, fs=SR, output='sos'), impulse)
        channel += signal.oaconvolve(channel, impulse * (.44 / np.linalg.norm(impulse)))[:len(mix)]
    if level is not None: mix[:len(mix)-frames] += mix[frames:]
    mix = mix[:frames]
    if level is None: mix[-SR:] *= np.linspace(1,0,SR)[:,None]
    mix = signal.sosfilt(signal.butter(2, 36, 'highpass', fs=SR, output='sos'), mix, axis=0)
    rms = .10 if level == 0 else .128
    mix = .86*np.tanh(mix * (rms / np.sqrt(np.mean(mix**2))))
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-loglevel','error','-y','-f','f32le',
                    '-ar',str(SR),'-ac','2','-i','-', '-c:a','libmp3lame','-b:a','128k',
                    str(OUT / (name+'.mp3'))], input=mix.astype('<f4').tobytes(), check=True)
    print(name, round(frames/SR,1), 's', flush=True)


if len(sys.argv) == 2:
    for intensity, track in enumerate(('prep', 'fight', 'final')): render(track, intensity)
    for track in ('win', 'loss', 'draw'): render(track)
for track in ('charge', 'capture'): render(track)
