const createRuntime = require('./generated/arathi-runtime');
const { hudBands, render } = require('./src/view');
const { createWechatSurface } = require('./src/wechat-surface');
const { createFrameBudget } = require('./src/frame-budget');

const SAVE_KEY = 'ab_wechat_preferences_v1';
const STEP = 1 / 60;
const MAX_STEPS = 12;
const SIMULATION_BUDGET_MS = 10;
const canvas = wx.createCanvas();
let gl;
let graphicsVersion = 'Canvas 2D';
try {
  const candidate = canvas.getContext('webgl2', { antialias: false, alpha: false });
  const version = candidate?.getParameter(candidate.VERSION);
  if (typeof version === 'string') {
    gl = candidate;
    graphicsVersion = version;
  }
} catch {
  // Devices without WebGL 2 use the existing Canvas compatibility view.
}
const interfaceCanvas = gl ? wx.createCanvas() : canvas;
const ctx = interfaceCanvas.getContext('2d');
const host = typeof GameGlobal === 'undefined' ? globalThis : GameGlobal;
const requestFrame = canvas.requestAnimationFrame
  ? canvas.requestAnimationFrame.bind(canvas)
  : host.requestAnimationFrame
    ? host.requestAnimationFrame.bind(host)
    : callback => setTimeout(callback, 1000 / 30);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const timeOrigin = Date.now();
const budget = createFrameBudget(Boolean(gl));

function readPreferences() {
  try {
    return wx.getStorageSync(SAVE_KEY) || {};
  } catch {
    return {};
  }
}

let screen;
let frame;
let lastTime = null;
let lastScene = null;
let accumulated = 0;
let dirty = false;
let pending = false;
let hidden = false;
let frameGeneration = 0;
let stage;
let platform;
let lastHud = -Infinity;
let pendingBattle;
let openingMetrics;
const touches = new Map();
let stickId = null;
let pinch = null;
const prefs = readPreferences();
const runtime = createRuntime(() => wx.createCanvas(), () => screen.width);
const state = {
  sim: null, phase: 'prep', profile: prefs.profile === 'wotlk' ? 'wotlk' : 'standard',
  playerClass: runtime.classOrder.includes(prefs.playerClass) ? prefs.playerClass : runtime.defaultClass,
  camera: { x: 0, y: 0, zoom: 1, follow: false, focus: null },
  selected: null, target: null, controlId: null, input: { x: 0, y: 0 },
  speed: 1, paused: false, playing: false, restartPending: false,
};

function savePreferences() {
  try {
    wx.setStorageSync(SAVE_KEY, { playerClass: state.playerClass, profile: state.profile });
  } catch {
    // The battle remains playable when local storage is unavailable.
  }
}

function resize(event) {
  const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
  const width = event?.windowWidth || info.windowWidth;
  const height = event?.windowHeight || info.windowHeight;
  const ratio = Math.min(2, info.pixelRatio || 1);
  const safe = info.safeArea;
  const fits = safe && safe.right <= width + 1 && safe.bottom <= height + 1
    && safe.right - safe.left > width / 2 && safe.bottom - safe.top > height / 2;
  const capsule = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
  screen = {
    width, height, ratio, worldRatio: Math.min(ratio, budget.ratio),
    left: fits ? Math.max(0, safe.left) : 0, right: fits ? Math.max(0, width - safe.right) : 0,
    top: fits ? Math.max(0, safe.top) : 0, bottom: fits ? Math.max(0, height - safe.bottom) : 0,
    capsuleLeft: capsule && capsule.left > width * 0.65 && capsule.top < 55 ? capsule.left : width,
  };
  Object.assign(screen, hudBands(screen));
  const hudRatio = gl ? Math.min(ratio, 1.5) : ratio;
  interfaceCanvas.width = Math.floor(width * hudRatio);
  interfaceCanvas.height = Math.floor(height * hudRatio);
  ctx.setTransform(interfaceCanvas.width / width, 0, 0, interfaceCanvas.height / height, 0, 0);
  stage?.resize();
}

function paint(dt = 0, redraw = false) {
  const now = Date.now() - timeOrigin;
  const showWorld = Boolean(state.sim && screen.width >= screen.height && screen.height >= 270);
  const draws = showWorld ? stage?.render(now, dt, state.sim) : undefined;
  const refreshHud = !stage || redraw || now - lastHud >= 100;
  if (refreshHud) {
    frame = render(ctx, screen, state, runtime, stage && (() => stage.renderCastHud(now)));
    lastHud = now;
  }
  stage?.present(refreshHud, showWorld);
  return draws;
}

function overview() {
  const { w, h } = state.sim.field;
  Object.assign(state.camera, { x: w / 2, y: h / 2, zoom: 1, follow: false, focus: null });
  stage?.overview();
}

