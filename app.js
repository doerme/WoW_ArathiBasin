/* ==========================================================
   主流程：开战 → 结算 → 下一战（战术卡暂未启用）
   ========================================================== */

var mode;
var Sim;
var readBattleSave;
var assignBattleModelGenders;
var TEAM_NAMES = { p: '联盟', e: '部落' };
var restartTimer = 0;
var DEFAULT_COMP = { melee: 7, ranged: 5, scout: 3 };

var run = null;
var phase = 'boot';      // boot | prep | fight | over
var PREP_SECONDS = 60;
var prepDeadline = 0;
var delegatePref = null;     // 指挥托管开关偏好（2026-12-08 用户拍板：事先关了 AI 指挥官，
                             // 新一场战斗不重置回开；null=没动过，跟随默认）
var Engine = { raf: 0, last: 0, speed: 1, uiT: 0 };
var battleWrap = document.querySelector('.wrap');
var squadSide = 'p';
var renderedSquadSide;
var squadRows = [];
var supportRows = [];
var supportListKey;
var squadIcons = new Map();
var raidFrameSig = '';
var raidSelected = new Set();
var raidMenuState = null;
var touchPlay;
var mapCommand;
var battleAudio;
var COMMAND_GUIDE_KEY = 'arathi_command_guide_v1';
var commandGuideSeen = false;
var commandGuide = null;
var RAID_VERBS = [
  { v: 'assault', label: '突击' }, { v: 'defend', label: '防守' },
  { v: 'steal', label: '偷点' }, { v: 'support', label: '支援' },
  { v: 'regroup', label: '集结' }, { v: 'retreat', label: '撤退' },
];
/* 魔兽世界职业色（按职业归色，专精变体统一用本职业标准色）。
   团队框架头像背景按这张表着色，和 WoW 团队框架一致。 */
var RAID_CLASS_COLORS = {
  warrior: '#C69B6D', pwar: '#C69B6D', fwar: '#C69B6D',
  paladin: '#F48CBA', hpal: '#F48CBA', retpal: '#F48CBA', ppal: '#F48CBA',
  hunter: '#AAD372', markhunter: '#AAD372', survhunter: '#AAD372', bmhunter: '#AAD372',
  rogue: '#FFF468', assassin: '#FFF468', subtlety: '#FFF468', outlaw: '#FFF468',
  priest: '#FFFFFF', discpriest: '#FFFFFF', shadowpriest: '#FFFFFF', hpriest: '#FFFFFF',
  shaman: '#0070DD', rstsham: '#0070DD', elsham: '#0070DD', ensham: '#0070DD',
  mage: '#3FC7EB', firemage: '#3FC7EB', frostmage: '#3FC7EB', amage: '#3FC7EB',
  warlock: '#8788EE', affwarlock: '#8788EE', deswarlock: '#8788EE', demwarlock: '#8788EE',
  monk: '#00FF98', wwmonk: '#00FF98', mwmonk: '#00FF98', bmonk: '#00FF98',
  druid: '#FF7C0A', gdruid: '#FF7C0A', fdruid: '#FF7C0A',
  rdruid: '#FF7C0A', bdruid: '#FF7C0A',
  dk: '#C41E3A', fdk: '#C41E3A', bdk: '#C41E3A', udk: '#C41E3A',
  dh: '#A330C9', havoc: '#A330C9', vengeance: '#A330C9',
  evoker: '#33937F', devastation: '#33937F', preservation: '#33937F', augvoker: '#33937F',
};
var characterControls;
var lineupInvoker;

function $(id) { return document.getElementById(id); }
function rosterUnits() { return Sim.units.filter(unit => !unit.npc); }

/* ---------------- 存档 ---------------- */
function saveRun(wave = run.wave) {
  try {
    localStorage.setItem(mode.saveKey, JSON.stringify({
      wave, comp: run.comp, fair: run.fair, lineup: run.lineup, mode: run.mode,
    }));
  } catch (e) { /* 无痕模式忽略 */ }
}
function loadRun() {
  try {
    const { saveKey, size } = mode;
    const d = readBattleSave(saveKey);
    if (!d) return null;
    const lineup = Array.isArray(d.lineup)
      ? d.lineup.map(k => Object.hasOwn(LEGACY_CLASS, k) ? LEGACY_CLASS[k] : k)
      : [];
    // 旧存档里由战术卡改过的编制/加成不再生效，只保留战次与公平模式
    return {
      wave: Math.floor(d.wave),
      comp: Object.assign({}, DEFAULT_COMP),
      fair: d.fair === undefined ? true : !!d.fair,
      mode: d.mode === 'random' ? 'random' : 'rated',
      // 老存档里若还留着旧模型（paladin/rogue/dk），映射到当前专精，
      // 否则它们会绕过 CLASS_ORDER 混进赛场。
      lineup: lineup.length === size && lineup.every(playableClass)
        ? lineup
        : generateLineup(d.mode === 'random' ? 'random' : 'rated'),
    };
  } catch (e) { return null; }
}
function generateLineup(kind) {
  return lineupForMode(kind, null, mode.size, mode.ratedCounts, mode.id);
}

/* ---------------- 开局 ---------------- */
function newRun(fromSave) {
  const s = fromSave || null;
  // 阵容模式：评级阵容（配比合理）/ 完全随机（对手每个位置各抽各的）
  const lineupMode = s && s.mode === 'random' ? 'random' : 'rated';
  run = {
    wave: s ? s.wave : 1,
    comp: Object.assign({}, DEFAULT_COMP),
    /* 没配过队伍就按当前模式给一套：评级模式给评级阵容，随机模式随机抽。
       之后玩家自己在「配置职业」里改什么就是什么，只有对手每战重抽。 */
    lineup: s && s.lineup ? s.lineup.slice() : generateLineup(lineupMode),
    mode: lineupMode,
    foeLineup: null,
    // 公平模式：双方数值完全对等，只比阵容和打法（默认开）
    fair: s && s.fair !== undefined ? !!s.fair : true,
  };
  startBattle();
}

/* ---------------- 开战 ---------------- */
function startBattle() {
  $('game-menu').open = $('camera-menu').open = $('speed-menu').open = false;
  hideCommandGuide();
  closeBattleInfo();
  closeBattleCommands();
  characterControls?.release();
  $('result').classList.add('hidden');
  window.FXDEMO = window.FXDEMO_FOE = null;
  /* 公平模式：两边都是 1.00，谁也别吃数值 —— 只比阵容和打法。
     关掉时敌方按波次变精锐，我方固定不加成（战术卡暂未启用）。 */
  const fair = !!run.fair;
  const pBuff = { hp: 1, atk: 1, spd: 1, cap: 1, respawn: 1, head: 0 };
  const eBuff = fair ? { hp: 1, atk: 1, spd: 1 } : enemyBuff(run.wave);

  Sim = mode.createSimulation();
  Sim.reset({
    wave: run.wave,
    headP: 0,
    respawnEvery: mode.fixedRulesProfile ? Sim.defaultRespawn : 10,
    commanderMode: mode.commanderMode ?? 2,
  });
  Sim.capMul = { p: 1, e: 1 };

  /* 对手阵容每战重抽：评级模式保持配比，随机模式按热度抽取。 */
  const { size } = mode;
  run.foeLineup = generateLineup(run.mode);

  for (const u of makeSquad(null, null, run.lineup, size)) Sim.add('p', u.role, u.trait, pBuff, u.cls);
  for (const u of makeSquad(null, null, run.foeLineup, size)) Sim.add('e', u.role, u.trait, eBuff, u.cls);
  assignBattleModelGenders(Sim.units, Sim.t);
  Sim.interleave();
  /* 指挥托管偏好延续（2026-12-08 用户拍板）：上一场关了 AI 指挥官，
     这一场备战期就保持关——不许 reset 把开关悄悄翻回「开」。
     直接写 cmdSides/delegate（不走 setDelegate，免得备战期冒战报）。 */
  if (delegatePref === false) { Sim.cmdSides.p = false; Sim.delegate = false; }

  phase = 'prep';
  Engine.speed = 1;
  battleAudio?.attach(Sim);
  resetRestartButton();
  saveRun();
  window.V3?.showBattle(mode, Sim);
  buildObjectiveList();
  buildSquadList();
  raidFrameSig = '';
  raidSelected.clear();
  buildRaidFrame(true);
  renderAll();
  openPrep();
  Engine.start();
}

function openPrep() {
  const clock = $('prep-clock');
  clock.textContent = PREP_SECONDS;
  clock.classList.remove('urgent');
  $('prep-description').textContent = '每个稳定据点每秒产出 ' + RES_PER_NODE + ' 资源，争夺中暂停产出。先到 '
    + Sim.scoreTarget + ' 或时间结束时资源领先的一方获胜。';
  const dialog = $('prep');
  dialog.hidden = false;
  dialog.focus({ preventScroll: true });
  prepDeadline = performance.now() + PREP_SECONDS * 1000;
}

function finishPrep() {
  if (phase !== 'prep') return;
  const prep = $('prep');
  const focused = prep.contains(document.activeElement);
  prep.hidden = true;
  phase = 'fight';
  Sim.openStartGates?.();
  Engine.setSpeed(1);
  renderAll();
  if (focused) $('stage3d').focus({ preventScroll: true });
}

function tickPrep() {
  const seconds = Math.ceil((prepDeadline - performance.now()) / 1000);
  if (seconds <= 0) {
    finishPrep();
    return;
  }
  const clock = $('prep-clock');
  if (clock.textContent !== String(seconds)) {
    clock.textContent = seconds;
    clock.classList.toggle('urgent', seconds <= 10);
  }
}

/* ---------------- 指挥入门 ---------------- */
function hideCommandGuide() {
  commandGuide = null;
  $('command-guide').hidden = true;
  battleWrap.append($('command-guide'));
  mapCommand?.setLessonFocus();
  $('pc-input').removeAttribute('aria-describedby');
}

