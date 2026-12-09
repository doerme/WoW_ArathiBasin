import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from '../lib/three/three.module.min.js';
import { createCommanderExercise, Training } from '../js/training.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { CLASSES, createSimulation, ArathiRules } = new Function(
  scripts.join('\n') + '\nreturn { CLASSES, createSimulation, ArathiRules };'
)();
const dt = 1 / 60;

test('跳过教程允许进入战场，保存跳过选择且保留真实训练进度', () => {
  let stored = JSON.stringify({ completed: ['basics'] });
  const training = Object.create(Training.prototype);
  Object.assign(training, {
    required: true,
    skipped: false,
    completed: false,
    root: { ownerDocument: { defaultView: { localStorage: {
      getItem: () => stored,
      setItem: (key, value) => { stored = value; },
    } } } },
  });
  assert.equal(training.canExit, false);
  training.skipped = true;
  training.save();
  assert.equal(training.canExit, true);
  assert.equal(training.completed, false);
  assert.deepEqual(JSON.parse(stored), {
    inviteSeen: true, completed: ['basics'], skipped: true,
  });
});

test('战场指挥持续跟随部队时保持镜头海拔，不重新缩放取景', () => {
  const source = readFileSync(new URL('../js/render3d.js', import.meta.url), 'utf8');
  const bounds = source.slice(source.indexOf('function formationBounds('), source.indexOf('\nvar V3'));
  const method = source.slice(source.indexOf('  trackFriendlyFormation('), source.indexOf('\n  focusPoint('));
  const track = new Function('THREE', 'unitModelHeight',
    bounds + '\nreturn ({' + method + '}).trackFriendlyFormation;')(THREE, () => 30);
  const unit = { id: 1, side: 'p', x: 1000, y: 1200 };
  let elevation = 800;
  const target = new THREE.Vector3(0, 0, 0);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 380, 260);
  const view = {
    sim: { units: [unit], unitById: () => unit, elevationAt: () => elevation },
    controls: { target }, camera, cameraBounds: [],
    battleCamera: { fitOnResize: true, rememberPose() {} },
    fitCamera() { assert.fail('持续跟随不应重新缩放取景'); },
  };
  for (const height of [800, -200, 1500]) {
    elevation = height;
    unit.x += 100;
    for (let i = 0; i < 60; i++) track.call(view, [1], dt);
    assert.equal(camera.position.y, 380);
    assert.ok(Math.abs(camera.position.x - target.x) < 1e-9);
    assert.ok(Math.abs(camera.position.z - target.z - 260) < 1e-9);
  }
});

test('触屏训练用队伍旗和职业旗接令后完成', t => {
  globalThis.CLASSES = CLASSES;
  t.after(() => { delete globalThis.CLASSES; });
  const exercise = createCommanderExercise({ createSimulation: () => createSimulation(ArathiRules) }, true);
  const { sim, commander } = exercise;
  const destination = id => sim.nodes.find(node => node.id === id).i;
  function giveOrder(kind, id, node) {
    const selection = { kind, id };
    const result = sim.playerMapOrder(selection, destination(node));
    assert.equal(result.ok, true);
    const step = exercise.stepIndex;
    commander.record(exercise, { channel: `map-${kind}`, selection, result });
    assert.equal(exercise.stepIndex, step);
    for (let i = 0; i < 360; i++) {
      if (commander.update(exercise, dt, (current, seconds) => current.step(seconds))) {
        assert.equal(exercise.stepIndex, step + 1);
        return result.order;
      }
    }
    assert.fail(`未完成步骤「${exercise.step.title}」`);
  }

  const squadOrder = giveOrder('squad', 1, 'st');
  assert.deepEqual(squadOrder.units, sim.raidFor('p').squads[1]);
  const classOrder = giveOrder('class', '盗贼', 'farm');
  assert.deepEqual(classOrder.units.map(id => sim.unitById(id).cls), ['assassin']);
  assert.equal(exercise.step, undefined);
});

test('战场指挥接令后继续行军，阅读提示期间可保留待撤销指令', t => {
  globalThis.CLASSES = CLASSES;
  t.after(() => { delete globalThis.CLASSES; });
  const exercise = createCommanderExercise({ createSimulation: () => createSimulation(ArathiRules) });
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
  assert.equal(commander.cameraUnitIds, null);

  const text = sim.playerCommand(exercise.step.prompt);
  assert.equal(text.ok, true);
  assert.equal(sim.reports.at(-1).input, '2队 防守 马厩');
  assert.match(sim.reports.at(-1).text, /回执/);
  record('text', text);
  assert.equal(update(), false);
  assert.equal(text.order.status, 'pending');
  settle();
  assert.ok(text.order.units.some(id => sim.unitById(id).order === text.order));
  assert.deepEqual(commander.cameraUnitIds, text.order.units);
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
  assert.deepEqual(commander.cameraUnitIds, [memberId]);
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
  assert.deepEqual(commander.cameraUnitIds, groupOrder.units);
  record('cancel-squad', sim.raidCancelSquadOrder('p', 0), { squad: 0 });
  settle();
  assert.equal(sim.raidOrderOf('p', 0), null);
  assert.equal(exercise.step, undefined);
  const completedAt = sim.t;
  observe(1);
  assert.ok(sim.t > completedAt);
});
