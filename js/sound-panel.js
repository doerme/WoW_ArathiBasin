import { BattleAudio, preferences } from './battle-music.js';

export function bindBattleAudio(button, view) {
  const audio = new BattleAudio(view);
  const dialog = document.getElementById('sound-dialog');
  const mute = dialog.querySelector('#sound-mute');
  const rows = Array.from(dialog.querySelectorAll('[data-channel]'), row => ({
    channel: row.dataset.channel,
    checkbox: row.querySelector('[type=checkbox]'),
    slider: row.querySelector('[type=range]'),
    output: row.querySelector('output'),
  }));

  function refresh() {
    const { muted } = audio.settings;
    mute.setAttribute('aria-pressed', String(muted));
    mute.textContent = muted ? '取消静音' : '全部静音';
    let silent = true;
    for (const { channel, checkbox, slider, output } of rows) {
      const { enabled, volume } = audio.settings[channel];
      checkbox.checked = enabled;
      slider.disabled = !enabled;
      slider.value = volume;
      output.value = volume + '%';
      if (enabled && volume) silent = false;
    }
    button.querySelector('i').textContent = muted || silent ? '已静音' : '设置';
  }

  function apply() {
    audio.change();
    refresh();
  }
  for (const { channel, checkbox, slider } of rows) {
    checkbox.addEventListener('change', () => {
      audio.settings[channel].enabled = checkbox.checked;
      apply();
      preview(channel);
    });
    slider.addEventListener('input', () => {
      audio.settings[channel].volume = slider.valueAsNumber;
      apply();
    });
    slider.addEventListener('change', () => preview(channel));
  }
  function preview(channel) {
    if (channel !== 'music') audio.effect(channel === 'combat' ? 'melee' : 'select', channel);
  }

  button.addEventListener('click', () => dialog.showModal());
  dialog.querySelector('#sound-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    document.querySelector('#game-menu summary').focus({ preventScroll: true });
    audio.effect('close');
  });
  mute.addEventListener('click', () => {
    audio.settings.muted = !audio.settings.muted;
    apply();
    audio.effect('click');
  });
  dialog.querySelector('#sound-reset').addEventListener('click', () => {
    audio.settings = preferences({ getItem: () => null });
    apply();
    audio.effect('select');
  });

  function activate(event) {
    if (button.disabled || !event.isTrusted || event.repeat) return;
    if (audio.context?.state !== 'running' || (audio.failed && event.type === 'click')) audio.unlock();
  }
  for (const type of ['pointerdown','pointerup','click','keydown']) {
    document.addEventListener(type, activate, true);
  }
  document.addEventListener('visibilitychange', () => audio.visibility(document.hidden));
  audio.visibility(document.hidden);

  // Command handlers and the sound panel supply their own semantic feedback.
  document.addEventListener('click', event => {
    if (!event.isTrusted || button.disabled) return;
    const target = event.target.closest('button, summary');
    if (!target || target.disabled || target.closest(
      '#sound-dialog,#pc-send,#pc-quick,#pc-pad,#raid-callouts,#raid-menu,#raid-grid,#prep-watch,' +
      '#map-command-drop,.map-command-flag,#map-command-roster,#pc-delegate,#map-command-delegate'
    )) return;
    if (target.matches('summary')) audio.effect(target.parentElement.open ? 'close' : 'open');
    else if (target.matches('[aria-haspopup=dialog], #btn-lineup, #prep-lineup')) audio.effect('open');
    else if (target.matches('[data-unit-id],[data-camera-x],[data-side],[data-info-tab]')) audio.effect('select');
    else if (target.matches('#battle-info-close,#map-command-close,#lu-cancel')) audio.effect('close');
    else audio.effect('click');
  }, true);
  document.addEventListener('change', event => {
    if (event.target.matches('select')) audio.effect('select');
  });
  refresh();
  return audio;
}
