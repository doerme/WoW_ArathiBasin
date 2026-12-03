import {
  approachDistances, canWalk, captainPosts, combatSight, contains, elevationAt, forts, frostpassBounds,
  frostpassExpansion, groundAt, isMineFloor, mineInteriors, objectives, routeBetween, sameLevel, sight,
  towerBuildings, transitionBetween, transitionFraction, transitions,
} from './js/frostpass-map.js';
import { startRecon, updateRecon } from './js/frostpass-recon.js';

export const Frostpass = {
  size: 40,
  time: 900,
  reinforcements: 400,
  respawn: 12,
  captureTime: 5,
  burnTime: 30,
  towerLoss: 50,
  towerProtection: 0.30,
  captainLoss: 60,
  mineReinforcementInterval: 40,
  mineReinforcements: 4,
  wagonInterval: 45,
  mineStockSize: 4,
  wagonSupply: 12,
  interceptTime: 3,
  armoryInterval: 90,
  armoryWindow: 45,
  supportCost: 3,
  supportDuration: 58 * frostpassExpansion,
  salvageCost: 4,
  salvageLifetime: 26,
  salvageCarryTime: 42 * frostpassExpansion,
  sides: ['p', 'e'],
  teamNames: { p: '霜石守军', e: '黑松战团' },
};

const commanderNames = { p: '砾盾指挥官', e: '松影指挥官' };
const other = side => side === 'p' ? 'e' : 'p';
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const controlLinks = Object.values(transitions);
const nameOf = side => Frostpass.teamNames[side];
const supportRoster = [
  ['melee', 'pwar', '先锋盾卫'],
  ['melee', 'warrior', '突击步兵'],
  ['ranged', 'markhunter', '山地弩手'],
];
const guardRoster = [['melee', 'pwar'], ['ranged', 'markhunter']];
const reconWaypoint = objectives.find(node => node.kind === 'armory');

function record(sim, text) {
  sim.pushEvent(text);
  sim.frostEvents.push({ t: sim.t, text });
  if (sim.frostEvents.length > 36) sim.frostEvents.shift();
}

function canContest(sim, unit, objective) {
  return (!unit.npc || objective?.sentry === unit) && !unit.dead && sim.t >= (unit.cycloneT || 0)
    && sim.t >= (unit.feignT || 0) && (!unit.stealth || sim.seenBySide(unit, other(unit.side)));
}

function canChannel(sim, unit) {
  return !unit.npc && !unit.dead && sim.t >= (unit.ccT || 0) && sim.t >= (unit.blindT || 0)
    && sim.t >= (unit.cycloneT || 0) && sim.t >= (unit.feignT || 0)
    && sim.t >= (unit.dissolveT || 0) && sim.t >= (unit.immuneT || 0)
    && sim.t >= (unit.capLockT || 0) && !unit.castKind && (unit.manualYaw === undefined || !unit.tryMove);
}

function inObjective(sim, unit, node) {
  return distance(unit, node) <= node.radius && canWalk(unit, node, sim.fortGates);
}

function canTake(node, side) {
  if (node.destroyed) return false;
  if (node.kind === 'armory') return node.open;
  if (node.kind === 'tower' && node.burningBy) return side === node.owner;
  return side !== node.owner;
}

function clearCapture(node, lockUntil = 0) {
  const unit = node.channeler;
  if (unit) {
    unit.capNode = null;
    unit.capT = 0;
    unit.capNeed = 0;
    unit.capLockT = Math.max(unit.capLockT || 0, lockUntil);
    if (unit.state === 'capture') unit.state = 'hold';
  }
  node.channeler = null;
  node.capturing = null;
  node.progress = 0;
}

function finishCapture(sim, node, side) {
  clearCapture(node);
  sim.allocTimer = 0;
  if (node.kind === 'tower') {
    if (node.burningBy) {
      node.burningBy = null;
      node.burningUntil = 0;
      record(sim, nameOf(side) + '扑灭' + node.name + '的引火物');
    } else {
      node.burningBy = side;
      node.burningUntil = sim.t + Frostpass.burnTime;
      record(sim, nameOf(side) + '点燃' + node.name + '，30 秒后焚毁');
    }
  } else {
    node.owner = side;
    if (node.kind === 'mine') {
      node.dispatchAt = sim.t + Frostpass.wagonInterval;
      if (sim.isClassic) node.stock = 0;
      else node.reinforceAt = sim.t + Frostpass.mineReinforcementInterval;
    }
    if (node.kind === 'armory') {
      node.open = false;
      node.closesAt = 0;
      node.opensAt = sim.t + Frostpass.armoryInterval;
      sim.readiness[side] += 2;
      startRecon(sim, side, node);
      record(sim, nameOf(side) + '放飞侦察机');
    }
    record(sim, nameOf(side) + '夺取' + node.name);
  }
  sim.fx.push({ kind: 'cap', x: node.x, y: node.y, ...sim.mapPosition(node), t: 0, side, r: node.radius });
}

