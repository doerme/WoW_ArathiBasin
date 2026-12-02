/* ==========================================================
   主流程：开战 → 结算 → 下一战（战术卡暂未启用）
   ========================================================== */

var BATTLEFIELD_KEY = 'battleground_selection_v1';
var BATTLEFIELDS = {
  arathi: {
    name: '阿拉希盆地', subtitle: '15 对 15 · 开旗战', size: SQUAD_SIZE,
    saveKey: 'ab_run_v1', defaultLineup: DEFAULT_CLASS_LINEUP,
  },
  canyon: {
    name: '峡谷夺旗', subtitle: '10 对 10 · 双旗攻防', size: CANYON_SQUAD_SIZE,
    saveKey: 'canyon_run_v1', defaultLineup: CANYON_DEFAULT_LINEUP,
  },
};
var battlefield = 'arathi';
var restartTimer = 0;
var DEFAULT_COMP = { melee: 7, ranged: 5, scout: 3 };

var run = null;
var phase = 'fight';     // fight | over
var Engine = { raf: 0, last: 0, speed: 1, uiT: 0 };
var squadRows = [];

function $(id) { return document.getElementById(id); }

/* ---------------- 存档 ---------------- */
function saveRun(wave = run.wave) {
  try {
    localStorage.setItem(BATTLEFIELDS[battlefield].saveKey, JSON.stringify({
      wave, comp: run.comp, fair: run.fair, lineup: run.lineup, mode: run.mode,
    }));
  } catch (e) { /* 无痕模式忽略 */ }
}
function loadRun() {
  try {
    const { saveKey, size } = BATTLEFIELDS[battlefield];
    const s = localStorage.getItem(saveKey);
    if (!s) return null;
    const d = JSON.parse(s);
    if (!d || !Number.isFinite(d.wave) || d.wave < 1) return null;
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
        : lineupForMode(d.mode === 'random' ? 'random' : 'rated', null, size),
    };
  } catch (e) { return null; }
}
function selectBattlefield(key) {
  battlefield = key === 'canyon' ? 'canyon' : 'arathi';
  try { localStorage.setItem(BATTLEFIELD_KEY, battlefield); } catch (e) {}
  const map = BATTLEFIELDS[battlefield];
  $('battlefield').value = battlefield;
  document.querySelector('.wrap').dataset.battlefield = battlefield;
  $('battle-subtitle').textContent = map.subtitle;
  document.title = map.name + ' · 战场模拟';
  $('objective-label').textContent = battlefield === 'canyon' ? '旗帜' : '据 点';
  $('objective-hint').textContent = battlefield === 'canyon' ? '己旗归位才可交旗' : '我方·敌方';
  $('squad-label').textContent = battlefield === 'canyon' ? '我 方 十 人' : '我 方 十 五 人';
  closeLineup();
  $('result').classList.add('hidden');
  newRun(loadRun());
}

/* ---------------- 开局 ---------------- */
function newRun(fromSave) {
  const s = fromSave || null;
  // 阵容模式：评级阵容（配比合理）/ 完全随机（对手每个位置各抽各的）
  const mode = s && s.mode === 'random' ? 'random' : 'rated';
  run = {
    wave: s ? s.wave : 1,
    comp: Object.assign({}, DEFAULT_COMP),
    /* 没配过队伍就按当前模式给一套：评级模式给评级阵容，随机模式随机抽。
       之后玩家自己在「配置职业」里改什么就是什么，只有对手每战重抽。 */
    lineup: s && s.lineup ? s.lineup.slice() : lineupForMode(mode, null, BATTLEFIELDS[battlefield].size),
    mode: mode,
    foeLineup: null,
    // 公平模式：双方数值完全对等，只比阵容和打法（默认开）
    fair: s && s.fair !== undefined ? !!s.fair : true,
  };
  startBattle();
}

