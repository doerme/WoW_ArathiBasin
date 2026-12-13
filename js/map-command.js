import { BattleMinimap, minimapPoint } from './battle-minimap.js';

const SQUAD_COLORS = ['#80c8ff', '#eec66f', '#9bdd9d', '#e897c0', '#92e2d5', '#f3a182', '#b8a6f1', '#e8dfac'];
const TARGET_RADIUS = 17;
const DRAW_SIZE = 1280;
const TERRAIN_SIZE = 384;
const SCROLL_EDGE = 30;

function classFamily(cls) {
  return CLASS_FAMILY[cls] ?? CLASS_FAMILY[LEGACY_CLASS[cls]] ?? CLASSES[cls].name;
}

export class MapCommand {
  constructor(root, canOrder, onOrder, onDelegate, classColor) {
    this.root = root;
    this.canOrder = canOrder;
    this.onOrder = onOrder;
    this.classColor = classColor;
    this.squads = root.querySelector('#map-command-squad-flags');
    this.classes = root.querySelector('#map-command-class-flags');
    this.roster = root.querySelector('#map-command-roster');
    this.formation = root.querySelector('#map-command-formation');
    this.rosterPanels = this.roster.closest('.map-command-control-panels');
    this.modeButton = root.querySelector('#map-command-mode');
    this.delegate = root.querySelector('#map-command-delegate');
    this.hint = root.querySelector('.map-command-hint');
    this.status = root.querySelector('#map-command-status');
    this.map = root.querySelector('#map-command-drop');
    this.objectives = root.querySelector('#map-command-objectives');
    this.ghost = root.querySelector('#map-command-drag-flag');
    this.minimap = new BattleMinimap(root.querySelector('canvas'), null, null, DRAW_SIZE, TERRAIN_SIZE);
    this.icons = new Map();
    this.selection = null;
    this.pointer = null;
    new ResizeObserver(([entry]) => { this.updatePixelScale(entry.contentRect); }).observe(this.map);

    root.addEventListener('pointerdown', event => this.startDrag(event));
    root.addEventListener('pointermove', event => this.moveDrag(event));
    root.addEventListener('pointerup', event => this.finishDrag(event));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      root.addEventListener(type, event => {
        if (this.pointer?.id === event.pointerId) this.cancel();
      });
    }
    root.addEventListener('click', event => this.onClick(event));
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.cancel()) event.preventDefault();
    });
    this.modeButton.addEventListener('click', () => {
      this.setCommandMode(this.commandBy === 'squad' ? 'class' : 'squad');
    });
    this.delegate.addEventListener('click', () => {
      if (this.sim && this.canOrder()) onDelegate(this.sim);
    });
    root.ownerDocument.defaultView.addEventListener('blur', () => this.cancel());
    root.ownerDocument.addEventListener('visibilitychange', () => this.cancel());
  }

  show(host, sim, mode) {
    this.hide();
    host.append(this.root);
    this.root.hidden = false;
    this.sim = sim;
    this.mode = mode;
    this.root.classList.toggle('map-command-tall', sim.field.h > sim.field.w);
    const layout = host.closest('#training') ?? host;
    layout.style.setProperty('--map-aspect', sim.field.w / sim.field.h);
    this.setCommandMode('squad', true);
    this.updatePixelScale(this.map.getBoundingClientRect());
    this.minimap.lastDraw = -Infinity;
    this.render(performance.now());
  }

  hide() {
    this.cancel();
    this.setLessonFocus();
    this.root.hidden = true;
    this.sim = null;
    this.setStatus('');
  }

  setCommandMode(commandBy, force = false) {
    if (!this.sim || (!force && commandBy === this.commandBy)) return;
    this.cancel();
    this.setStatus('');
    this.commandBy = commandBy;
    const byClass = commandBy === 'class';
    const label = byClass ? '按职业指挥' : '按队伍指挥';
    this.modeButton.textContent = label;
    this.modeButton.setAttribute('aria-label', `${label}，切换到${byClass ? '按队伍指挥' : '按职业指挥'}`);
    this.squads.hidden = this.formation.hidden = byClass;
    this.classes.hidden = !byClass;
    this.hint.textContent = `把${byClass ? '职业' : '队伍'}旗拖到地图下令`;
    this.rosterPanels.scrollTop = 0;
    this.refresh(true);
  }

  setLessonFocus(selector) {
    this.lessonFocus = selector;
    this.root.querySelector('[data-lesson-flag]')?.removeAttribute('data-lesson-flag');
    if (!selector) return;
    const flags = this.commandBy === 'class' ? this.classes : this.squads;
    const target = flags.querySelector(selector) ?? this.modeButton;
    target.setAttribute('data-lesson-flag', '');
    target.scrollIntoView({ block: 'nearest' });
  }

  setStatus(text, error = false) {
    if (this.status.textContent !== text) this.status.textContent = text;
    this.status.toggleAttribute('data-error', error);
  }

  flagKey(button) {
    return { kind: button.dataset.kind, id: button.dataset.kind === 'squad' ? Number(button.dataset.key) : button.dataset.key };
  }

  select(button) {
    this.root.querySelector('.map-command-flag[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    this.selection = button ? this.flagKey(button) : null;
    button?.setAttribute('aria-pressed', 'true');
    this.map.toggleAttribute('data-armed', Boolean(button));
    this.updateRecipients();
  }

  icon(cls) {
    if (!this.icons.has(cls)) this.icons.set(cls, classIcon(cls, this.classColor(cls)).toDataURL());
    return this.icons.get(cls);
  }

  refresh(force = false) {
    const sim = this.sim;
    if (!sim) return;
    const { squads, where } = sim.raidFor('p');
    this.where = where;
    const canOrder = this.canOrder();
    this.delegate.disabled = !canOrder;
    this.delegate.textContent = sim.delegate ? '托管开启' : '托管关闭';
    this.delegate.setAttribute('aria-pressed', String(sim.delegate));

    if (this.commandBy === 'class') this.refreshClasses(canOrder, force);
    else this.refreshSquads(squads, canOrder, force);
    this.updateRecipients();
  }

  refreshSquads(squads, canOrder, force) {
    const { sim } = this;
    const groups = squads.map((ids, i) => ({ ids, i })).filter(group => group.ids.length);
    const signature = groups.map(group => group.i).join(',');
    if (!this.pointer && (force || signature !== this.squadFlagSignature)) {
      this.squadFlagSignature = signature;
      this.squads.replaceChildren(...groups.map(({ i }) => this.makeFlag('squad', i, `${i + 1}队`, SQUAD_COLORS[i])));
      this.restoreSelection(this.squads);
      if (this.lessonFocus) this.setLessonFocus(this.lessonFocus);
    }
    for (const button of this.squads.children) this.updateFlag(button, squads[Number(button.dataset.key)].map(id => sim.unitById(id)), canOrder);

    const rosterSignature = JSON.stringify(squads);
    if (!this.pointer?.member && (force || rosterSignature !== this.rosterSignature)) {
      this.rosterSignature = rosterSignature;
      this.roster.innerHTML = squads.map((ids, i) => `
        <div class="map-command-group" data-squad="${i}"${ids.length ? '' : ' data-empty'} style="--flag-color:${SQUAD_COLORS[i]}">
          <div class="map-command-group-title"><strong>${i + 1}队</strong><span>空队</span></div>
          <div class="map-command-members">${ids.map(id => this.memberTile(sim.unitById(id))).join('')}</div>
        </div>`).join('');
    }
    for (const row of this.roster.children) {
      if (row.hasAttribute('data-empty')) continue;
      const members = row.querySelectorAll('.map-command-member');
      const alive = [...members].filter(tile => sim.unitById(Number(tile.dataset.id))?.dead === false).length;
      row.querySelector('.map-command-group-title span').textContent = `${alive}/${members.length}`;
    }
    this.refreshMembers(this.roster);
  }

  refreshClasses(canOrder, force) {
    const families = new Map([...new Set(CLASS_ORDER.map(cls => CLASS_FAMILY[cls]))].map(name => [name, []]));
    for (const unit of this.sim.units) {
      if (unit.side !== 'p' || unit.npc) continue;
      families.get(classFamily(unit.cls))?.push(unit);
    }
    const groups = [...families].filter(([, members]) => members.length);
    const signature = JSON.stringify(groups.map(([name, members]) =>
      [name, members.map(({ id, cls }) => [id, cls, this.where[id]])]));
    if (!this.pointer && (force || signature !== this.classRosterSignature)) {
      this.classRosterSignature = signature;
      this.classes.replaceChildren(...groups.map(([name, members]) => {
        const { cls } = members[0];
        const group = document.createElement('div');
        group.className = 'map-command-class-group';
        group.append(this.makeFlag('class', name, name, this.classColor(cls), cls));
        group.insertAdjacentHTML('beforeend', `<ul class="map-command-class-members" aria-label="${name}成员">${members.map(unit => {
          const squad = this.where[unit.id];
          return `<li>${this.memberTile(unit)}<span>${CLASSES[unit.cls].name}</span><small>${squad == null ? '未编队' : `${squad + 1}队`}</small></li>`;
        }).join('')}</ul>`);
        return group;
      }));
      this.restoreSelection(this.classes);
      if (this.lessonFocus) this.setLessonFocus(this.lessonFocus);
    }
    for (const button of this.classes.querySelectorAll('.map-command-flag')) {
      this.updateFlag(button, families.get(button.dataset.key) ?? [], canOrder);
    }
    this.refreshMembers(this.classes);
  }

  restoreSelection(container) {
    if (!this.selection) return;
    const replacement = [...container.querySelectorAll('.map-command-flag')].find(button =>
      button.dataset.kind === this.selection.kind && button.dataset.key === String(this.selection.id));
    this.select(replacement);
  }

  memberTile({ id, cls }) {
    return `<div class="map-command-member" data-id="${id}" style="--flag-color:${this.classColor(cls)}">
      <img src="${this.icon(cls)}" alt="${CLASSES[cls].name}" draggable="false"><i></i>
    </div>`;
  }

  refreshMembers(container) {
    const { sim } = this;
    for (const tile of container.querySelectorAll('[data-id]')) {
      const unit = sim.unitById(Number(tile.dataset.id));
      if (!unit) continue;
      const hp = Math.max(0, Math.min(100, Math.round(unit.hp / unit.maxHp * 100)));
      tile.title = `${CLASSES[unit.cls].name} · ${hp}% · ${sim.taskText(unit)}`;
      tile.toggleAttribute('data-dead', Boolean(unit.dead));
      tile.querySelector('i').style.width = `${hp}%`;
    }
  }

  updateRecipients() {
    if (!this.sim) return;
    const { selection, where } = this;
    this.recipients = new Set(!selection ? [] : this.sim.units.filter(unit => {
      if (unit.dead || unit.side !== 'p' || unit.npc) return false;
      return selection.kind === 'squad' ? where[unit.id] === selection.id
        : classFamily(unit.cls) === selection.id;
    }).map(unit => unit.id));
    const members = this.commandBy === 'class' ? this.classes : this.roster;
    for (const tile of members.querySelectorAll('[data-id]')) {
      tile.toggleAttribute('data-recipient', this.recipients.has(Number(tile.dataset.id)));
    }
  }

  makeFlag(kind, id, label, color, cls) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-command-flag';
    button.dataset.kind = kind;
    button.dataset.key = id;
    button.dataset.label = label;
    button.setAttribute('aria-pressed', 'false');
    button.style.setProperty('--flag-color', color);
    button.innerHTML = `<span class="map-command-banner" aria-hidden="true">${cls ? `<img src="${this.icon(cls)}" alt="">` : id + 1}</span><span>${label}</span><small></small>`;
    return button;
  }

  updateFlag(button, units, canOrder) {
    const alive = units.filter(unit => unit && !unit.dead).length;
    button.querySelector('small').textContent = alive;
    button.disabled = (!canOrder || !alive) && this.pointer?.source !== button;
  }

  updatePixelScale({ width, height }) {
    if (!this.sim || !width || !height) return;
    const { w, h } = this.sim.field;
    const longestSide = Math.max(w, h);
    this.pixelScale = Math.max(w / width, h / height) * DRAW_SIZE / longestSide;
  }

  render(now) {
    const { sim, mode } = this;
    if (!sim) return;
    if (this.pointer?.point) this.scrollRoster();
    const pixelScale = this.pixelScale || 1;
    this.minimap.render(now, {
      visible: true, sim, mode, units: sim.units, showObjectives: false, unitRadius: 2.8 * pixelScale,
      overlay: (ctx, sx, sy) => this.drawOrders(ctx, sx, sy, pixelScale),
    });
    if (this.minimap.lastDraw === now) this.refreshObjectives();
  }

  refreshObjectives() {
    const sim = this.sim;
    const targets = sim.commandTargets?.() ?? sim.nodes.map((node, id) => ({ ...node, id }));
    const key = `${this.mode.id}:${targets.map(target => target.id).join('|')}`;
    if (key !== this.targetSignature) {
      this.targetSignature = key;
      this.objectives.replaceChildren(...targets.map(target => {
        const marker = document.createElement('button');
        marker.type = 'button';
        marker.className = 'map-command-objective';
        marker.innerHTML = '<i aria-hidden="true"></i><span></span>';
        marker.querySelector('span').textContent = target.name;
        marker.setAttribute('aria-label', target.name);
        return marker;
      }));
      this.objectives.toggleAttribute('data-dense', targets.length > 8);
    }
    this.targets = targets.map((target, i) => {
      const marker = this.objectives.children[i];
      const flag = target.id === 'hf' ? sim.flags?.p : target.id === 'ef' ? sim.flags?.e : null;
      const node = typeof target.id === 'number' ? sim.nodes[target.id] : sim.nodes.find(node => node.id === target.id);
      const point = flag?.carrier ?? node?.flag ?? target;
      marker.hidden = target.id === 'base' && sim.flags?.p?.status === 'home';
      const left = point.x / sim.field.w * 100;
      marker.style.left = `${left}%`;
      marker.style.top = `${point.y / sim.field.h * 100}%`;
      marker.dataset.align = left < 18 ? 'left' : left > 82 ? 'right' : '';
      marker.dataset.side = flag?.side ?? (node?.assaultBy || node?.owner || '');
      return { x: point.x, y: point.y, id: target.id, marker };
    });
  }

  drawOrders(ctx, sx, sy, px) {
    for (const order of this.sim.orders) {
      if (order.source !== 'player' || order.side !== 'p' || this.sim.t >= order.until
          || (order.status !== 'pending' && order.status !== 'active')) continue;
      const target = this.sim.commandTargetOf(order.node);
      if (!target) continue;
      const { x, y } = this.targets?.find(point => point.id === order.node) ?? target;
      ctx.beginPath();
      ctx.setLineDash([3.5 * px, 3 * px]);
      ctx.strokeStyle = '#ffe09ab8';
      ctx.lineWidth = px;
      for (const id of order.units) {
        const unit = this.sim.unitById(id);
        if (!unit || unit.dead) continue;
        ctx.moveTo(unit.x * sx, unit.y * sy);
        ctx.lineTo(x * sx, y * sy);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x * sx, y * sy, 5 * px, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffdb86';
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffdc86';
    ctx.lineWidth = 1.5 * px;
    for (const id of this.recipients) {
      const unit = this.sim.unitById(id);
      if (!unit || unit.dead) continue;
      ctx.beginPath();
      ctx.arc(unit.x * sx, unit.y * sy, 4.5 * px, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  dropTarget(event) {
    const rect = this.map.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    let closest = null;
    let radius = TARGET_RADIUS;
    for (const point of this.targets ?? []) {
      if (point.marker.hidden) continue;
      const distance = Math.hypot(x - rect.left - point.x / this.sim.field.w * rect.width,
        y - rect.top - point.y / this.sim.field.h * rect.height);
      if (distance < radius) { closest = point; radius = distance; }
    }
    if (closest) return { destination: closest.id, marker: closest.marker };
    const point = minimapPoint(rect, this.sim.field, x, y);
    return point && { destination: { x: point.x, y: point.z } };
  }

  startDrag(event) {
    if (!this.canOrder() || !event.isPrimary || event.button !== 0 || this.pointer) return;
    const source = event.target.closest('.map-command-flag,#map-command-roster .map-command-member');
    if (!source || source.disabled) return;
    const member = source.classList.contains('map-command-member');
    this.suppressClick = false;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, source, member, moved: false };
    source.setPointerCapture(event.pointerId);
  }

  moveDrag(event) {
    const pointer = this.pointer;
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.moved) {
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 7) return;
      pointer.moved = true;
      this.onFeedback?.('flag');
      const { source, member } = pointer;
      const symbol = source.querySelector(member ? 'img' : '.map-command-banner');
      this.select(member ? null : source);
      if (member) this.setStatus('');
      this.ghost.replaceChildren(symbol.cloneNode(true), member ? symbol.alt : source.dataset.label);
      this.ghost.style.setProperty('--flag-color', source.style.getPropertyValue('--flag-color'));
      this.ghost.hidden = false;
      source.setAttribute('data-dragging', '');
    }
    const { clientX, clientY } = event;
    this.ghost.style.left = `${clientX}px`;
    this.ghost.style.top = `${clientY}px`;
    if (pointer.member) {
      pointer.point = { clientX, clientY };
      this.hoverSquad(this.squadDropTarget(event));
    } else this.hover(this.dropTarget(event));
  }

  squadDropTarget({ clientX, clientY }) {
    const group = this.root.ownerDocument.elementFromPoint(clientX, clientY)?.closest('.map-command-group');
    return group?.parentElement === this.roster ? group : null;
  }

  hoverSquad(group) {
    if (group === this.hoveredSquad) return;
    this.hoveredSquad?.removeAttribute('data-drop-hover');
    this.hoveredSquad = group;
    group?.setAttribute('data-drop-hover', '');
  }

  scrollRoster() {
    const { point } = this.pointer;
    const scroller = this.rosterPanels;
    if (scroller.scrollHeight <= scroller.clientHeight) return;
    const { top, right, bottom, left } = scroller.getBoundingClientRect();
    const { clientX: x, clientY: y } = point;
    if (x < left || x > right || y < top || y > bottom) return;
    const previous = scroller.scrollTop;
    if (y < top + SCROLL_EDGE) scroller.scrollTop -= 5;
    else if (y > bottom - SCROLL_EDGE) scroller.scrollTop += 5;
    if (scroller.scrollTop !== previous) this.hoverSquad(this.squadDropTarget(point));
  }

  hover(target) {
    this.hovered?.removeAttribute('data-drop-hover');
    this.hovered = target?.marker;
    this.hovered?.setAttribute('data-drop-hover', '');
    this.map.toggleAttribute('data-drop-hover', Boolean(target));
  }

  finishDrag(event) {
    if (this.pointer?.id !== event.pointerId) return;
    const { moved, member, source } = this.pointer;
    const target = moved && (member ? this.squadDropTarget(event) : this.dropTarget(event));
    this.cancelDrag();
    if (!moved) return;
    if (member) {
      if (target) this.moveMember(Number(source.dataset.id), Number(target.dataset.squad));
      else this.onFeedback?.('reject');
    } else if (target) this.submit(target.destination);
    else {
      this.onFeedback?.('reject');
      this.select(null);
      this.setStatus('');
    }
  }

  cancelDrag() {
    if (this.pointer) {
      const { id, moved, source, member } = this.pointer;
      this.pointer = null;
      this.suppressClick = moved && !member;
      source.removeAttribute('data-dragging');
      if (source.hasPointerCapture(id)) source.releasePointerCapture(id);
    }
    this.ghost.hidden = true;
    this.hover(null);
    this.hoverSquad(null);
  }

  cancel() {
    if (!this.pointer && !this.selection) return false;
    this.cancelDrag();
    this.select(null);
    this.setStatus('');
    return true;
  }

  onClick(event) {
    const button = event.target.closest('.map-command-flag');
    if (button) {
      if (this.suppressClick && event.detail) { this.suppressClick = false; return; }
      if (button.disabled || button.dataset.kind !== this.commandBy) return;
      this.select(button.getAttribute('aria-pressed') === 'true' ? null : button);
      this.onFeedback?.('select');
      this.setStatus(this.selection ? `已选${button.dataset.label}，点地图下令。` : '');
      return;
    }
    if (!this.map.contains(event.target)) return;
    if (!this.selection) return;
    const marker = event.target.closest('.map-command-objective');
    if (marker && !event.detail) {
      const target = this.targets.find(point => point.marker === marker);
      if (target) this.submit(target.id);
      return;
    }
    const drop = this.dropTarget(event);
    if (drop) this.submit(drop.destination);
    else this.onFeedback?.('reject');
  }

  moveMember(id, squad) {
    const { sim } = this;
    if (!sim || !this.canOrder() || sim.raidFor('p').where[id] === squad) return;
    const result = sim.assignSquad('p', id, squad);
    this.onFeedback?.(result.ok ? 'order' : 'reject');
    if (result.ok) this.setStatus(`${CLASSES[sim.unitById(id).cls].name}已调至${squad + 1}队`);
    else this.setStatus(result.message, true);
    this.refresh();
  }

  submit(destination) {
    const { sim, selection } = this;
    if (!sim || !selection || !this.canOrder()) return;
    const result = sim.playerMapOrder(selection, destination);
    if (result.ok) {
      const target = sim.commandTargetOf(result.order.node);
      const label = selection.kind === 'squad' ? `${selection.id + 1}队` : selection.id;
      this.select(null);
      this.setStatus(`${label} · ${sim.verbText(result.order.verb)}${target.name} · ${result.order.units.length} 人`);
    } else this.setStatus(result.message, true);
    this.onOrder?.(sim, selection, result);
    this.refresh();
  }
}
