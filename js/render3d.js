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
import { BattleMinimap } from './battle-minimap.js';
import { createBattleSky } from './battle-sky.js';
import { CameraOcclusion } from './camera-occlusion.js';
import { UnitFigures } from './unit-figures.js';
import { unitModelHeight } from './unit-forms.js';
import { assignEquipment, skillModelAppearance } from './visual-config.js';
import { animateGatePortal, animatePetModel, companionLunge, createGatePortal, createGhoulModel, createPetModel, createTotemModel, disposeSummonModel } from './summon-models.js';
import { CastHud } from './cast-hud.js';
import { createPixelSprite } from './pixel-animation.js';
import { pixelEffectFor, projectileColors, sceneEffectFor, spellSchool } from './combat-fx.js';
import { BLIZZARD, createBladeArc, createStarsurgeBolt, createStarsurgeSplash, createThrownHammer, FREEZE_ZONE, HOLY_FIRE, HOLY_STORM, HOLY_STORM_DURATION, PENANCE_HAMMER, SceneSpellEffects, TYPHOON_DURATION, WHIRLWIND } from './scene-spell-fx.js';
import { SkillTrails, skillLegVisible, skillPointVisible, skillTrailLeg } from './skill-trails.js';
import { mountBattlefieldServices } from './battlefield-services.js';

/* 特型弹丸 projFx → 外观配置场景键（与 visual-rules.sceneModels / scene-spell-fx.builders 一致） */
const PROJ_SCENE_FX = { hammer: 'model/judge-hammer', blade: 'model/blade-arc', star: 'model/starsurge' };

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
const PIXEL_PAINT_BUDGET_MS = 6;
const PROJECTILE_UP = new THREE.Vector3(0, 1, 0);
const HAMMER_SPIN_AXIS = new THREE.Vector3();    // 审判锤翻滚轴临时量：弹道×竖直=水平横轴
/* 去向虚线配色：命令类型着色，玩家一眼分得出「突击 / 防守 / 偷点」 */
const ORDER_COLORS = {
  assault: 0xe0664a, defend: 0x6fa8dc, steal: 0xc9a6ff,
  support: 0x8fd2b0, regroup: 0xd8c27a, retreat: 0xb9b0a0,
};

function fitView(camera, target, direction, samples, near, far, margin, bottomInset = 0) {
  const probe = camera.clone();
  const projection = new THREE.Vector3();
  const fittedTarget = target.clone();
  // Pan along the ground to leave room below the overview for its controls.
  const shift = direction.clone().setY(0).normalize()
    .multiplyScalar(bottomInset * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2));
  const limit = 1 - margin;
  const bottom = -limit + 2 * bottomInset;
  for (let i = 0; i < 13; i++) {
    const distance = (near + far) / 2;
    fittedTarget.copy(target).addScaledVector(shift, distance);
    probe.position.copy(fittedTarget).addScaledVector(direction, distance);
    probe.lookAt(fittedTarget);
    probe.updateMatrixWorld(true);
    const fits = samples.every(point => {
      projection.copy(point).project(probe);
      return Math.abs(projection.x) <= limit && projection.y >= bottom && projection.y <= limit
        && Math.abs(projection.z) <= 1;
    });
    if (fits) far = distance;
    else near = distance;
  }
  return { distance: far, target: fittedTarget.copy(target).addScaledVector(shift, far) };
}

function formationBounds(sim, units) {
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const unit of units) {
    if (!unit || unit.side !== 'p' || unit.dead || unit.npc) continue;
    const { x, y: z } = unit;
    const floor = sim.elevationAt(x, z, unit);
    const top = floor + unitModelHeight(unit, sim.t) + 12;
    box.expandByPoint(point.set(x - 16, floor, z - 16));
    box.expandByPoint(point.set(x + 16, top, z + 16));
  }
  if (box.isEmpty()) return null;
  const { min, max } = box;
  return [min.x, max.x].flatMap(x => [min.y, max.y].flatMap(y => [min.z, max.z].map(z => new THREE.Vector3(x, y, z))));
}

