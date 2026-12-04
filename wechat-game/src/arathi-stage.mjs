import {
  CanvasTexture, LinearSRGBColorSpace, Mesh, OrthographicCamera, PlaneGeometry,
  Scene, ShaderMaterial, SRGBColorSpace, Vector3, WebGLRenderTarget,
} from '../../lib/three/three.module.min.js';
import { arathiMode } from '../../js/arathi-mode.js';
import { V3 } from '../../js/render3d.js';
import { loadBundledVisualConfig } from '../../js/visual-config.js';
import skills from '../../config/skill-effects.json';
import models from '../../config/spec-models.json';
import equipment from '../../config/spec-equipment.json';
import summons from '../../config/summon-models.json';
import forms from '../../config/transformation-models.json';

export function mount({ container, canvas, context, interfaceCanvas, getScreen }) {
  loadBundledVisualConfig({
    'skill-effects': skills, 'spec-models': models, 'spec-equipment': equipment,
    'summon-models': summons, 'transformation-models': forms,
  });
  V3.init(container, null, {
    rendererOptions: { canvas, context, antialias: false },
    observeResize: false,
    shadows: false,
    clouds: false,
    equipmentDetailLimit: 6,
    castHudCanvas: interfaceCanvas,
    terrainStep: 2,
    cullOffscreenUnits: true,
    batchStaticProps: true,
  });
  const world = new WebGLRenderTarget(1, 1, { colorSpace: LinearSRGBColorSpace });
  const composite = new Scene();
  const camera = new OrthographicCamera();
  const controls = new CanvasTexture(interfaceCanvas);
  controls.colorSpace = SRGBColorSpace;
  controls.generateMipmaps = false;
  controls.minFilter = controls.magFilter;
  const material = new ShaderMaterial({
    uniforms: {
      worldTexture: { value: world.texture },
      controlsTexture: { value: controls },
      showWorld: { value: false },
    },
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    vertexShader: `
      varying vec2 sampleUV;
      void main() {
        sampleUV = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D worldTexture, controlsTexture;
      uniform bool showWorld;
      varying vec2 sampleUV;
      void main() {
        vec4 controls = texture2D(controlsTexture, sampleUV);
        vec3 color = controls.rgb;
        if (showWorld && controls.a < 1.0) color = mix(texture2D(worldTexture, sampleUV).rgb, color, controls.a);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const plane = new Mesh(new PlaneGeometry(2, 2), material);
  plane.frustumCulled = false;
  composite.add(plane);

  function resizeWorld() {
    const { width, height, worldRatio, topBand, bottomBand } = getScreen();
    world.setSize(Math.max(1, Math.floor(width * worldRatio)), Math.max(1, Math.floor(height * worldRatio)));
    // The opaque HUD covers these rows. Keep a pixel for the composite's linear sampling.
    const start = Math.max(0, Math.floor(bottomBand * world.height / height) - 1);
    const end = Math.min(world.height, Math.ceil((height - topBand) * world.height / height) + 1);
    world.scissorTest = true;
    world.scissor.set(0, start, world.width, Math.max(0, end - start));
  }
  resizeWorld();

  const projected = new Vector3();
  return {
    showBattle: sim => V3.showBattle(arathiMode, sim),
    resize() {
      const { ratio } = getScreen();
      if (V3.renderer.getPixelRatio() !== ratio) V3.renderer.setPixelRatio(ratio);
      V3.resize();
      resizeWorld();
    },
    resizeWorld,
    worldBuffer: () => [world.width, world.height],
    render(time, dt, sim) {
      V3.renderer.setRenderTarget(world);
      try {
        V3.render(time, dt, sim, arathiMode);
      } finally {
        V3.renderer.setRenderTarget(null);
      }
      return V3.renderer.info.render.calls;
    },
    renderCastHud(time) { V3.renderCastHud(time); },
    present(refreshHud, showWorld) {
      if (refreshHud) controls.needsUpdate = true;
      material.uniforms.showWorld.value = showWorld;
      V3.renderer.render(composite, camera);
    },
    overview: () => V3.overview(),
    follow: (unit, sim, chase) => V3.battleCamera.follow(unit, sim, chase ? 'chase' : 'third-person'),
    setTarget(unit) { V3.controlTarget = unit; },
    selectUnit(sim, x, y) {
      const { width, height } = container.getBoundingClientRect();
      const camera = V3.battleCamera.activeCamera;
      const controller = sim.control?.unit;
      let nearest = null;
      let distance = 22;
      for (const unit of sim.units) {
        if (unit.dead || !V3.canSee(unit) || controller && !sim.targetableForControl(controller, unit)) continue;
        const z = sim.elevationAt(unit.x, unit.y, unit) + 23;
        projected.set(unit.x, z, unit.y).project(camera);
        if (projected.z < -1 || projected.z > 1) continue;
        const gap = Math.hypot(x - (projected.x + 1) * width / 2, y - (1 - projected.y) * height / 2);
        if (gap < distance) {
          distance = gap;
          nearest = unit;
        }
      }
      return nearest;
    },
  };
}
