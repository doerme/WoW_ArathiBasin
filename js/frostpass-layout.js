import { groundSamplesClear, groundSlope } from './ground-slope.js';

export const frostpassBounds = { w: 1760, h: 2720 };
export const playableBounds = { minX: 84, maxX: 1270, minY: 60, maxY: 2645 };
export const frostpassExpansion = 2;
export const frostpassScale = Math.sqrt(17 / 7) * 1.12 * frostpassExpansion;

const { w, h } = frostpassBounds;
// Reference elevations use the simulation's three world units per yard, with a common datum.
const datumYards = 20;
const worldUnitsPerYard = 3;
const heightForYards = yards => Math.round((yards - datumYards) * worldUnitsPerYard / frostpassScale);
export const yardsForHeight = height => datumYards + height * frostpassScale / worldUnitsPerYard;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const point = (x, y) => ({ x, y });
const unitFraction = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const t = unitFraction(value);
  return t * t * (3 - 2 * t);
};
const grades = new Map();
function atGrade(location, elevation) {
  grades.set(location, elevation);
  return location;
}

const waypoint = (x, y, elevation) => atGrade(point(x, y), elevation);

const bridgeStart = waypoint(817, 291, 167), bridgeEnd = waypoint(884, 467, 134);
const bridgeSpan = distance(bridgeStart, bridgeEnd);
const bridgeAxis = point((bridgeEnd.x - bridgeStart.x) / bridgeSpan, (bridgeEnd.y - bridgeStart.y) / bridgeSpan);
export const northBridge = {
  id: 'pine-bridge', name: '松脊大桥', a: bridgeStart, b: bridgeEnd, span: bridgeSpan, width: 54,
  x: (bridgeStart.x + bridgeEnd.x) / 2, y: (bridgeStart.y + bridgeEnd.y) / 2, focusRange: 1.6,
};

function bridgeAlong(x, y) {
  return ((x - bridgeStart.x) * bridgeAxis.x + (y - bridgeStart.y) * bridgeAxis.y) / bridgeSpan;
}

function bridgeAcross(x, y) {
  return (y - bridgeStart.y) * bridgeAxis.x - (x - bridgeStart.x) * bridgeAxis.y;
}

export function northBridgePoint(fraction, offset = 0) {
  return point(bridgeStart.x + fraction * bridgeSpan * bridgeAxis.x - offset * bridgeAxis.y,
    bridgeStart.y + fraction * bridgeSpan * bridgeAxis.y + offset * bridgeAxis.x);
}

export function onNorthBridge(x, y) {
  const halfWidth = northBridge.width / 2;
  if (x < bridgeStart.x - halfWidth || x > bridgeEnd.x + halfWidth
      || y < bridgeStart.y - halfWidth || y > bridgeEnd.y + halfWidth) return false;
  const along = bridgeAlong(x, y);
  return along >= -1e-6 && along <= 1 + 1e-6 && Math.abs(bridgeAcross(x, y)) <= halfWidth;
}

export function bridgeDeckAt(x, y) {
  const start = grades.get(bridgeStart);
  return start + (grades.get(bridgeEnd) - start) * unitFraction(bridgeAlong(x, y));
}