function resetInput() {
  for (const [id, action] of touches) {
    if (action.orbit) platform.pointer('pointercancel', id, action.p);
  }
  touches.clear();
  stickId = null;
  pinch = null;
  state.input = { x: 0, y: 0 };
  state.sim?.setControlInput(0, 0);
}

function follow(unit) {
  state.camera.focus = unit.id;
  state.camera.follow = true;
  state.camera.zoom = Math.max(1.6, state.camera.zoom);
  stage?.follow(unit, state.sim, state.sim.control?.unit === unit);
}

function startBattle(playing) {
  resetInput();
  accumulated = 0;
  lastTime = null;
  lastScene = null;
  budget.resetTiming(Date.now());
  const { sim, player } = runtime.start({
    profile: state.profile, playerClass: playing ? state.playerClass : null,
  });
  Object.assign(state, {
    sim, phase: 'fight', playing, paused: false, restartPending: false, speed: 1,
    selected: playing ? player.id : null, controlId: playing ? player.id : null, target: null,
  });
  stage?.showBattle(sim);
  overview();
  if (playing) follow(player);
}

function queueBattle(playing) {
  resetInput();
  openingMetrics = undefined;
  pendingBattle = { playing, loadingPainted: false };
  Object.assign(state, { sim: null, phase: 'loading' });
}

function recordOpening(now, draws, renderStart) {
  const sample = openingMetrics;
  if (sample.previousFrame !== null) sample.frameIntervals.push(now - sample.previousFrame);
  sample.previousFrame = now;
  sample.renderCpu.push(Date.now() - renderStart);
  if (now - sample.firstFrame < 5000) return;
  const p95 = values => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * 0.95)];
  console.info('[阿拉希性能]', JSON.stringify({
    graphics: graphicsVersion, iosHighPerformance: Boolean(host.isIOSHighPerformanceMode),
    firstFrameMs: sample.firstFrameMs, frameIntervalP95Ms: p95(sample.frameIntervals),
    simCpuP95Ms: p95(sample.simulationCpu), renderSubmitP95Ms: p95(sample.renderCpu),
    simulatedSeconds: Number(state.sim.t.toFixed(2)), drawCalls: draws,
    buffer: [canvas.width, canvas.height], worldBuffer: stage?.worldBuffer(), ratio: screen.worldRatio,
  }));
  openingMetrics = undefined;
}

function invalidate() {
  dirty = true;
  schedule();
}

function playingBattle() {
  return state.phase === 'fight' && !state.paused && !state.restartPending;
}

function perform(id) {
  const { sim } = state;
  if (id.startsWith('spec-')) {
    const order = runtime.classOrder;
    const index = order.indexOf(state.playerClass) + (id === 'spec-next' ? 1 : -1);
    state.playerClass = order[(index + order.length) % order.length];
    savePreferences();
  } else if (id === 'rules') {
    state.profile = state.profile === 'standard' ? 'wotlk' : 'standard';
    savePreferences();
  } else if (id === 'watch' || id === 'play') {
    queueBattle(id === 'play');
  } else if (id === 'menu') {
    resetInput();
    Object.assign(state, { sim: null, phase: 'prep', restartPending: false });
  } else if (id === 'replay') {
    queueBattle(state.playing);
  } else if (id === 'resume') {
    state.restartPending = false;
  } else if (id === 'restart' || id === 'pause') {
    resetInput();
    if (id === 'restart') state.restartPending = true;
    if (id === 'pause') state.paused = !state.paused;
  } else if (id === 'speed') {
    state.speed = state.speed >= 4 ? 1 : state.speed * 2;
  } else if (id === 'overview') {
    if (state.camera.zoom > 1) overview();
    else {
      const unit = sim.control?.unit || sim.unitById(state.selected);
      if (unit && !unit.dead) follow(unit);
      else state.camera.zoom = 1.6;
    }
  } else if (id === 'control') {
    if (sim.control) {
      resetInput();
      sim.releaseControl();
      state.controlId = null;
      state.target = null;
      stage?.setTarget(null);
      if (selectedUnit()) follow(selectedUnit());
    } else if (sim.takeControl(state.selected)) {
      state.controlId = state.selected;
      state.target = null;
      follow(sim.control.unit);
    }
  } else if (id === 'jump') {
    sim.queueControlJump();
  } else if (id === 'mount') {
    sim.queueControlMount();
  } else if (id.startsWith('skill-') && sim.control?.unit) {
    const unit = sim.control.unit;
    const entry = sim.controlSkills(unit)[Number(id.slice(6))];
    if (entry) sim.queueControlSkill(entry.id, state.target);
  }
  invalidate();
}

function selectedUnit() {
  return state.sim.unitById(state.selected);
}

