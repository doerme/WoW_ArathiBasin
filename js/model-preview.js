import * as THREE from 'three';
import { OrbitControls } from '../lib/three/addons/controls/OrbitControls.js';
import { defaultEquipment, UnitFigures } from './unit-figures.js';
import { unitForm, unitModelHeight } from './unit-forms.js';
import { isWearableForm } from './unit-biped.js';

const PREVIEW_CAST_TIME = 1.5;
const PREVIEW_RELEASE_TIME = 0.30;
const PREVIEW_CAST_PAUSE = 0.75;

export function createModelPreview(panel) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111810);
  const camera = new THREE.PerspectiveCamera(33, 1, 1, 500);
  camera.position.set(58, 42, 86);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.domElement.setAttribute('aria-label', '角色模型预览');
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

  let appearance, outfit, unit, modelHeight, fittingMode, raisedWeapon, pose = 'idle', poseStart = 0;
  const figures = new UnitFigures(scene, 1, {
    modelFor: () => appearance || {}, equipmentFor: () => outfit, showIndicators: false, forceEquipmentDetail: true,
  });
  const floor = () => 0;

  function previewHandGlowSchool(cls) {
    const { attacks = [], burst, heal } = CLASSES[cls].skills || {};
    const spell = [...attacks, burst, heal].find(skill => skill?.cast) || heal || burst;
    return spell?.handGlowSchool || spell?.fxSchool || spell?.style || (spell === heal && heal ? 'holy' : 'arcane');
  }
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
    const elapsed = Math.max(0, now - poseStart);
    const showSpell = pose === 'cast' || pose === 'instant';
    const castTime = pose === 'cast' ? PREVIEW_CAST_TIME : 0;
    const phase = elapsed % (castTime + PREVIEW_RELEASE_TIME + PREVIEW_CAST_PAUSE);
    unit.castKind = phase < castTime ? 'attack' : '';
    unit.castDur = castTime;
    unit.castT = now - phase + castTime;
    unit.spellPoseAt = unit.castT;
    unit.spellPoseUntil = showSpell && !unit.castKind ? unit.spellPoseAt + PREVIEW_RELEASE_TIME : 0;
    unit.spellPoseFromCast = castTime > 0;
    unit.handGlowSchool = unit.castStyle;
    unit.mountCastUntil = pose === 'summon' ? Infinity : 0;
    unit.mounted = pose === 'ride';
    unit.y = pose === 'walk' || unit.mounted ? Math.sin(elapsed * 2) * 7 : 0;
    unit.weaponStrike = pose === 'strike' ? {
      time: now - (elapsed % 0.8), yaw: 0.6, hand: Math.floor(elapsed / 0.8) % 2 ? -1 : 1,
    } : null;
    figures.sync([unit], now, floor);
    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  return {
    update(cls, settings, action, { equipment, fitting = false } = {}) {
      if (unit?.cls !== cls) {
        unit = { id: 1, cls, role: CLASSES[cls].role, side: 'p', x: 0, y: 0, castStyle: previewHandGlowSchool(cls) };
      }
      appearance = settings;
      outfit = equipment;
      unit.mounted = action === 'ride';
      const form = unitForm(unit, 0, settings || {});
      const height = unitModelHeight(unit, 0, settings || {}, form);
      const grip = outfit?.weaponLoadout?.grip ?? settings?.equipment?.grip ?? defaultEquipment(unit, form).grip;
      const needsRoom = !unit.mounted && isWearableForm(form) && (grip === 'twoHanded' || grip === 'staff');
      if (height !== modelHeight || fitting !== fittingMode || needsRoom !== raisedWeapon) {
        const offset = camera.position.clone().sub(controls.target);
        const padding = needsRoom ? 12 : fitting ? 5 : 8;
        const distance = Math.max(fitting ? 64 : 100, (height / 2 + padding) / Math.tan(camera.fov * Math.PI / 360));
        controls.target.y = height * (needsRoom ? 0.54 : 0.45);
        camera.position.copy(controls.target).add(offset.setLength(distance));
        controls.update();
        modelHeight = height;
        fittingMode = fitting;
        raisedWeapon = needsRoom;
      }
      if (pose !== action) {
        pose = action;
        poseStart = performance.now() / 1000;
      }
    },
  };
}