function dismissCommandGuide() {
  commandGuideSeen = true;
  try { localStorage.setItem(COMMAND_GUIDE_KEY, '1'); } catch {}
  const mapOpen = $('map-command-dialog').open;
  const drawerOpen = battleWrap.hasAttribute('data-command-open');
  hideCommandGuide();
  if (mapOpen) $('map-command-close').focus({ preventScroll: true });
  else if (drawerOpen) $('pc-input').focus({ preventScroll: true });
  else if (phase === 'fight') $('stage3d').focus({ preventScroll: true });
}

function startCommanding(forceGuide = false) {
  if (!Sim?.supportsPlayerCommand || phase === 'over') return;
  finishPrep();
  if ((forceGuide || !commandGuideSeen) && !commandGuide) commandGuide = {};
  $('battle-command-open').click();
}

function refreshCommandGuide() {
  if (!commandGuide) return;
  const review = commandGuide.order?.review;
  if (review && !commandGuide.moved) {
    commandGuide.moved = [...review.received].some(([id, start]) => {
      const unit = Sim.unitById(id);
      return unit?.order === commandGuide.order && !unit.dead && unit.state === 'move'
        && Math.hypot(unit.x - start.x, unit.y - start.y) >= 8;
    });
  }
  const mapOpen = $('map-command-dialog').open;
  const drawerOpen = battleWrap.hasAttribute('data-command-open');
  let instruction = '打开「指挥」，给一支队伍下令。';
  if (!review && (mapOpen || drawerOpen)) {
    const squad = Sim.raidFor('p').squads.findIndex(ids => ids.some(id => Sim.unitById(id)?.dead === false));
    const label = (squad + 1) + '队';
    const bySquad = mapOpen && mapCommand.commandBy === 'squad';
    const highlight = bySquad && squad >= 0 ? '[data-key="' + squad + '"]' : undefined;
    if (mapOpen && mapCommand.lessonFocus !== highlight) mapCommand.setLessonFocus(highlight);
    commandGuide.example = squad >= 0 ? label + ' 防守 马厩' : '';
    instruction = squad < 0 ? '等待队员复活后再下令。'
      : bySquad ? '点选' + label + '旗，再点马厩下令。'
      : mapOpen ? '点选一个职业旗，再点马厩下令。'
      : '输入「' + commandGuide.example + '」并下达。';
  }
  const received = review?.received.size ?? 0;
  const arrived = review?.arrived.size ?? 0;
  const paused = Engine.speed === 0 ? ' · 已暂停' : '';
  const finished = commandGuide.moved || arrived > 0;
  const progress = arrived ? arrived + ' 人已到位'
    : review?.end ? '指令已结束，可再下达一条'
    : commandGuide.moved ? '已开始行军' : '等待部队行动';
  const message = review ? review.recipient + ' · ' + review.verb + review.target + ' · '
    + received + '/' + review.units.length + ' 人接令 · ' + progress + paused : instruction;
  const guide = $('command-guide');
  const parent = mapOpen ? $('map-command-guide-slot') : drawerOpen ? $('command-guide-slot') : battleWrap;
  if (guide.parentElement !== parent) parent.append(guide);
  guide.hidden = false;
  const status = $('command-guide-message');
  if (status.textContent !== message) status.textContent = message;
  $('command-guide-example').hidden = Boolean(review) || !drawerOpen || !commandGuide.example;
  $('command-guide-view').hidden = !review || !mapOpen && !drawerOpen;
  const dismiss = $('command-guide-dismiss');
  const dismissText = finished ? '完成引导' : '跳过引导';
  if (dismiss.textContent !== dismissText) dismiss.textContent = dismissText;
  if (!review && drawerOpen) $('pc-input').setAttribute('aria-describedby', 'command-guide-message');
  else $('pc-input').removeAttribute('aria-describedby');
}

function guideOrder(result) {
  if (!commandGuide || phase !== 'fight') return;
  const order = result?.order ?? result?.calls?.find(call => call.ok && call.order)?.order;
  if (!order?.review) return;
  commandGuide.order = order;
  commandGuide.moved = false;
  mapCommand.setLessonFocus();
  refreshCommandGuide();
}

function showGuideMarch() {
  if (!commandGuide?.order) return;
  closeBattleCommands();
  V3.overview();
  $('stage3d').focus({ preventScroll: true });
}

/* ---------------- 特效演示模式 ----------------
   ?fxdemo：跳过菜单直接开一场只有平衡德的表演局，星辰坠落持续激活、
   脚下持续刷新日光圈，镜头跟着人走 —— 用来截图验收 3D 原生技能表现。 */
function fxDemoStart() {
  /* 演示局也要给侧栏一个最小可用的 run，免得 refreshTop 读 run.wave 报错 */
  run = { wave: 1, fair: true, mode: 'rated', lineup: ['bdruid'], foeLineup: ['warrior'] };
  Sim = mode.createSimulation();
  Sim.reset({ target: 9999999, time: 99999, respawnEvery: 6 });
  Sim.capMul = { p: 1, e: 1 };
  const center = Sim.nodes[NODE_BS];
  const u = Sim.add('p', 'ranged', 'steady', { hp: 1, atk: 1, spd: 1 }, 'bdruid');
  u.x = center.x; u.y = center.y;
  u.auraVisual = skillVisualEvent(u, CLASSES.bdruid.skills.burst);
  window.FXDEMO = u;
  /* 假人当台风靶子，站平衡德正南方 */
  const foe = Sim.add('e', 'melee', 'steady', { hp: 1, atk: 1, spd: 1 }, 'warrior');
  foe.x = center.x + 90; foe.y = center.y + 210;
  window.FXDEMO_FOE = foe;
  phase = 'fight';
  buildObjectiveList();
  buildSquadList();
  raidFrameSig = '';
  buildRaidFrame(true);
  Engine.speed = 2;
  renderAll();
  Engine.start();
}
function fxDemoTick() {
  const u = window.FXDEMO;
  if (!u || u.dead) return;
  /* 星辰坠落常开：auraT 永远比当前时刻多 2 秒，渲染层据此持续落星 */
  u.auraT = Sim.t + 2;
  u.auraNext = Math.min(u.auraNext || Sim.t, Sim.t + 1);
  u.auraR = 40 * 3;
  u.auraDps = 0.13;
  u.auraMoonfire = 0.10;
  /* 日光圈跟随：每 1.2 秒在脚下压一片 20 码区域 */
  if (Sim.t >= (u._zoneNext || 0)) {
    u._zoneNext = Sim.t + 1.2;
    Sim.zones.push({ ...skillVisualEvent(u, CLASSES.bdruid.skills.interrupt),
      x: u.x, y: u.y, dx: u.face || 1, dy: 0, r: 20 * 3, until: Sim.t + 4, side: 'p', nextFx: Sim.t });
  }
  /* 演示用假人保持存活并周期性吃一发台风 */
  const foe = window.FXDEMO_FOE;
  if (foe && !foe.dead) {
    foe.hp = foe.maxHp;
    if (Sim.t >= (u._tyNext || 0)) {
      u._tyNext = Sim.t + 1.5;
      Sim.castTactical(u, foe, CLASSES.bdruid.skills.tactical);
    }
  }
  u.hp = u.maxHp;
  if (window.V3 && V3.controls) {
    const ground = Sim.groundAt(u.x, u.y);
    V3.controls.target.set(u.x, ground, u.y);
    V3.camera.position.set(u.x + 120, ground + 260, u.y + 340);
  }
}

/* ---------------- 主循环 ---------------- */
function stepSimulation(sim, seconds) {
  for (let i = 0; seconds > 0.0001 && i < 12; i++) {
    const dt = Math.min(seconds, 1 / 60);
    sim.step(dt);
    seconds -= dt;
  }
}

Engine.start = function () {
  if (this.raf) return;
  this.last = performance.now();
  const tick = (ts) => {
    this.raf = requestAnimationFrame(tick);
    const raw = Math.max(0, Math.min(0.06, (ts - this.last) / 1000));
    this.last = ts;
    this.uiT += raw * 1000;
    const refreshUi = this.uiT > 110;
    if (refreshUi) this.uiT = 0;

    if (!Sim) return;

    if (window.FXDEMO) fxDemoTick();
    if (phase === 'prep') tickPrep();
    else if (phase === 'fight' && this.speed > 0) {
      stepSimulation(Sim, raw * this.speed);
      if (Sim.over) onEnd();
      else if (!window.FXDEMO) battleAudio?.update(phase, this.speed);
    }

    if (window.V3) V3.render(ts, raw, Sim, mode, {
      allowIdleFollow: phase === 'fight' && this.speed > 0 && $('prep').hidden,
    });
    mapCommand.render(ts);
    characterControls?.refresh();
    if (refreshUi) { refreshTop(); refreshSide(); mapCommand.refresh(); refreshCommandGuide(); }
  };
  this.raf = requestAnimationFrame(tick);
};

/* ---------------- 结算 ---------------- */
function onEnd() {
  hideCommandGuide();
  closeBattleInfo();
  closeBattleCommands();
  $('game-menu').open = $('camera-menu').open = false;
  phase = 'over';
  characterControls?.release();
  const win = Sim.winner === 'p';
  const draw = Sim.winner === 'draw';

  if (win) run.wave += 1;
  saveRun(win ? run.wave : 1);
  renderAll();
  showResult(win, draw);
  Engine.setSpeed(0);
}

