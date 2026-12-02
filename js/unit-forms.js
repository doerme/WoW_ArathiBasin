import { modelOverride } from './visual-config.js';

const CLASS_FORMS = {
  gdruid: 'bear', fdruid: 'cat', bdruid: 'moonkin', rdruid: 'tree', druid: 'tree',
  mage: 'robe', firemage: 'robe', frostmage: 'robe',
  priest: 'robe', discpriest: 'robe', shadowpriest: 'robe',
  warlock: 'robe', affwarlock: 'robe', deswarlock: 'robe',
  shaman: 'robe', elsham: 'robe', rstsham: 'robe',
  evoker: 'dracthyr', devastation: 'dracthyr', preservation: 'dracthyr',
};

const FORM_HEIGHT = { humanoid: 30, robe: 30, dracthyr: 33, bear: 22, cat: 17, moonkin: 35, tree: 39, wolf: 19 };
const MOUNT_SADDLE_HEIGHT = 22;
const RIDER_HIP_HEIGHT = 11.8;

export function unitForm(unit, time, appearance = modelOverride(unit.cls)) {
  if (time < (unit.ghostWolfUntil || 0)) return 'wolf';
  const form = appearance?.form ?? CLASS_FORMS[unit.cls] ?? 'humanoid';
  if (unit.mounted && !unit.dead && form !== 'humanoid' && form !== 'robe') {
    return unit.role === 'ranged' ? 'robe' : 'humanoid';
  }
  return form;
}

export function modelScale(form, appearance) {
  return form === 'wolf' ? 1 : appearance?.scale ?? 1;
}

export function formHeight(form, appearance) {
  return FORM_HEIGHT[form] * modelScale(form, appearance);
}

export function riderLift(form, appearance) {
  return MOUNT_SADDLE_HEIGHT - RIDER_HIP_HEIGHT * modelScale(form, appearance);
}

export function unitModelHeight(unit, time, appearance = modelOverride(unit.cls), form = unitForm(unit, time, appearance)) {
  return formHeight(form, appearance) + (unit.mounted && !unit.dead ? riderLift(form, appearance) : 0);
}

const ANIMALS = {
  bear: {
    coat: 0x8a5941, mane: 0x644631, muzzle: 0xc19a70,
    torso: [8.7, 7.5, 10.2], chest: [7.5, 7, 7], chestY: 13, noseZ: 16,
    head: [5.9, 5.5, 5.6], muzzleSize: [3.6, 2.6, 3.8],
    legs: [4.6, 4.1, 5.1], hipY: 10, pawX: 5.3, gait: 0.33,
  },
  cat: {
    coat: 0xa77946, mane: 0x76513a, muzzle: 0xe5be8b,
    torso: [5.4, 4.8, 11.2], chest: [5.4, 4.9, 6.2], chestY: 10.2, noseZ: 15,
    head: [4.4, 4.1, 4.6], muzzleSize: [2.75, 2.15, 3.0],
    legs: [2.6, 2.8, 3.3], hipY: 8.1, pawX: 3.45, gait: 0.50,
  },
  wolf: {
    coat: 0x76c8e6, mane: 0x4385a9, muzzle: 0xc4efff,
    torso: [5.5, 5.5, 10.5], chest: [6.0, 6.4, 7], chestY: 11.6, noseZ: 19,
    head: [4.25, 4, 5.25], muzzleSize: [2.6, 2.1, 4.7],
    legs: [2.8, 3.05, 3.55], hipY: 8.8, pawX: 3.7, gait: 0.56,
  },
};

