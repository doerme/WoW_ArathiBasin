const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const scripts = ['data.js', 'canyon.js', 'sim.js']
  .map(file => readFileSync(join(__dirname, '..', file), 'utf8'));
const { Sim, Canyon, SQUAD_SIZE, lineupForMode, makeSquad } = new Function(scripts.join('\n') + `
  return { Sim, Canyon, SQUAD_SIZE, lineupForMode, makeSquad };
`)();

function add(side, cls = 'warrior') {
  return Sim.add(side, cls === 'subtlety' ? 'scout' : 'melee', 'steady', null, cls);
}

function place(unit, point) {
  unit.x = point.x;
  unit.y = point.y;
}

function steal(unit, owner) {
  place(unit, Canyon.bases[owner]);
  Canyon.updateFlags(Sim);
  assert.equal(Sim.flags[owner].carrier, unit);
}

test('拾旗解除潜行，持旗时无法潜行，死亡掉旗后可由队友接力或敌方归还', () => {
  Sim.reset({ battlefield: 'canyon' });
  const runner = add('p', 'subtlety'), ally = add('p'), defender = add('e');
  place(defender, { x: 1200, y: 500 });
  runner.stealth = true;
  steal(runner, 'e');
  assert.equal(runner.stealth, false);
  Sim.t = 20;
  Sim.updateStealth();
  assert.equal(runner.stealth, false);

  const landing = { x: 1100, y: 565 };
  place(runner, landing);
  Sim.kill(runner, null);
  assert.deepEqual([Sim.flags.e.status, Sim.flags.e.x, Sim.flags.e.y, Sim.flags.e.returnAt],
    ['dropped', landing.x, landing.y, 35]);

  place(ally, landing);
  Canyon.updateFlags(Sim);
  assert.equal(Sim.flags.e.carrier, ally);
  assert.match(Sim.flagEvents.at(-1).text, /接力拾起/);

  place(ally, { x: 915, y: 508 });
  Sim.kill(ally, null);
  place(defender, { x: 915, y: 508 });
  Canyon.updateFlags(Sim);
  assert.equal(Sim.flags.e.status, 'home');
  assert.match(Sim.flagEvents.at(-1).text, /已归还/);
});

test('完全免伤或假死会掉旗，减伤和位移仍可持旗，掉旗满 15 秒自动回座', () => {
  for (const effect of ['immuneT', 'feignT']) {
    Sim.reset({ battlefield: 'canyon' });
    const runner = add('p');
    steal(runner, 'e');
    const landing = { x: 930, y: 561 };
    place(runner, landing);
    runner.drT = 60;
    runner.dr = 0.5;
    Canyon.updateFlags(Sim);
    assert.equal(Sim.flags.e.carrier, runner);
    runner[effect] = 5;
    Canyon.updateFlags(Sim);
    assert.equal(Sim.flags.e.status, 'dropped');
    place(runner, Canyon.bases.p);
    Sim.t = 14.999;
    Canyon.updateFlags(Sim);
    assert.equal(Sim.flags.e.status, 'dropped');
    Sim.t = 15;
    Canyon.updateFlags(Sim);
    assert.equal(Sim.flags.e.status, 'home');
    assert.match(Sim.flagEvents.at(-1).text, /自动归位/);
  }
});

test('双方可同时持旗，己旗归还后才能交旗，第三次交旗结束比赛', () => {
  Sim.reset({ battlefield: 'canyon' });
  const blue = add('p'), red = add('e'), defender = add('p');
  place(blue, Canyon.bases.e);
  place(red, Canyon.bases.p);
  Canyon.updateFlags(Sim);
  assert.equal(Sim.flags.e.carrier, blue);
  assert.equal(Sim.flags.p.carrier, red);
  place(blue, Canyon.bases.p);
  place(red, Canyon.bases.e);
  Canyon.updateFlags(Sim);
  assert.deepEqual(Sim.score, { p: 0, e: 0 });

  const drop = { x: 1060, y: 280 };
  place(red, drop);
  Sim.kill(red, null);
  place(defender, drop);
  Canyon.updateFlags(Sim);
  assert.deepEqual(Sim.score, { p: 1, e: 0 });

  for (let score = 2; score <= 3; score++) {
    steal(blue, 'e');
    place(blue, Canyon.bases.p);
    Canyon.updateFlags(Sim);
    Sim.checkEnd();
    assert.equal(Sim.score.p, score);
    assert.equal(Sim.flags.e.status, 'home');
    assert.equal(Sim.over, score === 3);
  }
  assert.equal(Sim.winner, 'p');
  assert.equal(Sim.reason, 'score');
});

