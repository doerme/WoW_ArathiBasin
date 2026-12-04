const QUALITY = [
  { ratio: 2, fps: 30 },
  { ratio: 2, fps: 24 },
  { ratio: 2, fps: 20 },
  { ratio: 1.75, fps: 20 },
];
const RECOVERY_MS = 3500;
const UPGRADE_COOLDOWN_MS = 8000;

function createFrameBudget(threeD = true) {
  let tier = QUALITY.findIndex(({ fps }) => fps === (threeD ? 24 : 30));
  const interval = () => 1000 / QUALITY[tier].fps;
  let nextFrame = 0;
  let previousFrame = null;
  let pressure = 0;
  let stableTime = 0;
  let retryAt = 0;

  return {
    get ratio() { return QUALITY[tier].ratio; },
    canRender(now) {
      if (now + 1 < nextFrame) return false;
      const period = interval();
      nextFrame = Math.max(nextFrame + period, now + period * 0.55);
      return true;
    },
    resetTiming(now) {
      nextFrame = now;
      previousFrame = null;
      pressure = 0;
      stableTime = 0;
    },
    sample(now, cost) {
      const period = interval();
      if (previousFrame !== null) {
        const elapsed = now - previousFrame;
        const missed = elapsed > period * 1.3 || cost > period * 0.88;
        const severe = elapsed > period * 2.3 || cost > period * 1.85;
        pressure = Math.max(0, pressure + (severe ? 4 : missed ? 1 : -0.75));
        const hasHeadroom = !missed && cost <= period * 0.72;
        stableTime = Math.max(0, stableTime + (hasHeadroom ? elapsed : -2 * elapsed));
      }
      previousFrame = now;
      if (pressure >= 7 && tier < QUALITY.length - 1) {
        tier++;
        retryAt = now + UPGRADE_COOLDOWN_MS;
      } else if (tier > 0 && now >= retryAt && stableTime >= RECOVERY_MS) {
        tier--;
      } else return false;
      this.resetTiming(now + interval());
      return true;
    },
  };
}

module.exports = { createFrameBudget };
