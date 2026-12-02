const active = { 'skill-effects': {}, 'spec-models': {} };
const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;

export function modelOverride(cls) {
  return Object.hasOwn(active['spec-models'], cls) ? active['spec-models'][cls] : undefined;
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
      active[type] = VISUAL_RULES.validate(type, await response.json(), catalog);
    } catch (error) {
      active[type] = {};
      console.warn('外观配置读取失败', file, error);
      return file;
    }
  }));
  return errors.filter(Boolean);
}
