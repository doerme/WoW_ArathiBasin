export const frostpassBounds = { w: 1520, h: 1140 };
export const playableBounds = { minX: 400, maxX: 1120, minY: 60, maxY: 1080 };
export const riverHalfWidth = 23;

const { w, h } = frostpassBounds;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const point = (x, y) => ({ x, y });
const unitFraction = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const t = unitFraction(value);
  return t * t * (3 - 2 * t);
};

// Each section gives y, center x, half-width, and the floor elevation.
// The banks and ridges follow this spine and define the movement boundaries.
const sections = [
  [0, 698, 216, 40],
  [100, 726, 228, 39],
  [222, 770, 250, 30],
  [342, 830, 225, 22],
  [448, 798, 216, 19],
  [550, 727, 230, 16],
  [652, 751, 224, 22],
  [773, 811, 235, 29],
  [887, 842, 252, 37],
  [1014, 781, 234, 44],
  [1140, 748, 205, 48],
];

function profileAt(y, column) {
  if (y <= 0) return sections[0][column];
  for (let i = 1; i < sections.length; i++) {
    const end = sections[i];
    if (y > end[0]) continue;
    const start = sections[i - 1];
    const t = smooth((y - start[0]) / (end[0] - start[0]));
    return start[column] + (end[column] - start[column]) * t;
  }
  return sections.at(-1)[column];
}

export const valleyCenterAt = y => profileAt(y, 1);
export const valleyHalfWidthAt = y => profileAt(y, 2);

export function riverCenterAt(y) {
  return valleyCenterAt(y) + 24 * Math.sin((y - 474) / 60);
}

export function riverHalfWidthAt(y) {
  return riverHalfWidth * smooth((y - 344) / 42) * smooth((794 - y) / 38);
}

export const crossings = [
  { id: 'upper', name: '松坡栈桥', kind: 'timber', y: 399, width: 56 },
  { id: 'center', name: '冷杉石桥', kind: 'stone', y: 568, width: 69 },
  { id: 'lower', name: '银滩冰渡', kind: 'ford', y: 747, width: 64 },
].map(crossing => ({ ...crossing, x: riverCenterAt(crossing.y), span: 2 * riverHalfWidth + 58 }));

function makeFort(side, name, position, direction) {
  const { x, y } = position;
  const gateX = x + 87 * direction;
  return {
    side, name, x, y, direction, width: 174, depth: 176,
    gate: { x: gateX, y, width: 68 },
    commander: point(x - 24 * direction, y),
    spawn: { x: x + 130 * direction, y: y + 38 * direction, spread: 15 },
    rally: point(x + 124 * direction, y),
    supply: { id: side + '-supply', name: name + '补给营', x: x + 144 * direction, y: y + 69 * direction, radius: 38 },
    guardPosts: [
      { id: side + '-gate-guard', name: '隘门卫长', x: gateX - 29 * direction, y: y - 22 * direction, range: 87 },
      { id: side + '-hall-guard', name: '军帐副卫', x: x - 8 * direction, y: y + 40 * direction, range: 108 },
    ],
  };
}

export const forts = {
  p: makeFort('p', '松脊堡', point(726, 154), 1),
  e: makeFort('e', '霜砾堡', point(830, 986), -1),
};

export function fortWalls(fort) {
  const front = fort.gate.x;
  const back = fort.x - fort.direction * fort.width / 2;
  const top = fort.y - fort.depth / 2;
  const bottom = fort.y + fort.depth / 2;
  const north = fort.gate.y - fort.gate.width / 2;
  const south = fort.gate.y + fort.gate.width / 2;
  const wall = (a, b, gate = false) => ({ a, b, gate, height: gate ? 26 : 30, thickness: 9, side: fort.side });
  return [
    wall(point(back, top), point(front, top)),
    wall(point(back, bottom), point(front, bottom)),
    wall(point(back, top), point(back, bottom)),
    wall(point(front, top), point(front, north)),
    wall(point(front, south), point(front, bottom)),
    wall(point(front, north), point(front, south), true),
  ];
}

function objective(id, name, kind, owner, x, y, radius, frontline = false) {
  return { id, name, kind, owner, x, y, radius, frontline };
}

export const objectives = [
  objective('pine-beacon', '风钩哨塔', 'tower', 'p', 944, 320, 45),
  objective('slate-beacon', '折岩哨塔', 'tower', 'e', 640, 848, 45),
  objective('snow-beacon', '雪垛哨塔', 'tower', 'p', 655, 465, 45),
  objective('rime-beacon', '雾凇哨塔', 'tower', 'e', 900, 665, 45),
  objective('pine-camp', '松根营地', 'graveyard', 'p', 888, 239, 45),
  objective('shale-camp', '砾尾营地', 'graveyard', 'e', 723, 919, 45),
  objective('bridge-camp', '北桥救护站', 'graveyard', null, 614, 586, 44),
  objective('north-frontline', '白杉前哨', 'graveyard', 'p', 612, 383, 43, true),
  objective('south-frontline', '玄石前哨', 'graveyard', 'e', 972, 770, 43, true),
  objective('iron-mine', '铁脊矿场', 'mine', null, 705, 299, 49),
  objective('silver-mine', '银凿矿场', 'mine', null, 975, 866, 49),
  objective('bridge-armory', '石桥军械站', 'armory', null, 828, 553, 48),
];