// y, center x, half-width, and base elevation of each glacial valley section.
const valleySections = [
  [0, 638, 206, 168], [205, 670, 243, 166], [330, 713, 256, 148],
  [470, 755, 220, 119], [605, 779, 201, 78], [735, 789, 209, 48],
  [855, 763, 258, 36], [955, 758, 230, 34], [1060, 746, 305, 24],
  [1200, 762, 354, 20], [1320, 781, 365, 18], [1435, 785, 343, 21],
  [1550, 815, 281, 30], [1640, 839, 233, 36], [1720, 854, 217, 39],
  [1810, 842, 253, 30], [1940, 835, 308, 28], [2060, 822, 325, 35],
  [2140, 803, 317, 56], [2240, 822, 280, 111], [2320, 859, 265, 164],
  [2410, 903, 250, 200], [2600, 915, 233, 210], [2720, 888, 178, 239],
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

const pineGorge = atGrade({ id: 'pine-gorge', name: '松脊关道', x: 836, y: 594 }, 86);
export const passes = [
  atGrade({ id: 'west-ridge', name: '鸦梁山道', x: 483, y: 1172 }, 73),
  atGrade({ id: 'east-ledge', name: '霜壁栈道', x: 1125, y: 1295 }, 67),
  pineGorge,
];
export const ledgeBoardwalk = [
  waypoint(1082, 1177, 54), waypoint(1108, 1235, 63), passes[1],
  waypoint(1116, 1366, 61), waypoint(1085, 1422, 53),
];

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

function makeFort(side, name, x, y, direction, { width, depth, base, spawn, rally, supply }) {
  const alongScale = width / 200;
  const acrossScale = depth / 196;
  const at = (along, across = 0) => point(x + along * alongScale * direction, y + across * acrossScale);
  const footprint = (left, top, right, bottom) => {
    const a = at(left, top), b = at(right, bottom);
    return rectangle(a.x, a.y, b.x, b.y);
  };
  const id = side + '-fort';
  const bounds = rectangle(x - width / 2, y - depth / 2, x + width / 2, y + depth / 2);
  const gate = { ...at(100), width: 68 * acrossScale };
  const hall = footprint(-88, -70, -20, 70);
  const gallery = footprint(-20, -65, 16, 65);
  const masonry = side === 'p';
  const hallHeight = masonry ? 44 : 54;
  const galleryHeight = masonry ? 28 : 33;
  const galleryPosts = [-57, -13, 13, 57].map(across => at(13, across));
  const doors = [-36, 36].map(across => ({ center: at(-20, across).y, width: 32 * acrossScale }));
  const corners = masonry ? [
    [80, -72, 35, 33, 51], [80, 72, 35, 33, 51], [-80, -85, 31, 23, 43], [-80, 85, 31, 23, 43],
  ] : [
    [78, -69, 39, 34, 61], [79, 70, 42, 37, 73], [-80, -86, 34, 24, 49], [-76, 85, 33, 25, 55],
  ];
  const bastions = corners.map(([along, across, span, length, height]) => {
    const center = at(along, across);
    const width = span * alongScale, depth = length * acrossScale;
    const bounds = rectangle(center.x - width / 2, center.y - depth / 2, center.x + width / 2, center.y + depth / 2);
    const bevel = depth * 0.24;
    return { ...center, width, depth, height, walls: perimeter(bounds, height, 1, null, bevel) };
  });
  return {
    id, side, name, x, y, direction, width, depth, base, bounds, gate, hall, gallery, hallHeight, galleryHeight,
    bastions, galleryPosts,
    walls: perimeter(bounds, masonry ? 32 : 35, 8, {
      vertical: true, fixed: gate.x, doors: [{ center: y, width: gate.width, gateSide: side }],
    }),
    hallWalls: perimeter(hall, hallHeight, 6, { vertical: true, fixed: at(-20).x, doors }),
    galleryWall: wallSegment(at(12, -17), at(12, 17), 16, 6),
    approach: at(120), yard: at(57),
    entries: [-36, 36].map(across => [at(29, across), at(-6, across), at(-34, across)]),
    commander: { ...at(-65), building: id },
    spawn: { ...point(...spawn), spread: 15 },
    rally: point(...rally),
    supply: { ...point(...supply), id: side + '-supply', name: name + '补给营', radius: 38 },
    guardPosts: [
      { ...at(82, -32), id: side + '-gate-guard', name: '隘门卫长', range: 87 },
      { ...at(-28, 36), id: side + '-hall-guard', name: '军帐副卫', range: 108, hall: true },
    ],
  };
}

export const forts = {
  p: makeFort('p', '松脊堡', 580, 205, 1, {
    width: 220, depth: 200, base: heightForYards(220), spawn: [777, 251], rally: [737, 205], supply: [744, 277],
  }),
  e: makeFort('e', '霜砾堡', 965, 2390, -1, {
    width: 280, depth: 256, base: heightForYards(260), spawn: [767, 2344], rally: [776, 2390], supply: [751, 2308],
  }),
};

const towerDimensions = {
  p: {
    front: { width: 88, depth: 80, rise: 42, upperHeight: 30, roofRise: 0 },
    rear: { width: 84, depth: 76, rise: 32, upperHeight: 20, roofRise: 0 },
  },
  e: {
    front: { width: 76, depth: 72, rise: 44, upperHeight: 32, roofRise: 34 },
    rear: { width: 58, depth: 54, rise: 31, upperHeight: 23, roofRise: 24 },
  },
};

function makeTower(id, name, side, x, y, { base, crownYards, supplyTower = false, bypassSide = 1, front = side === 'p' ? -1 : 1 }) {
  const { width, depth, rise, upperHeight, roofRise } = towerDimensions[side][supplyTower ? 'rear' : 'front'];
  const scaleX = width / 80, scaleY = depth / 76;
  const at = (dx, dy) => point(x + dx * scaleX, y + dy * scaleY);
  const footprint = (left, top, right, bottom) => {
    const a = at(left, top), b = at(right, bottom);
    return rectangle(a.x, a.y, b.x, b.y);
  };
  const bounds = rectangle(x - width / 2, y - depth / 2, x + width / 2, y + depth / 2);
  const platform = footprint(-37, -35, 37, 35);
  const opening = footprint(-37, -22, -15, 25);
  const bevel = (side === 'p' ? 16 : 13) * scaleX;
  const platformBevel = bevel - 3 * scaleX;
  const crown = rise + upperHeight + (side === 'p' ? 15 : roofRise + 5);
  if (crownYards !== undefined) base = heightForYards(crownYards) - crown;
  const door = { x, y: y + front * depth / 2, width: 40 * scaleX, front };
  return {
    id, name, side, x, y, base, bounds, door, platform, opening, bevel, platformBevel, rise, roofRise,
    crownElevation: base + crown, supplyTower,
    walls: perimeter(bounds, rise, 5, {
      vertical: false, fixed: door.y, doors: [{ center: x, width: door.width }],
    }, bevel),
    upperWalls: perimeter(bounds, upperHeight, 5, null, bevel),
    stair: { id, a: at(-26, 27), b: { ...at(-26, -24), floor: id }, width: 20 * scaleX },
    stairApproach: at(4, 29),
    landing: { ...at(2, -24), floor: id },
    approach: at(0, front * 58),
    entry: at(0, front * 25),
    bypass: [at(bypassSide * 54, -54), at(bypassSide * 54, 54)],
    sentry: { ...at(24, 12), floor: id, range: 52 },
    flag: { id, name, kind: 'tower', owner: side, ...at(14, 0), radius: 22, floor: id, building: id, supplyTower },
  };
}

export const towerBuildings = Object.fromEntries([
  makeTower('pine-beacon', '风钩哨塔', 'p', 953, 706, { base: 73, bypassSide: -1 }),
  makeTower('slate-beacon', '折岩哨塔', 'e', 688, 1763, { base: 65 }),
  makeTower('snow-beacon', '雪垛哨塔', 'p', 623, 865, { crownYards: 180 }),
  makeTower('rime-beacon', '雾凇哨塔', 'e', 989, 1575, { base: 52, bypassSide: -1 }),
  makeTower('drift-guard', '雪门堡垒', 'p', 560, 369, { base: 160, supplyTower: true, front: 1 }),
  makeTower('flint-guard', '火石哨塔', 'e', 971, 2180, { base: 81, supplyTower: true, bypassSide: -1 }),
  makeTower('cairn-guard', '石垒堡垒', 'p', 755, 126, { base: 166, supplyTower: true }),
  makeTower('ember-guard', '余烬哨塔', 'e', 755, 2478, { base: 187, supplyTower: true, bypassSide: -1 }),
].map(tower => [tower.id, tower]));

function objective(id, name, kind, owner, x, y, radius, elevation, options) {
  return atGrade({ id, name, kind, owner, x, y, radius, ...options }, elevation);
}

export const northBunkers = Object.values(towerBuildings).filter(tower => tower.side === 'p' && tower.supplyTower);

export const objectives = [
  ...Object.values(towerBuildings).map(tower => tower.flag),
  objective('pine-camp', '松根营地', 'graveyard', 'p', 965, 479, 45, 136),
  objective('shale-camp', '砾尾营地', 'graveyard', 'e', 657, 2298, 45, 154),
  objective('bridge-camp', '谷心救护站', 'graveyard', null, 642, 1375, 44, heightForYards(80)),
  objective('north-frontline', '白杉前哨', 'graveyard', 'p', 768, 764, 43, 54, { frontline: true }),
  objective('south-frontline', '玄石前哨', 'graveyard', 'e', 949, 1814, 43, 43, { frontline: true }),
  objective('iron-mine', '铁脊矿场', 'mine', null, 658, 474, 49, 141, { homeSide: 'p' }),
  objective('silver-mine', '银凿矿场', 'mine', null, 1090, 2136, 49, 73, { homeSide: 'e' }),
  objective('bridge-armory', '谷心军械站', 'armory', null, 923, 1352, 48, 30),
];

function captainPost(side, name, x, y, elevation) {
  return atGrade({ id: side + '-captain', side, name, x, y, range: 64,
    bounds: rectangle(x - 32, y - 32, x + 32, y + 32) }, elevation);
}

export const captainPosts = {
  p: captainPost('p', '白杉队长', 814, 797, 48),
  e: captainPost('e', '玄石队长', 922, 1771, 38),
};

const spruce = waypoint(997, 1100, 43), meltwater = waypoint(609, 1480, 38);
export const snowfield = atGrade({
  id: 'windplain', name: '风凇战场平原', x: 473, y: 1518, halfWidth: 258, halfLength: 248,
}, heightForYards(50));
export const plainTerrace = atGrade({ id: 'plain-terrace', name: '平原西缘台地', x: 245, y: 1407, focusRange: 1.6 }, 66);
export const plainSouthSlope = atGrade({ id: 'plain-south-slope', name: '平原南坡', x: 509, y: 1741, focusRange: 1.7 }, 60);
const ridgeShelf = atGrade({ id: 'ashridge', name: '灰岩眺台', x: 1022, y: 1881 }, 66);
export const glacier = {
  id: 'south-glacier', name: '南坡冰原', x: 1009, y: 1994, halfWidth: 146, halfLength: 191, focusRange: 2.5,
};
export const frostPool = { id: 'frost-pool', name: '松谷冰潭', x: 791, y: 839, focusRange: 2.2 };
export const shaleHamlet = atGrade({
  id: 'shale-hamlet', name: '砾尾聚落', x: 634, y: 2353, focusRange: 1.5,
  houses: [
    [622, 2335, 24, 21, 162], [603, 2367, 30, 23, 181], [638, 2373, 22, 25, 181],
  ].map(([x, y, width, depth, base]) => {
    const bounds = rectangle(x - width / 2, y - depth / 2, x + width / 2, y + depth / 2);
    return { location: waypoint(x, y, base), bounds, base, walls: perimeter(bounds, 13, 2, null) };
  }),
}, 173);
export const landmarks = [snowfield, ridgeShelf, glacier, frostPool, shaleHamlet, plainTerrace, plainSouthSlope];
export const westSummit = { id: 'west-summit', name: '西脊峰', x: 47, y: 1306, height: heightForYards(360), focusRange: 2.6 };

const redoubtBase = 75;
const redoubtBounds = rectangle(515, 1155, 611, 1239);
const redoubtDoor = { x: redoubtBounds.minX, y: 1194, width: 26 };
const redoubtBevel = 11;
const blockhouseBounds = rectangle(564, 1170, 595, 1225);
const blockhouseHeight = 23;
export const ridgeRedoubt = {
  id: 'ridge-redoubt', name: '鸦梁要塞', x: 563, y: 1197, side: 'p', direction: -1, base: redoubtBase,
  bounds: redoubtBounds, gate: redoubtDoor, bevel: redoubtBevel,
  approach: waypoint(502, 1194, 73), yard: waypoint(546, 1194, redoubtBase),
  exteriorHeight: 40,
  walls: perimeter(redoubtBounds, 18, 5, {
    vertical: true, fixed: redoubtDoor.x, doors: [{ center: redoubtDoor.y, width: redoubtDoor.width }],
  }, redoubtBevel),
  blockhouse: {
    bounds: blockhouseBounds, height: blockhouseHeight,
    walls: perimeter(blockhouseBounds, blockhouseHeight, 4, {
      vertical: true, fixed: blockhouseBounds.minX, doors: [{ center: 1194, width: 15 }],
    }),
  },
};

export const mineEntrances = {
  'iron-mine': { x: 597, y: 474, facing: 1 },
  'silver-mine': { x: 1152, y: 2139, facing: -1 },
};

function makeMine(id, turns, chamber, halfWidth) {
  const entrance = mineEntrances[id];
  const site = objectives.find(node => node.id === id);
  const floor = id + '-interior';
  const at = (depth, offset) => point(entrance.x - entrance.facing * depth, entrance.y + offset);
  const volume = (start, left, end, right) => {
    const a = at(start, left), b = at(end, right);
    return rectangle(a.x, a.y, b.x, b.y);
  };
  const path = turns.map(([depth, offset]) => ({ ...at(depth, offset), floor }));
  const tunnels = turns.slice(1).map(([depth, offset], i) => {
    const [previous, lateral] = turns[i];
    return volume(Math.max(11, Math.min(previous, depth) - halfWidth),
      Math.min(lateral, offset) - halfWidth, Math.max(previous, depth) + halfWidth,
      Math.max(lateral, offset) + halfWidth);
  });
  const room = volume(...chamber);
  const spaces = [...tunnels, room];
  const mouth = volume(-12, -halfWidth, 12, halfWidth);
  const bounds = {
    minX: Math.min(mouth.minX, ...spaces.map(space => space.minX)),
    maxX: Math.max(mouth.maxX, ...spaces.map(space => space.maxX)),
    minY: Math.min(mouth.minY, ...spaces.map(space => space.minY)),
    maxY: Math.max(mouth.maxY, ...spaces.map(space => space.maxY)),
  };
  const cover = rectangle(bounds.minX - 6, bounds.minY - 7, bounds.maxX + 6, bounds.maxY + 7);
  const base = grades.get(site);
  const apron = at(-12, 0);
  const loading = atGrade(at(-39, 0), base);
  return {
    id, name: site.name, entrance, floor, base, bounds, cover, mouth, room, spaces, path,
    loading, loadingBounds: volume(-65, -32, -12, 32),
    attendant: at(-55, entrance.facing * 15),
    height: 29, entranceWidth: halfWidth * 2 + 27, entranceHeight: entrance.facing > 0 ? 38 : 43,
    chamber: path.at(-1),
    portal: { id: floor, a: atGrade(apron, base), b: path[0] },
  };
}

export const mineInteriors = Object.fromEntries([
  makeMine('iron-mine', [[12, 0], [64, 0], [64, 49], [105, 49], [105, 72], [143, 72]],
    [125, 46, 173, 103], 13),
  makeMine('silver-mine', [[12, 0], [66, 0], [66, -53], [119, -53], [119, -79], [159, -79]],
    [137, -116, 189, -43], 15),
].map(mine => [mine.id, mine]));

const caveFloors = Object.fromEntries(Object.values(mineInteriors).map(mine => [mine.floor, mine]));

export function mineFloorAt(mine, x) {
  const depth = (mine.entrance.x - x) * mine.entrance.facing;
  return mine.base - Math.min(26, Math.max(0, depth + 12) * 0.17);
}

function bump(x, y, cx, cy, rx, ry, height) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return height * smooth(1 - dx * dx - dy * dy);
}

