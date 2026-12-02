/* The editor and local configuration API share the same appearance catalog. */
const EQUIPMENT_APPEARANCES = (() => {
  const slots = {
    head: '头部', shoulder: '肩部', back: '披风', chest: '胸部', wrist: '护腕',
    hands: '手套', waist: '腰带', legs: '腿部', feet: '鞋', mainHand: '主手', offHand: '副手',
  };
  const armorByFamily = {
    法师: 'cloth', 牧师: 'cloth', 术士: 'cloth',
    德鲁伊: 'leather', 武僧: 'leather', 盗贼: 'leather', 恶魔猎手: 'leather',
    猎人: 'mail', 萨满: 'mail', 唤魔师: 'mail',
    战士: 'plate', 圣骑士: 'plate', 死亡骑士: 'plate',
  };
  const armorNames = { cloth: '布甲', leather: '皮甲', mail: '锁甲', plate: '板甲' };
  const armorStyles = {
    cloth: [
      { id: 'starweave', name: '星纹', color: '#525ba0', trim: '#acbbfd' },
      { id: 'dawnweave', name: '朝灯', color: '#9d4654', trim: '#ffd892' },
    ],
    leather: [
      { id: 'thornleaf', name: '棘叶', color: '#356b59', trim: '#b0d78b' },
      { id: 'ashstride', name: '灰踪', color: '#684f6d', trim: '#dfb892' },
    ],
    mail: [
      { id: 'reedwatch', name: '苇哨', color: '#657944', trim: '#dcbd71' },
      { id: 'rainward', name: '雨巡', color: '#3b6b89', trim: '#a5e2ef' },
    ],
    plate: [
      { id: 'ironhold', name: '铁关', color: '#657181', trim: '#e5c683' },
      { id: 'redforge', name: '绯铸', color: '#8b3447', trim: '#ffc1ae' },
    ],
  };
  const armorPieces = {
    head: '头盔', shoulder: '肩甲', chest: '胸甲', wrist: '护腕',
    hands: '手套', waist: '束带', legs: '护腿', feet: '战靴',
  };
  const cloaks = [
    { id: 'pineveil', name: '松影披风', color: '#2f665b', trim: '#aacd9c' },
    { id: 'emberfall', name: '余烬披风', color: '#833e4c', trim: '#efad72' },
  ];
  const twoHandedSpecs = ['warrior', 'retpal', 'bdk', 'fdk', 'survhunter'];
  const weaponTypes = [
    { id: 'greatsword', name: '大剑', grip: 'twoHanded', model: 'sword', mainHand: twoHandedSpecs },
    { id: 'greataxe', name: '长斧', grip: 'twoHanded', model: 'axe', mainHand: twoHandedSpecs },
    { id: 'maul', name: '重锤', grip: 'twoHanded', model: 'mace', mainHand: twoHandedSpecs },
    { id: 'sword', name: '单手剑', grip: 'single', model: 'sword', mainHand: ['pwar', 'fdk'], offHand: ['fdk'] },
    { id: 'axe', name: '单手斧', grip: 'single', model: 'axe', mainHand: ['pwar', 'ensham'], offHand: ['ensham'] },
    { id: 'mace', name: '单手锤', grip: 'single', model: 'mace', mainHand: ['hpal', 'elsham', 'rstsham'] },
    { id: 'dagger', name: '匕首', grip: 'single', model: 'dagger', mainHand: ['assassin', 'subtlety'], offHand: ['assassin', 'subtlety'] },
    { id: 'glaive', name: '战刃', grip: 'single', model: 'glaive', mainHand: ['havoc', 'vengeance'], offHand: ['havoc', 'vengeance'] },
    { id: 'shield', name: '盾牌', grip: 'shield', model: 'shield', offHand: ['pwar', 'hpal', 'elsham', 'rstsham'] },
    { id: 'bow', name: '长弓', grip: 'bow', model: 'bow', mainHand: ['markhunter', 'bmhunter'] },
    { id: 'staff', name: '法杖', grip: 'staff', model: 'staff', mainHand: [
      'discpriest', 'shadowpriest', 'elsham', 'rstsham', 'firemage', 'frostmage', 'affwarlock', 'deswarlock',
      'wwmonk', 'mwmonk', 'gdruid', 'fdruid', 'rdruid', 'bdruid', 'devastation', 'preservation',
    ] },
  ];
  const weaponStyles = [
    { id: 'miststeel', name: '雾钢', color: '#566d88', trim: '#afe4f0' },
    { id: 'amberlight', name: '琥炬', color: '#9f593f', trim: '#ffd17c' },
  ];
  const items = new Map();
  const bySlot = Object.fromEntries(Object.keys(slots).map(slot => [slot, []]));

  for (const [armorType, styles] of Object.entries(armorStyles)) {
    for (const style of styles) {
      for (const [slot, suffix] of Object.entries(armorPieces)) {
        const id = style.id + '-' + slot;
        const piece = slot === 'head' && armorType === 'cloth' ? '兜帽' : suffix;
        const item = { ...style, id, name: style.name + piece, armorType, detail: armorNames[armorType] };
        items.set(id, item);
        bySlot[slot].push(item);
      }
    }
  }
  for (const cloak of cloaks) {
    items.set(cloak.id, cloak);
    bySlot.back.push(cloak);
  }
  for (const type of weaponTypes) {
    for (const style of weaponStyles) {
      const id = style.id + '-' + type.id;
      const item = { ...type, ...style, id, name: style.name + type.name, detail: type.name };
      items.set(id, item);
      if (type.mainHand) bySlot.mainHand.push(item);
      if (type.offHand) bySlot.offHand.push(item);
    }
  }

  function choices(cls, family, slot) {
    return bySlot[slot].filter(item => item.grip
      ? item[slot].includes(cls)
      : !item.armorType || item.armorType === armorByFamily[family]);
  }

  const item = id => items.get(id);
  const allowsOffHand = outfit => item(outfit?.mainHand)?.grip === 'single';

  function changeSlot(outfit, slot, id) {
    const next = { ...outfit };
    if (id) next[slot] = id;
    else delete next[slot];
    if (slot === 'mainHand' && !allowsOffHand(next)) delete next.offHand;
    return next;
  }

  function resolve(outfit) {
    if (!outfit) return undefined;
    const parts = Object.fromEntries(Object.entries(outfit).map(([slot, id]) => [slot, item(id)]));
    const { mainHand: main, offHand: off } = parts;
    if (main) {
      const grip = off ? (off.grip === 'shield' ? 'shield' : 'dual') : main.grip;
      parts.weaponLoadout = { grip, weapon: main.model, main, off };
    }
    return parts;
  }

  return { slots, choices, item, allowsOffHand, changeSlot, resolve };
})();
if (typeof module === 'object' && module.exports) module.exports = EQUIPMENT_APPEARANCES;
