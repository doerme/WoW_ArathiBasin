import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanyonRules } from '../canyon.js';
import { createFrostpassRules } from '../frostpass.js';
import { headquarters } from '../js/canyon-map.js';
import { forts, playableBounds, towerBuildings } from '../js/frostpass-map.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const { createSimulation, ArathiRules, ArathiMap } = new Function(
  scripts + '\nreturn { createSimulation, ArathiRules, ArathiMap };'
)();

const squad = id => ({ kind: 'squad', id });
const family = id => ({ kind: 'class', id });
const add = (sim, cls = 'warrior', side = 'p') => sim.add(side, 'melee', 'steady', null, cls);

function start(rules = ArathiRules) {
  const sim = createSimulation(rules);
  sim.reset();
  return sim;
}

test('马厩小队令和农场职业令保留据点索引，职业令覆盖重叠队员', () => {
  const sim = start();
  const assassin = add(sim, 'assassin');
  for (let i = 0; i < 4; i++) add(sim);
  const subtlety = add(sim, 'subtlety');
  const legacy = add(sim, 'rogue');
  const warrior = add(sim);
  const dead = add(sim, 'outlaw');
  dead.dead = true;
  add(sim, 'outlaw').npc = 'guard';
  add(sim, 'outlaw', 'e');
  const stable = sim.nodes.findIndex(node => node.id === 'st');
  const farm = sim.nodes.findIndex(node => node.id === 'farm');
  sim.nodes[stable].owner = 'p';

  const sq = sim.playerMapOrder(squad(1), stable);
  assert.equal(sq.ok, true);
  assert.equal(sq.order.node, stable);
  assert.equal(sq.order.verb, 'defend');
  assert.equal(sim.raidOrderOf('p', 1).orderId, sq.order.id);
  assert.deepEqual(sq.order.units, [subtlety.id, legacy.id, warrior.id]);
  const solo = sim.raidUnitOrder('p', subtlety.id, 'assault', farm);

  const cls = sim.playerMapOrder(family('盗贼'), farm);
  assert.equal(cls.ok, true);
  assert.equal(cls.order.node, farm);
  assert.equal(cls.order.verb, 'assault');
  assert.equal(cls.order.priority, 100);
  assert.deepEqual(cls.order.units, [assassin.id, subtlety.id, legacy.id]);
  assert.deepEqual(sq.order.units, [warrior.id]);
  assert.equal(solo.order.status, 'expired');
  assert.equal(sim.raidCancelUnitOrder('p', subtlety.id).ok, false);

  sim.t = 2;
  sim.resolveOrders();
  assert.equal(sim.raidCancelSquadOrder('p', 1).ok, true);
  assert.equal(warrior.order, null);
  for (const id of cls.order.units) assert.equal(sim.unitById(id).order, cls.order);
  const later = sim.raidUnitOrder('p', subtlety.id, 'defend', stable);
  assert.equal(later.ok, true);
  assert.deepEqual(cls.order.units, [assassin.id, legacy.id]);
  assert.equal(sim.raidCancelUnitOrder('p', subtlety.id).ok, true);
  assert.equal(cls.order.status, 'active');
});

test('职业旗选全职业系，可直接在 headless 模拟下令', () => {
  const sim = start();
  const druidIds = ['gdruid', 'fdruid', 'rdruid', 'bdruid', 'druid'].map(cls => add(sim, cls).id);
  add(sim, 'druid', 'e');
  add(sim, 'druid').npc = 'guard';
  add(sim, 'bdruid').dead = true;
  add(sim);
  sim.raidUnitOrders = null;

  const res = sim.playerMapOrder(family('德鲁伊'), 0);
  assert.equal(res.ok, true);
  assert.deepEqual(res.order.units, druidIds);
  assert.equal(sim.raidSquads.p, null);
  assert.equal(sim.playerMapOrder(family('猎人'), 0).ok, false);
  assert.equal(sim.playerMapOrder(family('rdruid'), 0).ok, false);
  assert.equal(sim.playerMapOrder(squad(7), 0).ok, false);
  assert.equal(sim.orders.length, 1);
});

test('地图令走常规优先级，后发的同级文字令只覆盖其受领人', () => {
  const sim = start();
  const rogue = add(sim, 'assassin');
  const warrior = add(sim);
  const ai = sim.enqueueOrder({ side: 'p', verb: 'defend', node: 4, units: [rogue.id, warrior.id] });
  const locked = sim.enqueueOrder({ side: 'p', priority: 101, node: 2, units: [rogue.id] });
  const map = sim.playerMapOrder(family('盗贼'), 3);
  assert.equal(map.ok, false);
  assert.deepEqual(locked.units, [rogue.id]);
  assert.deepEqual(ai.units, [warrior.id]);

  const sq = sim.playerMapOrder(squad(0), 4);
  assert.equal(sq.ok, true);
  assert.deepEqual(sq.order.units, [warrior.id]);
  assert.equal(ai.status, 'expired');
  assert.equal(sim.raidCancelSquadOrder('p', 0).ok, true);
  assert.deepEqual(locked.units, [rogue.id]);

  const ground = sim.playerMapOrder(family('战士'), ArathiMap.bases.p);
  const text = sim.playerCommand('#' + warrior.id + ' 防守 马厩');
  assert.equal(text.ok, true);
  assert.equal(ground.order.status, 'expired');
  assert.equal(ground.order.review.end, 'replaced');
  assert.equal(ground.order.review.received.size, 0);
  assert.deepEqual(text.order.units, [warrior.id]);
});