export function reliefNoise(x, y) {
  const col = Math.floor(x), row = Math.floor(y);
  const u = smooth(x - col), v = smooth(y - row);
  function sample(i, j) {
    const key = Math.imul(i, 0x45d9f3b) ^ Math.imul(j, 0x119de1f3);
    return (Math.imul(key ^ (key >>> 16), 0x45d9f3b) >>> 0) / 2147483648 - 1;
  }
  const a = sample(col, row) * (1 - u) + sample(col + 1, row) * u;
  const b = sample(col, row + 1) * (1 - u) + sample(col + 1, row + 1) * u;
  return a * (1 - v) + b * v;
}

export function glacierAt(x, y) {
  const along = (y - glacier.y) / glacier.halfLength;
  const across = (x - glacier.x - 26 * along) / glacier.halfWidth;
  const edge = Math.hypot(across, along);
  if (edge > 1.10) return 0;
  return 1 - smooth((edge + reliefNoise(x / 53, y / 64) * 0.095 - 0.60) / 0.40);
}

export function snowfieldAt(x, y) {
  const { x: cx, y: cy, halfWidth, halfLength } = snowfield;
  const along = (y - cy) / halfLength;
  const across = (x - cx - 37 * along) / halfWidth;
  const edge = Math.hypot(across, along);
  return 1 - smooth((edge - 0.77) / 0.39);
}

