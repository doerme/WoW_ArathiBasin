import { createFrame, clearFrame, createFx, composite } from '../lib/pixelfx/core/fx.js';

export function pixelWorldScale(definition, event) {
  const range = event.kind === 'aoe' && event.r ? Math.min(1.25, Math.max(0.65, event.r / 70)) : 1;
  return definition[1] * range;
}

export function createPixelAnimation(definition, { seed, flip = false } = {}) {
  const [module, , speed, options, life = module.meta.duration / speed] = definition;
  const { size: [width, height], origin } = module.meta;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const frame = createFrame(width, height);
  const fx = createFx(module, { x: origin[0], y: origin[1], flip, seed, ...options });
  let elapsed = 0;
  let nextFrame = 0;
  return {
    canvas, origin,
    get done() { return elapsed >= life; },
    get opacity() { return Math.max(0, Math.min(1, (life - elapsed) / 0.18)); },
    advance(dt) {
      elapsed += dt;
      if (this.done) return false;
      fx.update(dt * speed);
      if (elapsed < nextFrame) return false;
      nextFrame = elapsed + 1 / 30;
      clearFrame(frame);
      fx.draw(frame);
      composite(frame, img.data);
      ctx.putImageData(img, 0, 0);
      return true;
    },
  };
}
