import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import classic from '../js/classic-equipment.js';
import rules from '../js/visual-rules.js';
import { pixelEffectFor, pixelEffects } from '../js/combat-fx.js';
import { formHeight, unitForm } from '../js/unit-forms.js';
import { assignEquipment } from '../js/visual-config.js';

const scripts = ['data.js', 'arathi-terrain.js', 'sim.js', 'arathi.js']
  .map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { CLASSES, CLASS_ORDER, CLASS_FAMILY, createSimulation, ArathiRules } = new Function(
  scripts.join('\n') + '\nreturn { CLASSES, CLASS_ORDER, CLASS_FAMILY, createSimulation, ArathiRules };'
)();
const catalog = rules.catalog(CLASS_ORDER, CLASSES);
const { equipment } = rules;
const validateOutfit = data => rules.validate('spec-equipment', data, catalog, CLASS_FAMILY);

function setup(cls) {
  const sim = createSimulation(ArathiRules);
  sim.reset();
  sim.canHit = sim.projectileSight = () => true;
  const source = sim.add('p', CLASSES[cls].role, 'steady', null, cls);
  const target = sim.add('e', 'melee', 'steady', null, 'warrior');
  Object.assign(source, { x: 300, y: 300 });
  Object.assign(target, { x: 345, y: 300 });
  sim.t = 10;
  sim.fx.length = 0;
  return { sim, source, target, skills: CLASSES[cls].skills };
}

function eventFor(sim, kind, source, skill) {
  const event = sim.fx.find(event => event.kind === kind && event.fxClass === source.cls && event.fxSkill === skill.visualId);
  assert.ok(event, source.cls + '/' + skill.visualId + '/' + kind);
  return event;
}

test('读条、弹丸命中和瞬发炎爆范围按原技能归属', () => {
  const { sim, source, target, skills } = setup('firemage');
  const [fireball] = skills.attacks;
  sim.beginCast(source, 'attack', fireball, false, target, null, 10);
  const cast = eventFor(sim, 'castStart', source, fireball);
  assert.equal(pixelEffectFor(cast), undefined);
  sim.finishCast(source);
  sim.updateShots(1);
  const hit = eventFor(sim, 'hit', source, fireball);
  assert.equal(pixelEffectFor(hit)[0], pixelEffects['explosions/small-explosion']);

  sim.fx.length = 0;
  source.instantT = sim.t + 3;
  sim.beginCast(source, 'attack', skills.burst, true, target, null, 10);
  assert.equal(sim.fx.some(event => event.kind === 'castStart'), false);
  sim.finishCast(source);
  sim.updateShots(1);
  eventFor(sim, 'aoe', source, skills.burst);

  sim.fx.length = 0;
  source.hotStreakT = sim.t + 3;
  source.hotStreakTgt = target.id;
  source.burstCd = sim.t;
  sim.shoot(source, target);
  assert.equal(sim.fx.some(event => event.kind === 'castStart'), false);
  sim.updateShots(1);
  eventFor(sim, 'aoe', source, skills.burst);
});

test('闪电链保留连线并携带可解析的弹射命中标识', () => {
  const { sim, source, target, skills } = setup('elsham');
  const chain = skills.attacks.find(skill => skill.chain);
  sim.applySkillHit(source, target, chain, 10);
  const event = eventFor(sim, 'chain', source, chain);
  assert.ok(event.pts.length >= 2);
  const impact = { ...event.pts[1], kind: 'hit', school: 'lightning', fxSkill: event.fxSkill, fxClass: event.fxClass };
  const data = { elsham: { [chain.visualId]: { hit: null } } };
  rules.validate('skill-effects', data, catalog);
  assert.equal(pixelEffectFor(impact, data), undefined);
  assert.equal(pixelEffectFor(impact, {})[0], pixelEffects['lightning/zap-hit']);
});

test('直接治疗和图腾延迟治疗使用各自的技能标识', () => {
  const { sim, source, skills } = setup('rstsham');
  const ally = sim.add('p', 'melee', 'steady', null, 'warrior');
  Object.assign(ally, { x: 311, y: 300, hp: ally.maxHp / 3 });
  sim.beginCast(source, 'heal', skills.heal, false, null, [ally]);
  sim.finishCast(source);
  eventFor(sim, 'heal', source, skills.heal);

  sim.fx.length = 0;
  sim.placeTotem(source, skills.springTotem.totem, skills.springTotem);
  sim.t += 2;
  sim.updateTotems(0.1);
  eventFor(sim, 'heal', source, skills.springTotem);
});

