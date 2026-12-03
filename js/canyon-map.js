import { groundSamplesClear, groundSlope } from './ground-slope.js';

export const canyonBounds = { w: 1520, h: 1140 };
const width = canyonBounds.w;
const middle = 570;

const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = value => value * value * (3 - 2 * value);
const within = (point, rect) => point.x >= rect.left && point.x <= rect.right
  && point.y >= rect.top && point.y <= rect.bottom;

export function segmentDistance(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t);
}

function intersection(a, b, c, d) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const wx = d.x - c.x, wy = d.y - c.y;
  const denom = dx * wy - dy * wx;
  if (Math.abs(denom) < 1e-6) return null;
  const x = c.x - a.x, y = c.y - a.y;
  const t = (x * wy - y * wx) / denom;
  const along = (x * dy - y * dx) / denom;
  return t >= 0 && t <= 1 && along >= 0 && along <= 1 ? t : null;
}

function tunnelSides(points, width, height) {
  const normals = points.slice(1).map((b, i) => {
    const a = points[i], length = distance(a, b);
    return { x: (a.y - b.y) / length, y: (b.x - a.x) / length };
  });
  return [-1, 1].flatMap(side => {
    const edge = points.map((point, i) => {
      const before = normals[Math.max(0, i - 1)], after = normals[i] ?? before;
      // 在转角处延伸两段侧墙，保证弯道内宽连续且墙角没有缝隙。
      const offset = side * width / (2 * (1 + before.x * after.x + before.y * after.y));
      return { x: point.x + (before.x + after.x) * offset, y: point.y + (before.y + after.y) * offset };
    });
    return edge.slice(1).map((b, i) => ({ a: edge[i], b, level: 1, kind: 'tunnel', height }));
  });
}

function buildHeadquarters(side, plan) {
  const floor = level => level === 1 ? null : side + level;
  const point = ([x, y, level = 1]) => ({ x, y, floor: floor(level) });
  const decks = plan.decks.map(([left, right, top, bottom, height], i) => ({
    left, right, top, bottom, height, level: i + 1, floor: floor(i + 1),
  }));
  const walls = plan.walls.flatMap((segments, i) => {
    const level = i + 1, kind = i === 0 ? 'wall' : 'rail';
    return segments.map(([x1, y1, x2, y2]) => ({
      a: point([x1, y1, level]), b: point([x2, y2, level]), level, kind,
      height: i === 0 ? plan.wallHeight : plan.railHeight, thickness: i === 0 ? 9 : 6,
    }));
  });
  const tunnel = { points: plan.tunnel.map(point), width: plan.tunnelWidth };
  walls.push(...tunnelSides(tunnel.points, tunnel.width, plan.wallHeight)
    .map(wall => ({ ...wall, thickness: 9 })));
  const links = plan.links.map(([a, b, width, outer = false]) => ({ a: point(a), b: point(b), width, outer }));
  for (const deck of decks) {
    deck.openings = links.filter(link => !link.outer && link.b.floor === deck.floor)
      .map(({ a, b, width }) => ({
        left: b.x - width / 2 - 2, right: b.x + width / 2 + 2,
        top: Math.max(deck.top, Math.min(a.y + 8, b.y)),
        bottom: Math.min(deck.bottom, Math.max(a.y - 8, b.y)),
      }));
  }
  const ridge = plan.ridge.flatMap(i => [links[i].a, links[i].b]);
  ridge.push(...plan.ridgeApproach.map(point));
  return {
    side, decks, walls, links, tunnel, ridge, grade: plan.grade,
    flag: { ...point(plan.flag), r: 38 },
    start: { ...point(plan.start), spread: 12 },
    grave: { ...point(plan.grave), spread: 16 },
    altar: point(plan.altar),
    holding: point(plan.holding),
    guard: point(plan.guard),
    flank: plan.flank.map(point),
    lookouts: plan.lookouts.map(point),
    corners: plan.corners.map(point),
  };
}

