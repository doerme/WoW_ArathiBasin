import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanyonRules } from '../canyon.js';
import { createFrostpassRules } from '../frostpass.js';
import { createTrainingExercise, TRAINING_LESSONS } from '../js/training.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { createSimulation, createArathiRules } = new Function(
  scripts.join('\n') + '\nreturn { createSimulation, createArathiRules };'
)();
const rules = { arathi: createArathiRules, canyon: createCanyonRules, frostpass: createFrostpassRules };
const dt = 1 / 60;

async function start(id) {
  const lesson = TRAINING_LESSONS.find(entry => entry.id === id);
  const mode = { createSimulation: profile => createSimulation(rules[lesson.map](profile)) };
  const exercise = await createTrainingExercise(lesson, mode);
  assert.equal(exercise.sim.takeControl(exercise.actor.id, exercise.yaw), true);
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
