import * as THREE from '../lib/three/three.module.min.js';
import { unitModelHeight } from './unit-forms.js';
import { headquarters, routes, creek, dryGroundAt, groundAt, elevationAt, segmentDistance } from './canyon-map.js';

const palette = {
  p: { flag: 0x65bfff, stone: 0x9ba6aa, beam: 0x586972, trim: 0xc9b48d, fabric: 0x386b92, spirit: 0xc7eeff },
  e: { flag: 0xff825b, stone: 0x926e50, beam: 0x68442e, trim: 0xc27a46, fabric: 0xa04434, spirit: 0xffda94 },
};

const material = color => new THREE.MeshLambertMaterial({ color });

function mesh(root, geometry, mat, x, y, z) {
  const object = new THREE.Mesh(geometry, mat);
  object.position.set(x, y, z);
  object.receiveShadow = true;
  root.add(object);
  return object;
}

function box(root, mat, x, y, z, w, h, d) {
  return mesh(root, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
}

function segmentGroup(root, a, b, y) {
  const segment = new THREE.Group();
  segment.position.set((a.x + b.x) / 2, y, (a.y + b.y) / 2);
  segment.rotation.y = Math.atan2(b.x - a.x, b.y - a.y);
  root.add(segment);
  return segment;
}

function gradedBox(root, mat, x, y, w, h, length, slope) {
  const geometry = new THREE.BoxGeometry(w, h, length);
  if (slope) {
    geometry.applyMatrix4(new THREE.Matrix4().set(
      1, 0, 0, 0,
      0, 1, slope, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ));
  }
  return mesh(root, geometry, mat, x, y, 0);
}

const tracks = routes.flatMap((path, lane) => path.slice(1).flatMap((end, i) =>
  !end.floor && !path[i].floor ? [{ a: path[i], b: end, width: [45, 25, 30][lane] }] : []));

function trackStrength(point) {
  let strength = 0;
  for (const { a, b, width } of tracks) {
    if (point.x < Math.min(a.x, b.x) - width || point.x > Math.max(a.x, b.x) + width) continue;
    strength = Math.max(strength, 1 - segmentDistance(point, a, b) / width);
  }
  return strength;
}

function buildTerrain(root, width, depth) {
  // 将旗厅边界纳入地形网格，只在楼板覆盖的范围内挖空地面。
  // 旗厅楼板和原地面同高，叠画会在镜头移动时争抢深度。
  const columns = 152, rows = 114;
  const flagHalls = Object.values(headquarters).map(camp => camp.decks[0]);
  const xs = [...new Set([
    ...Array.from({ length: columns + 1 }, (_, i) => width * i / columns),
    ...flagHalls.flatMap(hall => [hall.left, hall.right]),
  ])].sort((a, b) => a - b);
  const zs = [...new Set([
    ...Array.from({ length: rows + 1 }, (_, i) => depth * i / rows),
    ...flagHalls.flatMap(hall => [hall.top, hall.bottom]),
  ])].sort((a, b) => a - b);
  const geometry = new THREE.PlaneGeometry(width, depth, xs.length - 1, zs.length - 1);
  const cells = geometry.index.array;
  const indices = [];
  for (let row = 0; row < zs.length - 1; row++) {
    for (let col = 0; col < xs.length - 1; col++) {
      if (flagHalls.some(hall => xs[col] >= hall.left && xs[col + 1] <= hall.right
        && zs[row] >= hall.top && zs[row + 1] <= hall.bottom)) continue;
      const index = (row * (xs.length - 1) + col) * 6;
      for (let vertex = 0; vertex < 6; vertex++) indices.push(cells[index + vertex]);
    }
  }
  geometry.setIndex(indices);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const grass = new THREE.Color(0x536737), moss = new THREE.Color(0x8c9b5a);
  const clay = new THREE.Color(0x936747), scrub = new THREE.Color(0xbfa36a);
  const soil = new THREE.Color(0xc4ad83), shale = new THREE.Color(0x687174);
  const sandstone = new THREE.Color(0xa77d61), scree = new THREE.Color(0x79766a);
  const silt = new THREE.Color(0x626956);
  const color = new THREE.Color(), dryColor = new THREE.Color(), stone = new THREE.Color();
  const point = { x: 0, y: 0 };
  for (let i = 0; i < position.count; i++) {
    const x = xs[i % xs.length];
    const z = zs[Math.floor(i / xs.length)];
    point.x = x; point.y = z;
    const height = groundAt(x, z);
    const dry = dryGroundAt(x, z);
    const variation = 0.5 + 0.21 * Math.sin(x * 0.032 + z * 0.016)
      + 0.17 * Math.cos(z * 0.036 - x * 0.019) + 0.10 * Math.sin(x * 0.137 + z * 0.21);
    const slope = Math.hypot(groundAt(x + 5, z) - height, groundAt(x, z + 5) - height) / 5;
    const exposed = THREE.MathUtils.smoothstep(Math.max(slope * 53, height - 25), 14, 79);
    const road = trackStrength(point);
    const creekRadius = creek.radius(z);
    const bank = creekRadius > 0 ? 1 - THREE.MathUtils.smoothstep(Math.abs(x - creek.x(z)), 10, creekRadius + 18) : 0;
    color.lerpColors(grass, moss, variation).lerp(dryColor.lerpColors(clay, scrub, variation), dry);
    color.lerp(silt, bank * 0.62);
    color.lerp(soil, (road ** 1.35) * 0.83);
    const strata = 0.14 * (1 + Math.sin(height * 0.21 + x * 0.029 - z * 0.017));
    stone.lerpColors(shale, sandstone, dry).lerp(scree, strata);
    color.lerp(stone, exposed * (1 - road * 0.44));
    color.multiplyScalar(0.88 + 0.20 * variation + exposed * 0.13 * Math.sin(height * 0.16 + x * 0.065));
    position.setXYZ(i, x - width / 2, height, z - depth / 2);
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  mesh(root, geometry, new THREE.MeshLambertMaterial({ vertexColors: true }), width / 2, 0, depth / 2);
}

function buildCreek(root) {
  const positions = [], colors = [], indices = [];
  const shallow = new THREE.Color(0x69857e), water = new THREE.Color(0x426a67);
  const color = new THREE.Color();
  const segments = 144, strips = 6;
  let previousRow = null;
  for (let i = 0; i <= segments; i++) {
    const z = THREE.MathUtils.lerp(creek.start, creek.end, i / segments);
    const x = creek.x(z);
    const waterLevel = 1 - creek.ford(z);
    const radius = creek.radius(z) * 0.69 * Math.sqrt(waterLevel);
    if (radius < 1) {
      previousRow = null;
      continue;
    }
    const row = positions.length / 3;
    const y = groundAt(x, z) + 4.4 * waterLevel * Math.min(1, radius / 12);
    for (let strip = 0; strip <= strips; strip++) {
      const offset = 2 * strip / strips - 1;
      positions.push(x + offset * radius, y + 0.16 * Math.sin(z * 0.27 + strip), z);
      color.lerpColors(water, shallow, Math.abs(offset) * 0.72 + 0.12 * (1 + Math.sin(z * 0.18 + strip)));
      color.toArray(colors, colors.length);
      // 不跨越露出河床的浅滩连接水面。
      if (previousRow !== null && strip > 0) {
        const a = previousRow + strip - 1, b = row + strip - 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    previousRow = row;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const surface = mesh(root, geometry, new THREE.MeshLambertMaterial({
    vertexColors: true, transparent: true, opacity: 0.83, depthWrite: false,
  }), 0, 0, 0);
  surface.name = 'creek';
}

function buildScenery(root) {
  let seed = 31837;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const transform = new THREE.Object3D();
  const bark = [], pines = [], brush = [], rocks = [];
  function place(batch, color, x, y, z, sx, sy, sz, turn, tilt = 0) {
    transform.position.set(x, y, z);
    transform.scale.set(sx, sy, sz);
    transform.rotation.set(tilt, turn, tilt * 0.65);
    transform.updateMatrix();
    batch.push({ matrix: transform.matrix.clone(), color });
  }
  function plant(x, z, size) {
    const y = groundAt(x, z);
    const turn = random() * Math.PI * 2;
    place(bark, 0x534335, x, y + size * 0.31, z, 2.3, size * 0.69, 2.3, turn);
    const colors = [0x344e3b, 0x456143, 0x62764b];
    for (let i = 0; i < colors.length; i++) {
      const radius = size * (0.48 - i * 0.1);
      place(pines, colors[i], x, y + size * (0.62 + 0.31 * i), z,
        radius, size * (0.8 - 0.06 * i), radius, turn + i * 0.31);
    }
  }
  const groves = [
    { x: 169, z: 326, rx: 134, rz: 125, count: 42 },
    { x: 450, z: 250, rx: 169, rz: 97, count: 56 },
    { x: 655, z: 387, rx: 61, rz: 44, count: 16 },
    { x: 187, z: 908, rx: 146, rz: 104, count: 39 },
    { x: 475, z: 880, rx: 143, rz: 67, count: 30 },
    { x: 1260, z: 286, rx: 152, rz: 101, count: 17 },
  ];
  for (const grove of groves) {
    for (let i = 0; i < grove.count; i++) {
      const angle = random() * Math.PI * 2, spread = Math.sqrt(random());
      const x = grove.x + Math.cos(angle) * spread * grove.rx;
      const z = grove.z + Math.sin(angle) * spread * grove.rz;
      if (trackStrength({ x, y: z }) > 0.35 || Math.abs(x - creek.x(z)) < creek.radius(z) + 15) continue;
      plant(x, z, 20 + random() * 35);
    }
  }
  for (let i = 0; i < 190; i++) {
    const x = 20 + random() * 1480;
    const z = i % 2 ? 32 + random() * 205 : 949 + random() * 160;
    const y = groundAt(x, z);
    const size = 8 + random() ** 2 * 30;
    const colors = dryGroundAt(x, z) > 0.4 ? [0x9a6f50, 0xb18b6d, 0x89614c] : [0x65716d, 0x818780, 0x716f65];
    place(rocks, colors[i % 3], x, y - size * 0.20, z,
      size * 1.9, size * (0.67 + random() * 0.65), size, random() * Math.PI, random() * 0.55);
  }
  for (let i = 0; i < 590; i++) {
    const x = 288 + random() * 944;
    const z = 283 + random() * 610;
    const bank = Math.abs(x - creek.x(z)) - creek.radius(z);
    if (bank < 9 || trackStrength({ x, y: z }) > 0.38) continue;
    const y = groundAt(x, z);
    if (y > 89) continue;
    const size = 2.8 + random() * (bank < 42 ? 7 : 4);
    const color = dryGroundAt(x, z) > 0.58 ? 0x9f8652 : i % 3 === 0 ? 0x7e874a : 0x576747;
    place(brush, color, x, y - size * 0.14, z, size * 1.8, size, size * 0.8, random() * Math.PI);
  }
  const white = material(0xffffff);
  const clusters = [
    [bark, new THREE.CylinderGeometry(0.7, 1, 1, 5), true],
    [pines, new THREE.ConeGeometry(1, 1, 6), true],
    [rocks, new THREE.DodecahedronGeometry(1, 0), true],
    [brush, new THREE.IcosahedronGeometry(1, 0), false],
  ];
  const color = new THREE.Color();
  for (const [batch, geometry, shadow] of clusters) {
    const instances = new THREE.InstancedMesh(geometry, white, batch.length);
    for (let i = 0; i < batch.length; i++) {
      instances.setMatrixAt(i, batch[i].matrix);
      instances.setColorAt(i, color.setHex(batch[i].color));
    }
    instances.castShadow = shadow;
    instances.receiveShadow = true;
    root.add(instances);
  }
}

function createFlagBadge(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.translate(48, 43);
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.fillStyle = '#142016';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#' + color.toString(16);
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath();
  ctx.moveTo(-13, -17);
  ctx.lineTo(19, -17);
  ctx.lineTo(10, -7);
  ctx.lineTo(19, 4);
  ctx.lineTo(-9, 4);
  ctx.lineTo(-9, 18);
  ctx.lineTo(-14, 18);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-8, 34);
  ctx.lineTo(0, 47);
  ctx.lineTo(8, 34);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, depthTest: false, depthWrite: false, fog: false,
  }));
  badge.scale.set(42, 42, 1);
  badge.renderOrder = 30;
  badge.visible = false;
  return badge;
}

function buildStair(root, link, surface, trim) {
  const { a, b, width, outer } = link;
  const low = elevationAt(a.x, a.y, a), high = elevationAt(b.x, b.y, b);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const structure = new THREE.Group();
  structure.position.set(a.x, low, a.y);
  structure.rotation.y = Math.atan2(b.x - a.x, b.y - a.y);
  root.add(structure);
  if (outer) {
    const span = Math.hypot(length, high - low);
    const deck = box(structure, surface, 0, (high - low) / 2 - 2.3, length / 2, width, 5, span);
    deck.rotation.x = -Math.atan2(high - low, length);
    for (const x of [-width / 2 + 2, width / 2 - 2]) {
      const rail = box(structure, trim, x, (high - low) / 2 + 9, length / 2, 3, 3, span);
      rail.rotation.x = deck.rotation.x;
    }
  } else {
    for (let i = 0; i < 10; i++) {
      const step = (i + 0.5) / 10;
      const y = (high - low) * step;
      box(structure, surface, 0, y - 2.8, length * step, width, 5.6, length / 10 + 0.9);
      box(structure, trim, 0, y + 0.1, length * (i + 1) / 10 - 1.6, width - 0.8, 1.4, 2.5);
    }
  }
  return structure;
}

function buildFloor(root, deck, mat, trim, timber) {
  const { left, right, top, bottom, height, level } = deck;
  const { openings } = deck;
  const xs = [left, right, ...openings.flatMap(hole => [hole.left, hole.right])].sort((a, b) => a - b);
  const zs = [top, bottom, ...new Set(openings.flatMap(hole => [hole.top, hole.bottom])
    .filter(z => z > top && z < bottom))].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    for (let j = 1; j < zs.length; j++) {
      const x = (xs[i] + xs[i - 1]) / 2, z = (zs[j] + zs[j - 1]) / 2;
      if (openings.some(hole => x > hole.left && x < hole.right && z > hole.top && z < hole.bottom)) continue;
      const span = xs[i] - xs[i - 1], length = zs[j] - zs[j - 1];
      box(root, mat, x, height - 3, z, span, 6, length);
      if (timber && level > 1) {
        const boards = Math.ceil(length / 12);
        for (let k = 1; k < boards; k++) {
          box(root, trim, x, height + 0.13, zs[j - 1] + length * k / boards, span - 1, 0.35, 0.8);
        }
      }
    }
  }
  for (const x of [left + 4, right - 4]) {
    box(root, trim, x, height + 0.15, (top + bottom) / 2, 2.2, 0.6, bottom - top - 7);
  }
  if (level === 1 && !timber) {
    for (const x of [left + 22, right - 22]) {
      for (const z of [top + 19, bottom - 19]) {
        box(root, trim, x, height + 0.2, z, 19, 0.6, 19).rotation.y = Math.PI / 4;
      }
    }
  }
}

