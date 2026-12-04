const background = '#171c20';
const surface = '#28343c';
const light = '#ece9df';
const dim = '#aebbc3';
const gold = '#e7cb80';
const sides = { p: '#a6d0f2', e: '#efa894' };

function fill(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function label(ctx, content, x, y, { color = light, size = 13, center = false } = {}) {
  ctx.font = size + 'px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = center ? 'center' : 'left';
  ctx.fillStyle = color;
  ctx.fillText(content, x, y);
}

function button(frame, id, content, x, y, w, h, options = {}) {
  fill(frame.ctx, options.primary ? gold : options.disabled ? '#20292e' : surface, x, y, w, h);
  label(frame.ctx, content, x + w / 2, y + h / 2, {
    color: options.primary ? background : options.disabled ? dim : light,
    center: true,
    size: options.size || 12,
  });
  if (!options.disabled) frame.buttons.push({ id, x, y, w, h });
}

function circle(ctx, x, y, radius, color, outline) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (color) {
    ctx.fillStyle = color;
    ctx.fill();
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function clock(t) {
  const seconds = Math.max(0, Math.ceil(t));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function viewport(frame, sim, camera, manual) {
  const left = frame.left + 6;
  const top = frame.top + 48;
  const width = frame.width - left - frame.right - 6;
  const height = frame.height - top - frame.bottom - (manual ? 54 : 44);
  const scale = Math.min(width / sim.field.w, height / sim.field.h) * camera.zoom;
  const focus = sim.unitById(camera.focus);
  const target = camera.follow && focus && !focus.dead ? focus : camera;
  const halfWidth = Math.min(sim.field.w / 2, width / (2 * scale));
  const halfHeight = Math.min(sim.field.h / 2, height / (2 * scale));
  const centerX = Math.max(halfWidth, Math.min(sim.field.w - halfWidth, target.x));
  const centerY = Math.max(halfHeight, Math.min(sim.field.h - halfHeight, target.y));
  return { left, top, width, height, scale, x: left + width / 2 - centerX * scale,
    y: top + height / 2 - centerY * scale };
}

function renderMap(frame, board, state) {
  const { ctx, view } = frame;
  const { sim, selected, target } = state;
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.left, view.top, view.width, view.height);
  ctx.clip();
  fill(ctx, '#202a22', view.left, view.top, view.width, view.height);
  ctx.translate(view.x, view.y);
  ctx.scale(view.scale, view.scale);
  board.render(sim.t * 1000);
  for (const id of [selected, target]) {
    const unit = sim.unitById(id);
    if (unit && !unit.dead) circle(ctx, unit.x, unit.y, 19, null, id === target ? '#ffb088' : gold);
  }
  ctx.restore();
}

function renderPrep(frame, state, runtime) {
  const { ctx, width, height, left, right, top, bottom } = frame;
  const center = (width + left - right) / 2;
  const mid = (height + top - bottom) / 2;
  fill(ctx, '#202a2d', 0, 0, width, height);
  fill(ctx, background, center - 154, mid - 72, 308, 144);
  label(ctx, '阿拉希盆地', center, mid - 48, { center: true, size: 22, color: gold });
  if (state.phase === 'loading') {
    label(ctx, '正在进入战场…', center, mid + 10, { center: true, size: 14, color: dim });
    return;
  }
  button(frame, 'spec-prev', '‹', center - 115, mid - 26, 35, 25);
  label(ctx, runtime.classes[state.playerClass].name, center, mid - 13, { center: true, size: 14 });
  button(frame, 'spec-next', '›', center + 80, mid - 26, 35, 25);
  button(frame, 'rules', state.profile === 'wotlk' ? '3.3.5a 参考规则' : '模拟器规则', center - 67, mid + 5, 134, 23, { size: 11 });
  button(frame, 'watch', '开始观战', center - 121, mid + 36, 114, 28);
  button(frame, 'play', '确认入局', center + 7, mid + 36, 114, 28, { primary: true });
}

function renderBattle(frame, state, runtime, threeD) {
  const { ctx, width, height, top, bottom, left, right, capsuleLeft } = frame;
  const { sim, camera } = state;
  const actor = sim.control?.unit;
  const selected = sim.unitById(state.selected);
  const start = left + 12;
  const end = width - right - 12;
  const center = (start + end) / 2;
  const rightHeader = Math.min(end, capsuleLeft - 6);
  const scoreCenter = Math.min(center, rightHeader - 172);
  label(ctx, '阿拉希盆地', start, top + 17, { size: 16 });
  label(ctx, threeD ? '15 对 15 · 五点争夺' : '15 对 15 · 2D 兼容模式', start, top + 34, { size: 10, color: dim });
  label(ctx, '联盟 ' + Math.floor(sim.score.p), scoreCenter - 62, top + 24, { size: 13, color: sides.p, center: true });
  label(ctx, clock(sim.timeLimit - sim.t), scoreCenter, top + 24, { size: 15, color: gold, center: true });
  label(ctx, '部落 ' + Math.floor(sim.score.e), scoreCenter + 62, top + 24, { size: 13, color: sides.e, center: true });
  if (state.phase === 'fight') {
    button(frame, 'speed', state.speed + '×', rightHeader - 90, top + 11, 39, 26);
    button(frame, 'pause', state.paused ? '继续' : '暂停', rightHeader - 46, top + 11, 46, 26);
  }

  frame.view = viewport(frame, sim, camera, Boolean(actor));
  if (!threeD) renderMap(frame, runtime.board, state);

  const foot = height - bottom - 33;
  button(frame, 'overview', camera.zoom > 1 ? '全图' : '拉近', start, foot, 45, 27);
  if (state.phase === 'fight') {
    button(frame, 'restart', '重开', start + 50, foot, 43, 27);
    button(frame, 'control', actor ? '交还 AI' : '接管', start + 98, foot, 57, 27, {
      disabled: !actor && (!selected || selected.dead || selected.side !== 'p'),
    });
    if (!actor) {
      label(ctx, selected ? runtime.classes[selected.cls].name : '点选己方单位可接管', start + 166, foot + 13, { size: 11, color: dim });
    } else {
      const radius = height < 350 ? 27 : 34;
      frame.stick = { x: start + 43, y: foot - radius - 9, radius };
      const { x, y } = frame.stick;
      circle(ctx, x, y, radius, '#24343ee8', '#9baeb5');
      circle(ctx, x + state.input.x * radius * 0.55, y + state.input.y * radius * 0.55,
        radius * 0.39, '#aebbc3', '#d8e3e5');
      const skills = sim.controlSkills(actor);
      const skillW = Math.min(65, Math.floor((end - start - 170) / (skills.length + 2)) - 3);
      const controls = skills.length + 2;
      const first = end - controls * (skillW + 3) + 3;
      skills.forEach((entry, index) => {
        const cd = sim.controlCooldown(actor, entry);
        const text = cd >= 1 ? Math.ceil(cd) + ' 秒' : entry.skill.name;
        button(frame, 'skill-' + index, text, first + index * (skillW + 3), foot - 3, skillW, 31,
          { disabled: state.paused || cd >= 1, size: 10 });
      });
      button(frame, 'jump', '跳跃', end - skillW * 2 - 3, foot - 3, skillW, 31, { disabled: state.paused, size: 10 });
      button(frame, 'mount', actor.mounted ? '下马' : '坐骑', end - skillW, foot - 3, skillW, 31,
        { disabled: state.paused, size: 10 });
      label(ctx, runtime.classes[actor.cls].name + ' ' + Math.ceil(actor.hp) + '/' + actor.maxHp,
        start, foot - radius * 2 - 20, { size: 11, color: sides.p });
      if (sim.control.message) label(ctx, sim.control.message, start, foot - radius * 2 - 35, { size: 10, color: gold });
    }
  }

  if (state.phase === 'over' || state.restartPending) {
    frame.buttons.length = 0;
    frame.view = null;
    frame.stick = null;
    fill(ctx, '#11171ac8', 0, 0, width, height);
    const mid = (height + top - bottom) / 2;
    fill(ctx, background, center - 154, mid - 72, 308, 144);
    if (state.restartPending) {
      label(ctx, '重开本场战斗？', center, mid - 30, { center: true, size: 19, color: gold });
      button(frame, 'resume', '继续战斗', center - 106, mid + 16, 100, 30);
      button(frame, 'menu', '返回备战', center + 6, mid + 16, 100, 30, { primary: true });
    } else {
      const title = sim.winner === 'draw' ? '平局' : sim.winner === 'p' ? '据点控制成功' : '据点失守';
      label(ctx, title, center, mid - 37, { center: true, size: 22, color: gold });
      label(ctx, Math.floor(sim.score.p) + '  :  ' + Math.floor(sim.score.e), center, mid - 7, { center: true, size: 15 });
      button(frame, 'menu', '返回备战', center - 106, mid + 17, 100, 30);
      button(frame, 'replay', '再战一局', center + 6, mid + 17, 100, 30, { primary: true });
    }
  }
}

function hudBands({ top, bottom }) {
  return { topBand: top + 46, bottomBand: bottom + 40 };
}

function render(ctx, screen, state, runtime, drawCastHud) {
  const threeD = Boolean(drawCastHud);
  const frame = { ctx, ...screen, buttons: [], view: null, stick: null };
  ctx.clearRect(0, 0, frame.width, frame.height);
  const landscape = frame.width >= frame.height && frame.height >= 270;
  if (landscape && (state.phase === 'prep' || state.phase === 'loading')) {
    renderPrep(frame, state, runtime);
    return frame;
  }
  if (!threeD || !landscape) {
    fill(ctx, background, 0, 0, frame.width, frame.height);
  } else {
    if (state.phase === 'fight') drawCastHud();
    const { topBand, bottomBand } = hudBands(frame);
    fill(ctx, background, 0, 0, frame.width, topBand);
    fill(ctx, background, 0, frame.height - bottomBand, frame.width, bottomBand);
  }
  if (!landscape) {
    label(ctx, '请横屏游玩', frame.width / 2, frame.height / 2, { center: true, size: 20, color: gold });
  } else {
    renderBattle(frame, state, runtime, threeD);
  }
  return frame;
}

module.exports = { hudBands, render };