export function frostPoolAt(x, y) {
  const across = (x - frostPool.x - (y - frostPool.y) * 0.24) / 26;
  return 1 - smooth((Math.hypot(across, (y - frostPool.y) / 39) - 0.58) / 0.42);
}

// Irregular moraine ridges separate the benches, passes and valley floor.
const landforms = [
  [580, 192, 219, 170, 15], [1000, 381, 127, 149, 43],
  [499, 507, 131, 141, 94], [565, 514, 92, 118, 53], [728, 559, 139, 181, 99], [1007, 630, 142, 183, 94],
  [777, 605, 61, 91, 66], [905, 583, 67, 107, 87],
  [549, 790, 126, 159, 82], [602, 880, 83, 138, 44], [920, 881, 128, 171, 105],
  [571, 1081, 125, 147, 93], [1004, 1139, 104, 142, 74],
  [546, 1265, 116, 155, 103], [605, 1355, 83, 88, 34], [1040, 1293, 94, 171, 99],
  [570, 1564, 108, 158, 91], [646, 1616, 69, 108, 37], [1080, 1698, 114, 167, 106],
  [568, 1837, 129, 166, 91], [720, 1931, 134, 154, 104], [1118, 1869, 96, 115, 78],
  [1170, 2141, 117, 127, 60],
  [754, 2235, 114, 141, 120], [994, 2354, 169, 161, 27],
];
function valleyTerrain(x, y) {
  const center = valleyCenterAt(y);
  const half = valleyHalfWidthAt(y);
  const floor = valleyFloorAt(y);
  const folds = reliefNoise(x / 117, y / 152);
  const gullies = reliefNoise((x + y * 0.21) / 48, y / 93);
  const shoulder = Math.abs(x - center) - half + 34 * folds + 18 * gullies;
  const scree = smooth((shoulder + 26) / 89) * (51 + 19 * gullies);
  const ridge = smooth((shoulder - 19) / 141) * (144 + 45 * folds + 19 * gullies);
  let foothills = 0;
  for (const feature of landforms) foothills += bump(x + 19 * gullies, y + 13 * folds, ...feature);
  const moraine = reliefNoise(x / 39, y / 58) * 8 + gullies * (5 + 10 * smooth(foothills / 90));
  const northRavine = bump(x, y, 598, 414, 147, 108, 40);
  let terrain = floor + moraine + scree + ridge + foothills - northRavine - 13 * frostPoolAt(x, y);
  const shelf = 1 - smooth((Math.hypot((x - 652) / 242, (y - 232) / 198) - 0.78) / 0.29);
  terrain += (168 - 0.029 * (y - 205) - terrain) * shelf;
  const cutAlong = (bridgeAlong(x, y) - 0.5) / 0.56;
  const cutAcross = bridgeAcross(x, y) / 192;
  terrain -= 121 * smooth(1 - cutAlong * cutAlong - cutAcross * cutAcross);
  const village = bump(x, y, shaleHamlet.x - 13, shaleHamlet.y, 73, 80, 1);
  const villageSlope = 173 + (y - shaleHamlet.y) * 0.48;
  terrain += (villageSlope - terrain) * village;
  const plain = snowfieldAt(x, y);
  const plainHeight = grades.get(snowfield) + (y - snowfield.y) * 0.013 + 2.5 * gullies;
  const elevation = terrain + (plainHeight - terrain) * plain;
  const glacierCover = glacierAt(x, y);
  return elevation + (floor - 9 + 4 * gullies - elevation) * glacierCover * 0.87;
}

