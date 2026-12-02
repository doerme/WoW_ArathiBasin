import * as THREE from 'three';
import { OrbitControls } from '../lib/three/addons/controls/OrbitControls.js';
import { UnitFigures } from './unit-figures.js';
import { formHeight, unitForm } from './unit-forms.js';

export function createModelPreview(panel) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111810);
  const camera = new THREE.PerspectiveCamera(33, 1, 1, 500);
  camera.position.set(58, 42, 86);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  panel.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 15, 0);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minDistance = 48;
  controls.maxDistance = 190;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xc4d9ff, 0x555143, 2));
  const keyLight = new THREE.DirectionalLight(0xffe6ba, 2.4);
  keyLight.position.set(30, 60, 36);
  scene.add(keyLight);
  const ground = new THREE.GridHelper(140, 14, 0x535d42, 0x2e382d);
  scene.add(ground);

  let appearance, unit, modelHeight, pose = 'idle', poseStart = 0;
  const figures = new UnitFigures(scene, 1, { modelFor: () => appearance || {}, showIndicators: false });
  const floor = () => 0;
  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = panel;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }).observe(panel);

  function frame(timestamp) {
    requestAnimationFrame(frame);
    if (!unit || panel.hidden) return;
    const now = timestamp / 1000;
    const elapsed = now - poseStart;
    unit.castKind = pose === 'cast' ? 'attack' : '';
    unit.y = pose === 'walk' ? Math.sin(elapsed * 2) * 7 : 0;
    unit.weaponStrike = pose === 'strike' ? {
      time: now - (elapsed % 0.8), yaw: 0.6, hand: Math.floor(elapsed / 0.8) % 2 ? -1 : 1,
    } : null;
    figures.sync([unit], now, floor);
    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  return {
    update(cls, settings, action) {
      if (unit?.cls !== cls) {
        unit = { cls, role: CLASSES[cls].role, side: 'p', x: 0, y: 0 };
      }
      appearance = settings;
      const height = formHeight(unitForm(unit, 0, settings || {}), settings);
      if (height !== modelHeight) {
        const offset = camera.position.clone().sub(controls.target);
        const distance = Math.max(100, (height / 2 + 8) / Math.tan(camera.fov * Math.PI / 360));
        controls.target.y = height * 0.45;
        camera.position.copy(controls.target).add(offset.setLength(distance));
        controls.update();
        modelHeight = height;
      }
      if (pose !== action) {
        pose = action;
        poseStart = performance.now() / 1000;
      }
    },
  };
}
