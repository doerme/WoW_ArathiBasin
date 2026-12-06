import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanyonRules } from '../canyon.js';
import { createFrostpassRules } from '../frostpass.js';
import { Matrix4, Scene, Vector3 } from '../lib/three/three.module.min.js';
import { midfield } from '../js/canyon-map.js';
import { forts } from '../js/frostpass-map.js';
import { UnitFigures } from '../js/unit-figures.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { ArathiMap, ArathiRules, CLASSES, createSimulation } = new Function(
  scripts.join('\n') + '\nreturn { ArathiMap, ArathiRules, CLASSES, createSimulation };'
)();
globalThis.CLASSES = CLASSES;
globalThis.document = { createElement: () => ({ getContext: () => null }) };

const dt = 1 / 60;

test('三张战场的手动与 AI 移动按减速效果连续切换步态', () => {
  for (const [rules, point] of [
    [ArathiRules, ArathiMap.bases.p], [createCanyonRules(), midfield[0]], [createFrostpassRules(), forts.p.spawn],
  ]) {
    const sim = createSimulation(rules);
    sim.reset();
    sim.t = 30;
    const actor = Object.assign(sim.add('p', 'scout', 'steady', null, 'subtlety'), point, { riseUntil: 0 });
    const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
    const sync = () => figures.sync([actor], sim.t, sim.elevationAt);
    sync();
    const { state } = figures.views.get(actor);
    const tick = (move, frames = 18) => {
      for (let frame = 0; frame < frames; frame++) {
        sim.t += dt;
        move();
        sync();
      }
    };

    assert.ok(sim.takeControl(actor.id, Math.PI / 2), sim.battlefield);
    sim.setControlInput(0.15, 0, true);
    const manual = () => sim.updateUnit(actor, dt);
    const speed = sim.movementSpeed(actor);
    actor.stealth = true;
    assert.ok(sim.movementSpeed(actor) < speed, sim.battlefield);
    tick(manual);
    assert.ok(state.gait > 0.98 && state.run === 1, sim.battlefield);

    const caster = sim.add('e', 'ranged', 'steady', null, 'frostmage');
    actor.stealth = false;
    Object.assign(caster, sim.mapPosition(actor), { x: actor.x + 10, y: actor.y, riseUntil: 0 });
    const frostbolt = CLASSES.frostmage.skills.attacks.find(skill => skill.slow);
    sim.applySkillHit(caster, actor, frostbolt, 1);
    assert.ok(actor.slowT > sim.t, sim.battlefield);
    const beforeSlow = state.stride;
    tick(manual, 1);
    assert.ok(state.run > 0 && state.run < 1, sim.battlefield);
    assert.ok(state.stride > beforeSlow && state.stride - beforeSlow < 1, sim.battlefield);
    tick(manual);
    assert.ok(state.gait > 0.98 && state.run < 0.01, sim.battlefield);

    sim.setControlInput(0, 0);
    const beforeStop = state.stride;
    tick(manual);
    assert.ok(state.gait < 0.01 && state.stride === beforeStop, sim.battlefield);

    sim.t = actor.slowT;
    sim.releaseControl();
    const goal = { ...sim.mapPosition(actor), x: actor.x + 45, y: actor.y };
    const ai = () => sim.moveTo(actor, goal.x, goal.y, dt, 1, false, goal);
    tick(ai);
    assert.ok(state.gait > 0.98 && state.run > 0.99, sim.battlefield);

    actor.slowT = sim.t + 2;
    tick(ai);
    assert.ok(state.run < 0.01, sim.battlefield);
    actor.slowT = 0;
    tick(ai);
    assert.ok(state.run > 0.99 && state.gait > 0.98, sim.battlefield);
  }
});

