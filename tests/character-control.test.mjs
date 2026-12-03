import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanyonRules } from '../canyon.js';
import { createFrostpassRules } from '../frostpass.js';
import { headquarters } from '../js/canyon-map.js';
import { forts, mineInteriors, towerBuildings } from '../js/frostpass-map.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { CLASSES, CLASS_ORDER, ArathiRules, createSimulation } = new Function(
  scripts.join('\n') + '\nreturn { CLASSES, CLASS_ORDER, ArathiRules, createSimulation };'
)();

function setup(cls = 'warrior') {
  const sim = createSimulation(ArathiRules);
  sim.reset();
  sim.t = 30;
  sim.canHit = sim.projectileSight = () => true;
  const actor = sim.add('p', CLASSES[cls].role, 'steady', null, cls);
  const enemy = sim.add('e', 'melee', 'steady', null, 'warrior');
  const ally = sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(actor, { x: 150, y: 150, riseUntil: 0, cd: 0, rage: 100, rageMax: 100 });
  Object.assign(ally, { x: 165, y: 155, hp: ally.maxHp / 2 });
  Object.assign(enemy, { x: 166, y: 150, castKind: 'attack' });
  assert.equal(sim.takeControl(actor.id, Math.PI / 2), true);
  return { sim, actor, enemy, ally };
}

function use(sim, actor, id, target) {
  sim.queueControlSkill(id, target?.id);
  sim.updateUnit(actor, 1 / 60);
}

test('每个正式专精现有的主动技能都登记且可从接管入口施放', () => {
  const expectedSlots = ['attacks', 'heal', 'burst', 'survival', 'tactical', 'interrupt', 'support',
    'mobility', 'mitigate', 'taunt', 'breath', 'fur', 'springTotem'];
  for (const cls of CLASS_ORDER) {
    const initial = setup(cls);
    const entries = initial.sim.controlSkills(initial.actor);
    assert.equal(entries.length, expectedSlots.flatMap(slot => CLASSES[cls].skills?.[slot] || []).length, cls);
    assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length, cls);
    for (const { id, skill, target, slot } of entries) {
      const { sim, actor, enemy, ally } = setup(cls);
      if (slot === 'mobility') enemy.x = actor.x + Math.min(skill.range || 110, 110);
      if (skill.kind === 'tremor') actor.ccT = sim.t + 1;
      use(sim, actor, id, target === 'ally' ? ally : enemy);
      assert.equal(sim.control.message, skill.name, cls + ' ' + skill.name);
    }
  }
});

test('攻击、双用途技能与友方技能使用选中的阵营和单位', () => {
  const { sim, actor, enemy, ally } = setup('preservation');
  const attack = 'attacks:活化烈焰';
  const hp = ally.hp;
  use(sim, actor, attack, enemy);
  assert.equal(sim.shots.at(-1).tgt, enemy);
  assert.equal(ally.hp, hp);
  actor.cd = 0;
  use(sim, actor, attack, ally);
  assert.ok(ally.hp > hp);
  actor.cd = 0;
  use(sim, actor, 'heal', enemy);
  assert.equal(sim.control.message, '该技能需要友方目标');
});

test('治疗链第一跳锁定玩家选中的队友，盾可预铺在满血队友身上', () => {
  const { sim, actor, ally } = setup('rstsham');
  const other = sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(other, { x: ally.x + 10, y: ally.y, hp: other.maxHp * 0.1 });
  use(sim, actor, 'heal', ally);
  assert.equal(actor.castFriends[0], ally);
  assert.equal(actor.castFriends[1], other);
  sim.t = actor.castT;
  sim.finishCast(actor);
  const chain = sim.fx.find(event => event.kind === 'healchain');
  assert.deepEqual([chain.pts[1].x, chain.pts[2].x], [ally.x, other.x]);

  const priest = setup('discpriest');
  priest.ally.hp = priest.ally.maxHp;
  use(priest.sim, priest.actor, 'support', priest.ally);
  assert.ok(priest.ally.shieldHp > 0);
  assert.equal(priest.ally.atoneBy, priest.actor.id);
});

test('错误目标、射程、遮挡、隐身、资源与冷却均阻止施放', () => {
  const { sim, actor, ally, enemy } = setup('warrior');
  const skill = 'attacks:致死打击';
  use(sim, actor, skill, ally);
  assert.match(sim.control.message, /敌方/);
  enemy.x += 1000;
  use(sim, actor, skill, enemy);
  assert.equal(sim.control.message, '目标超出射程');
  enemy.x = actor.x + 12;
  sim.projectileSight = () => false;
  use(sim, actor, skill, enemy);
  assert.equal(sim.control.message, '目标被遮挡');
  sim.projectileSight = () => true;
  enemy.stealth = true;
  use(sim, actor, skill, enemy);
  assert.equal(sim.control.message, '请选择有效目标');
  enemy.stealth = false;
  actor.rage = 0;
  use(sim, actor, skill, enemy);
  assert.equal(sim.control.message, '资源不足');
  assert.ok(actor.cd <= 0);
  actor.rage = 100;
  use(sim, actor, skill, enemy);
  assert.equal(actor.rage, 100 - CLASSES.warrior.skills.attacks[1].cost);
  use(sim, actor, skill, enemy);
  assert.equal(sim.control.message, '技能冷却中');
});

