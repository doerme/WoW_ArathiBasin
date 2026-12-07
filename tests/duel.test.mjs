/* 插旗决斗 · 测试。
   覆盖：场地几何 / 出圈读秒判负 / 回圈清零 / 击杀与超时终局 /
   AI 对局终局性 / 以身入局（接管+出圈判负）/ spawn 对称 / 模式声明。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const imp = rel => import(pathToFileURL(join(ROOT, rel)).href);

/* 打包脚本（data.js/sim.js/...）是经典 var 全局——先挂到 globalThis，
   duel-mode.js 的 CLASSES 探测才能命中 */
const dataSrc = readFileSync(join(ROOT, 'data.js'), 'utf8');
const simSrc = ['arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(f => readFileSync(join(ROOT, f), 'utf8')).join('\n');
const bundle = new Function(dataSrc + '\n' + simSrc +
  '\nglobalThis.CLASSES = CLASSES; globalThis.SQUAD_SIZE = SQUAD_SIZE;' +
  '\nglobalThis.createSimulation = createSimulation;' +
  '\nreturn { createSimulation, CLASSES };')();
const { createSimulation, CLASSES } = bundle;

const { createDuelRules } = await imp('js/duel.js');
const {
  duelField, spawns, canWalk, ringOvershoot, duelRing, arenaCenter,
  arenaRadius, ringCountdown, groundAt, elevationAt, sight, clampToArena,
} = await imp('js/duel-map.js');

function duel() {
  const sim = createSimulation(createDuelRules(CLASSES));
  sim.reset({ commanderMode: 0 });
  const p = sim.add('p', 'melee', 'steady', null, 'warrior');
  const e = sim.add('e', 'melee', 'steady', null, 'warrior');
  sim.step(0.05);
  return { sim, p, e };
}

function runUntil(sim, frames = 7000) {
  for (let i = 0; i < frames && !sim.over; i++) sim.step(0.05);
}

test('场地几何：盘内可走、盘外不可走，地面平坦、视野全通', () => {
  assert.equal(canWalk(null, { x: arenaCenter.x, y: arenaCenter.y }), true);
  assert.equal(canWalk(null, { x: arenaCenter.x + arenaRadius - 1, y: arenaCenter.y }), true);
  assert.equal(canWalk(null, { x: arenaCenter.x + arenaRadius + 20, y: arenaCenter.y }), false);
  assert.equal(groundAt(0, 0), groundAt(arenaCenter.x, arenaCenter.y));
  assert.equal(elevationAt(10, 10, null), elevationAt(400, 400, null));
  assert.equal(sight(0, 0, 0, 500, 500, 0), true);
  assert.ok(duelRing < arenaRadius, '判负圈必须在场地盘内');
  assert.equal(duelRing, 240);   // v2 大场：80 码判负圈（给风筝/追击留拉扯空间）
  assert.equal(ringCountdown, 20);   // 2026-12-07 拍板：出圈读秒 5→20s
});

test('出生点对称：双方分居中心两侧、均在圈内', () => {
  assert.ok(Math.abs(spawns.p.x - spawns.e.x) > 0 && Math.abs(spawns.p.y - spawns.e.y) < 0.01);
  assert.ok(Math.abs((spawns.p.x + spawns.e.x) / 2 - arenaCenter.x) < 0.01);
  assert.ok(ringOvershoot(spawns.p) < 0, '出生点在圈内');
  assert.ok(ringOvershoot(spawns.e) < 0);
});

test('clampToArena：圈外点夹回盘沿，圈内点原样返回', () => {
  const out = clampToArena({ x: arenaCenter.x + arenaRadius * 3, y: arenaCenter.y });
  assert.ok(Math.hypot(out.x - arenaCenter.x, out.y - arenaCenter.y) <= arenaRadius + 0.01);
  const inside = { x: arenaCenter.x + 10, y: arenaCenter.y - 5 };
  assert.deepEqual(clampToArena(inside), inside);
});

test('出圈读秒：累计到 20 秒判负，reason=ring', () => {
  const { sim, p, e } = duel();
  e.rootT = 999;
  let snap = 0;
  for (let i = 0; i < 600 && !sim.over; i++) {
    e.x = arenaCenter.x + duelRing + 20; e.y = arenaCenter.y;   // 每帧钉在圈外
    sim.step(0.05);
    snap = sim.ringT.e;
  }
  assert.equal(sim.over, true);
  assert.equal(sim.reason, 'ring');
  assert.equal(sim.winner, 'p');
  assert.ok(snap >= ringCountdown - 0.05, '读秒应累计满 ' + ringCountdown + 's，实际 ' + snap.toFixed(2));
  assert.ok(p.hp > 0);
});

test('回圈清零：三进三出后读秒归零，未判负', () => {
  const { sim, e } = duel();
  for (let round = 0; round < 3 && !sim.over; round++) {
    for (let i = 0; i < 30 && !sim.over; i++) {
      e.x = arenaCenter.x + duelRing + 20; e.y = arenaCenter.y;
      sim.step(0.05);   // 1.5s 圈外（AI 会跑回去，这里不钉）
    }
    for (let i = 0; i < 20; i++) sim.step(0.05);
  }
  assert.equal(sim.over, false);
  assert.ok(sim.ringT.e < ringCountdown, '读秒不应累计到判负');
});

test('击杀终局：一方倒下即 over，reason=kill', () => {
  const { sim, p, e } = duel();
  e.rootT = 999; e.ccImmuneT = 999;
  e.hp = 1; e.maxHp = 1;   // 一刀即倒
  runUntil(sim, 600);
  assert.equal(sim.over, true);
  assert.equal(sim.reason, 'kill');
  assert.equal(sim.winner, 'p');
  assert.equal(e.dead, true);
});

test('超时裁决：300s 后按剩余血量比例定胜负', () => {
  const sim = createSimulation(createDuelRules(CLASSES));
  sim.reset({ commanderMode: 0 });
  /* 双远程对峙 280px（≈93 码，超出 35 码射程）：定身 + 无位移，谁也够不着谁 */
  const p = sim.add('p', 'ranged', 'steady', null, 'firemage');
  const e = sim.add('e', 'ranged', 'steady', null, 'firemage');
  sim.step(0.05);
  p.rootT = 999; e.rootT = 999;
  p.x = arenaCenter.x - 140; p.y = arenaCenter.y;
  e.x = arenaCenter.x + 140; e.y = arenaCenter.y;
  p.hp = p.maxHp * 0.8; e.hp = e.maxHp * 0.3;
  runUntil(sim, 7000);
  assert.equal(sim.over, true, '超时必须终局');
  assert.equal(sim.reason, 'time');
  assert.equal(sim.winner, 'p');
});

test('AI 对局终局性：12 个组合全部在时限内分出胜负', () => {
  const specs = ['warrior', 'frostmage', 'udk', 'markhunter'];
  let n = 0;
  for (const A of specs) for (const B of specs) {
    const sim = createSimulation(createDuelRules(CLASSES));
    sim.reset({ commanderMode: 0 });
    sim.add('p', CLASSES[A].role, 'steady', null, A);
    sim.add('e', CLASSES[B].role, 'steady', null, B);
    runUntil(sim, 6600);   // 330s 上限
    assert.ok(sim.over, A + ' vs ' + B + ' 必须终局');
    assert.ok(['kill', 'ring', 'time'].includes(sim.reason), 'reason=' + sim.reason);
    assert.ok(sim.winner === 'p' || sim.winner === 'e' || sim.winner === 'draw');
    n++;
  }
  assert.equal(n, 16);
});

test('以身入局：接管成功、玩家出圈判负、施法命中', () => {
  const sim = createSimulation(createDuelRules(CLASSES));
  sim.reset({ commanderMode: 0 });
  const p = sim.add('p', 'ranged', 'steady', null, 'frostmage');
  const e = sim.add('e', 'melee', 'steady', null, 'warrior');
  sim.step(0.05);
  assert.equal(sim.takeControl(p.id, 0), true);
  assert.equal(sim.control?.unit, p);
  /* 出圈判负：摇杆向右持续走（20 秒读秒） */
  sim.setControlInput(0, 1);
  for (let i = 0; i < 600 && !sim.over; i++) sim.step(0.05);
  assert.equal(sim.over, true);
  assert.equal(sim.reason, 'ring');
  assert.equal(sim.winner, 'e');
  /* 施法命中：安全读条环境 */
  const sim2 = createSimulation(createDuelRules(CLASSES));
  sim2.reset({ commanderMode: 0 });
  const p2 = sim2.add('p', 'ranged', 'steady', null, 'frostmage');
  const e2 = sim2.add('e', 'melee', 'steady', null, 'warrior');
  sim2.step(0.05);
  sim2.takeControl(p2.id, Math.PI / 2);
  e2.rootT = sim2.t + 8;
  e2.cd = 1e9;                 // 锁死战术技：冲锋是脚本位移会穿过定身打断读条（波动源）
  p2.ccImmuneT = sim2.t + 8;   // 免控给读条者本人：风暴之锤晕不住读条
  /* 玩家出生点带 ±95px 随机偏移——必须按 p2 实际位置摆人，
     否则相对距离随机超射程，排队施法被静默拒绝（波动源 2） */
  e2.x = p2.x + 50; e2.y = p2.y;
  for (let i = 0; i < 30; i++) sim2.step(0.05);
  const hp0 = e2.hp;
  /* 排队施法一次性消费、出射程静默丢弃——反复排队兜底 */
  let hit = false;
  for (let i = 0; i < 5 && !hit; i++) {
    sim2.queueControlSkill('attacks:寒冰箭', e2.id);
    for (let j = 0; j < 40 && !hit; j++) sim2.step(0.05);
    hit = e2.hp < hp0;
  }
  assert.ok(hit, '寒冰箭必须命中掉血，实际 ' + hp0.toFixed(0) + '→' + e2.hp.toFixed(0));
});

test('无复活：决斗亡者不会在复活波里站起来', () => {
  const { sim, e } = duel();
  assert.equal(sim.defaultRespawn, 9999);
  assert.equal(sim.firstRespawn, 9999);
  assert.equal(sim.noResurrect, true);
});

test('模式声明：size=1、无服务、读秒提示与结算文案齐全', async () => {
  const { duelMode } = await imp('js/duel-mode.js');
  assert.equal(duelMode.id, 'duel');
  assert.equal(duelMode.size, 1);
  assert.equal(duelMode.commanderMode, 0);
  assert.deepEqual(duelMode.ratedCounts, [1]);
  assert.ok(duelMode.saveKey, '必须有存档键');
  assert.deepEqual(duelMode.services, []);
  assert.equal(typeof duelMode.createSimulation, 'function');
  assert.equal(typeof duelMode.mountScene, 'function');
  assert.equal(typeof duelMode.buildObjectives, 'function');
  assert.equal(typeof duelMode.refreshObjectives, 'function');
  /* 结算文案：三种 reason 各给一条 */
  const sim = createSimulation(createDuelRules(CLASSES));
  sim.reset({ commanderMode: 0 });
  sim.t = 12; sim.reason = 'kill'; sim.winner = 'p';
  const r1 = duelMode.result(sim, true, false);
  assert.ok(r1.title && r1.rows.length >= 3);
  sim.reason = 'ring'; sim.winner = 'e';
  const r2 = duelMode.result(sim, false, false);
  assert.ok(r2.note.includes('出圈'));
  sim.reason = 'time'; sim.winner = 'draw';
  const r3 = duelMode.result(sim, false, true);
  assert.equal(r3.title, '平 局');
});

test('模式装配：duelMode.createSimulation 必须返回模拟器（带 reset），不能漏包一层', async () => {
  /* 回归：曾写成 () => createDuelRules(CLASSES) 直接返回规则对象，
     开战时 Sim.reset is not a function（只有「记住决斗战场→开局」才踩中）。 */
  const { duelMode } = await imp('js/duel-mode.js');
  const sim = duelMode.createSimulation();
  assert.equal(typeof sim.reset, 'function', 'createSimulation 必须包 createSimulation(rules)');
  assert.equal(typeof sim.step, 'function');
  assert.equal(typeof sim.add, 'function');
  sim.reset({ commanderMode: 0 });
  sim.add('p', 'melee', 'steady', null, 'warrior');
  sim.add('e', 'melee', 'steady', null, 'warrior');
  sim.step(0.05);
  assert.ok(!sim.over, '开局一帧不应直接终局');
});

test('目标面板：读秒状态渲染（圈内/出圈倒计时）', async () => {
  const { duelMode } = await imp('js/duel-mode.js');
  const { sim } = duel();
  const elements = {};
  const $ = id => elements[id] ||= { innerHTML: '', textContent: '', style: {}, className: '' };
  duelMode.buildObjectives(sim, $);
  assert.ok(elements['node-list'].innerHTML.includes('蓝方'));
  assert.ok(elements['node-list'].innerHTML.includes('红方'));
  sim.ringT = { p: 0, e: 0 }; sim.ringOut = { p: true, e: false };
  duelMode.refreshObjectives(sim, $);
  assert.ok(elements['duel-ring-p'].textContent.includes('出圈'));
  assert.ok(elements['duel-ring-e'].textContent.includes('圈内'));
});

/* ---------- 决斗 1v1 门槛放宽（2026-12-06） ----------
   15v15 团战语义的爆发/战术门（带病≥2、圈内≥4 敌、AOE 圈≥2 人、
   被减速才开…）在 1v1 永远不满足——邪DK 军团 CD 75s 一局都开不出来。
   决斗场规则：唯一目标就是「人堆」，大招单挑照开。 */

/* 陪练：防护战坦度高打得慢，保证 40s 窗口内大招能转起来 */
function duelVsDummy(spec, role) {
  const sim = createSimulation(createDuelRules(CLASSES));
  sim.reset({ commanderMode: 0, seed: 3 });
  const p = sim.add('p', role, 'steady', null, spec);
  sim.add('e', 'melee', 'steady', null, 'pwar');
  sim.step(0.05);
  return { sim, p };
}

test('决斗 1v1：邪DK 湮疮汁液染病主目标，亡骸军团开得出来', () => {
  const { sim, p } = duelVsDummy('udk', 'melee');
  let detonate = 0, legion = 0;
  const origBurst = sim.castWoundBurst.bind(sim);
  sim.castWoundBurst = (u, t, s) => { if (u === p) detonate++; return origBurst(u, t, s); };
  const origSelf = sim.castSelfAttack.bind(sim);
  sim.castSelfAttack = (u, s) => { if (u === p && s?.name === '亡骸军团') legion++; return origSelf(u, s); };
  const foe = () => sim.units.find(o => o.side === 'e');
  for (let i = 0; i < 800 && !sim.over; i++) sim.step(0.05);
  assert.ok(detonate >= 1, '决斗里应能打出至少一次湮疮引爆，实际 ' + detonate);
  assert.ok(sim.hasDisease(foe()) || foe().dead, '1v1 汁液应染病主目标（疫病引擎不能在单挑断链）');
  assert.ok(legion >= 1, '邪DK 亡骸军团在 1v1 应开得出来（15v15 门带病≥2/圈≥4 敌在单挑永不满足）');
});

test('决斗 1v1：AOE 爆发技单挑照开（神圣新星/地震术样本）', () => {
  for (const [spec, role] of [['priest', 'ranged'], ['shaman', 'ranged']]) {
    const { sim, p } = duelVsDummy(spec, role);
    const burstName = CLASSES[spec].skills.burst.name;
    let fired = 0;
    const origChoose = sim.chooseSkill.bind(sim);
    sim.chooseSkill = (u, t) => { const r = origChoose(u, t); if (u === p && r?.s?.name === burstName) fired++; return r; };
    for (let i = 0; i < 800 && !sim.over; i++) sim.step(0.05);
    assert.ok(fired >= 1, spec + ' 的 ' + burstName + '（圈内≥2敌门槛）在 1v1 应开得出来');
  }
});

test('决斗 1v1：武器战剑刃风暴单挑照开（原门=被减速时才开）', () => {
  const { sim, p } = duelVsDummy('warrior', 'melee');
  let storm = 0;
  const origChoose = sim.chooseSkill.bind(sim);
  sim.chooseSkill = (u, t) => { const r = origChoose(u, t); if (u === p && r?.s?.name === '剑刃风暴') storm++; return r; };
  for (let i = 0; i < 800 && !sim.over; i++) sim.step(0.05);
  assert.ok(storm >= 1, '剑刃风暴（解控/压奶/≥2敌门）在 1v1 应照开：目标在圈内即开');
});
