import { MathUtils, MOUSE, PerspectiveCamera, TOUCH, Vector3 } from '../lib/three/three.module.min.js';
import { touchStickOffset } from './touch-stick.js';

const MOVEMENT_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
]);
const VIEW_DIRECTIONS = {
  forward: new Vector3(0, 0, -1),
  backward: new Vector3(0, 0, 1),
  left: new Vector3(-1, 0, 0),
  right: new Vector3(1, 0, 0),
};
const PAN_STEP_SECONDS = 0.15;
const PAN_HOLD_DELAY = 180;
const EDGE_PAN_WIDTH = 16;
const IDLE_FOLLOW_DELAY = 6000;
const FOLLOW_SEARCH_INTERVAL = 250;
const TACTICAL_DISTANCE = 780;
const TACTICAL_PITCH = MathUtils.degToRad(55);
const STARTING_DISTANCE = 340;
const STARTING_LOOK_AHEAD = 36;
const FOLLOW_PITCH = MathUtils.degToRad(44);
const FOLLOW_CLEARANCE_PITCHES = [55, 65, 75].map(MathUtils.degToRad);
const CHASE_PITCH = -0.22;
export const CHASE_PITCH_LIMIT = 0.58;
const CHASE_CLEARANCE = 2;
const UP = new Vector3(0, 1, 0);
const EDITABLE = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])';
const DIALOG = '#lineup-modal:not(.hidden), #result:not(.hidden), #battle-info[open], #training[data-screen="menu"]:not([hidden])';

function rearOffset(vector, yaw, pitch, distance) {
  const horizontal = Math.cos(pitch) * distance;
  return vector.set(-Math.sin(yaw) * horizontal, Math.sin(pitch) * distance, -Math.cos(yaw) * horizontal);
}