/* ---------------- 开战 ---------------- */
function startBattle() {
  window.FXDEMO = window.FXDEMO_FOE = null;
  /* 公平模式：两边都是 1.00，谁也别吃数值 —— 只比阵容和打法。
     关掉时敌方按波次变精锐，我方固定不加成（战术卡暂未启用）。 */
  const fair = !!run.fair;
  const pBuff = { hp: 1, atk: 1, spd: 1, cap: 1, respawn: 1, head: 0 };
  const eBuff = fair ? { hp: 1, atk: 1, spd: 1 } : enemyBuff(run.wave);

  Sim.reset({
    battlefield,
    wave: run.wave,
    headP: 0,
  });
  Sim.capMul = { p: 1, e: 1 };

  /* 对手阵容按模式现抽：评级模式配比恒定、人选有浮动；随机模式纯看运气。
     每一战重抽一次，所以「继续」进下一战时会看到不同的对手。 */
  const { size } = BATTLEFIELDS[battlefield];
  run.foeLineup = lineupForMode(run.mode, null, size);

  for (const u of makeSquad(null, null, run.lineup, size)) Sim.add('p', u.role, u.trait, pBuff, u.cls);
  for (const u of makeSquad(null, null, run.foeLineup, size)) Sim.add('e', u.role, u.trait, eBuff, u.cls);
  Sim.interleave();

  phase = 'fight';
  Engine.speed = 1;
  resetRestartButton();
  saveRun();
  buildObjectiveList();
  buildSquadList();
  renderAll();
  Engine.start();
}

/* ---------------- 特效演示模式 ----------------
   ?fxdemo：跳过菜单直接开一场只有平衡德的表演局，星辰坠落持续激活、
   脚下持续刷新日光圈，镜头跟着人走 —— 用来截图验收 3D 原生技能表现。 */
function fxDemoStart() {
  /* 演示局也要给侧栏一个最小可用的 run，免得 refreshTop 读 run.wave 报错 */
  run = { wave: 1, fair: true, mode: 'rated', lineup: ['bdruid'], foeLineup: ['warrior'] };
  Sim.reset({ target: 9999999, time: 99999, respawnEvery: 6 });
  Sim.capMul = { p: 1, e: 1 };
  const u = Sim.add('p', 'ranged', 'steady', { hp: 1, atk: 1, spd: 1 }, 'bdruid');
  u.x = 760; u.y = 570;
  window.FXDEMO = u;
  /* 假人当台风靶子，站平衡德正南方 */
  const foe = Sim.add('e', 'melee', 'steady', { hp: 1, atk: 1, spd: 1 }, 'warrior');
  foe.x = 850; foe.y = 780;
  window.FXDEMO_FOE = foe;
  phase = 'fight';
  buildObjectiveList();
  buildSquadList();
  renderAll();
  Engine.speed = 2;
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
    Sim.zones.push({ x: u.x, y: u.y, r: 20 * 3, until: Sim.t + 4, side: 'p', nextFx: Sim.t });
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
    V3.controls.target.set(u.x, 0, u.y);
    V3.camera.position.set(u.x + 120, 260, u.y + 340);
  }
}

/* ---------------- 主循环 ---------------- */
Engine.start = function () {
  if (this.raf) return;
  this.last = performance.now();
  const tick = (ts) => {
    this.raf = requestAnimationFrame(tick);
    const raw = Math.min(0.06, (ts - this.last) / 1000);
    this.last = ts;

    if (window.FXDEMO) fxDemoTick();
    if (phase === 'fight' && this.speed > 0) {
      let remain = raw * this.speed;
      let guard = 0;
      while (remain > 0.0001 && guard++ < 12) {
        const d = Math.min(remain, 1 / 60);
        Sim.step(d);
        remain -= d;
      }
      if (Sim.over) onEnd();
    }

    if (window.V3) V3.render(ts, raw);
    this.uiT += raw * 1000;
    if (this.uiT > 110) { this.uiT = 0; refreshTop(); refreshSide(); }
  };
  this.raf = requestAnimationFrame(tick);
};

