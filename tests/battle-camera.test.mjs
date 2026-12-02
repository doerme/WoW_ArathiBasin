import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from '../lib/three/three.module.min.js';
import { BattleCamera } from '../js/battle-camera.js';

const DIRECTIONS = [
  ['forward', 'ArrowUp', 'KeyW'],
  ['left', 'ArrowLeft', 'KeyA'],
  ['backward', 'ArrowDown', 'KeyS'],
  ['right', 'ArrowRight', 'KeyD'],
];
const FRAME_SECONDS = 0.02;
const PAN_SPEED = 500 * 0.65;
const FRAME_DISTANCE = PAN_SPEED * FRAME_SECONDS;
const TAP_DISTANCE = PAN_SPEED * 0.15;

function dispatch(target, type, properties) {
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), properties));
}

function makeButton(cameraPan) {
  let capturedPointer;
  return Object.assign(new EventTarget(), {
    dataset: { cameraPan },
    contains(node) { return node === this; },
    setPointerCapture(id) { capturedPointer = id; },
    hasPointerCapture(id) { return capturedPointer === id; },
    releasePointerCapture() { capturedPointer = undefined; },
  });
}

function setup() {
  const win = new EventTarget();
  let hitButton;
  const doc = Object.assign(new EventTarget(), {
    defaultView: win,
    querySelector: () => null,
    elementFromPoint: () => hitButton,
  });
  const buttons = Object.fromEntries(DIRECTIONS.map(([direction]) => [direction, makeButton(direction)]));
  const pad = Object.assign(new EventTarget(), {
    ownerDocument: doc,
    querySelectorAll: () => Object.values(buttons),
  });
  const container = Object.assign(new EventTarget(), { ownerDocument: doc });
  const controls = Object.assign(new EventTarget(), {
    target: new Vector3(1000, 0, 1000),
    minDistance: 300,
    enabled: true,
    update() {},
  });
  const camera = new PerspectiveCamera();
  function rotate(offsetX, offsetZ) {
    camera.position.copy(controls.target).add(new Vector3(offsetX, 300, offsetZ));
    camera.lookAt(controls.target);
  }
  rotate(0, 400);
  const rig = new BattleCamera(camera, controls, container, pad);
  const sim = { groundAt: () => 0, elevationAt: () => 0, unitById: () => null };

  function tick() {
    const previousTarget = controls.target.clone();
    rig.update(FRAME_SECONDS, sim, 2000, 2000);
    return controls.target.clone().sub(previousTarget);
  }

  function press(direction) {
    hitButton = buttons[direction];
    dispatch(hitButton, 'pointerdown', { button: 0, isPrimary: true, pointerId: 1 });
  }

  function release(direction) {
    const button = buttons[direction];
    dispatch(button, 'pointerup', { pointerId: 1 });
    dispatch(button, 'click', { detail: 1 });
  }

  return { win, buttons, container, camera, controls, rig, sim, rotate, tick, press, release };
}

function assertPan(delta, [x, z], distance, action) {
  const expected = new Vector3(x * distance, 0, z * distance);
  assert.ok(delta.distanceTo(expected) < 1e-8,
    `${action} 的位移为 [${delta.toArray()}]，预期为 [${expected.toArray()}]`);
}

test('三个镜头朝向下四个按钮的点按方向与键盘一致', () => {
  const { win, rotate, tick, press, release } = setup();
  const views = [
    { angle: 0, offset: [0, 400], directions: [[0, -1], [-1, 0], [0, 1], [1, 0]] },
    { angle: 90, offset: [-400, 0], directions: [[1, 0], [0, -1], [-1, 0], [0, 1]] },
    { angle: 180, offset: [0, -400], directions: [[0, 1], [1, 0], [0, -1], [-1, 0]] },
  ];
  for (const { angle, offset, directions } of views) {
    rotate(...offset);
    for (const [index, [direction, arrow, wasd]] of DIRECTIONS.entries()) {
      press(direction);
      release(direction);
      assertPan(tick(), directions[index], TAP_DISTANCE, `${angle}° 按钮 ${direction}`);
      for (const code of [arrow, wasd]) {
        dispatch(win, 'keydown', { code });
        assertPan(tick(), directions[index], FRAME_DISTANCE, `${angle}° 按键 ${code}`);
        dispatch(win, 'keyup', { code });
      }
    }
  }
});

test('长按移动解除跟随，随当前帧的镜头转向，松手即停止', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { controls, rig, sim, rotate, tick, press, release } = setup();
  const unit = { id: 1, x: 1000, y: 1000, dead: false };
  sim.unitById = id => id === unit.id ? unit : null;
  rig.follow(unit, sim);

  press('forward');
  now = 179;
  assertPan(tick(), [0, 0], 0, '等待长按');
  assert.equal(rig.followedUnitId, unit.id);

  now = 200;
  assertPan(tick(), [0, -1], FRAME_DISTANCE, '长按向前');
  assert.equal(rig.followedUnitId, null);

  controls.update = () => rotate(-400, 0);
  now += 20;
  assertPan(tick(), [1, 0], FRAME_DISTANCE, '长按期间转向');

  release('forward');
  assertPan(tick(), [0, 0], 0, '长按后松手');
});

