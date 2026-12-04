const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js'].map(file => readFileSync(join(__dirname, '..', file), 'utf8'));
const {
  ArathiMap, ARATHI_SCALE, ARATHI_HEIGHT_UNIT, Sim, waterOutline, firstDropHeight, fallDamageAtHeight, lineupForMode, makeSquad,
  layoutNodes, layoutWaterLevel, bridgeDeck,
} = new Function(scripts.join('\n') + `
  const Sim = createSimulation(ArathiRules);
  return {
    ArathiMap, ARATHI_SCALE, ARATHI_HEIGHT_UNIT, Sim, waterOutline,
    layoutNodes: NODES, layoutWaterLevel: WATER_LEVEL, bridgeDeck: BRIDGE_DECK,
    firstDropHeight, fallDamageAtHeight, lineupForMode, makeSquad,
  };
`)();

const {
  bases: BASES, nodes: NODES, graveyards: ARATHI_GRAVEYARDS, ramps: RAMPS, field: FIELD, water: WATER,
  layerAt: heightAt, inWater: inRiver, groundAt: terrainElevationAt, elevationAt: surfaceElevationAt,
  shorePoint: waterShorePoint,
} = ArathiMap;
const WATER_LEVEL = layoutWaterLevel * ARATHI_SCALE;
const world = (x, y) => ({ x: x * ARATHI_SCALE, y: y * ARATHI_SCALE });
const dt = 1 / 60;
const node = id => NODES.find(n => n.id === id);

function walkTo(side, from, target, radius, hostileIsland = false) {
  Sim.reset();
  if (hostileIsland) Sim.nodes.find(n => n.id === 'bs').owner = side === 'p' ? 'e' : 'p';
  const unit = Sim.add(side, 'melee', 'steady', null, 'warrior');
  Object.assign(unit, { x: from.x, y: from.y });
  for (let tick = 1; tick <= 4800; tick++) {
    Sim.t = tick * dt;
    Sim.moveTo(unit, target.x, target.y, dt);
    assert.ok(!ArathiMap.deepWaterAt(unit.x, unit.y), 'AI 进入深水');
    if (hostileIsland) {
      assert.ok(!ArathiMap.inIsland(unit.x, unit.y) && !inRiver(unit.x, unit.y), 'AI 偏离外岸绕行路线');
    }
    if (Math.hypot(unit.x - target.x, unit.y - target.y) <= radius &&
        heightAt(unit.x, unit.y) === heightAt(target.x, target.y)) return Sim.t;
  }
  assert.fail(`${side} 卡在 (${unit.x}, ${unit.y})，目标是 ${target.id}`);
}

test('阿拉希保留双倍场地，以铁匠铺为零校准据点高程和桥面', () => {
  Sim.reset();
  assert.deepEqual(Sim.field, { w: 3040, h: 2280 });
  assert.deepEqual(Sim.nodes.map(({ x, y, r }) => [x, y, r]),
    layoutNodes.map(({ x, y, r }) => [x * 2, y * 2, r * 2]));
  assert.deepEqual(NODES.map(n => terrainElevationAt(n.x, n.y) / ARATHI_HEIGHT_UNIT), [56, -66, 0, 1, 1]);
  assert.ok(terrainElevationAt(BASES.p.x, BASES.p.y) > 0);
  assert.equal(terrainElevationAt(BASES.p.x, BASES.p.y), terrainElevationAt(BASES.e.x, BASES.e.y));
  const lake = world(985, 570), bridge = world(760, 340);
  assert.ok(terrainElevationAt(lake.x, lake.y) < WATER_LEVEL);
  assert.equal(surfaceElevationAt(lake.x, lake.y), WATER_LEVEL);
  assert.equal(surfaceElevationAt(bridge.x, bridge.y) - terrainElevationAt(bridge.x, bridge.y), bridgeDeck * 2);
  const mine = node('mine');
  assert.ok(terrainElevationAt(mine.x, mine.y) < WATER_LEVEL);
  assert.equal(surfaceElevationAt(mine.x, mine.y), terrainElevationAt(mine.x, mine.y));
  assert.equal(inRiver(mine.x, mine.y), false);
  for (const [left, right] of [[0, 1], [2, 3]]) {
    assert.equal(RAMPS[left].cost1To2, RAMPS[right].cost1To2);
  }
});

