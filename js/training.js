import { setupCommanderTraining } from './commander-training.js';

const STORAGE_KEY = 'battlefield_training_v1';
const COMMANDER_LESSON = 'commander';

function readProgress(win) {
  try {
    return JSON.parse(win.localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

export function createCommanderExercise(mode, useMap = false) {
  const sim = mode.createSimulation();
  sim.reset({ time: Infinity, commanderMode: 1, target: Infinity, lineMode: 1 });
  sim.openStartGates?.();
  return {
    mode, sim, useMap, ...setupCommanderTraining(sim, useMap), stepIndex: 0,
    get step() { return this.steps[this.stepIndex]; },
  };
}

export class Training {
  constructor(root, view, mode, exit, commandUi) {
    this.root = root;
    this.view = view;
    this.mode = mode;
    this.exit = exit;
    this.commandUi = commandUi;
    const doc = root.ownerDocument;
    const win = doc.defaultView;
    this.heading = root.querySelector('#training-heading');
    this.menu = root.querySelector('#training-menu');
    this.menuStatus = root.querySelector('#training-menu-status');
    this.commanderButton = root.querySelector('#training-commander');
    this.lessonsButton = root.querySelector('#training-lessons');
    this.exitButton = root.querySelector('#training-exit');
    this.skipButton = root.querySelector('#training-skip');
    this.goal = root.querySelector('#training-goal');
    this.progress = root.querySelector('#training-progress');
    this.hint = root.querySelector('#training-copy');
    this.timer = root.querySelector('#training-timer');
    this.retry = root.querySelector('#training-retry');
    this.commandPanels = root.querySelector('#training-command-panels');
    this.touch = view.battleCamera.touchPlay;

    const progress = readProgress(win);
    this.completed = Array.isArray(progress.completed) && progress.completed.includes(COMMANDER_LESSON);
    this.skipped = progress.skipped === true;

    this.commanderButton.addEventListener('click', () => this.start());
    this.lessonsButton.addEventListener('click', () => this.showMenu());
    this.retry.addEventListener('click', () => this.start());
    this.exitButton.addEventListener('click', () => {
      if (this.active && this.canExit) this.exit();
    });
    this.skipButton.addEventListener('click', () => {
      if (!this.active || !this.required) return;
      this.skipped = true;
      this.save();
      this.exit();
    });
    this.touch.addEventListener('change', () => {
      if (this.active && this.commanderExercise) this.showMenu();
    });
    win.visualViewport?.addEventListener('resize', () => {
      if (!this.commanderExercise) return;
      this.sizeCommandScreen();
      if (doc.activeElement?.id === 'pc-input') doc.activeElement.scrollIntoView({ block: 'nearest' });
    });
    win.addEventListener('keydown', event => {
      if (!this.active || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (event.repeat) return;
      if (this.commanderExercise && this.commandUi.dismissMenu()) return;
      if (this.commanderExercise) this.showMenu();
      else if (!this.required) this.exit();
    }, { capture: true });
  }

  get active() { return !this.root.hidden; }

  get canExit() { return !this.required || this.completed || this.skipped; }

  get canOperate() { return Boolean(this.commanderExercise?.step); }

  sizeCommandScreen() {
    const height = this.root.ownerDocument.defaultView.visualViewport?.height;
    if (height) this.root.parentElement.style.setProperty('--command-visible-height', `${height}px`);
  }

  showCommandPanels(visible) {
    if (this.commandPanels.hidden === !visible) return;
    this.commandPanels.hidden = !visible;
    this.commandUi.show(visible);
    if (visible) {
      this.sizeCommandScreen();
      this.timer.setAttribute('role', 'status');
    } else {
      this.commandPanels.removeAttribute('data-text-command');
      this.root.parentElement.style.removeProperty('--command-visible-height');
      this.timer.removeAttribute('role');
    }
    this.commandFocus = null;
  }

  save() {
    const win = this.root.ownerDocument.defaultView;
    try {
      const progress = readProgress(win);
      const completed = new Set(Array.isArray(progress.completed) ? progress.completed : []);
      if (this.completed) completed.add(COMMANDER_LESSON);
      this.completed = completed.has(COMMANDER_LESSON);
      this.skipped ||= progress.skipped === true;
      win.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        inviteSeen: true, completed: [...completed], skipped: this.skipped,
      }));
    } catch {}
  }

  open({ required = false, exitLabel = required ? '进入战场' : '返回战场' } = {}) {
    this.required = required;
    this.exitButton.textContent = exitLabel;
    this.root.hidden = false;
    this.showMenu();
  }

  close() {
    this.commanderExercise = null;
    this.showCommandPanels(false);
    this.root.removeAttribute('data-map-command');
    this.root.hidden = true;
    this.view.container.inert = false;
  }

  updateNavigation() {
    this.exitButton.hidden = !this.canExit;
    this.skipButton.hidden = !this.required || this.completed || this.skipped;
  }

  showMenu(message = '') {
    this.commanderExercise = null;
    this.showCommandPanels(false);
    this.root.removeAttribute('data-map-command');
    this.root.dataset.screen = 'menu';
    this.root.scrollTop = 0;
    this.menu.hidden = false;
    this.goal.hidden = this.lessonsButton.hidden = true;
    this.heading.textContent = '新手训练';
    this.view.container.inert = true;
    this.commanderButton.textContent = this.completed ? '重练战场指挥' : '练习战场指挥';
    this.menuStatus.textContent = message;
    this.updateNavigation();
    this.heading.focus({ preventScroll: true });
  }

  start() {
    try {
      const exercise = createCommanderExercise(this.mode, this.touch.matches);
      this.showCommandPanels(false);
      this.commanderExercise = exercise;
      this.root.dataset.screen = 'commander';
      this.root.toggleAttribute('data-map-command', exercise.useMap);
      this.root.scrollTop = 0;
      this.menu.hidden = true;
      this.goal.hidden = this.lessonsButton.hidden = false;
      this.heading.textContent = '战场指挥';
      this.view.container.inert = exercise.useMap;
      if (!exercise.useMap) {
        this.view.showBattle(this.mode, exercise.sim);
        this.view.focusFriendlyFormation();
      }
      this.showCommandPanels(true);
      this.heading.focus({ preventScroll: true });
      this.updateGoal();
    } catch (error) {
      console.error('战场指挥练习加载失败', error);
      this.showMenu('战场指挥练习加载失败，请重新选择。');
    }
  }

  render(now, dt, stepSimulation) {
    const exercise = this.commanderExercise;
    if (!exercise) return;
    const { sim, mode, commander } = exercise;
    const before = sim.t;
    const advanced = commander.update(exercise, dt, stepSimulation);
    if (!exercise.useMap && sim.t !== before) this.view.trackFriendlyFormation(commander.cameraUnitIds, dt);
    if (advanced) {
      if (!exercise.step) {
        this.completed = true;
        this.save();
        this.updateNavigation();
      }
      this.updateGoal();
    }
    if (!exercise.useMap) this.view.render(now, dt, sim, mode, { showCastLabels: false, allowOccludedFreeView: true, avoidObstacles: false });
    if (this.timer.textContent !== commander.message) this.timer.textContent = commander.message;
    this.timer.hidden = !commander.message;
  }

  updateGoal() {
    const exercise = this.commanderExercise;
    if (!exercise) return;
    const { step, stepIndex, steps } = exercise;
    this.progress.textContent = step ? `${stepIndex + 1} / ${steps.length} · ${step.title}` : '本项训练完成';
    this.hint.textContent = step
      ? exercise.useMap ? step.hint : `${step.hint || step.keyboard} 镜头海拔保持不变，过高或过低时可手动调整。`
      : `可返回教程查看胜利指引，也可${this.exitButton.textContent}。`;
    this.retry.textContent = step ? '重试本项' : '重练本项';
    this.commandPanels.toggleAttribute('data-text-command', Boolean(step?.prompt));
    if (exercise.useMap) {
      this.commandPanels.querySelector('[data-lesson-flag]')?.removeAttribute('data-lesson-flag');
      if (step?.focus) this.commandPanels.querySelector(step.focus)?.setAttribute('data-lesson-flag', '');
      return;
    }
    if (step?.focus && step.focus !== this.commandFocus) {
      this.commandFocus = step.focus;
      const target = this.commandPanels.querySelector(step.focus);
      const section = target?.closest('details');
      if (section) section.open = true;
      target?.scrollIntoView({ block: 'nearest' });
    }
  }
}