/* ---------------- 结算 ---------------- */
function onEnd() {
  phase = 'over';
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
  const canyon = battlefield === 'canyon';
  t.textContent = draw ? '平 局' : canyon ? (win ? '联 盟 获 胜' : '部 落 获 胜')
    : win ? '据 点 控 制 成 功' : '据 点 失 守';
  t.className = 'rtitle ' + (win ? 'win' : draw ? 'draw' : 'lose');

  const pK = Sim.units.filter(u => u.side === 'p').reduce((a, u) => a + u.kills, 0);
  const eK = Sim.units.filter(u => u.side === 'e').reduce((a, u) => a + u.kills, 0);
  const taken = Sim.nodes.filter(n => n.owner === 'p').length;

  const rows = [
    [canyon ? '夺旗比分' : '资源', Math.floor(Sim.score.p) + ' : ' + Math.floor(Sim.score.e)],
    ...(canyon ? [] : [['控制据点', taken + ' / ' + Sim.nodes.length]]),
    ['击杀', pK + ' : ' + eK],
    ['用时', Math.round(Sim.t) + ' 秒'],
  ];

  $('r-stats').innerHTML = rows.map(r =>
    '<div class="rrow"><i>' + r[0] + '</i><b>' + r[1] + '</b></div>'
  ).join('');

  renderBoard();

  $('r-note').textContent = canyon
    ? (Sim.reason === 'score' ? '率先夺下三面旗帜' : draw ? '时间到，双方夺旗数相同' : '时间到，夺旗数领先')
    : win
    ? (taken >= 4 ? '四点半场全握在手里，这一战打得干净。' : taken >= 3 ? '三点开局，部落被压回自家门口。' : '险胜，最后靠资源堆过去的。')
    : draw ? '资源咬得太紧，谁也没拿下。' : '五个点被部落轮着抢，下一战换套阵容试试。';

  const b = $('r-btn');
  b.textContent = win ? '继续 · 第 ' + run.wave + ' 战' : '重 新 开 始';
  b.dataset.act = win ? 'next' : 'restart';
  $('result').classList.remove('hidden');
}

