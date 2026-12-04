const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js'].map(file => readFileSync(join(__dirname, '..', file), 'utf8'));
const {
  BASES, NODES, ARATHI_GRAVEYARDS, RAMPS, Sim, FIELD, WATER, WATER_LEVEL, heightAt, inRiver, terrainElevationAt, surfaceElevationAt,
  waterOutline, waterShorePoint,
  firstDropHeight, fallDamageAtHeight, lineupForMode, makeSquad,
} = new Function(scripts.join('\n') + `
  const Sim = createSimulation(ArathiRules);
  return {
    BASES, NODES, ARATHI_GRAVEYARDS, RAMPS, Sim, FIELD, WATER, WATER_LEVEL, heightAt, inRiver, terrainElevationAt, surfaceElevationAt,
    waterOutline, waterShorePoint,
    firstDropHeight, fallDamageAtHeight, lineupForMode, makeSquad,
  };
`)();

const dt = 1 / 60;
const node = id => NODES.find(n => n.id === id);

function walkTo(side, from, target, radius) {
  Sim.reset();
  const unit = Sim.add(side, 'melee', 'steady', null, 'warrior');
  Object.assign(unit, { x: from.x, y: from.y });
  for (let tick = 1; tick <= 2400; tick++) {
    Sim.t = tick * dt;
    Sim.moveTo(unit, target.x, target.y, dt);
    if (Math.hypot(unit.x - target.x, unit.y - target.y) <= radius &&
        heightAt(unit.x, unit.y) === heightAt(target.x, target.y)) return Sim.t;
  }
  assert.fail(`${side} 卡在 (${unit.x}, ${unit.y})，目标是 ${target.id}`);
}