function groundBanner(root, x, y, z, fabric, trim, size) {
  const pole = mesh(root, new THREE.CylinderGeometry(1.2, 1.8, size, 7), trim, x, y + size / 2, z);
  pole.castShadow = true;
  const cloth = mesh(root, new THREE.BoxGeometry(size * 0.44, size * 0.52, 1.1), fabric,
    x + size * 0.22, y + size * 0.66, z);
  return cloth;
}

function buildFlagSeat(root, camp, stone, trim) {
  const { x, y: z } = camp.flag, y = camp.decks[0].height;
  const sides = camp.side === 'p' ? 8 : 6;
  mesh(root, new THREE.CylinderGeometry(15, 21, 4, sides), stone, x, y + 2, z);
  mesh(root, new THREE.CylinderGeometry(12, 14, 3, sides), trim, x, y + 5, z);
  const inlay = new THREE.RingGeometry(30, 33, sides);
  inlay.rotateX(-Math.PI / 2);
  mesh(root, inlay, trim, x, y + 0.5, z);
}

function buildStoneKeep(groups, camp, stone, beam, trim, fabric) {
  const lantern = new THREE.MeshBasicMaterial({ color: 0xffd7a0 });
  for (const [x, z] of [[102, 511], [253, 510], [259, 631]]) {
    box(groups[0], beam, x, 17, z, 8, 34, 8);
    box(groups[0], trim, x, 30, z, 13, 4, 13);
    mesh(groups[0], new THREE.IcosahedronGeometry(4), lantern, x, 35, z);
  }
  groundBanner(groups[0], 116, 0, 511, fabric, trim, 38);
  groundBanner(groups[0], 254, 0, 515, fabric, trim, 38);

  const deck = camp.decks[1].height, top = camp.decks[2].height;
  box(groups[1], beam, 178, deck + 7, 520, 46, 14, 25);
  box(groups[1], trim, 178, deck + 15, 520, 54, 3, 32);
  box(groups[1], material(0xe3c99a), 174, deck + 17, 518, 33, 1, 22);
  mesh(groups[2], new THREE.CylinderGeometry(2.5, 7, 15, 6), beam, 123, top + 8, 493);
  const scope = mesh(groups[2], new THREE.CylinderGeometry(3, 4.5, 22, 9), trim, 123, top + 18, 493);
  scope.rotation.z = -1.17;
  groundBanner(groups[2], 170, top, 536, fabric, trim, 24);

  for (const [x, z, height] of [[86, 478, 126], [86, 605, 70]]) {
    const root = groups[height > 100 ? 2 : 1], y = groundAt(x, z);
    mesh(root, new THREE.CylinderGeometry(13, 17, height, 8), stone, x, y + height / 2, z).castShadow = true;
    for (const lift of [height * 0.55, height - 2]) {
      mesh(root, new THREE.CylinderGeometry(16, 16, 5, 8), beam, x, y + lift, z);
    }
    mesh(root, new THREE.ConeGeometry(19, 27, 8), fabric, x, y + height + 13, z).castShadow = true;
  }
}

