import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BattleAudio, battleTrack, focusGain, preferences } from '../js/battle-music.js';
import { makeSound, spellSound } from '../js/battle-sounds.js';

const sim = () => ({ t: 0, timeLimit: 200, score: { p: 0, e: 0 }, scoreTarget: 2000 });
const view = { followedUnitId: 2, canSee: () => true };
const storage = values => ({ getItem: key => values[key] ?? null });
const initial = () => preferences(storage({}));

// Record only the Web Audio operations used by the mixer, with a controllable clock.
function context() {
  const param = () => ({
    value: 1,
    cancelScheduledValues() {},
    setValueAtTime(value, at) { this.value = value; this.anchor = { value, at }; },
    linearRampToValueAtTime(value, at) { Object.assign(this, { value, at }); },
  });
  const node = { connect(dest) { this.dest = dest; }, disconnect() {} };
  return {
    state: 'running', currentTime: 0,
    createGain: () => ({ ...node, gain: param() }),
    createBuffer: (_, length) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createBufferSource: () => ({
      ...node, playbackRate: param(),
      start(at, offset) { Object.assign(this, { at, offset }); },
      stop(at) { this.stopAt = at ?? 0; },
    }),
  };
}

function fixture() {
  const audio = new BattleAudio(view, initial());
  audio.context = context();
  for (const name of ['music','ui','combat']) audio.channels[name] = audio.context.createGain();
  audio.decode = async name => ({ duration: 76.8, name });
  audio.effects.set('charge', {});
  audio.attach(sim());
  return audio;
}

test('全新设置、旧版音乐关闭、损坏或禁止存储、越界音量', () => {
  assert.deepEqual(initial(), {
    muted: false, music: { enabled: true, volume: 45 },
    ui: { enabled: true, volume: 70 }, combat: { enabled: true, volume: 55 },
  });
  const values = { battleground_music_v1: 'off', battleground_audio_v2: 'invalid' };
  const legacy = preferences(storage(values));
  assert.equal(legacy.music.enabled, false);
  assert.equal(legacy.combat.enabled, true);
  assert.deepEqual(preferences({ getItem() { throw Error(); } }), initial());
  values.battleground_audio_v2 = JSON.stringify({ muted: true, music: { enabled: true }, ui: { volume: 999 } });
  const saved = preferences(storage(values));
  assert.deepEqual(saved.music, initial().music);
  assert.equal(saved.ui.volume, 100);
  assert.equal(saved.muted, true);
});

test('决胜由任一方资源或倒计时触发，结算优先于决胜', () => {
  const game = sim();
  assert.equal(battleTrack(game, 'prep'), 'prep');
  game.score.e = 1599;
  game.t = 159.99;
  assert.equal(battleTrack(game, 'fight'), 'fight');
  game.t = 160;
  assert.equal(battleTrack(game, 'fight'), 'final');
  game.t = 0;
  for (const side of ['p','e']) {
    game.score[side] = 1600;
    assert.equal(battleTrack(game, 'fight'), 'final');
    game.score[side] = 0;
  }
  for (const [winner, name] of [['p','win'],['e','loss'],['draw','draw']]) {
    assert.equal(battleTrack({ ...game, winner }, 'over'), name);
  }
});

test('配乐按同一小节交叉淡入淡出，暂停压低音量，倍速不影响音高，结算仅播放一次', async () => {
  const audio = fixture();
  await Promise.resolve();
  const prep = audio.current;
  audio.context.currentTime = 5;
  audio.update('fight', 1);
  await Promise.resolve();
  const fight = audio.current;
  assert.equal(fight.source.loop, true);
  assert.ok(Math.abs(fight.source.offset - 7.2) < 1e-6);
  assert.deepEqual(prep.level.gain.anchor, { value: 1, at: fight.source.at });
  assert.equal(prep.level.gain.at, fight.level.gain.at);
  assert.ok(prep.source.stopAt > fight.source.at);
  audio.update('fight', 0);
  assert.equal(audio.channels.music.gain.value, .45*.3);
  audio.update('fight', 4);
  assert.equal(audio.channels.music.gain.value, .45);
  assert.equal(audio.current.source.playbackRate.value, 1);
  audio.sim.t = 170;
  audio.update('fight', 4);
  await Promise.resolve();
  assert.equal(audio.current.name, 'final');
  audio.sim.winner = 'p';
  audio.update('over', 0);
  await Promise.resolve();
  assert.equal(audio.current.name, 'win');
  assert.equal(audio.current.source.loop, false);
  assert.ok(prep.source.stopAt < fight.source.at);
  audio.current.source.onended();
  audio.update('over', 0);
  await audio.play();
  assert.equal(audio.current, null);
});

