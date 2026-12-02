import * as THREE from '../lib/three/three.module.min.js';
import {
  contains, crossings, elevationAt, forts, frostpassBounds, groundAt, iceAt, objectives, passes,
  playableBounds, riverCenterAt, riverHalfWidthAt, roadSegments, towerBuildings, valleyCenterAt, valleyHalfWidthAt,
} from './frostpass-layout.js';
import { elevationAt as worldElevationAt, frostpassExpansion, frostpassScale, groundAt as worldGroundAt } from './frostpass-map.js';
import { unitModelHeight } from './unit-forms.js';

const sideColor = { p: 0x58b8ed, e: 0xe56542, neutral: 0xa2a8a7 };
const snow = 0xd8e8ef;
const shades = {
  p: { wall: 0x75899a, dark: 0x415570, trim: 0xa9b9bd, roof: 0x4d657e },
  e: { wall: 0x66534c, dark: 0x342c2c, trim: 0x9e7661, roof: 0x794a47 },
};

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function createGable() {
  const outline = new THREE.Shape();
  outline.moveTo(-0.5, -0.5);
  outline.lineTo(0.5, -0.5);
  outline.lineTo(0, 0.5);
  outline.closePath();
  return new THREE.ExtrudeGeometry(outline, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}

function createRidge() {
  const perimeter = [
    [-0.60, -0.23], [-0.25, -0.51], [0.36, -0.42], [0.55, 0.05],
    [0.28, 0.51], [-0.13, 0.44], [-0.49, 0.32],
  ];
  const heights = [0.16, 0.30, 0.10, 0.24, -0.13, 0.19, 0.26];
  const peak = [0.10, 0.52, 0.04];
  const vertices = [], colors = [];
  const rock = [0x8e9ca5, 0x778893, 0x9aa9af].map(value => new THREE.Color(value));
  const frost = [0xc8d8de, 0xe4edf0, 0xd8e4e7].map(value => new THREE.Color(value));
  function face(a, b, c, shade) {
    vertices.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) colors.push(shade.r, shade.g, shade.b);
  }
  for (let i = 0; i < perimeter.length; i++) {
    const next = (i + 1) % perimeter.length;
    const [x1, z1] = perimeter[i], [x2, z2] = perimeter[next];
    const lowerA = [x1, -0.5, z1], lowerB = [x2, -0.5, z2];
    const upperA = [x1 * 0.52 + 0.05, heights[i], z1 * 0.54 - 0.08];
    const upperB = [x2 * 0.52 + 0.05, heights[next], z2 * 0.54 - 0.08];
    face(lowerA, upperA, lowerB, rock[i % 3]);
    face(lowerB, upperA, upperB, rock[(i + 1) % 3]);
    face(upperA, peak, upperB, frost[i % 3]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const shapeGeometry = {
  box: () => new THREE.BoxGeometry(),
  fir: () => new THREE.ConeGeometry(0.5, 1, 6, 1),
  pillar: () => new THREE.CylinderGeometry(0.46, 0.5, 1, 6),
  stone: () => new THREE.DodecahedronGeometry(0.6, 0),
  wheel: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  gable: createGable,
  ridge: createRidge,
};

function mesh(root, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.receiveShadow = true;
  root.add(object);
  return object;
}

function newBatch() {
  const batches = new Map();
  const transform = new THREE.Object3D();
  return {
    add(kind, color, x, y, z, width, height, depth, yaw = 0, roll = 0, pitch = 0) {
      let entries = batches.get(kind);
      if (!entries) batches.set(kind, entries = []);
      transform.position.set(x, y, z);
      transform.rotation.set(pitch, yaw, roll, 'YXZ');
      transform.scale.set(width, height, depth);
      transform.updateMatrix();
      entries.push({ color, matrix: transform.matrix.clone() });
    },
    mount(root, castShadow = true) {
      const material = new THREE.MeshLambertMaterial();
      const tint = new THREE.Color();
      for (const [kind, entries] of batches) {
        const surface = kind === 'ridge' ? new THREE.MeshLambertMaterial({ vertexColors: true }) : material;
        const batch = new THREE.InstancedMesh(shapeGeometry[kind](), surface, entries.length);
        for (const [i, entry] of entries.entries()) {
          batch.setMatrixAt(i, entry.matrix);
          batch.setColorAt(i, tint.setHex(entry.color));
        }
        batch.castShadow = castShadow;
        batch.receiveShadow = true;
        root.add(batch);
      }
    },
  };
}

function onRoad(x, z, padding = 0) {
  let traffic = 0;
  for (const { a, b, width } of roadSegments) {
    const limit = width * 0.58 + padding;
    if (x < Math.min(a.x, b.x) - limit || x > Math.max(a.x, b.x) + limit
      || z < Math.min(a.y, b.y) - limit || z > Math.max(a.y, b.y) + limit) continue;
    const dx = b.x - a.x, dz = b.y - a.y;
    const along = clamp(((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const distance = Math.hypot(x - a.x - dx * along, z - a.y - dz * along);
    traffic = Math.max(traffic, 1 - THREE.MathUtils.smoothstep(distance, limit * 0.43, limit));
  }
  return traffic;
}

function terrainSamples(outerMin, nearMin, nearMax, outerMax) {
  const points = [outerMin];
  function extendTo(end, step) {
    const start = points.at(-1);
    const pieces = Math.ceil((end - start) / step);
    for (let i = 1; i <= pieces; i++) points.push(lerp(start, end, i / pieces));
  }
  extendTo(nearMin - 255, 96);
  extendTo(nearMin, 24);
  extendTo(nearMax, 9);
  extendTo(nearMax + 255, 24);
  extendTo(outerMax, 96);
  return points;
}

function sceneryElevation(x, z) {
  const center = valleyCenterAt(z);
  const shoulder = Math.abs(x - center) - valleyHalfWidthAt(z);
  const elevation = groundAt(x, z);
  const { minY, maxY } = playableBounds;
  const beyondValley = Math.max(minY - z, z - maxY, 0);
  const slope = THREE.MathUtils.smoothstep(beyondValley, 0, 245);
  const endRidge = slope * (152 + 24 * Math.cos((x - center) / 57) + 9 * Math.sin(z / 53 + x / 80));
  const exposedHeight = elevation - groundAt(center, z);
  const ridge = THREE.MathUtils.smoothstep(shoulder, 49, 155)
    * THREE.MathUtils.smoothstep(exposedHeight, 66, 140);
  if (!ridge) return elevation + endRidge;
  const crest = Math.sin(z / 127 + x / 244 + Math.sin(z / 194) * 1.4);
  const rise = 32 * crest + 24 * (1 - Math.abs(Math.sin(z / 49 + x / 95 + crest)));
  const folds = 6 * Math.cos(z / 48 + x / 53) + 4 * Math.sin(x / 32 - z / 62);
  return elevation + endRidge + ridge * (rise + folds);
}

function buildGround(root) {
  const { w, h } = frostpassBounds;
  const { minX, maxX, minY, maxY } = playableBounds;
  const horizon = h * 0.65;
  const xs = terrainSamples(-horizon, minX, maxX, w + horizon);
  const zs = terrainSamples(minY - 335, minY, maxY, maxY + 335);
  const positions = new Float32Array(xs.length * zs.length * 3);
  const colors = new Float32Array(positions.length);
  const faces = [];
  const drift = new THREE.Color(0xb7c8d0), fresh = new THREE.Color(0xe8eeee);
  const shale = new THREE.Color(0x65737d), slab = new THREE.Color(0x94999a);
  const ice = new THREE.Color(0x6791a8);
  const compacted = new THREE.Color(0x9c8d7b), frost = new THREE.Color(0xbed6dd);
  const colour = new THREE.Color();
  const ford = crossings.find(crossing => crossing.kind === 'ford');
  for (const [row, z] of zs.entries()) {
    const center = valleyCenterAt(z), halfWidth = valleyHalfWidthAt(z);
    for (const [column, x] of xs.entries()) {
      const elevation = sceneryElevation(x, z);
      const offset = (row * xs.length + column) * 3;
      positions.set([x, elevation, z], offset);
      const shoulder = Math.abs(x - center) - halfWidth;
      const detail = 1 - THREE.MathUtils.smoothstep(shoulder, 62, 312);
      const grain = 0.55 + 0.12 * Math.sin(x * 0.021 + z * 0.018)
        + detail * (0.13 * Math.cos(x * 0.016 - z * 0.057) + 0.07 * Math.sin((x + z) * 0.13));
      if (iceAt(x, z)) {
        const shore = clamp(Math.abs(x - riverCenterAt(z)) / riverHalfWidthAt(z), 0, 1);
        const fordSnow = 1 - THREE.MathUtils.smoothstep(Math.abs(z - ford.y), 4, ford.width * 0.62);
        colour.lerpColors(ice, frost, clamp(shore ** 2 * 0.65 + grain * 0.28 + fordSnow * 0.28, 0, 1));
      } else {
        const slope = Math.hypot(sceneryElevation(x + 6, z) - elevation, sceneryElevation(x, z + 6) - elevation) / 6;
        const fracture = Math.sin(elevation / 7.5 + z / 17 + x / 34 + Math.sin(x / 16 + z / 48));
        const shelf = lerp(0.48, THREE.MathUtils.smoothstep(fracture + Math.sin(z / 39 - x / 57) * 0.32, -0.2, 0.6), detail);
        const exposed = THREE.MathUtils.smoothstep(slope, 0.22, 0.98);
        const traffic = onRoad(x, z);
        colour.lerpColors(drift, fresh, grain).lerp(shale, exposed * (0.38 + shelf * 0.58));
        colour.lerp(slab, exposed * (1 - shelf) * 0.22).lerp(compacted, traffic * (0.52 + grain * 0.20));
      }
      colour.multiplyScalar(0.92 + grain * 0.13).toArray(colors, offset);
      if (row === zs.length - 1 || column === xs.length - 1) continue;
      const a = row * xs.length + column, b = a + xs.length;
      if ((row + column) % 2) faces.push(a, b, a + 1, b, b + 1, a + 1);
      else faces.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const ground = new THREE.BufferGeometry();
  ground.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  ground.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  ground.setIndex(faces);
  ground.computeVertexNormals();
  mesh(root, ground, new THREE.MeshLambertMaterial({ vertexColors: true }), 0, 0, 0);
}

function buildIceCracks(root) {
  const points = [];
  const random = randomSequence(59724);
  for (let z = 32; z < frostpassBounds.h - 25; z += 9 + random() * 16) {
    const width = riverHalfWidthAt(z);
    if (width < 6) continue;
    if (crossings.some(crossing => Math.abs(z - crossing.y) < crossing.width / 2 + 14)) continue;
    const border = random() < 0.5 ? -1 : 1;
    let x = riverCenterAt(z) + border * width * (0.36 + random() * 0.60);
    let current = z;
    for (let crack = 0; crack < 2 + random() * 3; crack++) {
      const nx = x - border * (4 + random() * 12), nz = current + (random() - 0.53) * 16;
      if (!iceAt(nx, nz)) break;
      points.push(x, groundAt(x, current) + 0.7, current, nx, groundAt(nx, nz) + 0.7, nz);
      x = nx;
      current = nz;
    }
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  root.add(new THREE.LineSegments(geometry,
    new THREE.LineBasicMaterial({ color: 0x335c77, transparent: true, opacity: 0.52, depthWrite: false })));
}

function buildAlpineScenery(subject) {
  const random = randomSequence(18041);
  const { minX, maxX, minY, maxY } = playableBounds;
  const pale = [0xa6bccd, 0xd2e1e9, 0xe2edf2];
  const fern = [0x294b50, 0x365c62, 0x45696e];
  const rock = [0x637482, 0x798a95, 0x4e6278];
  const towers = Object.values(towerBuildings);
  function onOpenGround(x, z) {
    return x >= minX - 60 && x <= maxX + 60 && z >= minY - 70 && z <= maxY + 70
      && !iceAt(x, z) && onRoad(x, z, 30) < 0.16
      && !objectives.some(node => Math.hypot(x - node.x, z - node.y) < node.radius + 25)
      && !towers.some(tower => contains(tower.bounds, { x, y: z }, -14))
      && !Object.values(forts).some(fort => Math.abs(x - fort.x) < fort.width / 2 + 65
        && Math.abs(z - fort.y) < fort.depth / 2 + 36);
  }

  const groves = [
    [-1, 150, 76, 117, 46], [1, 308, 93, 126, 53],
    [-1, 488, 91, 127, 42], [1, 612, 104, 125, 49],
    [-1, 752, 75, 108, 40], [1, 890, 89, 101, 42],
    [-1, 1070, 73, 159, 47], [1, 1192, 79, 137, 42],
    [-1, 1368, 92, 119, 46], [1, 1505, 89, 112, 41],
    [-1, 1672, 78, 142, 49], [1, 1811, 78, 124, 52],
    [-1, 1976, 101, 137, 55], [1, 2155, 86, 111, 53],
  ];
  for (const [side, center, rx, rz, count] of groves) {
    for (let i = 0; i < count; i++) {
      const turn = random() * 2 * Math.PI, r = Math.sqrt(random());
      const z = center + Math.sin(turn) * r * rz;
      const cx = valleyCenterAt(z) + side * (valleyHalfWidthAt(z) - 10);
      const x = cx + Math.cos(turn) * r * rx;
      const height = 23 + random() * 45, y = groundAt(x, z);
      const slope = Math.hypot(groundAt(x + 7, z) - y, groundAt(x, z + 7) - y) / 7;
      if (!onOpenGround(x, z) || slope > 1.1) continue;
      subject.add('pillar', 0x574945, x, y + height * 0.20, z, height * 0.09, height * 0.50, height * 0.09, turn);
      for (let layer = 0; layer < 3; layer++) {
        const width = height * (0.54 - layer * 0.13);
        const baseY = y + height * (0.39 + layer * 0.225);
        subject.add('fir', fern[layer], x, baseY, z, width, height * 0.52, width, turn + layer * 0.09);
        subject.add('fir', pale[layer], x, baseY + height * 0.10, z,
          width * 0.83, height * 0.42, width * 0.83, turn + layer * 0.09);
      }
    }
  }
  for (let i = 0; i < 360; i++) {
    const z = minY + random() * (maxY - minY);
    const x = valleyCenterAt(z) + (random() * 2 - 1) * (valleyHalfWidthAt(z) + 44);
    if (!onOpenGround(x, z)) continue;
    const y = groundAt(x, z), size = 5 + random() ** 1.65 * 27, turn = random() * Math.PI;
    const tilt = random() * 0.78 - 0.39;
    subject.add('stone', rock[i % 3], x, y - size * 0.10, z, size * 1.60, size, size * 1.2, turn, tilt);
    if (size > 14) subject.add('stone', pale[i % 3], x, y + size * 0.22, z,
      size * 1.42, size * 0.55, size, turn, tilt);
  }
}

function buildOutcrops(root) {
  const random = randomSequence(63271);
  const stone = newBatch();
  for (const side of [-1, 1]) {
    for (let z = -70 + side * 26; z < frostpassBounds.h + 90; z += 60 + random() * 78) {
      const x = valleyCenterAt(z) + side * (valleyHalfWidthAt(z) + 78 + random() * 67);
      const floor = sceneryElevation(x, z);
      const height = 26 + random() * 32;
      const width = 32 + random() * 42;
      const tilt = side * (0.10 + random() * 0.27);
      stone.add('ridge', 0xf3f7f8, x, floor - height * 0.31, z,
        width, height, width * (0.76 + random() * 0.54), (random() - 0.5) * 0.58, tilt);
    }
  }
  stone.mount(root, false);
}

function roomBounds(rect, base, height) {
  return [rect.minX, rect.maxX].flatMap(x => [rect.minY, rect.maxY].flatMap(z =>
    [base, base + height].map(y => new THREE.Vector3(x, y, z))));
}

function viewBounds() {
  const { minY, maxY } = playableBounds;
  const bounds = [];
  const centerZ = (minY + maxY) / 2;
  const centerX = valleyCenterAt(centerZ);
  for (let i = 0; i <= 10; i++) {
    const z = lerp(minY + 18, maxY - 14, i / 10);
    for (const side of [-1, 1]) {
      const x = valleyCenterAt(z) + side * (valleyHalfWidthAt(z) + 23);
      bounds.push(new THREE.Vector3(x, groundAt(x, z), z));
    }
  }
  for (const fort of Object.values(forts)) bounds.push(...roomBounds(fort.bounds, fort.base, 116));
  for (const tower of Object.values(towerBuildings)) bounds.push(...roomBounds(tower.bounds, tower.base, 115));
  for (const site of objectives) {
    if (!site.floor) bounds.push(new THREE.Vector3(site.x, groundAt(site.x, site.y) + 64, site.y));
  }
  for (const { x, y } of passes) bounds.push(new THREE.Vector3(x, groundAt(x, y) + 45, y));
  return { bounds, center: new THREE.Vector3(centerX, groundAt(centerX, centerZ) + 18, centerZ) };
}

function structureBeam(batch, a, b, height, thickness, color, lift = 0) {
  const dx = b.x - a.x, dz = b.y - a.y;
  const length = Math.hypot(dx, dz);
  const startY = groundAt(a.x, a.y), endY = groundAt(b.x, b.y);
  batch.add('box', color, (a.x + b.x) / 2, (startY + endY) / 2 + height / 2 + lift, (a.y + b.y) / 2,
    thickness, height, Math.hypot(length, endY - startY), Math.atan2(dx, dz), 0, -Math.atan2(endY - startY, length));
}

function buildCrossing(batch, crossing) {
  const { x, y: z, width, span, kind } = crossing;
  const deck = kind === 'stone' ? 0x96a4aa : 0x826b5a;
  const pier = kind === 'stone' ? 0x667b88 : 0x48433e;
  if (kind === 'ford') {
    for (const offset of [-1, 1]) {
      for (const xOffset of [-0.52, -0.32, 0.32, 0.52]) {
        const mx = x + xOffset * span, mz = z + offset * width * 0.41;
        const baseY = groundAt(mx, mz);
        batch.add('stone', 0xa1c5d8, mx, baseY + 2, mz, 14, 9, 24, offset * xOffset * 3);
      }
      for (const xOffset of [-0.56, 0.56]) {
        const mx = x + xOffset * span, mz = z + offset * width * 0.31;
        batch.add('pillar', 0x6c6250, mx, groundAt(mx, mz) + 10, mz, 4, 20, 4, 0, offset * 0.15);
      }
    }
    return;
  }

  const length = span, deckWidth = width - 5;
  const sections = kind === 'stone' ? 9 : 16;
  const board = length / sections;
  for (let i = 0; i < sections; i++) {
    const x1 = x - length / 2 + i * board, x2 = x1 + board;
    structureBeam(batch, { x: x1 + 0.35, y: z }, { x: x2 - 0.35, y: z }, 4, deckWidth,
      i % 3 ? deck : pier, -3.1);
  }
  for (const edge of [-1, 1]) {
    const railZ = z + edge * (width / 2 - 1);
    for (let i = 0; i < 5; i++) {
      const x1 = x - length / 2 + i * length / 5;
      const x2 = x1 + length / 5;
      structureBeam(batch, { x: x1, y: railZ }, { x: x2, y: railZ }, kind === 'stone' ? 6 : 3, 5, pier, 3);
      if (kind === 'stone') structureBeam(batch, { x: x1, y: railZ }, { x: x2, y: railZ }, 1.5, 5.9, snow, 9);
      const baseY = groundAt(x1, railZ);
      batch.add('box', pier, x1, baseY + 3, railZ, 7, 17, 8);
      batch.add('box', snow, x1, baseY + 11.7, railZ, 7.8, 1.8, 8.6);
    }
  }
  for (const end of [-1, 1]) {
    const abutment = x + end * (span * 0.5 - 5);
    for (const side of [-1, 1]) {
      const edge = z + side * (width * 0.5 + 4);
      const grade = groundAt(abutment, edge);
      batch.add('box', pier, abutment, grade + 1, edge, 17, 13, 9);
      batch.add('box', snow, abutment, grade + 8, edge, 18, 1.8, 9.5);
    }
  }
}

function roof(batch, color, x, y, z, width, depth, rise, yaw = 0) {
  batch.add('gable', color, x, y + rise / 2, z, width, rise, depth, yaw);
  batch.add('gable', snow, x, y + rise * 0.59, z, width * 0.91, rise * 0.86, depth * 1.015, yaw);
}

function floorSlab(batch, bounds, y, color, thickness = 2) {
  const { minX, minY, maxX, maxY } = bounds;
  batch.add('box', color, (minX + maxX) / 2, y - thickness / 2, (minY + maxY) / 2,
    maxX - minX, thickness, maxY - minY);
}

function wallMesh(batch, wall, y, color, height = wall.height) {
  const dx = wall.b.x - wall.a.x, dz = wall.b.y - wall.a.y;
  batch.add('box', color, (wall.a.x + wall.b.x) / 2, y + height / 2, (wall.a.y + wall.b.y) / 2,
    Math.hypot(dx, dz) + wall.thickness, height, wall.thickness, -Math.atan2(dz, dx));
}

function cutawayWalls(base, upper, walls, y, paint) {
  const sill = 8;
  for (const wall of walls) {
    wallMesh(base, wall, y, paint.dark, sill);
    wallMesh(upper, wall, y + sill, paint.wall, wall.height - sill);
    wallMesh(upper, wall, y + wall.height, paint.trim, 2);
  }
}

function buildFort(batch, root, fort) {
  const { side, x, y: z, base, bounds, hall, gallery, direction } = fort;
  const paint = shades[side];
  const gate = new THREE.Group();
  const hallWalls = new THREE.Group();
  const roofs = new THREE.Group();
  root.add(gate, hallWalls, roofs);
  const movingGate = newBatch(), walls = newBatch(), covers = newBatch();

  floorSlab(batch, bounds, base + 0.5, paint.trim);
  for (const wall of fort.walls) {
    if (wall.gateSide) {
      wallMesh(movingGate, wall, base, paint.dark);
      const length = wall.b.y - wall.a.y;
      for (const lift of [7, 19]) {
        batch.add('box', paint.trim, wall.a.x, base + 32 + lift, z - length / 2, 14, 8, 15);
        batch.add('box', paint.trim, wall.a.x, base + 32 + lift, z + length / 2, 14, 8, 15);
        movingGate.add('box', paint.trim, wall.a.x, base + lift, z, wall.thickness + 2, 3.5, length);
      }
      batch.add('box', paint.dark, wall.a.x, base + 45, z, 14, 8, length + 16);
    } else {
      wallMesh(batch, wall, base, paint.wall);
      wallMesh(batch, wall, base + wall.height, paint.trim, 3);
      const dx = wall.b.x - wall.a.x, dz = wall.b.y - wall.a.y;
      const count = Math.floor(Math.hypot(dx, dz) / 15);
      const yaw = -Math.atan2(dz, dx);
      for (let i = 1; i < count; i++) {
        batch.add('box', snow, wall.a.x + dx * i / count, base + 35, wall.a.y + dz * i / count,
          7, 5, 9, yaw);
      }
    }
  }

  cutawayWalls(batch, walls, fort.hallWalls, base, paint);
  wallMesh(batch, fort.galleryWall, base, paint.dark);
  floorSlab(batch, gallery, base + 0.9, paint.wall);
  floorSlab(batch, hall, base + 1.3, side === 'p' ? 0x7e6f62 : 0x886e55);
  const hallX = (hall.minX + hall.maxX) / 2;
  const hallWidth = hall.maxX - hall.minX;
  const hallDepth = hall.maxY - hall.minY;
  for (let plank = hall.minY + 8; plank < hall.maxY - 5; plank += 10) {
    batch.add('box', 0x5b5048, hallX, base + 1.4, plank, hallWidth - 7, 0.3, 0.8);
  }
  batch.add('box', paint.roof, fort.commander.x, base + 1.9, z, 25, 1.2, 40);
  for (const offset of [-1, 1]) {
    const edge = z + offset * (hallDepth / 2 - 5);
    batch.add('box', sideColor[side], hallX - direction * 19, base + 11, edge, 12, 20, 1.4);
  }
  floorSlab(covers, hall, base + fort.hallHeight, paint.trim, 2);
  roof(covers, paint.roof, hallX, base + fort.hallHeight + 2, z, hallWidth + 9, hallDepth + 9, 19);
  floorSlab(covers, gallery, base + fort.galleryHeight, paint.roof, 4);
  for (const px of [bounds.minX, bounds.maxX]) {
    for (const pz of [bounds.minY, bounds.maxY]) {
      batch.add('box', paint.dark, px, base + 20, pz, 13, 40, 13);
      batch.add('box', snow, px, base + 41, pz, 15, 3, 15);
    }
  }
  const { spawn } = fort;
  const spawnY = groundAt(spawn.x, spawn.y);
  batch.add('pillar', paint.dark, spawn.x + direction * 24, spawnY + 11, spawn.y - 13, 2.6, 23, 2.6);
  batch.add('box', sideColor[side], spawn.x + direction * 30, spawnY + 19, spawn.y - 13, 13, 8, 1.3);

  movingGate.mount(gate);
  walls.mount(hallWalls);
  covers.mount(roofs);
  return {
    gate,
    show(level) { roofs.visible = hallWalls.visible = level === 0; },
  };
}

function buildSupplyDepot(batch, fort) {
  const depot = fort.supply;
  if (!depot) return;
  const y = groundAt(depot.x, depot.y);
  batch.add('box', 0x798086, depot.x, y + 0.8, depot.y, 26, 1.6, 22);
  for (const [dx, dz, height] of [[-6, -3, 8], [6, 4, 10], [6, -5, 6]]) {
    const x = depot.x + dx, z = depot.y + dz;
    batch.add('box', 0xa67d54, x, y + height / 2, z, 9, height, 8, dx * 0.025);
    batch.add('box', 0xe1b266, x, y + height, z, 9.4, 1.4, 8.4, dx * 0.025);
  }
}

function guardPostMarker(root, post, side) {
  const geometry = new THREE.RingGeometry(11.8, 13, 18).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: sideColor[side], transparent: true, opacity: 0.24, depthWrite: false,
  });
  return mesh(root, geometry, material, post.x, groundAt(post.x, post.y) + 1.3, post.y);
}

function groupAt(root, x, z) {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  root.add(group);
  return group;
}

function structureSite(site, offset) {
  let best, bestScore = Infinity;
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    const x = site.x + Math.sin(angle) * offset, z = site.y + Math.cos(angle) * offset;
    if (iceAt(x, z)) continue;
    const elevation = groundAt(x, z);
    const slope = Math.hypot(groundAt(x + 9, z) - elevation, groundAt(x, z + 9) - elevation) / 9;
    const neighbors = objectives.some(node => node.id !== site.id
      && Math.hypot(node.x - x, node.y - z) < node.radius + 16);
    const score = onRoad(x, z, 25) * 3 + slope + (neighbors ? 2 : 0);
    if (score < bestScore) {
      best = { x, z, elevation, angle };
      bestScore = score;
    }
  }
  return best || { x: site.x + offset, z: site.y, elevation: groundAt(site.x + offset, site.y), angle: Math.PI / 2 };
}

function buildTower(root, tower) {
  const { x, y: z, base, rise, bounds, platform, opening, stair, side } = tower;
  const paint = shades[side];
  const deckY = base + rise;
  const lowerWalls = new THREE.Group(), upperDeck = new THREE.Group();
  const upperWalls = new THREE.Group(), cap = new THREE.Group();
  const towerGroup = new THREE.Group();
  root.add(towerGroup);
  towerGroup.add(lowerWalls, upperDeck, cap);
  upperDeck.add(upperWalls);
  const ground = newBatch(), lower = newBatch(), deck = newBatch(), upper = newBatch(), cover = newBatch();

  floorSlab(ground, bounds, base + 0.7, paint.trim);
  cutawayWalls(ground, lower, tower.walls, base, paint);
  cutawayWalls(deck, upper, tower.upperWalls, deckY, paint);
  floorSlab(deck, { ...platform, minX: opening.maxX }, deckY, 0x89745d, 3.4);
  floorSlab(deck, { ...opening, minY: platform.minY, maxY: opening.minY }, deckY, 0x89745d, 3.4);
  floorSlab(deck, { ...opening, minY: opening.maxY, maxY: platform.maxY }, deckY, 0x89745d, 3.4);
  for (let pz = platform.minY + 4; pz < platform.maxY; pz += 6) {
    const left = pz >= opening.minY && pz <= opening.maxY ? opening.maxX : platform.minX;
    deck.add('box', 0x615748, (left + platform.maxX) / 2, deckY + 0.2, pz,
      platform.maxX - left, 0.4, 0.6);
  }

  const steps = 13;
  const run = stair.b.y - stair.a.y;
  for (let i = 0; i < steps; i++) {
    const fraction = (i + 0.5) / steps;
    const pz = stair.a.y + run * fraction;
    const top = base + rise * fraction;
    ground.add('box', i % 2 ? 0x816e56 : 0x927d64, stair.a.x, top - 1.6, pz,
      stair.width, 3.2, Math.abs(run) / steps + 0.3);
    if (i % 3 === 0) {
      for (const edge of [-1, 1]) {
        ground.add('box', 0x4a4241, stair.a.x + edge * (stair.width / 2 - 1), top + 5, pz, 2.2, 11, 2.2);
      }
    }
  }
  for (const edge of [-1, 1]) {
    ground.add('box', 0x635547, stair.a.x + edge * (stair.width / 2 - 1), base + rise / 2 + 10,
      (stair.a.y + stair.b.y) / 2, 2.4, 2.4, Math.hypot(run, rise), 0, 0, Math.atan2(rise, -run));
  }

  const roofHeight = tower.upperWalls[0].height;
  roof(cover, paint.roof, x, deckY + roofHeight + 2, z, bounds.maxX - bounds.minX + 10,
    bounds.maxY - bounds.minY + 10, tower.supplyTower ? 13 : 18);
  upper.add('box', sideColor[side], x, deckY + 25, z + (side === 'p' ? -41 : 41), 15, 17, 1.7);
  if (tower.supplyTower) {
    upper.add('box', 0xd59d64, x - 31, deckY + 23, z + (side === 'p' ? -42 : 42), 5, 7, 4);
    upper.add('box', 0xd59d64, x + 31, deckY + 23, z + (side === 'p' ? -42 : 42), 5, 7, 4);
  }

  ground.mount(towerGroup);
  lower.mount(lowerWalls);
  deck.mount(upperDeck);
  upper.mount(upperWalls);
  cover.mount(cap);
  const structure = [towerGroup, lowerWalls, upperDeck, upperWalls].flatMap(group =>
    group.children.filter(object => object.isInstancedMesh)).map(object => object.material);
  const marker = objectiveMarker(upperDeck, tower.flag);
  const caption = label(towerGroup, tower.name, x, deckY + roofHeight + 35, z, 1.12);

  const fire = new THREE.Group();
  towerGroup.add(fire);
  const flameShape = new THREE.ConeGeometry(0.5, 1, 5);
  const flames = [[-26, -17, 18], [7, 12, 19], [23, -18, 15], [18, 24, 12]].map(([dx, dz, height], i) => ({
    flame: mesh(fire, flameShape, new THREE.MeshBasicMaterial({ color: [0xffa32f, 0xffe29b, 0xf8712e][i % 3] }),
      x + dx, deckY + 6 + height / 2, z + dz),
    height,
  }));
  fire.visible = false;
  let level = 0, burnt = false;
  function show(next) {
    level = next;
    lowerWalls.visible = next !== 1;
    upperDeck.visible = next !== 1;
    upperWalls.visible = next === 0 && !burnt;
    cap.visible = next === 0 && !burnt;
    caption.visible = next === 0;
  }
  return {
    show,
    update(node, time, now) {
      if (burnt !== node.destroyed) {
        burnt = node.destroyed;
        for (const material of structure) material.color.setHex(burnt ? 0x766362 : 0xffffff);
        show(level);
      }
      marker.update(node, now);
      fire.visible = !node.destroyed && node.burningUntil > time && level !== 1;
      if (!fire.visible) return;
      for (const [i, { flame, height }] of flames.entries()) {
        const wave = Math.sin(now / 86 + i * 1.9);
        flame.scale.set(height * 0.52, height * (1.05 + wave * 0.21), height * 0.63);
        flame.rotation.z = wave * 0.19;
      }
    },
  };
}

function buildSite(batch, node) {
  const { x, y: z, kind, radius } = node;
  const outside = radius + 15;
  if (kind === 'graveyard') {
    const stone = 0x8299a8;
    for (const offset of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const px = x + offset * (outside - 6 + i * 3), pz = z - outside * 0.52 + i * 17;
        const y = groundAt(px, pz);
        batch.add('box', stone, px, y + 6, pz, 8, 12 + i * 2, 4, 0.3 - i * 0.18, offset * 0.09);
        batch.add('box', snow, px, y + 12 + i, pz, 8.5, 2.2, 4.5);
      }
    }
    const post = structureSite(node, outside + 6);
    const trim = shades[node.owner]?.trim || 0xaab4af;
    if (node.stagingFor) {
      batch.add('box', 0x726959, post.x, post.elevation + 4, post.z, 38, 9, 30, post.angle);
      roof(batch, 0x688780, post.x, post.elevation + 9, post.z, 40, 32, 19, post.angle);
      batch.add('box', 0xac9470, post.x + 29, groundAt(post.x + 29, post.z) + 4, post.z, 14, 8, 11);
      batch.add('box', 0x8d755a, post.x + 26, groundAt(post.x + 26, post.z + 13) + 5, post.z + 13, 10, 10, 10);
    } else if (node.frontline) {
      batch.add('box', 0x6b747b, post.x, post.elevation + 2, post.z, 32, 4, 23, post.angle);
      batch.add('box', 0x756857, post.x, post.elevation + 11, post.z, 22, 18, 16, post.angle);
      roof(batch, 0x50666e, post.x, post.elevation + 20, post.z, 28, 23, 10, post.angle);
    } else {
      batch.add('box', 0x667272, post.x, post.elevation + 4, post.z, 25, 9, 19, post.angle);
      batch.add('box', trim, post.x, post.elevation + 13, post.z, 20, 13, 18, post.angle);
      roof(batch, 0x637574, post.x, post.elevation + 19, post.z, 25, 24, 12, post.angle);
    }
  } else if (kind === 'mine') {
    const mine = structureSite(node, outside);
    const { angle } = mine;
    const at = (dx, dz) => ({
      x: mine.x + dx * Math.cos(angle) + dz * Math.sin(angle),
      z: mine.z - dx * Math.sin(angle) + dz * Math.cos(angle),
    });
    const part = (shape, color, dx, dz, lift, width, height, depth, roll = 0) => {
      const { x, z } = at(dx, dz);
      batch.add(shape, color, x, mine.elevation + lift, z, width, height, depth, angle, roll);
    };
    const ore = 0x78a9bd;
    part('stone', 0x566979, 1, 18, 5, 81, 34, 48, 0.16);
    part('stone', snow, -22, 17, 23, 35, 12, 30, 0.1);
    part('box', 0x333c41, 0, 1, 12, 32, 25, 5);
    for (const offset of [-1, 1]) {
      part('box', 0x78644f, offset * 14, -3, 13, 5, 26, 8, offset * 0.14);
      part('stone', ore, offset * 32, -8, 3, 13, 9, 12, 0.25);
      part('box', 0x716450, offset * 4, -17, 0.45, 1.4, 0.9, 22);
    }
    part('box', 0x6b5747, 0, -3, 26, 37, 6, 10);
    part('box', snow, 0, -3, 30, 39, 2.5, 11);
  } else if (kind === 'armory') {
    const y = groundAt(x, z);
    batch.add('pillar', 0x7b8589, x, y + 0.4, z, 35, 2, 35);
    const post = structureSite(node, outside - 6);
    batch.add('box', 0x6a777c, post.x, post.elevation + 10, post.z, 30, 20, 24, post.angle);
    roof(batch, 0x68717a, post.x, post.elevation + 20, post.z, 33, 27, 11, post.angle);
    batch.add('pillar', 0x746451, post.x - 17, post.elevation + 5, post.z + 3, 9, 10, 9);
    batch.add('box', 0x967b5c, post.x + 17, post.elevation + 4, post.z - 3, 11, 8, 12, post.angle);
  }
}

function buildPass(root, batch, pass) {
  const { x, y: z } = pass;
  const boardwalk = pass.id === 'east-ledge';
  if (boardwalk) {
    for (let step = -6; step <= 6; step++) {
      const px = x + step * 0.9, pz = z + step * 6;
      batch.add('box', step % 2 ? 0x716452 : 0x83705b, px, groundAt(px, pz) + 1.4, pz, 30, 2, 5.8);
    }
  }
  for (const side of [-1, 1]) {
    const px = x + side * 23;
    const y = groundAt(px, z);
    if (!boardwalk) {
      batch.add('stone', 0x73818a, px, y + 3, z, 16, 10, 13);
      batch.add('stone', 0xc9d9df, px + 2, y + 9, z - 1, 10, 9, 9, side * 0.25);
    }
    batch.add('box', 0x6e5d4a, px, y + 10, z, 3, 20, 3, 0, side * 0.1);
    batch.add('box', 0xd4b479, px, y + 20, z, 5, 6, 5);
  }
  label(root, pass.name, x, groundAt(x, z) + 39, z, 0.9);
}

function terrainRing(root, node) {
  const divisions = 48;
  const vertices = [], faces = [];
  const outerRadius = node.radius;
  for (let i = 0; i <= divisions; i++) {
    const angle = i * Math.PI * 2 / divisions;
    for (const radius of [outerRadius - 2.7, outerRadius]) {
      const x = node.x + Math.cos(angle) * radius, z = node.y + Math.sin(angle) * radius;
      vertices.push(x, elevationAt(x, z, node) + 1.1, z);
    }
    if (i < divisions) {
      const index = i * 2;
      faces.push(index, index + 2, index + 1, index + 1, index + 2, index + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(faces);
  const progressGeometry = geometry.clone();
  const base = mesh(root, geometry,
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.62, depthWrite: false }), 0, 0, 0);
  const progress = mesh(root, progressGeometry,
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 0, 0.65, 0);
  return { base, progress, divisions };
}

function signTexture(title) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 104;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  context.font = '700 31px "Microsoft YaHei", sans-serif';
  const width = Math.min(248, context.measureText(title).width + 26);
  const left = (256 - width) / 2;
  context.fillStyle = '#182932e8';
  context.fillRect(left, 5, width, 40);
  context.strokeStyle = '#b3cdd0a8';
  context.strokeRect(left + 0.5, 5.5, width - 1, 39);
  context.fillStyle = '#f3f9fc';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(title, 128, 26);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function label(root, title, x, y, z, scale = 1) {
  const texture = signTexture(title);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false }));
  sprite.position.set(x, y, z);
  sprite.scale.set(138 * scale, 28 * scale, 1);
  const worldPosition = new THREE.Vector3();
  sprite.onBeforeRender = (_renderer, _scene, camera) => {
    const distance = camera.position.distanceTo(worldPosition.setFromMatrixPosition(sprite.matrixWorld));
    const size = scale * clamp(distance / 1250, 0.25, frostpassScale) / frostpassScale;
    sprite.scale.set(138 * size, 28 * size, 1);
    sprite.updateMatrixWorld();
  };
  root.add(sprite);
  return sprite;
}

function objectiveMarker(root, site) {
  const anchor = groupAt(root, site.x, site.y);
  anchor.position.y = elevationAt(site.x, site.y, site);
  const mast = site.floor ? 21 : 37;
  const pole = mesh(anchor, new THREE.CylinderGeometry(1.5, 2.1, mast, 7),
    new THREE.MeshLambertMaterial({ color: 0x4b5254 }), 0, mast / 2, 0);
  pole.castShadow = true;
  const geometry = new THREE.PlaneGeometry(19, 13);
  const fabric = mesh(anchor, geometry, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 9.5, mast - 8, 0);
  const gem = mesh(anchor, new THREE.OctahedronGeometry(3.5), new THREE.MeshBasicMaterial(), 0, mast + 2, 0);
  const { base, progress, divisions } = terrainRing(root, site);
  const caption = label(root, site.name, site.x, anchor.position.y + mast + 16, site.y);
  return {
    update(node, now) {
      const tint = sideColor[node.owner] || sideColor.neutral;
      const active = node.kind !== 'armory' || node.open;
      anchor.visible = base.visible = caption.visible = !node.destroyed;
      const shown = sideColor[node.capturing || node.burningBy] || tint;
      fabric.material.color.setHex(shown);
      gem.material.color.setHex(!active ? 0x787b7c : node.kind === 'armory' ? 0xf2bb65 : shown);
      base.material.color.setHex(tint);
      base.material.opacity = node.contested ? 0.45 + Math.sin(now / 140) * 0.15 : active ? 0.66 : 0.30;
      const progressCount = !node.destroyed && node.capturing ? Math.ceil(node.progress * divisions) * 6 : 0;
      progress.visible = progressCount > 0;
      progress.geometry.setDrawRange(0, progressCount);
      progress.material.color.setHex(shown);
      const points = geometry.attributes.position;
      for (let i = 0; i < points.count; i++) {
        const x = points.getX(i);
        points.setZ(i, (x + 9.5) * Math.sin(now / 220 + x * 0.10) * 0.12);
      }
      points.needsUpdate = true;
    },
  };
}

function wagonModel(root) {
  const anchor = new THREE.Group();
  anchor.scale.setScalar(frostpassExpansion);
  root.add(anchor);
  const batch = newBatch();
  batch.add('box', 0x715441, 0, 6, 0, 16, 5, 24);
  batch.add('box', 0x86694f, 0, 11, -3, 13, 9, 14);
  batch.add('box', 0xb89a6a, 0, 15, -3, 14, 2.1, 15);
  batch.add('box', 0x665046, 0, 5, 16, 5, 2, 15);
  for (const x of [-9, 9]) {
    for (const z of [-8, 8]) {
      batch.add('wheel', 0x433834, x, 4.6, z, 8.6, 2.4, 8.6, 0, Math.PI / 2);
    }
  }
  batch.mount(anchor);
  const lamp = mesh(anchor, new THREE.OctahedronGeometry(4), new THREE.MeshBasicMaterial(), 0, 23, 0);
  let current = null;
  return {
    update(wagon) {
      anchor.visible = Boolean(wagon);
      if (!wagon) { current = null; return; }
      if (current === wagon) {
        const dx = wagon.x - anchor.position.x, dz = wagon.y - anchor.position.z;
        if (dx * dx + dz * dz > 0.0001) anchor.rotation.y = Math.atan2(dx, dz);
      } else {
        anchor.rotation.y = forts[wagon.side].direction * -Math.PI / 2;
      }
      current = wagon;
      anchor.position.set(wagon.x, worldGroundAt(wagon.x, wagon.y), wagon.y);
      lamp.material.color.setHex(wagon.interceptProgress > 0 ? 0xffce63 : sideColor[wagon.side]);
    },
  };
}

function salvageModels(root) {
  const boxGeometry = new THREE.BoxGeometry();
  const gemGeometry = new THREE.OctahedronGeometry(1, 0);
  const boxMaterial = new THREE.MeshLambertMaterial({ color: 0xdba16b });
  const gemMaterial = new THREE.MeshBasicMaterial();
  const stamp = new THREE.Object3D();
  const tint = new THREE.Color();
  let capacity = 0, boxes, gems;

  function resize(size) {
    for (const previous of [boxes, gems]) {
      if (!previous) continue;
      previous.removeFromParent();
      previous.dispose();
    }
    capacity = size;
    boxes = new THREE.InstancedMesh(boxGeometry, boxMaterial, size);
    gems = new THREE.InstancedMesh(gemGeometry, gemMaterial, size);
    for (const instance of [boxes, gems]) {
      instance.count = 0;
      instance.frustumCulled = false;
      root.add(instance);
    }
  }
  resize(32);

  return {
    update(salvage, time, now) {
      if (salvage.length > capacity) resize(Math.max(salvage.length, capacity * 2));
      boxes.count = gems.count = salvage.length;
      for (const [i, piece] of salvage.entries()) {
        const unit = piece.carrier;
        const height = worldElevationAt(piece.x, piece.y, unit || piece);
        const lift = unit ? unitModelHeight(unit, time) + 6 : 0;
        const scale = unit ? 1 : frostpassExpansion;
        const size = Math.min(1.5, 0.9 + piece.amount * 0.095);
        stamp.position.set(piece.x, height + lift + 3 * scale, piece.y);
        stamp.rotation.set(0, (now / 1450 + i * 0.77) % (Math.PI * 2), 0);
        stamp.scale.set(7.5, 5.1, 6.3).multiplyScalar(size * scale);
        stamp.updateMatrix();
        boxes.setMatrixAt(i, stamp.matrix);
        stamp.position.y += (6 + size) * scale;
        stamp.scale.setScalar(2.4 * size * scale);
        stamp.updateMatrix();
        gems.setMatrixAt(i, stamp.matrix);
        gems.setColorAt(i, tint.setHex(sideColor[piece.side]));
      }
      boxes.instanceMatrix.needsUpdate = gems.instanceMatrix.needsUpdate = true;
      if (gems.instanceColor) gems.instanceColor.needsUpdate = true;
    },
  };
}

function reconModel(root, side) {
  const plane = new THREE.Group();
  plane.scale.setScalar(frostpassExpansion);
  root.add(plane);
  const skin = new THREE.BufferGeometry();
  const vertices = [
    0, 4, 29, -27, 0, -4, -9, 2, -19, 0, -1, -25,
    9, 2, -19, 27, 0, -4, 0, 7.5, 1,
  ];
  skin.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  skin.setIndex([0, 6, 1, 1, 6, 2, 2, 6, 3, 3, 6, 4, 4, 6, 5, 5, 6, 0]);
  skin.computeVertexNormals();
  const membrane = mesh(plane, skin,
    new THREE.MeshLambertMaterial({ color: 0xf3e0b1, side: THREE.DoubleSide }), 0, 0, 0);
  membrane.receiveShadow = false;

  const frame = newBatch();
  frame.add('box', 0x63483c, 0, 2, 0, 2, 1.8, 55, 0, 0, -0.092);
  frame.add('box', sideColor[side], 0, 2.1, -6, 48, 1.3, 2.8);
  frame.add('box', sideColor[side], 0, 1.3, -30, 5.5, 1.1, 14);
  frame.add('box', sideColor[side], 0, -1.5, -39, 3.5, 1.1, 11, 0, 0, 0.34);
  frame.add('box', 0x997d61, 0, -5.4, -5, 7, 7, 10);
  frame.mount(plane, false);
  const shadow = mesh(root, new THREE.CircleGeometry(0.5, 16).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x2e4d60, transparent: true, opacity: 0.18, depthWrite: false }), 0, 0, 0);
  shadow.scale.set(46, 1, 37).multiplyScalar(frostpassExpansion);

  return {
    update(flight, now) {
      plane.visible = shadow.visible = Boolean(flight);
      if (!flight) return;
      const terrain = worldGroundAt(flight.x, flight.y);
      const axis = Math.PI / 2 - flight.heading;
      const beat = Math.sin(now / 350);
      const altitude = Math.max(terrain + 45 * frostpassExpansion, flight.altitude) + beat * 1.4 * frostpassExpansion;
      plane.position.set(flight.x, altitude, flight.y);
      plane.rotation.set(0.1 * beat, axis, 0.18 * Math.sin(now / 490), 'YXZ');
      shadow.position.set(flight.x, terrain + 1.65 * frostpassExpansion, flight.y);
      shadow.rotation.y = axis;
    },
  };
}

function readinessLamps(root, fort) {
  const baseX = fort.gate.x + fort.direction * 11, baseZ = fort.gate.y + fort.gate.width / 2 + 8;
  const geometry = new THREE.OctahedronGeometry(3.1);
  const lamps = [0, 8, 16].map(offset => mesh(root, geometry, new THREE.MeshBasicMaterial(),
    baseX, groundAt(baseX, baseZ) + 10 + offset, baseZ));
  return {
    update(value) {
      for (const [index, lamp] of lamps.entries()) lamp.material.color.setHex(value > index ? 0xffbf58 : 0x3c4247);
    },
  };
}

function observeBuildings(view, buildings) {
  const controls = document.createElement('div');
  controls.className = 'frost-build-view';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', '建筑剖面');
  controls.hidden = true;
  controls.innerHTML = '<span></span><button type="button" data-level="0">外观</button>' +
    '<button type="button" data-level="1">一楼</button><button type="button" data-level="2">二楼</button>';
  view.container.appendChild(controls);
  const buttons = [...controls.querySelectorAll('button')];
  const caption = controls.querySelector('span');
  let selected = null, level = 0, automatic = false;

  function show(building, next) {
    if (selected === building && level === next) return;
    if (selected && selected !== building) selected.model.show(0);
    selected = building;
    level = next;
    controls.hidden = !selected;
    if (!selected) return;
    selected.model.show(level);
    caption.textContent = selected.layout.name;
    buttons[1].textContent = selected.layout.stair ? '一楼' : '大厅';
    buttons[2].hidden = !selected.layout.stair;
    for (const button of buttons) button.setAttribute('aria-pressed', String(Number(button.dataset.level) === level));
  }

  function focus(building, next) {
    automatic = false;
    show(building, next);
    const { bounds, hall, base, rise } = building.layout;
    const elevation = next === 2 ? base + rise : base;
    const rect = next && hall ? hall : bounds;
    const size = next ? 32 : hall ? 68 : 103;
    view.focusBounds(roomBounds(rect, elevation, size).map(point => point.multiplyScalar(frostpassScale)));
  }

  function clearCutaway() {
    automatic = false;
    show(null, 0);
  }

  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (selected && button) focus(selected, Number(button.dataset.level));
  });

  return {
    focusBuilding(id) {
      const building = buildings.get(id);
      if (!building) return false;
      focus(building, building.layout.stair ? 2 : 1);
      return true;
    },
    clearCutaway,
    track(sim) {
      const unit = view.followedUnitId === null ? null : sim.unitById(view.followedUnitId);
      if (!unit) {
        if (automatic) clearCutaway();
        return;
      }
      automatic = true;
      if (unit.floor || unit.ramp) {
        show(buildings.get(unit.ramp || unit.floor) || null, unit.floor ? 2 : 1);
        return;
      }
      const location = { x: unit.x / frostpassScale, y: unit.y / frostpassScale };
      for (const building of buildings.values()) {
        const { layout } = building;
        if (contains(layout.hall || layout.bounds, location)
            || (layout.gallery && contains(layout.gallery, location))) {
          show(building, 1);
          return;
        }
      }
      show(null, 0);
    },
    visible(entity) {
      if (!level || !selected?.layout.stair) return true;
      const { id, bounds } = selected.layout;
      if (entity.ramp === id) return true;
      const location = { x: entity.x / frostpassScale, y: (entity.worldY ?? entity.y) / frostpassScale };
      if (entity.floor === id || contains(bounds, location)) return level === 2 ? entity.floor === id : entity.floor !== id;
      return true;
    },
    unmount() { controls.remove(); },
  };
}

