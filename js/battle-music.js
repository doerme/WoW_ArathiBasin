import { makeSound, spellSound } from './battle-sounds.js';

const KEY = 'battleground_audio_v2';
const defaults = { music: 45, ui: 70, combat: 55 };
const beat = .6, loopLength = 128 * beat;

export function preferences(storage) {
  let saved, legacy;
  try {
    storage ??= window.localStorage;
    legacy = storage.getItem('battleground_music_v1');
    saved = JSON.parse(storage.getItem(KEY));
  } catch {}
  const value = { muted: saved?.muted === true };
  for (const [channel, initial] of Object.entries(defaults)) {
    const old = saved?.[channel];
    value[channel] = {
      enabled: typeof old?.enabled === 'boolean' ? old.enabled : channel !== 'music' || legacy !== 'off',
      volume: Number.isFinite(old?.volume) ? Math.max(0, Math.min(100, old.volume)) : initial,
    };
  }
  return value;
}

export function battleTrack(sim, phase) {
  if (phase === 'over') return sim.winner === 'p' ? 'win' : sim.winner === 'draw' ? 'draw' : 'loss';
  if (phase === 'prep') return 'prep';
  return sim.timeLimit - sim.t <= 40 || Math.max(sim.score.p, sim.score.e) >= .8 * sim.scoreTarget
    ? 'final' : 'fight';
}

export function focusGain(sim, view, actor) {
  const controlled = sim.control?.unit;
  if (controlled ? controlled !== actor : view.followedUnitId !== actor.id) return 0;
  if (!view.canSee(actor) || (actor.side === 'e' && (!actor._seenByP || !sim.seenBySide(actor, 'p')))) return 0;
  return !controlled && view.battleCamera?.isAutoFollowView ? .5 : 1;
}

function fade(param, value, at, duration, initial = param.value) {
  // Anchor both ends. Without an explicit start the ramp can extend back
  // to the previous automation event, several bars before the transition.
  param.cancelScheduledValues(at);
  param.setValueAtTime(initial, at);
  param.linearRampToValueAtTime(value, at + duration);
}

export class BattleAudio {
  constructor(view, settings = preferences()) {
    this.view = view;
    this.settings = settings;
    this.channels = {};
    this.voices = new Set();
    this.fading = new Set();
    this.effects = new Map();
    this.last = new Map();
    this.pending = null;
    this.current = null;
    this.hidden = false;
  }

  async unlock() {
    if (this.hidden) return;
    try {
      if (!this.context) {
        const ctx = new AudioContext();
        const master = ctx.createDynamicsCompressor();
        master.threshold.value = -8;
        master.ratio.value = 10;
        master.connect(ctx.destination);
        for (const name of Object.keys(defaults)) {
          const bus = ctx.createGain();
          bus.connect(master);
          this.channels[name] = bus;
        }
        this.context = ctx;
        this.mix(true);
      }
      if (this.context.state !== 'running') await this.context.resume();
      this.preloadHorns();
      this.play();
    } catch (error) {
      console.warn('声音暂不可用', error);
    }
  }

  gain(name) {
    const pref = this.settings[name];
    return pref.enabled && !this.settings.muted && !this.hidden ? pref.volume / 100 : 0;
  }

  mix(immediate = false) {
    if (!this.context) return;
    for (const [name, bus] of Object.entries(this.channels)) {
      const value = this.gain(name) * (name === 'music' && this.paused ? .3 : 1);
      if (immediate) {
        bus.gain.cancelScheduledValues(this.context.currentTime);
        bus.gain.setValueAtTime(value, this.context.currentTime);
      }
      else fade(bus.gain, value, this.context.currentTime, .06);
    }
  }

  change() {
    try { localStorage.setItem(KEY, JSON.stringify(this.settings)); } catch {}
    this.mix();
    this.preloadHorns();
    this.play();
  }

  visibility(hidden) {
    this.hidden = hidden;
    this.mix(true);
    if (hidden) this.stopEffects();
    else if (this.context) this.unlock();
  }

  attach(sim) {
    if (this.sim) {
      delete this.sim.onCombatSound;
      delete this.sim.onObjectiveSound;
    }
    this.sim = sim;
    this.stopEffects();
    this.last.clear();
    sim.onCombatSound = (actor, action, school) => {
      if (!this.context || !this.gain('combat') || this.paused || this.ended) return;
      const amount = focusGain(sim, this.view, actor);
      if (amount) this.effect(action === 'spell' ? spellSound(school) : action, 'combat', amount);
    };
    sim.onObjectiveSound = (kind, side) => {
      if (this.paused || this.ended) return;
      if (kind === 'alert' && side !== 'p') return;
      this.effect(side === 'e' ? (kind === 'contest' ? 'alert' : 'lost') : kind);
    };
    this.update('prep', 1);
  }

  update(phase, speed) {
    if (!this.sim) return;
    const paused = phase === 'fight' && !speed;
    if (paused !== this.paused) {
      this.paused = paused;
      this.mix();
      if (paused) this.stopEffects('combat');
    }
    const name = battleTrack(this.sim, phase);
    if (name === this.track) return;
    if (this.track === 'prep' && phase === 'fight') this.charge();
    this.track = name;
    this.failed = false;
    this.ended = phase === 'over';
    this.playedEnding = false;
    this.pending?.abort();
    this.pending = null;
    if (this.ended || name === 'prep') {
      this.stopEffects('combat');
      for (const { source, level } of this.fading) {
        fade(level.gain, 0, this.context.currentTime, .12);
        source.stop(this.context.currentTime + .13);
      }
      this.retire(this.context?.currentTime, .32);
    }
    this.play();
  }

