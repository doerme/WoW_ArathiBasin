/* ==========================================================
   3D 渲染层：three.js 场景 + pixelfx 像素特效（billboard 纹理）
   ----------------------------------------------------------
   渲染器消费当前对局状态，地图由对应战场挂载：
     · 地形：从 2D 画布时代的高度场生成起伏地形 mesh
     · 单位：职业色圆盘 + 阵营环 + 血条 sprite，同 draw.js 的视觉语言
     · 特效：pixelfx 渲染到离屏 canvas → CanvasTexture → Sprite
   ========================================================== */

import * as THREE from '../lib/three/three.module.min.js';
import { OrbitControls } from '../lib/three/addons/controls/OrbitControls.js';
import { BattleCamera } from './battle-camera.js';
import { UnitFigures } from './unit-figures.js';
import { assignEquipment } from './visual-config.js';
import { CastHud } from './cast-hud.js';
import { createPixelAnimation, pixelWorldScale } from './pixel-animation.js';
import { pixelEffectFor, projectileColors, spellSchool } from './combat-fx.js';

function disposeObjects(root, retainedGeometry) {
  const resources = new Set();
  root.traverse(object => {
    if (object.geometry && !object.isSprite && object.geometry !== retainedGeometry) resources.add(object.geometry);
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      resources.add(material);
      if (material.map) resources.add(material.map);
    }
  });
  for (const resource of resources) resource.dispose();
}

const MAX_PIXEL_EFFECTS = 40;
const PROJECTILE_UP = new THREE.Vector3(0, 1, 0);
/* 去向虚线配色：命令类型着色，玩家一眼分得出「突击 / 防守 / 偷点」 */
const ORDER_COLORS = {
  assault: 0xe0664a, defend: 0x6fa8dc, steal: 0xc9a6ff,
  support: 0x8fd2b0, regroup: 0xd8c27a, retreat: 0xb9b0a0,
};

function fitDistance(camera, target, direction, samples, near, far, margin) {
  const probe = camera.clone();
  const projection = new THREE.Vector3();
  for (let i = 0; i < 13; i++) {
    const distance = (near + far) / 2;
    probe.position.copy(target).addScaledVector(direction, distance);
    probe.lookAt(target);
    probe.updateMatrixWorld(true);
    const fits = samples.every(point => {
      projection.copy(point).project(probe);
      return Math.abs(projection.x) <= 1 - margin &&
        Math.abs(projection.y) <= 1 - margin && Math.abs(projection.z) <= 1;
    });
    if (fits) far = distance;
    else near = distance;
  }
  return far;
}