export function drawQuadruped(rig, batch, form, stride, team, attack = 0, color) {
  const shape = ANIMALS[form];
  const { mane, muzzle, torso, chest, chestY, noseZ, head, muzzleSize, legs, hipY, pawX, gait } = shape;
  const coat = color ?? shape.coat;
  const body = rig.root.matrix;
  rig.drawPart(batch, body, 'head', coat, 0, hipY + 1, -3, ...torso);
  rig.drawPart(batch, body, 'head', mane, 0, chestY, 5, ...chest);
  const headZ = noseZ - (form === 'wolf' ? 6.6 : 5.6) + attack * 2.0;
  const headY = chestY + 2 - attack * 1.7;
  rig.drawPart(batch, body, 'head', coat, 0, headY, headZ, ...head);
  rig.drawPart(batch, body, 'head', muzzle, 0, headY - 1.9, noseZ + attack * 2.0, ...muzzleSize);
  rig.drawPart(batch, body, 'head', form === 'wolf' ? 0x22445d : 0x322520,
    0, headY - 1.05, noseZ + muzzleSize[2] * 0.72 + attack * 2, 1.4, 1.1, 1.0);
  for (const side of [-1, 1]) {
    const ears = form === 'bear' ? 'head' : 'taper';
    rig.drawPart(batch, body, ears, mane, side * head[0] * 0.62, headY + head[1] * 0.86,
      headZ - 1.8, form === 'bear' ? 1.85 : 1.25, form === 'bear' ? 1.8 : 3.6, 1.35, 0, -side * 0.24);
    rig.drawPart(batch, body, 'block', form === 'wolf' ? 0xe5ffff : 0x352821,
      side * head[0] * 0.57, headY + 0.8, headZ + head[2] * 0.65, 1.05, 0.9, 0.60);
    for (const end of [-1, 1]) {
      const leg = rig.setPivot(side * pawX, hipY, end * 6.3, stride * gait * side * end);
      rig.drawPart(batch, leg, 'block', coat, 0, -(hipY - 2) / 2, 0, legs[0], hipY - 1, legs[1]);
      rig.drawPart(batch, leg, 'block', mane, 0, 1.4 - hipY, 0.85, legs[0] + 0.6, 2.8, legs[2]);
    }
  }
  rig.drawPart(batch, body, 'block', team, 0, chestY + 5.3, 8, 6.3, 1.5, 2.4, -0.26);
  if (form === 'bear') {
    rig.drawPart(batch, body, 'head', mane, 0, 10, -13, 2.3, 2.1, 2.4);
  } else if (form === 'cat') {
    rig.drawPart(batch, body, 'block', team, 0, 12.8, -4.5, 4.8, 1.2, 1.6);
    rig.drawPart(batch, body, 'block', coat, 0, 9.8, -14.5, 1.8, 1.8, 7.1, 0.32, stride * 0.2);
    rig.drawPart(batch, body, 'block', mane, stride * 1.0, 12, -19.2, 1.7, 1.7, 4.8, 0.62);
    rig.drawPart(batch, body, 'block', mane, stride * 1.35, 15.1, -21.2, 1.65, 1.65, 4.8, 1.09);
  } else {
    rig.drawPart(batch, body, 'head', mane, 0, 8.5, -14.5, 2.4, 2.7, 6.5, -0.45);
    rig.drawPart(batch, body, 'head', muzzle, stride, 6.3, -17.4, 1.42, 1.5, 3.1, -0.45);
  }
}