const byId = Object.fromEntries(objectives.map(node => [node.id, node]));
const roads = [];
const gradedRoads = [];
const footpaths = [];
function addRoad(a, b, width, deck = false) {
  roads.push({ a, b, width });
  if (deck) return;
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const core = width * 0.50;
  const shoulder = 26;
  const limits = rectangle(a.x, a.y, b.x, b.y);
  gradedRoads.push({
    a, dx, dy, lengthSquared, core, shoulder, limits, reach: core + shoulder,
    elevation: grades.get(a), rise: grades.get(b) - grades.get(a),
  });
}

function addFootpath(a, b, options) {
  footpaths.push({ a, b, ...options });
}

addRoad(bridgeStart, bridgeEnd, northBridge.width - 5, true);
for (const fort of Object.values(forts)) {
  atGrade(fort.approach, fort.base);
  atGrade(fort.rally, fort.base - 1);
  atGrade(fort.spawn, fort.base - 3);
  atGrade(fort.supply, fort.base - 8);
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
  const { approach, entry, bypass, stairApproach, stair, landing, flag, door } = tower;
  const front = bypass[door.front < 0 ? 0 : 1];
  for (const location of [approach, ...bypass]) atGrade(location, tower.base);
  addRoad(front, approach, 34);
  addFootpath(approach, entry);
  addFootpath(entry, stairApproach);
  addFootpath(stairApproach, stair.a);
  addFootpath(stair.a, stair.b, { stair: true });
  addFootpath(stair.b, landing);
  addFootpath(landing, flag);
}

for (const mine of Object.values(mineInteriors)) {
  addRoad(byId[mine.id], mine.loading, 44);
  addRoad(mine.loading, mine.portal.a, 38);
  addFootpath(mine.portal.a, mine.portal.b, { stair: true });
  for (let i = 1; i < mine.path.length; i++) addFootpath(mine.path[i - 1], mine.path[i]);
}

const upper = { p: waypoint(730, 984, 36), e: waypoint(849, 1000, 35) };
const middle = { p: waypoint(749, 1258, 26), e: waypoint(900, 1276, 29) };
const lower = { p: waypoint(794, 1686, 39), e: waypoint(892, 1703, 39) };
for (const [junction, width] of [[upper, 35], [middle, 43], [lower, 43]]) addRoad(junction.p, junction.e, width);

function addTrail(points, width) {
  for (let i = 1; i < points.length; i++) addRoad(points[i - 1], points[i], width);
}

const { 'drift-guard': drift, 'pine-beacon': pine, 'snow-beacon': snowBank, 'rime-beacon': rime,
  'slate-beacon': slate, 'flint-guard': flint, 'cairn-guard': cairn, 'ember-guard': ember } = towerBuildings;
const northBend = waypoint(859, 545, 101);
const northMouth = waypoint(727, 752, 47), mineJunction = waypoint(739, 522, 125);
export const pineGorgeRoad = [northBend, pineGorge, waypoint(817, 635, 69)];
addRoad(forts.p.spawn, bridgeStart, 48);
addTrail([bridgeEnd, ...pineGorgeRoad, northMouth,
  waypoint(714, 830, 41), waypoint(705, 900, 36), upper.p], 49);
addTrail([bridgeEnd, waypoint(817, 507, 127), mineJunction, waypoint(684, 623, 88),
  waypoint(671, 701, 67), northMouth], 28);