test('据点、桥和水面各取正确的高度', () => {
  assert.deepEqual(NODES.map(n => terrainElevationAt(n.x, n.y)), [96, -52, 32, 12, 12]);
  assert.ok(terrainElevationAt(985, 570) < WATER_LEVEL);
  assert.equal(surfaceElevationAt(985, 570), WATER_LEVEL);
  assert.equal(surfaceElevationAt(1190, 360), -52);
  assert.equal(surfaceElevationAt(760, 340) - terrainElevationAt(760, 340), 4);
  for (const [left, right] of [[0, 1], [2, 3], [4, 6], [5, 7]]) {
    assert.equal(RAMPS[left].speedFactor, RAMPS[right].speedFactor);
    assert.ok(RAMPS[left].speedFactor >= 0.55 && RAMPS[left].speedFactor <= 1);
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
  }
  const crest = terrainElevationAt(900, 6);
  assert.ok(crest - terrainElevationAt(900, 162) > 45);
  assert.ok(Math.abs(crest - terrainElevationAt(FIELD.w - 900, FIELD.h - 6)) < 0.01);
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

test('开局从基地出生，阵亡时按己方墓地坐标选择最近据点', () => {
  Sim.reset();
  const blacksmith = Sim.nodes.find(n => n.id === 'bs');
  const stables = Sim.nodes.find(n => n.id === 'st');
  blacksmith.owner = stables.owner = 'p';
  const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
  assert.ok(Math.hypot(unit.x - BASES.p.x, unit.y - BASES.p.y) <= 50);
  Object.assign(unit, { x: 680, y: 250 });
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

  const displaced = killAt('p', 690, 580);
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
  const ridge = { x: 120, y: 1100, id: '伐木场后山' };
  const startHeight = terrainElevationAt(mill.x, mill.y);
  let previous = startHeight;
  for (let i = 1; i <= 32; i++) {
    const x = mill.x + (ridge.x - mill.x) * i / 32;
    const y = mill.y + (ridge.y - mill.y) * i / 32;
    const height = terrainElevationAt(x, y);
    assert.equal(heightAt(x, y), 1);
    assert.ok(Math.abs(height - previous) < 6);
    previous = height;
  }
  assert.ok(previous > startHeight + 35);
  assert.equal(firstDropHeight(ridge.x, ridge.y, mill.x, mill.y, 1), null);
  walkTo('p', mill, ridge, 14);
  walkTo('p', ridge, mill, 14);
});

test('同一地点的陡崖不能直爬，坡口可通行，开旗仍要求处在同层', () => {
  Sim.reset();
  const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(unit, { x: 433, y: 760 });
  for (let i = 0; i < 20; i++) Sim.moveTo(unit, 330, 760, dt, 1, true);
  assert.equal(heightAt(unit.x, unit.y), 0);
  const mill = Sim.nodes.find(n => n.id === 'mill');
  assert.equal(Sim.canCapture(unit, mill), false);
  Object.assign(unit, { x: mill.x, y: mill.y });
  assert.equal(Sim.canCapture(unit, mill), true);
});

test('引桥上追击同一条引桥上的目标时直接靠近', () => {
  Sim.reset();
  const unit = Sim.add('e', 'melee', 'steady', null, 'havoc');
  Object.assign(unit, { x: 760, y: 280 });
  const target = { x: 750, y: 376 };
  assert.equal(heightAt(unit.x, unit.y), 'r');
  assert.equal(heightAt(target.x, target.y), 'r');
  const before = Math.hypot(unit.x - target.x, unit.y - target.y);
  Sim.moveTo(unit, target.x, target.y, dt);
  assert.ok(Math.hypot(unit.x - target.x, unit.y - target.y) < before);
});

test('引桥和沙滩坡道的地形格边缘允许单位沿路离开', () => {
  for (const start of [{ x: 788.58, y: 330.08 }, { x: 623.85, y: 553.56 }]) {
    Sim.reset();
    const unit = Sim.add('p', 'melee', 'steady', null, 'warrior');
    Object.assign(unit, start);
    const bs = Sim.nodes.find(n => n.id === 'bs');
    assert.equal(heightAt(unit.x, unit.y), 'r');
    for (let i = 0; i < 600 && Math.hypot(unit.x - bs.x, unit.y - bs.y) > bs.r; i++) {
      Sim.t += dt;
      Sim.moveTo(unit, bs.x, bs.y, dt, 1);
    }
    assert.ok(Math.hypot(unit.x - bs.x, unit.y - bs.y) <= bs.r);
  }
});

test('摔伤按落差加重，滑翔和落水免伤，AI 拒绝会重伤的跳跃', () => {
  const height = firstDropHeight(330, 760, 480, 760, 1);
  assert.ok(height > 85 && height <= 96);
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
    Object.assign(unit, { x: 431, y: 760, hp: unit.maxHp * hpRatio });
    unit.nav = { tx: 480, ty: 760, gx: 480, gy: 760, t: Sim.t, drop: true };
    for (let i = 0; i < 4; i++) Sim.moveTo(unit, 480, 760, dt);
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
  Object.assign(archer, { x: 390, y: 710 });
  Object.assign(target, { x: 455, y: 710 });
  assert.equal(Sim.canHit(archer, target), true);
  assert.equal(Sim.canHit({ ...archer, role: 'melee' }, target), false);
  Sim.shoot(archer, target);
  assert.equal(Sim.shots.length, 1);
  const shot = Sim.shots[0];
  assert.equal(shot.originHeight, 108);
  Sim.updateShots(dt);
  assert.ok(!shot.done);
  Object.assign(target, { x: 445, y: 750 });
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
  let maxStuck = 0;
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
        for (let frame = 1; !Sim.over && frame <= frameLimit; frame++) {
          Sim.step(dt);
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
        wins[Sim.winner === 'p' || Sim.winner === 'e' ? Sim.winner : 'draws']++;
      }
    }
  } finally {
    Math.random = restore;
  }
  t.diagnostic(JSON.stringify({ ...wins, maxStuck }));
  assert.ok(maxStuck < 3, `有单位试图走坡却停滞了 ${maxStuck} 秒`);
  if (first === 1 && last === 50) {
    const rate = wins.p / (wins.p + wins.e);
    assert.ok(rate >= 0.4 && rate <= 0.6, `非平局联盟胜率为 ${rate}`);
  }
});
