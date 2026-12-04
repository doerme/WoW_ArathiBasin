const QUALITY = [
  { ratio: 1.5, interval: 1000 / 30 },
  { ratio: 1.25, interval: 1000 / 30 },
  { ratio: 1, interval: 1000 / 30 },
  { ratio: 1, interval: 1000 / 24 },
  { ratio: 0.85, interval: 1000 / 24 },
  { ratio: 0.7, interval: 1000 / 24 },
  { ratio: 0.6, interval: 1000 / 24 },
];
const RECOVERY_MS = 3500;
const UPGRADE_COOLDOWN_MS = 8000;

function createFrameBudget() {
  let tier = QUALITY.findIndex(({ ratio }) => ratio === 1);
  let nextFrame = 0;
  let previousFrame = null;
  let pressure = 0;
  let stableTime = 0;
  let retryAt = 0;

  return {
    get ratio() { return QUALITY[tier].ratio; },
    canRender(now) {
      if (now + 1 < nextFrame) return false;
      const { interval } = QUALITY[tier];
      nextFrame = Math.max(nextFrame + interval, now + interval * 0.55);
      return true;
    },
    resetTiming(now) {
      nextFrame = now;
      previousFrame = null;
      pressure = 0;
      stableTime = 0;
    },
    sample(now, cost) {
      const { interval } = QUALITY[tier];
      if (previousFrame !== null) {
        const elapsed = now - previousFrame;
        const missed = elapsed > interval * 1.3 || cost > interval * 0.88;
        const severe = elapsed > interval * 2.3 || cost > interval * 1.85;
        pressure = Math.max(0, pressure + (severe ? 4 : missed ? 1 : -0.75));
        const hasHeadroom = !missed && cost <= interval * 0.72;
        stableTime = Math.max(0, stableTime + (hasHeadroom ? elapsed : -2 * elapsed));
      }
      previousFrame = now;
      if (pressure >= 7 && tier < QUALITY.length - 1) {
        tier++;
        retryAt = now + UPGRADE_COOLDOWN_MS;
      } else if (tier > 0 && now >= retryAt && stableTime >= RECOVERY_MS) {
        tier--;
      } else return false;
      this.resetTiming(now + QUALITY[tier].interval);
      return true;
    },
  };
}

module.exports = { createFrameBudget };