var V3 = {

  /* ================= 生命周期 ================= */

  init(container, directionPad) {
    this.container = container;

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
    this.camera = new THREE.PerspectiveCamera(46, 4 / 3, 10);
    this.camera.position.set(760, 900, 1520);
    this.camera.lookAt(760, 0, 570);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(760, 0, 570);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;   // 别钻到地下
    this.controls.minDistance = 300;
    this.controls.screenSpacePanning = false;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.battleCamera = new BattleCamera(this.camera, this.controls, container, directionPad);
    this.followRing = new THREE.Mesh(
      new THREE.RingGeometry(12, 14.4, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe09a, depthWrite: false }),
    );
    this.followRing.visible = false;
    this.scene.add(this.followRing);

    /* 光照：暖阳 + 冷天光，影子朝东南，同 2D 的「左上亮」 */
    const sun = new THREE.DirectionalLight(0xfff2cc, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    this.sun = sun;
    this.setField(FIELD);
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0x9db8d8, 0x2a3320, 0.85));

    /* 单位批次与通用特效容器 */
    this.figures = new UnitFigures(this.scene, SQUAD_SIZE * 2, { equipmentFor: unit => this.outfits?.get(unit) });
    this.fxSprites = [];              // pixelfx 活动 sprite
    this.fxSeed = 0;
    this.spellLinks = [];
    this.projectiles = new Map();
    this.projectileGeometry = new THREE.OctahedronGeometry(1);
    this.resetDynamic();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  },

  resetDynamic() {
    if (this.dynamicRoot) {
      while (this.fxSprites.length) this.removePixelFx(this.fxSprites.length - 1);
      disposeObjects(this.dynamicRoot, this.projectileGeometry);
      this.dynamicRoot.removeFromParent();
      this.figures.sync([], 0, () => 0);
      this.castHud.reset();
    }
    this.dynamicRoot = new THREE.Group();
    this.scene.add(this.dynamicRoot);
    this.crateMeshes = new Map();
    this.totemMeshes = new Map();
    this.petMeshes = new Map();
    this.projectiles.clear();
    this.zoneMeshes = new Map();
    this.spellLinks.length = 0;
    this.starfalls = [];
    this.starRipples = [];
    this.gusts = [];
    this.charges = [];
    this.wingsFx = [];
    this.breaths = [];                // 蓄力吐息：60° 锥形洪流（恩护/湮灭）
    this.orderLines = new Map();      // 我方去向虚线：unitId → { line, geo, mat }
    this.orderLineMode = 1;           // 0 关 / 1 仅赶路（默认）/ 2 全部（H 键切换）
  },

  showBattle(mode, sim) {
    if (this.sim === sim) return;
    const changed = this.mode !== mode;
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing();
    this.sim = sim;
    this.outfits = assignEquipment(sim.units);
    this.resetDynamic();
    if (changed) {
      this.map?.unmount?.();
      if (this.mapRoot) {
        disposeObjects(this.mapRoot);
        this.mapRoot.removeFromParent();
      }
      this.mode = mode;
      this.setField(sim.field);
      this.mapRoot = new THREE.Group();
      this.mapRoot.name = mode.id + '-map';
      this.scene.add(this.mapRoot);
      this.map = mode.mountScene(this, this.mapRoot);
      this.updateOverviewZoomLimit();
      this.scene.background.set(mode.background);
      this.scene.fog.color.copy(this.scene.background);
    }
    this.map.reset?.(sim);
    if (changed) this.resetCamera();
  },

  setField({ w, h }) {
    this.W = w;
    this.H = h;
    const scale = Math.max(w / FIELD.w, h / FIELD.h);
    this.fieldZoomLimit = 5400 * scale;
    this.controls.maxDistance = this.fieldZoomLimit;
    this.camera.far = 7500 * scale;
    this.camera.updateProjectionMatrix();

    this.sun.position.set(-500 * scale, 900 * scale, -300 * scale);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -1100 * scale;
    shadow.right = shadow.top = 1100 * scale;
    shadow.far = 3000 * scale;
    shadow.updateProjectionMatrix();
  },

  overviewTarget() {
    return this.map?.overviewCenter ?? new THREE.Vector3(
      this.W / 2, this.sim?.groundAt(this.W / 2, this.H / 2) ?? 0, this.H / 2,
    );
  },

  overviewOffset() {
    return new THREE.Vector3(...(this.mode?.overviewOffset || [0, 900, this.H / 2 + 380]));
  },

  updateOverviewZoomLimit() {
    const factor = this.mode?.overviewZoomLimit;
    const samples = this.map?.overviewBounds;
    if (!factor || !samples?.length) return;

    // Fit the full map independently of the current camera and the old viewport's limit.
    const distance = fitDistance(this.camera, this.overviewTarget(), this.overviewOffset().normalize(),
      samples, this.controls.minDistance, this.fieldZoomLimit, 0.05);
    this.controls.maxDistance = distance * factor;
  },

  resetCamera() {
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing();
    this.battleCamera.fitOnResize = true;
    this.battleCamera.setView(() => {
      this.cameraBounds = null;
      const target = this.controls.target;
      target.copy(this.overviewTarget());
      this.camera.position.copy(target).add(this.overviewOffset());
      this.fitCamera();
    });
  },

  focusBounds(bounds) {
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing();
    this.battleCamera.fitOnResize = true;
    this.battleCamera.setView(() => {
      this.cameraBounds = bounds;
      const center = new THREE.Box3().setFromPoints(bounds).getCenter(new THREE.Vector3());
      this.controls.target.copy(center);
      const [dx, dy, dz] = this.mode?.focusOffset || [0, 360, 350];
      this.camera.position.set(center.x + dx, center.y + dy, center.z + dz);
      this.fitCamera();
    });
  },

  focusPoint(x, z, elevation) {
    if (!this.sim || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.map?.clearCutaway?.();
    const y = Number.isFinite(elevation) ? elevation : this.sim.groundAt(x, z);
    const scale = this.map?.focusScale ?? 1;
    const bounds = [-82, 82].flatMap(dx => [-74, 74].map(dz =>
      new THREE.Vector3(x + dx * scale, y, z + dz * scale)));
    bounds.push(new THREE.Vector3(x, y + 68 * scale, z));
    this.focusBounds(bounds);
  },

  overview() {
    this.map?.clearCutaway?.();
    this.resetCamera();
  },

  get followedUnitId() { return this.battleCamera?.followedUnitId ?? null; },

  followUnit(unitId) {
    if (!this.battleCamera || window.FXDEMO) return;
    if (unitId === null || unitId === this.followedUnitId) {
      this.battleCamera.stopFollowing();
      return;
    }
    const unit = this.sim?.unitById(unitId);
    if (!unit) return;
    this.map?.clearCutaway?.();
    this.battleCamera.follow(unit, this.sim);
  },

  canSee(entity) { return this.map?.visible?.(entity) ?? true; },

  resize() {
    const box = this.container.getBoundingClientRect();
    const w = Math.max(1, box.width), h = Math.max(1, box.height);
    this.renderer.setSize(w, h, false);
    this.castHud.resize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateOverviewZoomLimit();
    if (this.battleCamera.fitOnResize) this.battleCamera.setView(() => this.fitCamera());
  },

  /* 自动取景沿当前视线后退，确保地图提供的取景点全部落在画框内。 */
  fitCamera(margin = 0.05) {
    if (!this.controls || !this.sim) return;
    const target = this.controls.target;
    const dir = this.camera.position.clone().sub(target);
    if (dir.lengthSq() < 1) dir.set(0, 0.62, 0.78);
    dir.normalize();

    const samples = this.cameraBounds || this.map?.overviewBounds || [
      ...[0, this.W].flatMap(x => [0, this.H].map(z => new THREE.Vector3(x, this.sim.groundAt(x, z), z))),
      ...(this.map?.bounds || []),
    ];

    const distance = fitDistance(this.camera, target, dir, samples,
      this.controls.minDistance, this.controls.maxDistance, margin);
    this.camera.position.copy(target).addScaledVector(dir, distance);
  },

  /* ================= pixelfx 特效 ================= */

  spawnPixelFx(event) {
    if (!this.canSee(event)) return;
    const definition = pixelEffectFor(event);
    if (!definition || !Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
    if (this.fxSprites.length >= MAX_PIXEL_EFFECTS) this.removePixelFx(0);
    const animation = createPixelAnimation(definition, { flip: Boolean(event.flip), seed: ++this.fxSeed });
    const { canvas, origin: [ox, oy] } = animation;
    const { width: w, height: h } = canvas;
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;

    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, fog: false,
    }));
    const scale = pixelWorldScale(definition, event);
    sprite.scale.set(w * scale, h * scale, 1);
    sprite.center.set(ox / w, 1 - oy / h);
    const z = event.worldY ?? event.y;
    const lift = event.kind === 'hit' ? 10 : event.kind === 'splash' ? 2 : 7;
    sprite.position.set(event.x, this.sim.elevationAt(event.x, z, event) + lift, z);
    sprite.renderOrder = 20;
    this.dynamicRoot.add(sprite);

    this.fxSprites.push({ animation, tex, sprite, event });
  },

  removePixelFx(index) {
    const [effect] = this.fxSprites.splice(index, 1);
    this.dynamicRoot.remove(effect.sprite);
    effect.sprite.material.dispose();
    effect.tex.dispose();
  },

  updatePixelFx(dt) {
    for (let i = this.fxSprites.length - 1; i >= 0; i--) {
      const effect = this.fxSprites[i];
      const { animation } = effect;
      const changed = animation.advance(dt);
      if (animation.done) {
        this.removePixelFx(i);
        continue;
      }
      effect.sprite.visible = this.canSee(effect.event);
      effect.sprite.material.opacity = animation.opacity;
      if (changed) effect.tex.needsUpdate = true;
    }
  },

  spawnSpellLink(event) {
    if (!event.pts || event.pts.length < 2) return;
    const lightning = event.kind === 'chain';
    const school = lightning ? 'lightning' : event.school || 'holy';
    const endpoints = event.pts.map(point => {
      const z = point.worldY ?? point.y;
      return new THREE.Vector3(point.x, this.sim.elevationAt(point.x, z, point) + 14, z);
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
        if (i <= 4) this.spawnPixelFx({ ...event.pts[i], kind: 'hit', fxClass: event.fxClass, fxSkill: event.fxSkill, school, x: to.x, y: to.z });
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
    this.dynamicRoot.add(line);
    this.spellLinks.push({ line, points: event.pts, remaining: lightning ? 0.25 : 0.34 });
  },

  updateSpellLinks(dt) {
    for (let i = this.spellLinks.length - 1; i >= 0; i--) {
      const link = this.spellLinks[i];
      link.remaining -= dt;
      if (link.remaining > 0) {
        link.line.visible = link.points.every(point => this.canSee(point));
        link.line.material.opacity = Math.min(1, link.remaining * 5);
        continue;
      }
      this.dynamicRoot.remove(link.line);
      link.line.geometry.dispose();
      link.line.material.dispose();
      this.spellLinks.splice(i, 1);
    }
  },

  syncProjectiles() {
    const shots = new Set();
    for (const shot of this.sim.shots) {
      if (shot.done || !shot.tgt || shot.tgt.dead || !this.canSee(shot.tgt)) continue;
      shots.add(shot);
      let marker = this.projectiles.get(shot);
      if (!marker) {
        const school = spellSchool(shot);
        const material = new THREE.MeshBasicMaterial({ color: projectileColors[school] ?? projectileColors.physical });
        marker = new THREE.Mesh(this.projectileGeometry, material);
        marker.scale.set(1.7, school === 'physical' ? 6 : 5, 1.7);
        this.dynamicRoot.add(marker);
        this.projectiles.set(shot, marker);
      }
      // 模拟中的弹道 x/y 沿用 2D 坐标；高度由实际出手点和目标脚下高度插值。
      const z = shot.y + 6;
      const traveled = Math.hypot(shot.x - shot.originX, z - shot.originY);
      const left = Math.hypot(shot.tgt.x - shot.x, shot.tgt.y - z);
      const progress = traveled / Math.max(1, traveled + left);
      const targetY = this.sim.elevationAt(shot.tgt.x, shot.tgt.y, shot.tgt) + 12;
      marker.position.set(shot.x, THREE.MathUtils.lerp(shot.originHeight, targetY, progress), z);
      const direction = new THREE.Vector3(shot.tgt.x - shot.x, targetY - marker.position.y, shot.tgt.y - z);
      if (direction.lengthSq() > 0) marker.quaternion.setFromUnitVectors(PROJECTILE_UP, direction.normalize());
    }
    for (const [shot, marker] of this.projectiles) {
      if (shots.has(shot)) continue;
      this.dynamicRoot.remove(marker);
      marker.material.dispose();
      this.projectiles.delete(shot);
    }
  },

  /* ================= 每帧渲染 ================= */

  render(now, dt, sim, mode) {
    if (!this.renderer || !this.figures) return;
    this.showBattle(mode, sim);
    const units = sim.units.filter(unit => this.canSee(unit));
    const totems = sim.totems.filter(totem => this.canSee(totem));
    this.figures.sync(units, sim.t, sim.elevationAt, totems);

    this.map.update?.(sim, now);

    /* 我方去向虚线：命令下发是否落到人头上，看线换没换方向 */
    this.syncOrderLines(now);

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

    const followed = this.battleCamera.update(dt, sim, this.W, this.H);
    this.followRing.visible = Boolean(followed && !followed.dead && this.canSee(followed));
    if (this.followRing.visible) {
      this.followRing.position.set(followed.x, sim.elevationAt(followed.x, followed.y, followed) + 1.5, followed.y);
    }
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.scene.fog.near = Math.max(1600, distance - 250);
    this.scene.fog.far = Math.max(2600, distance + 1500);
    this.renderer.render(this.scene, this.camera);
    const showCastLabels = distance <= (mode.castLabelDistance ?? Infinity);
    if (showCastLabels) this.castHud.render(sim, this.camera, now, sim.elevationAt, entity => this.canSee(entity));
    else if (this.castLabelsVisible) this.castHud.reset();
    this.castLabelsVisible = showCastLabels;
  },

  // 一条模拟事件只派发一次，范围、弹射和治疗各走自己的表现。
  dispatchFx() {
    for (const event of this.sim.fx) {
      if (event._v3) continue;
      event._v3 = true;
      if (!(event.pts ? event.pts.every(point => this.canSee(point)) : this.canSee(event))) continue;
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
    cone.position.set(event.x, this.sim.elevationAt(event.x, event.y) + 5, event.y);
    this.scene.add(cone);
    this.breaths.push({ cone, t0: this.sim.t, dur: 0.6, heal, base: heal ? 0.30 : 0.42 });
  },

  updateBreaths() {
    for (let i = this.breaths.length - 1; i >= 0; i--) {
      const b = this.breaths[i];
      const p = (this.sim.t - b.t0) / b.dur;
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

  syncGroundZones(now) {
    const live = new Set();
    for (const z of this.sim.zones) {
      if (!this.canSee(z)) continue;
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
          beam.position.y = this.sim.elevationAt(z.x, z.y, z) + 55;
          grp.add(beam);
          rec = { grp, disk, rim, beam };
        } else {
          rec = { grp, disk, rim, beam: null };
        }
        this.placeGroundRing(disk, z.x, z.y, z);
        this.placeGroundRing(rim, z.x, z.y, z);
        disk.position.set(0, 0, 0);
        rim.position.set(0, 0, 0);
        grp.renderOrder = 15;
        this.dynamicRoot.add(grp);
        this.zoneMeshes.set(z, rec);
      }
      rec.grp.position.set(z.x, 0, z.y);
      /* 到期前 0.8 秒整体渐隐；光柱轻微呼吸 */
      const fade = Math.min(1, Math.max(0, (z.until - this.sim.t) / 0.8));
      rec.disk.material.opacity = 0.15 * fade;
      rec.rim.material.opacity = 0.55 * fade;
      if (rec.beam) rec.beam.material.opacity = 0.12 * fade * (0.75 + 0.25 * Math.sin(now / 110));
    }
    for (const [z, rec] of this.zoneMeshes) {
      if (!live.has(z)) {
        this.dynamicRoot.remove(rec.grp);
        rec.disk.geometry.dispose(); rec.rim.geometry.dispose();
        rec.disk.material.dispose(); rec.rim.material.dispose();
        if (rec.beam) { rec.beam.geometry.dispose(); rec.beam.material.dispose(); }
        this.zoneMeshes.delete(z);
      }
    }
  },

  /* --- 星辰坠落：平衡德 aura 激活期间，随机星光从天而降 --- */
  syncStarfall() {
    for (const u of this.sim.units) {
      if (u.dead || !this.canSee(u) || u.cls !== 'bdruid' || !u.auraT || this.sim.t >= u.auraT) continue;
      if (this.sim.t < (u._starNext || 0)) continue;
      u._starNext = this.sim.t + 0.16 + Math.random() * 0.12;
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
      this.dynamicRoot.add(star);
      this.starfalls.push({ star, x, z, point: { x, y: z, ...this.sim.mapPosition(u) }, gy: this.sim.elevationAt(x, z, u), t0: this.sim.t, drop: 0.6 + Math.random() * 0.3 });
    }

    for (let i = this.starfalls.length - 1; i >= 0; i--) {
      const s = this.starfalls[i];
      const p = (this.sim.t - s.t0) / s.drop;
      if (!(p >= 0) || p >= 1) {
        /* p<=0 多半是比赛重置，直接收走；p>=1 落地开花 */
        this.dynamicRoot.remove(s.star);
        s.star.geometry.dispose();
        s.star.material.dispose();
        this.starfalls.splice(i, 1);
        if (p >= 1) this.starSplash(s.point);
        continue;
      }
      const e = 0.3 * p + 0.7 * p * p;   // 先慢后快，坠感
      s.star.visible = this.canSee(s.point);
      s.star.position.set(s.x, s.gy + 72 - 70.5 * e, s.z);
      s.star.material.opacity = Math.min(1, p * 5) * 0.95;
    }
  },

  /* --- 星光落地：一圈金色涟漪扩散后消失 --- */
  starSplash(point) {
    const { x, y: z } = point;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.4, 2.6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false })
    );
    this.placeGroundRing(ring, x, z, point);
    ring.position.set(x, 0, z);
    ring.renderOrder = 16;
    this.dynamicRoot.add(ring);
    this.starRipples.push({ ring, point, t0: this.sim.t });
  },

  updateStarRipples() {
    for (let i = this.starRipples.length - 1; i >= 0; i--) {
      const r = this.starRipples[i];
      const p = (this.sim.t - r.t0) / 0.45;
      if (!(p >= 0) || p >= 1) {
        this.dynamicRoot.remove(r.ring);
        r.ring.geometry.dispose();
        r.ring.material.dispose();
        this.starRipples.splice(i, 1);
        continue;
      }
      r.ring.visible = this.canSee(r.point);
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
    const heading = Math.atan2(event.dx, event.dy);
    this.placeGroundRing(disk, event.x, event.y, event, heading);
    this.placeGroundRing(rim, event.x, event.y, event, heading);
    disk.position.set(0, 0, 0);
    rim.position.set(0, 0, 0);
    grp.position.set(event.x, 0, event.y);
    this.dynamicRoot.add(grp);
    this.gusts.push({ grp, point: event, meshes: [disk, rim], x: event.x, z: event.y, t0: this.sim.t, dur: 0.7 });
  },

  updateGusts() {
    for (let i = this.gusts.length - 1; i >= 0; i--) {
      const g = this.gusts[i];
      g.grp.visible = this.canSee(g.point);
      const p = (this.sim.t - g.t0) / g.dur;
      if (!(p >= 0) || p >= 1) {
        for (const m of g.meshes) { m.geometry.dispose(); m.material.dispose(); }
        this.dynamicRoot.remove(g.grp);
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
    const gy = this.sim.elevationAt((event.x + event.x2) / 2, (event.y + event.y2) / 2, event);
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
    this.dynamicRoot.add(trail);
    this.charges.push({ trail, point: event, t0: this.sim.t, dur: 0.45 });
  },

  updateCharges() {
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const c = this.charges[i];
      const p = (this.sim.t - c.t0) / c.dur;
      if (!(p >= 0) || p >= 1) {
        this.dynamicRoot.remove(c.trail);
        c.trail.geometry.dispose();
        c.trail.material.dispose();
        this.charges.splice(i, 1);
        continue;
      }
      c.trail.visible = this.canSee(c.point);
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
    grp.position.set(event.x, this.sim.elevationAt(event.x, event.y, event) + 20, event.y);
    grp.renderOrder = 18;
    this.dynamicRoot.add(grp);
    this.wingsFx.push({ grp, wings, mat, geo, point: event, t0: this.sim.t, dur: event.dur || 1.2 });
  },

  updateWingsFx() {
    for (let i = this.wingsFx.length - 1; i >= 0; i--) {
      const w = this.wingsFx[i];
      const p = (this.sim.t - w.t0) / w.dur;
      if (!(p >= 0) || p >= 1) {
        this.dynamicRoot.remove(w.grp);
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
      w.grp.visible = this.canSee(w.point);
      w.grp.position.y = this.sim.elevationAt(w.grp.position.x, w.grp.position.z, w.point) + 20 + lift;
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
    if (this.sim.lineMode === 0) mode = 0;       // sim 层总开关（headless 也能关）
    const SEG = 14, PTS = (SEG + 2) * 2;
    const alive = new Set();
    if (mode !== 0) {
      for (const u of this.sim.units) {
        if (u.dead || u.side !== 'p') continue;
        const t = this.sim.lineTarget(u);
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
        const since = this.sim.t - t.flashAt;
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
  placeGroundRing(ring, x, z, point, heading = 0) {
    const geometry = ring.geometry;
    geometry.rotateX(-Math.PI / 2);
    if (heading) geometry.rotateY(heading);
    const points = geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      points.setY(i, this.sim.elevationAt(x + points.getX(i), z + points.getZ(i), point) + 0.7);
    }
    ring.position.set(x, 0, z);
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

    this.dynamicRoot.add(grp);
    return { grp, legs, ring, bar, tex, ctx: canvas.getContext('2d'), mats, yaw: 0, lastFill: -1 };
  },

  syncPets(now) {
    const seen = new Set();
    for (const p of (this.sim.pets || [])) {
      seen.add(p);
      let m = this.petMeshes.get(p);
      if (!m) { m = this.makePet(p); this.petMeshes.set(p, m); }
      const gone = p.state === 'dead';
      m.grp.visible = !gone && this.canSee(p);
      if (gone) continue;

      /* 朝向：咬人时盯目标，其余时候跟主人的方向一致。
         p.tgt 存的是单位 id（数字），要回表拿坐标。 */
      const owner = this.sim.unitById(p.owner);
      const target = (p.state === 'attack' && p.tgt) ? this.sim.unitById(p.tgt) : null;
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

      const floor = this.sim.elevationAt(p.x, p.y, p);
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
      if (!seen.has(p)) {
        disposeObjects(m.grp);
        this.dynamicRoot.remove(m.grp);
        this.petMeshes.delete(p);
      }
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
    for (const c of (this.sim.crates || [])) {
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
        this.dynamicRoot.add(grp);
        this.crateMeshes.set(c, { grp, box, glow });
        /* 箱盖标记挂在 box 上：跟着箱子一起旋转，立在箱盖顶面 */
        const icon = this.makeCrateIcon(c.kind === 'heal' ? 'heal' : c.kind === 'spd' ? 'spd' : 'dmg');
        icon.position.y = 7.4;
        box.add(icon);
        m = this.crateMeshes.get(c);
      }
      const bob = Math.sin(now / 450 + c.bob) * 2.2;
      m.grp.position.set(c.x, this.sim.elevationAt(c.x, c.y, c) + 9 + bob, c.y);
      m.box.rotation.y = now / 1400;
    }
    for (const [c, m] of this.crateMeshes) {
      if (seen.has(c)) continue;
      this.dynamicRoot.remove(m.grp);
      m.grp.traverse(child => {
        child.geometry?.dispose();
        child.material?.dispose();
      });
      this.crateMeshes.delete(c);
    }
  },

  /* --- 图腾：柱子 + 顶珠 --- */
  syncTotems() {
    const seen = new Set();
    for (const o of (this.sim.totems || [])) {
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
        this.dynamicRoot.add(grp);
        this.totemMeshes.set(o, { grp, orb });
        m = this.totemMeshes.get(o);
      }
      m.grp.visible = this.canSee(o);
      m.grp.position.set(o.x, this.sim.elevationAt(o.x, o.y, o), o.y);
    }
    for (const [o, m] of this.totemMeshes) {
      if (seen.has(o)) continue;
      this.dynamicRoot.remove(m.grp);
      m.grp.traverse(child => {
        child.geometry?.dispose();
        child.material?.dispose();
      });
      this.totemMeshes.delete(o);
    }
  },
};

window.V3 = V3;
export { V3 };
