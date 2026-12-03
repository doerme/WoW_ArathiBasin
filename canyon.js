/* 峡谷夺旗规则。旗帜、AI、路线和楼层状态属于当前对局。 */
import { headquarters, groundAt, elevationAt, sight, canMountAt, canWalk, onSameFloor,
  routes, midfield, findLink, routeBetween, segmentDistance, canyonBounds as FIELD } from './js/canyon-map.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const distance = (a, b) => dist(a.x, a.y, b.x, b.y);
const controlLinks = Object.values(headquarters).flatMap(camp => camp.links);
/* 自己是不是扛着敌旗（旗手身份判定，供「不主动接战」用） */
const enemyFlagOf = (sim, unit) => sim.flags[Canyon.other(unit.side)].carrier === unit;

const Canyon = {
  time: 300,
  target: 3,
  size: 10,
  pickupRadius: 26,
  returnTime: 15,
  sides: ['p', 'e'],
  teamNames: { p: '联盟', e: '部落' },
  orderNames: {
    guard: '守旗', intercept: '中场拦截', attack: '进攻夺旗', escort: '护送旗手',
    pursue: '追击旗手', recover: '回收己旗', return: '扛旗回营', wait: '持旗待交',
  },
  bases: { p: headquarters.p.flag, e: headquarters.e.flag },
  spawns: { p: headquarters.p.grave, e: headquarters.e.grave },
  lanes: midfield,
  elevation: groundAt,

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
    flag.floor = base.floor;
    flag.carrier = null;
    flag.returnAt = 0;
  },

  drop(sim, unit) {
    const flag = sim.flags[this.other(unit.side)];
    if (flag.carrier !== unit) return;
    flag.status = 'dropped';
    const landing = unit.ramp
      ? [unit.ramp.a, unit.ramp.b].reduce((a, b) => distance(unit, a) < distance(unit, b) ? a : b)
      : unit;
    flag.x = clamp(landing.x, 26, FIELD.w - 26);
    flag.y = clamp(landing.y, 26, FIELD.h - 26);
    flag.floor = landing.floor;
    flag.carrier = null;
    flag.returnAt = sim.t + this.returnTime;
    this.log(sim, this.teamNames[flag.side] + '旗帜掉落');
  },

  nearest(sim, flag, side) {
    let best = null, nearest = this.pickupRadius;
    for (const unit of sim.units) {
      if (unit.side !== side || !this.usable(sim, unit)
          || sim.t < unit.ccT || sim.t < (unit.blindT || 0)
          || sim.t < unit.dissolveT || !sim.canAffect(unit, flag)) continue;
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
      if (defender && !expired) sim.dismount(defender);
      this.sendHome(flag);
      this.log(sim, this.teamNames[side] + '旗帜' + (expired ? '自动归位' : '已归还'));
    }

    // 用拾取前的旗座状态判定交旗，双方同帧抵达敌营时也能同时拾旗。
    let captured = null;
    for (const side of this.sides) {
      const flag = sim.flags[side];
      const unit = flag.carrier;
      const home = sim.flags[this.other(side)];
      if (!unit || home.status !== 'home' || !sim.canAffect(unit, home)
          || dist(unit.x, unit.y, home.x, home.y) > home.r) continue;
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
      sim.dismount(unit);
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

  path(side, towardHome, lane) {
    const westbound = (side === 'p') === towardHome;
    return westbound ? routes[lane].slice().reverse() : routes[lane];
  },

  remainingPath(unit, towardHome, lane) {
    const path = this.path(unit.side, towardHome, lane);
    // 从当前楼层最接近的那段路线接入，经过楼梯的路线点不能仅按 x 跳过。
    let next = 1, best = Infinity;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (!onSameFloor(unit, a) || !onSameFloor(unit, b)) continue;
      const score = segmentDistance(unit, a, b);
      if (score >= best) continue;
      best = score;
      next = i;
    }
    return path.slice(next);
  },

  routePoint(unit, towardHome, lane) {
    let journey = unit.canyonJourney;
    if (!journey || journey.towardHome !== towardHome || journey.lane !== lane) {
      journey = { towardHome, lane, points: this.remainingPath(unit, towardHome, lane), next: 0 };
      unit.canyonJourney = journey;
    }
    const { points } = journey;
    while (journey.next < points.length - 1) {
      const point = points[journey.next];
      const next = points[journey.next + 1];
      if (!onSameFloor(unit, point) || distance(unit, point) > (findLink(point, next) ? 1 : 10)) break;
      journey.next++;
    }
    return points[journey.next];
  },

  remainingDistance(unit, goal) {
    let previous = goal;
    let remaining = distance(unit, goal);
    const journey = unit.canyonJourney;
    if (journey?.points[journey.next] !== goal) return remaining;
    for (let i = journey.next + 1; i < journey.points.length; i++) {
      const next = journey.points[i];
      remaining += distance(previous, next);
      previous = next;
    }
    return remaining;
  },

  safeLane(sim, carrier) {
    let best = 0, bestCost = Infinity;
    for (let lane = 0; lane < this.lanes.length; lane++) {
      const points = [carrier, ...this.remainingPath(carrier, true, lane)];
      let cost = 0;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        cost += Math.hypot(distance(a, b), (elevationAt(b.x, b.y, b) - elevationAt(a.x, a.y, a)) * 1.5);
      }
      for (const enemy of sim.units) {
        if (enemy.dead || enemy.stealth || enemy.side === carrier.side) continue;
        let nearest = 135;
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1], b = points[i];
          if (!onSameFloor(enemy, a) || !onSameFloor(enemy, b)) continue;
          nearest = Math.min(nearest, segmentDistance(enemy, a, b));
        }
        cost += 235 * (1 - nearest / 135);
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
      /* 专精分工优先于速度排序（战歌传统）：
         潜行职业（敏锐贼/猫德/浩劫）= 偷旗位，突击组前排；
         治疗 = 护旗保人（最多 1 名跟突击组，其余跟守备组）；
         其余按速度排：快的进突击组当护旗/拦截追兵，血厚的守家。 */
      const bySpeed = list => list.slice().sort((a, b) => b.speed - a.speed || a.id - b.id);
      const stealthers = bySpeed(team.filter(u => sim.stealthOf(u)));
      const healers = bySpeed(team.filter(u => sim.isHealer(u)));
      const others = bySpeed(team.filter(u => !stealthers.includes(u) && !healers.includes(u)));
      const attackers = stealthers.slice(0, 2);
      for (const unit of others) {
        if (attackers.length === 4) break;
        attackers.push(unit);
      }
      const support = healers.find(u => !attackers.includes(u));
      if (support) attackers.push(support);
      while (attackers.length < 5) {
        const next = others.find(u => !attackers.includes(u))
          || healers.find(u => !attackers.includes(u));
        if (!next) break;
        attackers.push(next);
      }
      const defenders = team.filter(u => !attackers.includes(u))
        .sort((a, b) => b.maxHp - a.maxHp || a.id - b.id);
      const camp = headquarters[side];
      const [ridgeLane, flankLane] = [camp.ridge, camp.flank]
        .map(branch => routes.findIndex(route => route.includes(branch[0])));
      const lanes = [ridgeLane, flankLane, 0, ridgeLane, 0];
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
    /* 优势判断：可用人数差 ≥2 才算明确的优/劣。
       劣势收缩防守（突击组压回中场，不强行进攻）；优势全军压上冲旗。 */
    const alive = s => sim.units.filter(u => !u.dead && u.side === s).length;
    const ours = alive(side), theirs = alive(this.other(side));
    const outnumbered = ours + 3 <= theirs;
    const advantage = theirs + 2 <= ours;
    if (enemyFlag.carrier === unit) {
      const base = this.bases[side];
      const wait = home.status !== 'home';
      const point = this.routePoint(unit, true, unit.canyonReturnLane);
      const inside = point === base && onSameFloor(unit, base) && distance(unit, base) < 77;
      const destination = wait && inside ? headquarters[side].holding : point;
      return { kind: wait && inside ? 'wait' : 'return', point: destination, rush: !wait || !inside };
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
          floor: carrier.floor,
        };
        return { kind: 'escort', point, rush: dist(unit.x, unit.y, point.x, point.y) > 126 };
      }
      const runner = !sim.units.some(u => !u.dead && u.side === side
        && u.canyonRole === 'attack' && u.canyonPriority < unit.canyonPriority);
      /* 劣势收缩：压后沿的突击成员改守中场；先锋（潜行偷旗位）仍伺机拿旗。
         优势压上：全军 rush 直奔敌旗。 */
      if (enemyFlag.status !== 'dropped' && enemyFlag.status !== 'carried'
          && outnumbered && unit.canyonPriority >= 1) {
        return { kind: 'intercept', point: { x: midfield[slot].x - 102 * direction, y: midfield[slot].y } };
      }
      const point = enemyFlag.status === 'dropped' ? enemyFlag : this.routePoint(unit, false, slot);
      return { kind: 'attack', point, rush: runner || advantage };
    }

    if (unit.canyonRole !== 'guard') {
      if (home.carrier) return {
        kind: 'pursue', point: home.carrier,
        rush: dist(unit.x, unit.y, home.carrier.x, home.carrier.y) > 190,
      };
      if (home.status === 'dropped') return { kind: 'recover', point: home, rush: true };
      return { kind: 'intercept', point: { x: midfield[slot].x - 102 * direction, y: midfield[slot].y } };
    }
    if (home.status === 'dropped' && dist(unit.x, unit.y, home.x, home.y) < 260) {
      return { kind: 'recover', point: home, rush: true };
    }
    const point = slot ? headquarters[side].lookouts[0] : headquarters[side].guard;
    return { kind: 'guard', point };
  },

  pickEnemy(sim, unit, order) {
    if (sim.t < (unit.tauntT || 0)) {
      const target = sim.unitById(unit.tauntBy);
      if (target && !target.dead && sim.canHit(unit, target) && dist(unit.x, unit.y, target.x, target.y) < 420) return target;
    }
    if (order.rush) return null;

    const carrier = sim.flags[unit.side].carrier;
    /* 旗手不主动接战（战歌规则）：只有贴脸威胁（110 码内）才允许还手，
       其余精力全部留给赶路和脱身。 */
    const carrying = enemyFlagOf(sim, unit);
    let best = null, bestScore = Infinity;
    for (const target of sim.units) {
      if (target.dead || target.side === unit.side || sim.t < (target.feignT || 0)) continue;
      const distance = dist(unit.x, unit.y, target.x, target.y);
      const priority = target === carrier;
      const reach = priority ? 200 : carrying ? 110 : unit.range + 48;
      if (distance > reach || (order.kind === 'guard'
          && (!onSameFloor(order.point, target) || dist(order.point.x, order.point.y, target.x, target.y) > 160))) continue;
      if (sim.isHidden(target, unit) || !sim.canHit(unit, target)) continue;
      /* 控制纪律：旗手 > 治疗 > 残血 > 其他；别把火力浪费在无关前排上 */
      const score = distance - (priority ? 150 : 0)
        - (sim.isHealer(target) ? 45 : 0)
        - (target.hp / target.maxHp < 0.4 ? 25 : 0);
      if (score >= bestScore) continue;
      best = target;
      bestScore = score;
    }
    return best;
  },
};