export const headquarters = {
  p: buildHeadquarters('p', {
    decks: [[90, 278, 488, 652, 0], [90, 245, 478, 602, 61], [92, 220, 470, 552, 123]],
    wallHeight: 42, railHeight: 13, grade: 24,
    walls: [
      [[90, 488, 90, 652], [90, 488, 278, 488], [90, 652, 179, 652], [231, 652, 278, 652],
        [278, 488, 278, 539], [278, 601, 278, 652]],
      [[90, 478, 245, 478], [90, 478, 90, 602], [245, 478, 245, 602]],
      [[92, 470, 196, 470], [92, 470, 92, 552], [92, 552, 220, 552], [220, 498, 220, 552]],
    ],
    links: [
      [[114, 632], [114, 558, 2], 23], [[223, 632], [223, 558, 2], 23],
      [[151, 589, 2], [151, 506, 3], 24], [[202, 486, 3], [382, 376], 35, true],
    ],
    tunnel: [[278, 570], [373, 570]], tunnelWidth: 62,
    ridge: [0, 2, 3], ridgeApproach: [],
    flank: [[205, 635], [205, 675], [312, 712], [425, 742]],
    flag: [180, 570], start: [143, 585], grave: [332, 734], altar: [298, 762],
    guard: [211, 545], holding: [140, 529], lookouts: [[190, 509, 3], [128, 533, 3]],
    corners: [[256, 552], [255, 638], [380, 523], [380, 617]],
  }),
  e: buildHeadquarters('e', {
    decks: [[1236, 1436, 550, 715, 24], [1276, 1438, 550, 678, 72], [1323, 1439, 623, 706, 118]],
    wallHeight: 46, railHeight: 17, grade: 82,
    walls: [
      [[1236, 550, 1340, 550], [1392, 550, 1436, 550], [1436, 550, 1436, 715], [1236, 715, 1436, 715],
        [1236, 550, 1236, 583], [1236, 637, 1236, 715]],
      [[1276, 550, 1438, 550], [1276, 550, 1276, 678], [1438, 550, 1438, 678]],
      [[1323, 623, 1439, 623], [1323, 623, 1323, 665], [1439, 623, 1439, 706], [1348, 706, 1439, 706]],
    ],
    links: [
      [[1302, 568], [1302, 646, 2], 29], [[1394, 595, 2], [1394, 682, 3], 26],
      [[1329, 687, 3], [1136, 796], 40, true],
    ],
    tunnel: [[1236, 610], [1209, 610], [1176, 576], [1109, 540]], tunnelWidth: 54,
    ridge: [0, 1, 2], ridgeApproach: [[1086, 779]],
    flank: [[1366, 569], [1366, 528], [1346, 491], [1278, 447], [1190, 420]],
    flag: [1356, 617], start: [1402, 648], grave: [1288, 450], altar: [1342, 448],
    guard: [1319, 592], holding: [1413, 583], lookouts: [[1360, 655, 3], [1421, 686, 3]],
    corners: [[1120, 491], [1090, 573], [1231, 512], [1224, 733], [1256, 736], [1422, 530]],
  }),
};
const camps = Object.values(headquarters);
const terraces = camps.map(camp => ({ ...camp.decks[0], grade: camp.grade }));
const westGrave = headquarters.p.grave;
const hills = [
  { x: 344, y: 495, rx: 68, ry: 51, height: 43 },
  { x: 345, y: 623, rx: 61, ry: 45, height: 30 },
  { x: 1170, y: 500, rx: 67, ry: 67, height: 40 },
  { x: 1119, y: 621, rx: 97, ry: 68, height: 48 },
  { x: 1305, y: 455, rx: 144, ry: 101, height: 35 },
  { x: 1222, y: 788, rx: 122, ry: 82, height: 48 },
  { x: 406, y: 446, rx: 135, ry: 84, height: 49 },
  { x: 569, y: 355, rx: 163, ry: 132, height: 66 },
  { x: 972, y: 338, rx: 176, ry: 122, height: 88 },
  { x: 1124, y: 459, rx: 147, ry: 83, height: 57 },
  { x: 416, y: 846, rx: 144, ry: 97, height: 42 },
  { x: 650, y: 835, rx: 138, ry: 88, height: 37 },
  { x: 1030, y: 857, rx: 188, ry: 99, height: 54 },
];