addTrail([bridgeEnd, byId['pine-camp']], 31);
addTrail([forts.p.spawn, waypoint(809, 220, 166), cairn.bypass[1], cairn.bypass[0]], 30);
addTrail([forts.p.spawn, waypoint(729, 331, 163), waypoint(647, 356, 160), drift.bypass[1]], 29);
addTrail([northBend, pine.bypass[0]], 29);
addRoad(mineJunction, byId['iron-mine'], 34);
addTrail([northMouth, byId['north-frontline'], captainPosts.p], 31);

const armory = byId['bridge-armory'];
const westJunction = waypoint(713, 1240, 26), plainEastRoad = waypoint(688, 1469, 29);
const eastJunction = waypoint(907, 1091, 32);
const rescueJunction = waypoint(693, 1367, 24);
addTrail([upper.p, waypoint(704, 1060, 29), waypoint(686, 1176, 25), westJunction, middle.p], 44);
addTrail([rescueJunction, byId['bridge-camp']], 33);
addTrail([westJunction, rescueJunction, plainEastRoad, waypoint(744, 1570, 35),
  waypoint(773, 1640, 38), lower.p], 43);
addRoad(meltwater, snowfield, 23);
addTrail([upper.e, waypoint(874, 1031, 34), eastJunction, waypoint(929, 1198, 29), middle.e, armory,
  waypoint(899, 1434, 33), ...rime.bypass, lower.e], 40);

addTrail([northMouth, snowBank.bypass[0]], 28);
const westRidgeBend = waypoint(493, 1285, 66);
addTrail([snowBank.approach, waypoint(550, 799, 60), waypoint(531, 909, 64), waypoint(490, 1036, 66),
  passes[0], westRidgeBend, waypoint(528, 1390, 50), meltwater, plainEastRoad], 28);
addRoad(passes[0], ridgeRedoubt.approach, 19);
addRoad(ridgeRedoubt.approach, ridgeRedoubt.yard, ridgeRedoubt.gate.width - 6);
const terraceFork = waypoint(330, 1422, 42);
addTrail([westRidgeBend, waypoint(413, 1337, 47), terraceFork, waypoint(322, 1515, 28), snowfield], 23);
addRoad(terraceFork, plainTerrace, 21);
addTrail([eastJunction, spruce, waypoint(1048, 1126, 49), ...ledgeBoardwalk,
  waypoint(1067, 1505, 54), waypoint(1047, 1637, 50), rime.approach], 28);

const southApproach = waypoint(902, 1775, 35);
const southFork = waypoint(865, 1869, 35), southMineFork = waypoint(824, 2014, 32);
const slopeFoot = waypoint(809, 2116, 49), slopeTurn = waypoint(727, 2353, 182);
const mineBench = waypoint(1031, 2090, 54);
addTrail([lower.e, southApproach, southFork, waypoint(841, 1939, 32), southMineFork,
  slopeFoot, waypoint(705, 2164, 69), waypoint(652, 2249, 116), waypoint(678, 2301, 153),
  slopeTurn, forts.e.spawn], 49);
addTrail([lower.p, waypoint(786, 1727, 43), ...slate.bypass, southFork], 32);
addTrail([snowfield, waypoint(430, 1619, 35), waypoint(452, 1684, 49), plainSouthSlope,
  waypoint(620, 1696, 49), slate.bypass[0]], 23);
addTrail([southApproach, captainPosts.e, byId['south-frontline'], southFork], 31);
addTrail([byId['south-frontline'], waypoint(1003, 1837, 51), ridgeShelf], 27);
addTrail([southMineFork, waypoint(929, 2034, 43), mineBench, byId['silver-mine']], 34);
addTrail([forts.e.spawn, waypoint(783, 2238, 136), waypoint(892, 2117, 57), mineBench], 32);
addTrail([slopeFoot, flint.bypass[1]], 29);
addTrail([slopeTurn, byId['shale-camp'], waypoint(675, 2424, 190), ...ember.bypass], 31);
addTrail([byId['shale-camp'], waypoint(659, 2348, 166), shaleHamlet], 15);

export const roadSegments = roads;

const buildings = [...Object.values(forts), ...Object.values(towerBuildings), ridgeRedoubt];
const gradedPads = [
  { location: northMouth, radius: 43 },
  { location: bridgeStart, radius: 29, shoulder: 19 },
  { location: bridgeEnd, radius: 29, shoulder: 19 },
  { location: southApproach, radius: 43 },
  { location: snowfield, radius: 15, shoulder: 12 },
  { location: plainTerrace, radius: 39, shoulder: 40 },
  { location: plainSouthSlope, radius: 31, shoulder: 35 },
  ...shaleHamlet.houses.map(({ location }) => ({ location, radius: 20, shoulder: 9 })),
  ...Object.values(towerBuildings).map(tower => ({ location: tower.approach, radius: 26 })),
  ...Object.values(captainPosts).map(location => ({ location, radius: 22 })),
  ...objectives.filter(node => node.kind === 'mine').map(location => ({ location, radius: 25 })),
  ...Object.values(mineInteriors).map(mine => ({ location: mine.loading, radius: 59, shoulder: 40 })),
  ...objectives.filter(node => node.kind === 'graveyard').map(node => ({
    location: node, radius: node.owner ? node.radius * 0.62 : node.radius + 4,
    shoulder: node.owner ? 22 : 60,
  })),
  ...Object.values(forts).map(fort => ({ location: fort.spawn, radius: 30 })),
];

