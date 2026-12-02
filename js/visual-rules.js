/* Shared by the local server and the browser. */
const VISUAL_RULES = (() => {
  const equipment = typeof module === 'object' && module.exports
    ? require('./equipment-appearances.js') : EQUIPMENT_APPEARANCES;
  const effects = [
    'impacts/blunt-hit', 'impacts/ground-slam', 'melee/sword-slash', 'explosions/small-explosion',
    'fire/fire-ring', 'lightning/zap-hit', 'lightning/thunderclap', 'ice/ice-shatter',
    'ice/frost-nova', 'water/splash', 'water/geyser', 'arcane/mana-burst', 'arcane/spell-charge',
    'holy/smite', 'holy/heal', 'holy/heal-aoe', 'shadow/dark-explosion', 'nature/quake',
    'nature/root-snare', 'nature/healing-bloom', 'spawn/poof',
  ];
  const sceneModels = {
    'model/starfall': '落星', 'model/solar-beam': '日光柱', 'model/typhoon': '风锥',
  };
  const forms = ['humanoid', 'robe', 'dracthyr', 'bear', 'cat', 'moonkin', 'tree'];
  const grips = ['fists', 'staff', 'bow', 'dual', 'twoHanded', 'shield'];
  const weapons = ['sword', 'axe', 'mace', 'dagger', 'glaive'];
  const limits = { modelScale: [0.5, 1.75], fxScale: [0.1, 1.5], speed: [0.5, 8] };
  const files = {
    'skill-effects': 'skill-effects.json', 'spec-models': 'spec-models.json', 'spec-equipment': 'spec-equipment.json',
  };
  const within = (value, [min, max]) => Number.isFinite(value) && value >= min && value <= max;
  const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;
  const gearSlots = Object.keys(equipment.slots);
  const retiredGearSlots = ['wrist', 'waist', 'feet'];

  function stagesFor(slot, skill) {
    const stages = [];
    if (skill.cast > 0) stages.push('castStart');
    const attack = slot === 'attacks' || slot === 'burst';
    const tacticalDamage = ['tactical', 'interrupt'].includes(slot) && skill.dmg && skill.kind !== 'typhoon';
    const mobilityDamage = slot === 'mobility' && ['pull', 'leapstrike'].includes(skill.kind);
    if ((attack && !skill.channel && !skill.soulburn) || tacticalDamage || mobilityDamage) {
      stages.push(skill.aoe && !skill.chain ? 'aoe' : 'hit');
    }
    if (skill.aura || skill.ignite || skill.seed || skill.soulburn || skill.totem?.link ||
        ['moonarmor', 'karma', 'typhoon', 'stormburst', 'rootaoe', 'leapstrike'].includes(skill.kind)) {
      if (!stages.includes('aoe')) stages.push('aoe');
    }
    if (skill.totem?.effect === 'damage' && !stages.includes('hit')) stages.push('hit');
    if (slot === 'heal' || skill.groupHeal || skill.groupHot || skill.extendMist || skill.totem?.effect === 'heal' ||
        ['healpet', 'revival', 'riptide'].includes(skill.kind) || (slot === 'support' && skill.hot && !skill.kind)) stages.push('heal');
    if (Object.hasOwn(sceneModels, skill.visualScene)) stages.push('scene');
    return stages;
  }

  function catalog(classOrder, classes) {
    return new Map(classOrder.map(cls => [cls, new Map(Object.entries(classes[cls].skills).flatMap(([slot, value]) =>
      (Array.isArray(value) ? value : [value])
        .filter(skill => skill?.visualId)
        .map(skill => [skill.visualId, { skill, stages: stagesFor(slot, skill) }])
    ))]));
  }

  function validate(type, data, skills, families) {
    function requireValue(ok, path, expectation) {
      if (!ok) throw new Error(path + ' ' + expectation);
    }
    function fields(value, allowed, path) {
      requireValue(object(value), path, '应为对象');
      for (const key of Object.keys(value)) requireValue(allowed.includes(key), path + '.' + key, '字段无效');
    }
    requireValue(Object.hasOwn(files, type) && object(data), '配置', '应为对象');
    if (type === 'spec-equipment') {
      const entries = [];
      for (const [cls, entry] of Object.entries(data)) {
        requireValue(skills.has(cls), cls, '专精无效');
        let presets = entry;
        if (!Array.isArray(presets)) {
          fields(entry, [...gearSlots, ...retiredGearSlots], cls);
          const slots = Object.fromEntries(Object.entries(entry).filter(([slot]) => !retiredGearSlots.includes(slot)));
          presets = Object.keys(entry).length ? [{ id: 'original', name: '原配装', slots }] : [];
        }

        const ids = new Set();
        const validated = presets.map((preset, index) => {
          const path = cls + '[' + index + ']';
          fields(preset, ['id', 'name', 'slots'], path);
          const { id, name, slots } = preset;
          requireValue(typeof id === 'string' && id.trim() === id && id.length > 0 && !ids.has(id), path + '.id', '预设 ID 无效或重复');
          requireValue(typeof name === 'string' && name.trim().length > 0, path + '.name', '请填写预设名称');
          ids.add(id);
          fields(slots, gearSlots, path + '.slots');
          for (const [slot, appearance] of Object.entries(slots)) {
            requireValue(equipment.choices(cls, families[cls], slot).some(item => item.id === appearance),
              path + '.slots.' + slot, '此专精或槽位无法使用该外观');
          }
          if ('offHand' in slots) requireValue(equipment.allowsOffHand(slots), path + '.slots.offHand', '需要单手主武器');
          return { id, name: name.trim(), slots };
        });
        if (validated.length) entries.push([cls, validated]);
      }
      return Object.fromEntries(entries);
    }
    for (const [cls, entry] of Object.entries(data)) {
      const spec = skills.get(cls);
      requireValue(spec && object(entry), cls, '专精或配置无效');
      if (type === 'spec-models') {
        fields(entry, ['form', 'scale', 'color', 'equipment'], cls);
        if ('form' in entry) requireValue(forms.includes(entry.form), cls + '.form', '形态无效');
        if ('scale' in entry) requireValue(within(entry.scale, limits.modelScale), cls + '.scale', '超出范围');
        if ('color' in entry) requireValue(color(entry.color), cls + '.color', '应为 #RRGGBB');
        if ('equipment' in entry) {
          const path = cls + '.equipment';
          fields(entry.equipment, ['grip', 'weapon'], path);
          const { grip, weapon } = entry.equipment;
          requireValue(grips.includes(grip), path + '.grip', '握法无效');
          requireValue(['dual', 'twoHanded', 'shield'].includes(grip) ? weapons.includes(weapon) : !('weapon' in entry.equipment),
            path + '.weapon', '武器与握法不匹配');
        }
        continue;
      }
      for (const [id, settings] of Object.entries(entry)) {
        const path = cls + '.' + id;
        requireValue(spec.has(id), path, '技能无效');
        fields(settings, spec.get(id).stages, path);
        for (const [stage, fx] of Object.entries(settings)) {
          const key = path + '.' + stage;
          if (fx === null) continue;
          const model = stage === 'scene' && typeof fx?.effect === 'string' && Object.hasOwn(sceneModels, fx.effect);
          fields(fx, ['effect', 'scale', 'speed', model ? 'color' : 'palette'], key);
          requireValue(model || effects.includes(fx.effect), key + '.effect', '素材无效');
          if ('scale' in fx) requireValue(within(fx.scale, limits.fxScale), key + '.scale', '超出范围');
          if ('speed' in fx) requireValue(within(fx.speed, limits.speed), key + '.speed', '超出范围');
          if ('color' in fx) requireValue(color(fx.color), key + '.color', '应为 #RRGGBB');
          if ('palette' in fx) requireValue(Array.isArray(fx.palette) && fx.palette.length >= 2 &&
            fx.palette.length <= 12 && fx.palette.every(color), key + '.palette', '需要 2–12 个 #RRGGBB 颜色');
        }
      }
    }
    return data;
  }

  return { effects, sceneModels, forms, grips, weapons, equipment, limits, files, catalog, validate, own };
})();
if (typeof module === 'object' && module.exports) module.exports = VISUAL_RULES;