test('跑步姿态区分各形态，并让骑乘、游泳、跳跃和跟随镜头沿用各自的姿态', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
  const actor = { id: 1, cls: 'warrior', role: 'melee', side: 'p', x: 0, y: 0 };
  const sample = (form, run, { phase = Math.PI / 4, waterDepth = 0, airborne = false, ...unit } = {}) => {
    for (const mesh of figures.meshes) mesh.count = 0;
    const camera = figures.drawUnit({ ...actor, ...unit },
      { form, yaw: 0, stride: phase, gait: 1, run, revivedAt: -Infinity }, 10, 0, {}, undefined,
      true, false, waterDepth, airborne);
    const batch = form === 'wolf' ? figures.spirit : figures.solid;
    const feet = form === 'moonkin' || form === 'tree' ? batch.block : batch.foot;
    return {
      camera, pitch: figures.root.rotation.x, height: figures.root.position.y,
      feet: Array.from({ length: feet.count }, (_, index) => {
        const matrix = new Matrix4();
        feet.getMatrixAt(index, matrix);
        return matrix.toArray();
      }),
    };
  };

  for (const form of ['humanoid', 'robe', 'dracthyr', 'demon', 'bear', 'cat', 'wolf', 'moonkin', 'tree']) {
    const walk = sample(form, 0);
    const run = sample(form, 1);
    assert.ok(run.height > walk.height && run.pitch > walk.pitch, form);
    assert.notDeepEqual(run.feet, walk.feet, form);
    assert.deepEqual(run.camera, walk.camera, form);
  }
  for (const action of [{ mounted: true }, { waterDepth: 20 }, { airborne: true }, { state: 'food' }]) {
    assert.deepEqual(sample('humanoid', 1, action), sample('humanoid', 0, action));
  }
  for (const action of [{ castKind: 'attack' }, { weaponStrike: { time: 9.9, yaw: 0.2, hand: 1 } }]) {
    assert.equal(sample('humanoid', 1, action).pitch, sample('humanoid', 0, action).pitch);
  }
});

test('法袍静止时垂至靴口，走跑时下摆展开，坐姿和骑乘收起下摆', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
  const unit = { id: 1, cls: 'firemage', role: 'ranged', side: 'p', x: 0, y: 0, modelGender: 'female' };
  const matrix = new Matrix4(), offset = new Vector3();
  const morph = { morphTargetInfluences: Array(5) };
  const sample = (pose = {}, action = {}) => {
    for (const mesh of figures.meshes) mesh.count = 0;
    figures.drawUnit({ ...unit, ...action },
      { form: 'robe', yaw: 0, stride: 0, gait: 0, run: 0, revivedAt: -Infinity, ...pose },
      10, 0, {}, undefined, false);
    const { robeTrim, foot } = figures.solid;
    const { geometry } = robeTrim;
    robeTrim.getMatrixAt(0, matrix);
    robeTrim.getMorphAt(0, morph);
    const hem = [...new Set(geometry.index.array)].map(index => {
      const point = new Vector3().fromBufferAttribute(geometry.attributes.position, index);
      for (const [target, positions] of geometry.morphAttributes.position.entries()) {
        point.addScaledVector(offset.fromBufferAttribute(positions, index), morph.morphTargetInfluences[target]);
      }
      return point.applyMatrix4(matrix);
    });
    foot.getMatrixAt(0, matrix);
    return { hem, boot: new Vector3().setFromMatrixPosition(matrix) };
  };
  const low = hem => Math.min(...hem.map(point => point.y));
  const span = (hem, axis) => Math.max(...hem.map(point => point[axis])) - Math.min(...hem.map(point => point[axis]));
  const idle = sample();
  assert.ok(low(idle.hem) > idle.boot.y && low(idle.hem) < idle.boot.y + 0.7);
  assert.deepEqual(sample({}, { castKind: 'attack' }).hem, idle.hem);
  const walking = sample({ stride: Math.PI / 3, gait: 1 });
  const running = sample({ stride: Math.PI / 3, gait: 1, run: 1 });
  assert.ok(span(running.hem, 'z') > span(walking.hem, 'z') && span(walking.hem, 'z') > span(idle.hem, 'z'));
  for (let phase = 0; phase < Math.PI * 2; phase += Math.PI / 12) {
    assert.ok(low(sample({ stride: phase, gait: 1, run: 1 }).hem) > 0);
  }
  assert.deepEqual(sample({ stride: Math.PI / 3 }).hem, idle.hem);

  const seated = sample({}, { state: 'food' });
  assert.ok(low(seated.hem) > 0 && Math.max(...seated.hem.map(point => point.z)) > Math.max(...idle.hem.map(point => point.z)));
  const riding = sample({}, { mounted: true });
  assert.ok(low(riding.hem) > riding.boot.y + 4);
  assert.ok(span(riding.hem, 'x') > span(idle.hem, 'x'));
});
