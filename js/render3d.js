/* ==========================================================
   3D 渲染层：three.js 场景 + pixelfx 像素特效（billboard 纹理）
   ----------------------------------------------------------
   sim.js 的战斗逻辑完全不动，这里只消费 Sim 的状态：
     · 地形：从 2D 画布时代的高度场生成起伏地形 mesh
     · 单位：职业色圆盘 + 阵营环 + 血条 sprite，同 draw.js 的视觉语言
     · 特效：pixelfx 渲染到离屏 canvas → CanvasTexture → Sprite
   ========================================================== */

import * as THREE from '../lib/three/three.module.min.js';
import { OrbitControls } from '../lib/three/addons/controls/OrbitControls.js';
import { LANDMARKS } from './landmarks.js';
import { UnitFigures } from './unit-figures.js';
import { CastHud } from './cast-hud.js';
import { createFrame, clearFrame, createFx, composite } from '../lib/pixelfx/core/fx.js';
import { pixelEffectFor, projectileColors, spellSchool } from './combat-fx.js';

const MAX_PIXEL_EFFECTS = 40;
const PROJECTILE_UP = new THREE.Vector3(0, 1, 0);
/* 去向虚线配色：命令类型着色，玩家一眼分得出「突击 / 防守 / 偷点」 */
const ORDER_COLORS = {
  assault: 0xe0664a, defend: 0x6fa8dc, steal: 0xc9a6ff,
  support: 0x8fd2b0, regroup: 0xd8c27a, retreat: 0xb9b0a0,
};