function roadGround(x, y, elevation) {
  const location = point(x, y);
  let strength = 0, total = 0, weight = 0;
  for (const road of gradedRoads) {
    if (!contains(road.limits, location, -road.reach)) continue;
    const dx = x - road.a.x, dy = y - road.a.y;
    const along = unitFraction((dx * road.dx + dy * road.dy) / road.lengthSquared);
    const gap = Math.hypot(dx - along * road.dx, dy - along * road.dy);
    const blend = 1 - smooth((gap - road.core) / road.shoulder);
    const share = blend / (1 + gap * gap);
    total += (road.elevation + road.rise * along) * share;
    weight += share;
    strength = Math.max(strength, blend);
  }
  return weight ? elevation + (total / weight - elevation) * strength : elevation;
}

function valleyGround(x, y) {
  let elevation = roadGround(x, y, valleyTerrain(x, y));
  for (const { location, radius, shoulder = 22 } of gradedPads) {
    const gap = Math.hypot(x - location.x, y - location.y);
    if (gap >= radius + shoulder) continue;
    const base = grades.get(location);
    elevation = base + (elevation - base) * smooth((gap - radius) / shoulder);
  }
  const alongBridge = bridgeAlong(x, y);
  if (alongBridge > 0 && alongBridge < 1) {
    const shoulder = 1 - smooth((Math.abs(bridgeAcross(x, y)) - northBridge.width / 2 - 3) / 14);
    elevation -= Math.max(0, elevation - bridgeDeckAt(x, y)) * shoulder;
  }
  for (const { base, bounds } of buildings) {
    const edge = Math.max(bounds.minX - x, x - bounds.maxX, bounds.minY - y, y - bounds.maxY);
    if (edge < 39) return base + (elevation - base) * smooth((edge - 8) / 31);
  }
  const alpineShoulder = 224;
  if (elevation <= alpineShoulder) return elevation;
  const headroom = westSummit.height - alpineShoulder;
  return alpineShoulder - headroom * Math.expm1((alpineShoulder - elevation) / headroom);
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

const summits = [
  [-1, -193, 113, 316, 268, 229], [1, -151, 100, 329, 278, 234],
  [-1, 71, 235, 382, 305, 238], [1, 245, 230, 375, 333, 216],
  [-1, 444, 151, 292, 238, 176], [-1, 710, 243, 368, 338, 269],
  [1, 618, 245, 377, 279, 244], [1, 922, 192, 314, 279, 181],
  [-1, 1014, 237, 331, 255, 154], [1, 1248, 244, 392, 379, 217],
  [-1, 1628, 239, 383, 323, 240], [1, 1568, 157, 285, 281, 191],
  [-1, 1904, 178, 297, 318, 186], [1, 1881, 254, 347, 307, 221],
  [-1, 2264, 242, 352, 314, 209], [1, 2302, 212, 362, 363, 237],
  [-1, 2519, 223, 325, 314, 233], [1, 2668, 124, 338, 341, 216],
  [-1, 2814, 92, 366, 353, 185],
].map(([side, y, offset, rx, ry, height]) => ({
  x: valleyCenterAt(y) + side * (valleyHalfWidthAt(y) + offset), y, rx, ry, height,
}));

export function terrainElevationAt(x, y) {
  const ground = groundAt(x, y);
  if (contains(playableBounds, { x, y })) return ground;
  const { minX, maxX, minY, maxY } = playableBounds;
  const outside = Math.max(minX - x, x - maxX, minY - y, y - maxY);
  const folds = reliefNoise(x / 155, y / 184);
  let peak = 0;
  for (const massif of summits) {
    const dy = (y - massif.y) / massif.ry;
    if (Math.abs(dy) >= 1) continue;
    const dx = (x - massif.x) / massif.rx;
    const edge = Math.hypot(dx + dy * 0.32 + folds * 0.15, dy);
    peak = Math.max(peak, (1 - smooth(edge)) * massif.height);
  }
  const backdrop = 118 + 33 * reliefNoise(x / 390, y / 424) + 22 * folds + peak * 0.67;
  const shoulderHeight = ground + (backdrop - ground) * smooth(outside / 256);
  const toSummit = Math.hypot((x - westSummit.x) / 155, (y - westSummit.y) / 212);
  const summit = unitFraction(1 - toSummit) ** 1.2;
  return shoulderHeight + (westSummit.height - shoulderHeight) * summit;
}

const structures = [...buildings, ...shaleHamlet.houses].map(building => ({
  base: building.base,
  stairs: building.opening,
  walls: building.hall ? [
    ...building.walls, ...building.hallWalls, building.galleryWall, ...building.bastions.flatMap(bastion => bastion.walls),
    ...building.galleryPosts.map(({ x, y }) => wallSegment(point(x, y - 1), point(x, y + 1), building.galleryHeight, 5)),
  ] : [...building.walls, ...(building.blockhouse?.walls ?? [])],
  slabs: building.hall ? [
    { bounds: building.hall, y: building.base + building.hallHeight },
    { bounds: building.gallery, y: building.base + building.galleryHeight },
  ] : building.platform ? [
    { bounds: building.platform, bevel: building.platformBevel, opening: building.opening, y: building.base + building.rise },
  ] : building.blockhouse ? [{ bounds: building.blockhouse.bounds, y: building.base + building.blockhouse.height }] : [],
})).map(structure => {
  const endpoints = structure.walls.flatMap(({ a, b }) => [a, b]);
  return { ...structure, bounds: rectangle(
    Math.min(...endpoints.map(p => p.x)), Math.min(...endpoints.map(p => p.y)),
    Math.max(...endpoints.map(p => p.x)), Math.max(...endpoints.map(p => p.y)),
  ) };
});
const bothOpen = { p: true, e: true };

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
    const mine = caveFloors[entity.ramp];
    if (mine) {
      const t = transitionFraction(mine.portal, { x, y });
      const start = groundAt(mine.portal.a.x, mine.portal.a.y);
      return start + (mineFloorAt(mine, mine.portal.b.x) - start) * t;
    }
    const { base, rise, stair: { a, b } } = towerBuildings[entity.ramp];
    return base + rise * unitFraction((y - a.y) / (b.y - a.y));
  }
  const mine = caveFloors[entity?.floor];
  if (mine) return mineFloorAt(mine, x);
  const tower = towerBuildings[entity?.floor];
  if (tower) return tower.base + tower.rise;
  const ground = groundAt(x, y);
  return onNorthBridge(x, y) ? Math.max(ground, bridgeDeckAt(x, y)) : ground;
}