function updateCapture(sim, node, dt) {
  if (node.destroyed || (node.kind === 'armory' && !node.open)) {
    node.contested = false;
    clearCapture(node);
    return;
  }

  const pressure = { p: 0, e: 0 };
  const candidates = { p: [], e: [] };
  for (const unit of sim.units) {
    const sentry = unit === node.sentry;
    if (sentry ? !sameLevel(unit, node) : !inObjective(sim, unit, node)) continue;
    if (canContest(sim, unit, node)) pressure[unit.side]++;
    if (!unit.capNode && canTake(node, unit.side) && canChannel(sim, unit)) {
      candidates[unit.side].push(unit);
    }
  }
  node.pressure = pressure;
  node.contested = pressure.p > 0 && pressure.e > 0;

  const channeler = node.channeler;
  if (channeler && (!canChannel(sim, channeler) || !inObjective(sim, channeler, node)
      || pressure[other(channeler.side)] || !canTake(node, channeler.side))) {
    clearCapture(node, sim.t + 0.4);
  }
  if (node.channeler) {
    node.channeler.capT += dt;
    node.progress = Math.min(1, node.channeler.capT / Frostpass.captureTime);
    if (node.progress >= 1) finishCapture(sim, node, node.channeler.side);
    return;
  }
  if (node.contested || (!pressure.p && !pressure.e && candidates.p.length && candidates.e.length)) return;
  const side = pressure.p > 0 ? 'p' : pressure.e > 0 ? 'e' : candidates.p.length > 0 ? 'p' : 'e';
  const nearest = candidates[side].sort((a, b) => distance(a, node) - distance(b, node) || a.id - b.id)[0];
  if (!nearest) return;
  sim.dismount(nearest);
  sim.breakStealth(nearest, 'cap');
  nearest.capNode = node;
  nearest.capT = 0;
  nearest.capNeed = Frostpass.captureTime;
  nearest.state = 'capture';
  node.channeler = nearest;
  node.capturing = side;
}

function updateTower(sim, node) {
  if (!node.burningBy || sim.t < node.burningUntil) return;
  const side = node.owner;
  const opensGate = !node.supplyTower && !sim.fortGates[side];
  node.destroyed = true;
  node.burningBy = null;
  node.burningUntil = 0;
  clearCapture(node);
  if (node.sentry && !node.sentry.dead) retireNpc(node.sentry);
  if (!node.supplyTower) sim.commanders[side].pDr -= Frostpass.towerProtection;
  if (opensGate) {
    sim.fortGates[side] = true;
    sim.fortVersion++;
  }
  sim.allocTimer = 0;
  if (sim.isClassic) {
    record(sim, node.name + '焚毁');
    if (node.guard && !node.guard.dead) {
      retireNpc(node.guard);
      record(sim, node.guard.npcName + '因' + node.name + '失守撤离');
    }
  } else {
    sim.score[side] = Math.max(0, sim.score[side] - Frostpass.towerLoss);
    record(sim, node.name + '焚毁，' + nameOf(side) + '损失 50 兵力');
  }
  if (opensGate) record(sim, forts[side].name + '大门失守');
}

function updateArmory(sim) {
  const node = sim.armory;
  if (!node.open && sim.t >= node.opensAt) {
    node.owner = null;
    node.open = true;
    node.closesAt = sim.t + Frostpass.armoryWindow;
    sim.allocTimer = 0;
    record(sim, node.name + '开放争夺');
  } else if (node.open && sim.t >= node.closesAt) {
    node.open = false;
    node.closesAt = 0;
    node.opensAt = sim.t + Frostpass.armoryInterval;
    clearCapture(node);
    sim.allocTimer = 0;
    record(sim, node.name + '关闭');
  }
}

function dispatchWagon(sim, mine) {
  const side = mine.owner;
  const home = forts[side].spawn;
  const path = routeBetween(objectives.find(node => node.id === mine.id), home, sim.fortGates, true);
  sim.wagons.push({
    id: sim.wagonId++, mineId: mine.id, side, x: mine.x, y: mine.y, path,
    next: 0, interceptProgress: 0, contested: false, escorted: false,
  });
  mine.dispatchAt = sim.t + Frostpass.wagonInterval;
  sim.allocTimer = 0;
  record(sim, nameOf(side) + '发出' + mine.name + '的矿车');
}

function updateWagons(sim, dt) {
  for (const mine of sim.mines) {
    if (mine.owner && sim.t >= mine.dispatchAt && !sim.wagons.some(wagon => wagon.mineId === mine.id)) {
      dispatchWagon(sim, mine);
    }
  }
  sim.wagons = sim.wagons.filter(wagon => {
    let allies = 0, enemies = 0;
    for (const unit of sim.units) {
      if (!canContest(sim, unit) || distance(unit, wagon) > 62 || !canWalk(unit, wagon, sim.fortGates)) continue;
      if (unit.side === wagon.side) allies++;
      else enemies++;
    }
    wagon.contested = enemies > 0;
    wagon.escorted = allies > 0;
    if (enemies && !allies) {
      wagon.interceptProgress = Math.min(1, wagon.interceptProgress + dt / Frostpass.interceptTime);
      if (wagon.interceptProgress < 1) return true;
      sim.allocTimer = 0;
      record(sim, nameOf(other(wagon.side)) + '截毁矿车');
      return false;
    }

    wagon.interceptProgress = 0;
    if (!allies) return true;
    let move = 53 * dt;
    while (move > 0 && wagon.next < wagon.path.length) {
      const target = wagon.path[wagon.next];
      const remaining = distance(wagon, target);
      if (move >= remaining) {
        wagon.x = target.x;
        wagon.y = target.y;
        wagon.next++;
        move -= remaining;
      } else {
        wagon.x += (target.x - wagon.x) * move / remaining;
        wagon.y += (target.y - wagon.y) * move / remaining;
        break;
      }
    }
    if (wagon.next < wagon.path.length) return true;
    sim.score[wagon.side] = Math.min(sim.scoreTarget, sim.score[wagon.side] + Frostpass.wagonSupply);
    sim.readiness[wagon.side]++;
    sim.allocTimer = 0;
    record(sim, nameOf(wagon.side) + '矿车到站，补充 12 兵力、1 战备');
    return false;
  });
}