test('键盘或辅助技术激活按钮时也按视角移动一步', () => {
  const { buttons, rotate, tick } = setup();
  rotate(-400, 0);
  dispatch(buttons.right, 'click', { detail: 0 });
  assertPan(tick(), [0, 1], TAP_DISTANCE, '激活向右按钮');
  assertPan(tick(), [0, 0], 0, '一次激活后的下一帧');
});

test('第一人称使用独立镜头，切换后仍跟随同一单位并恢复平移', () => {
  const { win, buttons, container, camera, controls, rig, sim, tick } = setup();
  const unit = { id: 1, x: 1000, y: 1000, dead: false, deaths: 0 };
  sim.unitById = id => id === unit.id ? unit : null;
  const changes = [];
  container.addEventListener('battle-camera-change', event => changes.push(event.detail));
  rig.follow(unit, sim, 'first-person');
  rig.updateFirstPersonPose({ x: 1000, y: 132, z: 1000, yaw: Math.PI / 2 });

  assert.equal(controls.enabled, false);
  assert.notEqual(rig.activeCamera, camera);
  assert.deepEqual(rig.activeCamera.position.toArray(), [1000, 132, 1000]);
  assert.ok(rig.activeCamera.getWorldDirection(new Vector3()).distanceTo(new Vector3(1, 0, 0)) < 1e-8);
  rig.updateFirstPersonPose({ x: 1004, y: 135, z: 1006, yaw: 0 });
  assert.deepEqual(rig.activeCamera.position.toArray(), [1004, 135, 1006]);
  assert.ok(rig.activeCamera.getWorldDirection(new Vector3()).distanceTo(new Vector3(0, 0, 1)) < 1e-8);
  dispatch(win, 'keydown', { code: 'KeyW' });
  dispatch(buttons.right, 'click', { detail: 0 });
  assertPan(tick(), [0, 0], 0, '第一人称平移输入');

  rig.toggleFirstPerson(sim);
  assert.equal(rig.followedUnitId, unit.id);
  assert.equal(rig.activeCamera, camera);
  assert.equal(controls.enabled, true);
  assert.deepEqual(changes, [
    { followedUnitId: unit.id, viewMode: 'first-person' },
    { followedUnitId: unit.id, viewMode: 'third-person' },
  ]);
  dispatch(win, 'keydown', { code: 'KeyW' });
  assertPan(tick(), [0, -1], FRAME_DISTANCE, '第三人称平移');
  assert.equal(rig.followedUnitId, null);
});

test('切换目标会更新第一人称对象，Esc 恢复自由镜头', () => {
  const { win, camera, controls, rig, sim } = setup();
  const a = { id: 1, x: 1000, y: 1000, dead: false, deaths: 0 };
  const b = { id: 2, x: 1200, y: 1150, dead: true, deaths: 2 };
  sim.unitById = id => id === a.id ? a : b;
  const overview = () => assert.fail('有效目标无需切回全图');
  rig.follow(a, sim, 'first-person');
  assert.equal(rig.firstPersonUnit(sim, overview), a);
  rig.follow(b, sim);
  rig.toggleFirstPerson(sim);
  assert.equal(rig.viewMode, 'third-person');
  b.dead = false;
  rig.toggleFirstPerson(sim);
  assert.equal(rig.firstPersonUnit(sim, overview), b);

  dispatch(win, 'keydown', { code: 'Escape' });
  assert.equal(rig.followedUnitId, null);
  assert.equal(rig.viewMode, 'free');
  assert.equal(rig.activeCamera, camera);
  assert.equal(controls.enabled, true);
});

test('第一人称目标阵亡、同帧复活或离场时只返回一次全图', () => {
  for (const lose of [
    unit => { unit.dead = true; },
    unit => { unit.deaths++; },
    (_unit, sim) => { sim.unitById = () => null; },
  ]) {
    const { camera, controls, rig, sim } = setup();
    const unit = { id: 1, x: 1000, y: 1000, dead: false, deaths: 0 };
    sim.unitById = () => unit;
    rig.follow(unit, sim, 'first-person');
    let overviewCount = 0;
    const overview = () => { overviewCount++; };
    lose(unit, sim);
    assert.equal(rig.firstPersonUnit(sim, overview), null);
    assert.equal(rig.firstPersonUnit(sim, overview), null);
    assert.equal(overviewCount, 1);
    assert.equal(rig.followedUnitId, null);
    assert.equal(rig.activeCamera, camera);
    assert.equal(controls.enabled, true);
  }
});