// 坡脚折线同时决定地表起伏和悬崖的通行边界。
const ridgeStep = width / 8;
const ridges = [
  { outward: -1, feet: [377, 337, 300, 289, 342, 324, 314, 355, 392],
    peaks: [129, 167, 218, 188, 140, 218, 239, 183, 140] },
  { outward: 1, feet: [801, 846, 815, 858, 918, 887, 835, 859, 805],
    peaks: [90, 109, 134, 145, 83, 106, 154, 136, 96] },
];
const cliffSegments = ridges.flatMap(({ feet, outward }) => feet.slice(1).map((foot, i) => [
  { x: i * ridgeStep, y: feet[i] + outward * 57 },
  { x: (i + 1) * ridgeStep, y: foot + outward * 57 },
]));
const cliffTop = Math.max(...ridges[0].feet) - 57;
const cliffBottom = Math.min(...ridges[1].feet) + 57;

const falloff = (value, from, to) => smooth(clamp((value - from) / (to - from), 0, 1));
const mix = (a, b, t) => a + (b - a) * t;

export function dryGroundAt(x, y) {
  return falloff(x + 51 * Math.sin(y * 0.019) + 29 * Math.cos(y * 0.041 - x * 0.011), 575, 1110);
}

function cliffHeight(x, y) {
  const ridge = y < middle ? ridges[0] : ridges[1];
  const column = Math.min(ridge.feet.length - 2, Math.floor(x / ridgeStep));
  const t = x / ridgeStep - column;
  const distance = (y - mix(ridge.feet[column], ridge.feet[column + 1], t)) * ridge.outward;
  if (distance <= 0) return 0;
  const peak = mix(ridge.peaks[column], ridge.peaks[column + 1], t);
  const facets = 12 * Math.sin(x * 0.043 + y * 0.046) + 8 * Math.sin(x * 0.087 - y * 0.056);
  return falloff(distance, 0, 126) * (peak + facets) * (1 - 0.26 * falloff(distance, 188, 365));
}

export function groundAt(x, y) {
  const cliff = y < 392 || y > 801 ? cliffHeight(clamp(x, 0, width), y) : 0;
  let height = 0;
  for (const { x: cx, y: cy, rx, ry, height: peak } of hills) {
    const profile = 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2;
    if (profile > 0) height = Math.max(height, peak * smooth(profile));
  }
  const openGround = falloff(Math.min(x, width - x), 365, 485);
  height += openGround * (3.9 * Math.sin(x * 0.017 + y * 0.03) + 2.6 * Math.cos(y * 0.046 - x * 0.012));
  const hollow = 1 - ((x - westGrave.x) / 112) ** 2 - ((y - westGrave.y) / 96) ** 2;
  if (hollow > 0) height -= 18 * smooth(Math.min(1, hollow * 1.4));
  if (cliff > 0) height = Math.max(height, cliff);
  for (const terrace of terraces) {
    const dx = Math.max(terrace.left - x, x - terrace.right, 0);
    const dy = Math.max(terrace.top - y, y - terrace.bottom, 0);
    if (dx >= terrace.grade || dy >= terrace.grade) continue;
    height = mix(height, terrace.height, 1 - falloff(Math.hypot(dx, dy), 1, terrace.grade));
  }
  return height;
}

const floorOf = point => point?.floor || null;
const floorRect = floor => floor && headquarters[floor[0]]?.decks[Number(floor[1]) - 1];
const staticElevation = point => floorRect(floorOf(point))?.height ?? groundAt(point.x, point.y);

export function elevationAt(x, y, entity) {
  const point = { x, y, floor: floorOf(entity) };
  if (!entity?.ramp) return staticElevation(point);
  const { a, b } = entity.ramp;
  const dx = b.x - a.x, dy = b.y - a.y;
  const progress = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
  return staticElevation(a) + (staticElevation(b) - staticElevation(a)) * progress;
}

for (const camp of camps) {
  for (const wall of camp.walls) {
    const deck = camp.decks[wall.level - 1];
    wall.baseA = wall.kind === 'tunnel' ? groundAt(wall.a.x, wall.a.y) : deck.height;
    wall.baseB = wall.kind === 'tunnel' ? groundAt(wall.b.x, wall.b.y) : deck.height;
    const length = distance(wall.a, wall.b);
    wall.ux = (wall.b.x - wall.a.x) / length;
    wall.uy = (wall.b.y - wall.a.y) / length;
    wall.length = length;
  }
}
const groundWalls = camps.map(camp => {
  const walls = camp.walls.filter(wall => wall.level === 1);
  const points = walls.flatMap(wall => [wall.a, wall.b]);
  return {
    walls, left: Math.min(...points.map(p => p.x)) - 7, right: Math.max(...points.map(p => p.x)) + 7,
    top: Math.min(...points.map(p => p.y)) - 7, bottom: Math.max(...points.map(p => p.y)) + 7,
  };
});