test('伐木场与矿场的四条坡道以可走坡度连接两层，可双向通行', () => {
  const ramps = RAMPS.filter(ramp => ramp.region === 'hill' || ramp.region === 'pit');
  assert.equal(ramps.length, 4);
  for (const ramp of ramps) {
    assert.ok(Math.abs(ramp.elevation2 - ramp.elevation1) / ramp.length <= 0.70, ramp.region);
    const dx = (ramp.x2 - ramp.x1) * 24 / ramp.length;
    const dy = (ramp.y2 - ramp.y1) * 24 / ramp.length;
    const inside = { x: ramp.x1 - dx, y: ramp.y1 - dy, id: ramp.region + ' 内侧' };
    const outside = { x: ramp.x2 + dx, y: ramp.y2 + dy, id: ramp.region + ' 平地' };
    assert.equal(heightAt(inside.x, inside.y), ramp.z1);
    assert.equal(heightAt(outside.x, outside.y), 0);
    assert.ok(!inRiver(inside.x, inside.y) && !inRiver(outside.x, outside.y), ramp.region);
    assert.ok(ArathiMap.clearSegment(inside, outside) && ArathiMap.clearSegment(outside, inside), ramp.region);
    walkTo('p', inside, outside, 8);
    walkTo('p', outside, inside, 8);
  }
});

test('河湾按新岸线判定水深和退水点，盆地外缘山坡参与实际地面高度', () => {
  for (const angle of [0.67, Math.PI + 0.67]) {
    const radius = 0.96 * waterOutline(angle);
    const x = WATER.cx + Math.cos(angle) * WATER.oa * radius;
    const y = WATER.cy + Math.sin(angle) * WATER.ob * radius;
    assert.ok(inRiver(x, y));
    assert.equal(surfaceElevationAt(x, y), WATER_LEVEL);
    const shore = waterShorePoint(x, y);
    assert.ok(!inRiver(shore.x, shore.y));
    assert.ok(terrainElevationAt(shore.x, shore.y) >= WATER_LEVEL);
    assert.ok(ArathiMap.clearSegment({ x, y }, shore));
  }
  const rim = world(900, 6), slope = world(900, 162);
  const crest = terrainElevationAt(rim.x, rim.y);
  assert.ok(crest - terrainElevationAt(slope.x, slope.y) > 90);
  assert.ok(Math.abs(crest - terrainElevationAt(FIELD.w - rim.x, FIELD.h - rim.y)) < 0.01);
});

test('镜像出生点到各自近点和铁匠铺的用时差不超过 1.5 秒', () => {
  for (const [alliance, horde] of [['st', 'farm'], ['mill', 'mine'], ['bs', 'bs']]) {
    const first = node(alliance), second = node(horde);
    const p = walkTo('p', BASES.p, first, first.r * 0.85);
    const e = walkTo('e', BASES.e, second, second.r * 0.85);
    assert.ok(Math.abs(p - e) <= 1.5, `${alliance}/${horde} 耗时为 ${p}/${e} 秒`);
  }
  for (const [from, to] of [['mill', 'st'], ['mine', 'farm'], ['bs', 'st'], ['bs', 'farm']]) {
    walkTo('p', node(from), node(to), node(to).r * 0.85);
  }
});

test('铁匠铺近接马厩和农场，敌占湖心时两条对角路线可从外岸绕行', () => {
  const approach = id => walkTo('p', node(id), node('bs'), node('bs').r * 0.85);
  const near = Math.max(approach('st'), approach('farm'));
  assert.ok(approach('mill') > near);
  assert.ok(approach('mine') > near);
  for (const [from, to, side] of [['st', 'farm', 'p'], ['farm', 'st', 'e'], ['mine', 'mill', 'e'], ['mill', 'mine', 'p']]) {
    assert.ok(walkTo(side, node(from), node(to), node(to).r * 0.85, true) > near);
  }
});