function update(generation) {
  if (generation !== frameGeneration) return;
  pending = false;
  if (hidden) return;
  if (pendingBattle) {
    if (pendingBattle.loadingPainted) {
      const beforeStart = Date.now();
      startBattle(pendingBattle.playing);
      pendingBattle = undefined;
      paint(0, true);
      const painted = Date.now();
      openingMetrics = { firstFrameMs: painted - beforeStart, firstFrame: painted,
        previousFrame: painted, frameIntervals: [], renderCpu: [], simulationCpu: [] };
    } else {
      pendingBattle.loadingPainted = true;
      paint(0, true);
    }
    dirty = false;
    schedule();
    return;
  }
  const now = Date.now();
  const active = playingBattle();
  if (active) {
    const sim = state.sim;
    const elapsed = lastTime === null ? 0 : clamp((now - lastTime) / 1000, 0, 0.12);
    lastTime = now;
    accumulated = Math.min(accumulated + elapsed * state.speed, MAX_STEPS * STEP);
    while (accumulated >= STEP - 1e-9 && !sim.over) {
      sim.step(STEP);
      accumulated -= STEP;
      if (Date.now() - now >= SIMULATION_BUDGET_MS) break;
    }
    if (sim.over) {
      resetInput();
      state.phase = 'over';
      dirty = true;
    } else if (!sim.control && state.controlId !== null && sim.takeControl(state.controlId)) {
      resetInput();
      follow(sim.control.unit);
      dirty = true;
    }
  } else {
    lastTime = null;
    lastScene = null;
    budget.resetTiming(now);
    openingMetrics = undefined;
  }
  if (openingMetrics) openingMetrics.simulationCpu.push(Date.now() - now);
  if ((playingBattle() && budget.canRender(now)) || (!playingBattle() && dirty)) {
    const delta = lastScene === null ? 0 : clamp((now - lastScene) / 1000, 0, 0.12);
    lastScene = now;
    const renderStart = Date.now();
    const draws = paint(delta, dirty);
    if (openingMetrics) recordOpening(now, draws, renderStart);
    dirty = false;
    if (stage && playingBattle() && budget.sample(now, Date.now() - now)) {
      const worldRatio = Math.min(screen.ratio, budget.ratio);
      if (worldRatio !== screen.worldRatio) {
        screen.worldRatio = worldRatio;
        stage.resizeWorld();
      }
    }
  }
  if (playingBattle() || dirty) schedule();
}

function schedule() {
  if (hidden || pending) return;
  pending = true;
  const generation = frameGeneration;
  requestFrame(() => update(generation));
}

function point(touch) {
  return { x: touch.clientX ?? touch.x ?? touch.pageX, y: touch.clientY ?? touch.y ?? touch.pageY };
}

function buttonAt(p) {
  return frame.buttons.find(b => p.x >= b.x && p.y >= b.y && p.x <= b.x + b.w && p.y <= b.y + b.h);
}

function onMap(p) {
  const v = frame.view;
  return v && p.x >= v.left && p.y >= v.top && p.x <= v.left + v.width && p.y <= v.top + v.height;
}

function select(p) {
  if (!onMap(p)) return;
  const { sim } = state;
  let hit = stage?.selectUnit(sim, p.x, p.y) ?? null;
  if (!stage) {
    const { scale, x, y } = frame.view;
    let best = 16;
    for (const unit of sim.units) {
      if (unit.dead || sim.control && !sim.targetableForControl(sim.control.unit, unit)) continue;
      const distance = Math.hypot(p.x - x - unit.x * scale, p.y - y - unit.y * scale);
      if (distance < best) {
        best = distance;
        hit = unit;
      }
    }
  }
  if (sim.control) {
    state.target = hit?.id ?? null;
    stage?.setTarget(hit);
    if (hit && hit !== sim.control.unit) {
      const source = sim.control.unit;
      sim.aimControl(Math.atan2(hit.x - source.x, hit.y - source.y), sim.control.pitch);
      applyMovement();
    }
  } else {
    state.selected = hit?.id ?? null;
    if (hit && stage) follow(hit);
  }
  invalidate();
}

function moveStick(p) {
  if (!frame.stick || !state.sim.control) return;
  const stick = frame.stick;
  const dx = (p.x - stick.x) / (stick.radius * 0.8);
  const dy = (p.y - stick.y) / (stick.radius * 0.8);
  const length = Math.hypot(dx, dy);
  const x = length > 0.12 ? dx / Math.max(1, length) : 0;
  const y = length > 0.12 ? dy / Math.max(1, length) : 0;
  state.input = { x, y };
  applyMovement();
  if (!playingBattle()) invalidate();
}

function applyMovement() {
  const { x, y } = state.input;
  if (stage) {
    state.sim.setControlInput(-y, x);
    return;
  }
  const yaw = state.sim.control.yaw;
  state.sim.setControlInput(Math.sin(yaw) * x + Math.cos(yaw) * y, Math.sin(yaw) * y - Math.cos(yaw) * x);
}

