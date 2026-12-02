import * as THREE from 'three';

const teamColors = { p: 0x67beee, e: 0xf37350 };

function makeMesh(root, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  root.add(mesh);
  return mesh;
}

function buildTerrain(root, map, width, depth) {
  const cols = 152, rows = 114;
  const geometry = new THREE.PlaneGeometry(width, depth, cols, rows);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const grass = new THREE.Color(0x515b3a), moss = new THREE.Color(0x7b8050);
  const soil = new THREE.Color(0xa28458), rock = new THREE.Color(0x846047);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) + width / 2;
    const z = position.getZ(i) + depth / 2;
    const height = map.elevation(x, z);
    const variation = 0.5 + 0.24 * Math.sin(x * 0.026) + 0.25 * Math.cos(z * 0.023 + x * 0.014);
    const lane = Math.min(...map.lanes.map(y => Math.abs(z - y)));
    const crossing = Math.min(...map.crossings.map(gate => Math.abs(x - gate)));
    const track = Math.min(lane, Math.abs(z - 570) < 337 ? crossing + 10 : Infinity);
    color.lerpColors(grass, moss, variation);
    const roadWidth = Math.abs(z - 570) < 53 ? 53 : 35;
    color.lerp(soil, Math.max(0, 1 - track / roadWidth) * (0.75 + variation * 0.24));
    const strata = Math.sin(height * 0.22 + 0.75 * Math.sin(x * 0.038 + z * 0.021));
    color.lerp(rock, Math.min(1, height / 74));
    color.multiplyScalar(1 + 0.10 * strata * Math.min(1, height / 40));
    position.setY(i, height);
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const terrain = makeMesh(root, geometry, new THREE.MeshLambertMaterial({ vertexColors: true }),
    width / 2, 0, depth / 2);
  terrain.receiveShadow = true;
}

function buildScenery(root, map, width, depth) {
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const treeGeometry = new THREE.ConeGeometry(1, 1, 5);
  const rockMaterials = [0x775447, 0x997351, 0xa78668].map(color => new THREE.MeshLambertMaterial({ color }));
  const treeMaterials = [0x384e38, 0x55613b, 0x66754a].map(color => new THREE.MeshLambertMaterial({ color }));
  let seed = 31837;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (const ridge of map.ridges) {
    for (let i = 0; i < 11; i++) {
      const x = ridge.x + (random() - 0.5) * 224;
      const z = ridge.y + (random() - 0.5) * 60;
      const size = 6 + random() * 10;
      const rock = makeMesh(root, rockGeometry, rockMaterials[i % rockMaterials.length],
        x, map.elevation(x, z) - size * 0.45, z);
      rock.scale.set(size * 1.7, size * 0.75, size);
      rock.rotation.y = random() * Math.PI;
      rock.castShadow = true;
    }
  }

  for (let i = 0; i < 76; i++) {
    const x = 35 + random() * (width - 70);
    const z = i % 2 === 0 ? 30 + random() * 155 : depth - 30 - random() * 155;
    const size = 14 + random() * 17;
    const tree = makeMesh(root, treeGeometry, treeMaterials[i % treeMaterials.length],
      x, size * 0.9, z);
    tree.scale.set(size * 0.76, size * 2.6, size * 0.76);
    tree.rotation.y = random() * Math.PI;
    tree.castShadow = true;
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
  badge.scale.set(80, 80, 1);
  badge.renderOrder = 30;
  return badge;
}

function buildCamps(root, map, placeGroundRing) {
  const stone = new THREE.MeshLambertMaterial({ color: 0x867763 });
  const metal = new THREE.MeshLambertMaterial({ color: 0x3d3329 });
  const banners = {};
  for (const side of map.sides) {
    const base = map.bases[side];
    const spawn = map.spawns[side];
    const color = teamColors[side];
    const team = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(base.r * 0.84, base.r, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    placeGroundRing(ring, base.x, base.y);
    root.add(ring);
    const socket = makeMesh(root, new THREE.CylinderGeometry(11, 15, 3, 8), stone, base.x, 1, base.y);
    socket.receiveShadow = true;
    const landing = makeMesh(root, new THREE.CylinderGeometry(55, 57, 1.2, 10), stone, spawn.x, 0.15, spawn.y);
    landing.receiveShadow = true;
    for (const offset of [-112, 112]) {
      const x = base.x, z = base.y + offset;
      const column = makeMesh(root, new THREE.BoxGeometry(23, 74, 23), stone, x, 37, z);
      column.castShadow = true;
      makeMesh(root, new THREE.BoxGeometry(31, 10, 29), metal, x, 72, z);
      makeMesh(root, new THREE.BoxGeometry(13, 30, 13), team, x, 53, z + 12);
    }

    const banner = new THREE.Group();
    const pole = makeMesh(banner, new THREE.CylinderGeometry(1.9, 2.3, 59, 8), metal, 0, 29.5, 0);
    pole.castShadow = true;
    makeMesh(banner, new THREE.SphereGeometry(3.7, 6, 4), team, 0, 59, 0);
    const cloth = makeMesh(banner, new THREE.PlaneGeometry(34, 21, 8, 2), team, 17, 45, 0);
    const badge = createFlagBadge(color);
    badge.position.set(0, 90, 0);
    banner.add(badge);
    root.add(banner);
    banners[side] = { banner, cloth, badge };
  }
  return banners;
}

export function buildCanyonScene(root, map, width, depth, placeGroundRing) {
  buildTerrain(root, map, width, depth);
  buildScenery(root, map, width, depth);
  return buildCamps(root, map, placeGroundRing);
}

export function updateCanyonFlags(banners, flags, map, now) {
  for (const side of map.sides) {
    const { banner, cloth, badge } = banners[side];
    const flag = flags[side];
    const point = flag.carrier || flag;
    const y = map.elevation(point.x, point.y);
    banner.position.set(point.x, y + (flag.carrier ? 19 : 0), point.y);
    const dropped = flag.status === 'dropped';
    badge.material.opacity = dropped ? 0.76 + 0.24 * Math.sin(now / 120) : 1;
    banner.rotation.y = flag.carrier?.face < 0 ? Math.PI : 0;
    const points = cloth.geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i);
      points.setZ(i, Math.sin(x * 0.15 - now / 160) * (x + 17) * 0.12);
    }
    points.needsUpdate = true;
  }
}