test('伐木场上下坡、矿洞坡口和浅水采用对应的移动代价', () => {
  function move(start, dx, dy) {
    Sim.reset();
    const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
    Object.assign(unit, start);
    Sim.moveTo(unit, unit.x + dx, unit.y + dy, 0.2, 1, true, undefined, true);
    return Math.hypot(unit.x - start.x, unit.y - start.y);
  }
  const flat = move(node('st'), 25, 0);
  assert.ok(flat > 0);
  const mill = RAMPS.find(r => r.region === 'hill');
  const mine = RAMPS.find(r => r.region === 'pit');
  const middle = ramp => ({ x: (ramp.x1 + ramp.x2) / 2, y: (ramp.y1 + ramp.y2) / 2 });
  const nearShore = { x: WATER.cx + WATER.oa * waterOutline(0) * 0.96, y: WATER.cy };
  assert.ok(inRiver(nearShore.x, nearShore.y) && !ArathiMap.deepWaterAt(nearShore.x, nearShore.y));
  for (const [distance, cost] of [
    [move(middle(mill), 0, 25), 1.4], [move(middle(mill), 0, -25), 0.8],
    [move(middle(mine), 0, 25), 1.2], [move(nearShore, -25, 0), 1.5],
  ]) {
    assert.ok(Math.abs(distance - flat / cost) < 1e-8, '代价 ' + cost);
  }
});

test('开局从基地出生，阵亡时按己方墓地坐标选择最近据点', () => {
  Sim.reset();
  const blacksmith = Sim.nodes.find(n => n.id === 'bs');
  const stables = Sim.nodes.find(n => n.id === 'st');
  blacksmith.owner = stables.owner = 'p';
  const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
  assert.ok(Math.hypot(unit.x - BASES.p.x, unit.y - BASES.p.y) <= 50);
  Object.assign(unit, world(715, 250));
  assert.ok(Math.hypot(unit.x - stables.x, unit.y - stables.y) <
    Math.hypot(unit.x - blacksmith.x, unit.y - blacksmith.y));
  Sim.kill(unit, null);
  assert.equal(unit.respawnGraveyard, 'bs');

  const { bs, st } = ARATHI_GRAVEYARDS;
  assert.equal(Sim.graveyardAt('p', (bs.x + st.x) / 2, (bs.y + st.y) / 2), 'bs');
});

test('七处墓地均在可通行地面，复活波落在墓地中心周围', () => {
  const layers = { mill: 1, mine: -1, bs: 1, farm: 0, st: 0, p: 0, e: 0 };
  for (const [id, layer] of Object.entries(layers)) {
    Sim.reset();
    const graveyard = ARATHI_GRAVEYARDS[id];
    const side = id === 'e' ? 'e' : 'p';
    const objective = Sim.nodes.find(n => n.id === id);
    if (objective) objective.owner = side;
    else Sim.nodes[0].owner = side === 'p' ? 'e' : 'p';
    const unit = Sim.add(side, 'melee', 'steady', null, 'warrior');
    const origin = objective || BASES[side];
    assert.ok(Math.hypot(graveyard.x - origin.x, graveyard.y - origin.y) > 20, id);
    Object.assign(unit, { x: origin.x, y: origin.y });
    Sim.kill(unit, null);
    assert.equal(unit.respawnGraveyard, id);
    assert.equal(unit.respawnAt, 3);

    for (let dx = -20; dx <= 20; dx++) {
      for (let dy = -20; dy <= 20; dy++) {
        if (dx * dx + dy * dy > 400) continue;
        const x = graveyard.x + dx, y = graveyard.y + dy;
        assert.ok(!inRiver(x, y), id);
        assert.equal(heightAt(x, y), layer, id);
      }
    }

    Sim.t = Sim.nextRespawn - dt;
    Sim.step(dt);
    assert.equal(unit.dead, false);
    assert.equal(unit.respawnGraveyard, null);
    assert.equal(Sim.nextRespawn, 13);
    const rise = Sim.fx.find(effect => effect.kind === 'rise');
    assert.ok(rise, id);
    const distance = Math.hypot(rise.x - graveyard.x, rise.y - graveyard.y);
    assert.ok(distance >= 12 - 1e-9 && distance <= 20 + 1e-9, id);
    assert.ok(!inRiver(rise.x, rise.y), id);
    assert.equal(heightAt(rise.x, rise.y), layer, id);
  }
});

