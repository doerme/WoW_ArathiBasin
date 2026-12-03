
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Scene, Vector3 } from '../lib/three/three.module.min.js';
import equipment from '../js/equipment-appearances.js';
import { defaultEquipment, UnitFigures } from '../js/unit-figures.js';
import { riderLift, unitForm } from '../js/unit-forms.js';
import { isWearableForm } from '../js/unit-biped.js';

const classData = readFileSync(new URL('../data.js', import.meta.url), 'utf8');
const { CLASSES, CLASS_ORDER } = new Function(classData + '\nreturn { CLASSES, CLASS_ORDER };')();
globalThis.CLASSES = CLASSES;

const appearances = equipment.appearances();
const draw = (figures, form, outfit, unit = {}, pose = {}) => figures.drawUnit(
  { id: 1, cls: 'pwar', role: 'melee', side: 'p', x: 0, y: 0, ...unit },
  { form, yaw: 0, stride: 0, gait: 0, revivedAt: -Infinity, ...pose },
  1, 0, {}, outfit, true,
);

function reset(figures) {
  for (const mesh of figures.meshes) mesh.count = 0;
}

function signature(figures) {
  return JSON.stringify(Object.entries(figures.solid).flatMap(([shape, mesh]) =>
    Array.from({ length: mesh.count }, (_, index) => {
      const offset = index * 16;
      return [shape, ...mesh.instanceMatrix.array.slice(offset, offset + 16)];
    }),
  ));
}

test('全部目录外观可绘制，同槽同类具有不同的实例几何', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false, forceEquipmentDetail: true });
  const groups = new Map();
  for (const item of appearances) {
    assert.ok(item.geometry, item.id);
    let slots;
    let group;
    if (item.grip) {
      assert.equal(item.geometry.model, item.model, item.id);
      assert.ok(Number.isInteger(item.geometry.cut), item.id);
      if (item.mainHand) slots = { mainHand: item.id };
      else {
        const match = appearances.find(candidate => candidate.model === item.model && candidate.mainHand);
        const mainHand = item.spec ? equipment.specTemplateFor(item.spec).slots.mainHand : match?.id ?? 'miststeel-sword';
        slots = { mainHand, offHand: item.id };
      }
      group = item.model + ':' + item.grip;
    } else {
      const { slot, width, length } = item.geometry;
      assert.ok(Object.hasOwn(equipment.slots, slot) && width > 0 && length > 0, item.id);
      slots = { [slot]: item.id };
      group = slot + ':' + (item.armorType || 'cloak');
    }
    reset(figures);
    draw(figures, 'humanoid', equipment.resolve(slots));
    const geometry = signature(figures);
    const seen = groups.get(group) ?? new Map();
    assert.ok(!seen.has(geometry), item.id + ' 与 ' + seen.get(geometry) + ' 的实例几何相同');
    seen.set(geometry, item.id);
    groups.set(group, seen);
    for (const mesh of Object.values(figures.solid)) {
      assert.ok(mesh.count <= mesh.instanceMatrix.count, item.id + ' ' + mesh.name);
      assert.ok(mesh.instanceMatrix.array.slice(0, mesh.count * 16).every(Number.isFinite), item.id);
    }
  }
});

test('龙人保留披风选择，切到可穿戴披风的形态即恢复显示', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
  const template = equipment.templateFor('唤魔师');
  const { back, ...armor } = template.slots;
  const outfit = equipment.resolve({ ...armor, back, mainHand: 'wow-22631' });
  const withoutCloak = equipment.resolve({ ...armor, mainHand: 'wow-22631' });
  const dragon = { cls: 'devastation', role: 'ranged', castKind: 'attack' };
  draw(figures, 'dracthyr', withoutCloak, dragon);
  const dragonNoCloak = signature(figures);
  reset(figures);
  draw(figures, 'dracthyr', outfit, dragon);
  assert.equal(signature(figures), dragonNoCloak);
  assert.equal(outfit.back.id, back);

  reset(figures);
  draw(figures, 'humanoid', withoutCloak, dragon);
  const humanNoCloak = signature(figures);
  reset(figures);
  draw(figures, 'humanoid', outfit, dragon);
  assert.notEqual(signature(figures), humanNoCloak);

  for (const form of ['bear', 'cat', 'wolf', 'moonkin', 'tree']) {
    assert.equal(isWearableForm(form), false);
    reset(figures);
    draw(figures, form);
    const base = Object.values(form === 'wolf' ? figures.spirit : figures.solid).map(mesh => mesh.count);
    reset(figures);
    draw(figures, form, outfit);
    assert.deepEqual(Object.values(form === 'wolf' ? figures.spirit : figures.solid).map(mesh => mesh.count), base, form);
  }
});