test('沉默阻止法术，仍可使用瞬发物理射击', () => {
  const { sim, actor, enemy } = setup('markhunter');
  actor.silenceT = sim.t + 5;
  use(sim, actor, 'attacks:奥术射击', enemy);
  assert.equal(sim.control.message, '沉默中');
  use(sim, actor, 'attacks:稳固射击', enemy);
  assert.equal(sim.shots.at(-1).tgt, enemy);
});

test('方向引导无需目标，移动取消后保留已经命中的伤害并停止后续跳数', () => {
  const { sim, actor, enemy } = setup('havoc');
  const before = enemy.hp;
  use(sim, actor, 'burst');
  assert.equal(actor.castKind, 'channel');
  assert.equal(actor.castTgt, null);
  sim.t = actor.channelNext + 0.01;
  sim.updateUnit(actor, 1 / 60);
  const after = enemy.hp;
  assert.ok(after < before);
  sim.setControlInput(1, 0);
  sim.updateUnit(actor, 1 / 60);
  assert.equal(actor.castKind, '');
  assert.equal(actor.manualCast, null);
  assert.equal(actor.channelSkill, null);
  assert.ok(actor.x > 150);
  sim.t += 2;
  sim.updateUnit(actor, 1 / 60);
  assert.equal(enemy.hp, after);
});

test('换目标或同帧阵亡复活都不会让已经起手的读条改打别人', () => {
  const { sim, actor, enemy } = setup('firemage');
  const other = sim.add('e', 'melee', 'steady', null, 'warrior');
  Object.assign(other, { x: enemy.x + 10, y: enemy.y });
  use(sim, actor, 'attacks:火球术', enemy);
  assert.equal(actor.castTgt, enemy);
  use(sim, actor, 'attacks:火球术', other);
  assert.equal(actor.castTgt, enemy);
  enemy.deaths++;
  sim.t = actor.castT + 0.01;
  sim.updateUnit(actor, 1 / 60);
  assert.equal(actor.castKind, '');
  assert.equal(sim.shots.length, 0);
});

test('接管时停用 AI，交还时恢复，并拒绝敌方、NPC 和阵亡单位', () => {
  const { sim, actor, enemy, ally } = setup();
  let calls = 0;
  sim.act = () => { calls++; };
  assert.equal(sim.takeControl(enemy.id), false);
  ally.npc = 'guard';
  assert.equal(sim.takeControl(ally.id), false);
  sim.updateUnit(actor, 1 / 60);
  assert.equal(calls, 0);
  sim.releaseControl();
  sim.updateUnit(actor, 1 / 60);
  assert.equal(calls, 1);
  assert.equal(sim.takeControl(actor.id), true);
  actor.deaths++;
  assert.equal(sim.controlledUnit(), null);
  assert.equal(actor.manualYaw, undefined);
  actor.dead = true;
  assert.equal(sim.takeControl(actor.id), false);
});

test('接管单位可在阿拉希站定开旗，移动后取消', () => {
  const { sim, actor } = setup();
  const node = sim.nodes.find(node => node.owner !== 'p');
  Object.assign(actor, { x: node.x, y: node.y, task: -1 });
  sim.updateUnit(actor, 1 / 60);
  assert.equal(actor.capNode, node);
  sim.updateNodes(1 / 60);
  assert.ok(actor.capT > 0);
  sim.setControlInput(1, 0);
  sim.updateUnit(actor, 1 / 60);
  assert.equal(actor.capNode, null);
});

test('手动移动沿峡谷楼梯与霜狼矿道换层，中途可停步、折返', () => {
  const maps = [
    [createSimulation(createCanyonRules()), headquarters.p.links[0]],
    [createSimulation(createFrostpassRules()), Object.values(mineInteriors)[0].portal],
    [createSimulation(createFrostpassRules()), Object.values(towerBuildings)[0].stair],
  ];
  for (const [sim, { a, b }] of maps) {
    sim.reset();
    sim.t = 30;
    const actor = sim.add('p', 'melee', 'steady', null, 'warrior');
    Object.assign(actor, { x: a.x, y: a.y, floor: a.floor || null, riseUntil: 0 });
    assert.equal(sim.takeControl(actor.id, Math.atan2(b.x - a.x, b.y - a.y)), true);
    const run = (forward, count) => {
      sim.setControlInput(forward, 0);
      for (let i = 0; i < count; i++) sim.updateUnit(actor, 1 / 60);
    };
    run(1, 5);
    assert.ok(actor.ramp);
    const point = [actor.x, actor.y];
    run(0, 5);
    assert.deepEqual([actor.x, actor.y], point);
    run(-1, 5);
    assert.ok(Math.hypot(actor.x - a.x, actor.y - a.y) < 2);
    sim.setControlInput(1, 0);
    for (let i = 0; i < 600 && actor.floor !== b.floor; i++) sim.updateUnit(actor, 1 / 60);
    assert.equal(actor.floor, b.floor);
    assert.equal(actor.ramp, null);
  }
});

test('霜狼堡门关闭时手动移动被挡，开门后可以通过', () => {
  const sim = createSimulation(createFrostpassRules());
  sim.reset();
  sim.t = 30;
  const { gate } = forts.p;
  const actor = sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(actor, { x: gate.x - 36, y: gate.y, riseUntil: 0 });
  assert.equal(sim.takeControl(actor.id, Math.PI / 2), true);
  sim.setControlInput(1, 0);
  for (let i = 0; i < 120; i++) sim.updateUnit(actor, 1 / 60);
  assert.ok(actor.x < gate.x);
  sim.fortGates.p = true;
  for (let i = 0; i < 120; i++) sim.updateUnit(actor, 1 / 60);
  assert.ok(actor.x > gate.x + 8);
});
