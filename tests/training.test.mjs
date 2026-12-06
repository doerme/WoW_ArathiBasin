import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanyonRules } from '../canyon.js';
import { createFrostpassRules } from '../frostpass.js';
import { createTrainingExercise, TRAINING_LESSONS } from '../js/training.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { CLASSES, createSimulation, ArathiRules } = new Function(
  scripts.join('\n') + '\nreturn { CLASSES, createSimulation, ArathiRules };'
)();
const rules = { arathi: () => ArathiRules, canyon: createCanyonRules, frostpass: createFrostpassRules };
const dt = 1 / 60;

async function start(id) {
  const lesson = TRAINING_LESSONS.find(entry => entry.id === id);
  const mode = { createSimulation: profile => createSimulation(rules[lesson.map](profile)) };
  const exercise = await createTrainingExercise(lesson, mode);
  if (exercise.actor) assert.equal(exercise.sim.takeControl(exercise.actor.id, exercise.yaw), true);
  return exercise;
}

function tick(exercise, seconds, selected) {
  for (let i = 0; i < seconds * 60; i++) {
    exercise.sim.step(dt);
    exercise.advance(selected);
  }
}

function followGuide(exercise, stop, maxSeconds) {
  const { actor, sim } = exercise;
  for (let i = 0; i < maxSeconds * 60 && !stop(); i++) {
    const { point } = exercise.step.marker();
    sim.aimControl(Math.atan2(point.x - actor.x, point.y - actor.y), 0);
    sim.setControlInput(1, 0, true);
    tick(exercise, dt);
  }
  sim.setControlInput(0, 0);
  assert.ok(stop(), `${exercise.lesson.title}应能沿路标完成${exercise.step?.title}。`
    + JSON.stringify({ x: actor.x, y: actor.y, floor: actor.floor, waypoint: exercise.step?.marker().point }));
}

test('基础训练根据真实移动、转向、跳跃、选中和伤害依次推进', async () => {
  const exercise = await start('basics');
  const { sim, actor, yaw } = exercise;
  const dummy = sim.units.find(unit => unit.side === 'e');
  const dummyPosition = [dummy.x, dummy.y];
  tick(exercise, 1);
  assert.equal(exercise.step.title, '移动');
  const startX = actor.x;
  sim.setControlInput(0.5, 0, true);
  tick(exercise, 0.5);
  const slowDistance = actor.x - startX;
  sim.setControlInput(1, 0, true);
  tick(exercise, 0.5);
  assert.ok(slowDistance > 0 && actor.x - startX > slowDistance * 2.5);
  assert.equal(exercise.step.title, '转向');

  sim.setControlInput(0, 0);
  sim.aimControl(yaw + 0.6, 0);
  assert.equal(exercise.advance(), true);
  assert.equal(exercise.step.title, '跳跃');
  sim.queueControlJump();
  tick(exercise, 0.6);
  assert.equal(exercise.step.title, '选中假人');
  assert.equal(exercise.advance(actor), false);
  assert.equal(exercise.advance(dummy), true);
  assert.equal(exercise.step.title, '施法命中');
  sim.aimControl(yaw, 0);
  sim.queueControlSkill(sim.controlSkills(actor)[0].id, dummy.id);
  tick(exercise, 0.25, dummy);
  assert.equal(exercise.step.title, '施法命中');
  tick(exercise, 4, dummy);
  assert.equal(exercise.step, undefined);
  assert.ok(actor.dmgDone > 0);
  assert.deepEqual([dummy.x, dummy.y], dummyPosition);
  assert.equal((await start('basics')).step.title, '移动');
});

test('阿拉希训练等待马厩确认归属', async () => {
  const exercise = await start('arathi');
  const { sim, actor } = exercise;
  const node = sim.nodes.find(site => site.id === 'st');
  followGuide(exercise, () => Math.hypot(actor.x - node.flag.x, actor.y - node.flag.y) < 4, 3);
  tick(exercise, 5);
  assert.equal(exercise.step.title, '确认占领');
  assert.equal(node.owner, null);
  tick(exercise, 12);
  assert.equal(exercise.step.title, '确认占领');
  tick(exercise, 48);
  assert.equal(exercise.step, undefined);
  assert.equal(node.owner, 'p');
});

test('战歌训练的路标经由隧道和楼梯通往可交旗的位置', async () => {
  const exercise = await start('canyon');
  const { sim, actor } = exercise;
  followGuide(exercise, () => sim.flags.e.carrier === actor, 8);
  assert.equal(exercise.step.title, '把旗带回家');
  assert.equal(sim.score.p, 0);
  followGuide(exercise, () => !exercise.step, 90);
  assert.equal(sim.score.p, 1);
  assert.equal(sim.flags.e.status, 'home');
});