export class BattleCamera {
  constructor(camera, controls, container, directionPad, stick) {
    this.camera = camera;
    this.chaseCamera = new PerspectiveCamera(65, camera.aspect, 1, camera.far);
    this.chaseEye = new Vector3();
    this.chasePivot = new Vector3();
    this.chaseDirection = new Vector3();
    this.chaseProbe = new Vector3();
    this.chaseDistance = null;
    this.controls = controls;
    this.container = container;
    this.keys = new Set();
    this.panSteps = new Vector3();
    this.panPress = null;
    this.lastPosition = camera.position.clone();
    this.lastTarget = controls.target.clone();
    this.desired = new Vector3();
    this.delta = new Vector3();
    this.fitOnResize = true;
    this.followedUnitId = null;
    this.viewMode = 'free';
    this.observedDeaths = null;
    this.settingView = false;
    this.edgePointer = null;
    this.stick = stick;
    this.stickDrag = null;
    this.orbitGesture = false;
    this.rotationDrag = false;
    this.tacticalView = true;
    this.idleSince = null;
    this.nextFollowSearch = 0;
    this.autoFollowPose = null;
    this.followEye = new Vector3();
    this.followSubject = new Vector3();
    this.setControlBindings();

    controls.addEventListener('change', () => {
      if (this.settingView) return;
      const moved = camera.position.distanceToSquared(this.lastPosition) > 0.0001;
      const panned = controls.target.distanceToSquared(this.lastTarget) > 0.0001;
      if (moved || panned) this.fitOnResize = false;
      if (panned) this.stopFollowing();
      else if (moved) this.noteManualInput();
    });
    controls.addEventListener('start', () => {
      if (!this.inputAvailable()) return;
      this.orbitGesture = true;
      this.noteManualInput();
    });
    controls.addEventListener('end', () => {
      if (this.orbitGesture) this.idleSince = null;
      this.orbitGesture = false;
    });

    const doc = container.ownerDocument;
    const win = doc.defaultView;
    win.addEventListener('keydown', event => {
      if (event.defaultPrevented || !this.keyboardAvailable(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'Escape' && this.viewMode !== 'free') {
        if (this.onEscape?.()) {
          event.preventDefault();
          return;
        }
        if (this.isRespawnView) event.preventDefault();
        this.stopFollowing();
        return;
      }
      if (this.isChaseView || !MOVEMENT_KEYS.has(event.code)) return;
      event.preventDefault();
      if (event.repeat) return;
      this.cancelRespawnView();
      this.noteManualInput();
      this.keys.add(event.code);
    });
    win.addEventListener('keyup', event => {
      if (this.keys.delete(event.code)) this.idleSince = null;
    });
    win.addEventListener('blur', () => this.clearInput());
    doc.addEventListener('visibilitychange', () => this.clearInput());

    if (directionPad) this.bindDirectionPad(directionPad);
    if (stick) this.bindStick(stick);
    if (controls.domElement) this.bindEdgePan(controls.domElement);
  }

  inputAvailable() {
    const doc = this.container.ownerDocument;
    return !doc.hidden && !doc.defaultView.FXDEMO && !doc.querySelector(DIALOG);
  }

  keyboardAvailable(node) {
    return !node?.closest?.(EDITABLE) && this.inputAvailable();
  }

  setControlBindings() {
    const free = this.usesTacticalControls;
    const rotate = !free || this.rotationDrag;
    this.controls.enableDamping = !free;
    this.controls.mouseButtons = {
      LEFT: rotate ? MOUSE.ROTATE : -1,
      MIDDLE: free ? MOUSE.PAN : MOUSE.DOLLY,
      RIGHT: MOUSE.PAN,
    };
    this.controls.touches = { ONE: rotate ? TOUCH.ROTATE : TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
  }

  toggleRotationDrag() {
    if (!this.usesTacticalControls || !this.inputAvailable()) return this.rotationDrag;
    this.noteManualInput();
    this.rotationDrag = !this.rotationDrag;
    this.setControlBindings();
    return this.rotationDrag;
  }

  bindEdgePan(canvas) {
    const track = event => {
      this.edgePointer = event.pointerType === 'mouse' && event.buttons === 0 && this.inputAvailable()
        ? { x: event.clientX, y: event.clientY } : null;
    };
    const clear = () => { this.edgePointer = null; };
    for (const type of ['pointerenter', 'pointermove']) canvas.addEventListener(type, track);
    for (const type of ['pointerdown', 'pointerleave', 'pointercancel']) canvas.addEventListener(type, clear);
  }

  readEdgePan(dt) {
    const pointer = this.edgePointer;
    if (!pointer || !this.usesTacticalControls) return;
    const canvas = this.controls.domElement;
    const { x, y } = pointer;
    if (canvas.ownerDocument.elementFromPoint(x, y) !== canvas) {
      this.edgePointer = null;
      return;
    }
    const { left, right, top, bottom } = canvas.getBoundingClientRect();
    const horizontal = Number(x >= right - EDGE_PAN_WIDTH) - Number(x <= left + EDGE_PAN_WIDTH);
    const vertical = Number(y >= bottom - EDGE_PAN_WIDTH) - Number(y <= top + EDGE_PAN_WIDTH);
    this.delta.set(horizontal, 0, vertical).setLength(dt);
  }

  bindDirectionPad(pad) {
    const doc = pad.ownerDocument;
    const cancel = event => {
      if (this.panPress?.id === event.pointerId) this.releasePan();
    };
    pad.addEventListener('pointercancel', cancel);
    pad.addEventListener('lostpointercapture', cancel);
    pad.addEventListener('contextmenu', event => event.preventDefault());

    for (const button of pad.querySelectorAll('[data-camera-pan]')) {
      const direction = VIEW_DIRECTIONS[button.dataset.cameraPan];
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary || this.panPress || this.isChaseView || !this.inputAvailable()) return;
        this.cancelRespawnView();
        this.noteManualInput();
        button.setPointerCapture(event.pointerId);
        this.panPress = { button, direction, id: event.pointerId, startedAt: performance.now(), holding: false };
      });
      button.addEventListener('pointerup', event => {
        const press = this.panPress;
        if (press?.id !== event.pointerId) return;
        this.releasePan();
        if (!press.holding && this.inputAvailable() &&
          button.contains(doc.elementFromPoint(event.clientX, event.clientY))) {
          this.panSteps.add(direction);
        }
      });
      button.addEventListener('click', event => {
        // Pointer activation is handled above. Keep native keyboard and assistive clicks.
        if (event.detail !== 0 || this.isChaseView || !this.inputAvailable()) return;
        this.cancelRespawnView();
        this.noteManualInput();
        this.panSteps.add(direction);
      });
    }
  }

  releasePan() {
    const press = this.panPress;
    this.panPress = null;
    if (press) this.idleSince = null;
    if (press?.button.hasPointerCapture(press.id)) press.button.releasePointerCapture(press.id);
  }

  bindStick(stick) {
    const move = event => {
      const drag = this.stickDrag;
      if (drag?.id !== event.pointerId) return;
      const { x, y, thumbX, thumbY } = touchStickOffset(event.clientX - drag.x, event.clientY - drag.y, drag.radius);
      drag.right = x;
      drag.depth = y;
      stick.style.setProperty('--stick-x', `${thumbX}px`);
      stick.style.setProperty('--stick-y', `${thumbY}px`);
    };
    stick.addEventListener('pointerdown', event => {
      if (event.button !== 0 || this.stickDrag || this.isChaseView || !this.inputAvailable()) return;
      const { left, top, width, height } = stick.getBoundingClientRect();
      if (!width || !height) return;
      event.preventDefault();
      this.cancelRespawnView();
      this.noteManualInput();
      stick.setPointerCapture(event.pointerId);
      this.stickDrag = { id: event.pointerId, x: left + width / 2, y: top + height / 2, radius: width * 0.35 };
      stick.classList.add('engaged');
      move(event);
    });
    stick.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      stick.addEventListener(type, event => {
        if (this.stickDrag?.id === event.pointerId) this.releaseStick();
      });
    }
    stick.ownerDocument.defaultView.matchMedia?.('(orientation: portrait)').addEventListener('change', () => this.releaseStick());
  }

  releaseStick() {
    if (!this.stickDrag) return;
    const { id } = this.stickDrag;
    this.stickDrag = null;
    this.idleSince = null;
    this.stick.classList.remove('engaged');
    this.stick.style.removeProperty('--stick-x');
    this.stick.style.removeProperty('--stick-y');
    if (this.stick.hasPointerCapture(id)) this.stick.releasePointerCapture(id);
  }

  clearInput() {
    this.keys.clear();
    this.panSteps.set(0, 0, 0);
    this.edgePointer = null;
    this.orbitGesture = false;
    this.noteManualInput();
    this.releasePan();
    this.releaseStick();
  }

  readPanInput(dt) {
    this.delta.copy(this.panSteps).multiplyScalar(PAN_STEP_SECONDS);
    this.panSteps.set(0, 0, 0);
    const press = this.panPress;
    if (this.stickDrag) {
      this.delta.addScaledVector(this.desired.set(this.stickDrag.right, 0, this.stickDrag.depth), dt);
    } else if (press) {
      const elapsed = (performance.now() - press.startedAt - PAN_HOLD_DELAY) / 1000;
      if (elapsed > 0) {
        press.holding = true;
        this.delta.addScaledVector(press.direction, Math.min(dt, elapsed));
      }
    } else if (!this.delta.lengthSq() && this.keys.size) {
      const forward = Number(this.keys.has('KeyW') || this.keys.has('ArrowUp'))
        - Number(this.keys.has('KeyS') || this.keys.has('ArrowDown'));
      const right = Number(this.keys.has('KeyD') || this.keys.has('ArrowRight'))
        - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'));
      this.delta.set(right, 0, -forward).setLength(dt);
    } else if (!this.delta.lengthSq()) {
      this.readEdgePan(dt);
    }
    if (!this.delta.lengthSq()) return;

    // Resolve camera-local input against the ground-plane heading on this frame.
    const heading = this.desired.copy(this.controls.target).sub(this.camera.position).setY(0).normalize();
    if (!heading.lengthSq()) heading.set(0, 0, -1);
    const forward = -this.delta.z;
    const right = this.delta.x;
    const dx = heading.x * forward - heading.z * right;
    const dz = heading.z * forward + heading.x * right;
    this.delta.set(dx, 0, dz);
  }

  rememberPose() {
    this.lastPosition.copy(this.camera.position);
    this.lastTarget.copy(this.controls.target);
  }

  setView(change) {
    this.settingView = true;
    const damping = this.controls.enableDamping;
    try {
      // Flush drag inertia before a deliberate jump to another viewpoint.
      this.controls.enableDamping = false;
      this.controls.update();
      change();
      this.controls.update();
    } finally {
      this.controls.enableDamping = damping;
      this.settingView = false;
      this.rememberPose();
    }
  }

  get isChaseView() { return this.viewMode === 'chase'; }

  get isRespawnView() { return this.viewMode === 'respawn'; }

  get isAutoFollowView() { return this.viewMode === 'auto-follow'; }

  get usesTacticalControls() { return this.viewMode === 'free' || this.isAutoFollowView; }

  get activeCamera() { return this.isChaseView ? this.chaseCamera : this.camera; }

  selectUnit(id, mode) {
    this.chaseDistance = null;
    if (this.followedUnitId === id && this.viewMode === mode) return;
    const usedTacticalControls = this.usesTacticalControls;
    this.followedUnitId = id;
    this.viewMode = mode;
    if (!this.isAutoFollowView) this.autoFollowPose = null;
    if (!usedTacticalControls || !this.usesTacticalControls) this.edgePointer = null;
    this.controls.enabled = !this.isChaseView;
    this.setControlBindings();
    this.container.dispatchEvent(new CustomEvent('battle-camera-change', {
      detail: { followedUnitId: id, viewMode: mode },
    }));
  }

  stopFollowing(viewMode = 'free') {
    this.idleSince = null;
    this.observedDeaths = null;
    this.selectUnit(null, viewMode);
  }

  cancelRespawnView() {
    if (this.isRespawnView) this.stopFollowing();
  }

  noteManualInput() {
    this.idleSince = null;
    if (this.isAutoFollowView) this.stopFollowing();
  }

  setTacticalView(enabled) {
    this.tacticalView = enabled;
    this.noteManualInput();
  }

  centerOn(sim, x, z, { elevation, startingView = false, startingYaw = Math.PI, startingPitch = 44 } = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const useDefaultPose = startingView || this.fitOnResize || !this.tacticalView || !this.usesTacticalControls;
    if (startingView) {
      x += Math.sin(startingYaw) * STARTING_LOOK_AHEAD;
      z += Math.cos(startingYaw) * STARTING_LOOK_AHEAD;
    }
    x = MathUtils.clamp(x, 0, sim.field.w);
    z = MathUtils.clamp(z, 0, sim.field.h);
    this.clearInput();
    this.stopFollowing();
    this.setTacticalView(true);
    this.fitOnResize = false;
    this.setView(() => {
      const { target } = this.controls;
      const { position } = this.camera;
      if (startingView) {
        rearOffset(position, startingYaw, MathUtils.degToRad(startingPitch), STARTING_DISTANCE);
      } else if (useDefaultPose) {
        position.set(0, Math.sin(TACTICAL_PITCH) * TACTICAL_DISTANCE, Math.cos(TACTICAL_PITCH) * TACTICAL_DISTANCE);
      } else {
        position.sub(target);
      }
      target.set(x, Number.isFinite(elevation) ? elevation : sim.groundAt(x, z), z);
      position.add(target);
      this.keepAboveGround(sim, sim.field.w, sim.field.h);
    });
  }

  follow(unit, sim, mode = 'third-person') {
    this.clearInput();
    this.fitOnResize = false;
    this.wasDead = unit.dead;
    this.observedDeaths = mode === 'chase' ? unit.deaths : null;
    this.setView(() => {
      const offset = this.delta.copy(this.camera.position).sub(this.controls.target);
      offset.clampLength(this.controls.minDistance, 510);
      this.controls.target.set(unit.x, sim.elevationAt(unit.x, unit.y, unit) + 14, unit.y);
      this.camera.position.copy(this.controls.target).add(offset);
    });
    this.selectUnit(unit.id, mode);
  }

  toggleChaseView(sim) {
    const unit = this.followedUnitId === null ? null : sim.unitById(this.followedUnitId);
    if (!unit || unit.dead) return;
    this.follow(unit, sim, this.isChaseView ? 'third-person' : 'chase');
  }

  chaseUnit(sim, restoreOverview) {
    if (!this.isChaseView) return null;
    const unit = sim.unitById(this.followedUnitId);
    if (unit && !unit.dead && unit.deaths === this.observedDeaths) return unit;
    this.stopFollowing();
    restoreOverview();
    return null;
  }

  updateChasePose({ x, y, z, yaw, height, top }, pitch = 0, dt = 0, occlusion) {
    const eye = this.chaseEye.set(x, y, z);
    const lift = Math.max(3, top + 5 - y);
    const headroom = occlusion?.distance(eye, UP, lift + CHASE_CLEARANCE) ?? lift + CHASE_CLEARANCE;
    const pivot = this.chasePivot.copy(eye);
    pivot.y += Math.min(lift, Math.max(0, headroom - CHASE_CLEARANCE));

    const angle = CHASE_PITCH + MathUtils.clamp(pitch, -CHASE_PITCH_LIMIT, CHASE_PITCH_LIMIT);
    const horizontal = Math.cos(angle);
    const back = this.chaseDirection.set(-Math.sin(yaw) * horizontal, -Math.sin(angle), -Math.cos(yaw) * horizontal);
    const desired = Math.max(42, height * 2.4);
    let allowed = desired;
    if (occlusion) {
      for (const side of [0, -CHASE_CLEARANCE, CHASE_CLEARANCE]) {
        const origin = this.chaseProbe.copy(pivot);
        origin.x += Math.cos(yaw) * side;
        origin.z -= Math.sin(yaw) * side;
        const clear = occlusion.distance(origin, back, allowed + CHASE_CLEARANCE);
        allowed = Math.max(0.05, Math.min(allowed, clear - CHASE_CLEARANCE));
      }
    }
    this.chaseDistance = this.chaseDistance === null || allowed <= this.chaseDistance
      ? allowed : MathUtils.lerp(this.chaseDistance, allowed, 1 - Math.exp(-8 * dt));
    this.chaseCamera.position.copy(pivot).addScaledVector(back, this.chaseDistance);
    this.chaseCamera.lookAt(pivot);
  }

  keepAboveGround(sim, width, depth) {
    const { position } = this.camera;
    if (position.x < 0 || position.x > width || position.z < 0 || position.z > depth) return;
    const minHeight = sim.groundAt(position.x, position.z) + 30;
    if (position.y < minHeight) {
      position.y = minHeight;
      this.camera.lookAt(this.controls.target);
    }
  }

  updateIdleFollow(now, sim, eligible, units, canSee) {
    if (!eligible || !this.tacticalView || !this.usesTacticalControls) {
      this.noteManualInput();
      return;
    }
    if (this.isAutoFollowView) {
      const unit = sim.unitById(this.followedUnitId);
      if (!unit || unit.dead || unit.deaths !== this.observedDeaths || !canSee(unit)) this.stopFollowing();
      return;
    }

    this.idleSince ??= now;
    if (now - this.idleSince < IDLE_FOLLOW_DELAY || now < this.nextFollowSearch) return;
    this.nextFollowSearch = now + FOLLOW_SEARCH_INTERVAL;
    this.camera.updateMatrixWorld();
    let closest = null;
    let nearest = Infinity;
    for (const unit of units) {
      if (unit.side !== 'p' || unit.dead || unit.npc || unit.pendingEntry || !canSee(unit)) continue;
      const elevation = sim.elevationAt(unit.x, unit.y, unit) + 14;
      const { x, y, z } = this.desired.set(unit.x, elevation, unit.y).project(this.camera);
      if (Math.abs(x) > 1 || Math.abs(y) > 1 || Math.abs(z) > 1 || !Number.isFinite(z)) continue;
      const distance = (x * this.camera.aspect) ** 2 + y ** 2;
      if (distance < nearest || (distance === nearest && unit.id < closest.id)) {
        closest = unit;
        nearest = distance;
      }
    }
    if (!closest) return;
    this.fitOnResize = false;
    this.wasDead = false;
    this.observedDeaths = closest.deaths;
    const back = this.delta.copy(this.camera.position).sub(this.controls.target);
    this.autoFollowPose = {
      distance: back.length(),
      yaw: Math.atan2(-back.x, -back.z),
      pitch: Math.atan2(back.y, Math.hypot(back.x, back.z)),
    };
    this.selectUnit(closest.id, 'auto-follow');
  }

  updateAutoFollowPose(sim, width, depth, elevation, unit, unitYaw, dt, occlusion) {
    const pose = this.autoFollowPose;
    const blend = 1 - Math.exp(-6 * dt);
    const turn = Number.isFinite(unitYaw) ? unitYaw - pose.yaw : 0;
    const yaw = pose.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * blend;
    const preferredPitch = MathUtils.lerp(pose.pitch, FOLLOW_PITCH, blend);
    const subject = this.followSubject.set(unit.x, elevation, unit.y);

    // Try the current height before raising the orbit, keeping the user's zoom at corners and walls.
    for (const pitch of [preferredPitch, pose.pitch, ...FOLLOW_CLEARANCE_PITCHES]) {
      if (pitch < preferredPitch) continue;
      const eye = rearOffset(this.followEye, yaw, pitch, pose.distance).add(this.desired);
      if (eye.x >= 0 && eye.x <= width && eye.z >= 0 && eye.z <= depth
        && eye.y < sim.groundAt(eye.x, eye.z) + 30) continue;
      if (occlusion) {
        const ray = this.delta.copy(eye).sub(subject);
        const distance = ray.length();
        if (occlusion.distance(subject, ray.normalize(), distance) < distance - 0.1) continue;
      }
      pose.yaw = yaw;
      pose.pitch = pitch;
      this.camera.position.copy(eye);
      this.controls.target.copy(this.desired);
      this.camera.lookAt(this.controls.target);
      return true;
    }
    return false;
  }

  update(dt, sim, width, depth, overviewScale = 1, {
    now = performance.now(), allowIdleFollow = false, minimapDragging = false,
    units = sim.units ?? [], canSee = () => true, unitYaw, getOcclusion,
  } = {}) {
    this.controls.update(dt);
    const doc = this.container.ownerDocument;
    if (doc.defaultView.FXDEMO) {
      this.noteManualInput();
      this.rememberPose();
      return;
    }
    if (this.keys.size && doc.activeElement?.closest?.(EDITABLE)) this.keys.clear();
    const inputAvailable = this.inputAvailable();
    if (!inputAvailable && (this.keys.size || this.panPress || this.panSteps.lengthSq()
      || this.edgePointer || this.stickDrag || this.orbitGesture)) {
      this.clearInput();
    }
    const target = this.controls.target;
    const position = this.camera.position;
    this.readPanInput(dt);
    const panning = this.delta.lengthSq() > 0;
    if (panning) {
      this.stopFollowing();
      this.fitOnResize = false;
      const speed = MathUtils.clamp(position.distanceTo(target) * 0.65, 210, 950 * overviewScale);
      this.delta.multiplyScalar(speed);
      target.add(this.delta);
      position.add(this.delta);
    }

    const usingCamera = minimapDragging || panning || this.keys.size || this.panPress || this.stickDrag || this.orbitGesture;
    this.updateIdleFollow(now, sim,
      allowIdleFollow && inputAvailable && doc.hasFocus?.() !== false && !usingCamera, units, canSee);

    const unit = this.followedUnitId === null ? null : sim.unitById(this.followedUnitId);
    if (unit) {
      const elevation = sim.elevationAt(unit.x, unit.y, unit) + 14;
      this.desired.set(unit.x, elevation, unit.y);
      const blend = this.wasDead && !unit.dead ? 1 : 1 - Math.exp(-12 * dt);
      this.desired.lerpVectors(target, this.desired, blend);
      this.wasDead = unit.dead;
      if (this.isAutoFollowView) {
        const followed = this.updateAutoFollowPose(sim, width, depth, elevation, unit, unitYaw?.(unit), dt, getOcclusion?.());
        if (!followed) this.stopFollowing();
        this.rememberPose();
        return followed ? unit : null;
      }
    } else {
      if (this.followedUnitId !== null) this.stopFollowing();
      const x = MathUtils.clamp(target.x, 0, width);
      const z = MathUtils.clamp(target.z, 0, depth);
      const dy = x === this.lastTarget.x && z === this.lastTarget.z ? 0
        : sim.groundAt(x, z) - sim.groundAt(this.lastTarget.x, this.lastTarget.z);
      this.desired.set(x, target.y + dy, z);
    }
    this.delta.copy(this.desired).sub(target);
    position.add(this.delta);
    target.copy(this.desired);

    if (!this.fitOnResize) this.keepAboveGround(sim, width, depth);
    this.rememberPose();
    return unit;
  }
}