function showResult(win, draw) {
  const t = $('r-title');
  const result = mode.result(Sim, win, draw);
  t.textContent = result.title;
  t.className = 'rtitle ' + (win ? 'win' : draw ? 'draw' : 'lose');

  const roster = rosterUnits();
  const pK = roster.filter(u => u.side === 'p').reduce((a, u) => a + u.kills, 0);
  const eK = roster.filter(u => u.side === 'e').reduce((a, u) => a + u.kills, 0);

  const rows = [
    ...result.rows,
    ['击杀', pK + ' : ' + eK],
    ['用时', Math.round(Sim.t) + ' 秒'],
  ];

  $('r-stats').innerHTML = rows.map(r =>
    '<div class="rrow"><i>' + r[0] + '</i><b>' + r[1] + '</b></div>'
  ).join('');

  renderBoard();

  $('r-note').textContent = result.note;
  renderBattleReview();
  $('r-unit-stats').open = false;

  const b = $('r-btn');
  b.textContent = win ? '继续 · 第 ' + run.wave + ' 战' : '重 新 开 始';
  b.dataset.act = win ? 'next' : 'restart';
  $('result-ops-export').hidden = !Sim._opsLog?.snaps.length;
  window.V3?.battleCamera.clearInput();
  $('result').classList.remove('hidden');
  $('result').querySelector('.rbox').scrollTop = 0;
  t.focus({ preventScroll: true });
}

function renderBattleReview() {
  const events = Sim.objectiveHistory;
  const orders = Sim.playerOrderHistory;
  $('r-review').hidden = !events || !orders;
  if (!events || !orders) return;

  const changes = events.filter(event => event.kind === 'capture' || event.kind === 'retake');
  const highlights = changes.length > 4 ? [changes[0], ...changes.slice(-3)]
    : changes.length ? changes : events.slice(-4);
  const pointActions = { contest: '开旗', capture: '占领', retake: '反夺', failed: '开旗确认失败' };
  const orderEnd = { cancelled: '已撤销', replaced: '已被新指令覆盖', expired: '已到期', finished: '执行结束' };
  const pointRow = event => reviewRow(event.t, TEAM_NAMES[event.side] + pointActions[event.kind] + ' · ' + event.name,
    '当时资源 ' + Math.floor(event.score.p) + ' : ' + Math.floor(event.score.e), event.side);
  const orderRow = order => reviewRow(order.t,
    order.recipient + ' · ' + order.verb + order.originalTarget
      + (order.originalTarget === order.target ? '' : ' → ' + order.target),
    [order.received.size + '/' + order.units.length + ' 人接令', order.arrived.size + ' 人到位', order.goal,
      order.reassigned.size && order.end !== 'replaced' ? order.reassigned.size + ' 人曾被改派' : '',
      orderEnd[order.end] ?? '结算时仍有效'].filter(Boolean).join(' · '));

  $('r-no-objectives').hidden = events.length > 0;
  $('r-no-orders').hidden = orders.length > 0;
  $('r-objectives').replaceChildren(...highlights.map(pointRow));
  $('r-orders').replaceChildren(...orders.slice(-2).map(orderRow));
  const timeline = $('r-all-objectives');
  timeline.open = false;
  timeline.hidden = events.length <= highlights.length;
  timeline.querySelector('summary').textContent = '完整据点时间线（' + events.length + ' 条）';
  timeline.querySelector('ol').replaceChildren(...(timeline.hidden ? [] : events.map(pointRow)));
  const allOrders = $('r-all-orders');
  allOrders.open = false;
  allOrders.hidden = orders.length <= 2;
  allOrders.querySelector('summary').textContent = '全部指令（' + orders.length + ' 条）';
  allOrders.querySelector('ol').replaceChildren(...(allOrders.hidden ? [] : orders.map(orderRow)));
}

function reviewRow(seconds, label, detail, side) {
  const timestamp = document.createElement('time');
  const whole = Math.floor(seconds + 1e-6);
  timestamp.textContent = Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
  timestamp.dateTime = 'PT' + whole + 'S';
  const text = document.createElement('span');
  text.textContent = label;
  const meta = document.createElement('small');
  meta.textContent = detail;
  text.append(meta);
  const row = document.createElement('li');
  if (side) row.dataset.side = side;
  row.append(timestamp, text);
  return row;
}