test('快速重开时丢弃旧请求、移除旧局回调，载入失败不阻塞音效', async t => {
  const audio = fixture(), previous = audio.sim;
  await Promise.resolve();
  let complete;
  audio.decode = name => name === 'fight' ? new Promise(resolve => { complete = resolve; }) : Promise.resolve({duration: 76.8});
  audio.update('fight', 1);
  audio.attach(sim());
  complete({ duration: 76.8 });
  await Promise.resolve();
  assert.equal(audio.current.name, 'prep');
  assert.equal(previous.onCombatSound, undefined);
  assert.equal(previous.onObjectiveSound, undefined);
  t.mock.method(console, 'warn', () => {});
  audio.decode = async () => { throw Error('404'); };
  audio.update('fight', 1);
  await Promise.resolve();
  assert.ok(audio.failed);
  audio.result({ ok: false });
  assert.ok(audio.effects.has('reject'));
});

test('自由视角静音、手动跟随全量、自动跟随减半、受控角色优先，隐藏敌人无声', () => {
  const unit = { id: 2, side: 'p' };
  const auto = { ...view, battleCamera: { isAutoFollowView: true } };
  assert.equal(focusGain({}, { ...view, followedUnitId: null }, unit), 0);
  assert.equal(focusGain({}, view, unit), 1);
  assert.equal(focusGain({}, auto, unit), .5);
  assert.equal(focusGain({ control: { unit } }, auto, unit), 1);
  assert.equal(focusGain({ control: { unit: {} } }, auto, unit), 0);
  const enemy = { ...unit, side: 'e' };
  assert.equal(focusGain({}, view, enemy), 0);
  enemy._seenByP = true;
  assert.equal(focusGain({ seenBySide: () => false }, view, enemy), 0);
  assert.equal(focusGain({ seenBySide: () => true }, view, enemy), 1);
  assert.equal(focusGain({}, { ...view, canSee: () => false }, unit), 0);
});

test('同类音效节流，指挥回执保留通道，后台和静音停止发声', () => {
  const audio = fixture(), actor = { id: 2, side: 'p' };
  for (let i = 0; i < 50; i++) audio.sim.onCombatSound(actor, 'hit');
  assert.equal(audio.voices.size, 1);
  audio.sim.onCombatSound(actor, 'spell', 'water');
  assert.ok(audio.effects.has('frost'));
  audio.sim.onObjectiveSound('alert', 'e');
  assert.equal(audio.voices.size, 2);
  audio.sim.onObjectiveSound('contest', 'e');
  assert.ok(audio.effects.has('alert'));
  for (let i = 0; i < 20; i++) {
    audio.context.currentTime += .25;
    audio.sim.onCombatSound(actor, 'hit');
  }
  assert.equal(audio.voices.size, 5);
  audio.result({ ok: true });
  assert.equal(audio.voices.size, 6);
  audio.visibility(true);
  assert.equal(audio.voices.size, 0);
  assert.equal(audio.channels.music.gain.value, 0);
  audio.effect('click');
  assert.equal(audio.voices.size, 0);
  audio.hidden = false;
  audio.settings.muted = true;
  audio.effect('select');
  assert.equal(audio.voices.size, 0);
});

test('模拟器从实际动作发出结构化信号，免疫和无效攻击不报受击', () => {
  const code = ['data.js','arathi-terrain.js','sim.js','arathi.js']
    .map(path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')).join('\n');
  const game = new Function(code + '\nreturn createSimulation(ArathiRules);')();
  game.reset();
  const actor = game.add('p','melee','steady',null,'warrior');
  const events = [];
  game.onCombatSound = (who, event, school) => events.push([who.id, event, school]);
  game.onObjectiveSound = (event, side) => events.push([event, side]);
  actor.immuneT = 10;
  game.hurt(actor, 2);
  assert.equal(events.length, 0);
  actor.immuneT = 0;
  game.hurt(actor, 2);
  game.playSpellPose(actor, { style: 'fire' });
  game.finishCap(game.nodes[0], actor);
  assert.deepEqual(events, [[actor.id, 'hit', undefined], [actor.id,'spell','fire'], ['contest','p']]);
});

test('合成音效可重复生成且数值有效，所有预渲染音频均已交付', () => {
  for (const name of ['open','close','order','reject','flag','click','select','contest','repel','alert','lost',
    'death','rise','cast','hit','melee','ranged','holy','frost','fire','nature','shadow','arcane','lightning']) {
    const samples = makeSound(context(), name).getChannelData(0);
    assert.ok(samples.every(Number.isFinite) && samples.some(x => Math.abs(x) > .05), name);
  }
  assert.equal(spellSound('storm'), 'lightning');
  for (const name of ['prep','fight','final','win','draw','loss','charge','capture']) {
    const bytes = readFileSync(new URL('../audio/' + name + '.mp3', import.meta.url));
    assert.ok(bytes.length > 30000);
  }
});
