export const frostpassBounds = { w: 1520, h: 2320 };
export const playableBounds = { minX: 345, maxX: 1180, minY: 60, maxY: 2260 };
export const riverHalfWidth = 24;

const { w, h } = frostpassBounds;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const point = (x, y) => ({ x, y });
const unitFraction = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const t = unitFraction(value);
  return t * t * (3 - 2 * t);
};

// y, center x, half-width, and base elevation of each glacial valley section.
const valleySections = [
  [0, 662, 205, 73], [167, 685, 231, 65], [310, 741, 247, 57],
  [458, 792, 250, 42], [616, 783, 238, 33], [730, 752, 222, 37],
  [864, 741, 279, 25], [1008, 758, 333, 14], [1158, 775, 348, 12],
  [1310, 795, 278, 22], [1470, 832, 245, 34], [1615, 848, 224, 37],
  [1750, 817, 284, 25], [1870, 805, 295, 22], [2020, 811, 268, 31],
  [2144, 864, 253, 46], [2320, 889, 219, 56],
];

function profileAt(sections, y, column) {
  if (y <= sections[0][0]) return sections[0][column];
  for (let i = 1; i < sections.length; i++) {
    const end = sections[i];
    if (y > end[0]) continue;
    const start = sections[i - 1];
    const t = smooth((y - start[0]) / (end[0] - start[0]));
    return start[column] + (end[column] - start[column]) * t;
  }
  return sections.at(-1)[column];
}

export const valleyCenterAt = y => profileAt(valleySections, y, 1);
export const valleyHalfWidthAt = y => profileAt(valleySections, y, 2);
const valleyFloorAt = y => profileAt(valleySections, y, 3);

// The ice channel cuts across the valley floor independently of the mountain walls.
const riverSections = [
  [738, 680, 0], [807, 707, 16], [858, 728, riverHalfWidth], [948, 780, 29],
  [1045, 836, 36], [1122, 827, 41], [1240, 769, 35], [1322, 759, 27],
  [1410, 773, 23], [1504, 809, 26], [1578, 840, 22], [1628, 851, 11], [1680, 829, 0],
];

export const riverCenterAt = y => profileAt(riverSections, y, 1);
export const riverHalfWidthAt = y => profileAt(riverSections, y, 2);

export const crossings = [
  { id: 'upper', name: '松坡栈桥', kind: 'timber', y: 858, width: 48, bank: 30 },
  { id: 'center', name: '冷杉石桥', kind: 'stone', y: 1122, width: 58, bank: 38 },
  { id: 'lower', name: '银滩冰渡', kind: 'ford', y: 1568, width: 69, bank: 27 },
].map(crossing => ({
  ...crossing, x: riverCenterAt(crossing.y), span: 2 * (riverHalfWidthAt(crossing.y) + crossing.bank),
}));

export const passes = [
  { id: 'west-ridge', name: '鸦梁山道', x: 507, y: 1041 },
  { id: 'east-ledge', name: '霜壁栈道', x: 1076, y: 1142 },
];
export const ledgeBoardwalk = [point(1049, 1047), point(1065, 1090), passes[1], point(1069, 1205), point(1058, 1255)];
const ledgeSegments = ledgeBoardwalk.slice(1).map((b, i) => ({ a: ledgeBoardwalk[i], b }));
const ledgeX = ledgeBoardwalk.map(point => point.x);
const ledgeBounds = rectangle(Math.min(...ledgeX), ledgeBoardwalk[0].y, Math.max(...ledgeX), ledgeBoardwalk.at(-1).y);
const ledgeBlendRadius = 35;

function rectangle(x1, y1, x2, y2) {
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
}

export function beveledFootprint({ minX, minY, maxX, maxY }, bevel) {
  return [
    point(minX + bevel, minY), point(maxX - bevel, minY),
    point(maxX, minY + bevel), point(maxX, maxY - bevel),
    point(maxX - bevel, maxY), point(minX + bevel, maxY),
    point(minX, maxY - bevel), point(minX, minY + bevel),
  ];
}

