const assert = require('node:assert/strict');
const { test } = require('node:test');
const { build } = require('../scripts/build-wechat-game.cjs');
const createRuntime = require(build());
const { render } = require('../wechat-game/src/view');
const { createWechatSurface } = require('../wechat-game/src/wechat-surface');
const { createFrameBudget } = require('../wechat-game/src/frame-budget');

test('微信渲染先降低帧率，持续卡顿才降分辨率，稳定后恢复清晰度', () => {
  const budget = createFrameBudget();
  budget.resetTiming(0);
  let frames = 0;
  for (let tick = 0; tick < 120; tick++) {
    const now = tick * 1000 / 60;
    if (!budget.canRender(now)) continue;
    frames++;
    assert.equal(budget.sample(now, tick === 30 ? 50 : 8), false);
  }
  assert.equal(frames, 60);
  assert.equal(budget.ratio, 1);
  let cadenceChanges = 0;
  for (let now = 2080; now <= 2400; now += 50) {
    if (budget.canRender(now) && budget.sample(now, 34)) cadenceChanges++;
  }
  assert.equal(cadenceChanges, 1);
  assert.equal(budget.ratio, 1);
  for (let now = 2450; now <= 4000; now += 100) {
    if (budget.canRender(now)) budget.sample(now, 82);
  }
  assert.equal(budget.ratio, 0.6);
  budget.resetTiming(4500);
  const upgrades = [];
  let healthyFrames = 0;
  for (let tick = 0; tick < 1850; tick++) {
    const now = 4500 + tick * 1000 / 60;
    if (!budget.canRender(now)) continue;
    // Occasional expensive world updates should not stop a mostly smooth session recovering.
    const cost = ++healthyFrames % 55 === 0 ? 40 : 8;
    if (budget.sample(now, cost)) upgrades.push({ now, ratio: budget.ratio });
  }
  assert.ok(upgrades[0].now >= 11_000, '降档后等一段时间再试升档');
  assert.deepEqual(upgrades.map(change => change.ratio), [0.7, 0.85, 1, 1, 1.25, 1.5]);
});

test('微信画布向原三维镜头转发触摸和跟随事件', () => {
  const native = { width: 1, height: 1 };
  const gl = {};
  const context = createWechatSurface(native, gl, {}, () => ({ width: 844, height: 390, ratio: 1.5 }), fakeCanvas);
  let pointer;
  let changed;
  context.canvas.addEventListener('pointerdown', event => { pointer = event; });
  context.container.addEventListener('battle-camera-change', event => { changed = event.detail; });
  context.pointer('pointerdown', 7, { x: 194, y: 98 });
  context.container.dispatchEvent(new context.CustomEvent('battle-camera-change', { detail: { unitId: 4 } }));
  context.canvas.width = 1266;
  assert.deepEqual([pointer.pointerType, pointer.pointerId, pointer.pageX, pointer.pageY], ['touch', 7, 194, 98]);
  assert.equal(changed.unitId, 4);
  assert.equal(native.width, 1266);
  assert.equal(context.canvas.getContext('webgl2'), gl);
});

function fakeCanvas() {
  const marks = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({
    marks,
    fillText(content) { marks.push(content); },
    measureText(content) { return { width: content.length * 10 }; },
    createLinearGradient() { return gradient; },
    createRadialGradient() { return gradient; },
  }, {
    get(target, key) { return target[key] ?? (() => {}); },
  });
  return { getContext: () => ctx };
}

test('微信入口复用现有阿拉希地图、阵容、技能、双规则和结算', () => {
  const runtime = createRuntime(fakeCanvas, () => 844);
  const { sim, player } = runtime.start({ profile: 'wotlk', playerClass: 'warrior' });
  assert.equal(sim.battlefield, 'arathi');
  assert.equal(sim.scoreTarget, 1600);
  assert.equal(sim.respawnEvery, 30);
  assert.equal(sim.startGatesClosed, false);
  assert.deepEqual(sim.nodes.map(n => n.id), ['mill', 'mine', 'bs', 'farm', 'st']);
  assert.equal(sim.units.filter(unit => unit.side === 'p').length, 15);
  assert.equal(sim.units.filter(unit => unit.side === 'e').length, 15);
  assert.equal(sim.controlledUnit(), player);
  assert.equal(player.cls, 'warrior');
  assert.ok(sim.controlSkills(player).some(entry => entry.id.startsWith('attacks:')));
  sim.step(1 / 60);
  assert.ok(sim.t > 0);
  const { sim: standard } = runtime.start({ profile: 'standard', running: false });
  assert.equal(standard.scoreTarget, 2000);
  assert.equal(standard.controlledUnit(), null);
  standard.t = standard.timeLimit;
  standard.step(1 / 60);
  assert.equal(standard.over, true);
});