function updateMineStock(sim) {
  for (const mine of sim.mines) {
    if (!mine.owner || mine.stock || sim.t < mine.dispatchAt) continue;
    mine.stock = Frostpass.mineStockSize;
    mine.dispatchAt = sim.t + Frostpass.wagonInterval;
    sim.allocTimer = 0;
    record(sim, mine.name + '产出 ' + mine.stock + ' 份矿料');
  }
}

function updateMineReinforcements(sim) {
  const interval = Frostpass.mineReinforcementInterval;
  for (const mine of sim.mines) {
    const side = mine.owner;
    if (!side || sim.t < mine.reinforceAt) continue;
    const batches = 1 + Math.floor((sim.t - mine.reinforceAt) / interval);
    mine.reinforceAt += batches * interval;
    if (sim.score[side] <= 0) continue;
    const gained = Math.min(sim.scoreTarget - sim.score[side], batches * Frostpass.mineReinforcements);
    if (gained <= 0) continue;
    sim.score[side] += gained;
    record(sim, mine.name + '为' + nameOf(side) + '补充 ' + gained + ' 援军');
  }
}

function nearestPlatform(unit) {
  const transition = transitions[unit.ramp];
  if (!transition) return unit;
  return transitionFraction(transition, unit) < 0.5 ? transition.a : transition.b;
}

function dropSalvage(sim, unit, killer) {
  const landing = nearestPlatform(unit);
  const position = { x: landing.x, y: landing.y, ...sim.mapPosition(landing) };
  if (unit.salvageCargo) {
    const cargo = unit.salvageCargo;
    cargo.carrier = null;
    Object.assign(cargo, position);
    cargo.expiresAt = Math.min(cargo.expiresAt, sim.t + 16);
    unit.salvageCargo = null;
  }
  if (!killer || unit.npc || killer.side === unit.side) return;

  const side = killer.side;
  const nearby = sim.salvage.find(cargo => cargo.kind !== 'ore' && cargo.side === side && !cargo.carrier
    && cargo.expiresAt > sim.t && distance(position, cargo) <= 28 && canWalk(position, cargo, sim.fortGates));
  if (nearby) {
    nearby.amount++;
    nearby.expiresAt = sim.t + Frostpass.salvageLifetime;
  } else {
    sim.salvage.push({ id: sim.salvageId++, side, ...position, amount: 1,
      expiresAt: sim.t + Frostpass.salvageLifetime, carrier: null });
  }
}

function updateSalvage(sim) {
  sim.salvage = sim.salvage.filter(cargo => {
    const unit = cargo.carrier;
    if (sim.t >= cargo.expiresAt) {
      if (unit) unit.salvageCargo = null;
      return false;
    }
    if (!unit) return true;
    cargo.x = unit.x;
    cargo.y = unit.y;
    Object.assign(cargo, sim.mapPosition(unit));
    const depot = forts[cargo.side].supply;
    if (distance(unit, depot) > depot.radius || !canWalk(unit, depot, sim.fortGates)) return true;

    unit.salvageCargo = null;
    sim.salvageDelivered[cargo.side] += cargo.amount;
    const reserve = sim.salvageReserve[cargo.side] + cargo.amount;
    const rewards = Math.floor(reserve / Frostpass.salvageCost);
    sim.salvageReserve[cargo.side] = reserve % Frostpass.salvageCost;
    sim.readiness[cargo.side] += rewards;
    sim.allocTimer = 0;
    const material = cargo.kind === 'ore' ? '矿料' : '军资';
    record(sim, nameOf(cargo.side) + '运抵' + material + ' ' + cargo.amount + ' 份' + (rewards ? '，+' + rewards + ' 战备' : ''));
    return false;
  });

  if (sim.armory?.open) return;
  for (const unit of sim.units) {
    let cargo = unit.frostOrder?.salvage;
    const mine = sim.isClassic ? unit.frostOrder?.mine : null;
    const source = cargo || mine;
    if (!source || unit.salvageCargo || unit.capNode || !canChannel(sim, unit)
        || distance(unit, source) > 28 || !canWalk(unit, source, sim.fortGates)) continue;
    if (cargo) {
      if (cargo.carrier || cargo.side !== unit.side || !sim.salvage.includes(cargo)) continue;
    } else {
      if (mine.owner !== unit.side || mine.contested || !mine.stock) continue;
      cargo = {
        id: sim.salvageId++, kind: 'ore', mineId: mine.id, side: unit.side,
        x: unit.x, y: unit.y, amount: mine.stock,
      };
      mine.stock = 0;
      mine.dispatchAt = sim.t + Frostpass.wagonInterval;
      sim.salvage.push(cargo);
      sim.allocTimer = 0;
    }
    sim.dismount(unit);
    sim.breakStealth(unit, 'cargo');
    cargo.carrier = unit;
    cargo.expiresAt = sim.t + Frostpass.salvageCarryTime;
    unit.salvageCargo = cargo;
  }
}

function salvageFor(sim, unit, reserved) {
  let best = null, gap = 360;
  for (const cargo of sim.salvage) {
    if (cargo.side !== unit.side || cargo.carrier || reserved.has(cargo) || cargo.expiresAt <= sim.t) continue;
    const nearby = distance(unit, cargo);
    if (nearby >= gap) continue;
    best = cargo;
    gap = nearby;
  }
  if (best) reserved.add(best);
  return best;
}

function mineStockFor(sim, unit, reserved) {
  let best = null, gap = Infinity;
  for (const mine of sim.mines) {
    if (!mine.stock || mine.owner !== unit.side || mine.contested || reserved.has(mine)) continue;
    const nearby = distance(unit, mine);
    if (nearby >= gap) continue;
    best = mine;
    gap = nearby;
  }
  if (best) reserved.add(best);
  return best;
}