function outside(a, b, rect) {
  return Math.min(a.x, b.x) > rect.right || Math.max(a.x, b.x) < rect.left
    || Math.min(a.y, b.y) > rect.bottom || Math.max(a.y, b.y) < rect.top;
}

function crossesOpening(a, b, hole) {
  // 楼梯上端可站立，开孔内不能横穿。
  const left = hole.left + 0.01, right = hole.right - 0.01;
  const top = hole.top + 0.01, bottom = hole.bottom - 0.01;
  const rect = { left, right, top, bottom };
  if (within(a, rect) || within(b, rect)) return true;
  if (outside(a, b, rect)) return false;
  const corners = [{ x: left, y: top }, { x: right, y: top },
    { x: right, y: bottom }, { x: left, y: bottom }];
  return corners.some((point, i) => intersection(a, b, point, corners[(i + 1) % 4]) != null);
}

function crossesWall(a, b, wall) {
  const half = wall.thickness / 2 + 1;
  if (Math.min(a.x, b.x) > Math.max(wall.a.x, wall.b.x) + half
      || Math.max(a.x, b.x) < Math.min(wall.a.x, wall.b.x) - half
      || Math.min(a.y, b.y) > Math.max(wall.a.y, wall.b.y) + half
      || Math.max(a.y, b.y) < Math.min(wall.a.y, wall.b.y) - half) return false;
  const local = point => {
    const x = point.x - wall.a.x, y = point.y - wall.a.y;
    return { x: x * wall.ux + y * wall.uy, y: y * wall.ux - x * wall.uy };
  };
  return crossesOpening(local(a), local(b),
    { left: 0, right: wall.length, top: -half, bottom: half });
}

export function canWalk(a, b) {
  if (floorOf(a) !== floorOf(b)) return false;
  if (b.x < 0 || b.x > width || b.y < 0 || b.y > canyonBounds.h) return false;
  const rect = floorRect(floorOf(a));
  if (rect) return within(a, rect) && within(b, rect)
    && !rect.openings.some(hole => crossesOpening(a, b, hole))
    && !headquarters[a.floor[0]].walls.some(wall => wall.level === rect.level && crossesWall(a, b, wall));
  if ((Math.min(a.y, b.y) <= cliffTop || Math.max(a.y, b.y) >= cliffBottom)
      && cliffSegments.some(([start, end]) => intersection(a, b, start, end) != null)) return false;
  return !groundWalls.some(camp => !outside(a, b, camp) && camp.walls.some(wall => crossesWall(a, b, wall)))
    && (a.x === b.x && a.y === b.y || groundSamplesClear(a, b, clearGroundSlope));
}

export function canMountAt(unit) {
  if (unit.ramp) return unit.ramp.outer;
  if (unit.floor) {
    const decks = headquarters[unit.floor[0]].decks;
    const level = Number(unit.floor[1]);
    return !decks.some(deck => deck.level > level && within(unit, deck));
  }
  return !camps.some(camp => within(unit, camp.decks[0])
    || camp.tunnel.points.some((point, i, points) => i > 0
      && segmentDistance(unit, points[i - 1], point) <= camp.tunnel.width / 2));
}

export function sight(x, y, height, tx, ty, targetHeight) {
  const a = { x, y }, b = { x: tx, y: ty };
  for (const camp of groundWalls) {
    if (outside(a, b, camp)) continue;
    for (const wall of camp.walls) {
      const t = intersection(a, b, wall.a, wall.b);
      if (t === null) continue;
      const wallPosition = distance(wall.a, { x: mix(x, tx, t), y: mix(y, ty, t) }) / distance(wall.a, wall.b);
      const base = mix(wall.baseA, wall.baseB, wallPosition);
      const ray = mix(height, targetHeight, t);
      if (ray >= base - 6 && ray < base + wall.height) return false;
    }
  }
  const steps = Math.ceil(distance(a, b) / 12);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (groundAt(x + (tx - x) * t, y + (ty - y) * t) > height + (targetHeight - height) * t) return false;
  }
  return true;
}