  retire(at, length, onDownbeat = false) {
    if (!this.current) return;
    const { source, level } = this.current;
    this.fading.add(this.current);
    fade(level.gain, 0, at, length, onDownbeat ? 1 : level.gain.value);
    source.stop(at + length + .01);
    this.current = null;
  }

  async decode(name, signal) {
    const response = await fetch(new URL('../audio/' + name + '.mp3', import.meta.url), { signal });
    if (!response.ok) throw new Error(name + ': HTTP ' + response.status);
    return this.context.decodeAudioData(await response.arrayBuffer());
  }

  preloadHorns() {
    if (!this.context || !this.gain('ui')) return;
    for (const name of ['charge','capture']) {
      if (this.effects.has(name)) continue;
      this.effects.set(name, null);
      const loading = this.decode(name).then(b => this.effects.set(name, b)).catch(() => this.effects.delete(name));
      if (name === 'charge') this.hornReady = loading;
    }
  }

  async charge() {
    if (!this.context || !this.gain('ui')) return;
    // The very first gesture can be the start button. Give the short cue a
    // moment to decode, but never play a late horn in the next match.
    const sim = this.sim;
    if (!this.effects.get('charge')) {
      this.preloadHorns();
      await Promise.race([this.hornReady, new Promise(resolve => setTimeout(resolve, 300))]);
    }
    if (this.sim === sim && !this.ended && !this.paused) this.effect('charge');
  }

  async play() {
    const ctx = this.context, name = this.track;
    if (!ctx || ctx.state !== 'running' || !name || this.hidden) return;
    if (!this.gain('music')) {
      this.pending?.abort();
      this.pending = null;
      if (this.current?.name !== name) this.retire(ctx.currentTime, .07);
      return;
    }
    if (this.pending || this.current?.name === name || this.playedEnding) return;
    const request = this.pending = new AbortController();
    try {
      const buffer = await this.decode(name, request.signal);
      if (request.signal.aborted) return;
      const source = ctx.createBufferSource(), level = ctx.createGain();
      source.buffer = buffer;
      source.loop = !this.ended;
      source.loopEnd = Math.min(buffer.duration, loopLength);
      source.connect(level);
      level.connect(this.channels.music);
      // Match the outgoing score's next downbeat and position in the 32-bar form.
      let start = ctx.currentTime + .015, offset = 0;
      const transition = Boolean(this.current && !this.ended);
      if (transition) {
        const bar = 4 * beat;
        const elapsed = Math.ceil((start - this.current.origin) / bar) * bar;
        start = this.current.origin + elapsed;
        offset = elapsed % loopLength;
      }
      const duration = transition ? 2 * beat : .12;
      this.retire(start, duration, transition);
      level.gain.value = 0;
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(1, start + duration);
      const track = { source, level, origin: start - offset, name };
      source.onended = () => {
        this.fading.delete(track);
        level.disconnect();
        source.disconnect();
        if (this.current?.source === source) this.current = null;
      };
      source.start(start, offset);
      this.current = track;
      this.playedEnding = this.ended;
      this.failed = false;
    } catch (error) {
      if (!request.signal.aborted) {
        this.failed = true;
        console.warn('配乐暂不可用', error);
      }
    } finally {
      if (request === this.pending) this.pending = null;
    }
  }

  stopEffects(channel) {
    for (const voice of this.voices) {
      if (channel && voice.channel !== channel) continue;
      voice.source.stop();
      this.voices.delete(voice);
    }
  }

  result(result) {
    if (result) this.effect(result.ok ? 'order' : 'reject');
  }

  effect(name, channel = 'ui', scale = 1) {
    const ctx = this.context;
    if (!ctx || ctx.state === 'closed' || !this.gain(channel)) return;
    const now = ctx.currentTime;
    const combat = channel === 'combat';
    const key = combat && !['death','rise','cast','hit'].includes(name) ? 'attack' : name;
    const gap = ({ alert: 3, contest: .85, lost: 1, capture: 1, repel: .85, hit: .22, attack: .14 })[key] ?? .065;
    if (now - (this.last.get(key) ?? -Infinity) < gap) return;
    const priority = ['order','reject','death','rise','charge','capture','lost','alert'].includes(name);
    if (this.voices.size >= (priority ? 8 : 5)) return;
    this.last.set(key, now);
    // Synthesized fallback for unavailable horn samples.
    if (name === 'charge' || name === 'capture') {
      if (!this.effects.get(name)) name = name === 'charge' ? 'order' : 'repel';
    }
    if (!this.effects.has(name)) this.effects.set(name, makeSound(ctx, name));
    const source = ctx.createBufferSource(), level = ctx.createGain();
    source.buffer = this.effects.get(name);
    const quiet = ['click','select','open','close','flag'].includes(name);
    level.gain.value = scale * (combat ? .73 : quiet ? .4 : .68);
    if (combat) source.playbackRate.value = 1 + .04 * Math.sin(now * 71);
    source.connect(level);
    level.connect(this.channels[channel]);
    const voice = { channel, source };
    this.voices.add(voice);
    source.onended = () => {
      this.voices.delete(voice);
      source.disconnect();
      level.disconnect();
    };
    source.start();
  }
}