function buildTimberCamp(groups, camp, beam, trim, fabric) {
  const y = camp.decks[0].height, deck = camp.decks[1].height, top = camp.decks[2].height;
  const ember = new THREE.MeshBasicMaterial({ color: 0xffa960 });
  for (const [x, z] of [[1253, 573], [1421, 661]]) {
    mesh(groups[0], new THREE.CylinderGeometry(8, 6, 18, 5), beam, x, y + 9, z);
    mesh(groups[0], new THREE.IcosahedronGeometry(5), ember, x, y + 21, z);
  }
  groundBanner(groups[0], 1404, y, 695, fabric, trim, 35);
  for (const [x, z] of [[1410, 568], [1418, 586], [1393, 567]]) {
    mesh(groups[1], new THREE.CylinderGeometry(6, 6, 17, 7), beam, x, deck + 6, z).rotation.x = Math.PI / 2;
    mesh(groups[1], new THREE.CylinderGeometry(4.5, 4.5, 1.2, 7), trim, x, deck + 6, z + 8.5)
      .rotation.x = Math.PI / 2;
  }

  // 倾斜的篷布固定在外缘，给上楼和外坡的落脚点留出空间。
  const x = 1419, z = 646, w = 35;
  for (const dx of [-w / 2, w / 2]) {
    for (const dz of [-19, 19]) {
      box(groups[2], beam, x + dx, top + 14 + dx * 0.18, z + dz, 4, 28 + dx * 0.36, 5);
    }
  }
  const awning = box(groups[2], fabric, x, top + 29, z, w + 12, 2.5, 50);
  awning.rotation.z = Math.atan(0.36);
  awning.castShadow = true;
  groundBanner(groups[2], 1341, top, 636, fabric, trim, 25);
}