function detachCamera() {
  const v = frame.view;
  Object.assign(state.camera, {
    follow: false, x: (v.left + v.width / 2 - v.x) / v.scale, y: (v.top + v.height / 2 - v.y) / v.scale,
  });
}

function mapTouches() {
  return [...touches.values()].filter(touch => touch.mode === 'map');
}

function onStart(event) {
  if (pendingBattle) return;
  for (const t of event.changedTouches) {
    const p = point(t);
    const button = buttonAt(p);
    const stick = frame.stick;
    const useStick = !button && stickId === null && stick && !state.paused
      && Math.hypot(p.x - stick.x, p.y - stick.y) < stick.radius + 9;
    const mode = button ? 'button' : useStick ? 'stick' : onMap(p) ? 'map' : 'none';
    const orbit = Boolean(stage && mode === 'map' && !state.sim.control);
    touches.set(t.identifier, { p, from: p, moved: false, mode, button: button?.id, orbit });
    if (orbit) platform.pointer('pointerdown', t.identifier, p);
    if (useStick) {
      stickId = t.identifier;
      moveStick(p);
    }
  }
  const maps = mapTouches();
  if (maps.length === 2) {
    if (!stage) pinch = Math.max(1, Math.hypot(maps[0].p.x - maps[1].p.x, maps[0].p.y - maps[1].p.y));
    maps.forEach(t => { t.moved = true; });
  }
}

function onMove(event) {
  for (const t of event.changedTouches) {
    const action = touches.get(t.identifier);
    if (!action) continue;
    const prior = action.p;
    action.p = point(t);
    action.moved ||= Math.hypot(action.p.x - action.from.x, action.p.y - action.from.y) > 6;
    if (action.mode === 'stick') moveStick(action.p);
    if (stage && action.mode === 'map') {
      if (action.orbit) platform.pointer('pointermove', t.identifier, action.p);
      const control = state.sim.control;
      if (control && action.moved && !state.paused) {
        state.sim.aimControl(control.yaw - (action.p.x - prior.x) * 0.009,
          clamp(control.pitch + (action.p.y - prior.y) * 0.006, -0.55, 0.55));
      }
      if (state.paused && action.orbit) invalidate();
      continue;
    }
    if (action.mode === 'map' && action.moved && pinch === null && frame.view && state.camera.zoom > 1) {
      detachCamera();
      state.camera.x -= (action.p.x - prior.x) / frame.view.scale;
      state.camera.y -= (action.p.y - prior.y) / frame.view.scale;
      invalidate();
    }
  }
  const maps = mapTouches();
  if (pinch !== null && maps.length === 2 && frame.view) {
    const gap = Math.max(1, Math.hypot(maps[0].p.x - maps[1].p.x, maps[0].p.y - maps[1].p.y));
    detachCamera();
    state.camera.zoom = clamp(state.camera.zoom * gap / pinch, 1, 3.4);
    pinch = gap;
    if (state.camera.zoom === 1) overview();
    invalidate();
  }
}

function onEnd(event, cancel = false) {
  for (const t of event.changedTouches) {
    const action = touches.get(t.identifier);
    touches.delete(t.identifier);
    if (!action) continue;
    if (action.orbit) platform.pointer(cancel ? 'pointercancel' : 'pointerup', t.identifier, point(t));
    if (action.mode === 'stick') {
      stickId = null;
      state.input = { x: 0, y: 0 };
      state.sim.setControlInput(0, 0);
      if (!playingBattle()) invalidate();
    } else if (!cancel && !action.moved) {
      const p = point(t);
      if (action.mode === 'button' && buttonAt(p)?.id === action.button) perform(action.button);
      if (action.mode === 'map') select(p);
    }
  }
  if (mapTouches().length < 2) pinch = null;
}

resize();
if (gl) {
  platform = createWechatSurface(canvas, gl, interfaceCanvas, () => screen, () => wx.createCanvas());
  stage = require('./generated/arathi-scene-runtime')(platform, runtime.sceneGlobals);
} else {
  runtime.board.init(canvas);
}
paint(0, true);
wx.onTouchStart(onStart);
wx.onTouchMove(onMove);
wx.onTouchEnd(event => onEnd(event));
wx.onTouchCancel(event => onEnd(event, true));
wx.onHide(() => {
  hidden = true;
  frameGeneration++;
  pending = false;
  lastTime = null;
  lastScene = null;
  openingMetrics = undefined;
  budget.resetTiming(Date.now());
  resetInput();
});
wx.onShow(() => {
  hidden = false;
  lastTime = null;
  lastScene = null;
  budget.resetTiming(Date.now());
  resize();
  invalidate();
});
if (typeof wx.onWindowResize === 'function') {
  wx.onWindowResize(event => {
    resetInput();
    resize(event);
    invalidate();
  });
}