export function drawMoonkin(rig, batch, stride, casting, team, flare, phase, color) {
  const body = rig.root.matrix;
  rig.drawPart(batch, body, 'head', color ?? 0x775b98, 0, 17, 0, 10.6, 12.6, 7.8);
  rig.drawPart(batch, body, 'head', 0xd0b9db, 0, 17.5, 4.4, 7.1, 9.4, 4.4);
  rig.drawPart(batch, body, 'head', 0x9f80ba, 0, 27.5, 2, 6.3, 6.2, 5.7);
  rig.drawPart(batch, body, 'taper', 0xe2ab59, 0, 25.7, 7.9, 2.25, 3.1, 2.25, Math.PI / 2);
  for (const side of [-1, 1]) {
    rig.drawPart(batch, body, 'head', 0xf5dca3, side * 2.3, 28.3, 6.45, 1.5, 1.5, 1.1);
    rig.drawPart(batch, body, 'block', 0x3f2d55, side * 2.3, 28.4, 7.32, 0.9, 0.95, 0.55);
    rig.drawPart(batch, body, 'taper', 0xad90cd, side * 3.3, 31.8, 0.9, 1.45, 7.1, 1.5, -0.27, -side * 0.38);
    const foot = rig.setPivot(side * 3.6, 7, 0, side * stride * 0.35);
    rig.drawPart(batch, foot, 'block', 0x8b674c, 0, -3.6, 0, 3.6, 7, 3);
    rig.drawPart(batch, foot, 'head', 0xd3a664, 0, -5.5, 1.5, 2.6, 1.5, 3.6);
    const wing = rig.setPivot(side * 8.3, 22.6, 0, casting ? -0.75 : -side * stride * 0.3,
      side * (casting ? 0.69 : 0.22));
    rig.drawPart(batch, wing, 'head', 0x554175, 0, -4.7, -1.1, 3.4, 7.8, 4.4);
    rig.drawPart(batch, wing, 'head', team, 0, 0, 0.55, 3.7, 2.3, 3.7);
    rig.drawPart(batch, wing, 'head', 0xb395ce, side * 1.9, -8.75, 0.35, 1.0, 4.7, 2.65, -0.2, side * 0.17);
  }
  if (flare) {
    for (let i = 0; i < 3; i++) {
      const angle = phase * 7 + i * Math.PI * 2 / 3;
      rig.drawPart(batch, body, 'head', 0xf4dcff, Math.sin(angle) * 12, 25 + Math.sin(angle * 2) * 2,
        Math.cos(angle) * 8, 1.6, 3, 1.6, 0, angle);
    }
  }
}

/* 龙人（唤魔师真身）：不再是长袍人形 —— 龙首长吻 + 双角 + 长尾 + 背翼，
   两足立地。配色随阵营走，鳞片青铜 + 腹甲亮色，一眼认出是龙不是人。 */
export function drawDracthyr(rig, batch, stride, casting, team, color) {
  const body = rig.root.matrix;
  const scale = color ?? 0x9a744a;      // 青铜鳞
  const scaleDark = 0x6e5233;  // 背部深鳞
  const belly = 0xd8c9a0;      // 腹甲
  /* 躯干：前倾的龙胸，比人形厚一倍 */
  rig.drawPart(batch, body, 'head', scale, 0, 17.5, 1.2, 10.4, 11.4, 8.6);
  rig.drawPart(batch, body, 'block', belly, 0, 14.2, 4.6, 7.6, 7.4, 1.6);
  rig.drawPart(batch, body, 'block', team, 0, 20.4, 4.9, 6.6, 1.7, 1.2, -0.3);
  /* 背脊：沿背一排小锯齿 */
  for (let i = 0; i < 3; i++) {
    rig.drawPart(batch, body, 'taper', scaleDark, 0, 23.2 - i * 1.1, 1.0 - i * 3.1,
      1.5, 3.0 - i * 0.5, 1.5, -0.35, 0);
  }
  /* 龙首：长吻 + 下颌 + 鼻孔，前伸不是圆脸 */
  rig.drawPart(batch, body, 'head', scale, 0, 26.6, 6.4, 7.0, 6.0, 7.4);
  rig.drawPart(batch, body, 'head', scale, 0, 25.2, 11.6, 4.6, 3.6, 6.4);   // 上吻
  rig.drawPart(batch, body, 'block', belly, 0, 23.4, 12.2, 3.4, 1.7, 5.6);  // 下颌
  rig.drawPart(batch, body, 'block', 0x2c2013, 1.55, 26.9, 15.1, 0.8, 0.6, 0.6);
  rig.drawPart(batch, body, 'block', 0x2c2013, -1.55, 26.9, 15.1, 0.8, 0.6, 0.6);
  /* 双角：向后弯的两支，龙的辨识度核心 */
  for (const side of [-1, 1]) {
    rig.drawPart(batch, body, 'taper', scaleDark, side * 2.9, 30.4, 4.2,
      1.5, 6.6, 1.5, -0.85, -side * 0.34);
    /* 眉脊 + 亮色眼睛 */
    rig.drawPart(batch, body, 'block', scaleDark, side * 2.7, 29.3, 8.6, 2.0, 1.1, 2.4);
    rig.drawPart(batch, body, 'block', 0xffdf7e, side * 3.1, 27.8, 9.6, 0.9, 0.9, 0.9);
  }
  /* 背翼：平时收拢在背后，读条时张开 */
  for (const side of [-1, 1]) {
    const wing = rig.setPivot(side * 4.6, 22.6, -2.4,
      casting ? -0.9 : -0.25, side * (casting ? 0.95 : 0.5));
    rig.drawPart(batch, wing, 'block', scaleDark, 0, -3.2, -0.6, 1.9, 9.4, 5.2, 0.2, -side * 0.3);
    rig.drawPart(batch, wing, 'block', scale, side * 1.1, -6.6, -1.2, 1.4, 5.6, 3.6, 0.15, -side * 0.5);
  }
  /* 长尾：三节，随步伐摆动 */
  const tailSwing = stride * 0.5;
  rig.drawPart(batch, body, 'taper', scale, 0, 14.5, -7.4, 5.2, 9.0, 5.2, 1.15, tailSwing * 0.4);
  rig.drawPart(batch, body, 'taper', scaleDark, 0, 8.4 - tailSwing * 0.8, -13.2,
    3.4, 8.0, 3.4, 1.15, tailSwing * 0.8);
  rig.drawPart(batch, body, 'taper', scaleDark, 0, 3.4 - tailSwing * 1.2, -18.6,
    2.0, 6.4, 2.0, 1.25, tailSwing * 1.2);
  /* 两足立地：弯折的龙腿 + 爪 */
  for (const side of [-1, 1]) {
    const leg = rig.setPivot(side * 4.4, 12.6, 1.0, side * stride * 0.42);
    rig.drawPart(batch, leg, 'block', scale, 0, -3.4, 1.2, 3.8, 7.0, 4.2, 0.35);   // 大腿前倾
    rig.drawPart(batch, leg, 'block', scaleDark, 0, -8.0, -0.4, 3.0, 5.4, 3.0, -0.4); // 小腿后收
    rig.drawPart(batch, leg, 'block', belly, 0, -11.6, 1.4, 3.4, 1.7, 4.6);        // 爪
  }
}