function wallSegment(a, b, height, thickness, gateSide) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const wall = { a, b, height, thickness, gateSide, bounds: rectangle(a.x, a.y, b.x, b.y) };
  if (dx && dy) {
    const length = Math.hypot(dx, dy);
    wall.diagonal = { ux: dx / length, uy: dy / length, bounds: rectangle(0, 0, length, 0) };
  }
  return wall;
}

function perimeter(bounds, height, thickness, doorFace, bevel = 0) {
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
  edge(true, minX, minY + bevel, maxY - bevel);
  edge(true, maxX, minY + bevel, maxY - bevel);
  edge(false, minY, minX + bevel, maxX - bevel);
  edge(false, maxY, minX + bevel, maxX - bevel);
  if (bevel) {
    const corners = beveledFootprint(bounds, bevel);
    for (let i = 1; i < corners.length; i += 2) {
      walls.push(wallSegment(corners[i], corners[(i + 1) % corners.length], height, thickness));
    }
  }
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
  const galleryPosts = [-57, -13, 13, 57].map(across => at(13, across));
  const doors = [-36, 36].map(across => ({ center: y + across, width: 32 }));
  const bastions = [
    [81, -71, 36, 37, side === 'p' ? 55 : 63], [81, 71, 36, 37, side === 'p' ? 55 : 63],
    [-81, -84, 33, 24, side === 'p' ? 46 : 43], [-81, 84, 33, 24, side === 'p' ? 39 : 48],
  ].map(([along, across, width, depth, height]) => {
    const center = at(along, across);
    const footprint = rectangle(center.x - width / 2, center.y - depth / 2, center.x + width / 2, center.y + depth / 2);
    const bevel = depth * 0.24;
    return { ...center, width, depth, height, walls: perimeter(footprint, height, 1, null, bevel) };
  });
  return {
    id, side, name, x, y, direction, width, depth, bounds, gate, hall, gallery, hallHeight, galleryHeight,
    bastions, galleryPosts,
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
  p: makeFort('p', '松脊堡', 596, 167, 1),
  e: makeFort('e', '霜砾堡', 925, 2144, -1),
};

function makeTower(id, name, side, x, y, supplyTower = false, bypassSide = 1) {
  const front = side === 'p' ? -1 : 1;
  const bounds = rectangle(x - 40, y - 38, x + 40, y + 38);
  const platform = rectangle(x - 37, y - 35, x + 37, y + 35);
  const opening = rectangle(x - 37, y - 22, x - 15, y + 25);
  const bevel = side === 'p' ? 16 : 13;
  const platformBevel = bevel - 3;
  const rise = 38;
  return {
    id, name, side, x, y, bounds, platform, opening, bevel, platformBevel, rise, supplyTower,
    walls: perimeter(bounds, rise, 5, {
      vertical: false, fixed: y + front * 38, doors: [{ center: x, width: 32 }],
    }, bevel),
    upperWalls: perimeter(bounds, 32, 5, null, bevel),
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
  makeTower('pine-beacon', '风钩哨塔', 'p', 966, 565, false, -1),
  makeTower('slate-beacon', '折岩哨塔', 'e', 656, 1739),
  makeTower('snow-beacon', '雪垛哨塔', 'p', 610, 790),
  makeTower('rime-beacon', '雾凇哨塔', 'e', 961, 1445, false, -1),
  makeTower('drift-guard', '雪门哨塔', 'p', 754, 355, true, -1),
  makeTower('flint-guard', '火石哨塔', 'e', 946, 1946, true, -1),
].map(tower => [tower.id, tower]));

function objective(id, name, kind, owner, x, y, radius, options) {
  return { id, name, kind, owner, x, y, radius, ...options };
}

export const objectives = [
  ...Object.values(towerBuildings).map(tower => tower.flag),
  objective('pine-camp', '松根营地', 'graveyard', 'p', 831, 297, 45),
  objective('shale-camp', '砾尾营地', 'graveyard', 'e', 756, 1970, 45),
  objective('bridge-camp', '谷心救护站', 'graveyard', null, 678, 1086, 44),
  objective('north-frontline', '白杉前哨', 'graveyard', 'p', 651, 653, 43, { frontline: true }),
  objective('south-frontline', '玄石前哨', 'graveyard', 'e', 978, 1700, 43, { frontline: true }),
  objective('spruce-staging', '雁松营地', 'graveyard', null, 924, 933, 46, { stagingFor: 'p' }),
  objective('meltwater-staging', '冻泉营地', 'graveyard', null, 653, 1345, 46, { stagingFor: 'e' }),
  objective('iron-mine', '铁脊矿场', 'mine', null, 600, 505, 49),
  objective('silver-mine', '银凿矿场', 'mine', null, 1043, 1830, 49),
  objective('bridge-armory', '石桥军械站', 'armory', null, 933, 1148, 48),
];

export const mineEntrances = {
  'iron-mine': { x: 532, y: 507, facing: 1 },
  'silver-mine': { x: 1111, y: 1841, facing: -1 },
};
const mineCuts = Object.values(mineEntrances).map(({ x, y, facing }) => [x + facing * 6, y, 36, 26, 25]);

export function iceAt(x, y) {
  const half = riverHalfWidthAt(y);
  return half > 0 && Math.abs(x - riverCenterAt(y)) <= half;
}

function crossingAt(x, y) {
  return crossings.find(crossing => Math.abs(y - crossing.y) <= crossing.width / 2
    && Math.abs(x - crossing.x) <= crossing.span / 2);
}

function bump(x, y, cx, cy, rx, ry, height) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return height * smooth(1 - dx * dx - dy * dy);
}

