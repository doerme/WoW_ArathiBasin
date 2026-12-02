const active = { 'skill-effects': {}, 'spec-models': {}, 'spec-equipment': {} };
const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;

export function modelOverride(cls) {
  return Object.hasOwn(active['spec-models'], cls) ? active['spec-models'][cls] : undefined;
}

export function equipmentOverride(cls) {
  return own(active['spec-equipment'], cls);
}

export function effectOverride(event, settings = active['skill-effects']) {
  if (!event.fxSkill) return undefined;
  return own(own(own(settings, event.fxClass), event.fxSkill), event.kind);
}

export async function loadVisualConfig() {
  const catalog = VISUAL_RULES.catalog(CLASS_ORDER, CLASSES);
  const errors = await Promise.all(Object.entries(VISUAL_RULES.files).map(async ([type, file]) => {
    try {
      const response = await fetch(new URL('../config/' + file, import.meta.url), { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = VISUAL_RULES.validate(type, await response.json(), catalog, CLASS_FAMILY);
      active[type] = type === 'spec-equipment'
        ? Object.fromEntries(Object.entries(data).map(([cls, slots]) => [cls, VISUAL_RULES.equipment.resolve(slots)]))
        : data;
    } catch (error) {
      active[type] = {};
      console.warn('外观配置读取失败', file, error);
      return file;
    }
  }));
  return errors.filter(Boolean);
}