function buildTunnel(root, camp, stone, beam, trim) {
  const { points, width } = camp.tunnel;
  const masonry = camp.side === 'p';
  const radius = width / 2;
  const light = new THREE.MeshBasicMaterial({ color: palette[camp.side].spirit });
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const ya = groundAt(a.x, a.y), yb = groundAt(b.x, b.y);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const frame = segmentGroup(root, a, b, (ya + yb) / 2);
    const slope = (yb - ya) / length;
    gradedBox(frame, masonry ? stone : beam, -radius * 0.60, masonry ? 47 : 46,
      width * 0.42, 7, length, slope).castShadow = true;
    const gates = i === 1 ? [-length / 2, length / 2] : [length / 2];
    for (const z of gates) {
      const ground = z * slope;
      const post = masonry ? stone : beam;
      for (const x of [-radius, radius]) {
        box(frame, post, x, ground + 17, z, 11, 34, 12);
        box(frame, trim, x, ground + 32, z, 15, 4, 15);
        mesh(frame, new THREE.IcosahedronGeometry(3.2), light, x, ground + 38, z);
      }
      if (masonry) {
        for (let j = 0; j < 9; j++) {
          const angle = (j + 0.5) * Math.PI / 9;
          const arch = box(frame, stone, Math.cos(angle) * radius, ground + 29 + Math.sin(angle) * radius,
            z, 13, 7, 15);
          arch.rotation.z = angle + Math.PI / 2;
        }
      } else {
        box(frame, beam, 0, ground + 43, z, width + 17, 9, 12);
        for (const x of [-radius * 0.73, radius * 0.73]) {
          box(frame, trim, x, ground + 34, z, 5, 20, 5).rotation.z = Math.sign(x) * 0.64;
        }
      }
    }
  }
}

