import * as THREE from '../lib/three/three.module.min.js';

const colors = { p: '#87bde8', e: '#df9978' };

export const secondsUntil = (sim, time) => Math.max(0, Math.ceil(time - sim.t));

export function revivalService(sim, id, side) {
  const elapsed = sim.t - (sim.revivalPulses.get(id) ?? -Infinity);
  const pulse = side && elapsed >= 0 && elapsed < 1.2 ? 1 - elapsed / 1.2 : 0;
  return {
    side, pulse,
    detail: !side ? '复活暂停' : pulse ? '正在复活' : '下波复活 · ' + secondsUntil(sim, sim.nextRespawn) + ' 秒',
  };
}

function addMesh(root, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  root.add(object);
  return object;
}

function buildAttendant(root, guide, miner) {
  const figure = new THREE.Group();
  root.add(figure);
  const robe = new THREE.MeshLambertMaterial({ color: 0x7996a3, flatShading: true });
  const leather = new THREE.MeshLambertMaterial({ color: miner ? 0x53463a : 0x373c36, flatShading: true });
  const skin = new THREE.MeshLambertMaterial({ color: guide ? 0xc1ddd8 : 0xc19c7b, flatShading: true });
  const lamp = new THREE.MeshBasicMaterial({ color: 0xb6dfaf });
  addMesh(figure, new THREE.CylinderGeometry(6.5, guide ? 12 : 9, 22, 6), robe, 0, 18, 0);
  addMesh(figure, new THREE.IcosahedronGeometry(6.1, 0), skin, 0, 34, 0);
  addMesh(figure, new THREE.CylinderGeometry(4.8, 7, 4, 6), leather, 0, 38, 0);
  addMesh(figure, new THREE.BoxGeometry(15, 3, 11), leather, 0, 21, 0);
  const sleeves = [];
  for (const side of [-1, 1]) {
    const sleeve = addMesh(figure, new THREE.CylinderGeometry(3.3, 2.1, 13, 5), robe, side * 8, 23, 0);
    sleeve.rotation.z = side * 0.34;
    sleeves.push(sleeve);
    if (!guide) addMesh(figure, new THREE.BoxGeometry(6, 8, 8), leather, side * 4.5, 4, 0);
  }
  let ring = null;
  if (guide) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xc1eee0, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0,
    });
    ring = addMesh(root, new THREE.RingGeometry(16, 18, 24), material, 0, 1, 0);
    ring.rotation.x = -Math.PI / 2;
    addMesh(figure, new THREE.CylinderGeometry(1.4, 1.8, 30, 6), leather, 14, 17, 1);
    addMesh(figure, new THREE.IcosahedronGeometry(3.6, 0), lamp, 14, 34, 1);
  } else {
    addMesh(root, new THREE.BoxGeometry(17, 12, 15), leather, -18, 6, 6);
    addMesh(root, new THREE.BoxGeometry(16, 1.8, 2.8), lamp, -18, 12.5, 6);
  }
  return { figure, robe, lamp, sleeves, ring };
}

function serviceSign(root, height) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 100;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false }));
  sprite.scale.set(142, 27.7, 1);
  sprite.position.y = height;
  root.add(sprite);
  let lastText = '';
  return (name, detail, color, visible) => {
    sprite.visible = visible;
    if (!visible) return;
    const text = name + '\n' + detail + '\n' + color;
    if (text === lastText) return;
    lastText = text;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#141b18e8';
    context.fillRect(3, 4, 506, 92);
    context.fillStyle = color;
    context.fillRect(3, 91, 506, 5);
    context.font = 'bold 29px system-ui, Microsoft YaHei, sans-serif';
    context.textAlign = 'center';
    context.fillText(name, 256, 39, 470);
    context.fillStyle = '#edf0e4';
    context.font = '23px system-ui, Microsoft YaHei, sans-serif';
    context.fillText(detail, 256, 74, 470);
    texture.needsUpdate = true;
  };
}

export function mountBattlefieldServices(root, sites, sim) {
  const actors = sites.map(site => {
    const group = new THREE.Group();
    group.name = site.id;
    group.position.set(site.x, sim.elevationAt(site.x, site.y, site), site.y);
    root.add(group);
    const guide = site.role === 'revival';
    const model = site.existingModel ? null : buildAttendant(group, guide, site.role === 'mine');
    const sign = serviceSign(group, site.existingModel ? 79 : 68);
    return { site, group, model, guide, sign };
  });

  return (battle, camera, canSee) => {
    for (const { site, group, model, guide, sign } of actors) {
      group.visible = canSee(site);
      if (!group.visible) continue;
      const { side, detail, pulse = 0, color = colors[side] || '#c2bb95' } = site.status(battle);
      if (model) {
        model.figure.visible = !guide || Boolean(side);
        model.robe.color.set(color);
        model.lamp.color.set(color);
        if (model.ring) {
          model.ring.visible = pulse > 0;
          model.ring.material.opacity = pulse * 0.72;
          model.ring.scale.setScalar(1 + (1 - pulse) * 1.9);
          for (const [index, sleeve] of model.sleeves.entries()) {
            sleeve.rotation.z = (index ? 1 : -1) * (0.34 + 1.5 * pulse);
          }
        }
      }
      const nearby = camera.position.distanceToSquared(group.position) < 1250 ** 2;
      sign(site.name, detail, color, nearby && (!guide || Boolean(side)));
    }
  };
}