var V3 = {

  /* ================= 生命周期 ================= */

  init(container, directionPad, minimapCanvas) {
    this.container = container;
    this.battleWrap = container.closest('.wrap');

    /* 渲染器：抗锯齿开，像素比封顶 2（4K 屏不爆帧） */
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.castHud = new CastHud(container);
    this.feedback = container.querySelector('#character-feedback');
    this.feedbackText = this.feedback.querySelector('#character-feedback-text');
    this.castTime = this.feedback.querySelector('#character-cast-time');
    this.castProgress = this.feedback.querySelector('#character-cast-progress');
    this.hudProjection = new THREE.Vector3();

    this.scene = new THREE.Scene();
    this.sky = createBattleSky();
    this.scene.background = this.sky.material.uniforms.horizonColor.value;
    this.scene.fog = new THREE.Fog(this.scene.background, 1600, 2600);
    this.scene.add(this.sky);

    /* 自由镜头与角色跟随共用轨道控制，背后视角使用独立镜头。 */
    this.camera = new THREE.PerspectiveCamera(46, 4 / 3, 10);
    this.camera.position.set(760, 900, 1520);
    this.camera.lookAt(760, 0, 570);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(760, 0, 570);
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;   // 别钻到地下
    this.controls.minDistance = 300;
    this.controls.screenSpacePanning = false;
    this.battleCamera = new BattleCamera(this.camera, this.controls, container, directionPad);
    if (minimapCanvas) {
      this.minimap = new BattleMinimap(minimapCanvas,
        () => !this.isChaseView && this.battleCamera.inputAvailable(),
        (x, z) => this.centerTacticalView(x, z));
    }
    this.followRing = new THREE.Mesh(
      new THREE.RingGeometry(12, 14.4, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe09a, depthWrite: false }),
    );
    // 让地形先写入深度，选中环随后绘制并保留墙体遮挡。
    this.followRing.renderOrder = 1;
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
    this.projectileCasts = new Map();   // 外观配置换装后的弹丸：交给场景特效层跟飞
    this.projectileGeometry = new THREE.OctahedronGeometry(1);
    this.chaseClip = new THREE.Matrix4();
    this.chaseFrustum = new THREE.Frustum();
    this.resetDynamic();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  },

  resetDynamic() {
    if (this.dynamicRoot) {
      while (this.fxSprites.length) this.removePixelFx(this.fxSprites.length - 1);
      this.sceneSpells.clear();
      this.skillTrails.clear();
      disposeObjects(this.dynamicRoot, this.projectileGeometry);
      this.dynamicRoot.removeFromParent();
      this.figures.sync([], 0, () => 0);
      this.castHud.reset();
    }
    this.dynamicRoot = new THREE.Group();
    this.scene.add(this.dynamicRoot);
    this.nextPixelFx = null;
    this.skillTrails = new SkillTrails(this.dynamicRoot, this.projectileGeometry);
    this.chaseViewer = null;
    this.seenProjectiles = new WeakSet();
    this.sceneSpells = new SceneSpellEffects(this.dynamicRoot,
      (x, y, point) => this.sim.elevationAt(x, y, point), point => this.canSee(point));
    this.sceneCasts = [];
    this.crateMeshes = new Map();
    this.gateMeshes = new Map();      // 恶魔之门：gate 对象 → { aGrp, bGrp, anim... }
    this.totemMeshes = new Map();
    this.petMeshes = new Map();
    this.projectiles.clear();
    this.spellLinks.length = 0;
    this.charges = [];
    this.wingsFx = [];
    this.breaths = [];                // 蓄力吐息：60° 锥形洪流（恩护/湮灭）
    this.grips = [];                  // 缚魂之爪/死亡之握：暗影锁链甩出→钩住→回拽
    this.bladeSplashes = [];          // 光明利刃溅射光刃：主目标→副目标小弧光弹射
    this.starSplashes = [];           // 星涌术命中溅射：小星星四散抛洒
    this.penanceBooms = [];           // 神罚天降引爆：巨锤砸落→冲击波→圣光碎片
    this.orderLines = new Map();      // 我方去向虚线：unitId → { line, geo, mat }
    this.orderLineMode = 1;           // 0 关 / 1 仅赶路（默认）/ 2 全部（H 键切换）
  },

  showBattle(mode, sim) {
    if (this.sim === sim) return;
    const changed = this.mode !== mode;
    this.minimap?.cancelDrag();
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing();
    this.battleCamera.resetOcclusion();
    this.sim = sim;
    this.outfits = assignEquipment(sim.units);
    this.resetDynamic();
    if (changed) {
      this.map?.unmount?.();
      this.cameraOcclusion = null;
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
      this.updateServices = mountBattlefieldServices(this.mapRoot, mode.services || [], sim);
      this.updateOverviewZoomLimit();
    }
    this.map.reset?.(sim);
    this.showStartingView();
  },

  positionStageLabel(label, x, height, z, camera) {
    const projected = this.hudProjection.set(x, height, z).project(camera);
    const visible = Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && Math.abs(projected.z) < 1;
    label.hidden = !visible;
    if (visible) {
      label.style.left = ((projected.x + 1) * 50) + '%';
      label.style.top = ((1 - projected.y) * 50) + '%';
    }
  },

  updateCharacterFeedback(control, pose, camera) {
    const unit = control?.unit;
    const { t, mountCastTime } = this.sim;
    const casting = Boolean(unit?.castKind && unit.castDur > 0);
    const mounting = unit?.mountCastUntil > t;
    const hasProgress = casting || mounting;
    const outOfRange = control?.message === CONTROL_RANGE_MESSAGE && t < control.rangeWarningUntil;
    if (!pose || (!hasProgress && !outOfRange)) {
      if (!this.feedback.hidden) {
        this.feedback.hidden = true;
        this.feedbackText.textContent = '';
      }
      return;
    }
    this.positionStageLabel(this.feedback, pose.x, pose.top + 6, pose.z, camera);
    if (this.feedback.hidden) return;

    const kind = hasProgress ? 'cast' : 'range';
    if (this.feedback.dataset.kind !== kind) {
      this.feedback.dataset.kind = kind;
      this.castTime.hidden = this.castProgress.hidden = !hasProgress;
    }
    const text = casting ? unit.castName : mounting ? '召唤坐骑' : CONTROL_RANGE_MESSAGE;
    if (this.feedbackText.textContent !== text) this.feedbackText.textContent = text;
    if (hasProgress) {
      const until = casting ? unit.castT : unit.mountCastUntil;
      const duration = casting ? unit.castDur : mountCastTime;
      const remaining = Math.max(0, until - t);
      const time = remaining.toFixed(1) + ' 秒';
      if (this.castTime.textContent !== time) this.castTime.textContent = time;
      this.castProgress.value = 1 - remaining / duration;
    }
  },

  setField({ w, h }) {
    this.W = w;
    this.H = h;
    const scale = Math.max(w / FIELD.w, h / FIELD.h);
    this.fieldZoomLimit = 5400 * scale;
    this.controls.maxDistance = this.fieldZoomLimit;
    this.camera.far = 7500 * scale;
    this.camera.updateProjectionMatrix();
    const chaseCamera = this.battleCamera.chaseCamera;
    chaseCamera.far = this.camera.far;
    chaseCamera.updateProjectionMatrix();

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

  overviewBottomInset() {
    if (!(this.map?.overviewScale > 1) || this.container.clientWidth > 500) return 0;
    const frame = this.container.getBoundingClientRect();
    // Reserve room for the bottom dock when the viewport is narrow.
    const dock = this.battleWrap.querySelector('.battle-dock').getBoundingClientRect();
    if (!dock.height) return 0;
    return THREE.MathUtils.clamp((frame.bottom - dock.top + 6) / Math.max(1, frame.height), 0, 0.6);
  },

  updateOverviewZoomLimit() {
    const factor = this.mode?.overviewZoomLimit;
    const samples = this.map?.overviewBounds;
    if (!factor || !samples?.length) return;

    // Fit the full map independently of the current camera and the old viewport's limit.
    const { distance } = fitView(this.camera, this.overviewTarget(), this.overviewOffset().normalize(),
      samples, this.controls.minDistance, this.fieldZoomLimit, 0.05, this.overviewBottomInset());
    this.controls.maxDistance = distance * factor;
  },

  resetCamera() {
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing();
    this.battleCamera.setTacticalView(false);
    this.updateOverviewZoomLimit();
    this.battleCamera.fitOnResize = true;
    this.battleCamera.setView(() => {
      this.cameraBounds = null;
      const target = this.controls.target;
      target.copy(this.overviewTarget());
      this.camera.position.copy(target).add(this.overviewOffset());
      this.fitCamera();
    });
  },

  showStartingView() {
    if (!this.sim) return;
    const point = this.sim.spawnPoint({ side: 'p', dead: false });
    const exit = this.mode?.startingExit;
    this.startingYaw = exit ? Math.atan2(exit.x - point.x, exit.y - point.y) : Math.PI;
    this.centerTacticalView(point.x, point.y, {
      elevation: this.sim.elevationAt(point.x, point.y, point) + 12,
      startingView: true,
      startingYaw: this.startingYaw,
      startingPitch: this.mode?.startingPitch,
      startingRotationSteps: this.mode?.startingRotationSteps,
    });
  },

  centerTacticalView(x, z, options) {
    this.map?.clearCutaway?.();
    this.cameraBounds = null;
    this.battleCamera.centerOn(this.sim, x, z, options);
  },

  focusBounds(bounds, offset = this.mode?.focusOffset || [0, 360, 350], viewMode = 'free') {
    this.battleCamera.clearInput();
    this.battleCamera.stopFollowing(viewMode);
    if (viewMode === 'free') this.battleCamera.setTacticalView(false);
    this.battleCamera.fitOnResize = true;
    this.battleCamera.setView(() => {
      this.cameraBounds = bounds;
      const center = new THREE.Box3().setFromPoints(bounds).getCenter(new THREE.Vector3());
      this.controls.target.copy(center);
      const [dx, dy, dz] = offset;
      this.camera.position.set(center.x + dx, center.y + dy, center.z + dz);
      this.fitCamera();
    });
  },

  focusFriendlyFormation() {
    const { sim, startingYaw } = this;
    const bounds = formationBounds(sim, sim.units);
    if (bounds) this.focusBounds(bounds, [-Math.sin(startingYaw) * 260, 380, -Math.cos(startingYaw) * 260]);
  },

  trackFriendlyFormation(unitIds, dt) {
    const { sim, battleCamera } = this;
    if (!battleCamera.fitOnResize || !this.cameraBounds) return;
    const units = unitIds?.map(id => sim.unitById(id)) ?? sim.units;
    const bounds = formationBounds(sim, units);
    if (!bounds) return;
    this.cameraBounds = bounds;
    const center = bounds[0].clone().lerp(bounds.at(-1), 0.5);
    const target = this.controls.target;
    const previous = target.clone();
    target.lerp(center, 1 - Math.exp(-6 * dt));
    this.camera.position.x += target.x - previous.x;
    this.camera.position.z += target.z - previous.z;
    this.camera.lookAt(target);
    battleCamera.rememberPose();
  },

  focusPoint(x, z, elevation, range = 1, viewMode = 'free') {
    if (!this.sim || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.map?.clearCutaway?.();
    const y = Number.isFinite(elevation) ? elevation : this.sim.groundAt(x, z);
    const scale = (this.map?.focusScale ?? 1) * (Number.isFinite(range) && range > 0 ? range : 1);
    const bounds = [-82, 82].flatMap(dx => [-74, 74].map(dz =>
      new THREE.Vector3(x + dx * scale, y, z + dz * scale)));
    bounds.push(new THREE.Vector3(x, y + 68 * scale, z));
    this.focusBounds(bounds, undefined, viewMode);
  },

  focusBuilding(id, view) { return this.map?.focusBuilding?.(id, view) ?? false; },

  focusArea(id) { return this.map?.focusArea?.(id) ?? false; },

  overview() {
    this.map?.clearCutaway?.();
    this.resetCamera();
  },

  get followedUnitId() { return this.battleCamera?.followedUnitId ?? null; },

  get isChaseView() { return this.battleCamera?.isChaseView ?? false; },

  followUnit(unitId) {
    if (!this.battleCamera || window.FXDEMO) return;
    if (unitId === null || unitId === this.followedUnitId) {
      this.battleCamera.stopFollowing();
      return;
    }
    const unit = this.sim?.unitById(unitId);
    if (!unit) return;
    this.map?.clearCutaway?.();
    this.battleCamera.follow(unit, this.sim, unit.dead ? 'third-person' : 'chase');
  },

  toggleChaseView() {
    if (!this.sim || window.FXDEMO) return;
    this.battleCamera.toggleChaseView(this.sim);
  },

  canSee(entity) { return this.map?.visible?.(entity) ?? true; },

  resize() {
    const box = this.container.getBoundingClientRect();
    const w = Math.max(1, box.width), h = Math.max(1, box.height);
    this.renderer.setSize(w, h, false);
    this.castHud.resize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const chaseCamera = this.battleCamera.chaseCamera;
    chaseCamera.aspect = this.camera.aspect;
    chaseCamera.updateProjectionMatrix();
    this.updateOverviewZoomLimit();
    if (this.battleCamera.fitOnResize) this.battleCamera.setView(() => this.fitCamera());
  },

  /* 自动取景沿当前视线后退，确保地图提供的取景点全部落在画框内。 */
  fitCamera(margin = 0.05, center = this.controls?.target, blend = 1) {
    if (!this.controls || !this.sim) return;
    const target = this.controls.target;
    const dir = this.camera.position.clone().sub(target);
    if (dir.lengthSq() < 1) dir.set(0, 0.62, 0.78);
    dir.normalize();

    const samples = this.cameraBounds || this.map?.overviewBounds || [
      ...[0, this.W].flatMap(x => [0, this.H].map(z => new THREE.Vector3(x, this.sim.groundAt(x, z), z))),
      ...(this.map?.bounds || []),
    ];

    const overview = !this.cameraBounds && this.map?.overviewScale > 1;
    const fit = fitView(this.camera, overview ? this.overviewTarget() : center, dir, samples,
      this.controls.minDistance, this.controls.maxDistance, margin, overview ? this.overviewBottomInset() : 0);
    const distance = THREE.MathUtils.lerp(this.camera.position.distanceTo(target), fit.distance, blend);
    target.lerp(fit.target, blend);
    this.camera.position.copy(target).addScaledVector(dir, distance);
  },

  /* ================= pixelfx 特效 ================= */

  spawnPixelFx(event) {
    if (!this.canSee(event)) return;
    const definition = pixelEffectFor(event);
    if (!definition || !Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
    if (this.fxSprites.length >= MAX_PIXEL_EFFECTS) this.removePixelFx(0);
    const effect = createPixelSprite(definition, event, ++this.fxSeed);
    const z = event.worldY ?? event.y;
    const lift = event.kind === 'hit' ? 10 : event.kind === 'splash' ? 2 : 7;
    effect.sprite.position.set(event.x, this.sim.elevationAt(event.x, z, event) + lift, z);
    this.dynamicRoot.add(effect.sprite);
    this.fxSprites.push({ ...effect, event });
  },

  removePixelFx(index) {
    const [effect] = this.fxSprites.splice(index, 1);
    this.dynamicRoot.remove(effect.sprite);
    effect.sprite.material.dispose();
    effect.texture.dispose();
  },

  updatePixelFx(dt) {
    if (!this.fxSprites.length) return;
    const sprites = this.fxSprites;
    const start = Math.max(0, sprites.indexOf(this.nextPixelFx));
    const inPaintOrder = [...sprites.slice(start), ...sprites.slice(0, start)];
    const deadline = performance.now() + PIXEL_PAINT_BUDGET_MS;
    this.nextPixelFx = null;
    for (const effect of inPaintOrder) {
      const { animation } = effect;
      const visible = this.canSee(effect.event);
      const paint = visible && performance.now() < deadline;
      const changed = animation.advance(dt, paint);
      if (animation.done) {
        this.removePixelFx(sprites.indexOf(effect));
        continue;
      }
      // 每帧继续推进动画，用下一帧的绘制预算先处理本帧延后的可见特效。
      if (visible && !paint) this.nextPixelFx ??= effect;
      effect.sprite.visible = visible;
      effect.sprite.material.opacity = animation.opacity;
      if (changed) effect.texture.needsUpdate = true;
    }
  },

  spawnSpellLink(event, visibleLeg) {
    if (!event.pts || event.pts.length < 2) return;
    const lightning = event.kind === 'chain';
    const school = lightning ? 'lightning' : event.school || 'holy';
    const travel = event.travelPoints;
    const track = Boolean(visibleLeg && travel);
    const endpoints = (track ? travel : event.pts).map(point => {
      if (track) return new THREE.Vector3(point.x, point.height + 2, point.y);
      const z = point.worldY ?? point.y;
      return new THREE.Vector3(point.x, this.sim.elevationAt(point.x, z, point) + 14, z);
    });
    const points = [];
    const legs = [];
    const shown = [];
    for (let i = 1; i < endpoints.length; i++) {
      const from = endpoints[i - 1], to = endpoints[i];
      const path = [from];
      if (lightning && from.distanceToSquared(to) >= 16) {
        const tangent = new THREE.Vector3().subVectors(to, from);
        const sideways = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
        for (let j = 1; j < 5; j++) {
          const bend = new THREE.Vector3().lerpVectors(from, to, j / 5);
          bend.addScaledVector(sideways, j % 2 ? 3.4 : -3.4);
          bend.y += j % 2 ? 4 : -2;
          path.push(bend);
        }
      }
      path.push(to);
      if (travel) {
        const leg = { from: travel[i - 1], to: travel[i], points: path };
        legs.push(leg);
        if (track) {
          if (!visibleLeg(leg)) continue;
          shown.push(leg);
        }
      }
      for (let j = 1; j < path.length; j++) points.push(path[j - 1], path[j]);
      if (lightning && i <= 4 && path.length > 2) {
        this.spawnPixelFx({ ...event.pts[i], kind: 'hit', fxClass: event.fxClass, fxSkill: event.fxSkill, school, x: to.x, y: to.z });
      }
    }
    const flightSeen = event.shot && this.seenProjectiles.has(event.shot);
    const duration = track ? this.skillTrails.add(event, spellSchool({ school: event.travelSchool || school }),
      flightSeen ? legs.slice(1) : legs, visibleLeg) : 0;
    if (!points.length) return;
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: projectileColors[school] ?? projectileColors.holy,
      transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const line = new THREE.LineSegments(geometry, material);
    line.renderOrder = 19;
    this.dynamicRoot.add(line);
    this.spellLinks.push({ line, points: event.pts, tracked: track, legs: track ? shown : legs,
      remaining: Math.max(lightning ? 0.25 : 0.34, (duration || 0) + 0.10) });
  },

  updateSpellLinks(dt, visibleLeg) {
    for (let i = this.spellLinks.length - 1; i >= 0; i--) {
      const link = this.spellLinks[i];
      link.remaining -= dt;
      if (link.remaining > 0 && (!link.tracked || visibleLeg)) {
        link.line.visible = visibleLeg && link.legs.length
          ? link.legs.every(visibleLeg)
          : link.points.every(point => this.canSee(point));
        link.line.material.opacity = Math.min(1, link.remaining * 5);
        continue;
      }
      this.dynamicRoot.remove(link.line);
      link.line.geometry.dispose();
      link.line.material.dispose();
      this.spellLinks.splice(i, 1);
    }
  },

  syncProjectiles(chaseUnit) {
    const shots = new Set();
    const canSee = point => this.canSee(point);
    const controlled = this.sim.control?.unit === chaseUnit ? chaseUnit : null;
    for (const shot of this.sim.shots) {
      if (shot.done || !shot.tgt || shot.tgt.dead || !this.canSee(shot.tgt)) continue;
      if (chaseUnit && (!skillPointVisible({ ...shot.origin, x: shot.originX, y: shot.originY }, chaseUnit, this.sim, canSee, shot.source || shot.from)
          || !skillPointVisible(shot.tgt, chaseUnit, this.sim, canSee, shot.tgt))) continue;
      const ownShot = shot.from === controlled && Boolean(shot.skill);
      // 飞行过短时，沿用命中轨迹补播，让贴身施放也能看见弹道。
      if (ownShot && Math.hypot(shot.tgt.x - shot.originX, shot.tgt.y - shot.originY) < shot.sp * 0.08) continue;
      shots.add(shot);
      const school = spellSchool(shot);
      /* 外观配置：特型弹丸被用户换过素材时，改由场景特效层跟飞（builders 适配器） */
      const projFx = shot.skill?.projFx;
      if (projFx && shot.from && shot.skill.visualId) {
        const projEffect = sceneEffectFor({ fxClass: shot.from.cls, fxSkill: shot.skill.visualId,
          fxScene: PROJ_SCENE_FX[projFx] });
        if (projEffect && !projEffect.original) {
          shot._fxDir = new THREE.Vector3(shot.tgt.x - shot.x, 0, shot.tgt.y - shot.y).normalize();
          this.projectileCasts.set(shot, { effect: projEffect });
          continue;
        }
      }
      let marker = this.projectiles.get(shot);
      if (!marker) {
        if (shot.skill?.projFx === 'hammer') {
          /* 审判：中号金色圣锤本体代替通用弹丸 */
          marker = createThrownHammer();
        } else if (shot.skill?.projFx === 'blade') {
          /* 光明利刃：横斩弧光代替通用弹丸 */
          marker = createBladeArc();
        } else if (shot.skill?.projFx === 'star') {
          /* 星涌术：冷荧光星星+尾焰代替通用弹丸 */
          marker = createStarsurgeBolt();
        } else {
          const material = new THREE.MeshBasicMaterial({ color: projectileColors[school] ?? projectileColors.physical });
          marker = new THREE.Mesh(this.projectileGeometry, material);
        }
        marker.name = 'combat-projectile';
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
      if (!chaseUnit || this.chaseFrustum.containsPoint(marker.position)) this.seenProjectiles.add(shot);
      direction.normalize();
      const proj = marker.userData?.proj;
      if (proj) {
        /* 特型弹丸（审判锤/光明利刃弧光）：+Y 对齐弹道，不吃通用弹丸的拖尾拉伸
           （scale 会把造型拉长变形） */
        if (direction.lengthSq() > 0) marker.quaternion.setFromUnitVectors(PROJECTILE_UP, direction);
        if (proj === 'hammer') {
          /* 审判投掷锤：绕「弹道×竖直」的世界系水平横轴竖面翻滚 ~2.2 圈/s——
             翻滚面垂直于地面，支点=整体长度中点（构建器已配平） */
          HAMMER_SPIN_AXIS.crossVectors(direction, PROJECTILE_UP);
          if (HAMMER_SPIN_AXIS.lengthSq() > 1e-6) {
            marker.rotateOnWorldAxis(HAMMER_SPIN_AXIS.normalize(), (performance.now() * 0.001 * 14) % (Math.PI * 2));
          }
        }
        /* 光明利刃弧光：新月面保持水平（横斩姿态），开口朝前，不额外自旋 */
        if (proj === 'star') {
          /* 星涌术：整组绕弹道轴自旋（星面+尾焰螺旋转动），~1.6 圈/s */
          marker.rotateY((performance.now() * 0.001 * 10) % (Math.PI * 2));
        }
      } else {
        if (direction.lengthSq() > 0) marker.quaternion.setFromUnitVectors(PROJECTILE_UP, direction);
        const tail = ownShot || shot.source ? Math.min(20, traveled) / 2 : 0;
        const width = ownShot || shot.source ? 2.6 : 1.7;
        marker.position.addScaledVector(direction, -tail);
        marker.scale.set(width, (school === 'physical' ? 6 : 5) + tail, width);
      }
    }
    for (const [shot, marker] of this.projectiles) {
      if (shots.has(shot)) continue;
      this.dynamicRoot.remove(marker);
      if (marker.userData?.proj) {
        /* 特型弹丸是带子件的 Group：逐件释放材质与几何体 */
        marker.traverse(o => { if (o.material) { o.material.dispose(); o.geometry?.dispose?.(); } });
      } else {
        marker.material.dispose();
      }
      this.projectiles.delete(shot);
    }
  },

  /* ================= 每帧渲染 ================= */

  render(now, dt, sim, mode, {
    allowIdleFollow = false, allowOccludedFreeView = false, showCastLabels = true,
    avoidObstacles = Boolean(this.battleWrap?.hasAttribute('data-training')),
  } = {}) {
    if (!this.renderer || !this.figures) return;
    this.showBattle(mode, sim);
    const chaseUnit = this.battleCamera.chaseUnit(sim, () => this.overview());
    if (this.chaseViewer !== chaseUnit) {
      this.skillTrails.clear();
      for (const link of this.spellLinks) if (link.tracked) link.remaining = 0;
      this.seenProjectiles = new WeakSet();
      this.chaseViewer = chaseUnit;
    }
    const control = sim.control?.unit === chaseUnit ? sim.control : null;
    this.map.update?.(sim, now);
    const units = sim.units.filter(unit => this.canSee(unit)
      && (!chaseUnit || unit.side === chaseUnit.side || !unit.stealth || !sim.isHidden(unit, chaseUnit)));
    const jumper = sim.control?.unit;
    const jumpProgress = jumper ? sim.controlJumpProgress(jumper) : null;
    const canSee = point => this.canSee(point);
    const detailView = {
      camera: this.battleCamera.activeCamera,
      viewportHeight: this.renderer.domElement.clientHeight,
      followed: chaseUnit ?? sim.unitById(this.followedUnitId),
      startingYaw: this.startingYaw,
      canSee,
      waterDepthAt: sim.waterDepthAt,
      controlJump: jumpProgress == null ? null : { unit: jumper, progress: jumpProgress, lift: sim.controlJumpHeight(jumper) },
      showChaseModel: chaseUnit ? pose => {
        if (avoidObstacles) this.cameraOcclusion ??= new CameraOcclusion(this.mapRoot);
        this.battleCamera.updateChasePose(pose, control?.pitch, dt, avoidObstacles ? this.cameraOcclusion : undefined);
        return !this.battleCamera.chaseAtEye;
      } : undefined,
    };
    const chasePose = this.figures.sync(units, sim.t, sim.elevationAt, sim.totems, chaseUnit, detailView);
    const unitYaw = unit => this.figures.views.get(unit)?.state.renderedYaw;
    const unitJumpTop = unit => this.figures.views.get(unit)?.state.jumpTop;
    this.map.syncFlags?.(sim, now, { unitYaw, unitJumpTop, chaseUnit, chasePose });
    const overviewScale = this.map.overviewScale ?? 1;
    const followed = this.battleCamera.update(dt, sim, this.W, this.H, overviewScale, {
      now, allowIdleFollow: allowIdleFollow && !sim.control?.unit,
      minimapDragging: this.minimap?.pointer != null, units, canSee,
      unitYaw,
      getOcclusion: () => this.cameraOcclusion ??= new CameraOcclusion(this.mapRoot),
      framedFocus: Boolean(this.cameraBounds && this.battleCamera.fitOnResize),
      allowOccludedFreeView,
      avoidObstacles,
      restoreOverview: () => this.overview(),
    });
    this.updateServices?.(sim, this.battleCamera.activeCamera, canSee, now);
    const visibleLeg = chaseUnit ? leg => skillLegVisible(leg, chaseUnit, sim, canSee) : null;
    if (chaseUnit) {
      const camera = this.battleCamera.activeCamera;
      camera.updateMatrixWorld();
      this.chaseFrustum.setFromProjectionMatrix(this.chaseClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }

    this.syncOrderLines(Boolean(chaseUnit));

    /* --- 物资箱 --- */
    this.syncCrates(now);

    /* --- 恶魔之门 --- */
    this.syncGates(now);

    /* --- 图腾 --- */
    this.syncTotems(now);

    /* --- 兽王猎宠物 --- */
    this.syncPets(now, chaseUnit);

    this.updateCharges();
    this.updateBreaths();
    this.updateGrips();
    this.updateWingsFx();
    this.updatePenanceBooms();
    this.updateBladeSplashes();
    this.updateStarsplashes();
    const visibleTravel = visibleLeg || (({ from, to }) => canSee(from) && canSee(to));
    this.dispatchFx(visibleLeg, visibleTravel);
    this.skillTrails.update(dt, visibleTravel);
    this.syncSceneSpells();
    this.syncProjectiles(chaseUnit);

    /* --- 推进 pixelfx --- */
    this.updatePixelFx(dt);
    this.updateSpellLinks(dt, visibleLeg);

    const ringUnit = chaseUnit ? this.controlTarget : followed;
    this.followRing.visible = Boolean(ringUnit && !ringUnit.dead && this.canSee(ringUnit)
      && (!chaseUnit || sim.targetableForControl(chaseUnit, ringUnit) && sim.canAffect(chaseUnit, ringUnit)));
    if (this.followRing.visible) {
      const { x, y } = ringUnit;
      const floor = sim.elevationAt(x, y, ringUnit);
      this.followRing.position.set(x, floor + 1.5, y);
      this.followRing.material.color.setHex(chaseUnit ? 0xff3d30 : 0xffe09a);
      const slopeX = chaseUnit ? (sim.elevationAt(x + 4, y, ringUnit) - sim.elevationAt(x - 4, y, ringUnit)) / 8 : 0;
      const slopeZ = chaseUnit ? (sim.elevationAt(x, y + 4, ringUnit) - sim.elevationAt(x, y - 4, ringUnit)) / 8 : 0;
      this.followRing.rotation.set(Math.atan(-slopeZ), 0, Math.atan(slopeX));
    }
    const camera = this.battleCamera.activeCamera;
    const target = this.battleCamera.activeTarget;
    const distance = chaseUnit ? 0 : camera.position.distanceTo(target);
    this.scene.fog.near = Math.max(1600, distance - 250 * overviewScale);
    this.scene.fog.far = Math.max(2600, distance + 1500 * overviewScale);
    this.sky.material.uniforms.time.value = now / 1000;
    this.renderer.render(this.scene, camera);
    this.minimap?.render(now, {
      visible: !this.isChaseView && !window.FXDEMO && !this.battleWrap?.hasAttribute('data-training'),
      sim, mode, camera, target, units, canSee,
    });
    this.updateCharacterFeedback(control, chasePose, camera);
    const castLabelsVisible = showCastLabels && !chaseUnit && distance <= (mode.castLabelDistance ?? Infinity);
    if (castLabelsVisible) this.castHud.render(sim, camera, now, sim.elevationAt, entity => this.canSee(entity));
    else if (this.castLabelsVisible) this.castHud.reset();
    this.castLabelsVisible = castLabelsVisible;
  },

  // 一条模拟事件只派发一次，范围、弹射和治疗各走自己的表现。
  dispatchFx(visibleLeg, visibleTravel) {
    for (const event of this.sim.fx) {
      if (event._v3) continue;
      event._v3 = true;
      if (event.kind === 'skillTravel') {
        if ((visibleLeg || event.summon) && (!event.shot || !this.seenProjectiles.has(event.shot))) {
          const ownShot = event.shot && event.shot.from === this.sim.control?.unit;
          const leg = skillTrailLeg(event.from, event.to, event.travelStyle === 'slash' || ownShot);
          this.skillTrails.add(event, spellSchool(event), [leg], visibleTravel);
        }
        continue;
      }
      if (event.kind === 'grip') {           // 缚魂之爪/死亡之握/鱼叉：锁链回拽
        if (this.canSee(event.from) || this.canSee(event.to)) this.spawnGripFx(event);
        continue;
      }
      if (visibleLeg && event.travelPoints) {
        this.spawnSpellLink(event, visibleLeg);
        continue;
      }
      if (!(event.pts ? event.pts.every(point => this.canSee(point)) : this.canSee(event))) continue;
      if (event.kind === 'chain' || event.kind === 'healchain' || event.kind === 'beam') {
        this.spawnSpellLink(event);
      } else if (event.kind === 'breath') {
        this.spawnBreathFx(event);
      } else if (event.kind === 'typhoon') {
        const effect = sceneEffectFor(event);
        if (effect) this.sceneCasts.push({
          key: event, point: event, effect, r: event.r, dx: event.dx, dy: event.dy, knock: event.kn,
          start: this.sim.t, until: this.sim.t + TYPHOON_DURATION, short: true,
        });
      } else if (event.kind === 'charge') {
        this.spawnChargeFx(event);
      } else if (event.kind === 'bladeSplash') {  // 光明利刃：主目标迸出小光刃弹射副目标
        this.spawnBladeSplashFx(event);
      } else if (event.kind === 'starsplash') {   // 星涌术：冷光小星星四散溅射
        this.spawnStarsplashFx(event);
      } else if (event.kind === 'wings') {
        this.spawnWingsFx(event);
      } else if (event.kind === 'holystorm') {   // 神圣风暴：金色旋风沿弹道推进
        this.sceneCasts.push({
          key: event, point: event, effect: sceneEffectFor(event) ?? HOLY_STORM, r: 30,
          start: this.sim.t, until: this.sim.t + HOLY_STORM_DURATION, short: true,
        });
      } else if (event.penBoom) {           // 神罚天降引爆：巨锤砸落+冲击波（不走通用 aoe 表现）
        this.spawnPenanceBoomFx(event);
      } else {
        this.spawnPixelFx(event);
      }
    }
  },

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
    cone.position.set(event.x, this.sim.elevationAt(event.x, event.y, event) + 5, event.y);
    this.dynamicRoot.add(cone);
    this.breaths.push({ cone, t0: this.sim.t, dur: 0.6, heal, base: heal ? 0.30 : 0.42 });
  },

  /* --- 缚魂之爪/死亡之握/鱼叉：锁链从施法者手心甩向目标旧位置，钩住回拽 ---
     三段：甩链 0.3 → 钩住 0.12（魔爪收拢+落点暗影迸发）→ 回拽 0.28（链身收向施法者，
     目标本体由 unit.dragFrom 在渲染层同步回插值）。 */
  spawnGripFx(event) {
    const from = new THREE.Vector3(event.from.x, event.from.height ?? 12, event.from.y);
    const to = new THREE.Vector3(event.to.x, event.to.height ?? 12, event.to.y);
    const mid = from.clone().lerp(to, 0.5);
    mid.y = Math.min(from.y, to.y) - 10;
    const flat = new THREE.Vector3(to.z - from.z, 0, -(to.x - from.x));
    if (flat.lengthSq() > 0.001) mid.add(flat.normalize().multiplyScalar(7));
    const curve = new THREE.CatmullRomCurve3([from, mid, to]);
    const grp = new THREE.Group();
    /* 连续暗影能量索：内核亮索 + 外层光晕管，飞出时 drawRange 沿管身逐渐点亮 */
    const TUBE_SEG = 40, TUBE_RAD = 8;
    const tubeCore = new THREE.Mesh(
      new THREE.TubeGeometry(curve, TUBE_SEG, 0.85, TUBE_RAD, false),
      new THREE.MeshBasicMaterial({ color: 0xead2ff, transparent: true, opacity: 0.95, depthWrite: false,
        blending: THREE.AdditiveBlending }));
    const tubeGlow = new THREE.Mesh(
      new THREE.TubeGeometry(curve, TUBE_SEG, 2.4, TUBE_RAD, false),
      new THREE.MeshBasicMaterial({ color: 0x8a3fd8, transparent: true, opacity: 0.30, depthWrite: false,
        blending: THREE.AdditiveBlending }));
    tubeCore.renderOrder = 17; tubeGlow.renderOrder = 16;
    tubeCore.geometry.setDrawRange(0, 0);
    tubeGlow.geometry.setDrawRange(0, 0);
    grp.add(tubeGlow, tubeCore);
    /* 五指鬼爪：掌心 + 5 根三节指骨弯钩手指 + 幽灵核心珠，飞行自旋、钩住时五指收拢咬合 */
    const claw = new THREE.Group();
    const fingers = [];
    const boneMat = new THREE.MeshBasicMaterial({ color: 0xc98aff, transparent: true, opacity: 0.95, depthWrite: false });
    const palmMat = new THREE.MeshBasicMaterial({ color: 0x7a3cc8, transparent: true, opacity: 0.9, depthWrite: false });
    const palm = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), palmMat);
    palm.scale.set(1.25, 0.8, 1.25);
    claw.add(palm);
    const FING_LEN = [7.5, 6.0, 4.5], FING_RAD = [1.15, 0.85, 0.55];
    for (let i = 0; i < 5; i++) {
      const root = new THREE.Group();
      root.position.y = 1.0;
      root.rotation.y = i * Math.PI * 2 / 5;                    // 五指放射展开
      root.rotation.z = 0.22;                                   // 根节外撇
      const joints = [];
      let parent = root;
      for (let s = 0; s < 3; s++) {
        const joint = new THREE.Group();
        if (s > 0) joint.position.y = FING_LEN[s - 1];
        const seg = new THREE.Mesh(new THREE.ConeGeometry(FING_RAD[s], FING_LEN[s], 6), boneMat);
        seg.position.y = FING_LEN[s] / 2;
        joint.add(seg);
        parent.add(joint);
        joints.push(joint);
        parent = joint;
      }
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.45, 3.4, 5), boneMat);
      tip.position.y = FING_LEN[2] + 1.7;                       // 指尖尖爪
      parent.add(tip);
      claw.add(root);
      fingers.push({ joints });
    }
    const orb = new THREE.Mesh(new THREE.SphereGeometry(2.0, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xf0ddff, transparent: true, opacity: 1, depthWrite: false,
        blending: THREE.AdditiveBlending }));
    claw.add(orb);
    claw.renderOrder = 18;
    grp.add(claw);
    const burst = new THREE.Mesh(new THREE.RingGeometry(2, 4.4, 24),
      new THREE.MeshBasicMaterial({ color: 0xb869e3, transparent: true, opacity: 0, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    burst.rotation.x = -Math.PI / 2;
    burst.position.set(to.x, this.sim.elevationAt(to.x, to.y, event.to) + 1.2, to.y);
    burst.renderOrder = 16;
    grp.add(burst);
    this.dynamicRoot.add(grp);
    this.grips.push({ grp, tubeCore, tubeGlow, claw, fingers, burst, curve, t0: this.sim.t, dur: 0.5 });
  },

  updateGrips() {
    const tmp = new THREE.Vector3();
    const TUBE_IDX = 40 * 8 * 6;                                // TubeGeometry 总索引数（tubular×radial×6）
    for (let i = this.grips.length - 1; i >= 0; i--) {
      const g = this.grips[i];
      const p = (this.sim.t - g.t0) / g.dur;
      if (!(p >= 0) || p >= 1) {
        g.grp.removeFromParent();
        g.grp.traverse(o => o.geometry?.dispose?.());
        this.grips.splice(i, 1);
        continue;
      }
      /* 飞出 0~0.30（索随爪延伸）→ 钩住 0.30~0.42（爪收拢+迸发）→ 回拽 0.42~1（爪拽着索一起收回） */
      const reach = p < 0.30 ? p / 0.30 : 1;
      const retract = p < 0.42 ? 1 : Math.max(0, 1 - (p - 0.42) / 0.58);
      const shown = Math.min(reach, retract);
      const idxCount = Math.max(0, Math.round(TUBE_IDX * shown));
      g.tubeCore.geometry.setDrawRange(0, idxCount);
      g.tubeGlow.geometry.setDrawRange(0, idxCount);
      g.tubeCore.material.opacity = 0.95 * (0.55 + 0.45 * shown);
      g.tubeGlow.material.opacity = 0.30 * (0.55 + 0.45 * shown);
      /* 爪头：飞出时在索的伸达端，回拽时抓着目标端一起缩回施法者手心 */
      const clawP = p < 0.42 ? reach : retract;
      g.curve.getPoint(clawP, tmp);
      g.claw.position.copy(tmp);
      g.curve.getTangent(clawP, tmp);
      if (tmp.lengthSq() > 0.0001) g.claw.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tmp.clone().normalize());
      g.claw.rotateY(this.sim.t * 7);                           // 鬼爪自旋
      const close = p >= 0.30 && p < 0.42 ? Math.min(1, (p - 0.30) / 0.08) : (p >= 0.42 ? 1 : 0);
      for (const f of g.fingers) {                              // 五指收拢咬合（各节递增内卷）
        f.joints.forEach((joint, s) => { joint.rotation.x = -(0.15 + close * (0.55 + s * 0.25)); });
      }
      const clawScale = 1.25 * (p < 0.42 ? 0.55 + 0.45 * reach : Math.max(0.25, retract));
      g.claw.scale.setScalar(clawScale);
      g.claw.visible = retract > 0.02;
      const flash = p < 0.42 ? 0 : (p - 0.42) / 0.58;           // 钩住迸发：环扩+淡出（钩住前不显示）
      g.burst.material.opacity = p < 0.42 ? 0 : 0.55 * (1 - flash);
      g.burst.scale.setScalar(1 + 4.5 * flash);
    }
  },

  updateBreaths() {
    for (let i = this.breaths.length - 1; i >= 0; i--) {
      const b = this.breaths[i];
      const p = (this.sim.t - b.t0) / b.dur;
      if (!(p >= 0) || p >= 1) {
        b.cone.removeFromParent();
        b.cone.geometry.dispose();
        b.cone.material.dispose();
        this.breaths.splice(i, 1);
        continue;
      }
      b.cone.material.opacity = b.base * Math.max(0, 1 - p);
      b.cone.scale.setScalar(0.55 + 0.45 * Math.min(1, p * 3));
    }
  },

  syncSceneSpells() {
    const { sim } = this;
    this.sceneCasts = this.sceneCasts.filter(cast => sim.t < cast.until);
    const sources = [...this.sceneCasts];
    for (const zone of sim.zones) {
      if (sim.t >= zone.until || this.skillTrails.has(zone.travel)) continue;
      const effect = zone.kind === 'freeze' ? FREEZE_ZONE
        : zone.kind === 'blizzard' ? BLIZZARD : sceneEffectFor(zone);
      if (effect) sources.push({
        key: zone, point: zone, effect, r: zone.r, until: zone.until, dx: zone.dx, dy: zone.dy,
      });
    }
    for (const unit of sim.units) {
      if (unit.dead || sim.t >= unit.auraT || !unit.auraVisual?.fxScene) continue;
      const effect = sceneEffectFor(unit.auraVisual);
      if (effect) sources.push({
        key: unit.auraVisual, point: unit, effect, r: unit.auraR || 90, until: unit.auraT,
        dx: unit.face || 1, dy: 0,
      });
    }
    /* 剑刃风暴：引导中即挂旋风特效，castT 到点或引导被打断（castKind 清空）自动收 */
    for (const unit of sim.units) {
      if (unit.dead || unit.castKind !== 'channel' || !unit.castSkill?.storm) continue;
      sources.push({ key: `storm-${unit.id}`, point: unit, effect: WHIRLWIND, r: 46, until: unit.castT });
    }
    /* 神罚天降：审判巨锤悬顶下压（8s 倒计时），引爆瞬间 penBoom 接管砸落 */
    for (const unit of sim.units) {
      if (unit.dead || !(unit.penT > sim.t) || !unit.penBy) continue;
      /* 外观配置：单位带 penVisual（施法者×神罚天降）时查「场景外观」覆盖 */
      sources.push({ key: `penance-${unit.id}`, point: unit,
        effect: unit.penVisual ? sceneEffectFor(unit.penVisual) ?? PENANCE_HAMMER : PENANCE_HAMMER,
        r: 10 * 3, until: unit.penT, start: unit.penStart });   // r=10 码均摊圈（1码=3px）
    }
    /* 光明之火（光明利刃 dot）：身上 dot 活着就挂金色火纹，到期自动渐熄 */
    for (const unit of sim.units) {
      if (unit.dead) continue;
      let fireUntil = 0, fireVisual = null;
      for (const d of unit.dots || []) {
        if (d.key === '光明利刃' && d.until > sim.t && d.until > fireUntil) { fireUntil = d.until; fireVisual = d.visual; }
      }
      if (fireUntil) sources.push({ key: `holyfire-${unit.id}`, point: unit,
        effect: fireVisual ? sceneEffectFor(fireVisual) ?? HOLY_FIRE : HOLY_FIRE, r: 12, until: fireUntil });
    }
    /* 弹丸换装（外观配置）：用户替换过素材的特型弹丸改由场景特效层跟飞 */
    for (const [shot, cast] of this.projectileCasts) {
      if (shot.done) { this.projectileCasts.delete(shot); continue; }
      const targetY = sim.elevationAt(shot.tgt.x, shot.tgt.y, shot.tgt) + 12;
      const z = shot.y + 6;
      const traveled = Math.hypot(shot.x - shot.originX, z - shot.originY);
      const left = Math.hypot(shot.tgt.x - shot.x, shot.tgt.y - z);
      const progress = traveled / Math.max(1, traveled + left);
      sources.push({ key: shot, point: shot, effect: cast.effect, r: 14,
        until: sim.t + 0.12, height: THREE.MathUtils.lerp(shot.originHeight, targetY, progress) });
    }
    this.sceneSpells.sync(sim.t, sources);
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

  /* --- 神罚天降·引爆：锤 8s 匀速落定后原地炸 → 金色冲击波扫满 10 码均摊圈 ---
     落地瞬间双环起扫（亮度/碎片量随 power=引爆池积累浮动）+ 圣光碎片喷泉，
     巨锤在地面没入闪光（0.85s 总时长）。 */
  spawnPenanceBoomFx(event) {
    const gold = 0xffdf8a, bright = 0xfff6d8, core = 0xffc84d;
    const gy = this.sim.elevationAt(event.x, event.y, event);
    const power = event.power ?? 1;
    const grp = new THREE.Group();
    /* 巨锤（与审判期同款倒置造型：锤头朝下砸向地面，纯一次性） */
    const headMat = new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.9,
      depthWrite: false, blending: THREE.AdditiveBlending });
    const head = new THREE.Mesh(new THREE.BoxGeometry(17, 11, 10), headMat);
    const capMat = new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(17.6, 4.2, 10.6), capMat);
    cap.position.y = -2.8;
    const handleMat = new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.4, 30, 8), handleMat);
    handle.position.y = 20;
    const hammer = new THREE.Group();
    hammer.add(head, cap, handle);
    hammer.renderOrder = 17;
    hammer.rotation.y = Math.PI * 0.25;
    grp.add(hammer);
    /* 冲击双环：外金内白，都扩到判定圈半径（10 码=30px）为止 */
    const ringOuter = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48),
      new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    ringOuter.rotation.x = -Math.PI / 2;
    ringOuter.renderOrder = 16;
    const ringInner = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40),
      new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    ringInner.rotation.x = -Math.PI / 2;
    ringInner.renderOrder = 16;
    grp.add(ringOuter, ringInner);
    /* 触地圣光闪柱 + 地面灼光 */
    const flash = new THREE.Mesh(new THREE.CylinderGeometry(9, 13, 46, 18, 1, true),
      new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    flash.renderOrder = 17;
    const scorch = new THREE.Mesh(new THREE.CircleGeometry(30, 40),
      new THREE.MeshBasicMaterial({ color: core, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending }));
    scorch.rotation.x = -Math.PI / 2;
    scorch.renderOrder = 15;
    grp.add(flash, scorch);
    /* 圣光碎片喷泉：impact 后向上外抛、受重力回落 */
    const N = Math.round(20 + 22 * Math.min(1, power));
    const fAng = [], fSpd = [], fUp = [];
    const init = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      fAng.push(Math.random() * Math.PI * 2);
      fSpd.push(16 + Math.random() * 26 * power);
      fUp.push(52 + Math.random() * 60 * power);
    }
    const fragGeo = new THREE.BufferGeometry();
    fragGeo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
    const frags = new THREE.Points(fragGeo, new THREE.PointsMaterial({
      color: bright, size: 2.6, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
    frags.renderOrder = 17;
    frags.frustumCulled = false;
    grp.add(frags);
    grp.position.set(event.x, gy, event.y);
    this.dynamicRoot.add(grp);
    this.penanceBooms.push({ grp, hammer, headMat, capMat, handleMat, ringOuter, ringInner, flash, scorch,
      frags, fragGeo, fAng, fSpd, fUp, gy, r: event.r || 30, power, t0: this.sim.t, dur: 0.85 });
  },

  updatePenanceBooms() {
    for (let i = this.penanceBooms.length - 1; i >= 0; i--) {
      const b = this.penanceBooms[i];
      const p = (this.sim.t - b.t0) / b.dur;
      if (!(p >= 0) || p >= 1) {
        this.dynamicRoot.remove(b.grp);
        b.grp.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        this.penanceBooms.splice(i, 1);
        continue;
      }
      b.grp.visible = b.ringOuter.visible = true;
      const k = p;                                 // 锤已随 8s 审判期落定：纯冲击段
      b.hammer.visible = k < 0.2;                  // 落地即没入闪光
      b.hammer.position.y = 4 * (1 - k);
      /* 冲击双环：外环扩到判定圈半径，内环快半拍 */
      const rOut = Math.min(1, k / 0.55);
      b.ringOuter.scale.setScalar(2 + (b.r - 2) * rOut * (0.9 + 0.1 * b.power));
      b.ringOuter.material.opacity = 0.85 * (1 - rOut);
      const rIn = Math.min(1, k / 0.38);
      b.ringInner.scale.setScalar(2 + (b.r * 0.72 - 2) * rIn);
      b.ringInner.material.opacity = 0.6 * (1 - rIn);
      /* 圣光闪柱 + 灼光：冲击瞬间最亮，快速衰减 */
      const flashK = Math.max(0, 1 - k / 0.42);
      b.flash.position.y = 23;
      b.flash.material.opacity = (0.35 + 0.2 * Math.min(1, b.power)) * flashK;
      b.scorch.material.opacity = 0.5 * flashK;
      /* 碎片喷泉：抛物线回落 */
      b.frags.visible = k > 0 && k < 0.85;
      b.frags.material.opacity = 0.9 * Math.max(0, 1 - k / 0.85);
      const ft = Math.max(0, k - 0.02) * 0.85 * 1.4;
      for (let j = 0; j < b.fAng.length; j++) {
        const dr = b.fSpd[j] * ft;
        const dy = b.fUp[j] * ft - 110 * ft * ft;
        b.fragGeo.attributes.position.setXYZ(j,
          Math.cos(b.fAng[j]) * dr, Math.max(0.5, dy), Math.sin(b.fAng[j]) * dr);
      }
      b.fragGeo.attributes.position.needsUpdate = true;
    }
  },

  /* --- 光明利刃溅射：主目标迸出小光刃弹射到副目标（0.18s 弧线飞行） --- */
  spawnBladeSplashFx(event) {
    const grp = createBladeArc(0.55);
    grp.traverse(o => { if (o.material) o.userData.baseOp = o.material.opacity; });
    this.dynamicRoot.add(grp);
    this.bladeSplashes.push({
      grp, x0: event.x, z0: event.y, x1: event.x2, z1: event.y2,
      y0: this.sim.elevationAt(event.x, event.y, event) + 10,
      y1: this.sim.elevationAt(event.x2, event.y2, event) + 10,
      t0: this.sim.t, dur: 0.18,
    });
  },

  updateBladeSplashes() {
    for (let i = this.bladeSplashes.length - 1; i >= 0; i--) {
      const s = this.bladeSplashes[i];
      const p = (this.sim.t - s.t0) / s.dur;
      if (!(p >= 0) || p >= 1) {
        this.dynamicRoot.remove(s.grp);
        s.grp.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        this.bladeSplashes.splice(i, 1);
        continue;
      }
      const lift = Math.sin(Math.PI * p) * 8;    // 弧线弹射：中段抬升
      s.grp.position.set(
        s.x0 + (s.x1 - s.x0) * p,
        s.y0 + (s.y1 - s.y0) * p + lift,
        s.z0 + (s.z1 - s.z0) * p);
      const dir = new THREE.Vector3(s.x1 - s.x0, 0, s.z1 - s.z0);
      if (dir.lengthSq() > 0) {
        dir.normalize();
        s.grp.quaternion.setFromUnitVectors(PROJECTILE_UP, dir);   // 开口朝弹射方向
      }
      s.grp.visible = this.canSee(s.grp.position);
      const fade = Math.min(1, p / 0.2) * Math.min(1, (1 - p) / 0.35);
      s.grp.traverse(o => { if (o.material) o.material.opacity = (o.userData.baseOp ?? 0.9) * fade; });
    }
  },

  /* --- 星涌术命中溅射：小星星四散抛洒（0.5s 抛物线回落+自旋渐隐） --- */
  spawnStarsplashFx(event) {
    const grp = createStarsurgeSplash();
    grp.position.set(event.x, this.sim.elevationAt(event.x, event.y, event) + 10, event.y);
    this.dynamicRoot.add(grp);
    this.starSplashes.push({ grp, t0: this.sim.t, dur: 0.5 });
  },

  updateStarsplashes() {
    for (let i = this.starSplashes.length - 1; i >= 0; i--) {
      const s = this.starSplashes[i];
      const t = this.sim.t - s.t0;
      if (!(t >= 0) || t >= s.dur) {
        this.dynamicRoot.remove(s.grp);
        s.grp.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        this.starSplashes.splice(i, 1);
        continue;
      }
      const { vel, spin, baseOp } = s.grp.userData;
      const fade = Math.min(1, t / 0.08) * Math.min(1, (1 - t / s.dur) / 0.45);
      s.grp.children.forEach((m, j) => {
        const v = vel[j];
        /* 抛物线：初速上抛+水平四散，重力 120 */
        m.position.set(v.x * t, Math.max(0.5, v.y * t - 120 * t * t * 0.5), v.z * t);
        m.rotation.y = t * spin[j];
        m.rotation.x = t * spin[j] * 0.6;
        m.material.opacity = (baseOp[j] ?? 0.95) * fade;
      });
      s.grp.visible = this.canSee(s.grp.position);
    }
  },

  /* ================= 我方去向虚线 =================
     每个在编单位一条 LineSegments（14 段虚线 + 2 段箭头），几何体预分配、
     只更新 position，绝不每帧新建；按地形高度采样贴地，桥面/高台不会穿模。
     有命令 = 命令色高亮 + 下发 0.6 秒瞬闪；没命令 = 淡灰（AI 日常分岗）。
     三档：0 关 / 1 仅赶路（默认，防糊屏）/ 2 全部。 */
  syncOrderLines(hide = false) {
    if (!this.orderLines) this.orderLines = new Map();
    if (hide) {
      for (const { line } of this.orderLines.values()) line.visible = false;
      return;
    }
    let mode = this.orderLineMode == null ? 1 : this.orderLineMode;
    if (this.sim.lineMode === 0) mode = 0;       // sim 层总开关（headless 也能关）
    const SEG = 14, PTS = (SEG + 2) * 2;
    const alive = new Set();
    if (mode !== 0) {
      for (const u of this.sim.units) {
        if (u.dead || u.side !== 'p' || !this.canSee(u)) continue;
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
          this.dynamicRoot.add(line);
          rec = { line, geo, mat };
          this.orderLines.set(u.id, rec);
        }
        alive.add(u.id);
        rec.line.visible = true;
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
          pos[k++] = this.sim.elevationAt(x, y, u) + 3.2;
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
      rec.line.removeFromParent();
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

  /* --- 战斗宠物（猎人宠物 / 邪DK食尸鬼，按 summonModel 分型） --- */
  makePet(p) {
    const id = p.summonModel || 'pet';
    const factory = id === 'ghoul' ? createGhoulModel : createPetModel;
    const { grp, legs, jaw, mats } = factory(skillModelAppearance('summon-models', p.ownerCls, id));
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
    return { grp, legs, jaw, ring, bar, tex, ctx: canvas.getContext('2d'), mats, yaw: 0, lastFill: -1 };
  },

  syncPets(now, chaseUnit) {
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
      const lunge = companionLunge(this.sim.t - p.strike?.time);
      const bob = p.moving ? Math.abs(Math.sin(now / 95)) * 1.8 : Math.sin(now / 400 + p.id) * 0.7;
      const attackYaw = lunge ? p.strike.yaw : yaw;
      m.grp.position.set(p.x + Math.sin(attackYaw) * lunge * 5, floor + bob + lunge * 2,
        p.y + Math.cos(attackYaw) * lunge * 5);
      m.grp.rotation.set(-lunge * 0.18, attackYaw, 0, 'YXZ');
      animatePetModel(m, now, p.moving ? 1 : 0.08, lunge);

      // 召回态半透明，对应 2D 版的虚线圈
      const alpha = p.state === 'recall' ? 0.5 : 1;
      for (const mat of m.mats) {
        mat.transparent = alpha < 1;
        mat.opacity = alpha;
      }
      m.ring.visible = !chaseUnit;
      m.ring.material.color.set(p.side === 'p' ? 0x5b9bd8 : 0xc4553c);
      m.ring.material.opacity = p.state === 'recall' ? 0.22 : 0.5;

      m.bar.visible = chaseUnit ? chaseUnit.side !== p.side : p.hp < p.maxHp - 0.5;
      m.bar.material.depthTest = Boolean(chaseUnit);
      if (m.bar.visible) {
        const color = chaseUnit ? '#e56752' : p.side === 'p' ? '#66b0e6' : '#d06a4c';
        const fill = Math.round(60 * Math.max(0, p.hp / p.maxHp));
        if (fill !== m.lastFill || color !== m.lastColor) {
          m.lastFill = fill;
          m.lastColor = color;
          const ctx = m.ctx;
          ctx.clearRect(0, 0, 64, 10);
          ctx.fillStyle = 'rgba(0,0,0,.72)';
          ctx.fillRect(0, 0, 64, 10);
          ctx.fillStyle = color;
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

  /* --- 物资箱悬浮物资（2026-12-07 概念图 v2 定稿）：
     疗愈=荧光绿叶（荧光=不发光照材质，自体发亮）/ 疾行=一双带白翼的棕色短靴 /
     锋锐=剑尖朝下竖悬的大宝剑。居中、竖直，悬浮在箱口上方缓慢自转。 */
  makeCrateItem(kind) {
    const grp = new THREE.Group();
    const glowLeaf = new THREE.MeshBasicMaterial({ color: 0x7dff7d });
    const stemMat = new THREE.MeshLambertMaterial({ color: 0x3a7a3e });
    const bootMat = new THREE.MeshLambertMaterial({ color: 0x8a6a3e });
    const soleMat = new THREE.MeshLambertMaterial({ color: 0x5c4426 });
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0xf2f7ff, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xc8d5d5 });
    const goldMat = new THREE.MeshLambertMaterial({ color: 0xd0a94e });
    if (kind === 'heal') {
      /* 荧光绿叶：压扁的球体 + 短叶柄 + 中脉，整体微倾悬浮 */
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(5.0, 8, 6), glowLeaf);
      leaf.scale.set(1.15, 0.30, 0.62);
      leaf.position.set(0.8, 1.8, 0);
      leaf.rotation.z = -0.35;
      grp.add(leaf);
      const stem = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.2, 1.0), stemMat);
      stem.position.set(-2.6, 0.4, 0);
      stem.rotation.z = 0.55;
      grp.add(stem);
      const vein = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.3, 0.3), stemMat);
      vein.position.set(1.0, 1.8, 0.85);
      vein.rotation.z = -0.35;
      grp.add(vein);
    } else if (kind === 'spd') {
      /* 飞翼短靴：两只小靴子（靴筒+鞋头+鞋底），鞋跟各挂一片白翅膀 */
      for (const side of [-1, 1]) {
        const boot = new THREE.Mesh(new THREE.BoxGeometry(2.8, 3.6, 5.0), bootMat);
        boot.position.set(side * 2.6, 2.0, 0);
        grp.add(boot);
        const toe = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.6, 1.8), bootMat);
        toe.position.set(side * 2.6, 1.2, 3.2);
        grp.add(toe);
        const sole = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.8, 5.4), soleMat);
        sole.position.set(side * 2.6, 0.3, 0.2);
        grp.add(sole);
        const cuff = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.0, 5.2), soleMat);
        cuff.position.set(side * 2.6, 3.8, 0);
        grp.add(cuff);
        const wingGeo = new THREE.Shape();
        wingGeo.moveTo(0, 0);
        wingGeo.quadraticCurveTo(5.0, 3.0, 8.0, 1.4);
        wingGeo.quadraticCurveTo(4.5, 0.6, 0, -1.4);
        wingGeo.closePath();
        const wing = new THREE.Mesh(new THREE.ShapeGeometry(wingGeo), wingMat);
        wing.position.set(side * 3.8, 3.2, -1.8);
        wing.rotation.y = side * 0.9;
        grp.add(wing);
      }
    } else {
      /* 大宝剑：剑尖朝下竖悬——剑身在上、尖锥朝下指向箱口，金护手 + 缠柄 */
      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.8, 9.5, 0.8), steelMat);
      blade.position.y = 1.0;
      grp.add(blade);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(1.2, 2.6, 4), steelMat);
      tip.rotation.x = Math.PI;                       // 锥尖朝下
      tip.position.y = -4.8;
      grp.add(tip);
      const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.6, 8.6, 1.0), goldMat);
      fuller.position.y = 1.0;
      grp.add(fuller);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.2, 1.4), goldMat);
      guard.position.y = 6.2;
      grp.add(guard);
      const hilt = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.8, 1.1), bootMat);
      hilt.position.y = 7.9;
      grp.add(hilt);
      const pommel = new THREE.Mesh(new THREE.SphereGeometry(1.0, 6, 5), goldMat);
      pommel.position.y = 9.6;
      grp.add(pommel);
    }
    return grp;
  },

  /* --- 物资箱箱体（概念图 v2 定稿）：魔兽风木箱——木条拼板箱体 +
     银灰金属箍带与四角雕花护角 + 正面纹章牌；盖子沿后上沿铰链向后
     翻开约 146°（炉石开箱式，几乎摊在箱背上），箱口露出紫色发光
     内衬。基座 y=0 落地，盖子翻向 -z（箱子自身朝向由 syncCrates 定）。 */
  makeCrateChest() {
    const grp = new THREE.Group();
    const wood = new THREE.MeshLambertMaterial({ color: 0x9b7146 });
    const steel = new THREE.MeshLambertMaterial({ color: 0xb9c2c9 });
    const steelDark = new THREE.MeshLambertMaterial({ color: 0x8f9aa3 });
    const gold = new THREE.MeshLambertMaterial({ color: 0xc9a24a });
    const innerGlow = new THREE.MeshBasicMaterial({ color: 0x9a5ce0, transparent: true, opacity: 0.9 });
    const innerDeep = new THREE.MeshLambertMaterial({ color: 0x4a2d6e });

    /* 箱体 + 箱口内衬 */
    const body = new THREE.Mesh(new THREE.BoxGeometry(16, 12, 12), wood);
    body.position.y = 6;
    body.castShadow = true;
    grp.add(body);
    const liner = new THREE.Mesh(new THREE.BoxGeometry(14, 1.0, 10), innerDeep);
    liner.position.y = 11.6;
    grp.add(liner);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(13.6, 0.5, 9.6), innerGlow);
    mouth.position.y = 12.1;
    grp.add(mouth);

    /* 金属箍带：左右两条竖箍 + 上下两道横箍 */
    for (const sx of [-5, 5]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.8, 12.4, 12.4), steel);
      band.position.set(sx, 6, 0);
      grp.add(band);
    }
    for (const sy of [1.0, 11.2]) {
      const rim = new THREE.Mesh(new THREE.BoxGeometry(16.4, 1.4, 12.4), steelDark);
      rim.position.y = sy;
      grp.add(rim);
    }
    /* 四角雕花护角 + 顶珠 */
    for (const sx of [-7.6, 7.6]) for (const sz of [-6.6, 6.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.6, 12.8, 1.6), steelDark);
      post.position.set(sx, 6, sz);
      grp.add(post);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(1.0, 6, 5), steel);
      knob.position.set(sx, 12.9, sz);
      grp.add(knob);
    }
    /* 正面纹章牌 */
    const plate = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.0, 0.8), gold);
    plate.position.set(0, 6.4, 6.2);
    grp.add(plate);

    /* 盖子：铰链在后上沿（y=12, z=-6），整体后翻 146° */
    const lid = new THREE.Group();
    lid.position.set(0, 12, -6);
    const lidTop = new THREE.Mesh(new THREE.BoxGeometry(15.2, 3.2, 10.8), wood);
    lidTop.position.set(0, 1.6, 5.4);
    lidTop.castShadow = true;
    lid.add(lidTop);
    const lidTrim = new THREE.Mesh(new THREE.BoxGeometry(15.6, 1.0, 11.2), steel);
    lidTrim.position.set(0, 3.1, 5.4);
    lid.add(lidTrim);
    const lidLip = new THREE.Mesh(new THREE.BoxGeometry(15.2, 1.6, 1.2), steelDark);
    lidLip.position.set(0, 0.8, 10.6);
    lid.add(lidLip);
    const lidInner = new THREE.Mesh(new THREE.BoxGeometry(13.8, 0.4, 9.4), innerGlow);
    lidInner.position.set(0, 0.3, 5.4);
    lid.add(lidInner);
    lid.rotation.x = -2.55;
    grp.add(lid);
    return grp;
  },

  /* --- 物资箱：魔兽风开盖木箱 + 箱口悬浮物资 + 底光（概念图 v2 定稿） ---
     箱子落地不再整体打转（盖子翻向要稳定），只按每箱固定偏角微转；
     悬浮物资自转 + 上下浮动，像刚从箱口里浮出来。 */
  syncCrates(now) {
    const seen = new Set();
    for (const c of (this.sim.crates || [])) {
      if (c.taken) continue;
      seen.add(c);
      let m = this.crateMeshes.get(c);
      if (!m) {
        const ty = crateTypeOf(c.kind);
        const grp = this.makeCrateChest();
        const glow = new THREE.Mesh(
          new THREE.CircleGeometry(22, 20),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(ty.color), transparent: true, opacity: 0.3 })
        );
        glow.rotation.x = -Math.PI / 2;
        glow.position.y = 0.3;
        grp.add(glow);
        const item = this.makeCrateItem(c.kind === 'heal' ? 'heal' : c.kind === 'spd' ? 'spd' : 'dmg');
        item.position.y = 18;
        grp.add(item);
        this.dynamicRoot.add(grp);
        this.crateMeshes.set(c, { grp, item, glow, yaw: ((c.bob * 2.7) % 1 - 0.5) * 1.6 });
      }
      m = this.crateMeshes.get(c);
      const bob = Math.sin(now / 500 + c.bob) * 1.8;
      m.item.position.y = 18 + bob;
      m.item.rotation.y = now / 900;
      m.grp.position.set(c.x, this.sim.elevationAt(c.x, c.y, c) + 0.4, c.y);
      m.grp.rotation.y = m.yaw;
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

  /* --- 恶魔之门：邪能石门框 + 漩涡门面 + 上升邪能粒子（参考魔兽恶魔传送门） --- */
  makeGatePortal: createGatePortal,

  /* --- 恶魔之门同步：A/B 两座门 + 朝向互指 + 到期前闪烁 --- */
  syncGates(now) {
    const seen = new Set();
    for (const gate of (this.sim.gates || [])) {
      seen.add(gate);
      let rec = this.gateMeshes.get(gate);
      if (!rec) {
        const { color, scale } = skillModelAppearance('summon-models', gate.ownerCls, 'portal');
        const aGrp = this.makeGatePortal(color || gate.color, scale);
        const bGrp = this.makeGatePortal(color || gate.color, scale);
        this.dynamicRoot.add(aGrp.grp);
        this.dynamicRoot.add(bGrp.grp);
        rec = this.gateMeshes.set(gate, { aGrp, bGrp }).get(gate);
      }
      /* 摆位：贴地 + 门面正对 A→B 连线（从门里穿过即奔向另一端） */
      const dx = gate.b.x - gate.a.x, dy = gate.b.y - gate.a.y;
      const yaw = Math.atan2(dx, dy);
      const left = Math.max(0, gate.until - this.sim.t);
      const flicker = left < 4 ? 0.45 + Math.abs(Math.sin(now / 160)) * 0.55 : 1;
      for (const [pt, r] of [[gate.a, rec.aGrp], [gate.b, rec.bGrp]]) {
        r.grp.position.set(pt.x, this.sim.elevationAt(pt.x, pt.y, pt), pt.y);
        r.grp.rotation.y = yaw;
        r.grp.visible = this.canSee(pt);
        animateGatePortal(r, now, flicker);
      }
    }
    for (const [gate, rec] of this.gateMeshes) {
      if (seen.has(gate)) continue;
      disposeSummonModel(rec.aGrp);
      disposeSummonModel(rec.bGrp);
      this.gateMeshes.delete(gate);
    }
  },

  syncTotems(now) {
    const seen = new Set();
    for (const o of (this.sim.totems || [])) {
      if (o.kind === 'wolves') continue;
      seen.add(o);
      let m = this.totemMeshes.get(o);
      if (!m) {
        m = createTotemModel(o.kind, { color: o.color, ...skillModelAppearance('summon-models', o.ownerCls, o.kind) });
        this.dynamicRoot.add(m.grp);
        this.totemMeshes.set(o, m);
      }
      m.grp.visible = this.canSee(o);
      m.grp.position.set(o.x, this.sim.elevationAt(o.x, o.y, o), o.y);
      if (m.grp.visible) {
        if (o.strike) m.grp.rotation.y = o.strike.yaw;
        m.animate(now, companionLunge(this.sim.t - o.strike?.time));
      }
    }
    for (const [o, m] of this.totemMeshes) {
      if (seen.has(o)) continue;
      disposeSummonModel(m);
      this.totemMeshes.delete(o);
    }
  },
};

window.V3 = V3;
export { V3 };
