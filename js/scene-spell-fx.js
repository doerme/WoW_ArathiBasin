import * as THREE from '../lib/three/three.module.min.js';
import { Rng } from '../lib/pixelfx/core/math.js';
import { createPixelSprite } from './pixel-animation.js';

export const TYPHOON_DURATION = 0.7;
export const FREEZE_ZONE = { effect: 'freeze-zone' };
export const WHIRLWIND = { effect: 'model/whirlwind' };
export const BLIZZARD = { effect: 'model/blizzard' };
export const PENANCE_HAMMER = { effect: 'model/penance-hammer' };
export const HOLY_STORM = { effect: 'model/holy-storm' };
export const HOLY_STORM_DURATION = 0.6;   // 旋风沿 20 码弹道推进的行进时长

/* --- 审判投掷锤（惩戒骑 20 码远程弹道）：中号金色圣锤代替通用弹丸 ---
   锤头宽面朝飞行方向、亮箍贴锤头、短柄在后；渲染层让整把锤绕「弹道×竖直」的
   水平横轴竖面翻滚（扔出去的战锤姿态，翻滚面垂直于地面）。
   支点=整体长度的中点（头顶 10.25 / 柄尾 −10.25 关于原点对称），锤头引路（+Y 对齐弹道）。 */
export function createThrownHammer() {
  const gold = 0xffdf8a, pale = 0xfff6d8;
  const mat = c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.95,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const grp = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(8.5, 5.5, 4.8), mat(gold));
  head.position.y = 7.5;                       // 锤头在前（+Y 引路），头顶到 +10.25
  const cap = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.8, 5.4), mat(pale));
  cap.position.y = 4.3;                        // 亮箍：锤头朝目标那面的后缘
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 15, 8), mat(pale));
  handle.position.y = -2.75;                   // 短柄拖在身后，柄尾到 −10.25（与头顶配平=长度中点支点）
  grp.add(head, cap, handle);
  grp.userData.hammer = true;                  // 渲染层据此走翻滚分支+逐件销毁
  grp.userData.proj = 'hammer';
  return grp;
}

/* --- 光明利刃·横斩弧光：金色新月斩击沿弹道飞向主目标 ---
   新月面平行于地面（横斩姿态）、开口朝前；弧面立在「弹道×竖直」的竖平面里
   由渲染层做 +Y 对齐。外弧金亮、内弧淡金，全 Additive。 */