/* ---------------- 结算：逐人统计 ---------------- */
function renderBoard() {
  const fmt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : Math.round(n);
  const roster = rosterUnits();
  const side = key => {
    const all = roster.filter(u => u.side === key);
    const sum = k => all.reduce((a, u) => a + (u[k] || 0), 0);
    // 按伤害降序；同伤害时治疗高者靠前
    const sorted = all.slice().sort((a, b) =>
      (b.dmgDone || 0) - (a.dmgDone || 0) || (b.healDone || 0) - (a.healDone || 0));
    const rows = sorted.map((u, i) => {
      const cls = CLASSES[u.cls] || CLASSES.warrior;
      return '<tr class="' + (i === 0 ? 'rd-top' : '') + '">' +
        '<td><span class="rd-name"><i class="rd-dot" style="background-color:' + cls.color + '"></i>' +
          cls.name + '</span></td>' +
        '<td>' + fmt(u.dmgDone || 0) + '</td>' +
        '<td>' + fmt(u.healDone || 0) + '</td>' +
        '<td>' + fmt(u.dmgTaken || 0) + '</td>' +
        '<td>' + (u.kills || 0) + '</td>' +
        '<td>' + (u.deaths || 0) + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="rd-side ' + key + '">' +
      '<h4>' + (key === 'p' ? '我 方' : '敌 方') +
        '<span>' + fmt(sum('dmgDone')) + ' 伤害 · ' + fmt(sum('healDone')) + ' 治疗 · ' +
          sum('kills') + ' 击杀</span></h4>' +
      '<div class="rd-scroll"><table class="rdt"><thead><tr>' +
        '<th>职业</th><th>伤害</th><th>治疗</th><th>承伤</th><th>击杀</th><th>死亡</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  };
  $('r-detail').innerHTML = '<div class="rd-cols">' + side('p') + side('e') + '</div>';
}

/* ---------------- 渲染：顶栏 ---------------- */
function refreshTop() {
  $('wave').textContent = run.wave;
  const { p, e } = Sim.score;
  const target = Sim.scoreTarget;
  const sp = Math.floor(p), se = Math.floor(e);
  $('sc-p').textContent = sp;
  $('sc-e').textContent = se;
  $('bar-p').style.width = Math.min(100, sp / target * 100) + '%';
  $('bar-e').style.width = Math.min(100, se / target * 100) + '%';
  $('score-target').textContent = mode.scoreLabel || '目标 ' + target;
  $('score-target').title = mode.scoreLabel ? '满额 ' + target : '';
  const unlimited = !Number.isFinite(Sim.timeLimit);
  const seconds = unlimited ? Math.floor(Sim.t) : Math.max(0, Math.ceil(Sim.timeLimit - Sim.t));
  $('clock-label').textContent = unlimited ? '用时' : '剩余';
  const clock = mode.clock(seconds);
  $('clock').textContent = typeof clock === 'number'
    ? Math.floor(clock / 60) + ':' + String(clock % 60).padStart(2, '0')
    : clock;
}

/* ---------------- 渲染：侧栏据点 ---------------- */
function buildObjectiveList() {
  const wasOpen = $('service-list')?.open ?? false;
  mode.buildObjectives(Sim, $);
  if (!mode.services?.length) return;
  const details = document.createElement('details');
  details.id = 'service-list';
  details.open = wasOpen;
  const heading = document.createElement('summary');
  heading.textContent = '战场勤务';
  const rows = document.createElement('div');
  rows.className = 'service-items';
  details.append(heading, rows);
  for (const site of mode.services) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nrow service-row';
    button.dataset.cameraX = site.x;
    button.dataset.cameraY = site.y;
    button.dataset.cameraHeight = Sim.elevationAt(site.x, site.y, site);
    button.dataset.cameraRange = site.role === 'revival' ? 1 : 1.6;
    if (site.role === 'supply') button.dataset.supplyId = site.id;
    if (site.cameraBuilding) button.dataset.cameraBuilding = site.cameraBuilding;
    button.title = '定位' + site.name;
    const name = document.createElement('span');
    name.textContent = site.name;
    const status = document.createElement('span');
    status.className = 'service-status';
    status.id = 'service-status-' + site.id;
    button.append(name, status);
    rows.append(button);
  }
  $('node-list').append(details);
}

function refreshObjectives() {
  mode.refreshObjectives(Sim, $);
  for (const site of mode.services || []) {
    const label = $('service-status-' + site.id);
    if (!label) continue;
    const { detail, side } = site.status(Sim);
    if (label.textContent !== detail) label.textContent = detail;
    if (label.dataset.side !== (side || '')) label.dataset.side = side || '';
  }
}

/* ---------------- 渲染：观战名单 ---------------- */
function mountSquadRows(container, units) {
  container.innerHTML = units.map(u => {
    const cls = CLASSES[u.cls];
    const trait = TRAITS[u.trait];
    if (!squadIcons.has(u.cls)) squadIcons.set(u.cls, classIcon(u.cls, cls.color).toDataURL());
    return '<button type="button" class="srow' + (u.npc ? ' npc-row' : '') + '" data-unit-id="' + u.id +
      '" aria-pressed="false">' +
      '<i class="sdot ' + u.side + '" style="background-color:' + cls.color +
      ';background-image:url(' + squadIcons.get(u.cls) + ')"></i>' +
      '<span class="sn">' + (u.npcName || cls.name) + '</span>' +
      '<span class="st" title="' + (CAP_STYLE_TEXT[trait.cap] || '') + '">' +
      (u.npc ? '' : trait.name) + '</span><span class="ss"></span></button>';
  }).join('');
  return units.map((unit, i) => {
    const button = container.children[i];
    return { unit, button, status: button.querySelector('.ss') };
  });
}

function buildSquadList() {
  renderedSquadSide = visibleSquadSide();
  const squad = $('squad');
  const focused = squad.contains(document.activeElement) ? document.activeElement.dataset.unitId : null;
  const units = rosterUnits().filter(u => u.side === renderedSquadSide);
  units.sort((a, b) => CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls) || a.id - b.id);
  for (const button of $('squad-sides').children) {
    button.setAttribute('aria-pressed', String(button.dataset.side === renderedSquadSide));
  }
  squadRows = mountSquadRows($('squad-roster'), units);
  squad.scrollTop = 0;
  supportListKey = null;
  refreshSquad();
  if (focused) {
    const button = squad.querySelector('[data-unit-id="' + focused + '"]') || $('camera-overview');
    button.focus({ preventScroll: true });
  }
}

function visibleSquadSide() {
  return battleWrap.hasAttribute('data-chase') && !$('battle-info').open ? 'p' : squadSide;
}

function refreshSquadSelection(id) {
  for (const { unit, button } of [...squadRows, ...supportRows]) {
    button.setAttribute('aria-pressed', String(unit.id === id));
  }
}

function refreshFollowState() {
  if (!Sim) return;
  const id = window.V3?.followedUnitId ?? null;
  const isChaseView = window.V3?.isChaseView ?? false;
  battleWrap.toggleAttribute('data-chase', isChaseView);
  if (isChaseView) {
    closeBattleCommands();
    $('speed-menu').open = false;
  }
  $('squad-heading').textContent = isChaseView && !$('battle-info').open ? '我方部队' : '部队名单';
  if (renderedSquadSide !== visibleSquadSide()) buildSquadList();
  refreshSquadSelection(id);
  const release = $('camera-release');
  const perspective = $('camera-perspective');
  const restoreFocus = id === null && (document.activeElement === release || document.activeElement === perspective);
  release.hidden = perspective.hidden = id === null;
  perspective.setAttribute('aria-pressed', String(isChaseView));
  const hideOrbitControls = !window.V3 || Boolean(window.FXDEMO) || isChaseView;
  $('camera-pan').hidden = $('camera-zoom').hidden = hideOrbitControls;
  $('camera-rotate').hidden = hideOrbitControls || !touchPlay?.matches;
  $('camera-auto-status').hidden = !window.V3?.battleCamera.isAutoFollowView;
  $('orbit-viewhint').hidden = isChaseView;
  $('chase-viewhint').hidden = !isChaseView;
  if (id !== null) perspective.disabled = Sim.unitById(id)?.dead !== false;
  if (restoreFocus) $('camera-overview').focus({ preventScroll: true });
}

function refreshSquad() {
  const support = Sim.units.filter(u => u.npc && u.side === renderedSquadSide);
  const key = support.map(unit => unit.id).join(',');
  if (supportListKey !== key) {
    supportListKey = key;
    supportRows = mountSquadRows($('squad-support'), support);
    refreshSquadSelection(window.V3?.followedUnitId ?? null);
  }
  for (const { unit: u, button, status: el } of [...squadRows, ...supportRows]) {
    const txt = u.npc && u.dead ? '阵亡' : Sim.taskText(u);
    const title = button.getAttribute('aria-pressed') === 'true' ? '解除跟随'
      : u.dead ? '第三人称跟随' : '背后视角观战';
    if (button.title !== title) button.title = title;
    if (el.textContent === txt) continue;
    el.textContent = txt;
    el.title = txt;
    el.className = 'ss' +
      (u.dead ? ' dead' :
        (Sim.orderActive(u) && u.order.source === 'player') ? ' pc-order' :
        txt.indexOf('令·') === 0 ? ' order' :
        /^(开旗|扛旗|持旗)/.test(txt) ? ' flag' :
          txt === '交战' ? ' fight' :
            txt.indexOf('夺点') === 0 || txt.indexOf('进攻') === 0 || txt.indexOf('打断') === 0 ? ' push' :
              txt.indexOf('死守') === 0 || txt.indexOf('驻守') === 0 || txt.indexOf('就位') === 0 ? ' back' : '');
  }
  const perspective = $('camera-perspective');
  if (!perspective.hidden) perspective.disabled = Sim.unitById(window.V3.followedUnitId)?.dead !== false;
}

/* ---------------- 团队框架：8 小队 · 拖放编队 · 右键下令 ----------------
   框架只管「谁跟谁一队」和「给谁下命令」，不打乱单位 AI 的战斗打法。
   15 人全在 1–8 队里；没被玩家下令的队由 AI 调度器自由发挥，编队 = 玩家指挥的基本单位。 */
function raidTargets(sim) {
  if (sim.commandTargets) return sim.commandTargets() || [];
  return (sim.nodes || []).map((n, i) => ({ id: i, name: n.name, num: true }));
}
function raidNodeValue(t) {
  return typeof t.id === 'number' ? t.id : String(t.id);
}
function raidRgba(hex, alpha) {
  const h = String(hex || '#9ca3af').replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const n = parseInt(full, 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function raidSlotHtml(sim, id) {
  if (id == null) return '<div class="raid-slot empty" title="空位（把人拖进来）">·</div>';
  const u = sim.unitById(id);
  if (!u) return '<div class="raid-slot empty">·</div>';
  const nm = (CLASSES[u.cls] || {}).name || u.cls;
  const label = nm.slice(0, 2);
  /* WoW 职业色做底：深→浅渐变保证白字可读，边框同色，血量条仍独立绿/红。 */
  const color = RAID_CLASS_COLORS[u.cls] || (CLASSES[u.cls] || {}).color || '#9ca3af';
  const style = 'background:linear-gradient(180deg,' + raidRgba(color, 0.62) + ','
    + raidRgba(color, 0.30) + ');border-color:' + raidRgba(color, 0.85)
    + ';color:#fff;text-shadow:0 1px 2px #000;';
  const solo = sim.raidUnitOrderOf && sim.raidUnitOrderOf('p', id);
  return '<button type="button" class="raid-slot' + (u.dead ? ' dead' : '') + (solo ? ' solo' : '') + '"'
    + ' draggable="true" data-id="' + id + '" aria-label="' + nm + '"'
    + ' style="' + style + '"'
    + ' title="' + nm + '（' + ((TRAITS[u.trait] || {}).name || u.trait) + '）'
    + (solo ? ' ｜ 单独指令：' + sim.verbText(solo.verb) + ((sim.commandTargetOf(solo.node) || {}).name || '') : '') + '">'
    + '<span class="cl">' + label + '</span>'
    + (solo ? '<span class="solo">单</span>' : '')
    + '<span class="hp"><i></i></span></button>';
}
function buildRaidFrame(force, sim = Sim) {
  const host = $('raid-grid');
  if (!host || !sim?.raidFor) return;
  const st = sim.raidFor('p');
  const orderSig = sim.raidOrders.p.map(o => o && sim.t < o.until ? o.orderId : '').join('|');
  const soloSig = Object.keys(sim.raidUnitOrders.p).map(id =>
    id + ':' + sim.raidUnitOrders.p[id].orderId).join(',');
  const sig = JSON.stringify(st.squads) + '|' + orderSig + '|' + soloSig;
  if (force || sig !== raidFrameSig) {
    raidFrameSig = sig;
    host.innerHTML = st.squads.map((ids, g) => {
      const order = sim.raidOrderOf('p', g);
      const badge = order ? sim.verbText(order.verb) + ((sim.commandTargetOf(order.node) || {}).name || '') : '';
      const slots = Array.from({ length: 5 }, (_, i) => raidSlotHtml(sim, ids[i])).join('');
      return '<div class="raid-grp' + (order ? ' has-order' : '') + '" data-g="' + g + '">'
        + '<button type="button" class="raid-gh" data-g="' + g + '"><b>' + (g + 1) + '队</b>'
        + '<span class="ord" title="' + badge + '">' + badge + '</span></button>'
        + '<div class="raid-slots">' + slots + '</div></div>';
    }).join('');
  }
  /* 每帧只改血条与选中态，不重建 DOM —— 拖拽中节点不会被换掉 */
  for (const el of host.querySelectorAll('.raid-slot[data-id]')) {
    const u = sim.unitById(Number(el.dataset.id));
    if (!u) continue;
    const pct = Math.max(0, Math.min(100, Math.round(u.hp / u.maxHp * 100)));
    const bar = el.querySelector('.hp i');
    if (bar) {
      bar.style.width = pct + '%';
      bar.className = pct < 35 ? 'low' : '';
    }
    el.classList.toggle('selected', raidSelected.has(u.id));
    el.classList.toggle('dead', !!u.dead);
    el.title = ((CLASSES[u.cls] || {}).name || u.cls) + ' · ' + pct + '% · ' + sim.taskText(u);
  }
  /* 团队框架任何时候可用（包括托管中）：玩家命令优先生效，AI 兜底 */
}
function showRaidResult(sim, res, announce = true) {
  if (announce) {
    battleAudio?.result(res);
    guideOrder(res);
  }
  if (!res || !res.message) return;
  const feed = $('pc-feed');
  if (!feed) return;
  const line = document.createElement('div');
  line.className = res.ok ? 'ack' : 'bad';
  line.textContent = Math.floor(sim.t) + 's · ' + res.message;
  feed.insertBefore(line, feed.firstChild);
  while (feed.children.length > 4) feed.removeChild(feed.lastChild);
  feed.dataset.sig = '';
}
function openRaidMenu(ev, state, step) {
  const menu = $('raid-menu');
  if (!menu) return;
  raidMenuState = state;
  state.step = step || 'verb';
  const { sim } = state;
  const head = state.kind === 'squad' ? (state.g + 1) + '队' : ((CLASSES[sim.unitById(state.id)?.cls] || {}).name || '单人');
  let html = '<div class="mt">' + head + ' · ' + (state.step === 'verb' ? '选动作' : '选目标') + '</div>';
  if (state.step === 'verb') {
    html += RAID_VERBS.map(v => '<button type="button" data-act="verb" data-v="' + v.v + '">' + v.label + '</button>').join('');
    const has = state.kind === 'squad'
      ? !!sim.raidOrderOf('p', state.g)
      : !!sim.raidUnitOrderOf('p', state.id);
    const label = state.kind === 'squad' ? '取消队伍指令' : '取消个人指令';
    html += '<button type="button" class="cancel" data-act="cancel"' + (has ? '' : ' disabled') + '>' + label + '</button>';
  } else {
    html += raidTargets(sim).map(t => '<button type="button" data-act="node" data-v="'
      + (typeof t.id === 'number' ? 'n' + t.id : String(t.id)) + '">' + t.name + '</button>').join('');
  }
  menu.innerHTML = html;
  menu.classList.toggle('raid-menu-touch', state.touch);
  menu.dataset.step = state.step;
  menu.style.display = state.touch && state.step === 'verb' ? 'grid' : 'block';
  menu.style.left = state.touch ? '' : Math.max(4, Math.min(ev.clientX, window.innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = state.touch ? '' : Math.max(4, Math.min(ev.clientY, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  menu.scrollTop = 0;
  menu.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
}
function closeRaidMenu(restoreFocus = false) {
  const state = raidMenuState;
  const menu = $('raid-menu');
  if (menu) menu.style.display = 'none';
  raidMenuState = null;
  if (restoreFocus && state) {
    const selector = state.kind === 'squad' ? `.raid-gh[data-g="${state.g}"]` : `.raid-slot[data-id="${state.id}"]`;
    $('raid-grid').querySelector(selector)?.focus({ preventScroll: true });
  }
  return Boolean(state);
}
function bindRaidCommands() {
  const panel = $('raid-panel');
  if (!panel) return;
  const toggle = $('raid-toggle'), body = $('raid-body');
  if (toggle) toggle.addEventListener('click', () => {
    const hidden = body.hidden = !body.hidden;
    toggle.textContent = hidden ? '展开' : '收起';
    toggle.setAttribute('aria-expanded', String(!hidden));
  });
  /* 常用话术按钮：一点即下达整句口语（拆分条逐条走命令总线）。
     托管开启时按钮置灰（refreshDelegateToggle），这里只兜非按钮点击。 */
  const callouts = $('raid-callouts');
  if (callouts) callouts.addEventListener('click', e => {
    const b = e.target.closest('button[data-callout]');
    const sim = Sim;
    if (!b || b.disabled || !sim?.playerCallout) return;
    const res = sim.playerCallout(b.dataset.callout);
    /* 逐条回执：一条话术里哪几条成了、哪几条没成，一眼看清 */
    if (res && res.calls && res.calls.length > 1) {
      for (const c of res.calls) showRaidResult(sim, { ok: c.ok, message: c.text + ' → ' + c.message }, false);
    }
    showRaidResult(sim, res);
    buildRaidFrame(true);
  });
  const openForTarget = (e, touch) => {
    const sim = Sim;
    const gh = e.target.closest('.raid-gh');
    const slot = e.target.closest('.raid-slot[data-id]');
    if (!sim || !gh && !slot) return false;
    e.preventDefault();
    e.stopPropagation();
    const anchor = gh || slot;
    const state = slot && (touch || !e.altKey)
      ? { kind: 'unit', id: Number(slot.dataset.id) }
      : { kind: 'squad', g: Number(anchor.closest('.raid-grp').dataset.g) };
    if (state.kind === 'unit') raidSelected = new Set([state.id]);
    const rect = anchor.getBoundingClientRect();
    const from = e.clientX || e.clientY ? e : { clientX: rect.left, clientY: rect.bottom };
    openRaidMenu(from, { ...state, sim, touch }, 'verb');
    battleAudio?.effect('open');
    return true;
  };
  panel.addEventListener('contextmenu', e => {
    if (e.pointerType !== 'touch' && (e.pointerType || !touchPlay.matches)) openForTarget(e, false);
  });
  let pressedByTouch = false;
  panel.addEventListener('pointerdown', e => { pressedByTouch = e.pointerType === 'touch'; });
  panel.addEventListener('pointercancel', () => { pressedByTouch = false; });
  panel.addEventListener('pointerup', e => {
    // Some touch browsers dispatch click as a MouseEvent after pointerup.
    pressedByTouch = e.pointerType === 'touch';
  });
  panel.addEventListener('click', e => {
    const touch = e.pointerType === 'touch' || !e.pointerType && pressedByTouch && e.detail > 0;
    pressedByTouch = false;
    if ((touch || e.detail === 0) && openForTarget(e, touch)) return;
    const slot = e.target.closest('.raid-slot[data-id]');
    if (!slot) return;
    const id = Number(slot.dataset.id);
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (raidSelected.has(id)) raidSelected.delete(id); else raidSelected.add(id);
    } else raidSelected = new Set([id]);
    battleAudio?.effect('select');
    buildRaidFrame();
  });
  /* HTML5 拖放：头像 → 小队框（随时可拖，含托管中） */
  panel.addEventListener('dragstart', e => {
    const slot = e.target.closest('.raid-slot[data-id]');
    if (!slot || !Sim) { e.preventDefault(); return; }
    e.dataTransfer.setData('text/plain', slot.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    battleAudio?.effect('flag');
    e.target.classList.add('drag');
  });
  panel.addEventListener('dragend', e => e.target.classList.remove('drag'));
  const zone = $('raid-grid');
  if (zone) {
    zone.addEventListener('dragover', e => {
      e.preventDefault();
      const grp = e.target.closest('.raid-grp');
      for (const el of zone.querySelectorAll('.raid-grp.over')) el.classList.remove('over');
      if (grp) grp.classList.add('over');
    });
    zone.addEventListener('drop', e => {
      e.preventDefault();
      const grp = e.target.closest('.raid-grp');
      const sim = Sim;
      if (!grp || !sim) return;
      const res = sim.assignSquad('p', e.dataTransfer.getData('text/plain'), Number(grp.dataset.g));
      showRaidResult(sim, res);
      buildRaidFrame(true);
    });
  }
  const menu = $('raid-menu');
  menu.addEventListener('click', e => {
    /* 选动作后菜单 DOM 会重建，原按钮已脱离 menu.contains 判断；
       不拦住冒泡就会被「点外部关闭」误关，第二步选据点直接失效。 */
    e.stopPropagation();
    const b = e.target.closest('button[data-act]');
    const st = raidMenuState;
    if (!b || !st || b.disabled) return;
    const sim = Sim;
    if (sim !== st.sim) { closeRaidMenu(); return; }
    if (b.dataset.act === 'cancel') {
      const res = st.kind === 'squad'
        ? sim.raidCancelSquadOrder('p', st.g)
        : sim.raidCancelUnitOrder('p', st.id);
      showRaidResult(sim, res);
      buildRaidFrame(true);
      closeRaidMenu(true);
      return;
    }
    if (b.dataset.act === 'verb') {
      battleAudio?.effect('select');
      openRaidMenu({ clientX: menu.offsetLeft, clientY: menu.offsetTop },
        Object.assign(st, { verb: b.dataset.v }), 'node');
      return;
    }
    const raw = b.dataset.v;
    const node = raw[0] === 'n' && /^\d+$/.test(raw.slice(1)) ? Number(raw.slice(1)) : raw;
    const res = st.kind === 'squad'
      ? sim.raidSquadOrder('p', st.g, st.verb, node)
      : sim.raidUnitOrder('p', st.id, st.verb, node);
    showRaidResult(sim, res);
    buildRaidFrame(true);
    closeRaidMenu(true);
  });
  document.addEventListener('click', e => {
    if (!menu.contains(e.target) && raidMenuState) closeRaidMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && closeRaidMenu(true)) e.preventDefault();
  });
}

/* ---------------- 渲染：底部 ---------------- */
function renderBottom() {
  const fighting = phase === 'fight';
  const speed = Engine.speed;
  const menu = $('speed-menu');
  menu.hidden = !fighting;
  if (!fighting) menu.open = false;

  const event = fighting && mode.compactFeed ? mode.feed(Sim).at(-1) : null;
  const feed = $('feed');
  feed.hidden = !event;
  feed.textContent = event?.text ?? '';
  feed.style.color = event?.color ?? '';
  $('fight-status').textContent = fighting ? (speed ? '交战中' : '已暂停') : phase === 'prep' ? '备战中' : '战斗结束';

  const count = $('fstat-n');
  count.hidden = phase === 'over';
  if (!count.hidden) {
    const roster = rosterUnits();
    const allies = roster.filter(u => u.side === 'p' && !u.dead).length;
    const foes = roster.filter(u => u.side === 'e' && !u.dead).length;
    count.textContent = TEAM_NAMES.p + ' ' + allies + ' · ' + TEAM_NAMES.e + ' ' + foes;
  }
  if (!fighting) return;

  const trigger = menu.querySelector('summary');
  const label = speed ? speed + '×' : '暂停';
  if (trigger.textContent !== label) {
    trigger.textContent = label;
    trigger.setAttribute('aria-label', '播放速度，' + (speed ? speed + ' 倍速' : '已暂停'));
  }
  for (const button of $('spd').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(+button.dataset.s === speed));
  }
}

/* ---------------- 统一刷新 ---------------- */
function renderAll() {
  refreshTop();
  const foeLine = run.foeLineup;
  const modeName = compModeOf(run.mode).name;
  const foeBase = TEAM_NAMES.e + ' · ' + modeName + ' · ' + fmtComp(roleCounts(foeLine));
  refreshObjectives();
  refreshSquad();
  buildRaidFrame();
  $('foe-line').textContent = run.fair ? foeBase + ' · 数值对等' : foeBase + ' · 精锐 +' + Math.round((enemyBuff(run.wave).hp - 1) * 100) + '%';
  const allies = phase === 'prep' ? run.lineup : rosterUnits().filter(unit => unit.side === 'p').map(unit => unit.cls);
  $('mine-comp').textContent = fmtComp(roleCounts(allies));
  $('mine-classes').textContent = classCountsText(allies);
  $('mine-buff').textContent = buffText();
  const fb = $('btn-fair');
  if (fb) {
    fb.setAttribute('aria-pressed', String(run.fair));
    fb.querySelector('i').textContent = run.fair ? '开' : '关';
  }
  const mb = $('btn-mode');
  if (mb) {
    mb.querySelector('i').textContent = run.mode === 'random' ? '随机' : '评级';
    const hint = mode.lineupHint(run.mode);
    mb.title = '对手阵容：' + hint + '（点一下重开这一战）';
  }
  refreshPlayerCommandPanel();
  renderBottom();
}

function refreshSide() {
  if (phase !== 'fight' && phase !== 'prep') return;
  refreshObjectives();
  refreshSquad();
  renderBottom();
  refreshCommander();
  /* 团队框架跟随战斗刷新（用户拍板：每次调整编队/命令都要刷出来）。
     buildRaidFrame 内部有 sig 缓存——编组、队令、单标没变时只更新
     血条，不重建 DOM；AI 指挥官重编组/下新令时这里就会重画。 */
  buildRaidFrame();
}

function fmtComp(c) {
  return ROLES.melee.name + (c.melee | 0) + ' ' + ROLES.ranged.name + (c.ranged | 0) + ' ' + ROLES.scout.name + (c.scout | 0);
}

function roleCounts(list) {
  const c = { melee: 0, ranged: 0, scout: 0 };
  for (const k of list) {
    const r = CLASSES[k] ? CLASSES[k].role : 'melee';
    c[r]++;
  }
  return c;
}

function classCountsText(list) {
  const counts = {};
  for (const k of list) counts[k] = (counts[k] || 0) + 1;
  return CLASS_ORDER.filter(k => counts[k]).map(k => CLASSES[k].name + (counts[k] > 1 ? '×' + counts[k] : '')).join(' ');
}

function buffText() {
  if (run.fair) return '无（公平模式 · 双方同数值）';
  return '无加成（战术卡暂未启用）';
}

/* ---------------- 职业配置 ---------------- */
function groupedSpecOptions(selected, showRange = false) {
  const groups = new Map();
  for (const key of CLASS_ORDER) {
    const family = CLASS_FAMILY[key] || '其他';
    if (!groups.has(family)) groups.set(family, []);
    const yards = CLASSES[key].role === 'ranged' ? rangeYdOf(key) : 0;
    const range = showRange ? (yards ? ' · ' + yards + '码' : ' · 近战') : '';
    groups.get(family).push('<option value="' + key + '"' + (key === selected ? ' selected' : '') + '>'
      + CLASSES[key].name + range + '</option>');
  }
  return Array.from(groups, ([family, options]) =>
    '<optgroup label="' + family + '">' + options.join('') + '</optgroup>').join('');
}

function buildLineupUI() {
  const grid = $('lineup-grid');
  const { size, defaultLineup } = mode;
  grid.innerHTML = Array.from({ length: size }, (_, i) => {
    const key = run.lineup[i] || defaultLineup[i];
    const opts = groupedSpecOptions(key, true);
    const kc = CLASSES[key].color;
    return '<label class="lu-row"><b>' + (i + 1) + '</b>' +
      '<i class="lu-ic" data-cls="' + key + '" style="background-color:' + kc +
        ';background-image:url(' + classIcon(key, kc).toDataURL() + ')"></i>' +
      '<select data-i="' + i + '">' + opts + '</select></label>';
  }).join('');
}

function openLineup(event) {
  characterControls?.clearInput();
  buildLineupUI();
  window.V3?.battleCamera.clearInput();
  lineupInvoker = event.currentTarget.closest('.disclosure')?.querySelector('summary') ?? event.currentTarget;
  $('lineup-modal').classList.remove('hidden');
  $('lu-cancel').focus({ preventScroll: true });
}

function syncLuIcon(sel) {
  const ic = sel.previousElementSibling;
  if (!ic) return;
  const c = classColor(sel.value);
  ic.style.backgroundColor = c;
  ic.style.backgroundImage = 'url(' + classIcon(sel.value, c).toDataURL() + ')';
  ic.dataset.cls = sel.value;
}

function fillLineup(list) {
  const sels = $('lineup-grid').querySelectorAll('select');
  sels.forEach((s, i) => { s.value = list[i]; syncLuIcon(s); });
}

function closeLineup() {
  $('lineup-modal').classList.add('hidden');
  lineupInvoker?.focus({ preventScroll: true });
  lineupInvoker = null;
}

function applyLineup() {
  const vals = Array.from($('lineup-grid').querySelectorAll('select')).map(s => s.value);
  if (vals.length !== mode.size || !vals.every(k => playableClass(k))) return;
  run.lineup = vals;
  closeLineup();
  $('result').classList.add('hidden');
  startBattle();
}

/* ---------------- 事件绑定 ---------------- */
function resetRestartButton() {
  clearTimeout(restartTimer);
  const button = $('btn-restart');
  button.dataset.arm = '0';
  button.textContent = '重开一局';
  button.classList.remove('arm');
}

function bindDisclosures() {
  const menus = [$('game-menu'), $('camera-menu'), $('speed-menu')];
  for (const menu of menus) {
    const trigger = menu.querySelector('summary');
    menu.addEventListener('click', event => {
      if (trigger.contains(event.target)) {
        for (const other of menus) if (other !== menu) other.open = false;
      } else if (event.target.closest('[data-close-menu]')) {
        menu.open = false;
        if (menu.contains(document.activeElement) || document.activeElement === document.body) {
          trigger.focus({ preventScroll: true });
        }
      }
    });
  }
  $('game-menu').addEventListener('toggle', () => {
    if (!$('game-menu').open) resetRestartButton();
  });
  document.addEventListener('pointerdown', event => {
    for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('focusin', event => {
    for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const menu = menus.find(item => item.open);
    if (!menu) return;
    event.preventDefault();
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll: true });
  }, { capture: true });
}

function bindOpsExport() {
  const dialog = $('ops-dialog'), output = $('ops-json'), status = $('ops-status');
  const show = () => {
    if (dialog.open) return;
    characterControls.clearInput();
    V3.battleCamera.clearInput();
    const log = Sim?._opsLog;
    const hasRecords = Boolean(log?.snaps.length);
    output.value = hasRecords ? JSON.stringify({
      snaps: log.snaps, casts: log.casts, startedAt: log.startedAt,
      duration: Sim.t, over: Sim.over, winner: Sim.winner,
    }) : '';
    output.hidden = $('ops-actions').hidden = !hasRecords;
    status.textContent = hasRecords ? '' : '本局暂无手动操作记录。';
    dialog.showModal();
  };
  $('ops-export').addEventListener('click', show);
  $('result-ops-export').addEventListener('click', show);
  $('ops-download').addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([output.value], { type: 'application/json' }));
    link.download = 'fm-ops-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  $('ops-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      status.textContent = '已复制。';
    } catch {
      if (!dialog.open) return;
      output.focus();
      output.select();
      status.textContent = document.execCommand('copy') ? '已复制。' : '已选中记录，可手动复制。';
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const target = $('result').classList.contains('hidden')
      ? $('game-menu').querySelector('summary')
      : $('result-ops-export');
    target.focus({ preventScroll: true });
  });
}

function renderCommandReports(feed, reports, classFor) {
  const lines = reports.map(r => [classFor(r), Math.floor(r.t) + 's · ' + r.text]);
  const signature = JSON.stringify(lines);
  if (feed.dataset.sig === signature) return;
  feed.replaceChildren(...lines.map(([className, text]) => {
    const line = document.createElement('div');
    line.className = className;
    line.textContent = text;
    return line;
  }));
  feed.dataset.sig = signature;
}

/* ---------------- AI 指挥官：意图横幅 + 结构化战报 ---------------- */
function refreshCommander(sim = Sim) {
  if (!sim) return;
  refreshPlayerCmd(sim);
  const bar = $('cmdbar');
  if (!bar) return;
  const txt = sim.commanderMode && sim.intentText ? sim.intentText('p') : '';
  bar.classList.toggle('hidden', !txt);
  const it = $('cmd-intent');
  if (it) it.textContent = txt || '—';
  const feed = $('cmd-feed');
  if (!feed) return;
  const list = (sim.reports || []).filter(r =>
    r.type === 'intent' || r.type === 'result' || r.type === 'refuse' || r.type === 'order'
    || r.type === 'intel')   // 敌情预警：指挥官「敌X人压向某点」提前喊话
    .slice(-5).reverse();
  renderCommandReports(feed, list, r => r.type);
}

/* ---------------- 玩家指挥官：文字指令 ----------------
   只接收「谁 + 干什么 + 去哪」的一句话，解析与下令全在 Sim.playerCommand。
   玩家给的是意图，不是微操：不做鼠标框选、不点地图、不直接改单位状态。 */
function refreshPlayerCmd(sim) {
  if (!sim.supportsPlayerCommand) return;
  const feed = $('pc-feed');
  if (!feed) return;
  const list = (sim.reports || []).filter(r =>
    r.type === 'player' || (r.source === 'player' &&
      (r.type === 'result' || r.type === 'refuse' || r.type === 'order')))
    .slice(-4).reverse();
  renderCommandReports(feed, list, r => r.type === 'player' ? (r.ok === false ? 'bad' : 'ack')
    : r.type === 'refuse' ? 'bad' : r.type === 'result' ? 'ack' : '');
}

function bindPlayerCommand() {
  const inp = $('pc-input'), btn = $('pc-send'), quick = $('pc-quick');
  if (!inp || !btn) return;
  const send = (textOverride) => {
    const sim = Sim;
    if (!sim?.supportsPlayerCommand) return;
    const text = String(textOverride != null ? textOverride : inp.value).trim();
    if (!text) return;
    const res = sim.playerCommand(text);
    inp.value = '';
    showRaidResult(sim, res);
    if (touchPlay.matches && battleWrap.hasAttribute('data-command-open')) inp.blur();
    else inp.focus();
  };
  btn.addEventListener('click', () => send());
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
  });
  if (quick) quick.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cmd]');
    if (!b) return;
    send(b.dataset.cmd);
  });
  bindPlayerCmdPad(send);
  $('pc-delegate').addEventListener('click', () => togglePlayerDelegate(Sim));
}

