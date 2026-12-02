import * as THREE from '../lib/three/three.module.min.js';
import { formHeight, unitForm } from './unit-forms.js';
import { headquarters, hills, routes, groundAt, elevationAt, segmentDistance } from './canyon-map.js';

const palette = {
  p: { flag: 0x65bfff, stone: 0x969faa, beam: 0x526077, trim: 0xd4b675, fabric: 0x356ba9, spirit: 0xc7eeff },
  e: { flag: 0xff825b, stone: 0x886b54, beam: 0x604233, trim: 0xd39453, fabric: 0xa34337, spirit: 0xffda94 },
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
  const grass = new THREE.Color(0x526d3e), moss = new THREE.Color(0x83934f);
  const soil = new THREE.Color(0xb29a65), rock = new THREE.Color(0x8b7960);
  const color = new THREE.Color();
  const tracks = routes.flatMap((path, lane) => path.slice(1).flatMap((end, index) =>
    !end.floor && !path[index].floor ? [{ a: path[index], b: end, width: lane === 0 ? 58 : 38 }] : []));
  const point = { x: 0, y: 0 };
  for (let i = 0; i < position.count; i++) {
    const x = xs[i % xs.length];
    const z = zs[Math.floor(i / xs.length)];
    point.x = x; point.y = z;
    const height = groundAt(x, z);
    const variation = 0.49 + 0.24 * Math.sin(x * 0.018 + z * 0.012) + 0.24 * Math.cos(z * 0.026 - x * 0.015);
    let road = 0;
    for (const track of tracks) road = Math.max(road, 1 - segmentDistance(point, track.a, track.b) / track.width);
    color.lerpColors(grass, moss, variation);
    color.lerp(soil, road * road * 0.8);
    color.lerp(rock, Math.min(1, Math.max(0, (height - 15) / 80)));
    color.multiplyScalar(1 + 0.1 * Math.sin(height * 0.34 + x * 0.032) * Math.min(1, Math.abs(height) / 40));
    position.setXYZ(i, x - width / 2, height, z - depth / 2);
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  mesh(root, geometry, new THREE.MeshLambertMaterial({ vertexColors: true }), width / 2, 0, depth / 2);
}

function buildScenery(root, width, depth) {
  const trunk = new THREE.CylinderGeometry(1, 1.35, 1, 5);
  const canopy = new THREE.ConeGeometry(1, 1, 6);
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const wood = material(0x654d36);
  const leaves = [0x385842, 0x4d6c3e, 0x607845].map(material);
  const stones = [0x736758, 0x9c886b, 0xb0a083].map(material);
  let seed = 31837;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (const hill of hills) {
    for (let i = 0; i < 13; i++) {
      const x = hill.x + (random() - 0.5) * hill.rx * 1.5;
      const z = hill.y + (random() - 0.5) * hill.ry;
      const size = 9 + random() * 15;
      const stone = mesh(root, rockGeometry, stones[i % 3], x, groundAt(x, z) + size * 0.23, z);
      stone.scale.set(size * 1.8, size, size);
      stone.rotation.set(0.2, random() * Math.PI, 0.17);
      stone.castShadow = true;
    }
  }
  const stems = new THREE.InstancedMesh(trunk, wood, 85);
  const crowns = leaves.map(mat => new THREE.InstancedMesh(canopy, mat, 85));
  const crownCounts = [0, 0, 0];
  const placed = new THREE.Object3D();
  stems.receiveShadow = true;
  root.add(stems, ...crowns);
  for (let i = 0; i < 85; i++) {
    const x = 36 + random() * (width - 72);
    const z = i % 2 === 0 ? 44 + random() * 129 : depth - 40 - random() * 142;
    const y = groundAt(x, z);
    const size = 13 + random() * 22;
    placed.position.set(x, y + size * 0.32, z);
    placed.scale.set(2.8, size * 0.72, 2.8);
    placed.rotation.set(0, 0, 0);
    placed.updateMatrix();
    stems.setMatrixAt(i, placed.matrix);
    for (let tier = 0; tier < 3; tier++) {
      const colorIndex = (i + tier) % 3;
      placed.position.y = y + size * (0.8 + tier * 0.35);
      placed.scale.set(size * (0.60 - tier * 0.12), size * 0.92, size * (0.60 - tier * 0.12));
      placed.rotation.y = i * 0.65 + tier;
      placed.updateMatrix();
      crowns[colorIndex].setMatrixAt(crownCounts[colorIndex]++, placed.matrix);
    }
  }
  for (const crown of crowns) {
    crown.castShadow = true;
    crown.receiveShadow = true;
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

function buildFloor(root, deck, mat, trim) {
  const { left, right, top, bottom, height, level } = deck;
  const { openings } = deck;
  const xs = [left, right, ...openings.flatMap(hole => [hole.left, hole.right])].sort((a, b) => a - b);
  const zs = [top, bottom, ...new Set(openings.flatMap(hole => [hole.top, hole.bottom])
    .filter(z => z > top && z < bottom))].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    for (let j = 1; j < zs.length; j++) {
      const x = (xs[i] + xs[i - 1]) / 2, z = (zs[j] + zs[j - 1]) / 2;
      if (openings.some(hole => x > hole.left && x < hole.right && z > hole.top && z < hole.bottom)) continue;
      box(root, mat, x, height - 3, z, xs[i] - xs[i - 1], 6, zs[j] - zs[j - 1]);
    }
  }
  for (const x of [left + 4, right - 4]) {
    box(root, trim, x, height + 0.15, (top + bottom) / 2, 2.2, 0.6, bottom - top - 7);
  }
  if (level === 1) {
    for (const x of [left + 22, right - 22]) {
      for (const z of [top + 19, bottom - 19]) {
        box(root, trim, x, 0.2, z, 19, 0.6, 19).rotation.y = Math.PI / 4;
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

function buildInterior(groups, camp, stone, beam, trim, fabric) {
  const { at, side } = camp;
  const alliance = side === 'p';
  const warm = material(alliance ? 0xe5d1a1 : 0xfcad5c);
  const light = new THREE.MeshBasicMaterial({ color: alliance ? 0xffdc9b : 0xff983f });

  for (const p of [at(101, -47), at(249, -59), at(257, 58)]) {
    box(groups[0], beam, p.x, 19, p.y, 9, 38, 9);
    box(groups[0], trim, p.x, 30, p.y, 13, 4, 13);
    mesh(groups[0], new THREE.IcosahedronGeometry(4), light, p.x, 35, p.y);
  }
  for (const p of [at(114, -48), at(250, -53)]) groundBanner(groups[0], p.x, 0, p.y, fabric, trim, 40);

  const seat = camp.flag;
  mesh(groups[0], new THREE.CylinderGeometry(15, 21, 4, 8), stone, seat.x, 2, seat.y);
  mesh(groups[0], new THREE.CylinderGeometry(12, 14, 3, 8), trim, seat.x, 5, seat.y);
  const inlay = new THREE.RingGeometry(30, 33, 8);
  inlay.rotateX(-Math.PI / 2);
  mesh(groups[0], inlay, trim, seat.x, 0.5, seat.y);

  const table = at(178, -50, 2), deck = camp.decks[1].height;
  box(groups[1], beam, table.x, deck + 7, table.y, 46, 14, 25);
  box(groups[1], trim, table.x, deck + 15, table.y, 54, 3, 32);
  box(groups[1], material(0xd8bf86), table.x - 5, deck + 17, table.y - 2, 33, 1, 22);
  for (const [dx, dz] of [[-10, 4], [0, -4], [8, 1]]) {
    mesh(groups[1], new THREE.ConeGeometry(2.5, 4, 4), fabric, table.x + dx, deck + 19, table.y + dz);
  }
  const rack = at(118, -66, 2);
  box(groups[1], beam, rack.x, deck + 10, rack.y, 34, 20, 6);
  for (const dx of [-10, 0, 10]) {
    if (alliance) {
      box(groups[1], warm, rack.x + dx, deck + 16, rack.y + 4, 2, 19, 2).rotation.z = 0.19;
    } else {
      const shield = mesh(groups[1], new THREE.CylinderGeometry(4, 5, 2, 6), trim,
        rack.x + dx, deck + 14, rack.y + 5);
      shield.rotation.x = Math.PI / 2;
    }
  }

  const lookout = at(125, -75, 3), top = camp.decks[2].height;
  if (alliance) {
    mesh(groups[2], new THREE.CylinderGeometry(2.5, 7, 15, 6), beam, lookout.x, top + 8, lookout.y);
    const scope = mesh(groups[2], new THREE.CylinderGeometry(3, 4.5, 22, 9), trim, lookout.x, top + 18, lookout.y);
    scope.rotation.z = -1.17;
  } else {
    mesh(groups[2], new THREE.CylinderGeometry(9, 7, 14, 9), beam, lookout.x, top + 7, lookout.y);
    mesh(groups[2], new THREE.CylinderGeometry(9.5, 9.5, 2, 9), trim, lookout.x, top + 15, lookout.y);
  }
  const signal = at(183, -40, 3);
  groundBanner(groups[2], signal.x, top, signal.y, fabric, trim, 27);
}

function buildHeadquarters(root, camp) {
  const colors = palette[camp.side];
  const stone = material(colors.stone), beam = material(colors.beam);
  const trim = material(colors.trim), fabric = material(colors.fabric);
  const groups = camp.decks.map(deck => {
    const floor = new THREE.Group();
    floor.name = camp.side + '-floor-' + deck.level;
    root.add(floor);
    buildFloor(floor, deck, stone, trim);
    return floor;
  });
  const wallMeshes = [];
  for (const wall of camp.walls) {
    const { a, b, level, kind } = wall;
    const floor = camp.decks[level - 1].height;
    const height = kind === 'rail' ? 13 : 42;
    const segment = new THREE.Group();
    segment.position.set((a.x + b.x) / 2, floor, (a.y + b.y) / 2);
    segment.rotation.y = Math.atan2(b.x - a.x, b.y - a.y);
    groups[level - 1].add(segment);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const base = box(segment, stone, 0, (height - 1) / 2, 0, kind === 'rail' ? 5 : 9, height, length);
    const cap = box(segment, trim, 0, height, 0, 11, 2.4, length);
    const cut = box(segment, stone, 0, 3.4, 0, kind === 'rail' ? 5 : 9, 7, length);
    cut.visible = false;
    wallMeshes.push({ wall, base, cap, cut });
    if (kind === 'tunnel') continue;
    for (const n of [-0.5, 0.5]) {
      const post = box(segment, beam, 0, height * 0.48, length * n, 12, height, 9);
      base.attach(post);
    }
  }

  const tunnel = camp.tunnel;
  const direction = camp.side === 'p' ? 1 : -1;
  const masonry = camp.side === 'p';
  const archLight = new THREE.MeshBasicMaterial({ color: colors.flag });
  for (const x of [tunnel[0].x + direction * 10, tunnel[1].x - direction * 13]) {
    for (const z of [-31, 31]) {
      box(groups[0], beam, x, 17, tunnel[1].y + z, 13, 34, 11);
      box(groups[0], trim, x, 34, tunnel[1].y + z, 17, 4, 15);
      mesh(groups[0], new THREE.IcosahedronGeometry(3.5), archLight, x, 40, tunnel[1].y + z);
    }
    if (masonry) {
      for (let i = 0; i < 9; i++) {
        const theta = (i + 0.5) * Math.PI / 9;
        const arch = box(groups[0], stone, x, 28 + Math.sin(theta) * 32,
          tunnel[1].y + Math.cos(theta) * 32, 12, 7, 13);
        arch.rotation.x = Math.PI / 2 - theta;
      }
    } else {
      box(groups[0], beam, x, 43, tunnel[1].y, 12, 12, 77);
      for (const z of [-19, 19]) {
        const brace = box(groups[0], trim, x, 36, tunnel[1].y + z, 10, 23, 6);
        brace.rotation.x = Math.sign(z) * 0.73;
      }
    }
  }
  const vault = box(groups[0], stone, (tunnel[0].x + tunnel[1].x) / 2, 50,
    tunnel[1].y - 23, Math.abs(tunnel[1].x - tunnel[0].x) - 14, 7, 16);
  vault.castShadow = true;

  // 后侧立柱支撑楼板，面向镜头的一侧留作剖面。
  for (const deck of camp.decks.slice(1)) {
    for (const x of [deck.left + 10, deck.right - 10]) {
      const height = deck.height - camp.decks[deck.level - 2].height;
      const pillar = box(groups[deck.level - 1], beam, x, deck.height - height / 2,
        deck.top + 8, masonry ? 9 : 12, height, 11);
      pillar.castShadow = true;
      box(groups[deck.level - 1], trim, x, deck.height - 5, deck.top + 8, 14, 6, 16);
    }
  }
  const stairs = camp.links.map(link => buildStair(root, link, stone, trim));
  const { a, b } = camp.links.find(link => link.outer);
  const supports = new THREE.Group();
  root.add(supports);
  for (const percentage of [0.28, 0.63]) {
    const x = a.x + (b.x - a.x) * percentage, z = a.y + (b.y - a.y) * percentage;
    const ground = groundAt(x, z);
    const top = elevationAt(a.x, a.y, a) * (1 - percentage) + groundAt(b.x, b.y) * percentage;
    if (top > ground + 10) box(supports, beam, x, (top + ground) / 2 - 2, z, 12, top - ground, 18);
  }
  stairs.at(-1).attach(supports);
  buildInterior(groups, camp, stone, beam, trim, fabric);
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
  mesh(altar, new THREE.CylinderGeometry(22, 28, 7, 8), stone, 0, 3, 0);
  mesh(altar, new THREE.CylinderGeometry(16, 18, 5, 8), trim, 0, 8, 0);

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

export function mountCanyonScene(view, root) {
  buildTerrain(root, view.W, view.H);
  buildScenery(root, view.W, view.H);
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
    if (entity.ramp) return entity.ramp.a.floor === selected + level || entity.ramp.b.floor === selected + level;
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
        const { buildings, flags, spirit } = camps[side];
        const { groups, wallMeshes, stairs } = buildings;
        const cutaway = level > 0 && selected === side;
        for (let i = 0; i < groups.length; i++) groups[i].visible = !cutaway || i < level;
        for (let i = 0; i < stairs.length; i++) stairs[i].visible = !cutaway || i < (level === 1 ? 2 : level + 1);
        for (const { wall, base, cap, cut } of wallMeshes) {
          const front = (wall.a.y + wall.b.y) / 2 > 598;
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
        if (badge.visible) badge.position.set(point.x, floor + formHeight(unitForm(carrier, sim.t)) + 31, point.y);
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
