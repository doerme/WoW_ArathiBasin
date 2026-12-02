import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import rules from '../js/visual-rules.js';
import { pixelEffectFor, pixelEffects } from '../js/combat-fx.js';
import { formHeight, unitForm } from '../js/unit-forms.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { CLASSES, CLASS_ORDER, createSimulation, ArathiRules } = new Function(
  scripts.join('\n') + '\nreturn { CLASSES, CLASS_ORDER, createSimulation, ArathiRules };'
)();
const catalog = rules.catalog(CLASS_ORDER, CLASSES);

function setup(cls) {
  const sim = createSimulation(ArathiRules);
  sim.reset();
  sim.canHit = sim.projectileSight = () => true;
  const source = sim.add('p', CLASSES[cls].role, 'steady', null, cls);
  const target = sim.add('e', 'melee', 'steady', null, 'warrior');
  Object.assign(source, { x: 300, y: 300 });
  Object.assign(target, { x: 345, y: 300 });
  sim.t = 10;
  sim.fx.length = 0;
  return { sim, source, target, skills: CLASSES[cls].skills };
}

function eventFor(sim, kind, source, skill) {
  const event = sim.fx.find(event => event.kind === kind && event.fxClass === source.cls && event.fxSkill === skill.visualId);
  assert.ok(event, source.cls + '/' + skill.visualId + '/' + kind);
  return event;
}

test('读条、弹丸命中和瞬发炎爆范围按原技能归属', () => {
  const { sim, source, target, skills } = setup('firemage');
  const [fireball] = skills.attacks;
  sim.beginCast(source, 'attack', fireball, false, target, null, 10);
  const cast = eventFor(sim, 'castStart', source, fireball);
  assert.equal(pixelEffectFor(cast), undefined);
  sim.finishCast(source);
  sim.updateShots(1);
  const hit = eventFor(sim, 'hit', source, fireball);
  assert.equal(pixelEffectFor(hit)[0], pixelEffects['explosions/small-explosion']);

  sim.fx.length = 0;
  source.instantT = sim.t + 3;
  sim.beginCast(source, 'attack', skills.burst, true, target, null, 10);
  assert.equal(sim.fx.some(event => event.kind === 'castStart'), false);
  sim.finishCast(source);
  sim.updateShots(1);
  eventFor(sim, 'aoe', source, skills.burst);

  sim.fx.length = 0;
  source.hotStreakT = sim.t + 3;
  source.hotStreakTgt = target.id;
  source.burstCd = sim.t;
  sim.shoot(source, target);
  assert.equal(sim.fx.some(event => event.kind === 'castStart'), false);
  sim.updateShots(1);
  eventFor(sim, 'aoe', source, skills.burst);
});

test('闪电链保留连线并携带可解析的弹射命中标识', () => {
  const { sim, source, target, skills } = setup('elsham');
  const chain = skills.attacks.find(skill => skill.chain);
  sim.applySkillHit(source, target, chain, 10);
  const event = eventFor(sim, 'chain', source, chain);
  assert.ok(event.pts.length >= 2);
  const impact = { ...event.pts[1], kind: 'hit', school: 'lightning', fxSkill: event.fxSkill, fxClass: event.fxClass };
  const data = { elsham: { [chain.visualId]: { hit: null } } };
  rules.validate('skill-effects', data, catalog);
  assert.equal(pixelEffectFor(impact, data), undefined);
  assert.equal(pixelEffectFor(impact, {})[0], pixelEffects['lightning/zap-hit']);
});

test('直接治疗和图腾延迟治疗使用各自的技能标识', () => {
  const { sim, source, skills } = setup('rstsham');
  const ally = sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(ally, { x: 311, y: 300, hp: ally.maxHp / 3 });
  sim.beginCast(source, 'heal', skills.heal, false, null, [ally]);
  sim.finishCast(source);
  eventFor(sim, 'heal', source, skills.heal);

  sim.fx.length = 0;
  sim.placeTotem(source, skills.springTotem.totem, skills.springTotem);
  sim.t += 2;
  sim.updateTotems(0.1);
  eventFor(sim, 'heal', source, skills.springTotem);
});

test('特效覆盖按专精、技能和阶段匹配，且保留素材默认配置', () => {
  assert.equal(catalog.size, 30);
  assert.deepEqual(Object.keys(pixelEffects).sort(), [...rules.effects].sort());
  const [skill] = CLASSES.warrior.skills.attacks;
  const event = { kind: 'hit', school: 'slash', fxClass: 'warrior', fxSkill: skill.visualId };
  const palette = ['#221199', '#ff1133'];
  const config = { warrior: { [skill.visualId]: { hit: { effect: 'melee/sword-slash', speed: 3, palette } } } };
  rules.validate('skill-effects', config, catalog);
  assert.deepEqual(pixelEffectFor(event, config), [pixelEffects['melee/sword-slash'], 0.44, 3, { palette }, undefined]);
  assert.deepEqual(pixelEffectFor({ ...event, fxClass: 'pwar' }, config), pixelEffectFor(event, {}));
  assert.throws(() => rules.validate('skill-effects', { warrior: { [skill.visualId]: { castStart: null } } }, catalog));
  assert.throws(() => rules.validate('spec-models', { warrior: { equipment: { grip: 'bow', weapon: 'axe' } } }, catalog));
});

test('常驻模型比例用于锚点高度，幽魂之狼优先使用自己的形态和比例', () => {
  const unit = { cls: 'ensham', ghostWolfUntil: 6 };
  const appearance = { form: 'tree', scale: 1.4 };
  assert.equal(unitForm(unit, 5, appearance), 'wolf');
  assert.equal(formHeight('wolf', appearance), 19);
  assert.equal(unitForm(unit, 6, appearance), 'tree');
  assert.equal(formHeight('tree', appearance), 39 * 1.4);
});