function togglePlayerDelegate(sim) {
  if (!sim?.supportsPlayerCommand) return;
  sim.setDelegate(!sim.delegate);
  battleAudio?.effect(sim.delegate ? 'order' : 'close');
  delegatePref = sim.delegate;
  if (mapCommand.sim) mapCommand.refresh();
  else refreshDelegateToggle(sim);
}

function refreshPlayerCommandPanel(sim = Sim) {
  $('player-command-panel').hidden = !sim?.supportsPlayerCommand;
  refreshBattleCommandTrigger();
  if (!sim?.supportsPlayerCommand) return;
  refreshDelegateToggle(sim);
  refreshPlayerCmd(sim);
}

function refreshDelegateToggle(sim = Sim) {
  const on = sim.delegate;
  const btn = $('pc-delegate'), pad = $('pc-pad');
  if (!btn) return;
  btn.textContent = on ? '托管开启' : '托管关闭';
  btn.setAttribute('aria-pressed', String(on));
  if (pad) { pad.style.opacity = on ? '0.35' : '1'; pad.style.pointerEvents = on ? 'none' : ''; }
  /* 托管开启：只置灰常用话术按钮；输入框和团队框架保持可用 */
  const co = $('raid-callouts');
  if (co) {
    $('pc-callouts-hint').hidden = !on;
    for (const b of co.querySelectorAll('button[data-callout]')) b.disabled = on;
  }
  buildRaidFrame(false, sim);
}