/* ---------------- 结算：逐人统计 ---------------- */
function renderBoard() {
  const fmt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : Math.round(n);
  const side = key => {
    const all = Sim.units.filter(u => u.side === key);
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
  const sp = Math.floor(Sim.score.p), se = Math.floor(Sim.score.e);
  $('sc-p').textContent = sp;
  $('sc-e').textContent = se;
  $('bar-p').style.width = Math.min(100, sp / Sim.scoreTarget * 100) + '%';
  $('bar-e').style.width = Math.min(100, se / Sim.scoreTarget * 100) + '%';
  $('score-target').textContent = Sim.scoreTarget;
  const remaining = Math.max(0, Math.ceil(Sim.timeLimit - Sim.t));
  $('clock').textContent = battlefield === 'canyon'
    ? Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0') : remaining;

  const left = Sim.units.filter(u => u.side === 'p' && !u.dead).length;
  const right = Sim.units.filter(u => u.side === 'e' && !u.dead).length;
  $('hud-p').textContent = left;
  $('hud-e').textContent = right;
}

/* ---------------- 渲染：侧栏据点 ---------------- */
function buildObjectiveList() {
  if (Sim.flags) {
    $('node-list').innerHTML = Canyon.sides.map(side =>
      '<div class="nrow"><i class="ndot ' + side + '"></i><span class="nn">'
      + Canyon.teamNames[side] + '旗帜</span><span class="flag-status" id="flag-' + side + '"></span></div>'
    ).join('');
    return;
  }
  $('node-list').innerHTML = Sim.nodes.map((n, i) => {
    const z = terrainAt(n.x, n.y);
    const mark = z > 0 ? ' ▲' : z < 0 ? ' ▼' : '';
    return '<div class="nrow" id="nrow' + i + '">' +
      '<i class="ndot" id="ndot' + i + '"></i>' +
      '<span class="nn">' + n.name + mark + '</span>' +
      '<span class="nbar"><i id="nbar' + i + '"></i></span>' +
      '<span class="nc" id="nc' + i + '">0·0</span>' +
    '</div>';
  }).join('');
}

function refreshObjectives() {
  if (Sim.flags) {
    for (const side of Canyon.sides) {
      const flag = Sim.flags[side];
      const value = $('flag-' + side);
      value.textContent = flag.status === 'home' ? '在座' : flag.status === 'carried'
        ? Canyon.teamNames[flag.carrier.side] + ' ' + CLASSES[flag.carrier.cls].name + ' 持旗'
        : '掉落 · ' + Math.max(0, Math.ceil(flag.returnAt - Sim.t)) + ' 秒归位';
      value.dataset.status = flag.status;
    }
    return;
  }
  for (let i = 0; i < Sim.nodes.length; i++) {
    const n = Sim.nodes[i];
    const dot = $('ndot' + i);
    if (!dot) continue;
    /* 确认期旗已经归突袭方（旗面立刻换色），侧栏也跟旗面保持一致，
       进度条改为「还要守多久」的倒计时，而不是空着。 */
    const shown = n.assaultBy || n.owner;
    dot.className = 'ndot' + (shown === 'p' ? ' p' : shown === 'e' ? ' e' : '');
    const bar = $('nbar' + i);
    const conf = n.assaultBy && n.assaultUntil > Sim.t;
    const f = conf
      ? Math.max(0, Math.min(100, 100 * (1 - (n.assaultUntil - Sim.t) / ASSAULT_WINDOW)))
      : Math.abs(n.v) * 100;
    bar.style.width = f + '%';
    bar.style.background = n.assaultBy ? (n.assaultBy === 'p' ? '#5b9bd8' : '#c4553c')
      : n.v > 0 ? '#5b9bd8' : n.v < 0 ? '#c4553c' : 'transparent';
    const c = $('nc' + i);
    c.textContent = n.pIn + '·' + n.eIn;
    c.className = 'nc' + (n.pIn > n.eIn ? ' p' : n.eIn > n.pIn ? ' e' : '');
  }
}

/* ---------------- 渲染：我方名单 ---------------- */
function buildSquadList() {
  const mine = Sim.units.filter(u => u.side === 'p');
  mine.sort((a, b) => CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls) || a.id - b.id);
  squadRows = [];
  $('squad').innerHTML = mine.map((u, i) =>
    '<div class="srow" id="srow' + i + '">' +
      '<i class="sdot" style="background-color:' + CLASSES[u.cls].color +
        ';background-image:url(' + classIcon(u.cls, CLASSES[u.cls].color).toDataURL() +
        ');box-shadow:inset 0 0 0 1.5px #5b9bd8"></i>' +
      '<span class="sn">' + CLASSES[u.cls].name + '</span>' +
      '<span class="st" title="' + (CAP_STYLE_TEXT[TRAITS[u.trait].cap] || '') + '">'
        + TRAITS[u.trait].name + '</span>' +
      '<span class="ss" id="ss' + i + '"></span>' +
    '</div>'
  ).join('');
  for (let i = 0; i < mine.length; i++) {
    squadRows.push({ u: mine[i], i });
  }
}

function refreshSquad() {
  for (const r of squadRows) {
    const el = $('ss' + r.i);
    if (!el) continue;
    const u = r.u;
    const txt = Sim.taskText(u);
    el.textContent = txt;
    el.title = txt;
    el.className = 'ss' +
      (u.dead ? ' dead' :
        /^(开旗|扛旗|持旗)/.test(txt) ? ' flag' :
          txt === '交战' ? ' fight' :
            txt.indexOf('夺点') === 0 || txt.indexOf('进攻') === 0 || txt.indexOf('打断') === 0 ? ' push' :
              txt.indexOf('死守') === 0 || txt.indexOf('驻守') === 0 || txt.indexOf('就位') === 0 ? ' back' : '');
  }
}

/* ---------------- 渲染：底部 ----------------
   以前每 110ms 整个 innerHTML 重建一次：鼠标按下的按钮经常在抬起前
   被换掉，click 事件就丢在了旧节点上 —— 加速按钮「点了没反应」的元凶。
   现在只在 phase 切换时重建骨架，之后只更新文字/选中态，按钮不动。 */