function addNpc(sim, side, role, cls, label, kind, position, buffs) {
  const unit = sim.add(side, role, 'steady', buffs, cls);
  unit.npc = kind;
  unit.npcName = label;
  unit.x = unit.wx = position.x;
  unit.y = unit.wy = position.y;
  Object.assign(unit, sim.mapPosition(position));
  return unit;
}

function retireNpc(unit) {
  unit.dead = true;
  unit.deadT = 1;
  unit.hp = 0;
  unit.respawnAt = Infinity;
  unit.tgt = null;
}

function launchGroundSupport(sim, side) {
  const fort = forts[side];
  for (const [i, [role, cls, label]] of supportRoster.entries()) {
    const position = { x: fort.spawn.x + (i - 1) * 14, y: fort.spawn.y };
    const unit = addNpc(sim, side, role, cls, label, 'support', position, { hp: 1.28, atk: 1.12 });
    unit.departAt = sim.t + Frostpass.supportDuration;
    unit.frostSlot = i;
  }
  record(sim, nameOf(side) + '派出前线支援队');
}

function updateSupport(sim) {
  if (sim.units.some(unit => unit.npc === 'support' && unit.dead && unit.deadT > 0.9)) {
    sim.units = sim.units.filter(unit => unit.npc !== 'support' || !unit.dead || unit.deadT <= 0.9);
  }
  for (const unit of sim.units) {
    if (unit.npc === 'support' && !unit.dead && sim.t >= unit.departAt) {
      retireNpc(unit);
    }
  }
  for (const side of Frostpass.sides) {
    if (sim.readiness[side] < Frostpass.supportCost) continue;
    const next = sim.isClassic ? sim.nextSupport[side] : 'ground';
    const active = next === 'air'
      ? sim.reconFlights.some(flight => flight.side === side && flight.endAt > sim.t)
      : sim.units.some(unit => unit.npc === 'support' && unit.side === side && !unit.dead);
    if (active) continue;
    sim.readiness[side] -= Frostpass.supportCost;
    if (next === 'air') {
      startRecon(sim, side, reconWaypoint);
      record(sim, nameOf(side) + '派出空中侦察');
    } else {
      launchGroundSupport(sim, side);
    }
    if (sim.isClassic) {
      sim.supportLaunches[side][next]++;
      sim.nextSupport[side] = next === 'air' ? 'ground' : 'air';
    }
    sim.allocTimer = 0;
  }
}

function order(label, point) {
  return { label, point };
}

function minePatrolOrder(sim, unit, mine) {
  let patrol = unit.frostMinePatrol;
  if (patrol?.mineId !== mine.id) {
    patrol = unit.frostMinePatrol = { mineId: mine.id, outside: false, waitUntil: null };
  }
  const { chamber, portal } = mineInteriors[mine.id];
  const destination = patrol.outside ? portal.a : chamber;
  if (sameLevel(unit, destination) && distance(unit, destination) < 9) {
    patrol.waitUntil ??= sim.t + (patrol.outside ? 6 : 10);
    if (sim.t >= patrol.waitUntil) {
      patrol.outside = !patrol.outside;
      patrol.waitUntil = null;
    }
  } else {
    patrol.waitUntil = null;
  }
  return order('巡查 · ' + mine.name, patrol.outside ? portal.a : chamber);
}

function enemyPressure(node, side) {
  return node.pressure[other(side)] - (node.pressure[side] || 0)
    + (node.burningBy === other(side) ? 12 : 0);
}

function teamOrders(sim, side) {
  const opponent = other(side);
  const fort = forts[side], targetFort = forts[opponent];
  const ownGraves = sim.graveyards.filter(node => node.owner === side);
  const ownTowers = sim.towers.filter(node => node.owner === side && !node.destroyed);
  const breach = sim.fortGates[opponent];
  const nearerHome = (a, b) => approachDistances[side].get(a.id) - approachDistances[side].get(b.id);
  const targets = sim.towers.filter(node => node.owner === opponent && !node.destroyed
    && (!node.supplyTower || (breach && !sim.isClassic)))
    .sort(nearerHome);
  const defend = [...ownTowers, ...ownGraves]
    .filter(node => node.burningBy || node.capturing === opponent || enemyPressure(node, side) >= 2)
    .sort((a, b) => enemyPressure(b, side) - enemyPressure(a, side))[0];
  const front = ownGraves.filter(node => node.frontline && !node.contested && !node.capturing)
    .sort((a, b) => distance(targetFort.rally, a) - distance(targetFort.rally, b))[0];
  const enemyGraves = sim.graveyards.filter(node => node.owner !== side)
    .sort(nearerHome);
  const centralCamp = enemyGraves.find(node => node.id === 'bridge-camp');
  const localMine = sim.mines.find(node => node.homeSide === side);
  const mine = sim.mines.filter(node => node.owner !== side).sort(nearerHome)[0];
  const logistics = sim.wagons.slice().sort((a, b) => Number(b.side === side) - Number(a.side === side))
    .map(wagon => order(wagon.side === side ? '护送 · 矿车' : '截击 · 矿车', wagon));
  const entry = breach
    ? { ...order('突入 · ' + targetFort.name, targetFort.commander), siegeFort: targetFort }
    : order('进攻 · ' + targetFort.name, targetFort.rally);
  const attack = target => target ? order('进攻 · ' + target.name, target) : entry;
  const siege = target => target?.burningBy === side ? order('驻守 · ' + target.name, target) : attack(target);
  const advance = sim.captains[opponent].dead ? siege(targets[1]) : attack(captainPosts[opponent]);
  const aid = breach ? entry : attack(targets[0] || enemyGraves[0]);
  const armory = sim.armory?.open ? attack(sim.armory) : null;
  const mineOrder = !sim.isClassic && localMine.owner === side ? order('驻守 · ' + localMine.name, localMine)
    : mine ? attack(mine) : armory || aid;
  const reserve = breach && targets.length && !armory ? attack(enemyGraves[0] || targets[0]) : null;
  return {
    groups: [
      defend ? order('驻守 · ' + defend.name, defend)
        : sim.fortGates[side] ? order('死守 · ' + fort.name, { ...fort.commander, radius: 24 })
          : front ? order('驻守 · ' + front.name, front) : order('死守 · ' + fort.name, fort.rally),
      siege(targets[0]), breach ? entry : advance,
      logistics[0] || mineOrder,
      armory || (enemyGraves.length && !breach ? attack(centralCamp || enemyGraves[0]) : aid),
    ],
    split: logistics[1], reserve, support: breach ? entry : siege(targets[1] || targets[0]),
  };
}