// Broad terraces sit beneath narrower rock ribs, leaving the side trails in the saddles.
const landforms = [
  [580, 156, 251, 186, 33], [941, 357, 136, 171, 32], [468, 504, 111, 137, 70],
  [553, 684, 74, 104, 49], [1026, 707, 95, 151, 74],
  [575, 1006, 108, 151, 104], [994, 1020, 72, 119, 96], [1124, 1142, 77, 139, 52],
  [688, 1088, 125, 133, 14], [578, 1252, 93, 133, 78], [996, 1261, 81, 141, 94],
  [607, 1540, 112, 146, 88], [1114, 1547, 102, 147, 88],
  [575, 1709, 99, 179, 52], [1155, 1842, 114, 138, 64], [967, 2189, 206, 163, 28],
];
const ford = crossings.find(crossing => crossing.kind === 'ford');

function valleyTerrain(x, y) {
  const center = valleyCenterAt(y);
  const half = valleyHalfWidthAt(y);
  const floor = valleyFloorAt(y);
  const west = x < center ? 1 : -1;
  const shoulder = Math.abs(x - center) - half;
  const gully = 16 * Math.sin(y / 77 + west) + 10 * Math.cos(y / 31 + x / 39);
  const rise = smooth((shoulder + gully * 0.33) / 133);
  const fault = Math.abs(Math.sin(y / 113 - west * x / 207 + Math.sin(y / 263)));
  const crest = 144 + 88 * fault + 22 * Math.cos(y / 189 + west * x / 119) + gully;
  const foothills = landforms.reduce((height, feature) => height + bump(x, y, ...feature), 0);
  const moraine = 4.8 * Math.sin((x + y * 0.44) / 43) + 3.5 * Math.cos(y / 79 - x / 65);
  const riverWidth = riverHalfWidthAt(y);
  const riverDistance = Math.abs(x - riverCenterAt(y));
  const trench = (23 + 0.40 * riverWidth) * smooth(riverWidth / 17)
    * smooth((riverWidth + 25 - riverDistance) / 37);
  const fordCut = 0.10 + 0.90 * smooth((Math.abs(y - ford.y) - ford.width * 0.39) / 34);
  const quarry = mineCuts.reduce((depth, cut) => depth + bump(x, y, ...cut), 0);
  return floor + moraine + crest * rise + foothills - trench * fordCut - quarry;
}

const buildings = [...Object.values(forts), ...Object.values(towerBuildings)];
for (const building of buildings) building.base = valleyTerrain(building.x, building.y);

