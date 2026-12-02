export const canyonBounds = { w: 1520, h: 1140 };
const width = canyonBounds.w;
const middle = 570;
const heights = { 2: 61, 3: 123 };
const layout = [
  { level: 1, minX: 90, maxX: 278, minV: -82, maxV: 82 },
  { level: 2, minX: 90, maxX: 245, minV: -92, maxV: 32 },
  { level: 3, minX: 92, maxX: 220, minV: -100, maxV: -18 },
];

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

function buildHeadquarters(side) {
  const at = (x, v, level = 1) => ({
    x: side === 'p' ? x : width - x, y: middle + v,
    floor: level === 1 ? null : side + level,
  });
  const decks = layout.map(({ level, minX, maxX, minV, maxV }) => {
    const a = at(minX, minV, level), b = at(maxX, maxV, level);
    return { level, floor: a.floor, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
      top: a.y, bottom: b.y, height: heights[level] || 0 };
  });
  const wall = (x1, v1, x2, v2, level = 1, kind = 'wall') => ({
    a: at(x1, v1, level), b: at(x2, v2, level), level, kind,
  });
  const walls = [
    wall(90, -82, 90, 82), wall(90, -82, 278, -82),
    wall(90, 82, 179, 82), wall(231, 82, 278, 82),
    wall(278, -82, 278, -29), wall(278, 29, 278, 82),
    wall(278, -31, 367, -31, 1, 'tunnel'), wall(278, 31, 367, 31, 1, 'tunnel'),
    wall(90, -92, 245, -92, 2, 'rail'), wall(90, -92, 90, 32, 2, 'rail'),
    wall(245, -92, 245, 32, 2, 'rail'),
    wall(92, -100, 196, -100, 3, 'rail'), wall(92, -100, 92, -18, 3, 'rail'),
    wall(92, -18, 220, -18, 3, 'rail'), wall(220, -72, 220, -18, 3, 'rail'),
  ];
  const links = [
    { a: at(114, 62), b: at(114, -12, 2), width: 23 },
    { a: at(223, 62), b: at(223, -12, 2), width: 23 },
    { a: at(151, 19, 2), b: at(151, -64, 3), width: 24 },
    { a: at(202, -84, 3), b: at(382, -194), width: 35, outer: true },
  ];
  for (const deck of decks) {
    deck.openings = links.filter(link => !link.outer && link.b.floor === deck.floor)
      .map(({ a, b, width }) => ({
        left: b.x - width / 2 - 2, right: b.x + width / 2 + 2,
        top: Math.min(a.y, b.y), bottom: Math.min(deck.bottom, Math.max(a.y, b.y) - 8),
      }));
  }
  return {
    side, at, decks, walls, links,
    flag: { ...at(180, 0), r: 38 },
    start: { ...at(143, 15), spread: 12 },
    grave: { ...at(332, 164), spread: 16 },
    altar: at(298, 192),
    tunnel: [at(276, 0), at(373, 0)],
    flank: [at(205, 65), at(205, 105), at(312, 142), at(425, 172)],
    lookouts: [at(190, -61, 3), at(128, -37, 3)],
  };
}

export const headquarters = { p: buildHeadquarters('p'), e: buildHeadquarters('e') };
const camps = Object.values(headquarters);
const hills = [
  { x: 344, y: 495, rx: 68, ry: 51, height: 43 },
  { x: 345, y: 623, rx: 61, ry: 45, height: 30 },
  { x: 1172, y: 495, rx: 66, ry: 61, height: 49 },
  { x: 1183, y: 618, rx: 59, ry: 43, height: 33 },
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
const fords = [539, 449, 726];

export const creek = {
  start: 337,
  end: 950,
  x(y) { return 669 + (y - 320) * 0.25 + Math.sin((y - 372) * 0.0105) * 68; },
  radius(y) {
    const taper = falloff(y, this.start, this.start + 95) * falloff(y, this.end, this.end - 105);
    return taper * (29 + 5 * Math.sin(y * 0.029));
  },
  ford(y) {
    const distance = Math.min(Math.abs(y - fords[0]), Math.abs(y - fords[1]), Math.abs(y - fords[2]));
    return 1 - falloff(distance, 8, 27);
  },
};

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
  for (const { grave } of camps) {
    const profile = 1 - ((x - grave.x) / 112) ** 2 - ((y - grave.y) / 96) ** 2;
    if (profile > 0) height -= 18 * smooth(Math.min(1, profile * 1.4));
  }
  if (x > 550 && x < 960 && y > creek.start && y < creek.end) {
    const offset = Math.abs(x - creek.x(y));
    const radius = creek.radius(y);
    if (offset < radius) height -= Math.min(1, radius / 20) * (10 - 7 * creek.ford(y))
      * (1 - smooth(offset / radius));
  }
  return cliff > 0 ? Math.max(height, cliff) : height;
}