function formation(point, slot) {
  if (!point.radius) return point;
  const angle = slot * 2.39996;
  const radius = 10 + slot % 4 * 5;
  return { x: point.x + Math.cos(angle) * radius, y: point.y + Math.sin(angle) * radius, floor: point.floor };
}

function actGuard(sim, unit, dt) {
  const post = unit.guardPost;
  const target = pickEnemy(sim, unit, post.range, post);
  unit.tgt = target;
  if (target && distance(unit, target) <= unit.range) {
    unit.state = 'fight';
    if (unit.cd > 0) return;
    unit.face = target.x >= unit.x ? 1 : -1;
    if (unit.role === 'ranged') sim.shoot(unit, target);
    else sim.melee(unit, target);
    return;
  }
  const destination = target && contains(unit.guardRoom, target, 2) ? target : post;
  unit.state = distance(unit, destination) <= 1 ? 'hold' : 'move';
  sim.goTo(unit, destination, dt);
}

function pickEnemy(sim, unit, sightRange, defensePoint, assaultHall) {
  const taunter = sim.canControl(unit) && unit.tauntT > sim.t ? sim.unitById(unit.tauntBy) : null;
  if (taunter && !taunter.dead && (!assaultHall || contains(assaultHall, taunter, 2))
      && distance(taunter, unit) <= sightRange && sim.canHit(unit, taunter)) return taunter;
  let best = null, bestScore = Infinity;
  for (const target of sim.units) {
    if (target.side === unit.side || target.dead || (assaultHall && !contains(assaultHall, target, 2))) continue;
    const gap = distance(target, unit);
    if (gap > sightRange || (defensePoint && distance(defensePoint, target) > sightRange)
        || sim.isHidden(target, unit)) continue;
    const score = gap - (target.capNode ? 35 : 0) - (target.npc === 'commander' ? (assaultHall ? 48 : 24) : 0)
      - (target.hp < target.maxHp * 0.3 ? 17 : 0);
    if (score < bestScore && sim.canHit(unit, target)) {
      best = target;
      bestScore = score;
    }
  }
  return best;
}