test('霜狼训练能从塔外走上楼，焚塔倒计时仅应用于练习实例', async () => {
  const exercise = await start('frostpass');
  const { sim, actor } = exercise;
  const tower = sim.towers.find(node => node.id === 'slate-beacon');
  const regularRules = createFrostpassRules();
  assert.equal(sim.reinforcementRules.burnTime, 8);
  assert.equal(regularRules.reinforcementRules.burnTime, 30);
  followGuide(exercise, () => actor.floor === tower.floor && !actor.ramp, 25);
  assert.equal(exercise.step.title, '点燃哨塔');
  followGuide(exercise, () => Math.hypot(actor.x - tower.x, actor.y - tower.y) < 4, 8);
  tick(exercise, 6);
  assert.equal(exercise.step.title, '等待敌堡开门');
  assert.equal(sim.fortGates.e, false);
  tick(exercise, 8);
  assert.equal(exercise.step, undefined);
  assert.equal(tower.destroyed, true);
  assert.equal(sim.fortGates.e, true);
});

test('战场指挥接令后继续行军，阅读提示期间可保留待撤销指令', async t => {
  globalThis.CLASSES = CLASSES;
  t.after(() => { delete globalThis.CLASSES; });
  const exercise = await start('commander');
  const { sim, commander } = exercise;
  const squad = sim.raidFor('p').squads[0];
  const memberId = squad[0];
  const stable = sim.nodes.find(node => node.id === 'st').i;
  const smithy = sim.nodes.find(node => node.id === 'bs').i;
  const distanceTo = (id, node) => {
    const unit = sim.unitById(id);
    const { x, y } = sim.nodes[node];
    return Math.hypot(unit.x - x, unit.y - y);
  };
  const update = () => commander.update(exercise, dt, (current, seconds) => current.step(seconds));
  const observe = seconds => {
    for (let i = 0; i < seconds * 60; i++) assert.equal(update(), false);
  };
  const record = (channel, result, extra) => commander.record(exercise, { channel, result, ...extra });
  const settle = () => {
    for (let i = 0; i < 300; i++) if (update()) return;
    assert.fail(`未完成步骤「${exercise.step.title}」`);
  };
  const initialTime = sim.t;

  assert.equal(sim.delegate, true);
  assert.deepEqual(sim.raidFor('p').squads.slice(0, 2).map(ids => ids.length), [5, 5]);
  assert.ok(sim.reports.some(report => report.source === 'ai_commander'));
  record('text', sim.playerCommand('help'));
  assert.equal(update(), false);
  assert.equal(sim.t, initialTime);

  const alternate = sim.playerCommand('2队 防守 矿洞');
  record('text', alternate);
  observe(2);
  assert.ok(alternate.order.units.some(id => sim.unitById(id).order === alternate.order));
  assert.equal(exercise.step.title, '托管开启时下令');

  const text = sim.playerCommand('2队 防守 马厩');
  assert.equal(text.ok, true);
  assert.equal(sim.reports.at(-1).input, '2队 防守 马厩');
  assert.match(sim.reports.at(-1).text, /回执/);
  record('text', text);
  assert.equal(update(), false);
  assert.equal(text.order.status, 'pending');
  settle();
  assert.ok(text.order.units.some(id => sim.unitById(id).order === text.order));
  const distanceAtReceipt = text.order.units.map(id => distanceTo(id, stable));
  observe(4);
  assert.ok(text.order.units.some((id, i) => distanceAtReceipt[i] - distanceTo(id, stable) > 10),
    '接令后，2 队应继续向马厩移动');

  sim.setDelegate(false);
  record('delegate');
  settle();
  record('callout', sim.playerCallout('盗贼去偷农场'));
  settle();
  const giveSquadOrder = () => {
    const result = sim.raidSquadOrder('p', 0, 'assault', smithy);
    record('squad', result, { squad: 0 });
    settle();
    return result.order;
  };

  giveSquadOrder();
  record('cancel-squad', sim.raidCancelSquadOrder('p', 0), { squad: 0 });
  assert.equal(update(), true);
  assert.equal(exercise.step.title, '给整队下令');
  const groupOrder = giveSquadOrder();
  const personal = sim.raidUnitOrder('p', memberId, 'defend', stable);
  record('unit', personal, { unitId: memberId });
  settle();
  assert.equal(sim.unitById(memberId).order, personal.order);
  assert.ok(!groupOrder.units.includes(memberId));
  const framesToOccupy = Math.ceil((45 + sim.assaultWindow) / dt);
  for (let frame = 0; frame < framesToOccupy && !groupOrder.achieved; frame++) {
    assert.equal(update(), false);
  }
  assert.equal(groupOrder.achieved, true);
  observe(2);
  assert.equal(groupOrder.status, 'active');
  assert.equal(sim.unitById(memberId).order, personal.order);

  record('cancel-unit', sim.raidCancelUnitOrder('p', memberId), { unitId: memberId });
  settle();
  assert.equal(sim.unitById(memberId).order, groupOrder);
  record('cancel-squad', sim.raidCancelSquadOrder('p', 0), { squad: 0 });
  settle();
  assert.equal(sim.raidOrderOf('p', 0), null);
  assert.equal(exercise.step, undefined);
  const completedAt = sim.t;
  observe(1);
  assert.ok(sim.t > completedAt);
});