export function createBladeArc(scale = 1) {
  const gold = 0xffe9a8, pale = 0xfff6d8;
  const grp = new THREE.Group();
  /* 新月几何：圆环段烘焙进本地 YZ 平面（x=0），缺口中心对准 +Y（前向）。
     弧段 216°，缺口 144°；参数化点 (0, sinθ, −cosθ)，缺口中心 θ=1.6π →
     rotateX(−1.1π) 把缺口挪到 θ=π/2 即 +Y。 */
  const arcGeo = (R, w) => {
    const g = new THREE.TorusGeometry(R, w, 8, 40, Math.PI * 1.2);
    g.rotateY(Math.PI / 2);                    // XY 环 → YZ 环
    g.rotateX(-Math.PI * 1.1);                 // 缺口中心转到 +Y
    return g;
  };
  const outer = new THREE.Mesh(arcGeo(16, 2.4), new THREE.MeshBasicMaterial({
    color: gold, transparent: true, opacity: 0.95, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  const inner = new THREE.Mesh(arcGeo(10.5, 1.6), new THREE.MeshBasicMaterial({
    color: pale, transparent: true, opacity: 0.85, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  grp.add(outer, inner);
  grp.scale.setScalar(scale);
  grp.userData.proj = 'blade';                 // 渲染层据此走对齐分支+逐件销毁
  return grp;
}

/* 四芒星平面几何（尖角朝 +Y，外半径 R 内半径 r），星涌弹丸与溅射小星星共用 */
export function makeStarGeometry(R, r, points = 4) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? R : r;
    const a = i / (points * 2) * Math.PI * 2;
    const x = Math.sin(a) * rad, y = Math.cos(a) * rad;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

/* --- 星涌术（平衡德瞬发弹道）：冷荧光星星代替通用弹丸 ---
   四芒星本体（白芯+冰蓝描边）+ 冷光尾焰（密集光珠串连成渐隐光带）
   + 9 颗螺旋小星叠在上面；渲染层让整组绕弹道轴自旋。
   +Y 对齐弹道、尖角引路。 */
export function createStarsurgeBolt() {
  const icy = 0x9fe4ff, pale = 0xeafcff, deep = 0x5fb8f0;
  const mat = c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.95,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const grp = new THREE.Group();
  const star = new THREE.Mesh(makeStarGeometry(8, 3), mat(pale));
  const starGlow = new THREE.Mesh(makeStarGeometry(10.5, 4), mat(icy));   // 外圈冷光描边
  starGlow.material.opacity = 0.5;
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(3, 0), mat(0xffffff));  // 白芯
  /* 冷光尾焰·光珠层：18 颗沿轴拉长的小光珠从星星向后密排（间距 2.4px），
     加法发光相邻重叠 → 连成一条由亮转暗的连续焰尾（不是硬边几何锥） */
  const beads = [];
  const beadGeo = new THREE.OctahedronGeometry(1.6, 0);
  for (let i = 0; i < 18; i++) {
    const b = new THREE.Mesh(beadGeo, mat(i % 3 === 0 ? deep : icy));
    b.material.opacity = 0.5 * (1 - i / 18);
    b.scale.set(1.5 - i * 0.05, 2.4 - i * 0.06, 1.5 - i * 0.05);   // 沿轴拉长=焰流感
    b.position.y = -11 - i * 2.4;
    grp.add(b); beads.push(b);
  }
  /* 冷光尾焰·星屑层：9 颗递减小星（越远越小越淡），随机径向偏移 1.5~5px——
     绕弹道轴自旋时扫出螺旋尾迹，叠在光带上 */
  const trail = [];
  for (let i = 0; i < 9; i++) {
    const sp = new THREE.Mesh(makeStarGeometry(2.8 - i * 0.22, 1.0 - i * 0.09), mat(icy));
    sp.material.opacity = 0.8 - i * 0.065;
    const a = Math.random() * Math.PI * 2;
    const r = 1.5 + Math.random() * 3.5;
    sp.position.set(Math.cos(a) * r, -13 - i * 4.6, Math.sin(a) * r);
    trail.push(sp);
  }
  grp.add(starGlow, star, core, ...beads, ...trail);
  grp.userData.proj = 'star';                  // 渲染层据此走对齐自旋分支+逐件销毁
  return grp;
}

/* --- 星涌术命中溅射：目标身上迸出小星星四散（0.5s 抛洒回落） ---
   返回 grp + userData（vel/spin/baseOp 数组），渲染层每帧更新位置。 */
export function createStarsurgeSplash() {
  const icy = 0x9fe4ff, pale = 0xeafcff;
  const grp = new THREE.Group();
  const vel = [], spin = [], baseOp = [];
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(makeStarGeometry(3.2, 1.1),
      new THREE.MeshBasicMaterial({ color: i % 3 === 0 ? pale : icy, transparent: true, opacity: 0.95,
        depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.position.y = 1;
    const a = Math.random() * Math.PI * 2;
    const sp = 26 + Math.random() * 30;        // 水平四散速度
    vel.push(new THREE.Vector3(Math.cos(a) * sp, 30 + Math.random() * 34, Math.sin(a) * sp));
    spin.push((Math.random() - 0.5) * 16);
    baseOp.push(m.material.opacity);
    grp.add(m);
  }
  grp.userData.vel = vel; grp.userData.spin = spin; grp.userData.baseOp = baseOp;
  return grp;
}

export const HOLY_FIRE = { effect: 'model/holy-fire' };   // 光明之火：dot 存续期火纹

/* --- 光明之火（光明利刃 dot 挂身表现）：金色火圈 + 上升火星，dot 到期自动熄灭 --- */
function createHolyFire(world, group, effect, source, start) {
  const gold = 0xffc84d, pale = 0xffedb0;
  const ring = groundMesh(group, new THREE.RingGeometry(9, 11.5, 28), gold, 0, 14);
  const FLAMES = 10, TOP = 26;
  const fAng = [], fRad = [], fPh = [];
  const init = new Float32Array(FLAMES * 3);
  for (let i = 0; i < FLAMES; i++) {
    fAng.push(world.random.range(0, Math.PI * 2));
    fRad.push(3 + world.random.next() * 7);
    fPh.push(world.random.next());
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
  const flames = new THREE.Points(geo, new THREE.PointsMaterial({
    color: pale, size: 2.4, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  flames.renderOrder = 15;
  flames.frustumCulled = false;
  group.add(flames);
  const pos = geo.attributes.position;
  return {
    update(source, time) {
      if (!source) return false;
      const { point } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      const age = time - start;
      const gy = world.elevationAt(point.x, point.y, point);
      group.position.set(point.x, gy, point.y);
      const remain = Math.max(0, (source.until ?? time) - time);
      const fade = Math.min(1, age / 0.25) * Math.min(1, remain / 0.6);   // 结束前 0.6s 渐熄
      ring.place(point, world.elevationAt, time * 1.2, 0.75 + 0.25 * Math.sin(time * 5));
      ring.mesh.material.opacity = 0.5 * fade;
      flames.position.set(point.x, gy + 1, point.y);
      flames.material.opacity = 0.8 * fade;
      for (let i = 0; i < FLAMES; i++) {
        const a = fAng[i] + time * 2.2;
        const rise = (age * 18 + fPh[i] * TOP) % TOP;
        pos.setXYZ(i, Math.cos(a) * fRad[i], rise, Math.sin(a) * fRad[i]);
      }
      pos.needsUpdate = true;
    },
  };
}
const MAX_FALLING_STARS = 36;
const MAX_PIXEL_SPRITES = 40;

function fitElapsed(elapsed, duration, window) {
  if (duration <= window) return elapsed;
  // 需要压缩到瞬发窗口时，较慢的设置仍让前半段动作更慢。
  const progress = Math.min(1, elapsed / window);
  return duration * progress ** Math.sqrt(duration / window);
}

function dispose(object) {
  object.removeFromParent();
  object.traverse(child => {
    if (!child.isSprite) child.geometry?.dispose();
    child.material?.map?.dispose();
    child.material?.dispose();
  });
}

function meshFor(group, geometry, color, opacity, order) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = order;
  group.add(mesh);
  return mesh;
}

function groundMesh(group, geometry, color, opacity, order) {
  geometry.rotateX(-Math.PI / 2);
  const vertices = geometry.attributes.position;
  const flat = vertices.array.slice();
  vertices.setUsage(THREE.DynamicDrawUsage);
  const mesh = meshFor(group, geometry, color, opacity, order);
  mesh.frustumCulled = false;
  let x, y, floor, ramp, angle, size;
  return {
    mesh,
    place(point, elevationAt, heading = 0, scale = 1) {
      if (point.x === x && point.y === y && point.floor === floor && point.ramp === ramp && heading === angle && scale === size) return;
      ({ x, y, floor, ramp } = point);
      angle = heading;
      size = scale;
      const cos = Math.cos(angle) * size, sin = Math.sin(angle) * size;
      for (let i = 0; i < vertices.count; i++) {
        const vx = flat[i * 3], vz = flat[i * 3 + 2];
        const dx = vx * cos + vz * sin, dz = vz * cos - vx * sin;
        vertices.setXYZ(i, dx, elevationAt(x + dx, y + dz, point) + 0.7, dz);
      }
      vertices.needsUpdate = true;
      mesh.position.set(x, 0, y);
    },
  };
}

function createGroundZone(world, group, effect, { r, short }, start) {
  const freeze = effect === FREEZE_ZONE;
  const color = effect.color ?? (freeze ? 0x9fd8ff : 0x9dff8a);
  const size = effect.scale ?? 1, speed = effect.speed ?? 1;
  const disk = groundMesh(group, new THREE.CircleGeometry(r, 48), color, 0.15, 15);
  const rim = groundMesh(group, new THREE.RingGeometry(r * 0.93, r, 64), color, 0.55, 15);
  const beam = freeze ? null : meshFor(group,
    new THREE.CylinderGeometry(r * 0.14 * size, r * 0.30 * size, 110 * size, 20, 1, true), color, 0.12, 15);
  return {
    update(source, time) {
      if (!source) return false;
      const { point, until } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      disk.place(point, world.elevationAt);
      rim.place(point, world.elevationAt);
      const fadeWindow = short ? Math.min(0.8, (until - start) / 2) : 0.8;
      const fade = Math.min(1, (until - time) / fadeWindow);
      disk.mesh.material.opacity = 0.15 * fade;
      rim.mesh.material.opacity = 0.55 * fade;
      if (beam) {
        beam.position.set(point.x, world.elevationAt(point.x, point.y, point) + 55 * size, point.y);
        beam.material.opacity = 0.12 * fade * (0.75 + 0.25 * Math.sin((time - start) * speed / 0.11));
      }
    },
  };
}

function createWind(world, group, effect, { r, knock, short, until }, start) {
  const len = r + (knock ?? 0);
  const angle = Math.PI / 4;
  const from = -Math.PI / 2 - angle / 2;
  const inner = len * (1 - 0.1 * (effect.scale ?? 1));
  const disk = groundMesh(group, new THREE.CircleGeometry(len, 24, from, angle), effect.color ?? 0xbfe6ff, 0.20, 17);
  const rim = groundMesh(group, new THREE.RingGeometry(inner, len, 24, 1, from, angle), effect.color ?? 0xe6f6ff, 0.55, 17);
  const period = TYPHOON_DURATION / (effect.speed ?? 1);
  return {
    update(source, time) {
      if (!source) return false;
      const elapsed = time - start;
      const progress = short ? Math.min(1, fitElapsed(elapsed, period, until - start) / period) : (elapsed / period) % 1;
      const { point, dx, dy } = source;
      group.visible = progress < 1 && world.canSee(point);
      if (!group.visible) return;
      const heading = Math.atan2(dx, dy);
      const growth = 0.4 + 0.6 * progress;
      disk.place(point, world.elevationAt, heading, growth);
      rim.place(point, world.elevationAt, heading, growth);
      disk.mesh.material.opacity = 0.20 * (1 - progress);
      rim.mesh.material.opacity = 0.55 * (1 - progress);
    },
  };
}

function createStarfall(world, group, effect) {
  const stars = [];
  const scale = effect.scale ?? 1, speed = effect.speed ?? 1;
  const gold = effect.color ?? 0xffe9a8, purple = effect.color ?? 0xc9a6ff;
  let next = -Infinity;

  function drop(source, time) {
    const { point, short, r } = source;
    const angle = short ? Math.atan2(source.dy, source.dx) : world.random.range(0, 2 * Math.PI);
    const distance = r * (short ? 0.5 : Math.sqrt(world.random.next()));
    const target = { x: point.x + Math.cos(angle) * distance, y: point.y + Math.sin(angle) * distance,
      floor: point.floor, ramp: point.ramp };
    if (!world.canSee(target)) return;
    const fall = world.random.range(0.6, 0.9) / speed, ripple = 0.45 / speed;
    const window = short ? source.until - time : Infinity;
    const star = meshFor(group, new THREE.SphereGeometry(3.2, 10, 10), world.random.chance(0.7) ? gold : purple, 0, 18);
    star.scale.setScalar(scale);
    meshFor(star, new THREE.ConeGeometry(1.8, 24, 6, 1, true), purple, 0.45, 18).position.y = 15;
    const ground = world.elevationAt(target.x, target.y, target);
    stars.push({ star, point: target, ground, start: time, fall, ripple, window, ring: null });
    world.falling++;
  }

  return {
    update(source, time) {
      if (!source && !effect.original) return false;
      if (source && time >= next && world.canSee(source.point) && world.falling < MAX_FALLING_STARS) {
        drop(source, time);
        next = source.short ? Infinity : time + world.random.range(0.16, 0.28) / speed;
      }
      for (let i = stars.length - 1; i >= 0; i--) {
        const particle = stars[i];
        const { point, ground, start, fall, ripple, window } = particle;
        const elapsed = fitElapsed(time - start, fall + ripple, window);
        const visible = world.canSee(point);
        if (elapsed < fall) {
          const progress = elapsed / fall;
          const descent = 0.3 * progress + 0.7 * progress * progress;
          particle.star.visible = visible;
          particle.star.position.set(point.x, ground + 72 - 70.5 * descent, point.y);
          particle.star.material.opacity = Math.min(1, progress * 5) * 0.95;
          continue;
        }
        if (particle.star) {
          dispose(particle.star);
          particle.star = null;
          world.falling--;
        }
        const progress = (elapsed - fall) / ripple;
        if (progress >= 1) {
          if (particle.ring) dispose(particle.ring.mesh);
          stars.splice(i, 1);
          continue;
        }
        const ring = particle.ring ??= groundMesh(group, new THREE.RingGeometry(1.4, 2.6, 32), gold, 0.65, 16);
        ring.mesh.visible = visible;
        ring.place(point, world.elevationAt, 0, (1 + 5.5 * progress) * scale);
        ring.mesh.material.opacity = 0.65 * (1 - progress);
      }
      return stars.length > 0;
    },
    release() {
      for (const particle of stars) if (particle.star) world.falling--;
    },
  };
}

function createScenePixel(world, group, effect, { short, until }, start) {
  const definition = effect.pixel;
  const life = definition[4] ?? definition[0].meta.duration / definition[2];
  const window = until - start;
  let playback, used = false, last = 0;
  return {
    update(source, time) {
      if (!source) return false;
      const elapsed = short ? fitElapsed(time - start, life, window) : time - start;
      const dt = elapsed - last;
      last = elapsed;
      if (playback) {
        const { animation, texture, sprite } = playback;
        if (animation.advance(dt)) texture.needsUpdate = true;
        sprite.material.opacity = animation.opacity;
        if (animation.done) {
          dispose(sprite);
          playback = null;
          world.pixels--;
        }
      }
      const { point, r } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      if (!playback && (!short || !used && elapsed < life) && world.pixels < MAX_PIXEL_SPRITES) {
        playback = createPixelSprite(definition, { kind: 'aoe', r }, ++world.seed);
        group.add(playback.sprite);
        playback.animation.advance(short ? elapsed : 0);
        playback.sprite.material.opacity = playback.animation.opacity;
        playback.texture.needsUpdate = true;
        world.pixels++;
        used = true;
      }
      playback?.sprite.position.set(point.x, world.elevationAt(point.x, point.y, point) + 7, point.y);
    },
    release() {
      if (playback) world.pixels--;
    },
  };
}

/* --- 剑刃风暴旋风：三条螺旋刀刃带绕轴盘旋 + 地面尘环 ---
   倒漏斗螺旋条带：底部收拢贴身、顶部张开甩出（上大下小），无贴图纯几何。 */
function helixStripGeometry(phase, { turns = 4.2, height = 55, baseR = 17, topR = 48, width = 9 } = {}) {
  const segments = 30;
  const positions = [], indices = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const ang = phase + turns * Math.PI * 2 * u;
    const r = baseR + (topR - baseR) * u;
    const cx = Math.cos(ang) * r, cz = Math.sin(ang) * r;
    const y = height * u;
    /* 带宽沿螺旋切向展开，底宽顶窄 */
    const w = width * (1 - 0.55 * u) / 2;
    const tx = -Math.sin(ang), tz = Math.cos(ang);
    positions.push(cx - tx * w, y, cz - tz * w, cx + tx * w, y, cz + tz * w);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createWhirlwind(world, group, effect, source, start) {
  const steel = effect.color ?? 0xa9c5ff, pale = 0xeef5ff;
  const ribbons = [];
  for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(helixStripGeometry(i * Math.PI * 2 / 3),
      new THREE.MeshBasicMaterial({
        color: i === 1 ? pale : steel, opacity: 0, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      }));
    mesh.renderOrder = 16;
    group.add(mesh);
    ribbons.push(mesh);
  }
  const dust = groundMesh(group, new THREE.RingGeometry(30, 46, 40), steel, 0, 15);
  return {
    update(source, time) {
      if (!source) return false;
      const { point } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      /* group 不偏移（groundMesh.place 用绝对坐标定位），非贴地子件各自挂绝对位置 */
      const gy = world.elevationAt(point.x, point.y, point);
      /* 转速与 unit-figures 本体自转同频（9.5 rad/s），刀刃像是从本体抡出来的 */
      const ang = time * 9.5;
      ribbons.forEach((mesh, i) => {
        mesh.position.set(point.x, gy + 1, point.y);
        mesh.rotation.y = ang;
        const wobble = 1 + 0.06 * Math.sin(time * 7 + i * 2.1);
        mesh.scale.set(wobble, 1 + 0.05 * Math.sin(time * 5.3 + i * 1.7), wobble);
      });
      dust.place(point, world.elevationAt, ang * 0.35);
      const life = Math.max(0.001, (source.until ?? time) - start);
      const fade = Math.min(1, (time - start) / Math.min(0.35, life * 0.4))
        * Math.min(1, Math.max(0, (source.until ?? time) - time) / Math.min(0.4, life * 0.4));
      for (const mesh of ribbons) mesh.material.opacity = 0.5 * fade;
      dust.mesh.material.opacity = 0.30 * fade;
    },
  };
}

/* --- 雪暴（冰法冰川尖刺内嵌 15 码 6s）：霜白地圈 + 持续飘落的雪花点云 ---
   雪花在圈内随机半径分布，边落边绕轴小幅回旋，落到地面循环回到高空。 */
function createBlizzard(world, group, effect, source, start) {
  const ice = effect.color ?? 0x9fd8ff;
  const r = Math.max(10, source.r ?? 45);
  const disk = groundMesh(group, new THREE.CircleGeometry(r, 40), ice, 0, 15);
  const rim = groundMesh(group, new THREE.RingGeometry(r * 0.90, r, 48), ice, 0, 15);
  const FLAKES = 72, TOP = 62, FALL = 9.5;
  const baseAng = [], radii = [], phases = [];
  const init = new Float32Array(FLAKES * 3);
  for (let i = 0; i < FLAKES; i++) {
    baseAng.push(world.random.range(0, Math.PI * 2));
    radii.push(r * Math.sqrt(world.random.next()) * 0.94);
    phases.push(world.random.next());
    init[i * 3 + 1] = TOP * (1 - phases[i]);
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({
    color: 0xeef8ff, size: 2.6, transparent: true, opacity: 0,
    depthWrite: false, sizeAttenuation: true,
  }));
  snow.renderOrder = 16;
  snow.frustumCulled = false;
  group.add(snow);
  const pos = snowGeo.attributes.position;
  return {
    update(source, time) {
      if (!source) return false;
      const { point } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      const gy = world.elevationAt(point.x, point.y, point);
      disk.place(point, world.elevationAt);
      rim.place(point, world.elevationAt);
      /* group 不偏移（groundMesh.place 用绝对坐标定位），雪花点云挂绝对位置 */
      snow.position.set(point.x, gy + 0.5, point.y);
      const fade = Math.min(1, (time - start) / 0.8)
        * Math.min(1, Math.max(0, (source.until ?? time) - time) / 0.8);
      disk.mesh.material.opacity = 0.13 * fade;
      rim.mesh.material.opacity = 0.42 * fade;
      snow.material.opacity = 0.85 * fade;
      for (let i = 0; i < FLAKES; i++) {
        const phase = phases[i];
        const drop = ((time - start) * FALL + phase * TOP) % TOP;
        const swirl = baseAng[i] + (time - start) * 0.5 + phase * 6.28;
        const rr = radii[i] * (0.85 + 0.15 * Math.sin(time * 1.3 + phase * 9.4));
        pos.setXYZ(i, Math.cos(swirl) * rr, TOP - drop, Math.sin(swirl) * rr);
      }
      pos.needsUpdate = true;
    },
  };
}

/* --- 日光术（鸟德 10 码沉默区 5s）：直径 20 码圆形光柱 + 地面太阳图案 + 升腾光尘 ---
   光柱半径=判定圈半径（10 码），光照边界就是沉默边界；地面日纹（日核+12 道日芒）缓慢旋转。 */
function createSolarBeam(world, group, effect, source, start) {
  const warm = effect.color ?? 0xffc84d, glow = effect.color ?? 0xffedb0;
  const r = Math.max(10, source.r ?? 30);
  const rim = groundMesh(group, new THREE.RingGeometry(r * 0.94, r, 64), warm, 0, 15);
  /* 太阳图案：日核亮盘 + 12 道贴地日芒（自建几何，绕圈旋转如太阳纹） */
  const core = groundMesh(group, new THREE.CircleGeometry(r * 0.44, 40), glow, 0, 15);
  const RAYS = 12;
  const rayPos = new Float32Array(RAYS * 9);
  for (let i = 0; i < RAYS; i++) {
    const a0 = i * Math.PI * 2 / RAYS;
    const apexA = r * 0.92, baseR = r * 0.50, half = Math.PI / RAYS * 0.30;
    rayPos.set([
      Math.cos(a0) * apexA, 0, Math.sin(a0) * apexA,
      Math.cos(a0 - half) * baseR, 0, Math.sin(a0 - half) * baseR,
      Math.cos(a0 + half) * baseR, 0, Math.sin(a0 + half) * baseR,
    ], i * 9);
  }
  const rayGeo = new THREE.BufferGeometry();
  rayGeo.setAttribute('position', new THREE.BufferAttribute(rayPos, 3));
  const rays = new THREE.Mesh(rayGeo, new THREE.MeshBasicMaterial({
    color: warm, opacity: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  rays.renderOrder = 15;
  rays.frustumCulled = false;
  group.add(rays);
  /* 圆形光柱：直径 20 码（半径=判定圈 r），从天贯到地面 */
  const beam = meshFor(group,
    new THREE.CylinderGeometry(r, r * 0.96, 130, 32, 1, true), glow, 0, 15);
  /* 落点迸闪扩散环 */
  const flash = meshFor(group, new THREE.RingGeometry(2, 5, 32), glow, 0, 16);
  flash.rotation.x = -Math.PI / 2;
  /* 升腾光尘：圈内暖金微粒盘旋上升 */
  const MOTES = 26, TOP = 56, RISE = 7.5;
  const mAng = [], mRad = [], mPh = [];
  const init = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i++) {
    mAng.push(world.random.range(0, Math.PI * 2));
    mRad.push(r * Math.sqrt(world.random.next()) * 0.9);
    mPh.push(world.random.next());
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
    color: glow, size: 2.2, transparent: true, opacity: 0, depthWrite: false, sizeAttenuation: true }));
  motes.renderOrder = 16;
  motes.frustumCulled = false;
  group.add(motes);
  const mPos = moteGeo.attributes.position;
  return {
    update(source, time) {
      if (!source) return false;
      const { point } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      rim.place(point, world.elevationAt);
      core.place(point, world.elevationAt);
      const gy = world.elevationAt(point.x, point.y, point);
      const age = time - start;
      const fade = Math.min(1, age / 0.35)
        * Math.min(1, Math.max(0, (source.until ?? time) - time) / 0.6);
      rim.mesh.material.opacity = 0.55 * fade;
      core.mesh.material.opacity = 0.30 * fade * (0.85 + 0.15 * Math.sin(age * 2.2));
      rays.position.set(point.x, gy + 0.8, point.y);
      rays.rotation.y = age * 0.55;
      rays.material.opacity = 0.5 * fade;
      beam.position.set(point.x, gy + 65, point.y);
      const impact = Math.max(0, 1 - age / 0.5);
      beam.material.opacity = fade * (0.12 + 0.30 * impact + 0.06 * Math.sin(age / 0.11));
      flash.position.set(point.x, gy + 1.2, point.y);
      const flashK = Math.max(0, 1 - age / 0.6);
      flash.material.opacity = 0.6 * flashK;
      flash.scale.setScalar(0.5 + (1 - flashK) * 5);
      motes.position.set(point.x, gy, point.y);
      motes.material.opacity = 0.75 * fade;
      for (let i = 0; i < MOTES; i++) {
        const ph = mPh[i];
        const rise = (age * RISE + ph * TOP) % TOP;
        const swirl = mAng[i] + age * 0.6 + ph * 6.28;
        mPos.setXYZ(i, Math.cos(swirl) * mRad[i], rise, Math.sin(swirl) * mRad[i]);
      }
      mPos.needsUpdate = true;
    },
  };
}

/* --- 神罚天降·审判期（惩戒骑大招 8s 标记）：圣光巨锤悬顶下压 + 伤害积累增亮 ---
   锤的高度就是倒计时（8s 从高空缓缓压到头顶，压迫感随时长增强）；
   锤身亮度实时跟随引爆池（penPool=期内受到的全部伤害）——「打得越狠，天罚越重」；
   地面金圈 = 10 码均摊圈预览（r 判定口径）；金尘绕锤盘旋，审判越重转得越急。
   引爆瞬间的砸落/冲击波由 render3d 的 penBoom 事件接管，本特效到 until 收。 */
function createPenanceHammer(world, group, effect, source, start) {
  const gold = effect.color ?? 0xffdf8a, bright = 0xfff6d8;
  const r = Math.max(10, source.r ?? 30);
  const disk = groundMesh(group, new THREE.CircleGeometry(r, 40), gold, 0, 15);
  const rim = groundMesh(group, new THREE.RingGeometry(r * 0.94, r, 48), gold, 0, 15);
  /* 巨锤虚影（倒置：锤头朝下对准目标、锤柄朝天）+ 亮箍 + 上举柄，全 Additive 发光体 */
  const headMat = new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const head = new THREE.Mesh(new THREE.BoxGeometry(17, 11, 10), headMat);
  const capMat = new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const cap = new THREE.Mesh(new THREE.BoxGeometry(17.6, 4.2, 10.6), capMat);
  cap.position.y = -2.8;                     // 亮箍贴锤头下缘（砸向目标的一面）
  const handleMat = new THREE.MeshBasicMaterial({ color: bright, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.4, 30, 8), handleMat);
  handle.position.y = 20;                    // 锤柄从锤头向上举（宽端接锤头）
  const hammer = new THREE.Group();
  hammer.add(head, cap, handle);
  hammer.renderOrder = 17;
  group.add(hammer);
  /* 天光垂柱：锤底到目标的一束细光，随伤害积累变亮 */
  const shaft = meshFor(group, new THREE.CylinderGeometry(2.2, 5.5, 1, 12, 1, true), bright, 0, 16);
  /* 环锤金尘：绕锤头盘旋的小粒子 */
  const MOTES = 18;
  const mAng = [], mRad = [], mPh = [];
  const init = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i++) {
    mAng.push(world.random.range(0, Math.PI * 2));
    mRad.push(9 + world.random.next() * 7);
    mPh.push(world.random.next());
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
    color: bright, size: 1.9, transparent: true, opacity: 0, depthWrite: false, sizeAttenuation: true }));
  motes.renderOrder = 16;
  motes.frustumCulled = false;
  group.add(motes);
  const mPos = moteGeo.attributes.position;
  return {
    update(source, time) {
      if (!source) return false;
      const unit = source.point;
      group.visible = world.canSee(unit);
      if (!group.visible) return;
      const age = time - start;
      const span = Math.max(0.001, (source.until ?? time) - start);
      const p = Math.min(1, Math.max(0, age / span));
      const poolN = Math.min(1, (unit.penPool || 0) / Math.max(1, (unit.maxHp || 400) * 0.45));
      const gy = world.elevationAt(unit.x, unit.y, unit);
      const fade = Math.min(1, age / 0.35);
      disk.place(unit, world.elevationAt);
      rim.place(unit, world.elevationAt);
      disk.mesh.material.opacity = 0.10 * fade;
      rim.mesh.material.opacity = (0.26 + 0.14 * Math.sin(age * (2.2 + 5 * p))) * fade;
      /* 悬锤下压：96 → 6 全程匀速（8 秒压满正好锤头触地），引爆即原地炸 + 随积累颤抖 */
      const h = 96 - 90 * p;
      const tremble = (0.5 + poolN * 2.0) * p;
      hammer.position.set(
        unit.x + Math.sin(time * 13) * tremble,
        gy + h + Math.sin(time * 17) * tremble * 0.6,
        unit.y + Math.cos(time * 11) * tremble);
      hammer.rotation.y = time * 0.9;
      hammer.rotation.z = Math.sin(time * 2.1) * 0.05 + poolN * Math.sin(time * 24) * 0.03;
      headMat.opacity = fade * (0.45 + 0.45 * poolN);
      capMat.opacity = fade * (0.5 + 0.5 * poolN);
      handleMat.opacity = fade * (0.4 + 0.3 * poolN);
      /* 垂柱：从锤头下方拉伸到目标头顶 */
      const sh = Math.max(6, h - 30);
      shaft.scale.set(1, sh, 1);
      shaft.position.set(unit.x, gy + 16 + sh / 2, unit.y);
      shaft.material.opacity = fade * (0.08 + 0.22 * poolN + 0.04 * Math.sin(age / 0.09));
      /* 金尘绕锤盘旋，转速随审判进度加快 */
      motes.position.set(unit.x, gy, unit.y);
      motes.material.opacity = fade * (0.35 + 0.45 * poolN);
      const spin = age * (1.2 + 2.4 * p);
      for (let i = 0; i < MOTES; i++) {
        const a = mAng[i] + spin + mPh[i] * 6.28;
        const bob = Math.sin(time * 2.6 + mPh[i] * 9.4) * 4;
        mPos.setXYZ(i, Math.cos(a) * mRad[i], h - 14 + bob, Math.sin(a) * mRad[i]);
      }
      mPos.needsUpdate = true;
    },
  };
}

/* --- 神圣风暴（惩戒骑耗能直线 AOE）：金色旋风沿弹道推进 + 小圣锤绕行 + 光尘尾迹 ---
   复用剑刃风暴的螺旋刀刃带（金色缩小版），从施法者出发沿 12×20 码弹道匀速推进；
   5 把小圣锤绕旋风轴线公转+自转跟随前进，金色光尘盘旋尾迹，行进地环随行铺路；
   到弹道末端散逸（fade out），转速约 1.5s 一圈（4.2rad/s）。 */
function createHolyStorm(world, group, effect, source, start) {
  const gold = effect.color ?? 0xffdf8a, pale = 0xfff6d8;
  const ribbons = [];
  for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(
      helixStripGeometry(i * Math.PI * 2 / 3, { turns: 3.2, height: 42, baseR: 11, topR: 28, width: 7 }),
      new THREE.MeshBasicMaterial({
        color: i === 1 ? pale : gold, opacity: 0, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      }));
    mesh.renderOrder = 16;
    group.add(mesh);
    ribbons.push(mesh);
  }
  /* 5 把小圣锤（倒置迷你版审判锤：锤头+亮箍+上举短柄）绕行 */
  const hammers = [];
  for (let i = 0; i < 5; i++) {
    const hm = new THREE.Group();
    const head = meshFor(hm, new THREE.BoxGeometry(6.5, 4.2, 3.6), gold, 0, 17);
    head.material.blending = THREE.AdditiveBlending;
    const cap = meshFor(hm, new THREE.BoxGeometry(6.9, 1.6, 4.0), pale, 0, 17);
    cap.position.y = -1.4;
    cap.material.blending = THREE.AdditiveBlending;
    const stick = meshFor(hm, new THREE.CylinderGeometry(0.55, 0.8, 9, 6), pale, 0, 17);
    stick.position.y = 6;
    stick.material.blending = THREE.AdditiveBlending;
    hm.rotation.order = 'YXZ';
    hm.userData.phase = i * Math.PI * 2 / 5;
    group.add(hm);
    hammers.push(hm);
  }
  /* 行进地环：随旋风铺路的金色小环 */
  const ring = groundMesh(group, new THREE.RingGeometry(13, 15.5, 36), gold, 0, 15);
  const proxy = { x: 0, y: 0, floor: undefined, ramp: undefined };
  /* 金色光尘尾迹 */
  const MOTES = 22, TOP = 44;
  const mAng = [], mRad = [], mPh = [];
  const init = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i++) {
    mAng.push(world.random.range(0, Math.PI * 2));
    mRad.push(8 + world.random.next() * 18);
    mPh.push(world.random.next());
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(init, 3).setUsage(THREE.DynamicDrawUsage));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
    color: pale, size: 2.1, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  motes.renderOrder = 16;
  motes.frustumCulled = false;
  group.add(motes);
  const mPos = moteGeo.attributes.position;
  return {
    update(source, time) {
      if (!source) return false;
      const { point } = source;
      group.visible = world.canSee(point);
      if (!group.visible) return;
      const span = Math.max(0.001, (source.until ?? time) - start);
      const q = Math.min(1, Math.max(0, (time - start) / span));
      const age = time - start;
      /* 沿弹道匀速推进：施法者位置 → 弹道末端 */
      const cx = point.x + ((point.x2 ?? point.x) - point.x) * q;
      const cy = point.y + ((point.y2 ?? point.y) - point.y) * q;
      const gy = world.elevationAt(cx, cy, point);
      const fade = Math.min(1, age / Math.min(0.3, span * 0.4))
        * Math.min(1, Math.max(0, (source.until ?? time) - time) / Math.min(0.3, span * 0.5));
      const ang = time * 4.2;          // 旋风转速：约 1.5s 一圈（比剑刃风暴慢一半，庄重感）
      ribbons.forEach((mesh, i) => {
        mesh.position.set(cx, gy + 1, cy);
        mesh.rotation.y = ang;
        const wobble = 1 + 0.06 * Math.sin(time * 7 + i * 2.1);
        mesh.scale.set(wobble, 1 + 0.05 * Math.sin(time * 5.3 + i * 1.7), wobble);
        mesh.material.opacity = 0.55 * fade;
      });
      proxy.x = cx; proxy.y = cy; proxy.floor = point.floor; proxy.ramp = point.ramp;
      ring.place(proxy, world.elevationAt, ang * 0.3, 0.7 + 0.5 * q);
      ring.mesh.material.opacity = 0.28 * fade;
      hammers.forEach((hm, i) => {
        const a = time * 3.4 + hm.userData.phase;
        hm.position.set(cx + Math.cos(a) * 24, gy + 17 + Math.sin(time * 5 + i * 1.3) * 5, cy + Math.sin(a) * 24);
        hm.rotation.y = -a;
        hm.rotation.x = Math.sin(time * 8 + i) * 0.35;
        hm.rotation.z = 0.9;
        hm.traverse(o => { if (o.material) o.material.opacity = 0.9 * fade; });
        hm.visible = fade > 0.04;
      });
      motes.position.set(cx, gy + 0.5, cy);
      motes.material.opacity = 0.7 * fade;
      for (let i = 0; i < MOTES; i++) {
        const swirl = mAng[i] - time * 3 + mPh[i] * 6.28;    // 逆旋=被旋风甩在身后的尾迹感
        const rise = (age * 26 + mPh[i] * TOP) % TOP;
        mPos.setXYZ(i, Math.cos(swirl) * mRad[i], rise, Math.sin(swirl) * mRad[i]);
      }
      mPos.needsUpdate = true;
    },
  };
}

const builders = {
  'model/starfall': createStarfall, 'model/solar-beam': createSolarBeam,
  'model/typhoon': createWind, [FREEZE_ZONE.effect]: createGroundZone,
  [WHIRLWIND.effect]: createWhirlwind, [BLIZZARD.effect]: createBlizzard,
  [PENANCE_HAMMER.effect]: createPenanceHammer, [HOLY_STORM.effect]: createHolyStorm,
  [HOLY_FIRE.effect]: createHolyFire,
  /* 弹道型特型模型（审判锤/光明利刃/星涌）：外观配置「换装」时由场景层跟随
     弹丸逐帧驱动；飞高优先用 source.height（渲染层按弹道插值传入），缺省贴地+12 */
  'model/judge-hammer': followProjectile(createThrownHammer, 'hammer'),
  'model/blade-arc': followProjectile(() => createBladeArc(), 'blade'),
  'model/starsurge': followProjectile(createStarsurgeBolt, 'star'),
};

/* 弹道模型跟随适配器：让 SceneSpellEffects 能像场景特效一样驱动弹道模型，
   位置逐帧贴 source.point（=弹丸本体坐标），保留翻滚/自旋姿态 */
const FOLLOW_UP = new THREE.Vector3(0, 1, 0);
function followProjectile(make, proj) {
  return (scene, group, effect, source, start) => {
    const mesh = make();
    group.add(mesh);
    const spinAxis = new THREE.Vector3();
    return {
      update(source, time) {
        if (!source) return false;
        const p = source.point;
        group.position.set(p.x, source.height ?? scene.elevationAt(p.x, p.y, p) + 12, p.y);
        if (!proj) return;
        if (proj === 'hammer') {
          /* 竖面翻滚：绕「弹道×竖直」世界系水平横轴（方向由渲染层挂在弹丸上；
             预览等无弹道方向时用默认 +Z 朝向，保证姿态动画不缺席），
             每帧定值增量 ≈2.2 圈/s */
          const d = p._fxDir;
          spinAxis.set(d ? d.x : 0, 0, d ? d.z : 1);
          if (spinAxis.cross(FOLLOW_UP).lengthSq() > 1e-6) {
            mesh.rotateOnWorldAxis(spinAxis.normalize(), 0.23);
          }
        } else if (proj === 'star') {
          mesh.rotation.y = time * 10;   // 星面+尾焰绕弹道轴自旋
        } else if (proj === 'blade') {
          mesh.rotation.y = time * 2;    // 换装/预览时的缓慢横斩自旋
        }
      },
    };
  };
}

export class SceneSpellEffects {
  constructor(root, elevationAt, canSee = () => true) {
    this.root = root;
    this.elevationAt = elevationAt;
    this.canSee = canSee;
    this.random = new Rng(12);
    this.playing = new Map();
    this.falling = 0;
    this.pixels = 0;
    this.seed = 0;
  }

  sync(time, sources) {
    const live = new Set();
    for (const source of sources) {
      const { key, point, until, effect } = source;
      if (!effect || time >= until) continue;
      live.add(key);
      let playback = this.playing.get(key);
      if (!playback && this.canSee(point)) {
        const build = effect.pixel ? createScenePixel : builders[effect.effect];
        if (!build) continue;
        const group = new THREE.Group();
        group.name = effect.effect;
        const start = source.start ?? time;
        playback = { group, ...build(this, group, effect, source, start) };
        this.playing.set(key, playback);
        this.root.add(group);
      }
      playback?.update(source, time);
    }
    for (const [key, playback] of this.playing) {
      if (!live.has(key) && !playback.update(null, time)) this.remove(key, playback);
    }
  }

  remove(key, playback) {
    playback.release?.();
    dispose(playback.group);
    this.playing.delete(key);
  }

  clear() {
    for (const [key, playback] of this.playing) this.remove(key, playback);
  }
}