test('最后一帧先处理伤害再交旗，超时以夺旗比分判胜负', t => {
  Sim.reset({ battlefield: 'canyon' });
  const runner = add('p');
  steal(runner, 'e');
  place(runner, Canyon.bases.p);
  Sim.score = { p: 1, e: 2 };
  Sim.t = 299.98;
  const original = Sim.updateShots;
  t.after(() => { Sim.updateShots = original; });
  Sim.updateShots = () => Sim.kill(runner, null);
  Sim.step(1 / 30);
  assert.equal(Sim.flags.e.status, 'dropped');
  assert.deepEqual(Sim.score, { p: 1, e: 2 });
  assert.equal(Sim.winner, 'e');
  assert.equal(Sim.reason, 'time');

  Sim.reset({ battlefield: 'canyon' });
  Sim.score = { p: 1, e: 1 };
  Sim.t = 300;
  Sim.checkEnd();
  assert.equal(Sim.winner, 'draw');

  Sim.reset();
  assert.equal(Sim.battlefield, 'arathi');
  assert.equal(Sim.flags, null);
  assert.equal(Sim.nodes.length, 5);
  assert.equal(Sim.scoreTarget, 2000);
  assert.equal(Sim.timeLimit, 200);
  assert.equal(Sim.respawnEvery, 10);
});

test('双方可沿三条路线往返旗座，空路优先走中路，敌人堵中路时走侧路', () => {
  const dt = 1 / 30;
  Sim.reset({ battlefield: 'canyon' });
  for (const side of Canyon.sides) {
    const mine = Canyon.bases[side], theirs = Canyon.bases[Canyon.other(side)];
    const unit = add(side);
    for (const lane of Canyon.lanes.keys()) {
      place(unit, mine);
      for (const [towardHome, destination] of [[false, theirs], [true, mine]]) {
        let reachedMid = false, reachedBase = false;
        for (let ticks = 0; ticks < 1000; ticks++) {
          const point = Canyon.routePoint(unit, towardHome, lane);
          Sim.moveTo(unit, point.x, point.y, dt);
          if (Math.abs(unit.x - 760) < 30 && Math.abs(unit.y - Canyon.lanes[lane]) < 28) reachedMid = true;
          if (Math.hypot(unit.x - destination.x, unit.y - destination.y) < 14) {
            reachedBase = true;
            break;
          }
        }
        assert.ok(reachedMid && reachedBase, `${side}, lane ${lane}, returning ${towardHome}`);
      }
    }
  }

  Sim.reset({ battlefield: 'canyon' });
  const runner = add('p');
  place(runner, Canyon.bases.e);
  assert.equal(Canyon.safeLane(Sim, runner), 0);
  for (const x of [500, 620, 760, 900]) place(add('e'), { x, y: 570 });
  assert.notEqual(Canyon.safeLane(Sim, runner), 0);
});

test('完整 AI 对局能攻守分工、护送、拦截及交旗', () => {
  let seed = 1;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const original = Math.random;
  Math.random = rng;
  try {
    Sim.reset({ battlefield: 'canyon' });
    for (const side of Canyon.sides) {
      const lineup = lineupForMode('rated', rng, Canyon.size);
      for (const u of makeSquad(null, rng, lineup, Canyon.size)) Sim.add(side, u.role, u.trait, null, u.cls);
    }
    Sim.interleave();
    Sim.step(1 / 25);
    for (const side of Canyon.sides) {
      const counts = Object.groupBy(Sim.units.filter(u => u.side === side), u => u.canyonRole);
      assert.equal(counts.attack.length, 5);
      assert.equal(counts.intercept.length, 3);
      assert.equal(counts.guard.length, 2);
    }

    const orders = new Set();
    while (!Sim.over) {
      Sim.step(1 / 25);
      for (const unit of Sim.units) if (!unit.dead) orders.add(unit.canyonOrder);
    }
    for (const required of ['guard', 'intercept', 'attack', 'escort', 'pursue', 'return']) {
      assert.ok(orders.has(required), required);
    }
    assert.equal(Sim.reason, 'score');
    assert.equal(Math.max(Sim.score.p, Sim.score.e), 3);
    assert.ok(Sim.t < 300);
    assert.equal(lineupForMode('random', rng, Canyon.size).length, 10);
    assert.equal(lineupForMode('rated', rng).length, SQUAD_SIZE);
  } finally {
    Math.random = original;
  }
});