function buildHeadquarters(root, camp) {
  const colors = palette[camp.side], timber = camp.side === 'e';
  const stone = material(colors.stone), beam = material(colors.beam);
  const trim = material(colors.trim), fabric = material(colors.fabric);
  const cutawayDeck = material(timber ? 0x8b6747 : colors.stone);
  const groups = camp.decks.map(deck => {
    const floor = new THREE.Group();
    floor.name = camp.side + '-floor-' + deck.level;
    root.add(floor);
    buildFloor(floor, deck, cutawayDeck, timber ? beam : trim, timber);
    return floor;
  });
  const wallMeshes = camp.walls.map(wall => {
    const { a, b, level, height, kind, baseA, baseB } = wall;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const slope = (baseB - baseA) / length;
    const segment = segmentGroup(groups[level - 1], a, b, (baseA + baseB) / 2);
    const thickness = kind === 'rail' ? 6 : 9;
    const base = gradedBox(segment, timber ? beam : stone, 0, (height - 6) / 2, thickness, height + 6, length, slope);
    const cap = gradedBox(segment, trim, 0, height, thickness + 3, 2.4, length, slope);
    const cut = gradedBox(segment, stone, 0, 3.4, thickness, 7, length, slope);
    cut.visible = false;
    if (kind !== 'tunnel') {
      const count = timber ? Math.ceil(length / 13) : Math.ceil(length / 38);
      for (let i = 0; i < count; i++) {
        const z = length * ((i + 0.5) / count - 0.5);
        if (timber) {
          box(segment, stone, 0, height * 0.49, z, thickness + 3, height, 6);
          mesh(segment, new THREE.ConeGeometry(6, 11, 4, 1), beam, 0, height + 5, z);
        } else {
          box(segment, beam, 0, height - 2, z, thickness + 4, 11, 11);
        }
      }
      // 剖面切换时同时隐藏墙饰。
      for (const child of segment.children.slice(3)) base.attach(child);
    }
    return { wall, base, cap, cut };
  });
  buildTunnel(groups[0], camp, stone, beam, trim);
  buildFlagSeat(groups[0], camp, stone, trim);
  if (timber) buildTimberCamp(groups, camp, beam, trim, fabric);
  else buildStoneKeep(groups, camp, stone, beam, trim, fabric);

  for (const deck of camp.decks.slice(1)) {
    for (const x of [deck.left + 9, deck.right - 9]) {
      const z = deck.top + 8, ground = groundAt(x, z);
      const span = deck.height - ground;
      box(groups[deck.level - 1], timber ? beam : stone, x, ground + span / 2, z,
        timber ? 10 : 14, span, 11).castShadow = true;
    }
  }
  const stairs = camp.links.map(link => {
    const object = buildStair(root, link, timber ? stone : cutawayDeck, trim);
    if (link.outer) {
      const { a, b } = link;
      const supports = new THREE.Group();
      root.add(supports);
      for (const t of [0.25, 0.52, 0.76]) {
        const x = THREE.MathUtils.lerp(a.x, b.x, t), z = THREE.MathUtils.lerp(a.y, b.y, t);
        const ground = groundAt(x, z);
        const top = elevationAt(x, z, { ramp: link }) - 3;
        if (top > ground + 6) box(supports, beam, x, (top + ground) / 2, z, 12, top - ground, 14);
      }
      object.attach(supports);
    }
    return { object, link };
  });
  return { groups, wallMeshes, stairs };
}