test('特效覆盖按专精、技能和阶段匹配，且保留素材默认配置', () => {
  assert.equal(catalog.size, 30);
  assert.deepEqual(Object.keys(pixelEffects).sort(), [...rules.effects].sort());
  const [skill] = CLASSES.warrior.skills.attacks;
  const event = { kind: 'hit', school: 'slash', fxClass: 'warrior', fxSkill: skill.visualId };
  const palette = ['#221199', '#ff1133'];
  const config = { warrior: { [skill.visualId]: { hit: { effect: 'melee/sword-slash', speed: 3, palette } } } };
  rules.validate('skill-effects', config, catalog);
  assert.deepEqual(pixelEffectFor(event, config), [pixelEffects['melee/sword-slash'], 0.44, 3, { palette }, undefined]);
  assert.deepEqual(pixelEffectFor({ ...event, fxClass: 'pwar' }, config), pixelEffectFor(event, {}));
  assert.throws(() => rules.validate('skill-effects', { warrior: { [skill.visualId]: { castStart: null } } }, catalog));
  assert.throws(() => rules.validate('spec-models', { warrior: { equipment: { grip: 'bow', weapon: 'axe' } } }, catalog));
});

test('每个专精共有六个护甲槽，经典套装与原有款式均可选', () => {
  assert.deepEqual(Object.keys(equipment.slots), ['head', 'shoulder', 'chest', 'legs', 'back', 'hands', 'mainHand', 'offHand']);
  assert.equal(classic.armorSets.length, 13);
  for (const cls of CLASS_ORDER) {
    const family = CLASS_FAMILY[cls];
    const template = equipment.templateFor(family);
    assert.ok(template);
    for (const slot of ['head', 'shoulder', 'chest', 'legs', 'back', 'hands', 'mainHand']) {
      const items = equipment.choices(cls, family, slot);
      assert.ok(items.length >= 2, cls + '/' + slot);
      assert.notEqual(items[0].color, items[1].color);
      if (template.slots[slot]) assert.ok(items.some(item => item.id === template.slots[slot] && Number.isInteger(item.source.itemId)));
    }
  }
  assert.equal(equipment.item(equipment.templateFor('圣骑士').slots.head).name, '审判头冠');
  assert.equal(equipment.item(equipment.templateFor('唤魔师').slots.back).source.itemId, 228207);
  assert.ok(!equipment.choices('warrior', '战士', 'head').some(item => item.id === 'judgement-head'));
});

test('经典武器覆盖全部类别，新式握法按专精和左右手筛选', () => {
  assert.equal(new Set(classic.weapons.map(weapon => weapon.type)).size, 17);
  for (const weapon of classic.weapons) {
    const appearance = equipment.item(weapon.id);
    assert.ok(appearance.source.url.endsWith('item=' + weapon.source.itemId));
    assert.ok(CLASS_ORDER.some(cls => ['mainHand', 'offHand'].some(slot =>
      equipment.choices(cls, CLASS_FAMILY[cls], slot).includes(appearance))), weapon.name);
  }
  const monk = { mainHand: 'wow-18203', offHand: 'wow-18202' };
  assert.equal(equipment.resolve(monk).weaponLoadout.grip, 'dual');
  assert.doesNotThrow(() => validateOutfit({ wwmonk: monk }));
  assert.throws(() => validateOutfit({ wwmonk: { ...monk, offHand: 'wow-18203' } }), /offHand/);
  const mage = { mainHand: 'wow-19861', offHand: 'wow-19366' };
  assert.equal(equipment.resolve(mage).weaponLoadout.grip, 'single');
  assert.equal(equipment.resolve(mage).weaponLoadout.off.model, 'focus');
  assert.doesNotThrow(() => validateOutfit({ firemage: mage }));
  assert.throws(() => validateOutfit({ firemage: { ...mage, mainHand: 'wow-22631' } }), /需要单手主武器/);
  for (const mainHand of ['wow-19361', 'wow-19368']) {
    assert.doesNotThrow(() => validateOutfit({ markhunter: { mainHand } }));
    assert.equal(equipment.resolve({ mainHand }).weaponLoadout.grip, 'twoHanded');
    assert.throws(() => validateOutfit({ survhunter: { mainHand } }), /mainHand/);
  }
});

test('外观配置校验专精、槽位、护甲类别和副手搭配', () => {
  assert.deepEqual(validateOutfit({}), {});
  assert.throws(() => validateOutfit({ unavailable: [] }), /专精无效/);
  assert.throws(() => validateOutfit({ fdk: { ring: 'ironhold-head' } }), /fdk\.ring/);
  assert.throws(() => validateOutfit({ fdk: { head: 'starweave-head' } }), /fdk\[0\]\.slots\.head/);
  assert.throws(() => validateOutfit({ fdk: { head: 'ironhold-chest' } }), /fdk\[0\]\.slots\.head/);
  assert.throws(() => validateOutfit({ firemage: { mainHand: 'miststeel-bow' } }), /firemage\[0\]\.slots\.mainHand/);
  assert.throws(() => validateOutfit({ fdk: { offHand: 'amberlight-sword' } }), /需要单手主武器/);
  assert.throws(() => validateOutfit({ fdk: { mainHand: 'miststeel-greatsword', offHand: 'amberlight-sword' } }), /需要单手主武器/);
});

