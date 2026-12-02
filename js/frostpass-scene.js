import * as THREE from '../lib/three/three.module.min.js';
import {
  crossings, forts, fortWalls, frostpassBounds, groundAt, iceAt, objectives, passes,
  playableBounds, riverCenterAt, riverHalfWidthAt, roadSegments, valleyCenterAt, valleyHalfWidthAt,
} from './frostpass-layout.js';
import { frostpassScale, groundAt as worldGroundAt } from './frostpass-map.js';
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
  function onOpenGround(x, z) {
    return x >= minX - 60 && x <= maxX + 60 && z >= minY - 70 && z <= maxY + 70
      && !iceAt(x, z) && onRoad(x, z, 30) < 0.16
      && !objectives.some(node => Math.hypot(x - node.x, z - node.y) < node.radius + 25)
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
  for (const fort of Object.values(forts)) {
    const x = fort.x - fort.direction * (fort.width / 2 + 48);
    for (const y of [fort.y - fort.depth / 2, fort.y + fort.depth / 2]) {
      bounds.push(new THREE.Vector3(x, groundAt(x, y) + 105, y));
    }
  }
  for (const site of objectives) {
    const height = site.kind === 'tower' ? 105 : 64;
    bounds.push(new THREE.Vector3(site.x, groundAt(site.x, site.y) + height, site.y));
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

function buildFort(batch, root, fort) {
  const { x, y: z, side, direction, width, depth } = fort;
  const paint = shades[side];
  const gateBatch = newBatch();
  const gate = new THREE.Group();
  root.add(gate);
  for (const wall of fortWalls(fort)) {
    const { a, b, height, thickness } = wall;
    if (wall.gate) {
      structureBeam(gateBatch, a, b, height, thickness, paint.dark);
      for (let t = 0.08; t < 1; t += 0.12) {
        const px = lerp(a.x, b.x, t), pz = lerp(a.y, b.y, t);
        gateBatch.add('box', paint.trim, px + direction * thickness * 0.48,
          groundAt(px, pz) + height / 2, pz, 2.2, height, 1.7);
      }
      for (const lift of [7, 18]) structureBeam(gateBatch, a, b, 2.5, thickness + 2, paint.wall, lift);
      continue;
    }
    structureBeam(batch, a, b, height, thickness, paint.wall);
    structureBeam(batch, a, b, 2.5, thickness + 4, snow, height);
    if (side === 'p') {
      for (const lift of [8, 18]) structureBeam(batch, a, b, 1.7, thickness + 1.3, paint.trim, lift);
    } else {
      for (const lift of [6, 21]) structureBeam(batch, a, b, 3, thickness + 2.5, paint.dark, lift);
    }
    const pieces = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / (side === 'p' ? 15 : 9));
    for (let i = 0; i < pieces; i++) {
      const t = (i + 0.5) / pieces, px = lerp(a.x, b.x, t), pz = lerp(a.y, b.y, t);
      const elevation = groundAt(px, pz) + height;
      const stoneFort = side === 'p';
      batch.add(stoneFort ? 'box' : 'fir', stoneFort ? paint.trim : paint.dark, px, elevation + 4, pz,
        stoneFort ? 8 : 7, stoneFort ? 8 : 13, stoneFort ? 8 : 7);
      if (stoneFort) {
        batch.add('box', snow, px, elevation + 8.1, pz, 8.5, 2, 8.5);
        const across = i % 2 ? 0.21 : 0.68;
        const ax = lerp(a.x, b.x, (i + across) / pieces), az = lerp(a.y, b.y, (i + across) / pieces);
        batch.add('box', paint.trim, ax, groundAt(ax, az) + 12.5 + (i % 2) * 10, az,
          a.x === b.x ? thickness + 1.4 : 1.6, 6.8, a.y === b.y ? thickness + 1.4 : 1.6);
      } else {
        batch.add('box', i % 4 ? paint.wall : paint.trim, px, elevation - 15, pz,
          a.x === b.x ? thickness + 1.6 : 2.4, 30, a.y === b.y ? thickness + 1.6 : 2.4);
      }
    }
  }
  gateBatch.mount(gate);
  const backX = x - direction * (width / 2 + 22);
  const grade = groundAt(backX, z);
  if (side === 'p') {
    batch.add('box', paint.dark, backX, grade + 15, z, 72, 39, depth * 0.67);
    batch.add('box', paint.wall, backX - 9, grade + 34, z, 60, 52, depth * 0.57);
    batch.add('box', paint.trim, backX - 13, grade + 59, z, 61, 7, depth * 0.60);
    roof(batch, paint.roof, backX - 13, grade + 63, z, 63, depth * 0.61, 26);
    batch.add('box', paint.dark, backX - 25, grade + 80, z, 22, 28, 23);
    batch.add('box', paint.trim, backX - 25, grade + 94, z, 27, 7, 27);
    roof(batch, paint.roof, backX - 25, grade + 98, z, 27, 29, 15);
    for (const offset of [-1, 1]) {
      const cornerZ = z + offset * (depth / 2 - 5);
      const wingX = backX + 15, wingY = groundAt(wingX, cornerZ);
      batch.add('pillar', paint.dark, wingX, wingY + 24, cornerZ, 33, 52, 33);
      batch.add('pillar', paint.wall, wingX, wingY + 49, cornerZ, 39, 12, 39);
      batch.add('pillar', snow, wingX, wingY + 56, cornerZ, 40, 4, 40);
      batch.add('box', sideColor[side], wingX + 16, wingY + 37, cornerZ, 1.4, 16, 8);
      const gableZ = z + offset * 55;
      batch.add('box', paint.wall, backX - 19, grade + 18, gableZ, 34, 38, 25);
      roof(batch, paint.roof, backX - 19, grade + 36, gableZ, 39, 30, 15, Math.PI / 2);
    }
  } else {
    batch.add('box', paint.dark, backX, grade + 16, z, 66, 36, depth * 0.69);
    batch.add('box', paint.wall, backX + 3, grade + 26, z, 57, 43, depth * 0.67);
    roof(batch, paint.roof, backX + 6, grade + 45, z, 72, depth * 0.73, 28);
    for (const offset of [-1, 1]) {
      const cornerZ = z + offset * depth * 0.43;
      for (const dx of [-10, 10]) {
        batch.add('box', paint.dark, backX + 34 + dx, grade + 24, cornerZ, 9, 57, 8, 0, offset * 0.13);
      }
      batch.add('box', paint.wall, backX + 34, grade + 46, cornerZ, 30, 8, 35);
      roof(batch, paint.roof, backX + 34, grade + 50, cornerZ, 34, 41, 17);
      const shedX = backX + 39, shedZ = z + offset * 31;
      const shedY = groundAt(shedX, shedZ);
      batch.add('box', paint.wall, shedX, shedY + 8.5, shedZ, 42, 18, 27);
      roof(batch, paint.roof, shedX, shedY + 18, shedZ, 49, 34, 17, Math.PI / 2);
      batch.add('box', paint.dark, shedX - 22, shedY + 7, shedZ, 4, 13, 9);
    }
  }
  const gateStart = { x: fort.gate.x, y: fort.gate.y - fort.gate.width / 2 - 10 };
  const gateEnd = { x: fort.gate.x, y: fort.gate.y + fort.gate.width / 2 + 10 };
  structureBeam(batch, gateStart, gateEnd, 5, 16, paint.dark, 36);
  structureBeam(batch, gateStart, gateEnd, 1.8, 17, snow, 41);
  for (const offset of [-1, 1]) {
    const bz = fort.gate.y + offset * (fort.gate.width / 2 + 8);
    const bx = fort.gate.x, by = groundAt(bx, bz);
    const column = side === 'p' ? 'pillar' : 'box';
    batch.add(column, paint.dark, bx, by + 20, bz, 18, 40, 18);
    batch.add(column, paint.trim, bx, by + 40, bz, 20, 5, 20);
    batch.add(column, snow, bx, by + 44, bz, 21, 3, 21);
    batch.add('box', sideColor[side], bx + direction * 9, by + 23, bz, 1.8, 22, 11);
  }
  const facadeX = backX + direction * (side === 'p' ? 36 : 33);
  const facadeY = groundAt(facadeX, z);
  batch.add('box', paint.dark, facadeX, facadeY + 9, z, 2, 20, 18);
  for (const offset of [-1, 1]) {
    batch.add('box', paint.trim, facadeX + direction, facadeY + 10, z + offset * 10, 2.4, 21, 3.2);
    batch.add('box', paint.dark, facadeX + direction, facadeY + 20, z + offset * 33, 2.7, 11, 9);
    batch.add('box', sideColor[side], facadeX + direction * 2, facadeY + 20, z + offset * 33, 1.5, 6, 4);
  }
  batch.add('box', paint.trim, facadeX, facadeY + 20, z, 2.7, 4.5, 23);
  const { x: keepX, y: keepZ } = fort.commander;
  batch.add('pillar', paint.trim, keepX, groundAt(keepX, keepZ) + 0.35, keepZ, 28, 1.4, 28);
  const spawn = fort.spawn;
  const sy = groundAt(spawn.x, spawn.y);
  const stone = 0x829598;
  for (const offset of [-1, 1]) {
    batch.add('stone', stone, spawn.x, sy + 5, spawn.y + offset * 22, 11, 16, 12);
    batch.add('pillar', sideColor[side], spawn.x, sy + 15, spawn.y + offset * 22, 9, 2.5, 9);
  }
  return gate;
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

function buildTower(root, node) {
  const side = node.owner;
  const tint = shades[side];
  const { x, z, angle } = structureSite(node, node.radius + 13);
  const anchor = groupAt(root, x, z);
  anchor.rotation.y = angle;
  const intact = new THREE.Group(), rubble = new THREE.Group();
  anchor.add(intact, rubble);
  const full = newBatch(), ruined = newBatch();
  full.add('box', tint.dark, 0, 4, 0, 34, 13, 36);
  if (node.supplyTower) {
    full.add('box', tint.wall, 0, 17, 0, 31, 28, 30);
    full.add('box', tint.trim, 0, 32, 0, 37, 6, 38);
    for (const dx of [-15, 15]) for (const dz of [-15, 15]) {
      full.add('box', tint.dark, dx, 44, dz, 4, 21, 4);
    }
    roof(full, tint.roof, 0, 54, 0, 41, 40, 11);
    full.add('box', 0xd59d64, 0, 44, 0, 11, 13, 11);
  } else if (side === 'p') {
    full.add('box', tint.wall, 0, 24, 0, 28, 46, 30);
    full.add('box', tint.trim, 0, 46, 0, 34, 6, 36);
    for (const dx of [-13, 13]) {
      for (const dz of [-14, 14]) full.add('box', tint.trim, dx, 53, dz, 8, 9, 9);
    }
    roof(full, tint.roof, 0, 50, 0, 33, 32, 13);
  } else {
    full.add('box', tint.wall, 0, 19, 0, 23, 31, 24);
    for (const dx of [-12, 12]) {
      for (const dz of [-12, 12]) full.add('box', tint.dark, dx, 20, dz, 4, 43, 4, 0, dx * 0.009);
    }
    full.add('box', tint.trim, 0, 38, 0, 33, 6, 35);
    full.add('box', tint.dark, 0, 47, 0, 30, 14, 32);
    roof(full, tint.roof, 0, 53, 0, 37, 38, 15);
  }
  ruined.add('box', 0x3f4447, 0, 3, 0, 33, 7, 36);
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI * 2 * i / 8;
    ruined.add('stone', i % 2 ? tint.dark : tint.wall, Math.cos(angle) * 14, 3, Math.sin(angle) * 15,
      13 + i % 4, 11, 10, angle, 0.32);
  }
  ruined.add('box', 0x403e3c, -4, 9, 5, 9, 24, 10, 0.3, 0.29);
  full.mount(intact);
  ruined.mount(rubble);
  rubble.visible = false;

  const flameGeometry = new THREE.ConeGeometry(0.5, 1, 5);
  const flameMaterials = [0xffa32f, 0xffe29b, 0xf8712e].map(color => new THREE.MeshBasicMaterial({ color }));
  const fire = new THREE.Group();
  const flames = [[-9, 37, -5, 10], [6, 43, 4, 14], [-3, 48, -9, 12], [12, 35, -11, 7]]
    .map(([fx, fy, fz, height], index) => {
      const flame = mesh(fire, flameGeometry, flameMaterials[index % 3], fx, fy, fz);
      return { flame, height };
    });
  anchor.add(fire);
  fire.visible = false;
  return {
    update(node, time, now) {
      intact.visible = !node.destroyed;
      rubble.visible = Boolean(node.destroyed);
      fire.visible = !node.destroyed && node.burningUntil > time;
      if (!fire.visible) return;
      for (const [i, { flame, height }] of flames.entries()) {
        const wave = Math.sin(now / 86 + i * 1.9);
        flame.scale.set(height * 0.52, height * (1.05 + wave * 0.21), height * (0.63 + wave * 0.11));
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
      vertices.push(x, groundAt(x, z) + 1.1, z);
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
  const pole = mesh(anchor, new THREE.CylinderGeometry(1.5, 2.1, 37, 7),
    new THREE.MeshLambertMaterial({ color: 0x4b5254 }), 0, 18.5, 0);
  pole.castShadow = true;
  const geometry = new THREE.PlaneGeometry(19, 13);
  const fabric = mesh(anchor, geometry, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 9.5, 29, 0);
  const gem = mesh(anchor, new THREE.OctahedronGeometry(3.5), new THREE.MeshBasicMaterial(), 0, 39, 0);
  const { base, progress, divisions } = terrainRing(root, site);
  const caption = label(root, site.name, site.x, groundAt(site.x, site.y) + 53, site.y);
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
        const height = worldGroundAt(piece.x, piece.y);
        const lift = unit ? unitModelHeight(unit, time) + 6 : 0;
        const size = Math.min(1.5, 0.9 + piece.amount * 0.095);
        stamp.position.set(piece.x, height + lift + 3, piece.y);
        stamp.rotation.set(0, (now / 1450 + i * 0.77) % (Math.PI * 2), 0);
        stamp.scale.set(7.5 * size, 5.1 * size, 6.3 * size);
        stamp.updateMatrix();
        boxes.setMatrixAt(i, stamp.matrix);
        stamp.position.y += 6 + size;
        stamp.scale.setScalar(2.4 * size);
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
  shadow.scale.set(46, 1, 37);

  return {
    update(flight, now) {
      plane.visible = shadow.visible = Boolean(flight);
      if (!flight) return;
      const terrain = worldGroundAt(flight.x, flight.y);
      const axis = Math.PI / 2 - flight.heading;
      const beat = Math.sin(now / 350);
      plane.position.set(flight.x, Math.max(terrain + 45, flight.altitude) + beat * 1.4, flight.y);
      plane.rotation.set(0.1 * beat, axis, 0.18 * Math.sin(now / 490), 'YXZ');
      shadow.position.set(flight.x, terrain + 1.65, flight.y);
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
  const wagons = new Map(), markers = new Map(), towers = new Map();
  const cargo = salvageModels(root);
  const { bounds, center } = viewBounds();
  for (const side of sides) {
    const fort = forts[side];
    gates[side] = buildFort(batch, landscape, fort);
    lamps[side] = readinessLamps(landscape, fort);
    recon[side] = reconModel(root, side);
    posts[side] = fort.guardPosts.map(post => guardPostMarker(landscape, post, side));
    buildSupplyDepot(batch, fort);
    const height = groundAt(fort.x, fort.y);
    label(landscape, fort.name, fort.x, height + 116, fort.y, 1.30);
    bounds.push(new THREE.Vector3(fort.x, height + 115, fort.y));
  }
  for (const site of objectives) {
    markers.set(site.id, objectiveMarker(landscape, site));
    if (site.kind === 'tower') towers.set(site.id, buildTower(landscape, site));
    else buildSite(batch, site);
    if (site.kind === 'mine') wagons.set(site.id, wagonModel(root));
  }
  batch.mount(landscape);
  for (const point of bounds) point.multiplyScalar(frostpassScale);
  center.multiplyScalar(frostpassScale);

  function update(sim, now) {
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

    cargo.update(sim.salvage || [], sim.t, now);
  }

  return {
    bounds,
    overviewBounds: bounds,
    overviewCenter: center,
    focusScale: frostpassScale,
    update,
    reset: sim => update(sim, 0),
    unmount() {
      root.traverse(object => {
        if (object.isInstancedMesh) object.dispose();
      });
    },
  };
}