function renderBottom() {
  const el = $('bottom');
  if (phase === 'fight') {
    el.className = 'fightbar';
    const feed = (Sim.flags ? Sim.flagEvents : Sim.events).slice(-3).reverse();
    const feedHtml = feed.map(e => '<span>' + e.text + '</span>').join('');
    const allies = Sim.units.filter(u => u.side === 'p' && !u.dead).length;
    const foes = Sim.units.filter(u => u.side === 'e' && !u.dead).length;
    const countText = '联盟 ' + allies + ' · 部落 ' + foes;
    if (el.dataset.mode !== 'fight') {
      el.dataset.mode = 'fight';
      el.innerHTML =
        '<div class="fstat"><span>交 战 中</span><em id="fstat-n"></em></div>' +
        '<div class="feed" id="feed"></div>' +
        '<div class="spd" id="spd">' +
        '<button data-s="0">❚❚</button><button data-s="1">1×</button>' +
        '<button data-s="2">2×</button><button data-s="3">3×</button></div>';
    }
    $('fstat-n').textContent = countText;
    $('feed').classList.toggle('ctf-feed', !!Sim.flags);
    $('feed').innerHTML = feedHtml;
    const cur = Engine.speed;
    for (const b of el.querySelectorAll('#spd button')) {
      b.className = (+b.dataset.s === cur) ? 'on' : '';
    }
  } else {
    if (el.dataset.mode !== 'over') {
      el.dataset.mode = 'over';
      el.className = 'fightbar';
      el.innerHTML = '<div class="fstat"><span>战 斗 结 束</span></div>';
    }
  }
}

/* ---------------- 统一刷新 ---------------- */
function renderAll() {
  refreshTop();
  const foeLine = run.foeLineup;
  const modeName = compModeOf(run.mode).name;
  const foeBase = '部落 · ' + modeName + ' · ' + fmtComp(roleCounts(foeLine));
  refreshObjectives();
  refreshSquad();
  $('foe-line').textContent = run.fair ? foeBase + ' · 数值对等' : foeBase + ' · 精锐 +' + Math.round((enemyBuff(run.wave).hp - 1) * 100) + '%';
  $('mine-comp').textContent = fmtComp(roleCounts(run.lineup));
  $('mine-classes').textContent = classCountsText(run.lineup);
  $('mine-buff').textContent = buffText();
  const fb = $('btn-fair');
  if (fb) {
    fb.classList.toggle('on', !!run.fair);
    fb.querySelector('i').textContent = run.fair ? '开' : '关';
  }
  const mb = $('btn-mode');
  if (mb) {
    mb.classList.toggle('on', run.mode === 'random');
    mb.querySelector('i').textContent = run.mode === 'random' ? '随机' : '评级';
    const hint = battlefield === 'canyon'
      ? (run.mode === 'random' ? '10 个位置独立随机' : '3 治疗 · 1 前排 · 2 潜行 · 2 远程 · 2 机动')
      : compModeOf(run.mode).hint;
    mb.title = '对手阵容：' + hint + '（点一下重开这一战）';
  }
  renderBottom();
}

