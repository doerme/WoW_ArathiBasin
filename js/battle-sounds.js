// Short one-shot sounds, generated once per timbre. Keep randomness separate
// from the simulation's random stream. Each layer shares the same envelope.
const tones = {
  click:   [[390,240,.065,.43], [1380,1210,.047,.19], [0,3100,.036,.34]],
  select:  [[735,735,.1,.29], [1100,1100,.14,.18,.045], [0,1700,.07,.28]],
  open:    [[0,1100,.19,.28], [300,435,.16,.21], [875,877,.13,.13,.06]],
  close:   [[0,1000,.14,.38], [432,260,.135,.24]],
  flag:    [[0,1120,.19,.5,0,.042], [0,1700,.12,.28,.085,.03], [195,100,.115,.42,.09]],
  order:   [[165,68,.31,.65], [0,950,.11,.53], [587,587,.17,.22,.04], [880,880,.24,.19,.12]],
  reject:  [[207,153,.135,.43], [180,129,.18,.39,.12], [0,930,.15,.3]],
  alert:   [[440,392,.36,.28], [440,392,.45,.24,.35], [220,196,.43,.22,.35]],
  contest: [[147,89,.32,.54], [0,1300,.2,.44], [392,392,.25,.23,.11]],
  repel:   [[294,294,.26,.3], [440,440,.37,.29,.13], [0,2300,.4,.35,.1]],
  lost:    [[294,294,.32,.3], [220,220,.5,.3,.18], [147,147,.55,.24,.34]],
  melee:   [[0,1640,.14,.48,0,.061], [203,75,.16,.42,.085], [0,4700,.12,.29,.09], [1454,1330,.2,.1,.09]],
  ranged:  [[0,3300,.125,.43], [670,110,.115,.31], [0,1200,.24,.38,.047,.063]],
  hit:     [[147,51,.2,.55], [0,1000,.19,.75], [0,3900,.048,.35]],
  cast:    [[0,1790,.48,.41,0,.22], [240,480,.45,.16,0,.22], [359,720,.42,.1,0,.2]],
  fire:    [[0,820,.58,.95,0,.038], [100,47,.46,.47], [0,3900,.26,.23,.028]],
  frost:   [[0,4700,.26,.28], [1400,1300,.35,.145], [2110,1960,.36,.115,.053], [1040,910,.39,.15,.093]],
  holy:    [[587,587,.52,.22,0,.025], [880,880,.5,.15,.075], [1174,1174,.51,.13,.133], [0,2400,.34,.17]],
  nature:  [[0,1380,.56,.78,0,.093], [330,493,.35,.18], [493,659,.29,.11,.12]],
  shadow:  [[155,57,.5,.46], [231,87,.46,.2,.024], [0,950,.53,.7,0,.096]],
  arcane:  [[390,720,.18,.24], [724,587,.32,.18,.107], [0,2250,.33,.35,0,.071]],
  lightning:[[0,7200,.068,.56], [0,4100,.11,.44,.07], [0,670,.4,.84,.081], [128,54,.34,.43,.083]],
  death:   [[220,73,.78,.37], [146,49,.87,.37,.03], [0,740,.7,.6]],
  rise:    [[392,392,.65,.21], [587,587,.67,.21,.12], [784,784,.8,.21,.25]],
};

export function spellSound(school) {
  switch (school) {
    case 'ice': case 'water': return 'frost';
    case 'bolt': case 'storm': return 'lightning';
    case 'heal': case 'light': return 'holy';
    case 'earth': case 'wind': case 'poison': return 'nature';
    case 'fel': case 'blood': return 'shadow';
    case 'fire': case 'frost': case 'holy': case 'nature': case 'shadow': case 'lightning': return school;
    default: return 'arcane';
  }
}

export function makeSound(context, name) {
  const layers = tones[name];
  const rate = 24000;
  const duration = Math.max(...layers.map(([, , length, , delay = 0]) => length + delay));
  const buffer = context.createBuffer(1, Math.ceil(rate * duration), rate);
  const data = buffer.getChannelData(0);
  let seed = 721;
  // start Hz (0 = filtered noise), end Hz / cutoff, duration, level, delay, attack
  for (const [start, end, length, gain, delay = 0, attack = .003] of layers) {
    let phase = 0, noise = 0;
    const offset = Math.round(delay * rate);
    const alpha = 1 - Math.exp(-2 * Math.PI * end / rate);
    for (let i = 0; i < Math.floor(length * rate); i++) {
      const t = i / rate;
      const envelope = t < attack ? t / attack : ((length - t) / (length - attack)) ** 2.6;
      let value;
      if (start) {
        phase += 2 * Math.PI * (start + (end - start) * t / length) / rate;
        value = Math.sin(phase) + .12 * Math.sin(phase * 2);
      } else {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        noise += alpha * (seed / 2147483648 - 1 - noise);
        value = noise;
      }
      data[i + offset] += value * gain * envelope;
    }
  }
  return buffer;
}
