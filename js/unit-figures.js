import * as THREE from '../lib/three/three.module.min.js';
import { drawMoonkin, drawQuadruped, drawTree, drawDracthyr, formHeight, modelScale, riderLift, unitForm, unitModelHeight } from './unit-forms.js';
import { meleeLoadout, strikeMotion } from './melee-loadouts.js';

import { modelOverride } from './visual-config.js';

const HUNTERS = new Set(['hunter', 'markhunter', 'survhunter', 'bmhunter']);
const RANGED_HANDHELD = new Set(['crossbow', 'gun']);
const TEAM = { p: 0x73c3f5, e: 0xf08361 };
const LEATHER = 0x514131, STEEL = 0xc8d5d5, FACE = 0xdab389, BELT = 0x76604a;
const MAX_PARTS = { block: 48, head: 24, shield: 2, taper: 12, ring: 1 };
const EYE_HEIGHT = {
  humanoid: 27.1, robe: 27.1, dracthyr: 28.2, bear: 15.8,
  cat: 13, wolf: 14.4, moonkin: 28.4, tree: 27.9,
};
const STEED_COATS = {
  p: { coat: 0x926749, mane: 0x4a3028, muzzle: 0xc69a70, metal: 0xe9b54d },
  e: { coat: 0x60535b, mane: 0x30282e, muzzle: 0x997d7c, metal: 0xd49e83 },
};
const ARM_DOWN = new THREE.Vector3(0, -1, 0);
const EMPTY_OUTFIT = {};

function makeHealthBar() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 10;
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(40, 6, 1);
  sprite.renderOrder = 10;
  sprite.visible = false;
  return { sprite, texture, context: canvas.getContext('2d'), lastFill: -1 };
}

function updateHealthBar(bar, unit, floor, height, enemyHud = false) {
  bar.sprite.visible = !unit.dead && (enemyHud || unit.hp < unit.maxHp - 0.5);
  if (!bar.sprite.visible) return;
  bar.sprite.position.set(unit.x, floor + height + 7, unit.y);
  bar.sprite.material.depthTest = enemyHud;
  const color = enemyHud ? '#e56752' : unit.side === 'e' ? '#d06a4c' : '#66b0e6';
  const fill = Math.round(62 * THREE.MathUtils.clamp(unit.hp / unit.maxHp, 0, 1));
  if (fill === bar.lastFill && color === bar.lastColor) return;
  bar.lastFill = fill;
  bar.lastColor = color;
  const ctx = bar.context;
  ctx.clearRect(0, 0, 64, 10);
  ctx.fillStyle = 'rgba(0,0,0,.70)';
  ctx.fillRect(0, 0, 64, 10);
  ctx.fillStyle = color;
  ctx.fillRect(1, 1, fill, 8);
  bar.texture.needsUpdate = true;
}

/* 开旗进度条：每个正在读条的人头顶一条，颜色用他自己的阵营色。
   和白字血条分开画（血条 +7，这条 +13），同时出现也不打架。 */
function makeCapBar() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 8;
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(30, 4.2, 1);
  sprite.renderOrder = 11;
  sprite.visible = false;
  return { sprite, texture, context: canvas.getContext('2d'), lastFill: -1, lastSide: '' };
}

function updateCapBar(bar, unit, floor, height) {
  const active = !unit.dead && !!unit.capNode && unit.capNeed > 0;
  bar.sprite.visible = active;
  if (!active) return;
  bar.sprite.position.set(unit.x, floor + height + 13, unit.y);
  const fill = Math.round(62 * THREE.MathUtils.clamp(unit.capT / unit.capNeed, 0, 1));
  const side = unit.side;
  if (fill === bar.lastFill && side === bar.lastSide) return;
  bar.lastFill = fill;
  bar.lastSide = side;
  const ctx = bar.context;
  ctx.clearRect(0, 0, 64, 8);
  ctx.fillStyle = 'rgba(0,0,0,.74)';
  ctx.fillRect(0, 0, 64, 8);
  ctx.fillStyle = side === 'p' ? '#5b9bd8' : '#c4553c';
  ctx.fillRect(1, 1, fill, 6);
  bar.texture.needsUpdate = true;
}

/* 专精资源条（怒气/集中值/真气/漩涡/符文…）：贴在血条下沿的细条。
   2D 时代有，3D 迁移时漏了 —— 按 2D 的画法还原：攒过半亮色、
   不足半暗色，颜色用各专精自己的资源色。 */
function makeResBar() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 6;
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(36, 3.6, 1);
  sprite.renderOrder = 10;
  sprite.visible = false;
  return { sprite, texture, context: canvas.getContext('2d'), lastFill: -1, lastColor: '' };
}