test('开旗完成时转移失守墓地的队列，确认占领后墓地才对新守方开放', () => {
  Sim.reset();
  const blacksmith = Sim.nodes.find(n => n.id === 'bs');
  const stables = Sim.nodes.find(n => n.id === 'st');
  const farm = Sim.nodes.find(n => n.id === 'farm');
  blacksmith.owner = stables.owner = farm.owner = 'p';

  function killAt(side, x, y) {
    const unit = Sim.add(side, 'melee', 'steady', null, 'warrior');
    Object.assign(unit, { x, y });
    Sim.kill(unit, null);
    return unit;
  }

  const westOfSmith = world(690, 580);
  const displaced = killAt('p', westOfSmith.x, westOfSmith.y);
  const teammate = killAt('p', blacksmith.x, blacksmith.y);
  const elsewhere = killAt('p', stables.x, stables.y);
  const attacker = Sim.add('e', 'melee', 'steady', null, 'warrior');
  Object.assign(attacker, { x: blacksmith.x, y: blacksmith.y, task: blacksmith.i, state: 'capture' });
  Sim.beginCap(blacksmith, attacker);
  attacker.capT = attacker.capNeed - dt;
  assert.equal(displaced.respawnGraveyard, 'bs');
  assert.equal(teammate.respawnGraveyard, 'bs');
  assert.equal(elsewhere.respawnGraveyard, 'st');
  Sim.updateNodes(dt);

  assert.equal(blacksmith.assaultBy, 'e');
  assert.equal(blacksmith.owner, 'p');
  assert.equal(Sim.graveyardAt('p', displaced.deathX, displaced.deathY), 'st');
  assert.equal(displaced.respawnGraveyard, 'farm');
  assert.equal(teammate.respawnGraveyard, 'farm');
  assert.equal(elsewhere.respawnGraveyard, 'st');
  assert.equal(displaced.respawnAt, 3);
  assert.equal(teammate.respawnAt, 3);

  Sim.t = Sim.nextRespawn - dt;
  Sim.step(dt);
  assert.ok([displaced, teammate, elsewhere].every(unit => !unit.dead));
  const rises = Sim.fx.filter(effect => effect.kind === 'rise');
  assert.equal(rises.length, 3);
  for (const [rise, id] of [[rises[0], 'farm'], [rises[1], 'farm'], [rises[2], 'st']]) {
    const graveyard = ARATHI_GRAVEYARDS[id];
    assert.ok(Math.hypot(rise.x - graveyard.x, rise.y - graveyard.y) <= 20 + 1e-9, id);
  }
  assert.equal(Sim.nextRespawn, 13);

  const waitingAtBase = killAt('e', blacksmith.x, blacksmith.y);
  assert.equal(waitingAtBase.respawnGraveyard, 'e');
  Sim.t = blacksmith.assaultUntil;
  Sim.updateNodes(0);
  assert.equal(blacksmith.assaultBy, null);
  assert.equal(blacksmith.owner, 'e');
  assert.equal(killAt('e', blacksmith.x, blacksmith.y).respawnGraveyard, 'bs');
  assert.equal(waitingAtBase.respawnGraveyard, 'e');
  assert.equal(waitingAtBase.respawnAt, 13);
});

test('伐木场背侧连续抬升接到外围山脊，单位可以在同一地形层往返', () => {
  const mill = node('mill');
  const ridge = { ...world(120, 1100), id: '伐木场后山' };
  const startHeight = terrainElevationAt(mill.x, mill.y);
  let previous = startHeight;
  for (let i = 1; i <= 32; i++) {
    const x = mill.x + (ridge.x - mill.x) * i / 32;
    const y = mill.y + (ridge.y - mill.y) * i / 32;
    const height = terrainElevationAt(x, y);
    assert.equal(heightAt(x, y), 1);
    assert.ok(Math.abs(height - previous) < 12);
    previous = height;
  }
  assert.ok(previous > startHeight + 45);
  assert.equal(firstDropHeight(ridge.x, ridge.y, mill.x, mill.y, 1), null);
  walkTo('p', mill, ridge, 14);
  walkTo('p', ridge, mill, 14);
});