test('旧的单套配置迁移为预设列表，保留所选外观并校验新预设', () => {
  const slots = { head: 'ironhold-head', mainHand: 'miststeel-sword', offHand: 'amberlight-sword' };
  const legacy = { fdk: { ...slots, wrist: 'ironhold-wrist', waist: 'ironhold-waist', feet: 'ironhold-feet' }, pwar: {} };
  const migrated = { fdk: [{ id: 'original', name: '原配装', slots }] };
  assert.deepEqual(validateOutfit(legacy), migrated);
  assert.deepEqual(validateOutfit(migrated), migrated);
  assert.equal(legacy.fdk.wrist, 'ironhold-wrist');
  const second = { id: 'ice', name: ' 冰刺 ', slots: { mainHand: 'wow-19106' } };
  const both = { fdk: [...migrated.fdk, second] };
  assert.deepEqual(validateOutfit(both), { fdk: [...migrated.fdk, { ...second, name: '冰刺' }] });
  assert.throws(() => validateOutfit({ fdk: [second, second] }), /预设 ID 无效或重复/);
  assert.throws(() => validateOutfit({ fdk: [{ ...second, name: ' ' }] }), /请填写预设名称/);
  assert.throws(() => validateOutfit({ fdk: [{ ...second, slots: legacy.fdk }] }), /\.slots\.wrist/);
});

test('更换或卸下主手只在组合失效时移除副手', () => {
  const outfit = { back: 'pineveil', mainHand: 'miststeel-sword', offHand: 'amberlight-sword' };
  const resolved = equipment.resolve(outfit).weaponLoadout;
  assert.equal(resolved.grip, 'dual');
  assert.equal(resolved.main.id, 'miststeel-sword');
  assert.equal(resolved.off.id, 'amberlight-sword');
  assert.equal(equipment.changeSlot(outfit, 'mainHand', 'amberlight-sword').offHand, outfit.offHand);
  assert.deepEqual(equipment.changeSlot(outfit, 'mainHand', 'miststeel-greatsword'), {
    back: 'pineveil', mainHand: 'miststeel-greatsword',
  });
  assert.equal(equipment.changeSlot(outfit, 'mainHand', 'wow-19106').offHand, undefined);
  assert.deepEqual(equipment.changeSlot(outfit, 'mainHand'), { back: 'pineveil' });
  assert.equal(outfit.offHand, 'amberlight-sword');
  assert.equal(equipment.resolve({ mainHand: 'miststeel-sword', offHand: 'amberlight-shield' }).weaponLoadout.grip, 'shield');
  assert.equal(equipment.resolve({ back: 'pineveil' }).weaponLoadout, undefined);
});

test('外观按单位身份独立抽取并缓存，零套和单套不消耗随机数', () => {
  const units = [
    { cls: 'fdk', side: 'p', id: 1 }, { cls: 'fdk', side: 'e', id: 2 }, { cls: 'fdk', side: 'p', id: 3 },
    { cls: 'hpal', side: 'p', id: 4 }, { cls: 'pwar', side: 'e', id: 5 },
  ];
  const options = [
    equipment.resolve({ head: 'ironhold-head' }), equipment.resolve({ head: 'pale-rider-head' }),
    equipment.resolve({ mainHand: 'wow-19106' }),
  ];
  const bySpec = { fdk: options, hpal: [{}], pwar: [] };
  const rolls = [0, 2, 2];
  const assigned = assignEquipment(units, bySpec, count => {
    assert.equal(count, options.length);
    return rolls.shift();
  });
  assert.deepEqual(rolls, []);
  assert.deepEqual(units.map(unit => assigned.get(unit)), [options[0], options[2], options[2], bySpec.hpal[0], undefined]);
  units[0].dead = true;
  units[0].dead = false;
  assert.equal(assigned.get(units[0]), options[0]);
  const anotherBattle = units.map(unit => ({ ...unit }));
  assert.equal(assigned.get(anotherBattle[0]), undefined);
  assert.equal(assignEquipment(anotherBattle, bySpec, () => 1).get(anotherBattle[0]), options[1]);
});

test('常驻模型比例用于锚点高度，幽魂之狼优先使用自己的形态和比例', () => {
  const unit = { cls: 'ensham', ghostWolfUntil: 6 };
  const appearance = { form: 'tree', scale: 1.4 };
  assert.equal(unitForm(unit, 5, appearance), 'wolf');
  assert.equal(formHeight('wolf', appearance), 19);
  assert.equal(unitForm(unit, 6, appearance), 'tree');
  assert.equal(formHeight('tree', appearance), 39 * 1.4);
});