function updateResBar(bar, unit, floor, height) {
  const res = CLASSES[unit.cls]?.skills?.resource;
  const active = !unit.dead && res && unit.rageMax > 0;
  bar.sprite.visible = !!active;
  if (!active) return;
  bar.sprite.position.set(unit.x, floor + height + 2.6, unit.y);
  const frac = unit.rage / unit.rageMax;
  const fill = Math.round(62 * THREE.MathUtils.clamp(frac, 0, 1));
  const full = unit.rage >= unit.rageMax;
  const flash = typeof Sim !== 'undefined' && Sim.t < (unit.essenceFlashT || 0);
  /* 满仓末端高亮闪烁；迸发瞬间整条闪光 */
  const pulse = full ? 0.72 + 0.28 * Math.abs(Math.sin((typeof Sim !== 'undefined' ? Sim.t : 0) * 9)) : 1;
  const key = fill + '|' + (flash ? 1 : 0) + '|' + Math.round(pulse * 10);
  if (key === bar.lastKey && res.color === bar.lastColor) return;
  bar.lastKey = key;
  bar.lastColor = res.color;
  const ctx = bar.context;
  ctx.clearRect(0, 0, 64, 6);
  ctx.fillStyle = 'rgba(0,0,0,.62)';
  ctx.fillRect(0, 0, 64, 6);
  if (res.color2) {
    const grad = ctx.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0, res.color);
    grad.addColorStop(1, res.color2);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = res.color || '#ef5a42';
  }
  ctx.globalAlpha = frac >= 0.5 ? pulse : 0.5;
  ctx.fillRect(1, 1, fill, 4);
  ctx.globalAlpha = 1;
  if (flash) { ctx.globalAlpha = 0.55; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 64, 6); ctx.globalAlpha = 1; }
  bar.texture.needsUpdate = true;
}

/* 蓄力进度条（触发式）：只对正在蓄力（charge/chargeHeal）的人显示。
   三段颜色对应低/中/满三档（0.5s / 1.0s 两个刻度），满蓄段高亮发光；
   大招窗口内直接填满并显示【满蓄力】；被打断时红闪 0.5 秒再消失。 */
function makeChargeBar() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 12;
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(30, 5.6, 1);
  sprite.renderOrder = 12;
  sprite.visible = false;
  return { sprite, texture, context: canvas.getContext('2d'), lastKey: '' };
}

function updateChargeBar(bar, unit, floor, height) {
  const s = unit.castSkill;
  const active = !unit.dead && unit.castKind && s && (s.charge || s.chargeHeal);
  bar.sprite.visible = !!active;
  if (!active) return;
  bar.sprite.position.set(unit.x, floor + height + 17, unit.y);
  const simT = typeof Sim !== 'undefined' ? Sim.t : 0;
  const tier = Math.min(3, Math.max(1, unit.chargeTier || 1));
  const burstOn = simT < (unit.burstT || 0);
  const broken = simT < (unit.chargeBreakT || 0);
  const prog = burstOn ? 1 : Math.max(0, Math.min(1, 1 - (unit.castT - simT) / (unit.castDur || 1.5)));
  const key = Math.round(prog * 24) + '|' + tier + '|' + (burstOn ? 1 : 0) + '|' + (broken ? 1 : 0);
  if (key === bar.lastKey) return;
  bar.lastKey = key;
  const ctx = bar.context;
  ctx.clearRect(0, 0, 64, 12);
  ctx.fillStyle = 'rgba(0,0,0,.74)';
  ctx.fillRect(0, 0, 64, 12);
  const fire = unit.castStyle === 'fire';
  const cols = broken ? ['#ff5544', '#ff5544', '#ff5544']
    : ['#9adfca', fire ? '#ffb35c' : '#67E8C8', fire ? '#ff7a3c' : '#aef2c9'];
  for (let i = 0; i < 3; i++) {
    const segFull = burstOn || prog >= (i + 1) / 3;
    ctx.globalAlpha = i === 2 ? (burstOn || segFull ? 1 : 0.35) : (segFull ? (i === 0 ? 0.55 : 0.85) : 0.3);
    ctx.fillStyle = cols[i];
    if (segFull) ctx.fillRect(2 + i * 20, 2, 19, 8);
    else if (prog > i / 3) ctx.fillRect(2 + i * 20, 2, Math.max(1, Math.round((prog - i / 3) * 60)), 8);
  }
  ctx.globalAlpha = 1;
  /* 0.5s / 1.0s 两个档位刻度 */
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.fillRect(21, 2, 1, 8);
  ctx.fillRect(41, 2, 1, 8);
  if (broken) { ctx.globalAlpha = 0.45; ctx.fillStyle = '#ff5544'; ctx.fillRect(0, 0, 64, 12); ctx.globalAlpha = 1; }
  if (burstOn) {
    ctx.fillStyle = '#ffe98a';
    ctx.font = 'bold 9px ui-monospace,monospace';
    ctx.textAlign = 'center';
    ctx.fillText('满蓄力', 32, 10);
  }
  bar.texture.needsUpdate = true;
}

/* 范围圈：治疗职业的治疗射程圈（绿，读条治疗时加亮）+ 远程的攻击射程圈
   （淡，常驻）。2D 的 drawHealRange 迁移时漏了，这里按同样的视觉语言还原。
   几何按单位懒创建：半径恒定，建一次就够。 */
function makeRangeRing(radius, color, opacity) {
  const r = Math.max(10, radius);
  const geometry = new THREE.RingGeometry(r - 1.6, r, 56).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 12;
  mesh.visible = false;
  return { mesh, geometry, material, radius: r };
}

function poseState(unit, time) {
  return {
    x: unit.x, z: unit.y, time, yaw: unit.side === 'p' ? 0.9 : 0.9 - Math.PI,
    stride: 0, gait: 0, revivedAt: -Infinity, wasDead: unit.dead,
  };
}

const BOW = { grip: 'bow' };
const STAFF = { grip: 'staff' };

export function defaultEquipment(unit, form) {
  const loadout = meleeLoadout(unit);
  if (loadout.grip === 'twoHanded') return loadout;
  if (unit.role === 'ranged' || form === 'robe') return HUNTERS.has(unit.cls) ? BOW : STAFF;
  return loadout;
}