export function onSameFloor(a, b) {
  return a.ramp || b.ramp ? a.ramp === b.ramp : floorOf(a) === floorOf(b);
}

const west = headquarters.p, east = headquarters.e;
const fieldMiddle = [
  [{ x: 510, y: 548 }, { x: 791, y: 539 }, { x: 1030, y: 557 }],
  [{ x: 500, y: 407 }, { x: 750, y: 449 }, { x: 1014, y: 393 }],
  [{ x: 548, y: 773 }, { x: 733, y: 726 }, { x: 1001, y: 750 }],
];
export const routes = [
  [west.tunnel.points, east.tunnel.points],
  [west.ridge, east.flank],
  [west.flank, east.ridge],
].map(([from, to], lane) => [
  west.flag, ...from, ...fieldMiddle[lane], ...to.slice().reverse(), east.flag,
]);

const groundLanes = routes.flatMap(route => route.slice(1).flatMap((b, i) => {
  const a = route[i];
  return !a.floor && !b.floor ? [{ a, b, half: 20 }] : [];
}));
for (const camp of camps) {
  const { points, width } = camp.tunnel;
  for (let i = 1; i < points.length; i++) groundLanes.push({ a: points[i - 1], b: points[i], half: width / 2 });
}
const steepGround = groundSlope(width, canyonBounds.h, groundAt, (x, y) => {
  const location = { x, y };
  return camps.some(camp => within(location, camp.decks[0]))
    || groundLanes.some(({ a, b, half }) => segmentDistance(location, a, b) <= half);
});
const clearGroundSlope = (x, y) => !steepGround(x, y);

export const midfield = fieldMiddle.map(points => points[1]);

const links = camps.flatMap(camp => camp.links);
const nearby = camps.flatMap(camp => [camp.flag, ...camp.tunnel.points, ...camp.flank, ...camp.ridge, ...camp.corners,
  camp.grave, camp.guard, camp.holding,
  ...camp.links.flatMap(link => [link.a, link.b]), ...camp.lookouts,
  ...camp.decks.flatMap(deck => deck.openings.flatMap(hole =>
    [hole.left - 2, hole.right + 2].flatMap(x => [hole.top - 2, hole.bottom + 2]
      .map(y => ({ x, y, floor: deck.floor })).filter(point => within(point, deck)))))]);
const vertices = [...new Set([...nearby, ...fieldMiddle.flat()])];
const edges = vertices.map((a, i) => vertices.flatMap((b, j) => {
  if (i === j) return [];
  const link = links.find(edge => edge.a === a && edge.b === b || edge.a === b && edge.b === a);
  if (!link && !canWalk(a, b)) return [];
  return [{ j, cost: distance(a, b) + (link ? 30 : 0) }];
}));

export function findLink(a, b) {
  return links.find(link => link.a === a && link.b === b || link.a === b && link.b === a);
}

export function routeBetween(origin, goal) {
  if (canWalk(origin, goal)) return [goal];
  const costs = vertices.map(point => canWalk(origin, point) ? distance(origin, point) : Infinity);
  const prev = vertices.map(() => -1);
  const closed = new Set();
  let best = -1, bestCost = Infinity;
  for (let count = 0; count < vertices.length; count++) {
    let next = -1, low = bestCost;
    for (let i = 0; i < costs.length; i++) {
      if (!closed.has(i) && costs[i] < low) { next = i; low = costs[i]; }
    }
    if (next < 0) break;
    closed.add(next);
    if (canWalk(vertices[next], goal) && low + distance(vertices[next], goal) < bestCost) {
      best = next;
      bestCost = low + distance(vertices[next], goal);
    }
    for (const edge of edges[next]) {
      if (low + edge.cost >= costs[edge.j]) continue;
      costs[edge.j] = low + edge.cost;
      prev[edge.j] = next;
    }
  }
  if (best < 0) return [];
  const path = [goal];
  for (let i = best; i >= 0; i = prev[i]) path.push(vertices[i]);
  return path.reverse();
}