export function drawTree(rig, batch, stride, casting, team, color) {
  const body = rig.root.matrix;
  const bark = color ?? 0x90643e, dark = 0x665035, leaf = 0x5c9c48, newLeaf = 0x9dcb62;
  rig.drawPart(batch, body, 'taper', bark, 0, 17.3, 0, 7.0, 18.7, 6.4);
  rig.drawPart(batch, body, 'block', dark, 0, 18, 5.15, 2.3, 12, 1.9, -0.05, -0.18);
  rig.drawPart(batch, body, 'head', bark, 0, 27, 1.7, 4.9, 5.7, 4.8);
  rig.drawPart(batch, body, 'head', leaf, 0, 34, 0, 7.8, 5.5, 6.3);
  for (const side of [-1, 1]) {
    rig.drawPart(batch, body, 'head', side < 0 ? newLeaf : leaf, side * 5.9, 31.7, -1.6, 4.7, 3.8, 4.1);
    rig.drawPart(batch, body, 'block', 0xb8df7d, side * 2.15, 27.9, 5.6, 1.25, 1.08, 0.9);
    const root = rig.setPivot(side * 3.8, 9, 0, side * stride * 0.35);
    rig.drawPart(batch, root, 'taper', dark, 0, -4.2, 0, 3, 9, 3, -0.14, side * 0.21);
    rig.drawPart(batch, root, 'head', bark, side * 0.8, -7.6, 2.6, 3.2, 1.55, 3.6);
    const branch = rig.setPivot(side * 5.6, 24.3, 0, casting ? -1.0 : -side * stride * 0.37, side * 0.59);
    rig.drawPart(batch, branch, 'taper', bark, 0, -5.5, 0, 2.55, 12, 2.15, 0, side * 0.12);
    rig.drawPart(batch, branch, 'block', bark, side * 2.5, -8.1, 0.7, 1.6, 6.2, 1.45, 0, side * 0.85);
    rig.drawPart(batch, branch, 'head', newLeaf, side * 2.5, -11.2, 0.9, 3.1, 2.8, 2.5);
    rig.drawPart(batch, branch, 'head', team, side * 1.0, -0.8, 1.8, 2.55, 1.7, 2.05);
  }
}