export class UnitFigures {
  constructor(scene, capacity, { modelFor = modelOverride, equipmentFor, showIndicators = true } = {}) {
    this.modelFor = modelFor;
    this.equipmentFor = equipmentFor;
    this.showIndicators = showIndicators;
    this.scene = scene;
    this.views = new Map();
    this.geometries = {
      block: new THREE.BoxGeometry(1, 1, 1),
      head: new THREE.IcosahedronGeometry(1, 0),
      shield: new THREE.CylinderGeometry(1, 1, 1, 6),
      taper: new THREE.CylinderGeometry(0.51, 1, 1, 6),
      ring: new THREE.RingGeometry(8.8, 10.1, 24).rotateX(-Math.PI / 2),
    };
    this.opaqueMaterial = new THREE.MeshLambertMaterial();
    this.stealthMaterial = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.42, depthWrite: false });
    this.spiritMaterial = new THREE.MeshLambertMaterial({
      transparent: true, opacity: 0.64, depthWrite: false, emissive: 0x1f7899, emissiveIntensity: 0.45,
    });
    this.ringMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.88, depthWrite: false });
    this.root = new THREE.Object3D();
    this.pivot = new THREE.Object3D();
    this.part = new THREE.Object3D();
    this.weapon = new THREE.Object3D();
    this.grip = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();
    this.color = new THREE.Color();
    this.white = new THREE.Color(0xffffff);
    this.configureBatches(capacity);
  }

  configureBatches(capacity) {
    for (const mesh of this.meshes || []) {
      this.scene.remove(mesh);
      mesh.dispose();
    }
    this.meshes = [];
    this.capacity = capacity;
    const add = (shape, material, label) => {
      const mesh = new THREE.InstancedMesh(this.geometries[shape], material, capacity * MAX_PARTS[shape]);
      mesh.name = `unit-figure-${label}-${shape}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = material === this.opaqueMaterial;
      mesh.receiveShadow = shape !== 'ring';
      this.meshes.push(mesh);
      this.scene.add(mesh);
      return mesh;
    };
    const solid = {}, stealth = {}, spirit = {};
    for (const shape of ['block', 'head', 'shield', 'taper']) {
      solid[shape] = add(shape, this.opaqueMaterial, 'solid');
      stealth[shape] = add(shape, this.stealthMaterial, 'stealth');
      if (shape !== 'shield') spirit[shape] = add(shape, this.spiritMaterial, 'spirit');
    }
    this.solid = solid;
    this.stealth = stealth;
    this.spirit = spirit;
    this.rings = add('ring', this.ringMaterial, 'team');
  }

  append(mesh, matrix, color) {
    const index = mesh.count++;
    mesh.setMatrixAt(index, matrix);
    mesh.setColorAt(index, color);
  }

  drawPart(batch, parent, shape, tint, x, y, z, w, h, d, rx = 0, rz = 0) {
    this.part.position.set(x, y, z);
    this.part.scale.set(w, h, d);
    this.part.rotation.set(rx, 0, rz);
    this.part.updateMatrix();
    this.matrix.multiplyMatrices(parent, this.part.matrix);
    this.color.set(tint).lerp(this.white, this.hitFlash).multiplyScalar(this.shade);
    this.append(batch[shape], this.matrix, this.color);
  }

  setPivot(x, y, z, swing, spread = 0, turn = 0) {
    this.pivot.position.set(x, y, z);
    this.pivot.rotation.set(swing, turn, spread);
    this.pivot.scale.setScalar(1);
    this.pivot.updateMatrix();
    this.pivot.matrixWorld.multiplyMatrices(this.root.matrix, this.pivot.matrix);
    return this.pivot.matrixWorld;
  }

  updatePose(unit, state, time) {
    const elapsed = Math.max(0, time - state.time);
    const dx = unit.x - state.x, dz = unit.y - state.z;
    const distance = Math.hypot(dx, dz);
    const reviving = state.wasDead && !unit.dead;
    if (reviving) {
      state.revivedAt = time;
      state.gait = state.stride = 0;
    }
    const target = unit.castTgt || unit.castFriends?.find(friend => friend !== unit && !friend.dead) || unit.tgt;
    const aim = target && !target.dead && (unit.kiting || unit.castKind || unit.state === 'fight');
    const move = !unit.dead && !reviving && distance >= 0.12 && distance < 40;
    if (!unit.dead) {
      const tx = aim ? target.x - unit.x : dx, tz = aim ? target.y - unit.y : dz;
      if (unit.manualYaw !== undefined) {
        state.yaw = unit.manualYaw;
      } else if ((aim || move) && tx * tx + tz * tz > 0.01) {
        const difference = Math.atan2(tx, tz) - state.yaw;
        state.yaw += Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, elapsed * 18);
      }
      if (move) {
        const forward = dx * Math.sin(state.yaw) + dz * Math.cos(state.yaw);
        state.stride += distance * (forward < 0 ? -0.27 : 0.27);
      }
      state.gait = THREE.MathUtils.lerp(state.gait, move ? 1 : 0, Math.min(1, elapsed * 16));
    }
    Object.assign(state, {
      x: unit.x, z: unit.y, time, wasDead: unit.dead,
    });
  }

  drawUnit(unit, state, time, floor, appearance, outfit, chase) {
    if (unit.dead && unit.deadT >= 1.6) return;
    const team = TEAM[unit.side];
    const form = state.form;
    const batch = unit.stealth && !unit.dead ? this.stealth : form === 'wolf' ? this.spirit : this.solid;
    const fall = unit.dead ? THREE.MathUtils.smoothstep(unit.deadT, 0, 0.38) : 0;
    const revive = THREE.MathUtils.smoothstep(time - state.revivedAt, 0, 0.22);
    const stride = unit.dead ? 0 : Math.sin(state.stride) * state.gait;
    const mounted = unit.mounted && !unit.dead;
    const casting = !unit.dead && unit.castKind;
    /* 坐姿吃喝：state='food' 时强制原地坐姿 —— 禁止站立进食，
       并绑定轻微休闲动画（呼吸起伏），杜绝僵硬静止。
       任何战斗/位移/开旗都会让 unit.state 变掉，姿态下一帧自动切走。 */
    const eating = !unit.dead && unit.state === 'food';
    const humanoid = form === 'humanoid' || form === 'robe';
    const loadout = (humanoid && (outfit?.weaponLoadout || appearance?.equipment)) || defaultEquipment(unit, form);
    const color = form === 'wolf' ? undefined : appearance?.color;
    const strike = unit.dead || casting || mounted ? null : unit.weaponStrike;
    const motion = strikeMotion(strike, time, loadout.grip);
    this.hitFlash = !unit.dead && unit.hitFlash > 0 ? 0.63 : 0;
    this.shade = unit.dead ? 1 - fall * 0.52 : 1;
    this.root.position.set(unit.x, floor + fall * 3.6, unit.y);
    const yaw = unit.manualYaw ?? (motion.force > 0 ? strike.yaw : state.yaw);
    this.root.rotation.set(-fall * Math.PI / 2, yaw, -0.15 * motion.sweep, 'YXZ');
    if (eating) {
      /* 重心下坐 + 轻微呼吸起伏；人形坐得深（腿折向前），异形浅坐趴歇 */
      const breathe = Math.sin(time * 2.1 + unit.id * 1.7) * 0.45;
      const sitDepth = form === 'bear' || form === 'cat' || form === 'wolf'
        || form === 'moonkin' || form === 'dracthyr' || form === 'tree' ? 3.2 : 7.4;
      this.root.position.y -= sitDepth - breathe * 0.4;
      this.root.rotation.set(-0.14, yaw, 0, 'YXZ');
    }
    const scale = modelScale(form, appearance);
    if (mounted) {
      const bounce = Math.cos(state.stride * 2) * state.gait * 1.15;
      this.root.position.y += bounce;
      this.root.scale.setScalar(1);
      this.root.updateMatrix();
      this.drawMount(batch, unit.side, team, state.stride, state.gait);
      this.root.position.y += riderLift(form, appearance);
    }
    const rise = 0.72 + 0.28 * revive;
    this.root.scale.set(scale, scale * rise, scale);
    this.root.updateMatrix();
    switch (form) {
      case 'bear':
      case 'cat':
      case 'wolf':
        drawQuadruped(this, batch, form, stride, team, motion.force, color);
        break;
      case 'moonkin': {
        const duration = CLASSES.bdruid.skills.burst.burstT;
        const flare = !unit.dead && unit.burstT - time > duration - 0.85;
        drawMoonkin(this, batch, stride, casting, team, flare, time, color);
        break;
      }
      case 'dracthyr':
        drawDracthyr(this, batch, stride, casting, team,
          unit.cls === 'devastation' ? 'red' : 'teal', color);
        break;
      case 'tree':
        drawTree(this, batch, stride, casting, team, color);
        break;
      default:
        this.drawHumanoid(unit, batch, mounted ? 0 : stride, casting, loadout, motion, team,
          form === 'robe', color, outfit, mounted, eating ? time : 0);    }
    if (chase) {
      const top = this.root.position.y + formHeight(form, appearance) * rise;
      return { x: unit.x, y: this.root.position.y + EYE_HEIGHT[form] * this.root.scale.y, z: unit.y,
        yaw, height: top - floor, top };
    }
  }

  drawMount(batch, side, team, phase, gait) {
    const { coat, mane, muzzle, metal } = STEED_COATS[side];
    const body = this.root.matrix;
    this.drawPart(batch, body, 'head', coat, 0, 15.2, -1, 6.8, 6.2, 14.5);
    this.drawPart(batch, body, 'head', coat, 0, 17.8, 8.7, 5.0, 6.6, 6.2);
    this.drawPart(batch, body, 'head', coat, 0, 22.0, 11.4, 3.65, 7.25, 4.45, 0.43);
    this.drawPart(batch, body, 'head', mane, 0, 23, 8.9, 2.65, 7.1, 3.25, 0.54);
    this.drawPart(batch, body, 'head', coat, 0, 27, 15.2, 3.65, 4.1, 5.4, -0.55);
    this.drawPart(batch, body, 'head', muzzle, 0, 24.5, 19.1, 3.0, 2.45, 3.4);
    this.drawPart(batch, body, 'block', team, 0, 20.1, -3, 11.1, 1.5, 11);
    this.drawPart(batch, body, 'block', mane, 0, 21.8, -3, 7.8, 2, 8.2);
    this.drawPart(batch, body, 'head', mane, 0, 13.3, -15.4, 1.9, 6.0, 2.35, 0.66, Math.sin(phase) * gait * 0.32);
    for (const flank of [-1, 1]) {
      this.drawPart(batch, body, 'taper', mane, flank * 1.95, 31, 13.2, 1.12, 4.1, 1.45, -0.18, -flank * 0.24);
      this.drawPart(batch, body, 'block', 0x241a18, flank * 3.3, 27.9, 17.2, 0.58, 0.95, 1.25);
      this.drawPart(batch, body, 'block', mane, flank * 3.1, 25.7, 17.1, 0.55, 0.85, 7.2, -0.54);
      this.drawPart(batch, body, 'block', team, flank * 5.6, 16.7, -3.7, 0.8, 5.8, 10.3, 0, flank * 0.18);
      this.drawPart(batch, body, 'head', metal, flank * 5.95, 17.2, -3.65, 0.6, 1.3, 1.3);
      for (const end of [-1, 1]) {
        const swing = Math.sin(phase * 0.84 + flank * 1.2 + end * 1.9) * gait;
        const leg = this.setPivot(flank * 4.05, 13.4, end * 8.5, swing * 0.67);
        this.drawPart(batch, leg, 'taper', coat, 0, -3.3, 0, 3.5, 7, 3.3, 0, Math.PI);
        this.drawPart(batch, leg, 'block', mane, 0, -9.2, -0.35 + swing * 0.7, 1.9, 6.0, 2.1, -swing * 0.24);
        this.drawPart(batch, leg, 'block', 0x28232a, 0, -12.2, 0.45, 2.9, 2.1, 3.4);
      }
    }
  }

  drawHumanoid(unit, batch, stride, casting, loadout, motion, team, robe, color, outfit = EMPTY_OUTFIT, mounted = false, eatingTime = 0) {
    const eating = eatingTime > 0;
    const eatLift = eating ? Math.max(0, Math.sin(eatingTime * 2.4 + unit.id * 0.9)) : 0;    const role = unit.role;
    const width = robe ? 8.6 : role === 'melee' ? 10.8 : role === 'scout' ? 7.8 : 9.2;
    const armor = color ?? CLASSES[unit.cls]?.color ?? CLASSES.warrior.color;
    const { head, shoulder, back, chest, hands, legs } = outfit;
    const body = this.root.matrix;
    this.drawPart(batch, body, 'block', chest?.color ?? armor, 0, 18.4, 0, width, 10.6, 6.6);
    if (chest) this.drawPart(batch, body, 'taper', chest.trim, 0, 19.1, 3.46, width * 0.29, 3.8, 0.5, 0, Math.PI);
    this.drawPart(batch, body, 'block', BELT, 0, 12.6, 0, width * 0.88, 2.4, 7.25);
    if (robe) this.drawPart(batch, body, 'block', 0xd2b480, 0, 12.7, 3.8, 2.25, 2.25, 0.75);
    /* 低头小口吃/喝：头随进食节奏轻轻点两下，不再是木头人 */
    this.drawPart(batch, body, 'head', FACE, 0, 26.4 - eatLift * 1.1, 0.2 + eatLift * 0.75, 3.7, 4.1, 3.7);
    this.drawPart(batch, body, 'block', LEATHER, 0, 27.1, 3.32, 4.2, 1.15, 0.55);
    if (head) {
      this.drawPart(batch, body, 'head', head.color, 0, 28.1, -0.3, 4.1, 3.15, 4.15);
      this.drawPart(batch, body, 'block', head.trim, 0, 28.4, 3.05, 5.5, 0.85, 1.0);
    }
    if (back) {
      this.drawPart(batch, body, 'taper', back.color, 0, 14.0, -4.3, width * 0.58, 17.0, 1.35, -0.09 - stride * 0.12);
      this.drawPart(batch, body, 'taper', back.trim, 0, 6.25, -4.95 - stride, width * 0.56, 1.35, 1.39, -0.09 - stride * 0.12);
    }
    if (robe && !mounted) {
      this.drawPart(batch, body, 'taper', legs?.color ?? armor, 0, 7.4, 0, 7.2, 13.7, 5.9, stride * 0.06);
      this.drawPart(batch, body, 'taper', legs?.trim ?? team, 0, 1.45, 0, 7.35, 1.65, 6.05);
    }

    const twoHanded = !mounted && loadout.grip === 'twoHanded';
    const rangedWeapon = RANGED_HANDHELD.has(loadout.weapon);
    if (twoHanded) {
      if (rangedWeapon) {
        this.weapon.position.set(0.5, casting ? 20.2 : 17.6, 6.7);
        this.weapon.rotation.set(casting ? Math.PI / 2 : 1.87, 0, -0.12);
      } else {
        this.weapon.position.set(1.6 + motion.sweep * 2.8, 15.8 + motion.force * 2.9, 4.6 + motion.force * 3.3);
        this.weapon.rotation.set(0.28 + motion.force * 1.1, -motion.sweep * 0.95, -0.35 + motion.sweep * 0.7);
      }
      this.weapon.updateMatrix();
      this.weapon.matrixWorld.multiplyMatrices(body, this.weapon.matrix);
      this.drawWeapon(batch, this.weapon.matrixWorld, loadout.weapon, true, loadout.main);
    }
    for (const side of [-1, 1]) {
      const legSwing = eating ? -1.32 + Math.sin(eatingTime * 1.6 + unit.id) * 0.05
        : side * stride * 0.47;
      const leg = mounted ? this.setPivot(side * 5.3, 11.8, 0, -0.49, side * 0.24)
        : this.setPivot(side * 2.9, 11.8, 0, legSwing);
      if (!robe || mounted) {        this.drawPart(batch, leg, 'block', legs?.color ?? armor, 0, -4.2, 0, 4, 8.8, 4.1);
        if (legs) this.drawPart(batch, leg, 'taper', legs.trim, 0, -4.85, 2.08, 1.75, 2.25, 0.6);
      }
      this.drawPart(batch, leg, 'block', LEATHER, 0, -10.25, 1.0, 4.2, 2.9, 5.5);

      const shoulderX = side * (width / 2 + 0.72);
      const leadHand = loadout.grip === 'single' || loadout.grip === 'shield' ? 1 : motion.hand;
      const attack = side === leadHand ? motion.force : motion.force * (loadout.grip === 'shield' ? 0.45 : 0.23);
      const armPitch = mounted ? -1.12 : casting ? -1.02
        : eating ? (side === 1 ? -0.5 - eatLift * 1.05 : -0.24 + Math.sin(eatingTime * 1.3) * 0.05)
        : -side * stride * 0.38 - attack * 1.42;      const arm = twoHanded ? this.setGripArm(shoulderX, side, rangedWeapon) :
        this.setPivot(shoulderX, 22, attack * 1.6, armPitch, side * (0.12 - attack * 0.41), side * motion.sweep * 0.36);
      const pad = !robe && role === 'melee' ? 4.6 : 3.7;
      this.drawPart(batch, arm, 'block', team, 0, -0.1, 0, pad, 3.25, 5.1);
      if (shoulder) {
        const heavyPad = shoulder.armorType === 'mail' || shoulder.armorType === 'plate';
        this.drawPart(batch, arm, 'taper', shoulder.color, side * 0.38, 0.75, 0, pad * 0.65, heavyPad ? 4.0 : 2.5, 3.1, 0, side * -0.22);
        this.drawPart(batch, arm, 'block', shoulder.trim, side * 0.48, 0.2, 2.75, pad * 0.65, 0.75, 0.65);
      }
      if (robe) this.drawPart(batch, arm, 'taper', armor, 0, -4.35, 0, 2.25, 7, 2.3);
      else this.drawPart(batch, arm, 'block', LEATHER, 0, -4.25, 0, 3.1, 6.25, 3.55);
      this.drawPart(batch, arm, 'block', hands?.color ?? FACE, 0, -8.15, 0, 2.6, 2.15, 2.6);
      if (hands) this.drawPart(batch, arm, 'block', hands.trim, 0, -8.4, 1.35, 1.75, 0.7, 0.45);
      if (!mounted && !twoHanded) this.drawEquipment(batch, arm, side, team, loadout, eating);    }
  }

  setGripArm(shoulderX, side, ranged) {
    this.pivot.position.set(shoulderX, 22, 0);
    if (ranged) this.grip.set(side * 0.8, side === -1 ? 3.6 : -2.65, 0.45);
    else this.grip.set(0, side * 1.25, 0);
    this.grip.applyMatrix4(this.weapon.matrix).sub(this.pivot.position);
    this.pivot.scale.set(1, this.grip.length() / 8.15, 1);
    this.pivot.quaternion.setFromUnitVectors(ARM_DOWN, this.grip.normalize());
    this.pivot.updateMatrix();
    this.pivot.matrixWorld.multiplyMatrices(this.root.matrix, this.pivot.matrix);
    return this.pivot.matrixWorld;
  }

  drawEquipment(batch, arm, side, team, loadout, eating) {
    const { main, off } = loadout;
    if (loadout.grip === 'bow' || loadout.grip === 'staff') {
      if (side === 1 && loadout.grip === 'bow') {
        const wood = main?.color ?? 0xb57b46;
        this.drawPart(batch, arm, 'block', wood, 1.9, -7.5, 1.9, 1.25, 6.3, 1.55);
        this.drawPart(batch, arm, 'block', wood, 0.8, -3, 1.9, 1.20, 5.2, 1.55, 0, 0.46);
        this.drawPart(batch, arm, 'block', wood, 0.8, -12, 1.9, 1.20, 5.2, 1.55, 0, -0.46);
        this.drawPart(batch, arm, 'block', main?.trim ?? 0xdac497, -0.25, -7.5, 1.9, 0.50, 13, 0.55);
        if (main) this.drawPart(batch, arm, 'head', main.trim, 1.9, -7.5, 2.7, 0.9, 1.65, 0.7);
      } else if (side === 1) {
        this.drawPart(batch, arm, 'block', main?.color ?? 0x916a40, 1.35, -6.0, 1.5, 1.25, 19, 1.25, -0.19);
        this.drawPart(batch, arm, 'head', main?.trim ?? 0xb7e2e4, 1.35, 3.65, -0.25, 2.05, 2.5, 2.05);
      }
    } else if (loadout.grip === 'shield' && side === -1) {
      this.drawPart(batch, arm, 'shield', off?.color ?? STEEL, -0.8, -5.3, 2.9, 5.0, 1.6, 6.4, Math.PI / 2);
      this.drawPart(batch, arm, 'shield', off?.trim ?? team, -0.8, -5.3, 3.8, 3.85, 0.55, 5.15, Math.PI / 2);
      if (off) this.drawPart(batch, arm, 'head', off.color, -0.8, -5.3, 4.3, 1.6, 2.1, 0.7);
    } else if (off?.grip === 'focus' && side === -1) {
      this.drawPart(batch, arm, 'taper', off.color, 0, -9.1, 1.5, 1.95, 1.25, 1.95, Math.PI);
      this.drawPart(batch, arm, 'head', off.trim, 0, -10.6, 1.65, 1.85, 1.95, 1.85);
    } else if (loadout.weapon && !eating && (side === 1 || loadout.grip === 'dual')) {
      /* 吃喝时手里的武器先收起来，别举着剑往嘴里塞 */
      const item = side === 1 ? main : off;
      this.weapon.position.set(side * 0.5, -8.15, 0.9);
      this.weapon.rotation.set(-2.65, 0, side * 0.21);
      this.weapon.updateMatrix();
      this.weapon.matrixWorld.multiplyMatrices(arm, this.weapon.matrix);
      this.drawWeapon(batch, this.weapon.matrixWorld, item?.model ?? loadout.weapon, false, item);
    }
  }

  drawWeapon(batch, matrix, type, heavy, item) {
    const size = heavy ? 1.52 : 1;
    const hilt = item?.color ?? BELT;
    const metal = item?.trim ?? STEEL;
    if (RANGED_HANDHELD.has(type)) {
      this.drawRangedWeapon(batch, matrix, type, hilt, metal);
      return;
    }
    if (type === 'polearm') {
      this.drawPart(batch, matrix, 'block', hilt, 0, 0, 0, 1.15, 24, 1.15);
      this.drawPart(batch, matrix, 'block', metal, 0, 11.6, 0, 2.35, 1.7, 1.6);
      this.drawPart(batch, matrix, 'taper', metal, 0, 15.1, 0, 2.35, 6.4, 0.85);
      return;
    }
    if (type === 'fist') {
      this.drawPart(batch, matrix, 'block', hilt, 0, 0.25, 1.05, 3.35, 2.65, 1.35);
      for (const x of [-1.05, 0, 1.05]) {
        this.drawPart(batch, matrix, 'taper', metal, x, 1.95 + (x === 0 ? 0.55 : 0), 1.45, 0.64, 3.25, 0.65, 0.24);
      }
      return;
    }
    if (type === 'wand') {
      this.drawPart(batch, matrix, 'block', hilt, 0, 1.65, 0, 0.9, 6.25, 0.9);
      this.drawPart(batch, matrix, 'taper', metal, 0, 4.05, 0, 1.3, 1.4, 1.3, Math.PI);
      this.drawPart(batch, matrix, 'head', metal, 0, 5.45, 0, 1, 1.45, 1);
      return;
    }
    this.drawPart(batch, matrix, 'block', hilt, 0, 0, 0, 1.4, 4.5 * size, 1.4);
    if (type === 'axe' || type === 'mace') {
      const reach = 9 * size;
      this.drawPart(batch, matrix, 'block', item?.color ?? LEATHER, 0, reach * 0.46, 0, 1.2, reach, 1.15);
      if (type === 'axe') {
        this.drawPart(batch, matrix, 'taper', metal, 1.7 * size, reach, 0, 3.2 * size, 4.3 * size, 0.85, 0, -0.22);
      } else {
        this.drawPart(batch, matrix, 'head', metal, 0, reach, 0, 3.25 * size, 3.5 * size, 3.1 * size);
      }
      return;
    }
    if (type === 'glaive') {
      this.drawPart(batch, matrix, 'block', metal, 1.25, 3.6, 0, 2.1, 8.4, 1.0, 0, -0.55);
      this.drawPart(batch, matrix, 'block', metal, 1.3, -3.6, 0, 2.1, 8.4, 1.0, 0, 0.55);
      return;
    }
    const length = type === 'dagger' ? 4.65 : 8.9 * size;
    this.drawPart(batch, matrix, 'block', hilt, 0, 2, 0, 3.7 * size, 1.0, 1.55);
    this.drawPart(batch, matrix, 'block', metal, 0, 2.45 + length / 2, 0, 1.8 * size, length, 0.9);
    this.drawPart(batch, matrix, 'taper', metal, 0, 3.4 + length, 0, 0.95 * size, 1.9, 0.55);
  }

  drawRangedWeapon(batch, matrix, type, body, accent) {
    this.drawPart(batch, matrix, 'block', body, 0, 0, 0, 2.1, 11, 2.4);
    this.drawPart(batch, matrix, 'block', body, 0, -5.5, 0.85, 2.3, 3.2, 3.5, 0.2);
    if (type === 'gun') {
      this.drawPart(batch, matrix, 'block', accent, 0, 4.25, -0.55, 2.55, 7.9, 2.55);
      this.drawPart(batch, matrix, 'taper', body, 0, 8.2, -0.55, 1.8, 1.5, 1.8, Math.PI);
      return;
    }
    for (const side of [-1, 1]) {
      this.drawPart(batch, matrix, 'block', accent, side * 2.8, 3.9, 0, 6.05, 1.3, 1.35, 0, -side * 0.23);
      this.drawPart(batch, matrix, 'block', body, side * 3, 1.55, 0.05, 6.1, 0.38, 0.38, 0, side * 0.53);
    }
  }

  drawTeamRing(unit, floor, team, elevationAt) {
    const xSlope = (elevationAt(unit.x + 4, unit.y, unit) - elevationAt(unit.x - 4, unit.y, unit)) / 8;
    const zSlope = (elevationAt(unit.x, unit.y + 4, unit) - elevationAt(unit.x, unit.y - 4, unit)) / 8;
    this.part.position.set(unit.x, floor + 0.8, unit.y);
    this.part.scale.set(1, 1, 1);
    this.part.rotation.set(Math.atan(THREE.MathUtils.clamp(-zSlope, -0.65, 0.65)), 0,
      Math.atan(THREE.MathUtils.clamp(xSlope, -0.65, 0.65)));
    this.part.updateMatrix();
    this.color.set(team).multiplyScalar(unit.stealth ? 0.5 : 1);
    this.append(this.rings, this.part.matrix, this.color);
  }

  /* 范围圈逐帧：治疗圈 + 远程攻击圈，懒创建、跟着单位贴地。 */
  updateRangeRings(view, unit, floor, time) {
    const cls = CLASSES[unit.cls] || CLASSES.warrior;
    const heal = cls.skills && cls.skills.heal;
    /* 治疗射程圈：官方 40 码；正在读条治疗时加亮闪烁 */
    if (heal && !view.healRing) {
      view.healRing = makeRangeRing(heal.range || HEAL_RANGE, 0x8fe4a6, 0.10);
      this.scene.add(view.healRing.mesh);
    }
    if (view.healRing) {
      const casting = !unit.dead && unit.castKind === 'heal';
      view.healRing.mesh.visible = !unit.dead;
      if (!unit.dead) {
        view.healRing.mesh.position.set(unit.x, floor + 0.9, unit.y);
        view.healRing.material.opacity = casting ? 0.30 + Math.sin(time / 200) * 0.08 : 0.10;
      }
    }
    /* 远程攻击射程圈：淡白常驻，让「够不够得着」一眼可见 */
    if (unit.role === 'ranged' && !view.atkRing) {
      view.atkRing = makeRangeRing(unit.range, 0xf0e6c8, 0.085);
      this.scene.add(view.atkRing.mesh);
    }
    if (view.atkRing) {
      view.atkRing.mesh.visible = !unit.dead;
      if (!unit.dead) view.atkRing.mesh.position.set(unit.x, floor + 0.9, unit.y);
    }
  }

  drawWolfPack(totem, time, elevationAt) {    this.hitFlash = 0;
    this.shade = 1;
    for (const side of [-1, 1]) {
      const phase = time * 4.5 + side;
      const x = totem.x + side * 9.5 + Math.sin(phase) * 1.6;
      const z = totem.y + side * 3.7 + Math.cos(phase) * 2.2;
      this.root.position.set(x, elevationAt(x, z, totem), z);
      this.root.rotation.set(0, (totem.side === 'p' ? 0.96 : 0.96 - Math.PI) + side * 0.24, 0);
      this.root.scale.setScalar(0.75);
      this.root.updateMatrix();
      drawQuadruped(this, this.spirit, 'wolf', Math.sin(phase) * 0.46, TEAM[totem.side]);
    }
  }

  sync(units, time, elevationAt, totems = [], chaseUnit = null, chaseLift = 0) {
    const wolfPacks = totems.filter(totem => totem.kind === 'wolves' && totem.hp > 0 && time < totem.until);
    const capacity = units.length + wolfPacks.length * 2;
    if (capacity > this.capacity) this.configureBatches(Math.max(capacity, this.capacity * 2));
    for (const mesh of this.meshes) mesh.count = 0;
    const active = new Set(units);
    for (const [unit, view] of this.views) {
      if (active.has(unit)) continue;
      this.scene.remove(view.bar.sprite);
      view.bar.texture.dispose();
      view.bar.sprite.material.dispose();
      if (view.capBar) {
        this.scene.remove(view.capBar.sprite);
        view.capBar.texture.dispose();
        view.capBar.sprite.material.dispose();
      }
      if (view.resBar) {
        this.scene.remove(view.resBar.sprite);
        view.resBar.texture.dispose();
        view.resBar.sprite.material.dispose();
      }
      if (view.chargeBar) {
        this.scene.remove(view.chargeBar.sprite);
        view.chargeBar.texture.dispose();
        view.chargeBar.sprite.material.dispose();
      }
      for (const key of ['healRing', 'atkRing']) {
        const ring = view[key];
        if (ring) {
          this.scene.remove(ring.mesh);
          ring.geometry.dispose();
          ring.material.dispose();
        }
      }
      this.views.delete(unit);
    }
    let chasePose = null;
    for (const unit of units) {
      let view = this.views.get(unit);
      if (!view) {
        view = { state: poseState(unit, time), bar: makeHealthBar(), capBar: makeCapBar(), resBar: makeResBar(), chargeBar: makeChargeBar() };
        this.scene.add(view.bar.sprite);
        this.scene.add(view.capBar.sprite);
        this.scene.add(view.resBar.sprite);
        this.scene.add(view.chargeBar.sprite);
        this.views.set(unit, view);
      }
      const floor = elevationAt(unit.x, unit.y, unit);
      this.updatePose(unit, view.state, time);
      const appearance = this.modelFor(unit.cls);
      if (!unit.dead || !view.state.form) view.state.form = unitForm(unit, time, appearance);
      const chase = unit === chaseUnit;
      const pose = this.drawUnit(unit, view.state, time, floor + (chase ? chaseLift : 0),
        appearance, this.equipmentFor?.(unit), chase);
      if (chase) chasePose = pose;
      if (!this.showIndicators) continue;
      const height = unitModelHeight(unit, time, appearance, view.state.form);
      if (chaseUnit) {
        if (unit.side !== chaseUnit.side) updateHealthBar(view.bar, unit, floor, height, true);
        else view.bar.sprite.visible = false;
        view.capBar.sprite.visible = view.resBar.sprite.visible = view.chargeBar.sprite.visible = false;
        if (view.healRing) view.healRing.mesh.visible = false;
        if (view.atkRing) view.atkRing.mesh.visible = false;
        continue;
      }
      if (!unit.dead) this.drawTeamRing(unit, floor, TEAM[unit.side], elevationAt);
      updateHealthBar(view.bar, unit, floor, height);
      updateCapBar(view.capBar, unit, floor, height);
      updateResBar(view.resBar, unit, floor, height);
      updateChargeBar(view.chargeBar, unit, floor, height);
      this.updateRangeRings(view, unit, floor, time);
    }
    for (const pack of wolfPacks) this.drawWolfPack(pack, time, elevationAt);
    for (const mesh of this.meshes) {
      if (mesh.count === 0) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
    return chasePose;
  }
}