test('同一地点的陡崖不能直爬，坡口可通行，开旗仍要求处在同层', () => {
  Sim.reset();
  const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
  const cliffFoot = world(501, 820), cliffTop = world(410, 820);
  Object.assign(unit, cliffFoot);
  for (let i = 0; i < 40; i++) Sim.moveTo(unit, cliffTop.x, cliffTop.y, dt, 1, true);
  assert.equal(heightAt(unit.x, unit.y), 0);
  const mill = Sim.nodes.find(n => n.id === 'mill');
  assert.equal(Sim.canCapture(unit, mill), false);
  Object.assign(unit, { x: mill.x, y: mill.y });
  assert.equal(Sim.canCapture(unit, mill), true);
});

test('引桥上追击同一条引桥上的目标时直接靠近', () => {
  Sim.reset();
  const unit = Sim.add('e', 'melee', 'steady', null, 'havoc');
  Object.assign(unit, world(760, 280));
  const target = world(750, 376);
  assert.equal(heightAt(unit.x, unit.y), 'r');
  assert.equal(heightAt(target.x, target.y), 'r');
  const before = Math.hypot(unit.x - target.x, unit.y - target.y);
  Sim.moveTo(unit, target.x, target.y, dt);
  assert.ok(Math.hypot(unit.x - target.x, unit.y - target.y) < before);
});

test('引桥和沙滩坡道的地形格边缘允许单位沿路离开', () => {
  for (const start of [world(788.58, 330.08), world(623.85, 553.56)]) {
    Sim.reset();
    const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
    Object.assign(unit, start);
    const bs = Sim.nodes.find(n => n.id === 'bs');
    assert.equal(heightAt(unit.x, unit.y), 'r');
    for (let i = 0; i < 1200 && Math.hypot(unit.x - bs.x, unit.y - bs.y) > bs.r; i++) {
      Sim.t += dt;
      Sim.moveTo(unit, bs.x, bs.y, dt, 1);
    }
    assert.ok(Math.hypot(unit.x - bs.x, unit.y - bs.y) <= bs.r);
  }
});

test('摔伤按落差加重，滑翔和落水免伤，AI 拒绝会重伤的跳跃', () => {
  const up = world(410, 820), down = world(560, 820);
  const height = firstDropHeight(up.x, up.y, down.x, down.y, 1);
  assert.ok(height > 168 && height <= 174);
  assert.equal(fallDamageAtHeight('warrior', 12), 0);
  assert.equal(fallDamageAtHeight('warrior', 54), 0.25);
  assert.equal(fallDamageAtHeight('warrior', 96), 0.5);
  assert.equal(fallDamageAtHeight('warrior', 140), 0.5);
  assert.equal(fallDamageAtHeight('rogue', 96), 0.25);
  assert.equal(fallDamageAtHeight('dh', 96), 0);

  Sim.reset();
  const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
  Sim.nodes[0].owner = 'p';
  Sim.nodes[0].capBy = 99;
  Sim.nodes[0].capSide = 'e';
  unit.hp = unit.maxHp * 0.6;
  assert.equal(Sim.canRiskDrop(unit, 54), true);
  assert.equal(Sim.canRiskDrop(unit, 96), false);
  unit.hp = unit.maxHp;
  Sim.dropDown(unit, true, 96);
  assert.equal(unit.hp, unit.maxHp);
  Sim.dropDown(unit, false, 54);
  assert.ok(unit.hp < unit.maxHp && unit.hp >= unit.maxHp * 0.75);

  function tryCachedJump(hpRatio) {
    Sim.t += 2;
    Object.assign(unit, world(478, 820), { hp: unit.maxHp * hpRatio, arathiDetour: null });
    unit.nav = { tx: down.x, ty: down.y, gx: down.x, gy: down.y, t: Sim.t, drop: true };
    for (let i = 0; i < 20; i++) Sim.moveTo(unit, down.x, down.y, dt);
  }
  tryCachedJump(0.54);
  assert.equal(heightAt(unit.x, unit.y), 1);
  assert.equal(unit.hp, unit.maxHp * 0.54);
  tryCachedJump(1);
  assert.equal(heightAt(unit.x, unit.y), 0);
  assert.ok(unit.hp < unit.maxHp);
});

