import * as THREE from '../lib/three/three.module.min.js';
import { LANDMARKS } from './landmarks.js';

const ArathiScene = {
  buildTerrain() {
    const { cols, rows, dx, dy, values } = ELEVATION_GRID;
    const nx = cols + 1, nz = rows + 1;
    const geo = new THREE.PlaneGeometry(this.W, this.H, cols, rows);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cGrass = new THREE.Color(0x46583a), cGrass2 = new THREE.Color(0x3a4c30);
    const cHigh = new THREE.Color(0x5d6b47);
    const cPit = new THREE.Color(0x69523b), cGravel = new THREE.Color(0x8b7253);
    const cRoad = new THREE.Color(0x6e5c3c), cWaterBed = new THREE.Color(0x2c3a30);
    const tmp = new THREE.Color();

    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = j * nx + i;
        const x = i * dx, z = j * dy;
        const onBridge = onBridgeAt(x, z);
        const river = inRiver(x, z);
        pos.setY(idx, values[idx]);

        /* 顶点色：草地/台地/坑/路/河床，按 2D 时代的着色逻辑 */
        const hz = heightAt(x, z);
        if (river) tmp.copy(cWaterBed);
        else if (hz === 'r' || onBridge) tmp.copy(cRoad);
        else if (typeof hz === 'number' && hz > 0) tmp.copy(cHigh);
        else if (hz === -1) tmp.lerpColors(cPit, cGravel, 0.5 + 0.28 * Math.sin(x * 0.071 + z * 0.028) + 0.20 * Math.cos(z * 0.067));
        else tmp.lerpColors(cGrass2, cGrass, (Math.sin(x * 0.013) + Math.cos(z * 0.011)) * 0.25 + 0.5);

        // 道路染色：离路近的顶点往土色偏
        if (!river && (hz === 0 || hz === -1 || hz === 'r')) {
          let nearRoad = 1e9;
          for (const r of ROADS) {
            const d = segDistTo(x, z, r[0], r[1], r[2], r[3]);
            if (d < nearRoad) nearRoad = d;
          }
          if (nearRoad < 26) tmp.lerp(cRoad, 1 - nearRoad / 26);
        }

        colors[idx * 3] = tmp.r; colors[idx * 3 + 1] = tmp.g; colors[idx * 3 + 2] = tmp.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(geo, mat);
    /* PlaneGeometry 以原点为中心，而战场坐标是 0..W / 0..H，平移对齐 */
    mesh.position.set(this.W / 2, 0, this.H / 2);
    mesh.receiveShadow = true;
    this.mapRoot.add(mesh);

    this.buildWater();
    this.buildBridges();
  },

  buildWater() {
    // 沿 waterK = 1 取外岸轮廓，岛、沙滩和桥头由高于水面的地形遮住。
    const shore = new THREE.Shape();
    const segments = 128;
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments;
      const dx = Math.cos(angle) * WATER.oa;
      const dz = Math.sin(angle) * WATER.ob;
      const k = waterK(WATER.cx + dx, WATER.cy + dz);
      if (i === 0) shore.moveTo(dx / k, -dz / k);
      else shore.lineTo(dx / k, -dz / k);
    }
    shore.closePath();
    const geometry = new THREE.ShapeGeometry(shore);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshLambertMaterial({ color: 0x2e5a66, transparent: true, opacity: 0.72 });
    this.water = new THREE.Mesh(geometry, material);
    this.water.position.set(WATER.cx, WATER_LEVEL, WATER.cy);
    this.mapRoot.add(this.water);
  },

  buildBridges() {
    const wood = new THREE.MeshLambertMaterial();
    const woodDark = new THREE.MeshLambertMaterial({ color: 0x503b29 });
    for (const b of BRIDGES) {
      const len = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
      const bridge = new THREE.Group();
      bridge.name = 'timber-bridge';
      bridge.position.set((b.x1 + b.x2) / 2, 0, (b.y1 + b.y2) / 2);
      bridge.rotation.y = -Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
      const count = Math.ceil(len / 8);
      const step = len / count;
      const riseAt = distance => bridgeDeckAt(b, distance / len) - BRIDGE_DECK;
      const deck = new THREE.InstancedMesh(new THREE.BoxGeometry(step - 0.35, BRIDGE_DECK, BRIDGE_HALF * 2), wood, count);
      const plankMatrix = new THREE.Matrix4();
      const plankColor = new THREE.Color();
      const tones = [0x93764d, 0x80643f, 0x886c47, 0x9b7c52];
      for (let i = 0; i < count; i++) {
        const start = riseAt(i * step), end = riseAt((i + 1) * step);
        plankMatrix.makeRotationZ(Math.atan2(end - start, step));
        plankMatrix.setPosition((i + 0.5) * step - len / 2, (BRIDGE_DECK + start + end) / 2, 0);
        deck.setMatrixAt(i, plankMatrix);
        deck.setColorAt(i, plankColor.setHex(tones[i % tones.length]));
      }
      deck.castShadow = deck.receiveShadow = true;
      bridge.add(deck);

      for (const side of [-1, 1]) {
        const z = side * (BRIDGE_HALF - 2);
        const bays = Math.ceil((len - 12) / 28);
        const bayWidth = (len - 12) / bays;
        for (let i = 0; i <= bays; i++) {
          const distance = 6 + bayWidth * i;
          const rise = riseAt(distance);
          const post = new THREE.Mesh(new THREE.BoxGeometry(4, 17, 4), woodDark);
          post.position.set(distance - len / 2, 7 + rise, z);
          post.castShadow = true;
          bridge.add(post);
          if (i === bays) continue;
          const nextRise = riseAt(distance + bayWidth);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(bayWidth, nextRise - rise), 3, 3), woodDark);
          rail.position.set(distance + bayWidth / 2 - len / 2, 12 + (rise + nextRise) / 2, z);
          rail.rotation.z = Math.atan2(nextRise - rise, bayWidth);
          rail.castShadow = true;
          bridge.add(rail);
        }
      }
      this.mapRoot.add(bridge);
    }
  },

  /* ================= 静态物件 ================= */

  buildMine(node) {
    const mine = new THREE.Group();
    mine.name = 'mine-entrance';
    // 装卸区留在旗圈和物资箱刷新带的外侧。
    const x = node.x + 108, z = node.y - 68;
    mine.position.set(x, this.groundY(x, z), z);

    const rock = new THREE.MeshLambertMaterial({ color: 0x746454, flatShading: true });
    const wood = new THREE.MeshLambertMaterial({ color: 0x9c6b3b });
    const iron = new THREE.MeshLambertMaterial({ color: 0x8b8880 });
    const ore = new THREE.MeshLambertMaterial({ color: 0xd0a14d, flatShading: true });
    const lamp = new THREE.MeshBasicMaterial({ color: 0xffc66a });
    const addBox = (material, w, h, d, px, py, pz) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(px, py, pz);
      mine.add(mesh);
      return mesh;
    };

    // 岩体围住洞口，洞口朝坑底，轨道从洞内伸到装卸区。
    const rockShape = new THREE.DodecahedronGeometry(1, 0);
    for (const [px, py, pz, sx, sy, sz, angle] of [
      [-32, 16, -10, 27, 29, 28, 0.4], [33, 16, -11, 28, 30, 27, -0.5],
      [-12, 39, -15, 31, 18, 24, -0.3], [23, 32, -19, 32, 24, 23, 0.8],
      [-48, 5, 16, 13, 9, 15, 0.5], [45, 6, 20, 14, 10, 13, 1.1],
    ]) {
      const mesh = new THREE.Mesh(rockShape, rock);
      mesh.position.set(px, py, pz);
      mesh.scale.set(sx, sy, sz);
      mesh.rotation.y = angle;
      mine.add(mesh);
    }
    const opening = new THREE.Shape();
    opening.moveTo(-24, 0);
    opening.lineTo(24, 0);
    opening.lineTo(24, 24);
    opening.lineTo(15, 35);
    opening.lineTo(-15, 35);
    opening.lineTo(-24, 24);
    opening.closePath();
    const tunnel = new THREE.Mesh(new THREE.ShapeGeometry(opening), new THREE.MeshBasicMaterial({ color: 0x15100b }));
    tunnel.position.z = 7;
    mine.add(tunnel);
    for (const side of [-1, 1]) {
      const post = addBox(wood, 6, 34, 7, side * 23, 17, 11);
      post.rotation.z = side * 0.12;
      addBox(iron, 2.5, 1.2, 76, side * 7, 2, 45);
    }
    addBox(wood, 48, 6, 9, 0, 34, 11);
    addBox(lamp, 4, 7, 4, -20, 24, 17);
    for (let d = 12; d <= 80; d += 9) addBox(wood, 24, 1.4, 3, 0, 1, d);

    // 侧板围出矿车车斗，露出矿石，便于从俯视角辨认。
    addBox(wood, 20, 3, 25, 0, 7, 58);
    for (const side of [-1, 1]) {
      addBox(wood, 2, 10, 25, side * 9, 12, 58);
      addBox(wood, 18, 10, 2, 0, 12, 58 + side * 11.5);
    }
    const wheelShape = new THREE.CylinderGeometry(3.5, 3.5, 2.5, 8);
    for (const px of [-9, 9]) {
      for (const pz of [50, 66]) {
        const wheel = new THREE.Mesh(wheelShape, iron);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(px, 5.5, pz);
        mine.add(wheel);
      }
    }
    for (const [px, py, pz, size] of [[-4, 13, 54, 5], [3, 14, 61, 6], [-4, 12, 64, 4], [48, 5, 32, 7], [40, 4, 36, 5]]) {
      const nugget = new THREE.Mesh(rockShape, ore);
      nugget.scale.setScalar(size);
      nugget.position.set(px, py, pz);
      mine.add(nugget);
    }
    mine.traverse(mesh => {
      if (mesh.isMesh && mesh.material.isMeshLambertMaterial) mesh.castShadow = mesh.receiveShadow = true;
    });
    this.mapRoot.add(mine);
  },

  buildStatics() {
    const landmarks = new THREE.Group();
    const sampleGround = (x, z) => this.groundY(x, z);
    for (const node of NODES) {
      if (node.id === 'mine') this.buildMine(node);
      else LANDMARKS[node.id](landmarks, node, sampleGround);
    }
    const buildingBounds = landmarks.children.map(group => new THREE.Box3().setFromObject(group).expandByScalar(12));
    this.mapRoot.add(landmarks);

    /* 树：2D 时代有 20 片林子，3D 里在空地上撒锥形树。随机但要避开
       据点 / 基地 / 河道 / 道路，否则把战场糊住。 */
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x4a3820 });
    const leafMat = new THREE.MeshLambertMaterial({ color: 0x2e4a28 });
    const leafMat2 = new THREE.MeshLambertMaterial({ color: 0x3c5c32 });
    let placed = 0, tries = 0;
    while (placed < 90 && tries++ < 2000) {
      const x = 30 + Math.random() * (this.W - 60);
      const y = 30 + Math.random() * (this.H - 60);
      if (waterK(x, y) < 1.15) continue;
      if (onBridgeAt(x, y) || heightAt(x, y) !== 0) continue;
      if (buildingBounds.some(bounds => x >= bounds.min.x && x <= bounds.max.x && y >= bounds.min.z && y <= bounds.max.z)) continue;
      let bad = false;
      for (const n of NODES) if (Math.hypot(x - n.x, y - n.y) < n.r + 42) { bad = true; break; }
      if (bad) continue;
      for (const k in BASES) if (Math.hypot(x - BASES[k].x, y - BASES[k].y) < 100) { bad = true; break; }
      if (bad) continue;
      for (const r of ROADS) if (segDistTo(x, y, r[0], r[1], r[2], r[3]) < 46) { bad = true; break; }
      if (bad) continue;
      const s = 0.8 + Math.random() * 0.9;
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.2 * s, 3 * s, 14 * s, 6), trunkMat);
      trunk.position.y = 7 * s;
      trunk.castShadow = true;
      g.add(trunk);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(11 * s, 26 * s, 7), Math.random() > 0.5 ? leafMat : leafMat2);
      cone.position.y = 24 * s;
      cone.castShadow = true;
      g.add(cone);
      g.position.set(x, this.groundY(x, y), y);
      this.mapRoot.add(g);
      placed++;
    }

    /* 旗帜：每据点一根旗杆，旗面颜色随 owner 变 */
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x2c2618 });
    for (const n of NODES) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 58, 6), poleMat);
      pole.position.y = 29;
      g.add(pole);
      const flagMat = new THREE.MeshLambertMaterial({ color: 0xd0ba84, side: THREE.DoubleSide });
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(20, 12), flagMat);
      flag.position.set(10, 50, 0);
      g.add(flag);
      const x = n.x + n.r * 0.55, z = n.y - n.r * 0.55;
      g.position.set(x, this.groundY(x, z), z);
      this.mapRoot.add(g);
      this.flagMeshes.set(n.id, { group: g, flag, mat: flagMat });
    }

    /* 双方营地：地面圈 + 大旗 */
    for (const side of ['p', 'e']) {
      const b = BASES[side];
      const col = side === 'p' ? 0x5b9bd8 : 0xc4553c;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(b.r * 0.86, b.r, 48),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.4, side: THREE.DoubleSide })
      );
      this.placeGroundRing(ring, b.x, b.y);
      this.mapRoot.add(ring);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2, 44, 6), poleMat);
      const baseY = this.groundY(b.x, b.y);
      pole.position.set(b.x, baseY + 22, b.y);
      pole.castShadow = true;
      this.mapRoot.add(pole);
      const flagMat = new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide });
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(26, 16), flagMat);
      flag.position.set(b.x + 13, baseY + 38, b.y);
      this.mapRoot.add(flag);
    }
  },


  groundY: terrainElevationAt,

  update(sim, now) {
    for (const n of sim.nodes) {
      const fm = this.flagMeshes.get(n.id);
      /* 占领确认期：旗已经被突袭方开走但还没守满，旗面先换成突袭方的颜色，
         和 2D 版 draw.js 的「旗已易手、守 N 秒」是同一套语义。 */
      const shown = n.assaultBy || n.owner;
      if (fm && fm.mat.userData.owner !== shown) {
        fm.mat.userData.owner = shown;
        fm.mat.color.set(shown ? (shown === 'p' ? 0x5b9bd8 : 0xc4553c) : 0xd0ba84);
      }
      if (fm) {
        // 确认期旗面微微闪，提醒「这块还差一口气才真正归你」
        if (n.assaultBy) {
          const pulse = 0.16 + 0.16 * Math.sin(now / 130);
          fm.mat.emissive.copy(fm.mat.color).multiplyScalar(pulse);
        } else {
          fm.mat.emissive.setScalar(0);
        }
        fm.flag.rotation.y = Math.sin(now / 620 + n.i) * 0.06;
      }
    }

    this.updateNodeRings(sim, now);
  },

  updateNodeRings(sim, now) {
    if (!this.nodeRings) {
      this.nodeRings = new Map();
      for (const n of sim.nodes) {
        const grp = new THREE.Group();
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(n.r * 0.94, n.r, 144, 2),
          new THREE.MeshBasicMaterial({ color: 0xd0ba84, transparent: true, opacity: 0.42, side: THREE.DoubleSide })
        );
        this.placeGroundRing(ring, n.x, n.y);
        grp.add(ring);
        const inner = new THREE.Mesh(
          new THREE.RingGeometry(n.r * 0.72, n.r * 0.75, 112),
          new THREE.MeshBasicMaterial({ color: 0xf0c96a, transparent: true, opacity: 0.0, side: THREE.DoubleSide })
        );
        this.placeGroundRing(inner, n.x, n.y);
        grp.add(inner);
        this.mapRoot.add(grp);
        this.nodeRings.set(n.id, { grp, ring, inner });
      }
    }
    const t = now / 1000;
    for (const n of sim.nodes) {
      const nr = this.nodeRings.get(n.id);
      if (!nr) continue;
      /* 确认期圈也先跟着突袭方变色：旗已经开走，只是还没守满 */
      const shown = n.assaultBy || n.owner;
      const c = shown === 'p' ? 0x5b9bd8 : shown === 'e' ? 0xc4553c : 0xd0ba84;
      nr.ring.material.color.set(c);
      nr.ring.material.opacity = shown ? 0.55 : 0.42;
      // 争夺中 / 守旗确认期：内环闪
      const contested = n.pIn > 0 && n.eIn > 0;
      const confirming = !!n.assaultBy && n.assaultUntil > sim.t;
      nr.inner.material.color.set(c);
      nr.inner.material.opacity = contested
        ? 0.3 + 0.3 * Math.sin(t * 7)
        : (confirming ? 0.22 + 0.3 * Math.sin(t * 11) : 0);
    }
  },

};

export function mountArathiScene(view, root) {
  const map = Object.assign(Object.create(ArathiScene), {
    W: view.W, H: view.H, mapRoot: root, flagMeshes: new Map(),
    placeGroundRing: view.placeGroundRing.bind(view),
  });
  map.buildTerrain();
  map.buildStatics();
  map.bounds = TERRAIN.flatMap(region => {
    const top = region.elevation + (region.h > 0 ? 62 : 0);
    return [region.cx - region.ra, region.cx + region.ra].flatMap(x =>
      [region.cy - region.rb, region.cy + region.rb].map(z => new THREE.Vector3(x, top, z)));
  });
  return map;
}