function makeSpirit(root, camp) {
  const colors = palette[camp.side];
  const ground = groundAt(camp.altar.x, camp.altar.y);
  const stone = material(colors.stone), trim = material(colors.trim);
  const altar = new THREE.Group();
  altar.name = camp.side + '-spirit-healer';
  altar.position.set(camp.altar.x, ground, camp.altar.y);
  root.add(altar);
  const masonry = camp.side === 'p';
  const sides = masonry ? 8 : 5;
  mesh(altar, new THREE.CylinderGeometry(22, 28, 7, sides), stone, 0, 3, 0);
  mesh(altar, new THREE.CylinderGeometry(16, 18, 5, sides), trim, 0, 8, 0);
  const beam = material(colors.beam);
  const markers = masonry ? [[-23, 18], [1, 23], [22, 17]] : [[-17, -28], [9, -30], [30, -17]];
  for (const [dx, dz] of markers) {
    const x = camp.altar.x + dx, z = camp.altar.y + dz, y = groundAt(x, z);
    if (masonry) {
      box(root, stone, x, y + 6, z, 9, 12, 5);
      mesh(root, new THREE.CylinderGeometry(4.5, 4.5, 5, 8), stone, x, y + 12, z).rotation.x = Math.PI / 2;
    } else {
      box(root, beam, x, y + 10, z, 5, 20, 5).rotation.z = dx * 0.006;
      box(root, trim, x, y + 16, z, 9, 6, 3).rotation.z = dx * 0.006;
    }
  }

  const spirit = new THREE.Group();
  altar.add(spirit);
  const glow = new THREE.MeshBasicMaterial({ color: colors.spirit, transparent: true,
    opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
  const dim = new THREE.MeshLambertMaterial({ color: colors.spirit, emissive: colors.flag,
    emissiveIntensity: 0.25, transparent: true, opacity: 0.78, depthWrite: false });
  mesh(spirit, new THREE.ConeGeometry(12, 29, 6, 1), dim, 0, 3, 0);
  mesh(spirit, new THREE.IcosahedronGeometry(5, 1), glow, 0, 23, 0);
  const halo = mesh(spirit, new THREE.TorusGeometry(7, 1, 6, 18), glow, 0, 31, 0);
  halo.rotation.x = Math.PI * 0.35;

  const wings = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Group();
    wing.position.set(side * 5, 15, -2);
    spirit.add(wing);
    for (let i = 0; i < 6; i++) {
      const feather = mesh(wing, new THREE.SphereGeometry(1, 6, 4), glow, side * (9 + i * 3.3), 3 - i * 1.8, 0);
      feather.scale.set(3.4, 15.8 - i * 0.95, 1.0);
      feather.rotation.z = side * (-0.85 + i * 0.16);
    }
    wings.push(wing);
  }
  const ripple = mesh(altar, new THREE.RingGeometry(12, 15, 48),
    new THREE.MeshBasicMaterial({ color: colors.spirit, transparent: true, opacity: 0,
      depthWrite: false, side: THREE.DoubleSide }), 0, 1.2, 0);
  ripple.rotation.x = -Math.PI / 2;
  ripple.visible = false;
  return { spirit, wings, ripple };
}

function buildFlag(root, side) {
  const colors = palette[side];
  const flagMaterial = new THREE.MeshLambertMaterial({ color: colors.flag, side: THREE.DoubleSide });
  const banner = new THREE.Group();
  banner.name = side + '-flag';
  root.add(banner);
  const pole = mesh(banner, new THREE.CylinderGeometry(1.3, 1.7, 53, 7), material(colors.trim), 0, 26.5, 0);
  pole.castShadow = true;
  const cloth = mesh(banner, new THREE.PlaneGeometry(33, 20, 8, 3), flagMaterial, 16.5, 42, 0);
  const badge = createFlagBadge(colors.flag);
  badge.name = side + '-carrier-badge';
  root.add(badge);
  return { banner, cloth, badge };
}

function boundsFor(deck) {
  return [deck.left - 20, deck.right + 20].flatMap(x =>
    [deck.top - 25, deck.bottom + 25].flatMap(z =>
      [deck.height, deck.height + 48].map(y => new THREE.Vector3(x, y, z))));
}

function buildTimberYard(root) {
  const bark = material(0x65412b), cut = material(0xbe8e58);
  for (const [x, z, radius] of [[1209, 715, 9], [1174, 704, 7], [1159, 754, 8], [1224, 788, 10]]) {
    const y = groundAt(x, z);
    mesh(root, new THREE.CylinderGeometry(radius * 0.78, radius, 10, 8), bark, x, y + 4, z);
    mesh(root, new THREE.CylinderGeometry(radius * 0.63, radius * 0.63, 0.6, 8), cut, x, y + 9.2, z);
  }
  const pile = new THREE.Group();
  pile.position.set(1242, groundAt(1242, 761), 761);
  pile.rotation.y = -0.42;
  root.add(pile);
  for (const [x, y, length] of [[-12, 4, 39], [0, 4, 47], [12, 4, 43], [-6, 13, 37], [6, 13, 42]]) {
    const log = mesh(pile, new THREE.CylinderGeometry(5.5, 6, length, 8), bark, x, y, 0);
    log.rotation.x = Math.PI / 2;
    const ends = mesh(pile, new THREE.CylinderGeometry(4.8, 4.8, length + 0.6, 8), cut, x, y, 0);
    ends.rotation.x = log.rotation.x;
  }
}

export function mountCanyonScene(view, root) {
  buildTerrain(root, view.W, view.H);
  buildCreek(root);
  buildScenery(root);
  buildTimberYard(root);
  const sides = Object.keys(headquarters);
  const camps = Object.fromEntries(sides.map(side => {
    const camp = headquarters[side];
    return [side, { layout: camp, buildings: buildHeadquarters(root, camp), spirit: makeSpirit(root, camp),
      flags: buildFlag(root, side) }];
  }));

  const controls = document.createElement('div');
  controls.className = 'hq-controls';
  controls.setAttribute('aria-label', '总部观战');
  controls.innerHTML = '<div class="hq-sides" role="group" aria-label="总部">'
    + '<button type="button" data-side="p">联盟总部</button><button type="button" data-side="e">部落总部</button></div>'
    + '<div class="hq-floors" role="group" aria-label="楼层">'
    + ['总览', '一楼', '二楼', '三楼'].map((label, level) =>
      '<button type="button" data-level="' + level + '">' + label + '</button>').join('') + '</div>';
  view.container.appendChild(controls);
  let selected = 'p', level = 0;
  function syncControls() {
    for (const button of controls.querySelectorAll('[data-side]')) {
      button.setAttribute('aria-pressed', String(button.dataset.side === selected));
    }
    for (const button of controls.querySelectorAll('[data-level]')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.level) === level));
    }
  }
  function choose(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.side) selected = button.dataset.side;
    if (button.dataset.level) level = Number(button.dataset.level);
    syncControls();
    if (level) view.focusBounds(boundsFor(headquarters[selected].decks[level - 1]));
    else if (button.dataset.side) view.focusBounds(headquarters[selected].decks.flatMap(boundsFor));
    else view.resetCamera();
  }
  controls.addEventListener('click', choose);
  syncControls();

  function visible(entity) {
    if (!level) return true;
    const camp = headquarters[selected];
    if (entity.ramp) {
      const { a, b, outer } = entity.ramp;
      return level === 1 ? !a.floor && !outer && b.floor === selected + '2'
        : a.floor === selected + level || b.floor === selected + level;
    }
    if (level > 1) return entity.floor === selected + level;
    const deck = camp.decks[0];
    return !entity.floor && entity.x >= deck.left - 8 && entity.x <= deck.right + 8
      && (entity.worldY ?? entity.y) >= deck.top - 12 && (entity.worldY ?? entity.y) <= deck.bottom + 8;
  }

  return {
    bounds: sides.flatMap(side => headquarters[side].decks.flatMap(boundsFor)),
    visible,
    unmount() {
      controls.removeEventListener('click', choose);
      controls.remove();
    },
    reset() {
      selected = 'p';
      level = 0;
      syncControls();
      view.resetCamera();
    },
    update(sim, now) {
      for (const side of sides) {
        const { layout, buildings, flags, spirit } = camps[side];
        const { groups, wallMeshes, stairs } = buildings;
        const cutaway = level > 0 && selected === side;
        for (let i = 0; i < groups.length; i++) groups[i].visible = !cutaway || i < level;
        for (const { object, link } of stairs) {
          object.visible = !cutaway || (Number(link.a.floor?.[1]) || 1) <= level;
        }
        for (const { wall, base, cap, cut } of wallMeshes) {
          const deck = layout.decks[wall.level - 1];
          const front = wall.a.y === wall.b.y && wall.a.y === deck.bottom;
          const hidden = wall.kind !== 'tunnel' && (cutaway && wall.level === level || front);
          base.visible = cap.visible = !hidden;
          cut.visible = hidden;
        }

        const flag = sim.flags[side];
        const carrier = flag.status === 'carried' && flag.carrier && !flag.carrier.dead && flag.carrier.side !== side
          ? flag.carrier : null;
        const point = carrier || flag;
        const floor = elevationAt(point.x, point.y, point);
        const { banner, cloth, badge } = flags;
        const drawn = visible(point);
        banner.visible = drawn;
        banner.position.set(point.x - (carrier ? carrier.face * 9 : 0), floor + (carrier ? 8 : 0), point.y);
        banner.rotation.y = carrier?.face < 0 ? Math.PI : 0;
        badge.visible = Boolean(carrier && drawn);
        if (badge.visible) badge.position.set(point.x, floor + unitModelHeight(carrier, sim.t) + 31, point.y);
        const vertices = cloth.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          const x = vertices.getX(i);
          vertices.setZ(i, Math.sin(x * 0.16 - now / 160) * (x + 16.5) * 0.11);
        }
        vertices.needsUpdate = true;

        const elapsed = sim.t - sim.respawnPulse[side];
        const burst = elapsed >= 0 && elapsed < 1.15 ? 1 - elapsed / 1.15 : 0;
        spirit.spirit.position.y = 27 + Math.sin(now / 390) * 2.3 + burst * 6;
        spirit.wings[0].rotation.y = 0.25 + Math.sin(now / 420) * 0.12 + burst * 0.72;
        spirit.wings[1].rotation.y = -spirit.wings[0].rotation.y;
        spirit.ripple.visible = burst > 0;
        spirit.ripple.material.opacity = burst * 0.87;
        spirit.ripple.scale.setScalar(1 + (1 - burst) * 4);
      }
    },
  };
}