function valleyGround(x, y) {
  const elevation = valleyTerrain(x, y);
  for (const { base, bounds } of buildings) {
    const edge = Math.max(bounds.minX - x, x - bounds.maxX, bounds.minY - y, y - bounds.maxY);
    if (edge < 39) return base + (elevation - base) * smooth((edge - 8) / 31);
  }
  if (contains(ledgeBounds, { x, y }, -ledgeBlendRadius)) {
    // Cut a shelf across the slope so the planks sit on both sides of the trail.
    let closest = ledgeBlendRadius, trailX, trailY;
    for (const { a, b } of ledgeSegments) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const along = unitFraction(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy));
      const tx = a.x + along * dx, ty = a.y + along * dy;
      const gap = Math.hypot(x - tx, y - ty);
      if (gap >= closest) continue;
      closest = gap;
      trailX = tx;
      trailY = ty;
    }
    if (closest < ledgeBlendRadius) {
      const trail = valleyTerrain(trailX, trailY);
      return trail + (elevation - trail) * smooth((closest - 18) / (ledgeBlendRadius - 18));
    }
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
for (let y = 0; y <= h; y++) valleyFloors[y] = valleyFloorAt(y);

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
  walls: building.hall ? [
    ...building.walls, ...building.hallWalls, building.galleryWall, ...building.bastions.flatMap(bastion => bastion.walls),
    ...building.galleryPosts.map(({ x, y }) => wallSegment(point(x, y - 1), point(x, y + 1), building.galleryHeight, 5)),
  ] : building.walls,
  slabs: building.hall ? [
    { bounds: building.hall, y: building.base + building.hallHeight },
    { bounds: building.gallery, y: building.base + building.galleryHeight },
  ] : [{ bounds: building.platform, bevel: building.platformBevel, opening: building.opening, y: building.base + building.rise }],
}));
const bothOpen = { p: true, e: true };
const byId = Object.fromEntries(objectives.map(node => [node.id, node]));
const bridgeEnds = crossings.map(crossing => ({
  p: point(crossing.x - crossing.span / 2, crossing.y),
  e: point(crossing.x + crossing.span / 2, crossing.y),
}));
const bridgeHeights = Object.fromEntries(crossings.map((crossing, i) => [
  crossing.id, [bridgeEnds[i].p, bridgeEnds[i].e].map(bank => groundAt(bank.x, bank.y)),
]));

export function bridgeDeckAt(crossing, x) {
  const [west, east] = bridgeHeights[crossing.id];
  const fraction = unitFraction((x - crossing.x) / crossing.span + 0.5);
  return west + (east - west) * fraction + 0.6;
}

const roads = [];
const footpaths = [];
function addRoad(a, b, width = 34) {
  roads.push({ a, b, width });
}

function addFootpath(a, b, options) {
  footpaths.push({ a, b, ...options });
}

