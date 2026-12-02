import { Canyon, createCanyonRules } from '../canyon.js';
import { mountCanyonScene } from './canyon-scene.js';

export const canyonMode = {
  id: 'canyon',
  name: '峡谷夺旗',
  subtitle: '10 对 10 · 双旗攻防',
  size: Canyon.size,
  saveKey: 'canyon_run_v1',
  defaultLineup: ['hpal', 'rdruid', 'discpriest', 'pwar', 'subtlety', 'fdruid',
    'firemage', 'elsham', 'warrior', 'survhunter'],
  ratedCounts: [3, 1, 2, 2, 2],
  objectiveLabel: '旗帜',
  objectiveHint: '己旗归位才可交旗',
  compactFeed: true,
  background: 0x1c2a28,
  createSimulation: () => createSimulation(createCanyonRules()),
  mountScene: viewMount,
  clock: remaining => Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0'),
  lineupHint: kind => kind === 'random' ? '10 个位置独立随机' : '3 治疗 · 1 前排 · 2 潜行 · 2 远程 · 2 机动',
  feed: sim => sim.flagEvents,

  result(sim, win, draw) {
    return {
      title: draw ? '平 局' : win ? '联 盟 获 胜' : '部 落 获 胜',
      rows: [['夺旗比分', sim.score.p + ' : ' + sim.score.e]],
      note: sim.reason === 'score' ? '率先夺下三面旗帜'
        : draw ? '时间到，双方夺旗数相同' : '时间到，夺旗数领先',
    };
  },

  buildObjectives(sim, $) {
    $('node-list').innerHTML = Canyon.sides.map(side => {
      const name = Canyon.teamNames[side] + '旗帜';
      return '<button type="button" class="nrow" id="flag-row-' + side + '" title="定位' + name + '">' +
        '<i class="ndot ' + side + '"></i><span class="nn">' + name +
        '</span><span class="flag-status" id="flag-' + side + '"></span></button>';
    }).join('');
  },

  refreshObjectives(sim, $) {
    for (const side of Canyon.sides) {
      const flag = sim.flags[side];
      const point = flag.carrier || flag;
      const button = $('flag-row-' + side);
      button.dataset.cameraX = point.x;
      button.dataset.cameraY = point.y;
      button.dataset.cameraHeight = sim.elevationAt(point.x, point.y, point);
      const value = $('flag-' + side);
      value.textContent = flag.status === 'home' ? '在座' : flag.status === 'carried'
        ? Canyon.teamNames[flag.carrier.side] + ' ' + CLASSES[flag.carrier.cls].name + ' 持旗'
        : '掉落 · ' + Math.max(0, Math.ceil(flag.returnAt - sim.t)) + ' 秒归位';
      value.dataset.status = flag.status;
    }
  },
};

function viewMount(view, root) {
  if (!document.getElementById('canyon-style')) {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.id = 'canyon-style';
    stylesheet.href = new URL('./canyon.css', import.meta.url).href;
    document.head.appendChild(stylesheet);
  }
  return mountCanyonScene(view, root);
}