export function transitionFraction({ a, b }, location) {
  const dx = b.x - a.x, dy = b.y - a.y;
  return unitFraction(((location.x - a.x) * dx + (location.y - a.y) * dy) / (dx * dx + dy * dy));
}

export function minePassageClear(mine, a, b, inset = 0) {
  const coverage = [];
  for (const space of mine.spaces) {
    let entry = 0, exit = 1;
    for (const [axis, low, high] of [['x', space.minX, space.maxX], ['y', space.minY, space.maxY]]) {
      const delta = b[axis] - a[axis];
      if (delta === 0) {
        if (a[axis] < low + inset || a[axis] > high - inset) entry = Infinity;
        continue;
      }
      const u = (low + inset - a[axis]) / delta, v = (high - inset - a[axis]) / delta;
      entry = Math.max(entry, Math.min(u, v));
      exit = Math.min(exit, Math.max(u, v));
    }
    if (entry <= exit) coverage.push([entry, exit]);
  }
  let reached = 0;
  for (const [entry, exit] of coverage.sort((left, right) => left[0] - right[0])) {
    if (entry > reached + 1e-8) break;
    reached = Math.max(reached, exit);
    if (reached >= 1) return true;
  }
  return false;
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

const walkCorridors = [...roads, ...footpaths]
  .filter(({ a, b, stair }) => !a.floor && !b.floor && !stair)
  .map(({ a, b, width }) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    return { a, dx, dy, lengthSquared: dx * dx + dy * dy, half: width ? width / 2 + 4 : 9,
      bounds: rectangle(a.x, a.y, b.x, b.y) };
  });
const steepGround = groundSlope(w, h, groundAt, (x, y) => {
  if (onNorthBridge(x, y)) return true;
  const location = point(x, y);
  if (buildings.some(({ bounds }) => contains(bounds, location, -12))) return true;
  if (gradedPads.some(({ location: center, radius }) => distance(location, center) <= radius)) return true;
  return walkCorridors.some(({ a, dx, dy, lengthSquared, half, bounds }) => {
    if (!contains(bounds, location, -half)) return false;
    const px = x - a.x, py = y - a.y;
    const t = unitFraction((px * dx + py * dy) / (lengthSquared || 1));
    return (px - dx * t) ** 2 + (py - dy * t) ** 2 <= half ** 2;
  });
});
const clearGroundSlope = (x, y) => !steepGround(x, y);

export function canWalk(a, b, gates = bothOpen) {
  const { minX, maxX, minY, maxY } = playableBounds;
  if (a.ramp || b.ramp || (a.floor || null) !== (b.floor || null)) return false;
  if (a.floor) {
    const mine = caveFloors[a.floor];
    if (mine) return minePassageClear(mine, a, b, 0.55);
    const tower = towerBuildings[a.floor];
    return !!tower && containsBeveled(tower.platform, tower.platformBevel, a)
      && containsBeveled(tower.platform, tower.platformBevel, b)
      && enters(a, b, tower.opening, 1) === null;
  }
  if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) return false;
  for (const structure of structures) {
    if (enters(a, b, structure.bounds, 10) === null) continue;
    if (structure.stairs && enters(a, b, structure.stairs, 1) !== null) return false;
    for (const wall of structure.walls) {
      if (wall.gateSide && gates[wall.gateSide]) continue;
      if (entersWall(a, b, wall, wall.thickness / 2 + 2) !== null) return false;
    }
  }
  const steps = Math.max(1, Math.ceil(distance(a, b) / 12));
  const dx = (b.x - a.x) / steps, dy = (b.y - a.y) / steps;
  let previousDeck = onNorthBridge(a.x, a.y);
  for (let i = 1; i <= steps; i++) {
    const x = a.x + dx * i, y = a.y + dy * i;
    const deck = onNorthBridge(x, y);
    if (!deck && groundAt(x, y) - valleyFloors[Math.round(y)] > 62) return false;
    if (deck !== previousDeck && Math.abs(elevationAt(x, y) - elevationAt(x - dx, y - dy)) > 20) return false;
    previousDeck = deck;
  }
  return groundSamplesClear(a, b, clearGroundSlope);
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
const routeGoalCosts = new Map();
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
  // Formation slots and objectives are stable across frames even when different
  // soldiers approach them. Only the connections from their current positions change.
  const goalKey = [goal.x, goal.y, goal.floor || '', goal.ramp || '',
    Number(!!gates.p), Number(!!gates.e), followRoads ? goalId : 'direct'].join(':');
  let remaining = routeGoalCosts.get(goalKey);
  if (!remaining) {
    remaining = vertices.map((vertex, i) => {
      if (followRoads && !roadVertices.has(vertex)) return Infinity;
      if (followRoads && goalId >= 0) return i === goalId ? 0 : Infinity;
      return canWalk(vertex, goal, gates) ? distance(vertex, goal) : Infinity;
    });
    if (routeGoalCosts.size >= 384) routeGoalCosts.delete(routeGoalCosts.keys().next().value);
    routeGoalCosts.set(goalKey, remaining);
  }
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
