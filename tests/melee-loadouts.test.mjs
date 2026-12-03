import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { meleeLoadout, strikeMotion } from '../js/melee-loadouts.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js'].map(file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const { Sim, CLASSES } = new Function(scripts.join('\n') + '\nconst Sim = createSimulation(ArathiRules); return { Sim, CLASSES };')();

test('近战专精使用对应的武器和握法', () => {
  const grips = {
    twoHanded: ['warrior', 'retpal', 'bdk'],
    shield: ['pwar', 'hpal'],
    dual: ['fdk', 'ensham', 'assassin', 'subtlety', 'havoc', 'vengeance'],
    fists: ['wwmonk', 'mwmonk'],
  };
  for (const [grip, classes] of Object.entries(grips)) {
    for (const cls of classes) assert.equal(meleeLoadout({ cls }).grip, grip, cls);
  }
  assert.equal(meleeLoadout({ cls: 'assassin' }).weapon, 'dagger');
  assert.equal(meleeLoadout({ cls: 'havoc' }).weapon, 'glaive');
});

test('实际近战出手更新朝向和攻击手，增益、远距离法术和缴械不触发挥击', () => {
  Sim.reset();
  const attacker = Sim.add('p', CLASSES.ensham.role, 'steady', null, 'ensham');
  const target = Sim.add('e', 'melee', 'steady', null, 'warrior');
  const attack = { s: CLASSES.ensham.skills.attacks[0] };
  Object.assign(attacker, { x: 300, y: 300 });
  Object.assign(target, { x: 318, y: 300 });
  Sim.t = 1;
  Sim.melee(attacker, target, attack);
  const first = attacker.weaponStrike;
  assert.deepEqual(first, { time: 1, yaw: Math.PI / 2, hand: 1 });
  Sim.t = 2;
  Sim.castTactical(attacker, target, { name: '增益', haste: 0.2 });
  assert.equal(attacker.weaponStrike, first);
  attacker.disarmT = 3;
  Sim.melee(attacker, target, attack);
  assert.equal(attacker.weaponStrike, first);
  target.x += 80;
  Sim.applySkillHit(attacker, target, { name: '测试远程伤害', cast: 1.5 }, 1);
  assert.equal(attacker.weaponStrike, first);
  target.x -= 80;
  Sim.t = 4;
  Sim.melee(attacker, target, attack);
  assert.equal(attacker.weaponStrike.hand, -1);
  assert.equal(strikeMotion(attacker.weaponStrike, 4, 'dual').force, 1);
  assert.equal(strikeMotion(attacker.weaponStrike, 4.4, 'dual').force, 0);
  Sim.spawn(attacker);
  assert.equal(attacker.weaponStrike, null);
});

test('瞬发施法、引导和召唤坐骑会结束旧挥击，并保留双持交替', () => {
  Sim.reset();
  const attacker = Sim.add('p', 'melee', 'steady', null, 'ensham');
  const target = Sim.add('e', 'melee', 'steady', null, 'warrior');
  const mage = Sim.add('p', 'ranged', 'steady', null, 'firemage');
  const hunter = Sim.add('p', 'ranged', 'steady', null, 'markhunter');
  const dh = Sim.add('p', 'scout', 'steady', null, 'havoc');
  for (const unit of [attacker, mage, hunter, dh]) Object.assign(unit, { x: 300, y: 300 });
  Object.assign(target, { x: 318, y: 300 });
  const [stormstrike, lavaLash, lightningBolt] = CLASSES.ensham.skills.attacks;

  Sim.t = 10;
  Sim.melee(attacker, target, { s: stormstrike });
  assert.equal(attacker.weaponStrike.hand, 1);
  Sim.melee(attacker, target, { s: lightningBolt });
  assert.equal(attacker.weaponStrike, null);
  assert.equal(attacker.spellPoseUntil, Sim.t + 0.3);
  Sim.melee(attacker, target, { s: lavaLash });
  assert.equal(attacker.weaponStrike.hand, -1);
  assert.equal(attacker.spellPoseUntil, 0);

  const scorch = Sim.controlSkills(mage).find(entry => entry.skill.name === '灼烧');
  assert.equal(Sim.castControlled(mage, scorch, target, 0), true);
  assert.equal(mage.spellPoseUntil, Sim.t + 0.3);
  assert.equal(mage.castKind, '');
  Sim.playSpellPose(hunter);
  Sim.shoot(hunter, target, { s: CLASSES.markhunter.skills.attacks[0] });
  assert.equal(hunter.spellPoseUntil, 0);

  Sim.melee(dh, target, { s: CLASSES.havoc.skills.attacks[0] });
  Sim.beginCast(dh, 'attack', CLASSES.havoc.skills.burst, true, target, null, 1);
  assert.equal(dh.castKind, 'channel');
  assert.equal(dh.weaponStrike, null);
  assert.ok(Sim.breakCast(dh, dh, 'movement'));
  assert.equal(dh.spellPoseUntil, 0);

  Sim.t += 4;
  assert.equal(Sim.toggleControlMount(attacker, false), '');
  assert.ok(attacker.mountCastUntil > Sim.t);
  assert.equal(attacker.weaponStrike, null);
  Sim.toggleControlMount(attacker, false);
  assert.equal(attacker.mountCastUntil, 0);
  assert.equal(attacker.weaponStrike, null);
  Sim.melee(attacker, target, { s: stormstrike });
  assert.equal(attacker.weaponStrike.hand, 1);
});