export function iceAt(x, y) {
  const half = riverHalfWidthAt(y);
  return half > 0 && Math.abs(x - riverCenterAt(y)) <= half;
}

function crossingAt(y) {
  return crossings.find(crossing => Math.abs(y - crossing.y) <= crossing.width / 2);
}

function bump(x, y, cx, cy, rx, ry, height) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return height * smooth(1 - dx * dx - dy * dy);
}

function valleyGround(x, y) {
  const center = valleyCenterAt(y);
  const half = valleyHalfWidthAt(y);
  const floor = profileAt(y, 3);
  const west = x < center;
  const shoulder = Math.abs(x - center) - half;
  const rise = smooth((shoulder + 4) / 144);
  const crag = 25 * Math.sin(y / 46 + x / 57) + 32 * Math.cos(y / 87 + x / 76);
  const crest = 176 + 40 * Math.sin(y / 63 + (west ? 1.6 : 0.2)) + crag;
  const foothills = bump(x, y, 557, 516, 106, 92, 92)
    + bump(x, y, 977, 602, 116, 99, 96)
    + bump(x, y, 589, 708, 87, 108, 73)
    + bump(x, y, 1036, 431, 120, 122, 68);
  const terrace = 6 * Math.sin((x - center) / 79) * Math.cos(y / 177);
  const riverWidth = riverHalfWidthAt(y);
  const riverDistance = Math.abs(x - riverCenterAt(y));
  const trench = riverWidth > 0 ? 14 * smooth((riverWidth + 20 - riverDistance) / 28) : 0;
  const crossing = riverWidth > 0 && crossingAt(y);
  const crossingBlend = crossing ? smooth((crossing.width / 2 - Math.abs(y - crossing.y)) / 14) : 0;
  return floor + terrace + crest * rise + foothills - trench * (1 - crossingBlend);
}

// A shared height grid keeps ray and navigation queries cheap during 40v40.
const gridSize = 7;
const columns = Math.ceil(w / gridSize) + 1;
const rows = Math.ceil(h / gridSize) + 1;
const heights = new Float32Array(columns * rows);
const valleyFloors = new Float32Array(h + 1);
for (let row = 0; row < rows; row++) {
  for (let column = 0; column < columns; column++) {
    heights[row * columns + column] = valleyGround(column * gridSize, row * gridSize);
  }
}
for (let y = 0; y <= h; y++) valleyFloors[y] = profileAt(y, 3);

export function groundAt(x, y) {
  if (x < 0 || x >= (columns - 1) * gridSize || y < 0 || y >= (rows - 1) * gridSize) return valleyGround(x, y);
  const column = Math.floor(x / gridSize), row = Math.floor(y / gridSize);
  const dx = x / gridSize - column, dy = y / gridSize - row;
  const index = row * columns + column;
  const near = heights[index] + (heights[index + 1] - heights[index]) * dx;
  const far = heights[index + columns] + (heights[index + columns + 1] - heights[index + columns]) * dx;
  return near + (far - near) * dy;
}

const fortsList = Object.values(forts);
const walls = fortsList.flatMap(fortWalls);
const bothOpen = { p: true, e: true };
const byId = Object.fromEntries(objectives.map(node => [node.id, node]));
const bridgeEnds = crossings.map(crossing => ({
  p: point(crossing.x - crossing.span / 2, crossing.y),
  e: point(crossing.x + crossing.span / 2, crossing.y),
}));

const roads = [];
function addRoad(from, to, width = 34, gateSide = null) {
  roads.push({ a: from, b: to, width, gateSide });
}

for (const [i, ends] of bridgeEnds.entries()) {
  addRoad(ends.p, ends.e, i === 1 ? 60 : 45);
}
for (const side of ['p', 'e']) {
  const fort = forts[side];
  const gateApproach = point(fort.gate.x + 15 * fort.direction, fort.gate.y);
  addRoad(fort.commander, gateApproach, 44, side);
  addRoad(gateApproach, fort.rally, 43);
  addRoad(fort.rally, fort.spawn, 42);
  addRoad(fort.spawn, fort.supply, 31);
}

const [upper, middle, lower] = bridgeEnds;
const northFork = point(862, 277);
const northSaddle = point(756, 274);
const northWest = point(703, 351);
const southFork = point(702, 886);
const southSaddle = point(887, 884);

function addTrail(points, width) {
  for (let i = 1; i < points.length; i++) addRoad(points[i - 1], points[i], width);
}