test('满套混搭、挥击、展翼和骑乘可在实例批次内绘制', () => {
  const capacity = 80;
  const figures = new UnitFigures(new Scene(), capacity, { showIndicators: false, forceEquipmentDetail: true });
  const builds = [
    ['humanoid', { cls: 'fdk' }, {
      head: 'pale-rider-head', shoulder: 'pale-rider-shoulder', chest: 'redforge-chest',
      legs: 'ironhold-legs', hands: 'pale-rider-hands', back: 'wow-15138',
      mainHand: 'wow-19019', offHand: 'miststeel-sword',
    }],
    ['humanoid', { cls: 'pwar' }, { mainHand: 'wow-17068', offHand: 'wow-32375' }],
    ['humanoid', { cls: 'warrior' }, { mainHand: 'wow-22691' }],
    ['robe', { cls: 'firemage', role: 'ranged' }, {
      head: 'starweave-head', shoulder: 'netherwind-shoulder', chest: 'dawnweave-chest',
      legs: 'netherwind-legs', hands: 'netherwind-hands', back: 'wow-15138',
      mainHand: 'wow-19861', offHand: 'wow-19366',
    }],
    ['dracthyr', { cls: 'devastation', role: 'ranged' }, {
      ...equipment.templateFor('唤魔师').slots, mainHand: 'wow-22631',
    }],
    ...CLASS_ORDER.map(cls => {
      const unit = { cls, role: CLASSES[cls].role };
      return [unitForm(unit, 1, {}), unit, equipment.specTemplateFor(cls).slots];
    }),
  ];
  for (const [form, unit, slots] of builds) {
    const outfit = equipment.resolve(slots);
    for (const action of [{}, { castKind: 'attack' }, { weaponStrike: { time: 0.97, hand: -1, yaw: 0.2 } }, { mounted: true }]) {
      const actualForm = unitForm({ ...unit, ...action }, 1, { form });
      reset(figures);
      for (let i = 0; i < capacity; i++) {
        const pose = draw(figures, actualForm, outfit, { ...unit, ...action, id: i + 1 }, { stride: 1.3, gait: 1 });
        assert.ok(Number.isFinite(pose.y) && pose.top > pose.y);
        if (action.mounted) assert.ok(pose.top >= 30 + riderLift(actualForm, {}) - 1.15);
      }
      for (const mesh of figures.meshes) {
        assert.ok(mesh.count <= mesh.instanceMatrix.count, `${unit.cls}/${actualForm} ${mesh.name}`);
        assert.ok(mesh.instanceMatrix.array.slice(0, mesh.count * 16).every(Number.isFinite));
      }
    }
  }
});

test('四种德鲁伊形态只显示为该形态制作的装备，近景追加细节', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
  for (const cls of ['gdruid', 'fdruid', 'rdruid', 'bdruid']) {
    const unit = { cls, role: CLASSES[cls].role, castKind: 'attack' };
    const form = unitForm(unit, 1, {});
    const { head, shoulder, chest } = equipment.specTemplateFor(cls).slots;
    reset(figures);
    draw(figures, form, undefined, unit);
    const base = signature(figures);
    const other = cls === 'gdruid' ? 'fdruid' : 'gdruid';
    reset(figures);
    draw(figures, form, equipment.resolve(equipment.specTemplateFor(other).slots), unit);
    assert.equal(signature(figures), base, cls);
    for (const [slot, id] of Object.entries({ head, shoulder, chest })) {
      reset(figures);
      const outfit = equipment.resolve({ [slot]: id });
      draw(figures, form, outfit, unit);
      const far = signature(figures);
      assert.notEqual(far, base, `${cls}/${slot}`);
      figures.forceEquipmentDetail = true;
      reset(figures);
      draw(figures, form, outfit, unit);
      assert.notEqual(signature(figures), far, `${cls}/${slot}`);
      figures.forceEquipmentDetail = false;
    }
  }
});

test('双手握持的肘腕保持段长，空槽仍使用专精默认武器', () => {
  const figures = new UnitFigures(new Scene(), 1, { showIndicators: false });
  const outfit = equipment.resolve({ mainHand: 'wow-22691' });
  draw(figures, 'humanoid', outfit, { cls: 'warrior', weaponStrike: { time: 0.96, hand: 1, yaw: 0 } });
  const { bones } = figures.biped;
  const position = bone => new Vector3().setFromMatrixPosition(bones[bone].matrixWorld);
  assert.ok(Math.abs(position('shoulder').distanceTo(position('elbow')) - 4.24) < 1e-6);
  assert.ok(Math.abs(position('elbow').distanceTo(position('wrist')) - 4) < 1e-6);
  assert.equal(defaultEquipment({ cls: 'warrior' }, 'humanoid').grip, 'twoHanded');
  assert.equal(defaultEquipment({ cls: 'preservation', role: 'ranged' }, 'dracthyr').grip, 'fists');

  reset(figures);
  draw(figures, 'humanoid', undefined, { cls: 'warrior' });
  const defaultModel = signature(figures);
  reset(figures);
  draw(figures, 'humanoid', equipment.resolve({}), { cls: 'warrior' });
  assert.equal(signature(figures), defaultModel);
});