test('指令复盘区分下达、接令、到位与撤销，并在对局重置时清空', () => {
  const sim = start();
  const first = add(sim);
  const second = add(sim);
  const stable = sim.nodes.find(node => node.id === 'st');
  stable.owner = 'p';
  const { order } = sim.playerMapOrder(squad(0), stable.i);
  const [review] = sim.playerOrderHistory;
  assert.equal(review, order.review);
  assert.deepEqual(review.units, [first.id, second.id]);
  assert.equal(review.received.size, 0);
  assert.equal(review.arrived.size, 0);

  second.ccT = 10;
  Object.assign(second, { x: stable.x, y: stable.y });
  sim.t = 3;
  sim.resolveOrders();
  assert.deepEqual([...review.received.keys()], [first.id]);
  assert.equal(review.arrived.size, 0);
  Object.assign(first, { x: stable.x, y: stable.y });
  sim.t = 4;
  sim.resolveOrders();
  assert.deepEqual([...review.arrived], [first.id]);
  assert.equal(sim.raidCancelSquadOrder('p', 0).ok, true);
  assert.equal(review.end, 'cancelled');
  assert.equal(sim.playerOrderHistory.length, 1);
  assert.equal(review.goal, null);
  sim.reset();
  assert.deepEqual(sim.playerOrderHistory, []);
});

test('峡谷和霜狼接收字符串据点 ID，目标解析携带楼层', () => {
  for (const [rules, targetId, floor] of [
    [createCanyonRules(), 'base', headquarters.p.flag.floor],
    [createFrostpassRules(), 'cairn-guard', towerBuildings['cairn-guard'].landing.floor],
  ]) {
    const sim = start(rules);
    add(sim);
    const res = sim.playerMapOrder(squad(0), targetId);
    assert.equal(res.ok, true);
    assert.equal(res.order.node, targetId);
    assert.equal(res.order.verb, sim.defaultCommandVerb(targetId, 'p'));
    assert.equal(sim.commandTargetOf(res.order.node).floor, floor);
  }
});

test('地图令拒绝墙体、不可走区域、越界和不合法坐标，保留已下达的命令', () => {
  for (const [rules, blocked, objective] of [
    [ArathiRules, ArathiMap.startGates.p, 0],
    [createCanyonRules(), { x: headquarters.p.decks[0].left, y: headquarters.p.decks[0].top + 50 }, 'base'],
    [createFrostpassRules(), forts.p.gate, 'fort'],
    [createFrostpassRules(), { x: playableBounds.minX - 1, y: forts.p.rally.y }, 'fort'],
  ]) {
    const sim = start(rules);
    add(sim);
    const original = sim.playerMapOrder(squad(0), objective).order;
    for (const target of [blocked, { x: -1, y: 200 }, { x: 200, y: Infinity }, { x: '200', y: 200 }, {}, 'missing']) {
      assert.equal(sim.commandTargetOf(target), null, rules.battlefield);
      assert.equal(sim.playerMapOrder(squad(0), target).ok, false, rules.battlefield);
    }
    assert.equal(sim.playerMapOrder(squad(0.5), objective).ok, false);
    assert.deepEqual(sim.orders, [original]);
    assert.equal(sim.raidOrderOf('p', 0).orderId, original.id);
  }
});

const lumberRamp = ArathiMap.ramps.find(ramp => ramp.x1 === 650 && ramp.x2 === 650);
for (const [name, rules, from, to] of [
  ['阿拉希沿坡道到指定坐标', ArathiRules, { x: 445, y: 240 },
    { x: lumberRamp.x1, y: (lumberRamp.y1 + lumberRamp.y2) / 2 }],
  ['峡谷从旗座楼层走到同投影的地面', createCanyonRules(), headquarters.p.flag, headquarters.p.flag],
  ['霜狼从哨塔下楼到实际落点', createFrostpassRules(), towerBuildings['cairn-guard'].landing, forts.p.rally],
]) {
  test(name, () => {
    const sim = start(rules);
    sim.openStartGates?.();
    const unit = add(sim);
    Object.assign(unit, from);
    const drop = { x: to.x, y: to.y, radius: 50, floor: from.floor };
    const res = sim.playerMapOrder(squad(0), drop);
    assert.equal(res.ok, true);
    const { order } = res;
    assert.equal(order.verb, 'move');
    assert.equal(sim.verbText(order.verb), '前往');
    assert.equal(sim.raidOrderOf('p', 0).node, order.node);
    const target = sim.commandTargetOf(order.node);
    assert.deepEqual([target.x, target.y, target.floor], [to.x, to.y, null]);
    assert.ok(target.r > 0 && target.r < 50 && target.name);
    drop.x = 0;

    sim.t = 1.5;
    sim.resolveOrders();
    assert.equal(unit.order, order);
    assert.equal(order.arrived[unit.id], undefined);
    for (let tick = 0; tick < 1800 && !order.achieved; tick++) sim.step(1 / 30);
    assert.equal(order.achieved, true);
    assert.ok(order.arrived[unit.id] > 0);
    assert.equal(unit.floor ?? null, null);
    assert.equal(unit.state, 'hold');
    assert.ok(Math.hypot(unit.x - to.x, unit.y - to.y) <= target.r);
    assert.equal(sim.lineTarget(unit).node, order.node);

    assert.equal(sim.raidCancelSquadOrder('p', 0).ok, true);
    assert.equal(unit.order, null);
    assert.equal(order.status, 'done');
  });
}