addTrail([forts.p.spawn, byId['pine-camp'], northFork, northSaddle, byId['iron-mine'], northWest, upper.p], 43);
addTrail([northFork, byId['pine-beacon'], upper.e], 31);
addTrail([northWest, byId['north-frontline'], upper.p], 33);
addTrail([upper.p, byId['snow-beacon'], byId['bridge-camp'], middle.p], 39);
addTrail([upper.e, point(884, 488), byId['bridge-armory'], middle.e], 39);
addTrail([middle.p, point(660, 627), lower.p], 46);
addTrail([middle.e, byId['rime-beacon'], lower.e], 31);
addTrail([lower.p, byId['slate-beacon'], southFork, byId['shale-camp'], forts.e.spawn], 44);
addTrail([lower.e, byId['south-frontline'], byId['silver-mine'], southSaddle, southFork], 39);

export const roadSegments = roads;

function intersection(a, b, c, d) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ex = d.x - c.x, ey = d.y - c.y;
  const divisor = dx * ey - dy * ex;
  if (divisor === 0) return null;
  const cx = c.x - a.x, cy = c.y - a.y;
  const t = (cx * ey - cy * ex) / divisor;
  const u = (cx * dy - cy * dx) / divisor;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

function nearFort(a, b) {
  const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
  for (const fort of fortsList) {
    if (left <= fort.x + fort.width / 2 && right >= fort.x - fort.width / 2
        && top <= fort.y + fort.depth / 2 && bottom >= fort.y - fort.depth / 2) return true;
  }
  return false;
}

export function canWalk(a, b, gates = bothOpen) {
  const { minX, maxX, minY, maxY } = playableBounds;
  if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) return false;
  if (nearFort(a, b)) {
    for (const wall of walls) {
      if (wall.gate && gates[wall.side]) continue;
      if (intersection(a, b, wall.a, wall.b) !== null) return false;
    }
  }
  const steps = Math.max(1, Math.ceil(distance(a, b) / 12));
  for (let i = 1; i <= steps; i++) {
    const x = a.x + (b.x - a.x) * i / steps;
    const y = a.y + (b.y - a.y) * i / steps;
    if (groundAt(x, y) - valleyFloors[Math.round(y)] > 62) return false;
    if (iceAt(x, y) && !crossingAt(y)) return false;
  }
  return true;
}

export function sight(x, y, height, tx, ty, targetHeight, gates = bothOpen) {
  const a = { x, y }, b = { x: tx, y: ty };
  if (nearFort(a, b)) {
    for (const wall of walls) {
      if (wall.gate && gates[wall.side]) continue;
      const t = intersection(a, b, wall.a, wall.b);
      if (t === null) continue;
      const wx = x + (tx - x) * t, wy = y + (ty - y) * t;
      if (height + (targetHeight - height) * t < groundAt(wx, wy) + wall.height) return false;
    }
  }
  const steps = Math.ceil(distance(a, b) / 34);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (groundAt(x + (tx - x) * t, y + (ty - y) * t)
      > height + (targetHeight - height) * t) return false;
  }
  return true;
}

const vertices = [...new Set(roads.flatMap(({ a, b }) => [a, b]))];
const links = vertices.map(() => []);
for (const { a, b, gateSide } of roads) {
  const start = vertices.indexOf(a), end = vertices.indexOf(b);
  const cost = distance(a, b);
  links[start].push({ next: end, cost, gateSide });
  links[end].push({ next: start, cost, gateSide });
}

export function routeBetween(origin, goal, gates = bothOpen, followRoads = false) {
  if (!followRoads && canWalk(origin, goal, gates)) return [goal];
  const originId = vertices.indexOf(origin), goalId = vertices.indexOf(goal);
  const costs = vertices.map((vertex, i) => {
    if (followRoads && originId >= 0) return i === originId ? 0 : Infinity;
    return canWalk(origin, vertex, gates) ? distance(origin, vertex) : Infinity;
  });
  const remaining = vertices.map((vertex, i) => {
    if (followRoads && goalId >= 0) return i === goalId ? 0 : Infinity;
    return canWalk(vertex, goal, gates) ? distance(vertex, goal) : Infinity;
  });
  const previous = vertices.map(() => -1);
  const visited = vertices.map(() => false);
  let best = -1, bestCost = Infinity;
  for (;;) {
    let next = -1, low = bestCost;
    for (let i = 0; i < costs.length; i++) {
      if (!visited[i] && costs[i] < low) { next = i; low = costs[i]; }
    }
    if (next < 0) break;
    visited[next] = true;
    if (low + remaining[next] < bestCost) {
      best = next;
      bestCost = low + remaining[next];
    }
    for (const edge of links[next]) {
      if (edge.gateSide && !gates[edge.gateSide]) continue;
      if (visited[edge.next] || low + edge.cost >= costs[edge.next]) continue;
      costs[edge.next] = low + edge.cost;
      previous[edge.next] = next;
    }
  }
  if (best < 0) return [];
  const path = goalId === best ? [] : [goal];
  for (let i = best; i >= 0; i = previous[i]) {
    if (distance(vertices[i], origin) > 0.01) path.push(vertices[i]);
  }
  return path.reverse();
}