/* 三段式按键拼指令：数量/小队/人选 → 动作 → 据点。
   每组单选（再点一次取消），点满「动作+据点」自动下达并复位。
   后续语音控制只需把识别文本喂给同一个 send 入口。 */
function bindPlayerCmdPad(send) {
  const pad = $('pc-pad');
  if (!pad) return;
  const state = { who: '', verb: '', node: '' };
  const inp = $('pc-input');
  const render = () => {
    if (inp) inp.value = [state.who, state.verb, state.node].filter(Boolean).join(' ');
    for (const b of pad.querySelectorAll('button[data-k]')) {
      b.classList.toggle('sel', state[b.dataset.k] === b.dataset.v);
    }
  };
  pad.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    if (b.dataset.k === 'clear') {
      state.who = state.verb = state.node = '';
      render();
      return;
    }
    const k = b.dataset.k, v = b.dataset.v;
    state[k] = state[k] === v ? '' : v;
    render();
    /* 动作+据点齐了就自动下达：谁没选就交给解析器默认（3人/偷点2人/集结4人） */
    if (state.verb && state.node) {
      send([state.who, state.verb, state.node].filter(Boolean).join(' '));
      state.who = state.verb = state.node = '';
      render();
    }
  });
}

/* H 键：去向虚线三档 —— 关 / 仅赶路（默认）/ 全部 */
function bindLineMode() {
  document.addEventListener('keydown', (e) => {
    if ($('battle-info').open || $('ops-dialog').open || $('sound-dialog').open) return;
    if (e.key !== 'h' && e.key !== 'H') return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
    const names = ['关', '仅赶路', '全部'];
    const objs = [window.V3, window.Cv].filter(Boolean);
    let m = 1;
    for (const o of objs) {
      o.orderLineMode = ((o.orderLineMode == null ? 1 : o.orderLineMode) + 1) % 3;
      m = o.orderLineMode;
    }
    $('order-line-hint').textContent = 'H 去向虚线（' + names[m] + '）';
  });
}