export { Canyon };

export function createCanyonRules() {
  return {
    battlefield: 'canyon',
    defaultTarget: Canyon.target,
    defaultTime: Canyon.time,
    defaultRespawn: 8,
    firstRespawn: 4,
    groundAt,
    elevationAt,
    sight,

    startingScore() { return 0; },
    home(side) { return Canyon.bases[side]; },
    spawnPoint(unit) {
      const camp = headquarters[unit.side];
      return unit.dead ? camp.grave : camp.start;
    },

    resetObjectives() {
      this.nodes = [];
      this.flags = Canyon.createFlags();
      this.flagEvents = [];
      this.respawnPulse = { p: -Infinity, e: -Infinity };
    },

    onSpawn(unit, point) {
      unit.floor = point.floor;
      unit.ramp = null;
      unit.transit = null;
      unit.route = null;
      unit.canyonJourney = null;
      unit.canyonOrder = null;
      unit.riseUntil = 0;
      unit.face = unit.side === 'p' ? 1 : -1;
    },

    onRespawn(unit) {
      this.respawnPulse[unit.side] = this.t;
      unit.riseUntil = this.t + 0.3;
    },
    onDeath(unit) { Canyon.drop(this, unit); },
    afterProjectiles() { Canyon.updateFlags(this); },
    carriesObjective(unit) { return this.flags[Canyon.other(unit.side)].carrier === unit; },
    canMountAt,
    allocate() { Canyon.allocate(this); },
    objectiveTaskText(unit) { return Canyon.orderNames[unit.canyonOrder] || '就位'; },

    mapPosition(point) { return { floor: point.floor, ramp: point.ramp }; },

    distanceBetween(a, b) { return this.canAffect(a, b) ? distance(a, b) : Infinity; },

    canAffect(a, b) {
      if (!onSameFloor(a, b)) return false;
      return sight(a.x, a.y, elevationAt(a.x, a.y, a) + 12,
        b.x, b.y, elevationAt(b.x, b.y, b) + 12);
    },

    canHit(a, b) {
      if (!onSameFloor(a, b)) return false;
      const from = elevationAt(a.x, a.y, a), to = elevationAt(b.x, b.y, b);
      if (a.role && a.role !== 'ranged' && Math.abs(from - to) > 14) return false;
      return sight(a.x, a.y, from + 12, b.x, b.y, to + 12);
    },

    projectileSight(shot, target) {
      return onSameFloor(shot.origin, target) && sight(shot.originX, shot.originY, shot.originHeight,
        target.x, target.y, elevationAt(target.x, target.y, target) + 12);
    },

    act(unit, dt) {
      if (this.t < unit.riseUntil) return;
      if (unit.transit) {
        if (unit.mounted) this.prepareMount(unit, distance(unit, unit.transit.to));
        this.advance(unit, unit.transit.to, dt, 1);
        return;
      }
      const order = Canyon.order(this, unit);
      unit.canyonOrder = order.kind;
      const target = Canyon.pickEnemy(this, unit, order);
      unit.tgt = target;
      if (target) this.dismount(unit);
      const carrying = this.carriesObjective(unit);
      if (unit.cd <= 0) {
        const threat = target || (carrying && this.foeNearby(unit, 125));
        if (threat && this.trySurvival(unit, threat, distance(unit, threat))) return;
        if (!carrying && this.castHeal(unit)) return;
      }
      if (target) return this.fightUnit(unit, target, dt);
      if (onSameFloor(unit, order.point) && distance(unit, order.point) < 0.65) {
        unit.state = 'hold';
        return;
      }
      unit.state = 'move';
      if (order.kind !== 'pursue' && !carrying && this.prepareMount(unit, Canyon.remainingDistance(unit, order.point))) return;
      this.goTo(unit, order.point, dt, 1);
    },

    chase(unit, target, distanceToTarget, dt) { this.goTo(unit, target, dt, 1); },
    moveTo(unit, x, y, dt, multiplier, noNav, goal) {
      this.goTo(unit, goal || { x, y, floor: unit.floor }, dt, multiplier);
    },

    moveControlled(unit, dx, dy, dt) {
      this.walkControlledLayer(unit, dx, dy, dt, controlLinks, canWalk, to => ({ to }));
    },

    moveAway(unit, dx, dy, dt, kite) {
      const length = Math.hypot(dx, dy) || 1;
      for (const turn of [0, 0.85, -0.85, 1.55, -1.55]) {
        const x = unit.x + (-dx * Math.cos(turn) + dy * Math.sin(turn)) * 40 / length;
        const y = unit.y + (-dy * Math.cos(turn) - dx * Math.sin(turn)) * 40 / length;
        const target = { x: clamp(x, 26, FIELD.w - 26), y: clamp(y, 26, FIELD.h - 26), floor: unit.floor };
        if (!canWalk(unit, target)) continue;
        this.advance(unit, target, dt, 0.80 + 0.18 * kite);
        unit.face = dx >= 0 ? 1 : -1;
        break;
      }
    },

    goTo(unit, goal, dt, multiplier = 1) {
      if (unit.transit) return this.advance(unit, unit.transit.to, dt, multiplier);
      if (canWalk(unit, goal)) {
        unit.route = null;
        return this.advance(unit, goal, dt, multiplier);
      }
      let route = unit.route;
      if (!route || route.floor !== goal.floor || distance(route.goal, goal) > 20
          || (this.t - route.time > 0.8 && !route.points.length)) {
        route = { time: this.t, goal: { x: goal.x, y: goal.y }, floor: goal.floor,
          points: routeBetween(unit, goal), previous: null, next: 0 };
        unit.route = route;
      }
      while (route.next < route.points.length) {
        const next = route.points[route.next];
        if (!onSameFloor(unit, next) || distance(unit, next) > 0.65) break;
        route.previous = next;
        route.next++;
      }
      const next = route.points[route.next];
      if (!next) return;
      if (!onSameFloor(unit, next)) {
        const ramp = findLink(route.previous, next);
        if (!ramp) { unit.route = null; return; }
        unit.ramp = ramp;
        unit.transit = { to: next };
      } else if (!canWalk(unit, next)) {
        unit.route = null;
        return;
      }
      this.advance(unit, next, dt, multiplier);
    },

    advance(unit, goal, dt, multiplier) {
      const dx = goal.x - unit.x, dy = goal.y - unit.y;
      const length = Math.hypot(dx, dy);
      if (length < 0.01 || dt <= 0) return;
      const current = elevationAt(unit.x, unit.y, unit);
      const ahead = Math.min(8, length) / length;
      const rise = elevationAt(unit.x + dx * ahead, unit.y + dy * ahead, unit) - current;
      const speed = this.movementSpeed(unit, unit.speed || 260) * multiplier
        * clamp(1 - rise / Math.min(8, length) * 0.55, 0.48, 1.12);
      const fraction = Math.min(1, speed * dt / length);
      unit.x += dx * fraction;
      unit.y += dy * fraction;
      unit.tryMove = unit.moving = true;
      unit.face = dx >= 0 ? 1 : -1;
      unit.walk = (unit.walk || 0) + dt * speed / 24;
      if (unit.transit && fraction === 1) {
        unit.floor = goal.floor;
        unit.transit = unit.ramp = null;
      }
      if (unit.mounted && !this.canMountAt(unit)) this.dismount(unit);
    },

    displace(unit, x, y) {
      if (unit.ramp) return;
      const dx = x - unit.x, dy = y - unit.y;
      const segments = Math.ceil(Math.hypot(dx, dy) / 4);
      let last = unit;
      for (let i = 1; i <= segments; i++) {
        const point = { x: unit.x + dx * i / segments, y: unit.y + dy * i / segments, floor: unit.floor };
        if (!canWalk(unit, point)) break;
        last = point;
      }
      unit.x = last.x;
      unit.y = last.y;
    },

    movePet(pet, anchor, x, y, dt) {
      if (onSameFloor(pet, anchor) && canWalk(pet, { x, y, floor: pet.floor })) {
        pet.x = x;
        pet.y = y;
      } else {
        this.goTo(pet, anchor, dt, 1);
      }
    },
  };
}