test('微信原生入口绘制备战、运行现有对局、处理触控并适配横竖屏', t => {
  const canvas = fakeCanvas();
  const ctx = canvas.getContext('2d');
  const event = {};
  const jobs = [];
  let now = 1000;
  let saved;
  let dimensions = { windowWidth: 844, windowHeight: 390, pixelRatio: 3 };
  canvas.requestAnimationFrame = cb => jobs.push(cb);
  const platform = {
    createCanvas: (() => {
      let first = true;
      return () => {
        if (!first) return fakeCanvas();
        first = false;
        return canvas;
      };
    })(),
    getWindowInfo: () => dimensions,
    getStorageSync: () => ({ playerClass: 'warrior' }),
    setStorageSync: (_key, value) => { saved = value; },
  };
  for (const name of ['onTouchStart', 'onTouchMove', 'onTouchEnd', 'onTouchCancel', 'onHide', 'onShow', 'onWindowResize']) {
    platform[name] = handler => { event[name] = handler; };
  }
  t.mock.method(Date, 'now', () => now);
  global.wx = platform;
  t.after(() => { delete global.wx; });
  function tick() {
    now += 34;
    jobs.shift()?.();
  }
  require('../wechat-game/game.js');
  assert.equal(canvas.width, 1688);
  assert.ok(ctx.marks.includes('阿拉希盆地'));
  assert.ok(ctx.marks.includes('确认入局'));
  assert.equal(jobs.length, 0, '备战静止时不启动空转循环');

  const runtime = createRuntime(fakeCanvas, () => 844);
  runtime.board.init(fakeCanvas());
  const { sim, player } = runtime.start({ profile: 'standard', playerClass: 'warrior' });
  const screen = { width: 844, height: 390, left: 0, right: 0, top: 0, bottom: 0, capsuleLeft: 844 };
  const mockState = {
    sim, phase: 'prep', playerClass: 'warrior', profile: 'standard',
    camera: { x: 760, y: 570, zoom: 1, focus: player.id }, input: { x: 0, y: 0 }, speed: 1,
  };
  const touch = (id, x, y) => ({ changedTouches: [{ identifier: id, clientX: x, clientY: y }] });
  function tap(frame, id, identifier = 0) {
    const b = frame.buttons.find(button => button.id === id);
    assert.ok(b, id);
    const gesture = touch(identifier, b.x + b.w / 2, b.y + b.h / 2);
    event.onTouchStart(gesture);
    event.onTouchEnd(gesture);
  }
  const prep = render(ctx, screen, mockState, runtime);
  tap(prep, 'rules');
  assert.equal(saved.profile, 'wotlk');
  tick();
  tap(prep, 'play');
  assert.ok(!ctx.marks.includes('正在进入战场…'));
  tick();
  assert.ok(ctx.marks.includes('正在进入战场…'));
  assert.ok(!ctx.marks.includes('交还 AI'));
  tick();
  assert.ok(ctx.marks.includes('交还 AI'));
  const fight = render(ctx, screen, { ...mockState, phase: 'fight' }, runtime);
  const { stick } = fight;
  event.onTouchStart(touch(1, stick.x + 10, stick.y));
  event.onTouchMove(touch(1, stick.x + 25, stick.y));
  tap(fight, 'jump', 2);
  for (let i = 0; i < 10; i++) {
    tick();
  }
  event.onTouchCancel(touch(1, stick.x + 25, stick.y));
  tap(fight, 'pause');
  tick();
  assert.ok(ctx.marks.includes('继续'));
  event.onHide();
  event.onShow();
  dimensions = { windowWidth: 390, windowHeight: 844, pixelRatio: 2 };
  event.onWindowResize();
  while (jobs.length) tick();
  assert.equal(ctx.marks.at(-1), '请横屏游玩');
});