function setBattleInfoTab(panel) {
  const dialog = $('battle-info');
  for (const button of dialog.querySelectorAll('[data-info-tab]')) {
    const selected = button.dataset.infoTab === panel;
    button.setAttribute('aria-pressed', String(selected));
    $(button.dataset.infoTab).hidden = !selected;
  }
  dialog.scrollTop = 0;
}

function openBattleInfo() {
  const dialog = $('battle-info');
  if (dialog.open) return;
  characterControls.clearInput();
  V3.battleCamera.clearInput();
  closeRaidMenu();
  $('battle-info-panels').append($('objective-panel'), $('squad-panel'));
  setBattleInfoTab('objective-panel');
  dialog.showModal();
  $('battle-info-open').setAttribute('aria-expanded', 'true');
  refreshFollowState();
}

function closeBattleInfo() {
  const dialog = $('battle-info');
  if (!dialog.open) return false;
  $('objective-panel').hidden = $('squad-panel').hidden = false;
  $('battle-sidebar').append($('objective-panel'), $('squad-panel'));
  dialog.close();
  $('battle-info-open').setAttribute('aria-expanded', 'false');
  refreshFollowState();
  return true;
}

function closeBattleCommands(restoreFocus = false) {
  const dialog = $('map-command-dialog');
  if (dialog.open) {
    mapCommand.hide();
    dialog.close();
    $('battle-command-open').setAttribute('aria-expanded', 'false');
    if (restoreFocus) $('battle-command-open').focus({ preventScroll: true });
  }
  if (battleWrap.hasAttribute('data-command-open')) {
    closeRaidMenu();
    battleWrap.removeAttribute('data-command-open');
    battleWrap.style.removeProperty('--battle-keyboard-inset');
    battleWrap.style.removeProperty('--battle-visible-height');
    const trigger = $('battle-command-open');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  refreshCommandGuide();
}

function refreshBattleCommandTrigger() {
  const trigger = $('battle-command-open');
  const touch = touchPlay.matches;
  trigger.hidden = touch && !Sim?.supportsPlayerCommand;
  trigger.setAttribute('aria-controls', touch ? 'map-command-dialog' : 'battle-sidebar');
  if (touch) trigger.setAttribute('aria-haspopup', 'dialog');
  else trigger.removeAttribute('aria-haspopup');
}

function bindBattleCommands() {
  const trigger = $('battle-command-open');
  const close = $('battle-command-close');
  const sidebar = $('battle-sidebar');
  const dialog = $('map-command-dialog');
  const viewport = window.visualViewport;
  const alignDrawer = () => {
    if (!viewport || !battleWrap.hasAttribute('data-command-open')) return;
    const inset = Math.max(0, battleWrap.clientHeight - viewport.height - viewport.offsetTop);
    battleWrap.style.setProperty('--battle-keyboard-inset', `${inset}px`);
    battleWrap.style.setProperty('--battle-visible-height', `${viewport.height}px`);
  };
  trigger.addEventListener('click', () => {
    V3.battleCamera.clearInput();
    characterControls.clearInput();
    $('speed-menu').open = false;
    if (touchPlay.matches) {
      if (!Sim?.supportsPlayerCommand || dialog.open) return;
      dialog.showModal();
      mapCommand.show(dialog, Sim, mode);
      trigger.setAttribute('aria-expanded', 'true');
      refreshCommandGuide();
      return;
    }
    battleWrap.setAttribute('data-command-open', '');
    trigger.setAttribute('aria-expanded', 'true');
    alignDrawer();
    sidebar.scrollTop = 0;
    close.focus({ preventScroll: true });
    refreshCommandGuide();
  });
  close.addEventListener('click', () => closeBattleCommands(true));
  $('map-command-close').addEventListener('click', () => closeBattleCommands(true));
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!mapCommand.cancel()) closeBattleCommands(true);
  });
  touchPlay.addEventListener('change', () => {
    closeBattleCommands(true);
    refreshBattleCommandTrigger();
    refreshCommandGuide();
  });
  viewport?.addEventListener('scroll', alignDrawer);
  viewport?.addEventListener('resize', () => {
    alignDrawer();
    if (battleWrap.hasAttribute('data-command-open') && document.activeElement === $('pc-input')) {
      $('pc-input').scrollIntoView({ block: 'nearest' });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !battleWrap.hasAttribute('data-command-open')) return;
    if ($('battle-info').open || $('ops-dialog').open || $('sound-dialog').open || !$('lineup-modal').classList.contains('hidden')) return;
    event.preventDefault();
    closeBattleCommands(true);
  });
}

function bindNativeGestures() {
  let lastPointerType;
  const clearPointerType = () => { lastPointerType = undefined; };
  document.addEventListener('pointerdown', event => { lastPointerType = event.pointerType; }, { capture: true });
  document.addEventListener('keydown', clearPointerType, { capture: true });
  const suppressNativeGesture = event => {
    if (event.target === $('ops-json')) return;
    const touch = event.pointerType === 'touch' || lastPointerType === 'touch';
    if (!touch && event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (!touch && event.type === 'dragstart' && event.target.closest?.('.raid-slot[data-id]')) return;
    event.preventDefault();
  };
  for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
    document.addEventListener(type, suppressNativeGesture, { capture: true });
  }
  const command = $('pc-input');
  command.addEventListener('beforeinput', clearPointerType);
  command.addEventListener('select', () => {
    // Some mobile editors select a word directly without dispatching selectstart.
    if (lastPointerType === 'touch' && command.selectionStart !== command.selectionEnd) {
      command.setSelectionRange(command.selectionEnd, command.selectionEnd);
    }
  });
}