export function createFrostpassRules(profile = 'standard') {
  const isClassic = profile === 'classic';
  return {
    battlefield: 'frostpass',
    field: frostpassBounds,
    isClassic,
    defaultTarget: Frostpass.reinforcements,
    defaultTime: isClassic ? Infinity : Frostpass.time,
    defaultRespawn: Frostpass.respawn,
    firstRespawn: Frostpass.respawn,
    startingTask: null,
    groundAt,
    elevationAt,
    mapPosition(point) { return { floor: point.floor || null, ramp: point.ramp || null }; },

    startingScore() { return isClassic ? 0 : Frostpass.reinforcements; },
    home(side) { return forts[side].spawn; },
    spawnPoint(unit) {
      const home = this.home(unit.side);
      if (!unit.dead) return home;
      const location = { x: unit.deathX, y: unit.deathY };
      let nearest = home, best = distance(home, location);
      for (const node of this.graveyards) {
        if (node.owner !== unit.side || node.contested || node.capturing) continue;
        const gap = distance(location, node);
        if (gap < best) { nearest = node; best = gap; }
      }
      return nearest === home ? home : { ...nearest, spread: 15 };
    },

    resetObjectives() {
      this.score.e = this.score.p;
      this.nodes = objectives.filter(node => !isClassic || node.kind !== 'armory').map(node => ({
        ...node, capturing: null, channeler: null, progress: 0, contested: false, destroyed: false,
        pressure: { p: 0, e: 0 }, burningBy: null, burningUntil: 0,
      }));
      this.towers = this.nodes.filter(node => node.kind === 'tower');
      this.graveyards = this.nodes.filter(node => node.kind === 'graveyard');
      this.mines = this.nodes.filter(node => node.kind === 'mine');
      this.armory = this.nodes.find(node => node.kind === 'armory') ?? null;
      if (this.armory) Object.assign(this.armory, { open: false, opensAt: Frostpass.armoryInterval, closesAt: 0 });
      if (isClassic) {
        for (const mine of this.mines) Object.assign(mine, { stock: 0, dispatchAt: Infinity });
        this.nextSupport = { p: 'ground', e: 'ground' };
        this.supportLaunches = { p: { ground: 0, air: 0 }, e: { ground: 0, air: 0 } };
      } else {
        for (const mine of this.mines) Object.assign(mine, {
          owner: mine.homeSide, dispatchAt: Frostpass.wagonInterval, reinforceAt: Frostpass.mineReinforcementInterval,
        });
      }
      this.fortGates = { p: false, e: false };
      this.fortVersion = 0;
      this.commanders = {};
      this.captains = {};
      this.guards = {};
      this.wagons = [];
      this.wagonId = 1;
      this.salvage = [];
      this.salvageId = 1;
      this.salvageDelivered = { p: 0, e: 0 };
      this.salvageReserve = { p: 0, e: 0 };
      this.reconFlights = [];
      this.frostEvents = [];
      this.readiness = { p: 0, e: 0 };
    },

    populateObjectives() {
      for (const side of Frostpass.sides) {
        const commander = addNpc(this, side, 'melee', 'pwar', commanderNames[side], 'commander',
          forts[side].commander, { hp: 12, atk: 1.95 });
        commander.pDr = Frostpass.towerProtection * 2;
        commander.healTaken = -0.85;
        this.commanders[side] = commander;
        const post = captainPosts[side];
        const captain = addNpc(this, side, 'ranged', 'markhunter', post.name, 'captain',
          post, { hp: 4.2, atk: 1.28 });
        Object.assign(captain, { guardPost: post, guardRoom: post.bounds });
        this.captains[side] = captain;
        this.guards[side] = forts[side].guardPosts.map((post, i) => {
          const [role, cls] = guardRoster[i];
          const guard = addNpc(this, side, role, cls, post.name, 'guard', post, { hp: 1.85, atk: 1.15 });
          guard.guardPost = post;
          guard.guardRoom = post.hall ? forts[side].hall : forts[side].bounds;
          guard.garrison = forts[side].name;
          return guard;
        });
        if (isClassic) {
          const towers = this.towers.filter(tower => tower.owner === side && !tower.supplyTower);
          for (const [i, tower] of towers.entries()) tower.guard = this.guards[side][i];
        }
      }
      for (const tower of this.towers) {
        const { bounds, sentry } = towerBuildings[tower.id];
        tower.sentry = addNpc(this, tower.owner, 'melee', 'pwar', '巡塔卫士', 'guard',
          sentry, { hp: 1.45, atk: 1.08 });
        Object.assign(tower.sentry, { guardPost: sentry, guardRoom: bounds, garrison: tower.name });
      }
    },

    onSpawn(unit, point) {
      unit.floor = point.floor || null;
      unit.ramp = unit.transit = null;
      if (!canWalk(point, unit, this.fortGates)) {
        unit.x = point.x;
        unit.y = point.y;
      }
      unit.face = unit.side === 'p' ? 1 : -1;
      unit.frostRoute = null;
      unit.frostOrder = null;
      unit.frostMinePatrol = null;
      unit.salvageCargo = null;
    },

    onDeath(unit, killer) {
      if (unit.dead) return;
      dropSalvage(this, unit, killer);
      if (unit.npc === 'commander') {
        record(this, unit.npcName + '阵亡');
      } else if (unit.npc === 'captain') {
        if (!isClassic) {
          const loss = Math.min(this.score[unit.side], Frostpass.captainLoss);
          this.score[unit.side] -= loss;
          record(this, unit.npcName + '阵亡，' + nameOf(unit.side) + '损失 ' + loss + ' 援军');
        } else {
          record(this, unit.npcName + '阵亡');
        }
        this.allocTimer = 0;
      } else if (unit.npc === 'guard') {
        record(this, killer?.side === other(unit.side)
          ? nameOf(killer.side) + '击败' + unit.garrison + '的' + unit.npcName : unit.garrison + '的' + unit.npcName + '阵亡');
      } else if (!unit.npc && !isClassic) {
        this.score[unit.side] = Math.max(0, this.score[unit.side] - 1);
      }
    },

    respawnAtFor(unit) { return unit.npc ? Infinity : this.nextRespawn; },
    canControl(unit) { return unit.npc !== 'commander'; },
    carriesObjective(unit) { return !!unit.salvageCargo; },

    interruptObjective(unit, byHit) {
      if (!unit.capNode) return;
      const node = unit.capNode;
      clearCapture(node, this.t + (byHit ? 1.2 : 0.4));
      if (byHit) this.fx.push({ kind: 'break', x: node.x, y: node.y, ...this.mapPosition(node), t: 0 });
    },

    afterProjectiles(dt) {
      if (!isClassic) updateArmory(this);
      for (const node of this.nodes) updateCapture(this, node, dt);
      for (const tower of this.towers) updateTower(this, tower);
      if (isClassic) updateMineStock(this);
      else {
        updateMineReinforcements(this);
        updateWagons(this, dt);
      }
      updateSalvage(this);
      updateSupport(this);
      updateRecon(this);
    },

    checkEnd() {
      if (this.over) return;
      const p = this.commanders.p.dead, e = this.commanders.e.dead;
      if (isClassic && !p && !e) return;
      const pEmpty = this.score.p <= 0, eEmpty = this.score.e <= 0;
      if (p || e) {
        this.reason = 'commander';
        this.winner = p && e ? 'draw' : p ? 'e' : 'p';
      } else if (pEmpty || eEmpty) {
        this.reason = 'reinforcements';
        this.winner = pEmpty && eEmpty ? 'draw' : pEmpty ? 'e' : 'p';
      } else if (this.t >= this.timeLimit) {
        this.reason = 'time';
        this.winner = this.score.p === this.score.e ? 'draw' : this.score.p > this.score.e ? 'p' : 'e';
      }
      this.over = !!this.winner;
    },

    canMountAt(unit) { return !unit.floor && !unit.ramp; },
    sight(x, y, height, tx, ty, targetHeight) { return sight(x, y, height, tx, ty, targetHeight, this.fortGates); },
    canAffect(a, b) {
      return sameLevel(a, b) && combatSight(a, b, elevationAt(a.x, a.y, a) + 12,
        elevationAt(b.x, b.y, b) + 12, this.fortGates);
    },
    canHit(a, b) {
      if (!sameLevel(a, b)) return false;
      const from = elevationAt(a.x, a.y, a), to = elevationAt(b.x, b.y, b);
      if (a.role && a.role !== 'ranged' && Math.abs(from - to) > 14) return false;
      return combatSight(a, b, from + 12, to + 12, this.fortGates);
    },
    projectileSight(shot, target) {
      return combatSight({ ...shot.origin, x: shot.originX, y: shot.originY }, target, shot.originHeight,
        elevationAt(target.x, target.y, target) + 12, this.fortGates);
    },
    distanceBetween(a, b) {
      if (!sameLevel(a, b)) return Infinity;
      const gap = distance(a, b);
      return gap <= 260 && !this.canAffect(a, b) ? Infinity : gap;
    },

    allocate() {
      const findSalvage = !this.armory?.open;
      for (const side of Frostpass.sides) {
        const { groups, split, reserve, support } = teamOrders(this, side);
        const homeMine = this.mines.find(mine => mine.homeSide === side);
        const reserved = new Set();
        let i = 0;
        for (const unit of this.units) {
          if (unit.side !== side) continue;
          if (unit.npc === 'support') {
            unit.frostOrder = support;
            continue;
          }
          if (unit.npc) continue;
          unit.frostSlot = i % 8;
          const group = Math.min(Math.floor(i / 8), groups.length - 1);
          unit.frostOrder = group === 3 && unit.frostSlot >= 4 && split ? split : groups[group];
          if (group === 4 && unit.frostSlot < 5 && reserve) unit.frostOrder = reserve;
          if (group === 3 && unit.frostSlot === 3) {
            const disputed = this.mines.find(mine => mine.contested &&
              (unit.floor === mineInteriors[mine.id].floor || distance(unit, mine) <= mine.radius + 240));
            unit.frostOrder = minePatrolOrder(this, unit, disputed || homeMine);
          }
          const courier = (group === 3 && unit.frostSlot < (isClassic ? 4 : 2))
            || (!isClassic && group === 4 && unit.frostSlot >= 6);
          if (findSalvage && courier && !unit.dead && !unit.salvageCargo) {
            const mine = isClassic && unit.frostSlot < 2 ? mineStockFor(this, unit, reserved) : null;
            if (mine) {
              unit.frostOrder = { ...order('拾取 · 矿料', mine), mine };
            } else {
              const salvage = salvageFor(this, unit, reserved);
              if (salvage) {
                const material = salvage.kind === 'ore' ? '矿料' : '军资';
                unit.frostOrder = { ...order('拾取 · ' + material, salvage), salvage };
              }
            }
          }
          i++;
        }
      }
    },

    objectiveTaskText(unit) {
      if (unit.capNode) return '开旗 · ' + unit.capNode.name + ' ' + Math.floor(unit.capT / unit.capNeed * 100) + '%';
      if (unit.salvageCargo) return '回运 · ' + (unit.salvageCargo.kind === 'ore' ? '矿料' : '军资');
      if (unit.tgt && !unit.tgt.dead) return '交战';
      return unit.frostOrder?.label || '就位';
    },

    act(unit, dt) {
      if (unit.transit) return this.goTo(unit, unit.transit, dt);
      if (unit.npc === 'guard' || unit.npc === 'captain') return actGuard(this, unit, dt);
      if (unit.npc === 'commander') {
        const target = pickEnemy(this, unit, unit.range, forts[unit.side].commander);
        unit.tgt = target;
        unit.state = target ? 'fight' : 'hold';
        if (target && unit.cd <= 0) this.melee(unit, target);
        return;
      }
      if (unit.capNode) {
        unit.tgt = null;
        unit.state = 'capture';
        return;
      }

      const job = unit.salvageCargo ? order('回运 · 军资', forts[unit.side].supply) : unit.frostOrder;
      const goal = job?.point || this.home(unit.side);
      const gap = distance(unit, goal);
      const assaultHall = job?.siegeFort?.hall;
      const entering = (assaultHall && !contains(assaultHall, unit, 2))
        || ((goal.kind === 'tower' || isMineFloor(goal.floor) || isMineFloor(unit.floor)) && !sameLevel(unit, goal));
      if (entering || (isClassic && unit.salvageCargo)) {
        unit.tgt = null;
        if (unit.cd <= 0 && unit.hp < unit.maxHp * 0.38) {
          const threat = this.foeNearby(unit, unit.range + 20);
          if (threat && this.trySurvival(unit, threat, distance(unit, threat))) return;
        }
        unit.state = 'move';
        if (gap > 0.65 && this.prepareMount(unit, gap)) return;
        this.goTo(unit, goal, dt);
        return;
      }
      const onDefense = job?.label.startsWith('驻守') || job?.label.startsWith('死守');
      const reach = gap > 225 ? unit.range + 18 : unit.range + 54;
      const target = pickEnemy(this, unit, reach, onDefense && gap < 195 ? goal : null, assaultHall);
      unit.tgt = target;
      if (target) this.dismount(unit);
      if (unit.cd <= 0) {
        if (target && this.trySurvival(unit, target, distance(unit, target))) return;
        if (this.castHeal(unit)) return;
      }
      if (target) return this.fightUnit(unit, target, dt);
      const spot = formation(goal, unit.frostSlot || 0);
      const destination = goal.floor && !canWalk(goal, spot, this.fortGates) ? goal : spot;
      const remaining = distance(unit, destination);
      unit.state = sameLevel(unit, destination) && remaining <= 1 ? 'hold' : 'move';
      if (unit.state === 'move' && this.prepareMount(unit, remaining)) return;
      this.goTo(unit, destination, dt);
    },

    chase(unit, target, gap, dt) { this.goTo(unit, target, dt); },
    moveTo(unit, x, y, dt, multiplier, noNav, goal) {
      this.goTo(unit, goal || { x, y, floor: unit.floor }, dt, multiplier);
    },

    moveControlled(unit, dx, dy, dt) {
      this.walkControlledLayer(unit, dx, dy, dt, controlLinks,
        (from, to) => canWalk(from, to, this.fortGates), to => to);
    },

    controlObjective(unit) {
      if (!unit.capNode) return false;
      unit.state = 'capture';
      return true;
    },

    moveAway(unit, dx, dy, dt, kite) {
      const length = Math.hypot(dx, dy) || 1;
      const hall = unit.frostOrder?.siegeFort?.hall;
      for (const turn of [0, 0.8, -0.8, 1.5, -1.5]) {
        const x = unit.x + (-dx * Math.cos(turn) + dy * Math.sin(turn)) * 34 / length;
        const y = unit.y + (-dy * Math.cos(turn) - dx * Math.sin(turn)) * 34 / length;
        const point = { x: clamp(x, 26, frostpassBounds.w - 26), y: clamp(y, 84, frostpassBounds.h - 84), floor: unit.floor };
        if (hall && contains(hall, unit, 2) && !contains(hall, point, 2)) continue;
        if (!canWalk(unit, point, this.fortGates)) continue;
        this.advance(unit, point, dt, 0.8 + 0.18 * kite);
        unit.face = dx >= 0 ? 1 : -1;
        return;
      }
    },

    goTo(unit, goal, dt, multiplier = 1) {
      if (this.t < (unit.rootT || 0)) return;
      if (unit.transit) return this.advance(unit, unit.transit, dt, multiplier);
      if (goal.ramp) {
        const transition = transitions[goal.ramp];
        goal = unit.floor === transition.b.floor ? transition.b : transition.a;
      }
      if (sameLevel(unit, goal) && distance(unit, goal) <= 0.65) return;
      let route = unit.frostRoute;
      if (!route || route.version !== this.fortVersion
          || (goal.floor || null) !== route.floor
          || (this.t >= route.retryAt && (distance(route.goal, goal) > 25 || !route.points[route.next]))) {
        route = {
          version: this.fortVersion, goal: { x: goal.x, y: goal.y }, floor: goal.floor || null, next: 0,
          retryAt: this.t + 0.46 + (unit.id % 13) * 0.024,
          points: routeBetween(unit, goal, this.fortGates),
        };
        unit.frostRoute = route;
      }
      while (route.points[route.next] && sameLevel(unit, route.points[route.next])
          && distance(unit, route.points[route.next]) <= 0.65) route.next++;
      const next = route.points[route.next];
      if (!next) return;
      if (!sameLevel(unit, next)) {
        const transition = transitionBetween(unit, next);
        if (!transition) {
          unit.frostRoute = null;
          return;
        }
        const from = unit.floor ? transition.b : transition.a;
        unit.x = from.x;
        unit.y = from.y;
        this.dismount(unit);
        unit.ramp = transition.id;
        unit.transit = next;
      }
      this.advance(unit, next, dt, multiplier);
    },

    advance(unit, goal, dt, multiplier) {
      if (unit.npc === 'commander') return;
      const dx = goal.x - unit.x, dy = goal.y - unit.y;
      const length = Math.hypot(dx, dy);
      const onStairs = unit.transit === goal;
      if (onStairs && length < 0.01) {
        unit.floor = goal.floor || null;
        unit.ramp = unit.transit = null;
      }
      if (length < 0.01 || dt <= 0) return;
      const speed = this.movementSpeed(unit, unit.speed || 84) * multiplier;
      const fraction = Math.min(1, speed * dt / length);
      const next = { x: unit.x + dx * fraction, y: unit.y + dy * fraction, floor: unit.floor };
      if (!onStairs && !canWalk(unit, next, this.fortGates)) {
        if (unit.frostRoute) unit.frostRoute.points.length = 0;
        return;
      }
      unit.x = next.x;
      unit.y = next.y;
      if (onStairs && fraction === 1) {
        unit.floor = goal.floor || null;
        unit.ramp = unit.transit = null;
      }
      unit.face = dx >= 0 ? 1 : -1;
      unit.tryMove = unit.moving = true;
      unit.walk = (unit.walk || 0) + dt * speed / 24;
    },

    displace(unit, x, y) {
      if (unit.npc === 'commander') return;
      if (unit.ramp) {
        const transition = transitions[unit.ramp];
        const { a, b } = transition;
        const t = transitionFraction(transition, { x, y });
        unit.x = a.x + (b.x - a.x) * t;
        unit.y = a.y + (b.y - a.y) * t;
        return;
      }
      const dx = x - unit.x, dy = y - unit.y;
      const steps = Math.ceil(Math.hypot(dx, dy) / 5);
      const origin = { x: unit.x, y: unit.y };
      for (let i = 1; i <= steps; i++) {
        const next = { x: origin.x + dx * i / steps, y: origin.y + dy * i / steps, floor: unit.floor };
        if (unit.guardRoom && !contains(unit.guardRoom, next, 2)) break;
        if (!canWalk(unit, next, this.fortGates)) break;
        unit.x = next.x;
        unit.y = next.y;
      }
      unit.frostRoute = null;
    },

    petSpawnPoint(unit) {
      const landing = nearestPlatform(unit);
      const state = this.mapPosition(landing);
      const spot = { x: landing.x + (unit.side === 'p' ? -18 : 18), y: landing.y + 10, ...state };
      return canWalk(landing, spot, this.fortGates) ? spot : { x: landing.x, y: landing.y, ...state };
    },

    movePet(pet, anchor, x, y, dt) {
      const step = { x, y, floor: pet.floor };
      if (sameLevel(pet, anchor) && canWalk(pet, step, this.fortGates)) {
        pet.x = x;
        pet.y = y;
      } else {
        this.goTo(pet, anchor, dt, 260 / 84);
      }
    },
  };
}