export function mountFrostpassScene(view, root) {
  root.add(new THREE.HemisphereLight(0xc6e9ff, 0x8d9ba4, 0.50));
  const landscape = new THREE.Group();
  landscape.scale.setScalar(frostpassScale);
  root.add(landscape);
  buildGround(landscape);
  buildOutcrops(landscape);
  buildIceCracks(landscape);
  const batch = newBatch();
  buildAlpineScenery(batch);

  for (const crossing of crossings) buildCrossing(batch, crossing);
  for (const pass of passes) buildPass(landscape, batch, pass);
  const sides = ['p', 'e'];
  const gates = {}, lamps = {}, recon = {}, posts = {};
  const buildings = new Map();
  const wagons = new Map(), markers = new Map(), towers = new Map();
  const cargo = salvageModels(root);
  const { bounds, center } = viewBounds();
  for (const side of sides) {
    const fort = forts[side];
    const model = buildFort(batch, landscape, fort);
    gates[side] = model.gate;
    buildings.set(fort.id, { layout: fort, model });
    lamps[side] = readinessLamps(landscape, fort);
    recon[side] = reconModel(root, side);
    posts[side] = fort.guardPosts.map(post => guardPostMarker(landscape, post, side));
    buildSupplyDepot(batch, fort);
    const height = groundAt(fort.x, fort.y);
    label(landscape, fort.name, fort.x, height + 116, fort.y, 1.30);
  }
  for (const site of objectives) {
    if (site.kind === 'tower') {
      const tower = towerBuildings[site.id];
      const model = buildTower(landscape, tower);
      towers.set(site.id, model);
      buildings.set(site.id, { layout: tower, model });
    } else {
      markers.set(site.id, objectiveMarker(landscape, site));
      buildSite(batch, site);
    }
    if (site.kind === 'mine') wagons.set(site.id, wagonModel(root));
  }
  batch.mount(landscape);
  for (const point of bounds) point.multiplyScalar(frostpassScale);
  center.multiplyScalar(frostpassScale);
  const observer = observeBuildings(view, buildings);

  function update(sim, now) {
    observer.track(sim);
    for (const node of sim.nodes) {
      markers.get(node.id)?.update(node, now);
      towers.get(node.id)?.update(node, sim.t, now);
    }
    for (const side of sides) {
      gates[side].visible = !sim.fortGates[side];
      lamps[side].update(sim.readiness[side]);
      const flight = sim.reconFlights?.find(flight => flight.side === side);
      recon[side].update(flight, now);
      for (const [index, post] of posts[side].entries()) {
        post.visible = Boolean(sim.guards?.[side]?.[index] && !sim.guards[side][index].dead);
      }
    }
    for (const [id, wagon] of wagons) wagon.update(sim.wagons.find(active => active.mineId === id));

    cargo.update((sim.salvage || []).filter(observer.visible), sim.t, now);
  }

  return {
    bounds,
    overviewBounds: bounds,
    overviewCenter: center,
    overviewScale: frostpassExpansion,
    focusScale: frostpassScale,
    focusBuilding: observer.focusBuilding,
    visible: observer.visible,
    clearCutaway: observer.clearCutaway,
    update,
    reset(sim) { update(sim, 0); },
    unmount() {
      observer.unmount();
      root.traverse(object => {
        if (object.isInstancedMesh) object.dispose();
      });
    },
  };
}
