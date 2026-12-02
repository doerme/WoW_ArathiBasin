import * as layout from './frostpass-layout.js';

// The terrain-tile survey counts 17 built tiles for Alterac Valley and 7 for Arathi Basin.
export const frostpassScale = Math.sqrt(17 / 7);

export const frostpassBounds = {
  w: layout.frostpassBounds.w * frostpassScale,
  h: layout.frostpassBounds.h * frostpassScale,
};
export const playableBounds = {
  minX: layout.playableBounds.minX * frostpassScale,
  maxX: layout.playableBounds.maxX * frostpassScale,
  minY: layout.playableBounds.minY * frostpassScale,
  maxY: layout.playableBounds.maxY * frostpassScale,
};

// Preserve waypoint identity when a wagon is routed between authored road vertices.
const authoredPoints = new WeakMap();
function worldPoint(point, dimensions) {
  const world = { ...point, ...dimensions, x: point.x * frostpassScale, y: point.y * frostpassScale };
  authoredPoints.set(world, point);
  return world;
}

function layoutPoint(point) {
  return authoredPoints.get(point) ?? { x: point.x / frostpassScale, y: point.y / frostpassScale };
}

export const forts = Object.fromEntries(Object.entries(layout.forts).map(([side, fort]) => [
  side, worldPoint(fort, {
    width: fort.width * frostpassScale,
    depth: fort.depth * frostpassScale,
    gate: worldPoint(fort.gate, { width: fort.gate.width * frostpassScale }),
    commander: worldPoint(fort.commander),
    spawn: worldPoint(fort.spawn, { spread: fort.spawn.spread * frostpassScale }),
    rally: worldPoint(fort.rally),
    supply: worldPoint(fort.supply, { radius: fort.supply.radius * frostpassScale }),
    guardPosts: fort.guardPosts.map(post => worldPoint(post, { range: post.range * frostpassScale })),
  }),
]));

export const objectives = layout.objectives.map(node => worldPoint(node, { radius: node.radius * frostpassScale }));
export const passes = layout.passes.map(pass => worldPoint(pass));
export const crossings = layout.crossings.map(crossing => worldPoint(crossing, {
  width: crossing.width * frostpassScale,
  span: crossing.span * frostpassScale,
}));
export const roadSegments = layout.roadSegments.map(road => ({
  ...road, a: worldPoint(road.a), b: worldPoint(road.b), width: road.width * frostpassScale,
}));

export const riverHalfWidth = layout.riverHalfWidth * frostpassScale;
export const valleyCenterAt = y => layout.valleyCenterAt(y / frostpassScale) * frostpassScale;
export const valleyHalfWidthAt = y => layout.valleyHalfWidthAt(y / frostpassScale) * frostpassScale;
export const riverCenterAt = y => layout.riverCenterAt(y / frostpassScale) * frostpassScale;
export const riverHalfWidthAt = y => layout.riverHalfWidthAt(y / frostpassScale) * frostpassScale;
export const iceAt = (x, y) => layout.iceAt(x / frostpassScale, y / frostpassScale);
export const groundAt = (x, y) => layout.groundAt(x / frostpassScale, y / frostpassScale) * frostpassScale;

export function canWalk(a, b, gates) {
  return layout.canWalk(layoutPoint(a), layoutPoint(b), gates);
}

export function sight(x, y, height, tx, ty, targetHeight, gates) {
  return layout.sight(x / frostpassScale, y / frostpassScale, height / frostpassScale,
    tx / frostpassScale, ty / frostpassScale, targetHeight / frostpassScale, gates);
}

export function routeBetween(origin, goal, gates, followRoads) {
  const localGoal = layoutPoint(goal);
  return layout.routeBetween(layoutPoint(origin), localGoal, gates, followRoads)
    .map(point => point === localGoal ? goal : worldPoint(point));
}
