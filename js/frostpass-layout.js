export const frostpassBounds = { w: 1520, h: 2320 };
export const playableBounds = { minX: 345, maxX: 1180, minY: 60, maxY: 2260 };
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
  [0, 704, 236, 44],
  [180, 715, 257, 42],
  [325, 754, 269, 35],
  [470, 820, 265, 26],
  [640, 810, 243, 34],
  [792, 732, 235, 45],
  [916, 736, 268, 30],
  [1060, 772, 303, 20],
  [1176, 750, 310, 17],
  [1294, 788, 300, 22],
  [1450, 810, 273, 27],
  [1600, 865, 260, 44],
  [1735, 820, 250, 34],
  [1850, 785, 288, 26],
  [2000, 797, 277, 36],
  [2138, 828, 245, 42],
  [2320, 795, 217, 50],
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
  return valleyCenterAt(y) + 38 * Math.sin((y - 992) / 141) + 14 * Math.sin((y - 772) / 67);
}

export function riverHalfWidthAt(y) {
  const basin = 1 + 0.52 * smooth(1 - Math.abs(y - 1118) / 160);
  return riverHalfWidth * basin * smooth((y - 750) / 66) * smooth((1655 - y) / 68);
}

export const crossings = [
  { id: 'upper', name: '松坡栈桥', kind: 'timber', y: 830, width: 56 },
  { id: 'center', name: '冷杉石桥', kind: 'stone', y: 1164, width: 69 },
  { id: 'lower', name: '银滩冰渡', kind: 'ford', y: 1548, width: 64 },
].map(crossing => ({
  ...crossing, x: riverCenterAt(crossing.y), span: 2 * riverHalfWidthAt(crossing.y) + 58,
}));

export const passes = [
  { id: 'west-ridge', name: '鸦梁山道', x: 475, y: 1028 },
  { id: 'east-ledge', name: '霜壁栈道', x: 1041, y: 1173 },
];

function rectangle(x1, y1, x2, y2) {
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
}

function wallSegment(a, b, height, thickness, gateSide) {
  return { a, b, height, thickness, gateSide, bounds: rectangle(a.x, a.y, b.x, b.y) };
}

function perimeter(bounds, height, thickness, doorFace) {
  const { minX, minY, maxX, maxY } = bounds;
  const walls = [];
  function edge(vertical, fixed, start, end) {
    const at = value => vertical ? point(fixed, value) : point(value, fixed);
    const doors = doorFace?.vertical === vertical && doorFace?.fixed === fixed ? doorFace.doors : [];
    for (const { center, width, gateSide } of doors) {
      const left = center - width / 2, right = center + width / 2;
      walls.push(wallSegment(at(start), at(left), height, thickness));
      if (gateSide) walls.push(wallSegment(at(left), at(right), 26, thickness, gateSide));
      start = right;
    }
    walls.push(wallSegment(at(start), at(end), height, thickness));
  }
  edge(true, minX, minY, maxY);
  edge(true, maxX, minY, maxY);
  edge(false, minY, minX, maxX);
  edge(false, maxY, minX, maxX);
  return walls;
}

function makeFort(side, name, x, y, direction) {
  const at = (along, across = 0) => point(x + along * direction, y + across);
  const id = side + '-fort';
  const width = 200, depth = 196;
  const bounds = rectangle(x - width / 2, y - depth / 2, x + width / 2, y + depth / 2);
  const gate = { ...at(100), width: 68 };
  const hall = rectangle(x - 88 * direction, y - 70, x - 20 * direction, y + 70);
  const gallery = rectangle(x - 20 * direction, y - 65, x + 16 * direction, y + 65);
  const hallHeight = 43, galleryHeight = 28;
  const doors = [-36, 36].map(across => ({ center: y + across, width: 32 }));
  return {
    id, side, name, x, y, direction, width, depth, bounds, gate, hall, gallery, hallHeight, galleryHeight,
    walls: perimeter(bounds, 30, 8, { vertical: true, fixed: gate.x, doors: [{ center: y, width: gate.width, gateSide: side }] }),
    hallWalls: perimeter(hall, hallHeight, 6, { vertical: true, fixed: at(-20).x, doors }),
    galleryWall: wallSegment(at(12, -17), at(12, 17), 16, 6),
    approach: at(120), yard: at(57),
    entries: [-36, 36].map(across => [at(29, across), at(-6, across), at(-34, across)]),
    commander: { ...at(-65), building: id },
    spawn: { ...at(148, 38 * direction), spread: 15 },
    rally: at(140),
    supply: { ...at(162, 69 * direction), id: side + '-supply', name: name + '补给营', radius: 38 },
    guardPosts: [
      { ...at(70, -21), id: side + '-gate-guard', name: '隘门卫长', range: 87 },
      { ...at(-54, 34), id: side + '-hall-guard', name: '军帐副卫', range: 108, hall: true },
    ],
  };
}