function bind(zoomStep) {
  try { commandGuideSeen = localStorage.getItem(COMMAND_GUIDE_KEY) === '1'; } catch {}
  $('prep-watch').addEventListener('click', () => { closeBattleCommands(); finishPrep(); });
  $('prep-command').addEventListener('click', () => startCommanding());
  $('btn-command-guide').addEventListener('click', () => startCommanding(true));
  $('command-guide-dismiss').addEventListener('click', dismissCommandGuide);
  $('command-guide-example').addEventListener('click', () => {
    const input = $('pc-input');
    input.value = commandGuide.example;
    input.focus();
  });
  $('command-guide-view').addEventListener('click', showGuideMarch);
  $('prep-lineup').addEventListener('click', openLineup);
  bindDisclosures();
  bindOpsExport();
  bindLineMode();
  bindPlayerCommand();
  bindRaidCommands();
  bindBattleCommands();
  $('battle-info-open').addEventListener('click', openBattleInfo);
  $('battle-info-close').addEventListener('click', closeBattleInfo);
  $('battle-info').addEventListener('cancel', event => {
    event.preventDefault();
    closeBattleInfo();
  });
  $('battle-info').addEventListener('click', event => {
    const button = event.target.closest('[data-info-tab]');
    if (button) setBattleInfoTab(button.dataset.infoTab);
  });
  $('camera-overview').addEventListener('click', () => window.V3?.overview());
  $('camera-home').addEventListener('click', () => window.V3?.showStartingView());
  $('camera-zoom-in').addEventListener('click', () => V3.battleCamera.zoomTactical(1 / zoomStep));
  $('camera-zoom-out').addEventListener('click', () => V3.battleCamera.zoomTactical(zoomStep));
  V3.battleCamera.bindRotationPad($('camera-rotate'));
  $('camera-perspective').addEventListener('click', () => window.V3?.toggleChaseView());
  $('camera-release').addEventListener('click', () => window.V3?.followUnit(null));
  $('stage3d').addEventListener('battle-camera-change', refreshFollowState);
  $('node-list').addEventListener('click', e => {
    const button = e.target.closest('[data-camera-x]');
    if (button) {
      const fromInfo = closeBattleInfo();
      const { cameraArea, cameraBuilding, cameraView, cameraX, cameraY, cameraHeight, cameraRange, supplyId } = button.dataset;
      const view = window.V3;
      if (cameraArea && view?.focusArea(cameraArea)) {
        if (fromInfo) $('stage3d').scrollIntoView({ block: 'nearest' });
        return;
      }
      const service = button.classList.contains('service-row');
      if (!cameraBuilding || !view?.focusBuilding(cameraBuilding, cameraView)) {
        const supply = supplyId && mode.services.find(site => site.id === supplyId);
        const point = supply ? supply.status(Sim).point : null;
        const x = point?.x ?? Number(cameraX), y = point?.y ?? Number(cameraY);
        const height = point ? Sim.elevationAt(x, y, point) : Number(cameraHeight);
        const range = Number(cameraRange) / (service ? view?.map?.focusScale ?? 1 : 1);
        view?.focusPoint(x, y, height, range);
      }
      if (service || fromInfo) $('stage3d').scrollIntoView({ block: 'nearest' });
    }
  });
  $('squad').addEventListener('click', e => {
    const button = e.target.closest('[data-unit-id]');
    if (button) {
      closeBattleInfo();
      window.V3?.followUnit(Number(button.dataset.unitId));
    }
  });
  $('squad-sides').addEventListener('click', e => {
    const button = e.target.closest('[data-side]');
    const chaseOnly = battleWrap.hasAttribute('data-chase') && !$('battle-info').open;
    if (!button || chaseOnly || squadSide === button.dataset.side) return;
    squadSide = button.dataset.side;
    buildSquadList();
  });
  $('spd').addEventListener('click', (e) => {
    const sp = e.target.closest('button[data-s]');
    if (sp) { Engine.setSpeed(+sp.dataset.s); renderBottom(); }
  });

  $('btn-lineup').addEventListener('click', openLineup);
  $('lineup-grid').addEventListener('change', (e) => {
    const sel = e.target.closest('select');
    if (sel) syncLuIcon(sel);
  });
  $('lu-default').addEventListener('click', () => fillLineup(mode.defaultLineup));
  $('lu-gen').addEventListener('click', () => fillLineup(generateLineup(run.mode)));
  $('lu-cancel').addEventListener('click', closeLineup);
  $('lu-apply').addEventListener('click', applyLineup);
  $('lineup-modal').addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLineup();
    }
  });

  $('r-btn').addEventListener('click', () => {
    $('result').classList.add('hidden');
    if ($('r-btn').dataset.act === 'restart') run.wave = 1;
    startBattle();
  });

  $('btn-fair').addEventListener('click', () => {
    run.fair = !run.fair;
    saveRun();
    // 战斗中切换要等下一场才生效，先刷新文案
    renderAll();
  });

  /* 换对手阵容没法「战斗中生效」——人都在场上了。所以直接重开这一战，
     点一下就能立刻看到新阵容，省得以为按钮没反应。 */
  $('btn-mode').addEventListener('click', () => {
    run.mode = run.mode === 'random' ? 'rated' : 'random';
    $('result').classList.add('hidden');
    startBattle();
  });

  $('btn-restart').addEventListener('click', () => {
    if ($('btn-restart').dataset.arm === '1') {
      run.wave = 1;
      startBattle();
    } else {
      $('btn-restart').dataset.arm = '1';
      $('btn-restart').textContent = '确定重开？';
      $('btn-restart').classList.add('arm');
      restartTimer = setTimeout(resetRestartButton, 2600);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' && e.key !== ' ') return;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || $('map-command-dialog').open || $('battle-info').open || $('ops-dialog').open || $('sound-dialog').open || !$('lineup-modal').classList.contains('hidden')) return;
    if (characterControls?.handleSpace(e)) return;
    if (!Sim) return;
    if (e.target.closest?.('button, select, summary, input, textarea, [contenteditable]') || phase === 'over') return;
    e.preventDefault();
    if (e.repeat) return;
    if (phase === 'prep') finishPrep();
    else {
      Engine.setSpeed(Engine.speed === 0 ? 1 : 0);
      battleAudio?.effect('click');
      renderBottom();
    }
  });
}

Engine.setSpeed = function (s) {
  if (s === 0) characterControls?.clearInput();
  this.speed = s;
  if (!window.FXDEMO) battleAudio?.update(phase, s);
  if (s > 0) this.last = performance.now();
};

/* ---------------- 启动 ---------------- */
function finishGameLoading() {
  $('game-loading').hidden = true;
  battleWrap.inert = false;
}

function showGameLoadError(error) {
  console.error('3D 渲染层加载失败', error);
  const hint = $('file-hint');
  hint.classList.add('show');
  hint.querySelector('h3').textContent = '3D 渲染层加载失败';
  hint.querySelector('p').textContent = '模块没能加载：' + error.message;
}

bindNativeGestures();
window.addEventListener('DOMContentLoaded', async () => {
  if (location.protocol === 'file:') {
    finishGameLoading();
    return;
  }
  try {
    ({ readBattleSave } = await import('./js/battlefield-saves.js'));
    const { loadVisualConfig } = await import('./js/visual-config.js');
    const failures = await loadVisualConfig();
    if (failures.length) {
      const status = $('visual-config-status');
      status.textContent = '配置加载失败，已使用默认外观：' + failures.join('、');
      status.hidden = false;
    }
    ({ arathiMode: mode } = await import('./js/arathi-mode.js'));
    const { V3 } = await import('./js/render3d.js');
    const { TACTICAL_ZOOM_STEP } = await import('./js/battle-camera.js');
    ({ assignBattleModelGenders } = await import('./js/unit-forms.js'));
    const { CharacterControls } = await import('./js/character-controls.js');
    const { MapCommand } = await import('./js/map-command.js');
    V3.init($('stage3d'), $('camera-pan'), $('battle-minimap'));
    window.V3 = V3;
    characterControls = new CharacterControls(V3, () => ({
      sim: Sim, playing: phase === 'fight' && !window.FXDEMO, paused: Engine.speed === 0, blocked: $('map-command-dialog').open,
    }), { allowControl: false });
    try {
      const { bindBattleAudio } = await import('./js/sound-panel.js');
      if (window.AudioContext) battleAudio = bindBattleAudio($('btn-music'), V3);
    } catch (error) {
      console.warn('声音模块加载失败，继续静音运行', error);
    }
    if (!battleAudio) $('btn-music').querySelector('i').textContent = '不可用';
    characterControls.onTargetChange = () => battleAudio?.effect('select');
    mapCommand = new MapCommand($('map-command-interface'), () => Boolean(Sim?.supportsPlayerCommand),
      (sim, selection, result) => { battleAudio?.result(result); guideOrder(result); }, togglePlayerDelegate,
      cls => RAID_CLASS_COLORS[cls] || CLASSES[cls].color);
    mapCommand.onFeedback = name => battleAudio?.effect(name);
    touchPlay = V3.battleCamera.touchPlay;
    touchPlay.addEventListener('change', refreshFollowState);
    bind(TACTICAL_ZOOM_STEP);
    if (/[?&]fxdemo/.test(location.search)) {
      fxDemoStart();
    } else {
      newRun(loadRun());
      const area = new URLSearchParams(location.search).get('area');
      if (area && V3.focusArea(area)) {
        finishPrep();
        Engine.setSpeed(0);
        renderBottom();
      }
      $('btn-music').disabled = !battleAudio;
    }
    refreshFollowState();
  } catch (error) {
    showGameLoadError(error);
  } finally {
    finishGameLoading();
    if (!$('prep').hidden) $('prep').focus({ preventScroll: true });
  }
});