var V3 = {

  /* ================= 生命周期 ================= */

  init(container) {
    this.container = container;
    this.W = FIELD.w; this.H = FIELD.h;

    /* 渲染器：抗锯齿开，像素比封顶 2（4K 屏不爆帧） */
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.castHud = new CastHud(container);

    /* 场景：深色雾把远处压暗，和 2D 时代的暗角一个味道 */
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0d09);
    this.scene.fog = new THREE.Fog(0x0a0d09, 1600, 2600);

    /* 相机：斜俯视战场，OrbitControls 让玩家可以转着看 */
    this.camera = new THREE.PerspectiveCamera(46, 4 / 3, 10, 7500);
    this.camera.position.set(760, 900, 1520);
    this.camera.lookAt(760, 0, 570);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(760, 0, 570);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;   // 别钻到地下
    this.controls.minDistance = 300;
    this.controls.maxDistance = 5400;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };

    /* 光照：暖阳 + 冷天光，影子朝东南，同 2D 的「左上亮」 */
    const sun = new THREE.DirectionalLight(0xfff2cc, 2.2);
    sun.position.set(-500, 900, -300);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -1100; sun.shadow.camera.right = 1100;
    sun.shadow.camera.top = 1100; sun.shadow.camera.bottom = -1100;
    sun.shadow.camera.far = 3000;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0x9db8d8, 0x2a3320, 0.85));

    /* 运行时容器（buildStatics 里要往 flagMeshes 写，必须先建好） */
    this.figures = new UnitFigures(this.scene, SQUAD_SIZE * 2);
    this.fxSprites = [];              // pixelfx 活动 sprite
    this.fxSeed = 0;
    this.spellLinks = [];
    this.projectiles = new Map();
    this.projectileGeometry = new THREE.OctahedronGeometry(1);
    this.flagMeshes = new Map();      // node.id → 旗杆组
    this.baseMeshes = {};
    this.crateMeshes = new Map();
    this.totemMeshes = new Map();
    this.petMeshes = new Map();       // 兽王猎宠物：猎人的附属战斗单元
    this.zoneMeshes = new Map();      // 日光术 / 冰冻陷阱：Sim.zones → 贴地圈
    this.starfalls = [];              // 星辰坠落：下落中的星光
    this.gusts = [];                  // 台风：向前刮出的风锥
    this.starRipples = [];            // 星辰坠落：落地的扩散环
    this.charges = [];                // 冲锋：起点→落点的渐隐残影带
    this.breaths = [];                // 蓄力吐息：60° 锥形洪流（恩护/湮灭）
    this.wingsFx = [];                // 跳落差展翅：DH/龙人/鸟德的缓慢飘落
    this.orderLines = new Map();      // 我方去向虚线：unitId → { line, geo, mat }
    this.orderLineMode = 1;           // 0 关 / 1 仅赶路（默认）/ 2 全部（H 键切换）

    this.buildTerrain();
    this.buildStatics();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  },

  resize() {
    const box = this.container.getBoundingClientRect();
    const w = Math.max(1, box.width), h = Math.max(1, box.height);
    this.renderer.setSize(w, h, false);
    this.castHud.resize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fitCamera();
  },

  /* 自动取景：沿当前视线方向后退，直到战场四角（含台地高点）全部
     投影进画框。透视相机斜着看，离镜头近的底部两角最容易出框 ——
     窗口越扁越明显，所以每次尺寸变化都重新对一遍。 */
  fitCamera(margin = 0.05) {
    if (!this.controls || !this.groundY) return;
    const target = this.controls.target;
    const dir = this.camera.position.clone().sub(target);
    if (dir.lengthSq() < 1) dir.set(0, 0.62, 0.78);
    dir.normalize();

    const samples = [];
    for (const x of [0, this.W]) {
      for (const z of [0, this.H]) samples.push(new THREE.Vector3(x, this.groundY(x, z), z));
    }
    for (const region of TERRAIN) {
      const top = region.elevation + (region.h > 0 ? 62 : 0);
      for (const x of [region.cx - region.ra, region.cx + region.ra]) {
        for (const z of [region.cy - region.rb, region.cy + region.rb]) samples.push(new THREE.Vector3(x, top, z));
      }
    }

    const v = new THREE.Vector3();
    let near = this.controls.minDistance, far = this.controls.maxDistance;
    for (let i = 0; i < 13; i++) {
      const distance = (near + far) / 2;
      this.camera.position.copy(target).addScaledVector(dir, distance);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld(true);
      const fits = samples.every(point => {
        v.copy(point).project(this.camera);
        return Math.abs(v.x) <= 1 - margin && Math.abs(v.y) <= 1 - margin && Math.abs(v.z) <= 1;
      });
      if (fits) far = distance;
      else near = distance;
    }
    this.camera.position.copy(target).addScaledVector(dir, far);
    this.controls.update();
  },

  /* ================= 地形 ================= */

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
    this.scene.add(mesh);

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
    this.scene.add(this.water);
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
      this.scene.add(bridge);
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
    this.scene.add(mine);
  },

  buildStatics() {
    const landmarks = new THREE.Group();
    const sampleGround = (x, z) => this.groundY(x, z);
    for (const node of NODES) {
      if (node.id === 'mine') this.buildMine(node);
      else LANDMARKS[node.id](landmarks, node, sampleGround);
    }
    const buildingBounds = landmarks.children.map(group => new THREE.Box3().setFromObject(group).expandByScalar(12));
    this.scene.add(landmarks);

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
      this.scene.add(g);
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
      this.scene.add(g);
      this.flagMeshes.set(n.id, { group: g, flag, mat: flagMat });
    }

    /* 双方营地：地面圈 + 大旗 */
    for (const side of ['p', 'e']) {
      const b = BASES[side];
      const col = side === 'p' ? 0x5b9bd8 : 0xc4553c;
      const c = this.color(side);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(b.r * 0.86, b.r, 48),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.4, side: THREE.DoubleSide })
      );
      this.placeGroundRing(ring, b.x, b.y);
      this.scene.add(ring);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2, 44, 6), poleMat);
      const baseY = this.groundY(b.x, b.y);
      pole.position.set(b.x, baseY + 22, b.y);
      pole.castShadow = true;
      this.scene.add(pole);
      const flagMat = new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide });
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(26, 16), flagMat);
      flag.position.set(b.x + 13, baseY + 38, b.y);
      this.scene.add(flag);
      this.baseMeshes[side] = { ring, flag, mat: flagMat, c };
    }
  },

  color(side) {
    return side === 'p' ? { main: '#5b9bd8', lt: '#a6d0f2', dk: '#2f5f8e', rgb: '91,155,216' }
                        : { main: '#c4553c', lt: '#efa894', dk: '#7d2c1d', rgb: '196,85,60' };
  },

  /* ================= 单位 ================= */

  /* 世界坐标：2D 的 (x, y) 直接映射为 three 的 (x, z)，高度另算 */
  groundY(x, y) {
    return terrainElevationAt(x, y);
  },

  /* ================= pixelfx 特效 ================= */

  spawnPixelFx(event) {
    const definition = pixelEffectFor(event);
    if (!definition || !Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
    if (this.fxSprites.length >= MAX_PIXEL_EFFECTS) this.removePixelFx(0);
    const [mod, baseScale, speed, options, life = mod.meta.duration / speed] = definition;
    const { size: [w, h], origin: [ox, oy] } = mod.meta;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;

    const fx = createFx(mod, {
      x: ox, y: oy, flip: Boolean(event.flip), seed: ++this.fxSeed, ...options,
    });
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, fog: false,
    }));
    const rangeScale = event.kind === 'aoe' && event.r ? Math.min(1.25, Math.max(0.65, event.r / 70)) : 1;
    const scale = baseScale * rangeScale;
    sprite.scale.set(w * scale, h * scale, 1);
    sprite.center.set(ox / w, 1 - oy / h);
    const z = event.worldY ?? event.y;
    const lift = event.kind === 'hit' ? 10 : event.kind === 'splash' ? 2 : 7;
    sprite.position.set(event.x, surfaceElevationAt(event.x, z) + lift, z);
    sprite.renderOrder = 20;
    this.scene.add(sprite);

    this.fxSprites.push({
      fx, frame: createFrame(w, h), img: new ImageData(w, h), ctx: cv.getContext('2d'),
      tex, sprite, life, speed, elapsed: 0, nextFrame: 0,
    });
  },

  removePixelFx(index) {
    const [effect] = this.fxSprites.splice(index, 1);
    this.scene.remove(effect.sprite);
    effect.sprite.material.dispose();
    effect.tex.dispose();
  },

  updatePixelFx(dt) {
    for (let i = this.fxSprites.length - 1; i >= 0; i--) {
      const effect = this.fxSprites[i];
      effect.elapsed += dt;
      if (effect.elapsed >= effect.life) {
        this.removePixelFx(i);
        continue;
      }
      effect.fx.update(dt * effect.speed);
      effect.sprite.material.opacity = Math.min(1, (effect.life - effect.elapsed) / 0.18);
      if (effect.elapsed < effect.nextFrame) continue;
      effect.nextFrame = effect.elapsed + 1 / 30;
      clearFrame(effect.frame);
      effect.fx.draw(effect.frame);
      composite(effect.frame, effect.img.data, null);
      effect.ctx.putImageData(effect.img, 0, 0);
      effect.tex.needsUpdate = true;
    }
  },

  spawnSpellLink(event) {
    if (!event.pts || event.pts.length < 2) return;
    const lightning = event.kind === 'chain';
    const school = lightning ? 'lightning' : event.school || 'holy';
    const endpoints = event.pts.map(point => {
      const z = point.worldY ?? point.y;
      return new THREE.Vector3(point.x, surfaceElevationAt(point.x, z) + 14, z);
    });
    const points = [endpoints[0]];
    for (let i = 1; i < endpoints.length; i++) {
      const from = endpoints[i - 1], to = endpoints[i];
      if (lightning && from.distanceToSquared(to) >= 16) {
        const tangent = new THREE.Vector3().subVectors(to, from);
        const sideways = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
        for (let j = 1; j < 5; j++) {
          const bend = new THREE.Vector3().lerpVectors(from, to, j / 5);
          bend.addScaledVector(sideways, j % 2 ? 3.4 : -3.4);
          bend.y += j % 2 ? 4 : -2;
          points.push(bend);
        }
        if (i <= 4) this.spawnPixelFx({ kind: 'hit', school, x: to.x, y: to.z });
      }
      points.push(to);
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: projectileColors[school] ?? projectileColors.holy,
      transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geometry, material);
    line.renderOrder = 19;
    this.scene.add(line);
    this.spellLinks.push({ line, remaining: lightning ? 0.25 : 0.34 });
  },

  updateSpellLinks(dt) {
    for (let i = this.spellLinks.length - 1; i >= 0; i--) {
      const link = this.spellLinks[i];
      link.remaining -= dt;
      if (link.remaining > 0) {
        link.line.material.opacity = Math.min(1, link.remaining * 5);
        continue;
      }
      this.scene.remove(link.line);
      link.line.geometry.dispose();
      link.line.material.dispose();
      this.spellLinks.splice(i, 1);
    }
  },

  syncProjectiles() {
    const shots = new Set();
    for (const shot of Sim.shots) {
      if (shot.done || !shot.tgt || shot.tgt.dead) continue;
      shots.add(shot);
      let marker = this.projectiles.get(shot);
      if (!marker) {
        const school = spellSchool(shot);
        const material = new THREE.MeshBasicMaterial({ color: projectileColors[school] ?? projectileColors.physical });
        marker = new THREE.Mesh(this.projectileGeometry, material);
        marker.scale.set(1.7, school === 'physical' ? 6 : 5, 1.7);
        this.scene.add(marker);
        this.projectiles.set(shot, marker);
      }
      // 模拟中的弹道 x/y 沿用 2D 坐标；高度由实际出手点和目标脚下高度插值。
      const z = shot.y + 6;
      const traveled = Math.hypot(shot.x - shot.originX, z - shot.originY);
      const left = Math.hypot(shot.tgt.x - shot.x, shot.tgt.y - z);
      const progress = traveled / Math.max(1, traveled + left);
      const targetY = surfaceElevationAt(shot.tgt.x, shot.tgt.y) + 12;
      marker.position.set(shot.x, THREE.MathUtils.lerp(shot.originHeight, targetY, progress), z);
      const direction = new THREE.Vector3(shot.tgt.x - shot.x, targetY - marker.position.y, shot.tgt.y - z);
      if (direction.lengthSq() > 0) marker.quaternion.setFromUnitVectors(PROJECTILE_UP, direction.normalize());
    }
    for (const [shot, marker] of this.projectiles) {
      if (shots.has(shot)) continue;
      this.scene.remove(marker);
      marker.material.dispose();
      this.projectiles.delete(shot);
    }
  },

  /* ================= 每帧渲染 ================= */

  render(now, dt) {
    /* init 没跑完（或 WebGL 起不来）时不渲染，主循环照常推进 sim */
    if (!this.renderer || !this.figures) return;

    this.figures.sync(Sim.units, Sim.t, surfaceElevationAt, Sim.totems);

    /* 我方去向虚线：命令下发是否落到人头上，看线换没换方向 */
    this.syncOrderLines(now);

    /* --- 据点圈 + 旗帜颜色 --- */
    for (const n of Sim.nodes) {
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

    /* --- 据点占领圈：2D 的椭圆改 3D 贴地环，含进度 --- */
    this.updateNodeRings(now);

    /* --- 物资箱 --- */
    this.syncCrates(now);

    /* --- 图腾 --- */
    this.syncTotems();

    /* --- 兽王猎宠物 --- */
    this.syncPets(now);

    /* --- three.js 原生技能表现：日光术沉默圈 / 星辰坠落星落 --- */
    this.syncGroundZones(now);
    this.syncStarfall();
    this.updateStarRipples();
    this.updateGusts();
    this.updateCharges();
    this.updateBreaths();
    this.updateWingsFx();

    /* --- 派发 sim 的 fx 事件 → pixelfx --- */
    this.dispatchFx();
    this.syncProjectiles();

    /* --- 推进 pixelfx --- */
    this.updatePixelFx(dt);
    this.updateSpellLinks(dt);

    this.controls.update();
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.scene.fog.near = Math.max(1600, distance - 250);
    this.scene.fog.far = Math.max(2600, distance + 1500);
    this.renderer.render(this.scene, this.camera);
    this.castHud.render(Sim, this.camera, now, surfaceElevationAt);
  },

  // 一条模拟事件只派发一次，范围、弹射和治疗各走自己的表现。
  dispatchFx() {
    for (const event of Sim.fx) {
      if (event._v3) continue;
      event._v3 = true;
      if (event.kind === 'chain' || event.kind === 'healchain' || event.kind === 'beam') {
        this.spawnSpellLink(event);
      } else if (event.kind === 'breath') {
        this.spawnBreathFx(event);
      } else if (event.kind === 'typhoon') {
        this.spawnTyphoonFx(event);
      } else if (event.kind === 'charge') {
        this.spawnChargeFx(event);
      } else if (event.kind === 'wings') {
        this.spawnWingsFx(event);
      } else {
        this.spawnPixelFx(event);
      }
    }
  },

  /* ================= three.js 原生技能表现 =================
     这两个持续型技能不适合 pixelfx 的单帧贴图：
     · 星辰坠落：10 秒内天上持续掉星光，要的是「下落 + 落地涟漪」的立体感
     · 日光术 / 冰冻陷阱：贴地功能圈（能看清范围），光柱表达光束落点
     都是真 3D 几何，不占 pixelfx 的 sprite 上限。 */

  /* --- 蓄力吐息：60° 锥形洪流（湮灭熔岩 / 恩护翡翠），满蓄更宽更亮 --- */
  spawnBreathFx(event) {
    const heal = !!event.heal;
    const color = heal ? 0x67e8c8 : (event.full ? 0xff7a3c : 0xe0664a);
    const len = event.len || 18 * 2.5;
    const spread = (event.full ? 0.62 : 0.52);
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(Math.tan(spread) * len * 0.55, len, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: heal ? 0.30 : 0.42,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      })
    );
    cone.renderOrder = 17;
    cone.rotation.order = 'YXZ';
    cone.rotation.y = -event.ang + Math.PI / 2;
    cone.rotation.x = Math.PI / 2;
    cone.position.set(event.x, surfaceElevationAt(event.x, event.y) + 5, event.y);
    this.scene.add(cone);
    this.breaths.push({ cone, t0: Sim.t, dur: 0.6, heal, base: heal ? 0.30 : 0.42 });
  },

  updateBreaths() {
    for (let i = this.breaths.length - 1; i >= 0; i--) {
      const b = this.breaths[i];
      const p = (Sim.t - b.t0) / b.dur;
      if (!(p >= 0) || p >= 1) {
        this.scene.remove(b.cone);
        b.cone.geometry.dispose();
        b.cone.material.dispose();
        this.breaths.splice(i, 1);
        continue;
      }
      b.cone.material.opacity = b.base * Math.max(0, 1 - p);
      b.cone.scale.setScalar(0.55 + 0.45 * Math.min(1, p * 3));
    }
  },

  /* --- 日光术沉默圈 / 冰冻陷阱圈（Sim.zones，跟随到 until）--- */
  syncGroundZones(now) {
    const live = new Set();
    for (const z of Sim.zones) {
      live.add(z);
      let rec = this.zoneMeshes.get(z);
      if (!rec) {
        const freeze = z.kind === 'freeze';
        const color = freeze ? 0x9fd8ff : 0x9dff8a;
        const grp = new THREE.Group();
        const disk = new THREE.Mesh(
          new THREE.CircleGeometry(z.r, 48),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.15, side: THREE.DoubleSide, depthWrite: false })
        );
        const rim = new THREE.Mesh(
          new THREE.RingGeometry(z.r * 0.93, z.r, 64, 1),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
        );
        grp.add(disk, rim);
        if (!freeze) {
          /* 日光术本体是光束：一根略宽的光柱立在圈心，呼吸明暗 */
          const beam = new THREE.Mesh(
            new THREE.CylinderGeometry(z.r * 0.14, z.r * 0.30, 110, 20, 1, true),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide })
          );
          beam.position.y = 55;
          grp.add(beam);
          rec = { grp, disk, rim, beam };
        } else {
          rec = { grp, disk, rim, beam: null };
        }
        this.placeGroundRing(disk, z.x, z.y);
        this.placeGroundRing(rim, z.x, z.y);
        grp.position.set(z.x, 0, z.y);
        grp.renderOrder = 15;
        this.scene.add(grp);
        this.zoneMeshes.set(z, rec);
      }
      rec.grp.position.set(z.x, 0, z.y);
      /* 到期前 0.8 秒整体渐隐；光柱轻微呼吸 */
      const fade = Math.min(1, Math.max(0, (z.until - Sim.t) / 0.8));
      rec.disk.material.opacity = 0.15 * fade;
      rec.rim.material.opacity = 0.55 * fade;
      if (rec.beam) rec.beam.material.opacity = 0.12 * fade * (0.75 + 0.25 * Math.sin(now / 110));
    }
    for (const [z, rec] of this.zoneMeshes) {
      if (!live.has(z)) {
        this.scene.remove(rec.grp);
        rec.disk.geometry.dispose(); rec.rim.geometry.dispose();
        rec.disk.material.dispose(); rec.rim.material.dispose();
        if (rec.beam) { rec.beam.geometry.dispose(); rec.beam.material.dispose(); }
        this.zoneMeshes.delete(z);
      }
    }
  },

  /* --- 星辰坠落：平衡德 aura 激活期间，随机星光从天而降 --- */
  syncStarfall() {
    for (const u of Sim.units) {
      if (u.dead || u.cls !== 'bdruid' || !u.auraT || Sim.t >= u.auraT) continue;
      if (Sim.t < (u._starNext || 0)) continue;
      u._starNext = Sim.t + 0.16 + Math.random() * 0.12;
      if (this.starfalls.length >= 36) continue;
      const ang = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * (u.auraR || 90);
      const x = u.x + Math.cos(ang) * d;
      const z = u.y + Math.sin(ang) * d;
      const star = new THREE.Mesh(
        new THREE.SphereGeometry(3.2, 10, 10),
        new THREE.MeshBasicMaterial({ color: Math.random() < 0.7 ? 0xffe9a8 : 0xc9a6ff, transparent: true, depthWrite: false })
      );
      /* 光尾：拖在星体上方，坠势更明显 */
      const tail = new THREE.Mesh(
        new THREE.ConeGeometry(1.8, 24, 6, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xc9a6ff, transparent: true, opacity: 0.45, depthWrite: false })
      );
      tail.position.y = 15;
      star.add(tail);
      star.renderOrder = 18;
      this.scene.add(star);
      this.starfalls.push({ star, x, z, gy: surfaceElevationAt(x, z), t0: Sim.t, drop: 0.6 + Math.random() * 0.3 });
    }

    for (let i = this.starfalls.length - 1; i >= 0; i--) {
      const s = this.starfalls[i];
      const p = (Sim.t - s.t0) / s.drop;
      if (!(p >= 0) || p >= 1) {
        /* p<=0 多半是比赛重置，直接收走；p>=1 落地开花 */
        this.scene.remove(s.star);
        this.starfalls.splice(i, 1);
        if (p >= 1) this.starSplash(s.x, s.z, s.gy);
        continue;
      }
      const e = 0.3 * p + 0.7 * p * p;   // 先慢后快，坠感
      s.star.position.set(s.x, s.gy + 72 - 70.5 * e, s.z);
      s.star.material.opacity = Math.min(1, p * 5) * 0.95;
    }
  },

  /* --- 星光落地：一圈金色涟漪扩散后消失 --- */
  starSplash(x, z, gy) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.4, 2.6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false })
    );
    this.placeGroundRing(ring, x, z);
    ring.position.set(x, 0, z);
    ring.renderOrder = 16;
    this.scene.add(ring);
    this.starRipples.push({ ring, t0: Sim.t });
  },

  updateStarRipples() {
    for (let i = this.starRipples.length - 1; i >= 0; i--) {
      const r = this.starRipples[i];
      const p = (Sim.t - r.t0) / 0.45;
      if (!(p >= 0) || p >= 1) {
        this.scene.remove(r.ring);
        r.ring.geometry.dispose();
        r.ring.material.dispose();
        this.starRipples.splice(i, 1);
        continue;
      }
      const k = 1 + 5.5 * p;
      r.ring.scale.set(k, k, k);
      r.ring.material.opacity = 0.65 * (1 - p);
    }
  },

  /* --- 台风：3D 原生风扇，45° 扇形铺地、从施法者朝吹击方向展开，空放也可见 --- */
  spawnTyphoonFx(event) {
    const len = event.r + (event.kn || 60);
    const theta = Math.PI / 4;                     // 45° 扇形开口
    const thetaStart = -Math.PI / 2 - theta / 2;   // 扇形中心对准本地 +Z
    const grp = new THREE.Group();
    const mk = (geo, color, opacity) => {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 17;
      grp.add(mesh);
      return mesh;
    };
    /* CircleGeometry 在 XY 平面，placeGroundRing 里 rotateX(-90°) 后
       θ=-90° 的方向正好映射到本地 +Z —— 扇形居中朝前、贴地形 */
    const disk = mk(new THREE.CircleGeometry(len, 24, thetaStart, theta), 0xbfe6ff, 0.20);
    const rim  = mk(new THREE.RingGeometry(len * 0.9, len, 24, 1, thetaStart, theta), 0xe6f6ff, 0.55);
    this.placeGroundRing(disk, event.x, event.y);
    this.placeGroundRing(rim, event.x, event.y);
    grp.position.set(event.x, 0, event.y);
    grp.rotation.y = Math.atan2(event.dx, event.dy);
    this.scene.add(grp);
    this.gusts.push({ grp, meshes: [disk, rim], x: event.x, z: event.y, t0: Sim.t, dur: 0.7 });
  },

  updateGusts() {
    for (let i = this.gusts.length - 1; i >= 0; i--) {
      const g = this.gusts[i];
      const p = (Sim.t - g.t0) / g.dur;
      if (!(p >= 0) || p >= 1) {
        for (const m of g.meshes) { m.geometry.dispose(); m.material.dispose(); }
        this.scene.remove(g.grp);
        this.gusts.splice(i, 1);
        continue;
      }
      /* 扇形从脚边长到全范围，逐渐变淡 */
      const k = 0.4 + 0.6 * p;
      for (const m of g.meshes) m.scale.set(k, 1, k);
      g.meshes[0].material.opacity = 0.20 * (1 - p);
      g.meshes[1].material.opacity = 0.55 * (1 - p);
    }
  },

  /* --- 冲锋残影：从起点到落点拉一条渐隐的残影带 + 落点小尘土 ---
     没有 它冲锋和瞬移没区别；有了这条带，冲了多远、朝哪个冲一眼可见。 */
  spawnChargeFx(event) {
    const dx = event.x2 - event.x, dz = event.y2 - event.y;
    const len = Math.max(6, Math.hypot(dx, dz));
    const gy = surfaceElevationAt((event.x + event.x2) / 2, (event.y + event.y2) / 2);
    const trail = new THREE.Mesh(
      new THREE.BoxGeometry(7, 12, len),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(event.color || '#ffffff'),
        transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending,
      })
    );
    trail.position.set((event.x + event.x2) / 2, gy + 7, (event.y + event.y2) / 2);
    trail.rotation.y = Math.atan2(dx, dz);
    trail.renderOrder = 17;
    this.scene.add(trail);
    this.charges.push({ trail, t0: Sim.t, dur: 0.45 });
  },

  updateCharges() {
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const c = this.charges[i];
      const p = (Sim.t - c.t0) / c.dur;
      if (!(p >= 0) || p >= 1) {
        this.scene.remove(c.trail);
        c.trail.geometry.dispose();
        c.trail.material.dispose();
        this.charges.splice(i, 1);
        continue;
      }
      c.trail.material.opacity = 0.5 * (1 - p);
      c.trail.scale.x = 1 - 0.55 * p;   // 残影往中间收窄，像被风扯散
    }
  },

  /* --- 跳落差展翅：DH / 龙人 / 鸟德落地时两片翅膀展开再收拢 ---
     滑翔类职业跳下来不该和战士一样「啪叽」砸地；翅膀给足仪式感。 */
  spawnWingsFx(event) {
    const wingColor = event.cls === 'bdruid' ? 0xc9a6ff
      : event.cls === 'devastation' || event.cls === 'preservation' ? 0x67e8c8
      : 0xa330c9;   // DH 的邪能紫
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: wingColor, transparent: true, opacity: 0.62,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.quadraticCurveTo(14, 8, 22, 4);
    wingShape.quadraticCurveTo(13, 2.6, 0, -3);
    wingShape.closePath();
    const geo = new THREE.ShapeGeometry(wingShape);
    const wings = [];
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(geo, mat);
      w.scale.x = side;
      grp.add(w);
      wings.push(w);
    }
    grp.position.set(event.x, surfaceElevationAt(event.x, event.y) + 20, event.y);
    grp.renderOrder = 18;
    this.scene.add(grp);
    this.wingsFx.push({ grp, wings, mat, geo, t0: Sim.t, dur: event.dur || 1.2 });
  },

  updateWingsFx() {
    for (let i = this.wingsFx.length - 1; i >= 0; i--) {
      const w = this.wingsFx[i];
      const p = (Sim.t - w.t0) / w.dur;
      if (!(p >= 0) || p >= 1) {
        this.scene.remove(w.grp);
        w.geo.dispose();
        w.mat.dispose();
        this.wingsFx.splice(i, 1);
        continue;
      }
      /* 展开（0→0.3）→ 展翅保持并轻扇（0.3→0.75）→ 收拢渐隐（0.75→1） */
      let spread, lift;
      if (p < 0.3) { spread = p / 0.3; lift = 6 * spread; }
      else if (p < 0.75) { spread = 1; lift = 6 + Math.sin((p - 0.3) * 14) * 2; }
      else { spread = 1 - (p - 0.75) / 0.25; lift = 6 * spread; }
      for (const wing of w.wings) {
        wing.scale.y = 0.6 + 0.4 * spread;
        wing.rotation.y = (1 - spread) * 1.1 + Math.sin(p * 18) * 0.1 * spread;
      }
      w.grp.position.y = surfaceElevationAt(w.grp.position.x, w.grp.position.z) + 20 + lift;
      w.grp.rotation.x = -(1 - spread) * 0.5;
      w.mat.opacity = 0.62 * spread;
    }
  },

  /* ================= 我方去向虚线 =================
     每个在编单位一条 LineSegments（14 段虚线 + 2 段箭头），几何体预分配、
     只更新 position，绝不每帧新建；按地形高度采样贴地，桥面/高台不会穿模。
     有命令 = 命令色高亮 + 下发 0.6 秒瞬闪；没命令 = 淡灰（AI 日常分岗）。
     三档：0 关 / 1 仅赶路（默认，防糊屏）/ 2 全部。 */
  syncOrderLines() {
    if (!this.orderLines) this.orderLines = new Map();
    let mode = this.orderLineMode == null ? 1 : this.orderLineMode;
    if (Sim.lineMode === 0) mode = 0;       // sim 层总开关（headless 也能关）
    const SEG = 14, PTS = (SEG + 2) * 2;
    const alive = new Set();
    if (mode !== 0) {
      for (const u of Sim.units) {
        if (u.dead || u.side !== 'p') continue;
        const t = Sim.lineTarget(u);
        if (!t) continue;
        const len = Math.hypot(t.x - u.x, t.y - u.y);
        if (mode === 1 && len <= t.r + 40) continue;
        let rec = this.orderLines.get(u.id);
        if (!rec) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position',
            new THREE.BufferAttribute(new Float32Array(PTS * 3), 3));
          const mat = new THREE.LineBasicMaterial({
            transparent: true, opacity: 0.4, depthWrite: false,
          });
          const line = new THREE.LineSegments(geo, mat);
          line.frustumCulled = false;
          this.scene.add(line);
          rec = { line, geo, mat };
          this.orderLines.set(u.id, rec);
        }
        alive.add(u.id);
        const pos = rec.geo.attributes.position.array;
        rec.mat.color.setHex(t.ordered
          ? (ORDER_COLORS[t.verb] || 0xe0d2a0) : 0x93a88f);
        const since = Sim.t - t.flashAt;
        rec.mat.opacity = (t.ordered && since >= 0 && since < 0.6)
          ? 0.95 - since * 0.7
          : (t.ordered ? 0.52 : 0.19);
        let k = 0;
        const put = (x, y) => {
          pos[k++] = x;
          pos[k++] = surfaceElevationAt(x, y) + 3.2;
          pos[k++] = y;
        };
        for (let s = 0; s < SEG; s++) {
          const a0 = s / SEG, a1 = a0 + 0.56 / SEG;
          put(u.x + (t.x - u.x) * a0, u.y + (t.y - u.y) * a0);
          put(u.x + (t.x - u.x) * a1, u.y + (t.y - u.y) * a1);
        }
        /* 末端小箭头：从目标圈边往回画两翼，指出「往哪去」 */
        const ang = Math.atan2(t.y - u.y, t.x - u.x);
        const ax = t.x - Math.cos(ang) * t.r * 0.55;
        const ay = t.y - Math.sin(ang) * t.r * 0.55;
        for (const side of [-1, 1]) {
          put(ax, ay);
          const wa = ang + Math.PI + side * 0.42;
          put(ax + Math.cos(wa) * 15, ay + Math.sin(wa) * 15);
        }
        rec.geo.attributes.position.needsUpdate = true;
        rec.geo.setDrawRange(0, PTS);
      }
    }
    /* 死亡 / 复活传送 / 命令取消 / 切换模式 → 清掉幽灵虚线 */
    for (const [id, rec] of this.orderLines) {
      if (alive.has(id)) continue;
      this.scene.remove(rec.line);
      rec.geo.dispose(); rec.mat.dispose();
      this.orderLines.delete(id);
    }
  },

  /* --- 据点占领圈：透明环 + 占领进度 --- */
  placeGroundRing(ring, x, z) {
    const geometry = ring.geometry;
    geometry.rotateX(-Math.PI / 2);
    const points = geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      points.setY(i, surfaceElevationAt(x + points.getX(i), z + points.getZ(i)) + 0.7);
    }
    ring.position.set(x, 0, z);
  },

  updateNodeRings(now) {
    if (!this.nodeRings) {
      this.nodeRings = new Map();
      for (const n of Sim.nodes) {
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
        this.scene.add(grp);
        this.nodeRings.set(n.id, { grp, ring, inner });
      }
    }
    const t = now / 1000;
    for (const n of Sim.nodes) {
      const nr = this.nodeRings.get(n.id);
      if (!nr) continue;
      /* 确认期圈也先跟着突袭方变色：旗已经开走，只是还没守满 */
      const shown = n.assaultBy || n.owner;
      const c = shown === 'p' ? 0x5b9bd8 : shown === 'e' ? 0xc4553c : 0xd0ba84;
      nr.ring.material.color.set(c);
      nr.ring.material.opacity = shown ? 0.55 : 0.42;
      // 争夺中 / 守旗确认期：内环闪
      const contested = n.pIn > 0 && n.eIn > 0;
      const confirming = !!n.assaultBy && n.assaultUntil > Sim.t;
      nr.inner.material.color.set(c);
      nr.inner.material.opacity = contested
        ? 0.3 + 0.3 * Math.sin(t * 7)
        : (confirming ? 0.22 + 0.3 * Math.sin(t * 11) : 0);
    }
  },

  /* --- 兽王猎宠物：低多边形小兽，跟随猎人；四态用动作/透明度区分 --- */
  makePet(p) {
    const grp = new THREE.Group();
    const coat = new THREE.Color(p.color || '#D2A679');
    const dark = coat.clone().multiplyScalar(0.66);
    const matCoat = new THREE.MeshLambertMaterial({ color: coat });
    const matDark = new THREE.MeshLambertMaterial({ color: dark });
    const mats = [matCoat, matDark];

    const body = new THREE.Mesh(new THREE.BoxGeometry(8.5, 7.6, 15), matCoat);
    body.position.set(0, 9.6, -1);
    body.castShadow = true;
    grp.add(body);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(9, 8.4, 6.4), matCoat);
    chest.position.set(0, 11.2, 4.6);
    chest.castShadow = true;
    grp.add(chest);

    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(5, 0), matCoat);
    head.position.set(0, 14.8, 10);
    head.castShadow = true;
    grp.add(head);

    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.3, 5.6), matDark);
    muzzle.position.set(0, 13.2, 14.2);
    grp.add(muzzle);

    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.3, 1.2), matDark);
    nose.position.set(0, 13.2, 17.2);
    grp.add(nose);

    // 耳朵：两只小锥体，狼/猫的辨识度主要靠这个
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(1.7, 4.2, 5), matDark);
      ear.position.set(side * 2.9, 18.2, 9.2);
      ear.rotation.z = -side * 0.22;
      grp.add(ear);
    }

    // 四条腿挂在髋关节上，跑动时绕 x 轴摆
    const legs = [];
    for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 3.3, 8.2, sz * 5.4);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(2.6, 8.2, 2.6), matCoat);
      leg.position.y = -3.8;
      leg.castShadow = true;
      hip.add(leg);
      grp.add(hip);
      legs.push(hip);
    }

    const tail = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 8.4), matDark);
    tail.position.set(0, 12.6, -10.4);
    tail.rotation.x = -0.62;
    grp.add(tail);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(10.6, 12.8, 24),
      new THREE.MeshBasicMaterial({ color: 0x5b9bd8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.9;
    grp.add(ring);

    // 血条：只在掉血时显示，和单位血条同一套画法
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 10;
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    const bar = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    bar.scale.set(26, 4, 1);
    bar.position.y = 25;
    bar.renderOrder = 10;
    bar.visible = false;
    grp.add(bar);

    this.scene.add(grp);
    return { grp, legs, ring, bar, tex, ctx: canvas.getContext('2d'), mats, yaw: 0, lastFill: -1 };
  },

  syncPets(now) {
    const seen = new Set();
    for (const p of (Sim.pets || [])) {
      seen.add(p);
      let m = this.petMeshes.get(p);
      if (!m) { m = this.makePet(p); this.petMeshes.set(p, m); }
      const gone = p.state === 'dead';
      m.grp.visible = !gone;
      if (gone) continue;

      /* 朝向：咬人时盯目标，其余时候跟主人的方向一致。
         p.tgt 存的是单位 id（数字），要回表拿坐标。 */
      const owner = Sim.unitById(p.owner);
      const target = (p.state === 'attack' && p.tgt) ? Sim.unitById(p.tgt) : null;
      const face = target || owner;
      let yaw = m.yaw;
      if (face) {
        const want = Math.atan2(face.x - p.x, face.y - p.y);
        let d = want - yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        yaw += d * 0.22;
      }
      m.yaw = yaw;

      const floor = surfaceElevationAt(p.x, p.y);
      const bob = p.state === 'attack'
        ? Math.abs(Math.sin(now / 95)) * 1.8
        : Math.sin(now / 400 + p.id) * 0.7;
      m.grp.position.set(p.x, floor + bob, p.y);
      m.grp.rotation.y = yaw;

      const chasing = p.state === 'attack' || (owner && Math.hypot(owner.x - p.x, owner.y - p.y) > 34);
      const run = chasing ? 1 : 0.28;
      for (let i = 0; i < 4; i++) {
        m.legs[i].rotation.x = Math.sin(now / 105 + i * Math.PI * 0.5) * 0.55 * run;
      }

      // 召回态半透明，对应 2D 版的虚线圈
      const alpha = p.state === 'recall' ? 0.5 : 1;
      for (const mat of m.mats) {
        mat.transparent = alpha < 1;
        mat.opacity = alpha;
      }
      m.ring.material.color.set(p.side === 'p' ? 0x5b9bd8 : 0xc4553c);
      m.ring.material.opacity = p.state === 'recall' ? 0.22 : 0.5;

      m.bar.visible = p.hp < p.maxHp - 0.5;
      if (m.bar.visible) {
        const fill = Math.round(60 * Math.max(0, p.hp / p.maxHp));
        if (fill !== m.lastFill) {
          m.lastFill = fill;
          const ctx = m.ctx;
          ctx.clearRect(0, 0, 64, 10);
          ctx.fillStyle = 'rgba(0,0,0,.72)';
          ctx.fillRect(0, 0, 64, 10);
          ctx.fillStyle = p.side === 'p' ? '#66b0e6' : '#d06a4c';
          ctx.fillRect(1, 1, fill, 8);
          m.tex.needsUpdate = true;
        }
      }
    }
    for (const [p, m] of this.petMeshes) {
      if (!seen.has(p)) { this.scene.remove(m.grp); this.petMeshes.delete(p); }
    }
  },

  /* --- 箱盖小标记：疗愈=一片叶子 / 疾行=一双飞翼短靴 / 锋锐=一把大宝剑。
     2D 时代箱盖上就有剪影小图标，3D 里用低模几何还原 —— 立在箱盖上，
     跟着箱子一起旋转，远处一眼分清是哪种物资。 */
  makeCrateIcon(kind) {
    const grp = new THREE.Group();
    const leafMat = new THREE.MeshLambertMaterial({ color: 0x5cbf62 });
    const stemMat = new THREE.MeshLambertMaterial({ color: 0x3a7a3e });
    const bootMat = new THREE.MeshLambertMaterial({ color: 0x6a5a3c });
    const wingMat = new THREE.MeshLambertMaterial({
      color: 0xe8f2ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xc8d5d5 });
    const goldMat = new THREE.MeshLambertMaterial({ color: 0xd0a94e });
    if (kind === 'heal') {
      /* 叶子：压扁的球体 + 短叶柄，斜插在箱盖上 */
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 6), leafMat);
      leaf.scale.set(1.15, 0.32, 0.62);
      leaf.position.set(1.1, 1.6, 0);
      leaf.rotation.z = -0.5;
      grp.add(leaf);
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.6, 0.9), stemMat);
      stem.position.set(-1.9, 1.0, 0);
      stem.rotation.z = 0.5;
      grp.add(stem);
    } else if (kind === 'spd') {
      /* 飞翼短靴：两只小靴子，鞋跟各挂一片白翅膀 */
      for (const side of [-1, 1]) {
        const boot = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, 4.6), bootMat);
        boot.position.set(side * 2.4, 1.7, 0);
        grp.add(boot);
        const toe = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.4, 1.6), bootMat);
        toe.position.set(side * 2.4, 1.1, 2.9);
        grp.add(toe);
        const wingGeo = new THREE.Shape();
        wingGeo.moveTo(0, 0);
        wingGeo.quadraticCurveTo(4.5, 2.6, 7, 1.2);
        wingGeo.quadraticCurveTo(4, 0.6, 0, -1.2);
        wingGeo.closePath();
        const wing = new THREE.Mesh(new THREE.ShapeGeometry(wingGeo), wingMat);
        wing.position.set(side * 3.4, 2.8, -1.6);
        wing.rotation.y = side * 0.9;
        grp.add(wing);
      }
    } else {
      /* 大宝剑：剑身 + 护手 + 柄头，斜插在箱盖上 */
      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.7, 9.5, 0.8), steelMat);
      blade.position.set(0, 5.6, 0);
      grp.add(blade);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.4, 4), steelMat);
      tip.position.y = 11.4;
      grp.add(tip);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.1, 1.3), goldMat);
      guard.position.y = 0.8;
      grp.add(guard);
      const hilt = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.6, 1.1), bootMat);
      hilt.position.y = -1.4;
      grp.add(hilt);
      const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 5), goldMat);
      pommel.position.y = -2.9;
      grp.add(pommel);
      grp.rotation.z = 0.34;
    }
    return grp;
  },

  /* --- 物资箱：小木箱 + 底光 + 箱盖标记 --- */
  syncCrates(now) {
    const seen = new Set();
    for (const c of (Sim.crates || [])) {
      if (c.taken) continue;
      seen.add(c);
      let m = this.crateMeshes.get(c);
      if (!m) {
        const ty = crateTypeOf(c.kind);
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(16, 14, 16),
          new THREE.MeshLambertMaterial({ color: 0x8a6236 })
        );
        box.castShadow = true;
        const glow = new THREE.Mesh(
          new THREE.CircleGeometry(22, 20),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(ty.color), transparent: true, opacity: 0.3 })
        );
        glow.rotation.x = -Math.PI / 2;
        glow.position.y = 0.3;
        const grp = new THREE.Group();
        grp.add(box); grp.add(glow);
        this.scene.add(grp);
        this.crateMeshes.set(c, { grp, box, glow });
        /* 箱盖标记挂在 box 上：跟着箱子一起旋转，立在箱盖顶面 */
        const icon = this.makeCrateIcon(c.kind === 'heal' ? 'heal' : c.kind === 'spd' ? 'spd' : 'dmg');
        icon.position.y = 7.4;
        box.add(icon);
        m = this.crateMeshes.get(c);
      }
      const bob = Math.sin(now / 450 + c.bob) * 2.2;
      m.grp.position.set(c.x, surfaceElevationAt(c.x, c.y) + 9 + bob, c.y);
      m.box.rotation.y = now / 1400;
    }
    for (const [c, m] of this.crateMeshes) {
      if (!seen.has(c)) { this.scene.remove(m.grp); this.crateMeshes.delete(c); }
    }
  },

  /* --- 图腾：柱子 + 顶珠 --- */
  syncTotems() {
    const seen = new Set();
    for (const o of (Sim.totems || [])) {
      if (o.kind === 'wolves') continue;
      seen.add(o);
      let m = this.totemMeshes.get(o);
      if (!m) {
        const grp = new THREE.Group();
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(2.4, 3.2, 20, 6),
          new THREE.MeshLambertMaterial({ color: 0x5a4630 })
        );
        pole.position.y = 10;
        pole.castShadow = true;
        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(4.4, 12, 10),
          new THREE.MeshLambertMaterial({ color: new THREE.Color(o.color || '#00FF98'), emissive: new THREE.Color(o.color || '#00FF98'), emissiveIntensity: 0.7 })
        );
        orb.position.y = 22;
        grp.add(pole); grp.add(orb);
        this.scene.add(grp);
        this.totemMeshes.set(o, { grp, orb });
        m = this.totemMeshes.get(o);
      }
      m.grp.position.set(o.x, surfaceElevationAt(o.x, o.y), o.y);
    }
    for (const [o, m] of this.totemMeshes) {
      if (!seen.has(o)) { this.scene.remove(m.grp); this.totemMeshes.delete(o); }
    }
  },
};

window.V3 = V3;
export { V3 };