export const forts = {
  p: makeFort('p', '松脊堡', 692, 178, 1),
  e: makeFort('e', '霜砾堡', 865, 2138, -1),
};

function makeTower(id, name, side, x, y, supplyTower = false, bypassSide = 1) {
  const front = side === 'p' ? -1 : 1;
  const bounds = rectangle(x - 40, y - 38, x + 40, y + 38);
  const platform = rectangle(x - 37, y - 35, x + 37, y + 35);
  const opening = rectangle(x - 37, y - 22, x - 15, y + 25);
  const rise = 38;
  return {
    id, name, side, x, y, bounds, platform, opening, rise, supplyTower,
    walls: perimeter(bounds, rise, 5, {
      vertical: false, fixed: y + front * 38, doors: [{ center: x, width: 32 }],
    }),
    upperWalls: perimeter(bounds, 39, 5),
    stair: { id, a: point(x - 26, y + 27), b: { ...point(x - 26, y - 24), floor: id }, width: 20 },
    stairApproach: point(x + 4, y + 29),
    landing: { ...point(x + 2, y - 24), floor: id },
    approach: point(x, y + front * 54),
    entry: point(x, y + front * 25),
    bypass: [point(x + bypassSide * 54, y - 54), point(x + bypassSide * 54, y + 54)],
    sentry: { ...point(x + 24, y + 12), floor: id, range: 52 },
    flag: { id, name, kind: 'tower', owner: side, x: x + 14, y, radius: 22, floor: id, building: id, supplyTower },
  };
}

export const towerBuildings = Object.fromEntries([
  makeTower('pine-beacon', '风钩哨塔', 'p', 1002, 541, false, -1),
  makeTower('slate-beacon', '折岩哨塔', 'e', 636, 1794),
  makeTower('snow-beacon', '雪垛哨塔', 'p', 622, 917),
  makeTower('rime-beacon', '雾凇哨塔', 'e', 926, 1398, false, -1),
  makeTower('drift-guard', '雪门哨塔', 'p', 644, 383, true),
  makeTower('flint-guard', '火石哨塔', 'e', 950, 1957, true, -1),
].map(tower => [tower.id, tower]));

function objective(id, name, kind, owner, x, y, radius, options) {
  return { id, name, kind, owner, x, y, radius, ...options };
}