const floorOf = point => point?.floor || null;
const floorRect = floor => floor && headquarters[floor[0]]?.decks[Number(floor[1]) - 1];
const staticElevation = point => heights[Number(floorOf(point)?.[1])] ?? groundAt(point.x, point.y);

export function elevationAt(x, y, entity) {
  const point = { x, y, floor: floorOf(entity) };
  if (!entity?.ramp) return staticElevation(point);
  const { a, b } = entity.ramp;
  const dx = b.x - a.x, dy = b.y - a.y;
  const progress = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
  return staticElevation(a) + (staticElevation(b) - staticElevation(a)) * progress;
}

const groundWalls = camps.flatMap(camp => camp.walls.filter(wall => wall.level === 1));

function crossesOpening(a, b, hole) {
  // 楼梯上端可站立，开孔内不能横穿。
  const left = hole.left + 0.01, right = hole.right - 0.01;
  const top = hole.top + 0.01, bottom = hole.bottom + 0.01;
  const rect = { left, right, top, bottom };
  if (within(a, rect) || within(b, rect)) return true;
  if (Math.min(a.x, b.x) > right || Math.max(a.x, b.x) < left
      || Math.min(a.y, b.y) > bottom || Math.max(a.y, b.y) < top) return false;
  const corners = [{ x: left, y: top }, { x: right, y: top },
    { x: right, y: bottom }, { x: left, y: bottom }];
  return corners.some((point, i) => intersection(a, b, point, corners[(i + 1) % 4]) != null);
}

export function canWalk(a, b) {
  if (floorOf(a) !== floorOf(b)) return false;
  const rect = floorRect(floorOf(a));
  if (rect) return within(a, rect) && within(b, rect)
    && !rect.openings.some(hole => crossesOpening(a, b, hole));
  if ((Math.min(a.y, b.y) <= cliffTop || Math.max(a.y, b.y) >= cliffBottom)
      && cliffSegments.some(([start, end]) => intersection(a, b, start, end) != null)) return false;
  if (Math.min(a.x, b.x) > 367 && Math.max(a.x, b.x) < width - 367) return true;
  if (Math.min(a.y, b.y) > 652 || Math.max(a.y, b.y) < 488) return true;
  return !groundWalls.some(wall => intersection(a, b, wall.a, wall.b) != null);
}

export function sight(x, y, height, tx, ty, targetHeight) {
  const a = { x, y }, b = { x: tx, y: ty };
  for (const wall of groundWalls) {
    const t = intersection(a, b, wall.a, wall.b);
    if (t != null && height + (targetHeight - height) * t < 42) return false;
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
  [{ x: 510, y: 548 }, { x: 1030, y: 557 }],
  [{ x: 500, y: 407 }, { x: 1014, y: 393 }],
  [{ x: 548, y: 773 }, { x: 1001, y: 750 }],
].map(([approach, exit], i) => [approach, { x: creek.x(fords[i]), y: fords[i] }, exit]);
const rampRoute = camp => [camp.links[0].a, camp.links[0].b, camp.links[2].a, camp.links[2].b,
  camp.links[3].a, camp.links[3].b];

export const routes = [camp => camp.tunnel, rampRoute, camp => camp.flank].map((branch, lane) => [
  west.flag, ...branch(west), ...fieldMiddle[lane], ...branch(east).reverse(), east.flag,
]);

export const midfield = fieldMiddle.map(points => points[1]);

const links = camps.flatMap(camp => camp.links);
const nearby = camps.flatMap(camp => [camp.flag, ...camp.tunnel, ...camp.flank,
  camp.at(256, -18), camp.at(255, 68), camp.at(378, -47), camp.at(378, 47),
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
