/* 峡谷夺旗地图与目标逻辑。战斗、技能和复活仍由 Sim 结算。 */
const Canyon = {
  time: 300,
  target: 3,
  size: CANYON_SQUAD_SIZE,
  pickupRadius: 26,
  returnTime: 15,
  sides: ['p', 'e'],
  teamNames: { p: '联盟', e: '部落' },
  orderNames: {
    guard: '守旗', intercept: '中场拦截', attack: '进攻夺旗', escort: '护送旗手',
    pursue: '追击旗手', recover: '回收己旗', return: '扛旗回营', wait: '持旗待交',
  },
  bases: {
    p: { x: 180, y: 570, r: 38 },
    e: { x: 1340, y: 570, r: 38 },
  },
  spawns: {
    p: { x: 94, y: 570 },
    e: { x: 1426, y: 570 },
  },
  lanes: [570, 275, 865],
  crossings: [305, 760, 1215],
  ridges: [
    { x: 510, y: 424 }, { x: 1010, y: 424 },
    { x: 510, y: 716 }, { x: 1010, y: 716 },
  ],

  elevation(x, y) {
    let height = 0;
    for (const ridge of this.ridges) {
      const dx = (x - ridge.x) / 178, dy = (y - ridge.y) / 105;
      const profile = 1 - dx * dx - dy * dy;
      if (profile > 0) height = Math.max(height, 91 * smoothElevation(profile));
    }
    return height;
  },

  other(side) {
    return side === 'p' ? 'e' : 'p';
  },

  createFlags() {
    return Object.fromEntries(this.sides.map(side => [
      side, { side, status: 'home', carrier: null, returnAt: 0, ...this.bases[side] },
    ]));
  },

  usable(sim, unit) {
    return !unit.dead && sim.t >= (unit.immuneT || 0) && sim.t >= (unit.feignT || 0);
  },

  log(sim, text) {
    sim.pushEvent(text);
    sim.flagEvents.push({ t: sim.t, text });
    if (sim.flagEvents.length > 30) sim.flagEvents.shift();
  },

  sendHome(flag) {
    const base = this.bases[flag.side];
    flag.status = 'home';
    flag.x = base.x;
    flag.y = base.y;
    flag.carrier = null;
    flag.returnAt = 0;
  },

  drop(sim, unit) {
    const flag = sim.flags[this.other(unit.side)];
    if (flag.carrier !== unit) return;
    flag.status = 'dropped';
    flag.x = clamp(unit.x, 26, FIELD.w - 26);
    flag.y = clamp(unit.y, 26, FIELD.h - 26);
    flag.carrier = null;
    flag.returnAt = sim.t + this.returnTime;
    this.log(sim, this.teamNames[flag.side] + '旗帜掉落');
  },

  nearest(sim, flag, side) {
    let best = null, nearest = this.pickupRadius;
    for (const unit of sim.units) {
      if (unit.side !== side || !this.usable(sim, unit)
          || sim.t < unit.ccT || sim.t < (unit.blindT || 0)
          || sim.t < unit.dissolveT) continue;
      const distance = dist(unit.x, unit.y, flag.x, flag.y);
      if (distance > nearest || (distance === nearest && best && unit.id > best.id)) continue;
      best = unit;
      nearest = distance;
    }
    return best;
  },

  updateFlags(sim) {
    for (const side of this.sides) {
      const flag = sim.flags[side];
      if (flag.carrier && !this.usable(sim, flag.carrier)) this.drop(sim, flag.carrier);
    }
    // 原属方和接力者同帧到达掉旗时，原属方优先。
    for (const side of this.sides) {
      const flag = sim.flags[side];
      if (flag.status !== 'dropped') continue;
      const expired = sim.t >= flag.returnAt;
      const defender = this.nearest(sim, flag, side);
      if (!expired && !defender) continue;
      this.sendHome(flag);
      this.log(sim, this.teamNames[side] + '旗帜' + (expired ? '自动归位' : '已归还'));
    }

    // 用拾取前的旗座状态判定交旗，双方同帧抵达敌营时也能同时拾旗。
    let captured = null;
    for (const side of this.sides) {
      const flag = sim.flags[side];
      const unit = flag.carrier;
      const home = sim.flags[this.other(side)];
      if (!unit || home.status !== 'home' || dist(unit.x, unit.y, home.x, home.y) > home.r) continue;
      this.sendHome(flag);
      captured = flag;
      sim.score[unit.side]++;
      this.log(sim, this.teamNames[unit.side] + '夺旗得分 · ' + sim.score.p + ':' + sim.score.e);
      if (sim.score[unit.side] >= sim.scoreTarget) return;
    }

    for (const side of this.sides) {
      const flag = sim.flags[side];
      if (flag.carrier || flag === captured) continue;
      const unit = this.nearest(sim, flag, this.other(side));
      if (!unit) continue;
      const action = flag.status === 'dropped' ? '接力拾起' : '夺走';
      sim.breakStealth(unit, 'flag');
      unit.foodT = 0;
      unit.canyonReturnLane = this.safeLane(sim, unit);
      unit.canyonJourney = null;
      flag.status = 'carried';
      flag.pickedAt = sim.t;
      flag.carrier = unit;
      flag.returnAt = 0;
      this.log(sim, this.teamNames[unit.side] + action + this.teamNames[side] + '旗帜');
    }
  },

  // 旗营前和峡谷中段是三条路的连接口。路线点按行进方向排列。
  path(side, towardHome, lane) {
    const y = this.lanes[lane];
    const westbound = (side === 'p') === towardHome;
    const xs = westbound ? this.crossings.slice().reverse() : this.crossings;
    const home = this.bases[towardHome ? side : this.other(side)];
    return [...xs.map(x => ({ x, y })), home];
  },

  remainingPath(unit, towardHome, lane) {
    const path = this.path(unit.side, towardHome, lane);
    const westbound = (unit.side === 'p') === towardHome;
    const direction = westbound ? -1 : 1;
    // 在附近的连接口换道时，先对齐路线再朝前走。
    const crossing = path.slice(0, -1).reduce((near, p) =>
      Math.abs(unit.x - p.x) < Math.abs(unit.x - near.x) ? p : near);
    return path.filter((point, i) => i === path.length - 1
      || (Math.abs(unit.y - point.y) > 36 && point === crossing && Math.abs(unit.x - point.x) < 64)
      || (point.x - unit.x) * direction > 8);
  },

  routePoint(unit, towardHome, lane) {
    let journey = unit.canyonJourney;
    if (!journey || journey.towardHome !== towardHome || journey.lane !== lane) {
      journey = { towardHome, lane, points: this.remainingPath(unit, towardHome, lane), next: 0 };
      unit.canyonJourney = journey;
    }
    const { points } = journey;
    const point = points[journey.next];
    if (journey.next < points.length - 1 && dist(unit.x, unit.y, point.x, point.y) < 14) {
      journey.next++;
    }
    return points[journey.next];
  },

  safeLane(sim, carrier) {
    let best = 0, bestCost = Infinity;
    for (let lane = 0; lane < this.lanes.length; lane++) {
      const points = [carrier, ...this.remainingPath(carrier, true, lane)];
      let cost = 0;
      for (let i = 1; i < points.length; i++) {
        cost += dist(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
      }
      for (const enemy of sim.units) {
        if (enemy.dead || enemy.stealth || enemy.side === carrier.side) continue;
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1], b = points[i];
          const distance = segDistTo(enemy.x, enemy.y, a.x, a.y, b.x, b.y);
          if (distance >= 135) continue;
          cost += 235 * (1 - distance / 135);
          break;
        }
      }
      if (cost >= bestCost) continue;
      best = lane;
      bestCost = cost;
    }
    return best;
  },

  allocate(sim) {
    for (const side of this.sides) {
      const team = sim.units.filter(u => u.side === side);
      if (team.every(u => u.canyonRole)) continue;
      const bySpeed = team.slice().sort((a, b) => b.speed - a.speed || a.id - b.id);
      const attackers = bySpeed.slice(0, 3);
      const support = bySpeed.slice(3).find(u => sim.isHealer(u));
      if (support) attackers.push(support);
      for (const unit of bySpeed) {
        if (attackers.length === 5) break;
        if (!attackers.includes(unit)) attackers.push(unit);
      }
      const defenders = team.filter(u => !attackers.includes(u))
        .sort((a, b) => b.maxHp - a.maxHp || a.id - b.id);
      const lanes = [1, 2, 0, 1, 0];
      attackers.forEach((u, i) => {
        u.canyonRole = 'attack';
        u.canyonPriority = i;
        u.canyonLane = lanes[i];
      });
      defenders.forEach((u, i) => {
        u.canyonRole = i < 2 ? 'guard' : 'intercept';
        u.canyonLane = i < 2 ? i : i - 2;
      });
    }
  },

  order(sim, unit) {
    const side = unit.side;
    const home = sim.flags[side];
    const enemyFlag = sim.flags[this.other(side)];
    const direction = side === 'p' ? 1 : -1;
    const slot = unit.canyonLane || 0;
    if (enemyFlag.carrier === unit) {
      const wait = home.status !== 'home';
      const destination = wait ? { x: home.x - 30 * direction, y: home.y + 55 } : home;
      const near = dist(unit.x, unit.y, home.x, home.y) < 157;
      return {
        kind: wait && near ? 'wait' : 'return',
        point: near ? destination : this.routePoint(unit, true, unit.canyonReturnLane),
        rush: !wait || !near,
      };
    }

    if (unit.canyonRole === 'attack') {
      if (enemyFlag.carrier) {
        const carrier = enemyFlag.carrier;
        // 持旗者已安全回营仍无法交旗时，拆出先遣队取回己旗。
        const relief = unit.canyonPriority < 3 && home.status !== 'home'
          && sim.t >= enemyFlag.pickedAt + 20
          && dist(carrier.x, carrier.y, this.bases[side].x, this.bases[side].y) < 157;
        if (relief && home.status === 'dropped') return { kind: 'recover', point: home, rush: true };
        if (relief && home.carrier) {
          const acrossField = (home.carrier.x - unit.x) * direction > 400;
          const point = acrossField ? this.routePoint(unit, false, slot) : home.carrier;
          return { kind: 'pursue', point, rush: dist(unit.x, unit.y, home.carrier.x, home.carrier.y) > 190 };
        }
        unit.canyonJourney = null;
        const point = {
          x: carrier.x + (unit.canyonPriority % 2 ? 22 : -22) * direction,
          y: carrier.y + (unit.canyonPriority - 2) * 15,
        };
        return { kind: 'escort', point, rush: dist(unit.x, unit.y, point.x, point.y) > 126 };
      }
      const runner = !sim.units.some(u => !u.dead && u.side === side
        && u.canyonRole === 'attack' && u.canyonPriority < unit.canyonPriority);
      const point = enemyFlag.status === 'dropped' ? enemyFlag : this.routePoint(unit, false, slot);
      return { kind: 'attack', point, rush: runner };
    }

    if (unit.canyonRole !== 'guard') {
      if (home.carrier) return {
        kind: 'pursue', point: home.carrier,
        rush: dist(unit.x, unit.y, home.carrier.x, home.carrier.y) > 190,
      };
      if (home.status === 'dropped') return { kind: 'recover', point: home, rush: true };
      return { kind: 'intercept', point: { x: 760 - 102 * direction, y: this.lanes[slot] } };
    }
    if (home.status === 'dropped' && dist(unit.x, unit.y, home.x, home.y) < 260) {
      return { kind: 'recover', point: home, rush: true };
    }
    return { kind: 'guard', point: { x: home.x + 50 * direction, y: home.y + (slot ? 35 : -35) } };
  },

  pickEnemy(sim, unit, order) {
    if (sim.t < (unit.tauntT || 0)) {
      const target = sim.unitById(unit.tauntBy);
      if (target && !target.dead && dist(unit.x, unit.y, target.x, target.y) < 420) return target;
    }
    if (order.rush) return null;

    const carrier = sim.flags[unit.side].carrier;
    let best = null, bestScore = Infinity;
    for (const target of sim.units) {
      if (target.dead || target.side === unit.side || sim.t < (target.feignT || 0)) continue;
      const distance = dist(unit.x, unit.y, target.x, target.y);
      const priority = target === carrier;
      const reach = priority ? 200 : unit.range + 48;
      if (distance > reach || (order.kind === 'guard'
          && dist(order.point.x, order.point.y, target.x, target.y) > 160)) continue;
      if (sim.isHidden(target, unit) || !sim.canHit(unit, target)) continue;
      const score = distance - (priority ? 150 : 0) - (target.hp / target.maxHp < 0.4 ? 25 : 0);
      if (score >= bestScore) continue;
      best = target;
      bestScore = score;
    }
    return best;
  },
};