test('远程可沿无遮拦路线跨高度射击，近战不可，离手后目标进入掩体则落空', () => {
  Sim.reset();
  const archer = Sim.add('p', 'ranged', 'steady', null, 'hunter');
  const target = Sim.add('e', 'melee', 'steady', null, 'warrior');
  Object.assign(archer, world(430, 745));
  Object.assign(target, world(480, 745));
  assert.equal(Sim.canHit(archer, target), true);
  assert.equal(Sim.canHit({ ...archer, role: 'melee' }, target), false);
  Sim.shoot(archer, target);
  assert.equal(Sim.shots.length, 1);
  const shot = Sim.shots[0];
  assert.equal(shot.originHeight, terrainElevationAt(archer.x, archer.y) + 12);
  Sim.updateShots(dt);
  assert.ok(!shot.done);
  target.y += 20;
  assert.equal(Sim.canHit(archer, target), false);
  Sim.updateShots(dt);
  assert.ok(shot.done);
  assert.equal(target.hp, target.maxHp);
});

function seedRandom(seed) {
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test('50 个种子的换边对局', { skip: !process.env.ARATHI_BALANCE }, t => {
  // 可拆成独立进程执行，例如 ARATHI_BALANCE=1 ARATHI_SEEDS=1:5 node --test tests/terrain.test.cjs。
  const [first, last] = (process.env.ARATHI_SEEDS || '1:50').split(':').map(Number);
  const restore = Math.random;
  const wins = { p: 0, e: 0, draws: 0 };
  let maxStuck = 0, contestedMatches = 0, bothScored = 0;
  try {
    for (let seed = first; seed <= last; seed++) {
      seedRandom(seed);
      const lineups = [lineupForMode('rating'), lineupForMode('rating')];
      for (const flip of [0, 1]) {
        seedRandom(seed + 10000);
        Sim.reset();
        for (const [side, lineup] of [['p', lineups[flip]], ['e', lineups[1 - flip]]]) {
          for (const u of makeSquad(null, null, lineup)) Sim.add(side, u.role, u.trait, null, u.cls);
        }
        Sim.interleave();
        const previous = new Map();
        const frameLimit = Math.ceil(Sim.timeLimit / dt) + 2;
        let contested = false;
        for (let frame = 1; !Sim.over && frame <= frameLimit; frame++) {
          Sim.step(dt);
          contested ||= Sim.nodes.some(n => n.pIn > 0 && n.eIn > 0);
          for (const u of Sim.units) {
            assert.ok(Number.isFinite(u.x + u.y + u.hp), `种子 ${seed} 的单位状态异常`);
            if (frame % 60) continue;
            if (u.dead || u.state !== 'move' || !u.tryMove || heightAt(u.x, u.y) !== 'r') {
              previous.delete(u.id);
              continue;
            }
            const lastPoint = previous.get(u.id);
            const stalled = lastPoint && Math.hypot(u.x - lastPoint.x, u.y - lastPoint.y) < 2 ? lastPoint.stalled + 1 : 0;
            maxStuck = Math.max(maxStuck, stalled);
            previous.set(u.id, { x: u.x, y: u.y, stalled });
          }
        }
        assert.ok(Sim.over, `种子 ${seed} 未能到达对局结束条件`);
        if (contested) contestedMatches++;
        if (Sim.score.p > 0 && Sim.score.e > 0) bothScored++;
        wins[Sim.winner === 'p' || Sim.winner === 'e' ? Sim.winner : 'draws']++;
      }
    }
  } finally {
    Math.random = restore;
  }
  t.diagnostic(JSON.stringify({ ...wins, contestedMatches, bothScored, maxStuck }));
  assert.ok(maxStuck < 3, `有单位试图走坡却停滞了 ${maxStuck} 秒`);
  if (first === 1 && last === 50) {
    const rate = wins.p / (wins.p + wins.e);
    assert.ok(rate >= 0.4 && rate <= 0.6, `非平局联盟胜率为 ${rate}`);
  }
});