export const objectives = [
  ...Object.values(towerBuildings).map(tower => tower.flag),
  objective('pine-camp', '松根营地', 'graveyard', 'p', 877, 329, 45),
  objective('shale-camp', '砾尾营地', 'graveyard', 'e', 691, 2004, 45),
  objective('bridge-camp', '谷心救护站', 'graveyard', null, 635, 1133, 44),
  objective('north-frontline', '白杉前哨', 'graveyard', 'p', 618, 661, 43, { frontline: true }),
  objective('south-frontline', '玄石前哨', 'graveyard', 'e', 1008, 1706, 43, { frontline: true }),
  objective('spruce-staging', '雁松营地', 'graveyard', null, 908, 938, 46, { stagingFor: 'p' }),
  objective('meltwater-staging', '冻泉营地', 'graveyard', null, 655, 1406, 46, { stagingFor: 'e' }),
  objective('iron-mine', '铁脊矿场', 'mine', null, 624, 501, 49),
  objective('silver-mine', '银凿矿场', 'mine', null, 1019, 1858, 49),
  objective('bridge-armory', '石桥军械站', 'armory', null, 891, 1178, 48),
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

function valleyTerrain(x, y) {
  const center = valleyCenterAt(y);
  const half = valleyHalfWidthAt(y);
  const floor = profileAt(y, 3);
  const west = x < center;
  const shoulder = Math.abs(x - center) - half;
  const rise = smooth((shoulder + 4) / 144);
  const crag = 25 * Math.sin(y / 46 + x / 57) + 32 * Math.cos(y / 87 + x / 76);
  const crest = 176 + 40 * Math.sin(y / 63 + (west ? 1.6 : 0.2)) + crag;
  const foothills = bump(x, y, 570, 1038, 100, 135, 100)
    + bump(x, y, 961, 1050, 79, 137, 84)
    + bump(x, y, 582, 1260, 101, 116, 89)
    + bump(x, y, 983, 1268, 88, 146, 91);
  const terrace = 6 * Math.sin((x - center) / 79) * Math.cos(y / 177);
  const riverWidth = riverHalfWidthAt(y);
  const riverDistance = Math.abs(x - riverCenterAt(y));
  const trench = riverWidth > 0 ? 14 * smooth((riverWidth + 20 - riverDistance) / 28) : 0;
  const crossing = riverWidth > 0 && crossingAt(y);
  const crossingBlend = crossing ? smooth((crossing.width / 2 - Math.abs(y - crossing.y)) / 14) : 0;
  return floor + terrace + crest * rise + foothills - trench * (1 - crossingBlend);
}

const buildings = [...Object.values(forts), ...Object.values(towerBuildings)];
for (const building of buildings) building.base = valleyTerrain(building.x, building.y);

function valleyGround(x, y) {
  const elevation = valleyTerrain(x, y);
  for (const { base, bounds } of buildings) {
    const edge = Math.max(bounds.minX - x, x - bounds.maxX, bounds.minY - y, y - bounds.maxY);
    if (edge < 27) return base + (elevation - base) * smooth((edge - 7) / 20);
  }
  return elevation;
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

const structures = buildings.map(building => ({
  bounds: building.bounds,
  base: building.base,
  stairs: building.opening,
  walls: building.hall ? [...building.walls, ...building.hallWalls, building.galleryWall] : building.walls,
  slabs: building.hall ? [
    { bounds: building.hall, y: building.base + building.hallHeight },
    { bounds: building.gallery, y: building.base + building.galleryHeight },
  ] : [{ bounds: building.platform, opening: building.opening, y: building.base + building.rise }],
}));
const bothOpen = { p: true, e: true };
const byId = Object.fromEntries(objectives.map(node => [node.id, node]));
const bridgeEnds = crossings.map(crossing => ({
  p: point(crossing.x - crossing.span / 2, crossing.y),
  e: point(crossing.x + crossing.span / 2, crossing.y),
}));

const roads = [];
const footpaths = [];
function addRoad(a, b, width = 34) {
  roads.push({ a, b, width });
}

function addFootpath(a, b, options) {
  footpaths.push({ a, b, ...options });
}

for (const [i, ends] of bridgeEnds.entries()) {
  addRoad(ends.p, ends.e, i === 1 ? 60 : 45);
}
for (const fort of Object.values(forts)) {
  addRoad(fort.approach, fort.rally, 43);
  addRoad(fort.rally, fort.spawn, 42);
  addRoad(fort.spawn, fort.supply, 31);
  addFootpath(fort.approach, fort.yard, { gateSide: fort.side });
  for (const [court, gallery, hall] of fort.entries) {
    addFootpath(fort.yard, court);
    addFootpath(court, gallery);
    addFootpath(gallery, hall);
    addFootpath(hall, fort.commander);
  }
}
for (const tower of Object.values(towerBuildings)) {
  const { approach, entry, bypass, stairApproach, stair, landing, flag, side } = tower;
  addFootpath(bypass[side === 'p' ? 0 : 1], approach);
  addFootpath(approach, entry);
  addFootpath(entry, stairApproach);
  addFootpath(stairApproach, stair.a);
  addFootpath(stair.a, stair.b, { stair: true });
  addFootpath(stair.b, landing);
  addFootpath(landing, flag);
}

const [upper, middle, lower] = bridgeEnds;
const northFork = point(837, 395);
const northBank = point(649, 760);
const southBank = point(708, 1710);

function addTrail(points, width) {
  for (let i = 1; i < points.length; i++) addRoad(points[i - 1], points[i], width);
}

const { 'drift-guard': drift, 'pine-beacon': pine, 'snow-beacon': snowBank, 'rime-beacon': rime,
  'slate-beacon': slate, 'flint-guard': flint } = towerBuildings;
addTrail([forts.p.spawn, byId['pine-camp'], northFork, point(725, 392), ...drift.bypass,
  byId['iron-mine'], point(618, 577), byId['north-frontline'], northBank, upper.p], 43);
addTrail([northFork, point(974, 425), ...pine.bypass, point(948, 690), point(833, 786), upper.e], 35);

addTrail([upper.p, ...snowBank.bypass, point(656, 973), point(688, 1044), byId['bridge-camp'], middle.p], 43);
addTrail([upper.e, point(830, 888), byId['spruce-staging'], point(887, 1041), byId['bridge-armory'], middle.e], 43);
addTrail([byId['bridge-camp'], point(677, 1248), point(646, 1318), byId['meltwater-staging'],
  point(688, 1479), lower.p], 43);
addTrail([byId['bridge-armory'], point(897, 1260), ...rime.bypass, point(872, 1494), lower.e], 41);
addTrail([snowBank.bypass[0], snowBank.approach, point(568, 863), point(520, 952), passes[0], point(485, 1102), point(492, 1240),
  point(518, 1301), point(554, 1350), byId['meltwater-staging']], 26);
addTrail([byId['spruce-staging'], point(983, 967), point(1018, 1048), passes[1], point(1056, 1268),
  point(1033, 1338), point(1024, 1410), point(980, 1452), rime.approach, rime.bypass[1]], 28);

addTrail([lower.p, point(728, 1639), southBank, ...slate.bypass, point(673, 1910),
  byId['shale-camp'], forts.e.spawn], 44);
addTrail([lower.e, point(912, 1620), byId['south-frontline'], point(1007, 1784), byId['silver-mine'],
  ...flint.bypass, point(857, 1985), byId['shale-camp']], 39);

export const roadSegments = roads;

export function contains(bounds, point, inset = 0) {
  return point.x >= bounds.minX + inset && point.x <= bounds.maxX - inset
    && point.y >= bounds.minY + inset && point.y <= bounds.maxY - inset;
}

export function elevationAt(x, y, entity) {
  if (entity?.ramp) {
    const { base, rise, stair: { a, b } } = towerBuildings[entity.ramp];
    return base + rise * unitFraction((y - a.y) / (b.y - a.y));
  }
  const tower = towerBuildings[entity?.floor];
  return tower ? tower.base + tower.rise : groundAt(x, y);
}

// Entry fraction for a segment crossing a wall's thickness or the stairwell opening.
function enters(a, b, box, padding) {
  const left = box.minX - padding, right = box.maxX + padding;
  const top = box.minY - padding, bottom = box.maxY + padding;
  if (Math.max(a.x, b.x) < left || Math.min(a.x, b.x) > right
      || Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  const nearX = dx ? ((dx > 0 ? left : right) - a.x) / dx : 0;
  const farX = dx ? ((dx > 0 ? right : left) - a.x) / dx : 1;
  const nearY = dy ? ((dy > 0 ? top : bottom) - a.y) / dy : 0;
  const farY = dy ? ((dy > 0 ? bottom : top) - a.y) / dy : 1;
  const entry = Math.max(0, nearX, nearY);
  return entry <= Math.min(1, farX, farY) ? entry : null;
}

export function canWalk(a, b, gates = bothOpen) {
  const { minX, maxX, minY, maxY } = playableBounds;
  if (a.ramp || b.ramp || (a.floor || null) !== (b.floor || null)) return false;
  if (a.floor) {
    const tower = towerBuildings[a.floor];
    return !!tower && contains(tower.platform, a) && contains(tower.platform, b)
      && enters(a, b, tower.opening, 1) === null;
  }
  if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) return false;
  for (const structure of structures) {
    if (enters(a, b, structure.bounds, 7) === null) continue;
    if (structure.stairs && enters(a, b, structure.stairs, 1) !== null) return false;
    for (const wall of structure.walls) {
      if (wall.gateSide && gates[wall.gateSide]) continue;
      if (enters(a, b, wall.bounds, wall.thickness / 2 + 2) !== null) return false;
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
  for (const structure of structures) {
    if (enters(a, b, structure.bounds, 5) === null) continue;
    for (const slab of structure.slabs) {
      if ((height >= slab.y) === (targetHeight >= slab.y)) continue;
      const t = (slab.y - height) / (targetHeight - height);
      const cross = point(x + (tx - x) * t, y + (ty - y) * t);
      if (contains(slab.bounds, cross) && (!slab.opening || !contains(slab.opening, cross))) return false;
    }
    for (const wall of structure.walls) {
      if (wall.gateSide && gates[wall.gateSide]) continue;
      const t = enters(a, b, wall.bounds, wall.thickness / 2);
      if (t === null) continue;
      if (height + (targetHeight - height) * t < structure.base + wall.height) return false;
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

const segments = [...roads, ...footpaths];
const vertices = [...new Set(segments.flatMap(({ a, b }) => [a, b]))];
const roadVertices = new Set(roads.flatMap(({ a, b }) => [a, b]));
const links = vertices.map(() => []);
for (const { a, b, gateSide, stair, width } of segments) {
  if (!stair && !canWalk(a, b, bothOpen)) continue;
  const start = vertices.indexOf(a), end = vertices.indexOf(b);
  const edge = { cost: distance(a, b) + (stair ? 24 : 0), gateSide, foot: !width };
  links[start].push({ next: end, ...edge });
  links[end].push({ next: start, ...edge });
}

export function routeBetween(origin, goal, gates = bothOpen, followRoads = false) {
  if (!followRoads && canWalk(origin, goal, gates)) return [goal];
  const originId = vertices.indexOf(origin), goalId = vertices.indexOf(goal);
  const costs = vertices.map((vertex, i) => {
    if (followRoads && !roadVertices.has(vertex)) return Infinity;
    if (followRoads && originId >= 0) return i === originId ? 0 : Infinity;
    return canWalk(origin, vertex, gates) ? distance(origin, vertex) : Infinity;
  });
  const remaining = vertices.map((vertex, i) => {
    if (followRoads && !roadVertices.has(vertex)) return Infinity;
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
      if (followRoads && edge.foot) continue;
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
