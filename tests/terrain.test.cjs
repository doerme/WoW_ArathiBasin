const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js'].map(file => readFileSync(join(__dirname, '..', file), 'utf8'));
const {
  BASES, NODES, RAMPS, Sim, FIELD, WATER, WATER_LEVEL, heightAt, inRiver, terrainElevationAt, surfaceElevationAt,
  waterOutline, waterShorePoint,
  firstDropHeight, fallDamageAtHeight, lineupForMode, makeSquad,
} = new Function(scripts.join('\n') + `
  const Sim = createSimulation(ArathiRules);
  return {
    BASES, NODES, RAMPS, Sim, FIELD, WATER, WATER_LEVEL, heightAt, inRiver, terrainElevationAt, surfaceElevationAt,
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
  for (let tick = 1; tick <= 1200; tick++) {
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