for (const [i, ends] of bridgeEnds.entries()) {
  addRoad(ends.p, ends.e, crossings[i].width - 5);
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

function addTrail(points, width) {
  for (let i = 1; i < points.length; i++) addRoad(points[i - 1], points[i], width);
}

const { 'drift-guard': drift, 'pine-beacon': pine, 'snow-beacon': snowBank, 'rime-beacon': rime,
  'slate-beacon': slate, 'flint-guard': flint } = towerBuildings;
addTrail([forts.p.spawn, point(719, 270), ...drift.bypass, point(630, 449), byId['iron-mine'],
  point(630, 578), byId['north-frontline'], ...snowBank.bypass, upper.p], 43);
addTrail([forts.p.spawn, byId['pine-camp'], point(853, 389), point(839, 483), ...pine.bypass,
  point(896, 696), point(839, 783), upper.e], 39);

const centerCamp = byId['bridge-camp'], armory = byId['bridge-armory'];
const spruce = byId['spruce-staging'], meltwater = byId['meltwater-staging'];
addTrail([upper.p, point(659, 920), point(698, 988), centerCamp, middle.p], 46);
addTrail([upper.e, point(851, 881), spruce, point(936, 1024), armory, middle.e], 41);
addTrail([centerCamp, point(692, 1191), point(677, 1270), meltwater, point(711, 1470), lower.p], 43);
addTrail([armory, point(894, 1257), point(881, 1324), ...rime.bypass, lower.e], 40);
addTrail([snowBank.bypass[0], snowBank.approach, point(557, 735), point(516, 849), point(490, 953),
  passes[0], point(485, 1146), point(498, 1223), point(545, 1325), meltwater], 26);
addTrail([spruce, point(974, 900), point(1033, 938), point(1061, 988), ...ledgeBoardwalk,
  point(1061, 1357), point(1017, 1499),
  rime.approach, rime.bypass[1]], 28);

addTrail([lower.p, point(752, 1623), ...slate.bypass, point(712, 1877), byId['shale-camp'], forts.e.spawn], 44);
addTrail([lower.e, point(925, 1628), byId['south-frontline'], point(1027, 1764), byId['silver-mine'],
  point(1007, 1884), ...flint.bypass, byId['shale-camp']], 39);

export const roadSegments = roads;

export function contains(bounds, point, inset = 0) {
  return point.x >= bounds.minX + inset && point.x <= bounds.maxX - inset
    && point.y >= bounds.minY + inset && point.y <= bounds.maxY - inset;
}

export function containsBeveled(bounds, bevel, location) {
  return contains(bounds, location) && Math.min(location.x - bounds.minX, bounds.maxX - location.x)
    + Math.min(location.y - bounds.minY, bounds.maxY - location.y) >= bevel;
}

export function elevationAt(x, y, entity) {
  if (entity?.ramp) {
    const { base, rise, stair: { a, b } } = towerBuildings[entity.ramp];
    return base + rise * unitFraction((y - a.y) / (b.y - a.y));
  }
  const tower = towerBuildings[entity?.floor];
  if (tower) return tower.base + tower.rise;
  const ground = groundAt(x, y);
  const crossing = crossingAt(x, y);
  return crossing && crossing.kind !== 'ford' ? Math.max(ground, bridgeDeckAt(crossing, x)) : ground;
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

function entersWall(a, b, wall, padding) {
  const broad = enters(a, b, wall.bounds, padding * (wall.diagonal ? Math.SQRT2 : 1));
  if (broad === null || !wall.diagonal) return broad;
  const { ux, uy, bounds } = wall.diagonal;
  const local = location => {
    const x = location.x - wall.a.x, y = location.y - wall.a.y;
    return point(x * ux + y * uy, y * ux - x * uy);
  };
  return enters(local(a), local(b), bounds, padding);
}

export function canWalk(a, b, gates = bothOpen) {
  const { minX, maxX, minY, maxY } = playableBounds;
  if (a.ramp || b.ramp || (a.floor || null) !== (b.floor || null)) return false;
  if (a.floor) {
    const tower = towerBuildings[a.floor];
    return !!tower && containsBeveled(tower.platform, tower.platformBevel, a)
      && containsBeveled(tower.platform, tower.platformBevel, b)
      && enters(a, b, tower.opening, 1) === null;
  }
  if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) return false;
  for (const structure of structures) {
    if (enters(a, b, structure.bounds, 7) === null) continue;
    if (structure.stairs && enters(a, b, structure.stairs, 1) !== null) return false;
    for (const wall of structure.walls) {
      if (wall.gateSide && gates[wall.gateSide]) continue;
      if (entersWall(a, b, wall, wall.thickness / 2 + 2) !== null) return false;
    }
  }
  const steps = Math.max(1, Math.ceil(distance(a, b) / 12));
  for (let i = 1; i <= steps; i++) {
    const x = a.x + (b.x - a.x) * i / steps;
    const y = a.y + (b.y - a.y) * i / steps;
    if (groundAt(x, y) - valleyFloors[Math.round(y)] > 62) return false;
    if (iceAt(x, y) && !crossingAt(x, y)) return false;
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
      if (containsBeveled(slab.bounds, slab.bevel ?? 0, cross)
          && (!slab.opening || !contains(slab.opening, cross))) return false;
    }
    for (const wall of structure.walls) {
      if (wall.gateSide && gates[wall.gateSide]) continue;
      const t = entersWall(a, b, wall, wall.thickness / 2);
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