function refreshSide() {
  if (phase !== 'fight') return;
  refreshObjectives();
  refreshSquad();
  renderBottom();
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
function buildLineupUI() {
  const grid = $('lineup-grid');
  const { size, defaultLineup } = BATTLEFIELDS[battlefield];
  grid.innerHTML = Array.from({ length: size }, (_, i) => {
    const key = run.lineup[i] || defaultLineup[i];
    // 按职业系分组：30 个专精平铺下拉已经翻不过来，optgroup 后按家族找
    if (!buildLineupUI._groups) {
      buildLineupUI._groups = [];
      for (const k of CLASS_ORDER) {
        const fam = CLASS_FAMILY[k] || '其他';
        let g = buildLineupUI._groups.find(x => x.fam === fam);
        if (!g) buildLineupUI._groups.push(g = { fam, keys: [] });
        g.keys.push(k);
      }
    }
    const opts = buildLineupUI._groups.map(g => '<optgroup label="' + g.fam + '">'
      + g.keys.map(k => {
        // 只有远程定位才真的按码数开火；萨满/德鲁伊等近战定位仍贴身输出
        const yd = CLASSES[k].role === 'ranged' ? rangeYdOf(k) : 0;
        return '<option value="' + k + '"' + (k === key ? ' selected' : '') + '>'
          + CLASSES[k].name + (yd ? ' · ' + yd + '码' : ' · 近战') + '</option>';
      }).join('') + '</optgroup>').join('');
    const kc = CLASSES[key].color;
    return '<label class="lu-row"><b>' + (i + 1) + '</b>' +
      '<i class="lu-ic" data-cls="' + key + '" style="background-color:' + kc +
        ';background-image:url(' + classIcon(key, kc).toDataURL() + ')"></i>' +
      '<select data-i="' + i + '">' + opts + '</select></label>';
  }).join('');
}

function openLineup() {
  buildLineupUI();
  $('lineup-modal').classList.remove('hidden');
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
}

function applyLineup() {
  const vals = Array.from($('lineup-grid').querySelectorAll('select')).map(s => s.value);
  if (vals.length !== BATTLEFIELDS[battlefield].size || !vals.every(k => playableClass(k))) return;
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

function bind() {
  $('battlefield').addEventListener('change', e => selectBattlefield(e.target.value));
  $('bottom').addEventListener('click', (e) => {
    const sp = e.target.closest('#spd button');
    if (sp) { Engine.setSpeed(+sp.dataset.s); renderBottom(); }
  });

  $('btn-lineup').addEventListener('click', openLineup);
  $('lineup-grid').addEventListener('change', (e) => {
    const sel = e.target.closest('select');
    if (sel) syncLuIcon(sel);
  });
  $('lu-default').addEventListener('click', () => fillLineup(BATTLEFIELDS[battlefield].defaultLineup));
  $('lu-gen').addEventListener('click', () => fillLineup(lineupForMode(run.mode, null, BATTLEFIELDS[battlefield].size)));
  $('lu-cancel').addEventListener('click', closeLineup);
  $('lu-apply').addEventListener('click', applyLineup);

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
    if (e.key === ' ' && phase === 'fight' && !e.target.closest?.('button, select, input')) {
      e.preventDefault();
      Engine.setSpeed(Engine.speed === 0 ? 1 : 0);
      renderBottom();
    }
  });
}

Engine.setSpeed = function (s) {
  this.speed = s;
  if (s > 0) this.last = performance.now();
};

/* ---------------- 启动 ---------------- */
window.addEventListener('DOMContentLoaded', () => {
  bind();
  /* 特效演示沿用阿拉希场景，保留用户上次选择。 */
  if (/[?&]fxdemo/.test(location.search)) {
    fxDemoStart();
  } else {
    let savedBattlefield;
    try { savedBattlefield = localStorage.getItem(BATTLEFIELD_KEY); } catch (e) {}
    selectBattlefield(savedBattlefield);
  }
  // 3D 渲染层是 ES module，加载完才能接手主循环的渲染
  import('./js/render3d.js').then(({ V3 }) => {
    V3.init($('stage3d'));
    window.V3 = V3;
  }).catch(err => {
    /* 模块加载失败最常见的原因是 file:// 直开（浏览器按跨源拦掉 ES module），
       其次是部署时路径不对。把原因摆到台面上，不要留一块黑屏。 */
    console.error('3D 渲染层加载失败：', err);
    const hint = $('file-hint');
    if (!hint) return;
    hint.classList.add('show');
    if (location.protocol === 'file:') {
      /* 内联脚本已经给出了 file:// 的完整说明，这里不覆盖文案 */
      return;
    }
    const h = hint.querySelector('h3'), p = hint.querySelector('p');
    if (h) h.textContent = '3D 渲染层加载失败';
    if (p) p.textContent = '模块没能加载：' + (err && err.message ? err.message : err);
  });
});
