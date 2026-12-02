/* ==========================================================
   《阿拉希 · 十五人对十五人》
   数据层：地图 / 水域 / 据点 / 兵种 / 性格 / 战术卡（暂未启用）

   按真实阿拉希盆地排布（俯视，北在上）：
     联盟基地 · 托尔贝恩大厅 —— 西北
     部落基地 · 污染者之穴   —— 东南
     马厩（兽栏） —— 西北，联盟基地脚下
     农场         —— 东南，部落基地脚下
     矿洞         —— 东北
     伐木场       —— 西南
     铁匠铺       —— 正中，一圈水围着，南北两座木桥进出
   ========================================================== */

var FIELD = { w: 1520, h: 1140 };
var activeCanyon = null;

/* ---------- 中央水域 ----------
   铁匠铺所在的岛被一圈宽阔的水包住，只有正北、正南两座桥能进。
   水面不是正圆：边界带一点起伏，看着像天然河湾而不是护城河。
   判定和绘制用同一套 wobble，保证「看着在水里」和「真的在水里」一致。 */
var WATER = {
  cx: 760, cy: 570,
  ia: 190, ib: 180,    // 内圈（岛）—— 和伐木场 / 矿洞的地块一样大
  oa: 278, ob: 258,    // 外圈（岸）—— 跟着内圈外扩，水带宽度维持 88 / 78
};

/* 只用偶次谐波（cos 4θ / 6θ / 8θ）：
   偶次谐波在 θ → θ+π 下不变，所以每块地形都严格关于自己的中心点对称，
   整张地图在 180° 旋转下才真正对等 —— 联盟和部落走的是同一张图，
   不会出现「水面往东鼓一点、部落多绕三步」这种隐性偏差。 */
function wobble(ang, seed, amp) {
  const k = amp === undefined ? 1 : amp;
  return 1
    + k * 0.082 * Math.cos(ang * 4 + seed)
    + k * 0.048 * Math.cos(ang * 6 - seed * 1.7)
    + k * 0.026 * Math.cos(ang * 8 + seed * 0.6);
}

/* ---------- 铁匠铺岛的两个缺口（9 点 / 3 点） ----------
   岛不整圈都是崖。东、西两个方向上，崖线往里收进去一块，收出来的那片就是沙滩：
   人从水面直接走上来，再顺着一条短坡爬上铁匠铺。
   收多少只看「到 ±x 轴的角距」，所以东西两口严格对称，
   180° 旋转下也仍然对等（联盟走东口和部落走西口，路况一模一样）。 */
var BAY_SPAN = 0.62;   // 缺口半角（弧度），约 ±35°
var BAY_DEEP = 0.30;   // 崖线往里收掉半径的多少

function bayDip(ang) {
  const a = Math.atan2(Math.sin(ang), Math.cos(ang));            // 折回 [-π, π]
  const d = Math.min(Math.abs(a), Math.abs(Math.abs(a) - Math.PI));  // 到东口 / 西口的角距
  if (d >= BAY_SPAN) return 0;
  const c = Math.cos((d / BAY_SPAN) * Math.PI * 0.5);
  return c * c;          // 中心 1，边缘平滑收到 0
}

/* 桥：线段 + 半宽，线段两侧 BRIDGE_HALF 以内都算桥面
   跨水主桥仍在正北（12 点）/ 正南（6 点），保持南北中轴。
   岸上的「上桥点」另接一段短栈道，北桥朝马厩、南桥朝农场各偏 15°。
   把偏斜放在干岸那一截而不是跨水段：实测整座桥斜着搭会明显改变
   双方抢铁匠铺的先后手（联盟胜率 50% → 41%），纯粹是寻路层面的偏差，
   栈道方案视觉效果一样，但桥上的攻防路线不变。 */
/* 岛扩到 190×180 后，崖线外推到 y≈397 / 743、岸线到 y≈322 / 818：
   主桥往南北各探出去一截，跨水段仍是完整的一段木桥。 */
var BRIDGES = [
  { x1: 760, y1: 250, x2: 760, y2: 430 },   // 正北 · 12 点，跨水主桥
  { x1: 760, y1: 710, x2: 760, y2: 890 },   // 正南 · 6 点，与北桥严格点对称
];
var BRIDGE_HALF = 28;
/* 岸上的上桥栈道：绕岛心从正北/正南各偏 15°，两端严格点对称。
   (677,261) 朝马厩，(843,879) 朝农场，waterK≈1.10，都在干岸上。 */
var BRIDGE_APPROACH = [
  { x1: 677, y1: 261, x2: 760, y2: 300 },
  { x1: 843, y1: 879, x2: 760, y2: 840 },
];

/* ---------- 高低地形 ----------
   pit  矿坑（h = -1）—— 东北的矿洞是在地底挖出来的坑，四周是陡壁，下去就摔
   hill 台地（h = 1）—— 西南的伐木场架在一片台地上
   bs   铁匠铺的高台（h = 1）—— 湖心岛整块隆起，和伐木场台地一样大；
        南北两座桥的后半段都是引桥，顺着桥面就能爬上旗边；
        东西两侧收出沙滩缺口，可以从水里直接上岸走短坡
   h 是寻路和占领使用的层编号。连续高度单独保存在高度场中。 */
var TERRAIN = [
  // 湖心岛整块都是高台：台地边界和岛岸基本重合（同 ia/ib、同 seed），
  // 岛边直接是崖壁。只有东（3 点）、西（9 点）两个方向例外 ——
  // 崖线在那儿往里收了一口，留出能下水、能上岸的沙滩（见 bayDip）。
  { id: 'bs',   kind: 'hill', cx: 760,  cy: 570, ra: 190, rb: 180, seed: 2.9, amp: 0.42, h: 1, elevation: 32, bays: true },
  // 矿坑与台地是同一块形状转 180°：同心、同尺寸、同一个 seed。
  // 形状一致 = 双方从各自据点爬到旗子面前的路况完全对等。
  { id: 'pit',  kind: 'pit',  cx: 1275, cy: 350, ra: 190, rb: 180, seed: 3.1, h: -1, elevation: -52 },
  { id: 'hill', kind: 'hill', cx: 245,  cy: 790, ra: 190, rb: 180, seed: 3.1, h: 1, elevation: 96 },
];

/* 坡道：两端各自的高度 z1 / z2，half 是半宽。
   刻意做得又长又陡（140～160px），从台地下到平地要真走一段，
   跳下去就是一下，这样「跳落差」和「老实绕坡道」才有明显差别。 */
var RAMPS = [
  { x1: 760,  y1: 470, z1: 1,  x2: 760,  y2: 395, z2: 0, half: 28, bridge: true },   // 铁匠铺 · 北桥引桥
  { x1: 760,  y1: 670, z1: 1,  x2: 760,  y2: 745, z2: 0, half: 28, bridge: true },   // 铁匠铺 · 南桥引桥
  // 9 点 / 3 点的沙滩口：从水面走上来，再爬这段短坡上台地（两端会被 snapRamps 贴到崖线）
  { x1: 832,  y1: 570, z1: 1,  x2: 890,  y2: 570, z2: 0, half: 16, bay: true },   // 铁匠铺 · 东口（3 点）
  { x1: 688,  y1: 570, z1: 1,  x2: 630,  y2: 570, z2: 0, half: 16, bay: true },   // 铁匠铺 · 西口（9 点）
  { x1: 1275, y1: 520, z1: -1, x2: 1275, y2: 690, z2: 0, half: 30 },   // 矿坑 · 南口（通农场、部落）
  { x1: 1120, y1: 320, z1: -1, x2: 975,  y2: 310, z2: 0, half: 30 },   // 矿坑 · 西口（通马厩、北线）
  { x1: 245,  y1: 620, z1: 1,  x2: 245,  y2: 450, z2: 0, half: 30 },   // 台地 · 北口（通马厩、联盟）
  { x1: 400,  y1: 820, z1: 1,  x2: 545,  y2: 830, z2: 0, half: 30 },   // 台地 · 东口，正对农场
];

/* ---------- 坡道自动贴合 ----------
   地形边缘是 wobble 抖动出来的，手写坐标很容易正好落在一段「凹」进去的崖线上：
   坡道顶悬在崖外，人爬到顶发现脚下是平地，然后又想爬上去，于是在坡道口来回磨。
   以前「马厩绕上伐木场」卡死就是这个原因。
   这里沿坡道轴线把两端贴回地形本身：
     · 台地/坑那头（z≠0）贴到 terrainK ≈ 0.62 —— 稳稳踩在地形里侧
     · 平地那头（z=0）保证在 terrainK ≥ 1.32 —— 明确在崖外
   轴线不动，只改长度，所以画出来的坡道照样是斜的、看着就陡。 */
var RAMP_IN_K = 0.72, RAMP_OUT_K = 1.22;

function rampBlobOf(x, y, h) {
  let best = null, bd = 1e9;
  for (const t of TERRAIN) {
    if (t.h !== h) continue;
    const d = Math.hypot(x - t.cx, y - t.cy);
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

/* 从 (x0,y0) 沿 (ux,uy) 一直走，直到 terrainK 进到 wantBelow 那一侧 */
function walkUntilK(blob, x0, y0, ux, uy, k, wantBelow) {
  for (let s = 0; s <= 340; s += 1) {
    const x = x0 + ux * s, y = y0 + uy * s;
    const kv = terrainK(x, y, blob);
    if (wantBelow ? kv <= k : kv >= k) return { x: x, y: y };
  }
  return null;
}

function snapRamps() {
  for (const r of RAMPS) {
    // 哪一头是台地/坑那头（z≠0）
    const aTop = r.z1 !== 0;
    const ax = aTop ? r.x1 : r.x2, ay = aTop ? r.y1 : r.y2, az = aTop ? r.z1 : r.z2;
    const bx = aTop ? r.x2 : r.x1, by = aTop ? r.y2 : r.y1;

    const blob = rampBlobOf(ax, ay, az);
    if (!blob) continue;

    let ux = ax - bx, uy = ay - by;
    const L = Math.hypot(ux, uy);
    if (L < 1) continue;
    ux /= L; uy /= L;

    /* 两头都按地形重新定，长度就只跨崖壁和坡脚那一小段。
       以前只有里头那头是算的、外头用死坐标，坡道会拖出两百多像素，
       变成一大片趴在草地上的浅色色块。 */
    const inner = walkUntilK(blob, ax, ay, ux, uy, RAMP_IN_K, true);
    // 引桥要沿着桥面多爬一段（桥本身就在水上方），台地/矿坑的坡道贴着崖壁就够
    let outer = walkUntilK(blob, ax, ay, -ux, -uy, r.bridge ? 1.32 : RAMP_OUT_K, false);
    if (r.bridge) {
      /* 引桥外端必须正好接到桥面外端，中间不能留缝。
         8px 高度栅格把整段桥面判成坡道，可精确判定一脱离坡道，
         waterNav 的桥轴投影就会把人往回送 —— 在引桥口来回折返出不来。 */
      let nearB = null, nearD = 1e9;
      for (const b of BRIDGES) {
        const d1 = Math.hypot(b.x1 - ax, b.y1 - ay), d2 = Math.hypot(b.x2 - ax, b.y2 - ay);
        if (Math.min(d1, d2) < nearD) { nearD = Math.min(d1, d2); nearB = { b: b, end1: d1 < d2 }; }
      }
      if (nearB) outer = nearB.end1
        ? { x: nearB.b.x2, y: nearB.b.y2 }
        : { x: nearB.b.x1, y: nearB.b.y1 };
    }

    if (inner) { if (aTop) { r.x1 = inner.x; r.y1 = inner.y; } else { r.x2 = inner.x; r.y2 = inner.y; } }
    if (outer) { if (aTop) { r.x2 = outer.x; r.y2 = outer.y; } else { r.x1 = outer.x; r.y1 = outer.y; } }
  }
}
snapRamps();


/* ---------- 据点 ---------- */
var NODES = [
  { id: 'mill', name: '伐木场', x: 330,  y: 780, r: 64, w: 1.0 },
  { id: 'mine', name: '矿洞',   x: 1190, y: 360, r: 64, w: 1.0 },
  { id: 'bs',   name: '铁匠铺', x: 760,  y: 570, r: 66, w: 1.8 },
  { id: 'farm', name: '农场',   x: 1125, y: 805, r: 64, w: 1.0 },
  { id: 'st',   name: '马厩',   x: 395,  y: 335, r: 64, w: 1.0 },
];


var NODE_BS = 2;          // 铁匠铺下标

var BASES = {
  p: { x: 210,  y: 125, r: 48 },    // 联盟 · 托尔贝恩大厅（西北）
  e: { x: 1310, y: 1015, r: 48 },   // 部落 · 污染者之穴（东南）
};

/* 道路（渲染用）：只在平地走，跨水靠南北两座桥，上山下坑靠坡道。
   只手写联盟半场，另一半按 180° 旋转自动补出来 —— 两边的引导线必须是同一张图，
   否则修路的人会不自觉地把自己那半修得顺一点。 */
var ROADS_HALF = [
  [210, 125, 395, 335],        // 营地 → 马厩
  [210, 125, 245, 450],        // 营地 → 台地北坡顶
  [395, 335, 677, 261],        // 马厩 → 北桥头（岸端朝马厩偏了 15°）
  [395, 335, 245, 450],        // 马厩 → 台地北坡顶
  [677, 261, 830, 205],        // 北桥头 → 北线
  [830, 288, 975, 310],        // 北线 → 矿坑西口
  [245, 450, 245, 620],        // 台地北口坡道
  [245, 620, 330, 780],        // 台上：北口 → 伐木场
  [330, 780, 400, 820],        // 台上：伐木场 → 东口
  [400, 820, 545, 830],        // 东口 → 坡底
  [545, 830, 843, 879],        // 坡底 → 南桥头（旋转后即矿坑线 → 北桥头）
];
var ROADS = [];
for (const r of ROADS_HALF) {
  ROADS.push(r);
  ROADS.push([FIELD.w - r[0], FIELD.h - r[1], FIELD.w - r[2], FIELD.h - r[3]]);
}

/* 把首尾相接的路段串成整条路再画：
   一段段单独描边，接头处会各留一个圆头，看着像地上散着一堆木板。 */
var ROAD_PATHS = (function () {
  const key = (x, y) => Math.round(x) + ',' + Math.round(y);
  const segs = ROADS.map(r => ({ a: [r[0], r[1]], b: [r[2], r[3]], used: false }));
  const paths = [];
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].used) continue;
    segs[i].used = true;
    const pts = [segs[i].a, segs[i].b];
    let grew = true;
    while (grew) {
      grew = false;
      for (const s2 of segs) {
        if (s2.used) continue;
        const tail = pts[pts.length - 1], head = pts[0];
        if (key(s2.a[0], s2.a[1]) === key(tail[0], tail[1])) { pts.push(s2.b); s2.used = true; grew = true; }
        else if (key(s2.b[0], s2.b[1]) === key(tail[0], tail[1])) { pts.push(s2.a); s2.used = true; grew = true; }
        else if (key(s2.a[0], s2.a[1]) === key(head[0], head[1])) { pts.unshift(s2.b); s2.used = true; grew = true; }
        else if (key(s2.b[0], s2.b[1]) === key(head[0], head[1])) { pts.unshift(s2.a); s2.used = true; grew = true; }
      }
    }
    paths.push(pts);
  }
  return paths;
})();

/* ==========================================================
   水域几何
   ========================================================== */

function segDistTo(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const L = dx * dx + dy * dy;
  if (L < 1e-6) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / L;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

/* 归一化半径：<1 在内圈（岛），1~外圈之间是水带，>1 是岸 */
function waterK(x, y) {
  const dx = (x - WATER.cx) / WATER.oa;
  const dy = (y - WATER.cy) / WATER.ob;
  return Math.hypot(dx, dy) / wobble(Math.atan2(dy, dx), 0.7);
}
function islandK(x, y) {
  const dx = (x - WATER.cx) / WATER.ia;
  const dy = (y - WATER.cy) / WATER.ib;
  return Math.hypot(dx, dy) / wobble(Math.atan2(dy, dx), 2.9, 0.42);
}
function inIsland(x, y) { return islandK(x, y) <= 1; }

/* 这里是沙滩吗：在岛上、但不在铁匠铺那块台地上。
   只有这一圈能从水面直接走上来，岛的其余几面都是直接立在水里的崖。 */
function beachAt(x, y) {
  if (!inIsland(x, y)) return false;
  return terrainK(x, y, TERRAIN_BS) > 1;
}

/* 岛的东西两个缺口。沿 ±x 轴从岛心往外扫：
   先扫到崖线（台地边界），再扫到岛岸，中间那段就是沙滩。
   算出来的点给寻路用 —— 水里上岛就往这儿游，别一头撞在崖壁上。 */
var TERRAIN_BS = TERRAIN.filter(t => t.id === 'bs')[0];

var BAYS = (function () {
  const bs = TERRAIN_BS;
  const out = [];
  for (const dir of [1, -1]) {
    let cliffS = 0, shoreS = 0;
    for (let s = 40; s < WATER.ia + 60; s += 1) {
      const x = WATER.cx + dir * s, y = WATER.cy;
      if (!cliffS && terrainK(x, y, bs) > 1) cliffS = s;
      if (cliffS && islandK(x, y) > 1) { shoreS = s; break; }
    }
    out.push({
      ang: dir > 0 ? 0 : Math.PI,
      dir: dir,
      cliffS: cliffS, shoreS: shoreS,
      // 沙滩正中的落脚点：从水面走上来的第一块干地
      x: WATER.cx + dir * (cliffS + (shoreS - cliffS) * 0.55),
      y: WATER.cy,
    });
  }
  return out;
})();

function onBridgeAt(x, y) {
  for (const b of BRIDGES) {
    if (segDistTo(x, y, b.x1, b.y1, b.x2, b.y2) <= BRIDGE_HALF) return b;
  }
  return null;
}

/* 桥头铺一小块干地（当成木栈台画）。
   水位是 wobble 抖出来的，桥头常常正好压在一个浅湾边上：从侧面过来差一步就下水，
   绕桥的整条路线会被判成「还得蹚水」然后作废，人只好硬游过去。
   有了这块栈台，四座桥头都是干的，绕桥的判定才站得住。 */
var BRIDGE_PAD = 44;
function onBridgePad(x, y) {
  for (const b of BRIDGES) {
    if (Math.hypot(x - b.x1, y - b.y1) <= BRIDGE_PAD) return true;
    if (Math.hypot(x - b.x2, y - b.y2) <= BRIDGE_PAD) return true;
  }
  return false;
}

/* 这里是不是水面（桥面和岛不算） */
function inRiver(x, y) {
  if (activeCanyon) return false;
  if (Math.abs(x - WATER.cx) >= WATER.oa * 1.16 || Math.abs(y - WATER.cy) >= WATER.ob * 1.16) return false;
  if (waterK(x, y) >= 1) return false;
  if (inIsland(x, y)) return false;
  if (onBridgePad(x, y)) return false;
  return !onBridgeAt(x, y);
}

/* 这条直线会不会蹚水 */
function segCrossRiver(x1, y1, x2, y2) {  if (inIsland(x1, y1) && inIsland(x2, y2)) return false;
  const d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 1) return inRiver(x1, y1);
  const n = Math.max(3, Math.ceil(d / 22));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (inRiver(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return true;
  }
  return false;
}

/* 这条直线会不会横穿湖心岛。
   湖水可以蹚，岛不能硬穿：岛上大半是铁匠铺那块高台，从水里游上来的人
   会卡在台地脚下那圈窄岸上，上不去也出不来，然后整局都站在那儿。
   所以只要航线横穿岛，就老老实实绕桥。 */
function segCrossIsland(x1, y1, x2, y2) {
  if (inIsland(x1, y1) || inIsland(x2, y2)) return false;
  const d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 1) return false;
  const n = Math.max(4, Math.ceil(d / 16));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (inIsland(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return true;
  }
  return false;
}

/* 从 (ux,uy) 去 (tx,ty)，走哪座桥：返回进桥点、出桥点、总绕行距离
   两座桥都搭在湖心岛上，跨到对岸要连着走两座，所以单桥走不通时要试「两桥串联」 */
function bridgeRoute(ux, uy, tx, ty) {
  let best = null;
  const legs = [];
  for (const b of BRIDGES) {
    const ramp = RAMPS.find(r => r.bridge && (r.y1 < WATER.cy) === (b.y1 < WATER.cy));
    const cost = Math.hypot(b.x2 - b.x1, b.y2 - b.y1) / ramp.speedFactor;
    legs.push({ ax: b.x1, ay: b.y1, bx: b.x2, by: b.y2, cost });
    legs.push({ ax: b.x2, ay: b.y2, bx: b.x1, by: b.y1, cost });
  }

  // 单桥
  for (const e of legs) {
    if (segCrossRiver(ux, uy, e.ax, e.ay)) continue;   // 走到桥头还得下水，这条不通
    if (segCrossRiver(e.bx, e.by, tx, ty)) continue;   // 出桥后还得下水，这条不通
    const cost = Math.hypot(ux - e.ax, uy - e.ay) + e.cost + Math.hypot(e.bx - tx, e.by - ty);
    if (!best || cost < best.cost) best = { cost: cost, ax: e.ax, ay: e.ay, bx: e.bx, by: e.by };
  }
  if (best) return best;

  // 两桥：中间踩着湖心岛过去，岛不是水面，不算蹚水
  for (const e1 of legs) {
    if (segCrossRiver(ux, uy, e1.ax, e1.ay)) continue;
    if (!inIsland(e1.bx, e1.by)) continue;
    for (const e2 of legs) {
      if (e1 === e2) continue;
      if (e1.bx === e2.bx && e1.by === e2.by) continue;          // 原路退回没意义
      if (!inIsland(e2.ax, e2.ay)) continue;
      if (segCrossRiver(e1.bx, e1.by, e2.ax, e2.ay)) continue;    // 岛上走不过去
      if (segCrossRiver(e2.bx, e2.by, tx, ty)) continue;
      const cost = Math.hypot(ux - e1.ax, uy - e1.ay)
        + Math.hypot(e1.bx - e2.ax, e1.by - e2.ay)
        + Math.hypot(e2.bx - tx, e2.by - ty) + e1.cost + e2.cost;
      if (!best || cost < best.cost) best = { cost: cost, ax: e1.ax, ay: e1.ay, bx: e2.bx, by: e2.by };
    }
  }
  return best;
}

/* ==========================================================
   高度：0 平地，-1 矿坑，1 台地，'r' 坡道
   ========================================================== */

function terrainK(x, y, t) {
  const dx = (x - t.cx) / t.ra;
  const dy = (y - t.cy) / t.rb;
  const ang = Math.atan2(dy, dx);
  const k = Math.hypot(dx, dy) / wobble(ang, t.seed, t.amp);
  /* 带缺口的地形（只有铁匠铺岛）：崖线在东西两个方向上往里收，
     收出来的那一块高度是 0 —— 就是能下水、能上岸的沙滩。 */
  return t.bays ? k / (1 - BAY_DEEP * bayDip(ang)) : k;
}

/* 站在哪块特殊地形上；不在任何一块上就是平地 0 */
function terrainAt(x, y) {
  for (let i = 0; i < TERRAIN.length; i++) {
    if (terrainK(x, y, TERRAIN[i]) <= 1) return TERRAIN[i].h;
  }
  return 0;
}

/* 站在哪一块特殊地形上（返回 id，平地返回 null）。
   两块高地高度都是 1，但隔着湖，不能当成同一层来走。 */
function blobIdAt(x, y) {
  for (let i = 0; i < TERRAIN.length; i++) {
    if (terrainK(x, y, TERRAIN[i]) <= 1) return TERRAIN[i].id;
  }
  return null;
}

/* 坡道判定用「长方形」而不是「圆头线段」：
   圆头会在两端各多顶出一个半径 30 的圆，把旁边的台地、桥面也吞进去，
   结果旗子底下被判成坡道、开旗开不了。 */
function onRampAt(x, y) {
  for (const r of RAMPS) {
    const dx = r.x2 - r.x1, dy = r.y2 - r.y1;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1) continue;
    const t = ((x - r.x1) * dx + (y - r.y1) * dy) / L2;
    if (t < -0.015 || t > 1.015) continue;
    const px = r.x1 + dx * t, py = r.y1 + dy * t;
    if (Math.hypot(x - px, y - py) <= r.half) return r;
  }
  return null;
}

/* 每帧要算上百次，实时求椭圆太贵，先铺一张 8px 的高度栅格，运行时直接查表 */
var HG_CELL = 8;
var HG_GRID = null;

function heightAtRaw(x, y) {
  if (onRampAt(x, y)) return 'r';
  return terrainAt(x, y);
}

function buildHeightGrid() {
  const w = Math.ceil(FIELD.w / HG_CELL);
  const h = Math.ceil(FIELD.h / HG_CELL);
  const arr = new Int8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) * HG_CELL, y = (j + 0.5) * HG_CELL;
      arr[j * w + i] = onRampAt(x, y) ? 9 : terrainAt(x, y);
    }
  }
  HG_GRID = { w: w, h: h, arr: arr };
}

function heightAt(x, y) {
  if (activeCanyon) return 0;
  const g = HG_GRID;
  if (!g) return heightAtRaw(x, y);
  let i = (x / HG_CELL) | 0, j = (y / HG_CELL) | 0;
  if (i < 0) i = 0; else if (i >= g.w) i = g.w - 1;
  if (j < 0) j = 0; else if (j >= g.h) j = g.h - 1;
  const v = g.arr[j * g.w + i];
  return v === 9 ? 'r' : v;
}

buildHeightGrid();

/* 连续高度和逻辑层共享地形轮廓。网格的对角线与 Three.js PlaneGeometry 一致。 */
var WATER_LEVEL = -4;
var BRIDGE_DECK = 4;

function smoothElevation(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function landElevation(x, y) {
  for (const region of TERRAIN) {
    const k = terrainK(x, y, region);
    // 崖壁在逻辑边界内落下，外侧仍接平地；坡口在下面单独切入。
    if (k < 1) return region.elevation * smoothElevation((1 - k) / 0.10);
  }
  let relief = 0;
  for (const site of [NODES[3], NODES[4], BASES.p, BASES.e]) {
    const distance = Math.hypot(x - site.x, y - site.y);
    relief = Math.max(relief, 12 * smoothElevation((150 - distance) / 80));
  }
  return relief;
}

function rampElevation(r, t) {
  return r.elevation1 + (r.elevation2 - r.elevation1) * t;
}

function rampSpeedForGrade(grade) {
  return Math.max(0.55, 1 - 0.85 * Math.abs(grade));
}

function buildElevationGrid() {
  for (const r of RAMPS) {
    r.elevation1 = landElevation(r.x1, r.y1);
    r.elevation2 = landElevation(r.x2, r.y2);
    r.length = Math.hypot(r.x2 - r.x1, r.y2 - r.y1);
    r.speedFactor = rampSpeedForGrade((r.elevation2 - r.elevation1) / r.length);
  }
  // 每对坡道共享较慢的速度，保持双方镜像开局路线的通行时间接近。
  for (const [a, b] of [[0, 1], [2, 3], [4, 6], [5, 7]]) {
    RAMPS[a].speedFactor = RAMPS[b].speedFactor = Math.min(RAMPS[a].speedFactor, RAMPS[b].speedFactor);
  }

  const cols = Math.ceil(FIELD.w / HG_CELL), rows = Math.ceil(FIELD.h / HG_CELL);
  const dx = FIELD.w / cols, dy = FIELD.h / rows;
  const values = new Float32Array((cols + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = i * dx, y = j * dy;
      let elevation = landElevation(x, y);
      const r = onRampAt(x, y);
      if (r) {
        const rx = r.x2 - r.x1, ry = r.y2 - r.y1;
        const t = Math.max(0, Math.min(1, ((x - r.x1) * rx + (y - r.y1) * ry) / (r.length * r.length)));
        const offset = Math.abs((x - r.x1) * ry - (y - r.y1) * rx) / r.length;
        const blend = smoothElevation((r.half - offset) / 9);
        elevation += (rampElevation(r, t) - elevation) * blend;
      }
      if (inRiver(x, y)) elevation = WATER_LEVEL - 4 - 12 * (1 - waterK(x, y));
      values[j * (cols + 1) + i] = elevation;
    }
  }
  return { cols, rows, dx, dy, values };
}

var ELEVATION_GRID = buildElevationGrid();

function terrainElevationAt(x, y) {
  if (activeCanyon) return activeCanyon.elevation(x, y);
  const { cols, rows, dx, dy, values } = ELEVATION_GRID;
  const gx = Math.max(0, Math.min(cols, x / dx)), gy = Math.max(0, Math.min(rows, y / dy));
  const i = Math.min(cols - 1, gx | 0), j = Math.min(rows - 1, gy | 0);
  const fx = gx - i, fy = gy - j;
  const index = j * (cols + 1) + i;
  const a = values[index], b = values[index + 1];
  const c = values[index + cols + 1], d = values[index + cols + 2];
  if (fx + fy <= 1) return a + (b - a) * fx + (c - a) * fy;
  return d + (c - d) * (1 - fx) + (b - d) * (1 - fy);
}

function bridgeDeckAt(b, t) {
  return terrainElevationAt(b.x1 + (b.x2 - b.x1) * t, b.y1 + (b.y2 - b.y1) * t) + BRIDGE_DECK;
}

function surfaceElevationAt(x, y) {
  if (activeCanyon) return activeCanyon.elevation(x, y);
  // 两座主桥都沿南北轴，桥板只占桥段内的矩形；桥头的干岸仍取地面高度。
  if (Math.abs(x - WATER.cx) <= BRIDGE_HALF) {
    for (const b of BRIDGES) {
      const t = (y - b.y1) / (b.y2 - b.y1);
      if (t >= 0 && t <= 1) return Math.max(terrainElevationAt(x, y), bridgeDeckAt(b, t));
    }
  }
  const elevation = terrainElevationAt(x, y);
  return elevation < WATER_LEVEL && inRiver(x, y) ? WATER_LEVEL : elevation;
}

function hasTerrainSight(x, y, elevation, tx, ty, targetElevation) {
  const dx = tx - x, dy = ty - y;
  const steps = Math.ceil(Math.hypot(dx, dy) / HG_CELL);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const ray = elevation + (targetElevation - elevation) * t;
    if (surfaceElevationAt(x + dx * t, y + dy * t) > ray) return false;
  }
  return true;
}

/* 连通 z=a 与 z=b 两层的坡道 */
function rampBetween(a, b) {
  for (const r of RAMPS) {
    if ((r.z1 === a && r.z2 === b) || (r.z1 === b && r.z2 === a)) return r;
  }
  return null;
}

/* 坡道位于高度 z 的那一头 */
function rampEnd(r, z) {
  return r.z1 === z ? { x: r.x1, y: r.y1 } : { x: r.x2, y: r.y2 };
}

/* ---------- 兵种：全部用圆点表示，只有大小和标记的差别 ---------- */
var ROLES = {
  /* rr 只是「画多大」，不参与碰撞与数值。原来远程 7.4、机动 7.6，
     在同一张战场上一个个人头大小不一；现在统一成 9.4（原来近战的尺寸），
     圈里放得下职业图标。 */
  melee: {
    key: 'melee', name: '近战', tag: '近战',
    hp: 108, atk: 15, cd: 0.95, range: 30, speed: 84, rr: 9.4,
  },
  ranged: {
    key: 'ranged', name: '远程', tag: '远程',
    hp: 76, atk: 13, cd: 1.28, range: 118, speed: 74, rr: 9.4, keep: 90,
  },
  scout: {
    key: 'scout', name: '机动', tag: '机动',
    hp: 88, atk: 11, cd: 0.80, range: 32, speed: 120, rr: 9.4,
  },
};

var ROLE_ORDER = ['melee', 'ranged', 'scout'];

/* 读条平衡：法系要站桩 1.5~2.5 秒读条、还会被打断，瞬发职业却 0.8~1.3 秒
   就能打一发。加入读条后近战/机动的实战 DPS 变成读条法系的 1.7 倍，
   而读条前只有 1.26 倍。这里只给「无读条的瞬发攻击」打折，按 40 局对照
   扫描取 0.60，把相对格局拉回读条前的 1.26 倍；读条技能（含读条大招）
   与治疗完全不受影响。想让近战更硬就把这个值往上调。 */
var INSTANT_BALANCE = 0.60;

/* 读条回报开关：默认 0，保持上一轮「近战/法系 DPS ≈1.1~1.2」的平衡。
   诊断实测火球单发约 19 点（敌方 18~25% 血），伤害本身并不低，
   「技能没生效」是 UI 反馈太弱，不是数值不够。若想让读条更重，
   调到 0.06~0.12（每读条秒数加成，2 秒约 +12~24%）即可；
   实测 0.25 会让法系反超近战到 0.78 倍，需同步回调 INSTANT_BALANCE。 */
var CAST_DMG_PER_SEC = 0;

/* ---------- 硬控递减 ----------
   同一目标在 CC_WINDOW 秒内连续被控，效果 100% → 50% → 25% → 免疫。
   第 4 次直接免掉，并给 CC_IMMUNE 秒免疫，防止「三个近战轮流按死一个人」。
   窗口取 8 秒：一局约 62 秒，正好八分之一 —— 短了防不住错开轮按，
   长了正常节奏的打断也会被算进递减，控制技能等于废掉。 */
var CC_WINDOW = 8;
var CC_IMMUNE = 6;

/* ---------- 混合职业的两道闸 ----------
   1) 万金油税：会奶人的职业（圣骑士/萨满/武僧/德鲁伊/牧师）输出天生低一档。
      能自愈还能打出跟纯输出一样的伤害，正面就没人处理得了。
   2) 自愈不设冷却：治疗独自面对一个输出时必须奶得起来，这条不能被削。
      真正的代价放在「占用出手」上 —— 读条/瞬发治疗和攻击共用同一个间隔，
      边打边奶就等于放弃一半输出。各职业只在数据里定自己的自愈阈值
      （heal.selfAt），血线在阈值以上时先还手，不无脑刷血。
   参数是全局的，五个混合职业一起调，避免各家一个手感。

   真正决定「谁单挑更硬」的不是这道税，而是单目标奶量（hp/秒）。
   以前圣骑士 22%/1.5s ≈ 15.9 hp/s、德鲁伊 17 hp/s，牧师 8.5、萨满 7.8，
   同一个身板差 2.3 倍：圣骑士顶着死亡骑士打不掉血，牧师一被贴就倒。
   现在五个治疗技能统一到 11~12 hp/s（见各职业 heal.pct 注释）——
   一个治疗刚好奶得住一个输出（约 10.5 dps），两个输出就奶不住，
   于是「治疗必须有人保」这条才立得住。 */
var HYBRID_DMG_TAX = 0.88;   // 带治疗技能的职业，伤害 ×

/* ---------- 距离换算 ----------
   本作坐标不是「码」：远程 40 码对应 ROLES.ranged.range = 118，所以
   1 码 ≈ 3 个坐标单位。治疗射程按魔兽官方数据取 40 码（圣骑士圣光闪现/
   圣光术、牧师快速治疗、萨满治疗链、德鲁伊愈合、武僧活血术全部是 40 码），
   只有守护唤魔师是 30 码。以前治疗写死 300/320（约 100 码），能隔着半张
   地图把人奶起来；治疗链真正的「短」在跳距，见 shaman 的 heal.jump。
   ROLES.ranged.range 现在只是「没有职业时的兜底」，实战射程走下面的
   RANGED_YD：猎人 40 码、法系 35 码、元素/平衡法术 30 码、唤魔师 25 码。 */
var YARD = 3;
var HEAL_RANGE_YD = 40;
var HEAL_RANGE = HEAL_RANGE_YD * YARD;   // 120 个坐标单位 = 40 码

/* 远程输出射程（码），按魔兽现行数值收敛：
   法师/牧师/术士 35 码，唤魔师是唯一的中距离职业（25 码），
   猎人保留最远的 40 码。
   萨满/德鲁伊虽然也会放闪电箭、月火术，但本作里是近战定位（凑 7 近战
   编制），所以它们的 30 码只在以后改成远程定位时才会生效。 */
var RANGED_YD = {
  hunter: 40, markhunter: 40, bmhunter: 40,
  mage: 35,
  discpriest: 35, shadowpriest: 35,
  priest: 35,
  warlock: 35,
  shaman: 30,
  elsham: 35,   // 元素萨：远程定位，法系 35 码
  druid: 30, bdruid: 30,
  evoker: 25,
  firemage: 35, frostmage: 35,
  affwarlock: 35, deswarlock: 35,
  devastation: 25, preservation: 25,
};
function rangeYdOf(clsKey) {
  return RANGED_YD[clsKey] || 0;
}

/* ---------- 职业：17 个可上场专精，颜色沿用职业代表色 ----------
   每职业一套技能组；专精是独立 key。旧模型（paladin / rogue / dk）只作为
   CLASSES 里的数据留存给老存档读取，不再进 CLASS_ORDER，所以不会被随机抽到、
   也不会出现在配置名单里。存档读到旧 key 时由 app.js 映射到对应专精。
   role 决定复用哪套寻路与射程。 */
var CLASS_ORDER = [
  'warrior', 'pwar', 'hpal', 'retpal', 'markhunter', 'survhunter', 'bmhunter', 'assassin', 'subtlety', 'discpriest', 'shadowpriest',
  'rstsham', 'elsham', 'ensham', 'firemage', 'frostmage', 'affwarlock', 'deswarlock', 'wwmonk', 'mwmonk', 'gdruid', 'fdruid', 'rdruid', 'bdruid',
  'fdk', 'bdk', 'havoc', 'vengeance', 'devastation', 'preservation',
];

/* 老存档里的旧模型 key → 现行专精。只为存档兼容，不参与游戏内抽取。 */
var LEGACY_CLASS = { paladin: 'hpal', rogue: 'assassin', dk: 'fdk', druid: 'rdruid', hunter: 'markhunter', priest: 'discpriest', monk: 'mwmonk', shaman: 'rstsham', mage: 'firemage', warlock: 'affwarlock', dh: 'havoc', evoker: 'devastation' };
function playableClass(k) { return CLASS_ORDER.indexOf(k) >= 0; }

/* 配置名单的下拉按职业系分组（30 个专精平铺已经难找了） */
var CLASS_FAMILY = {
  warrior: '战士', pwar: '战士',
  hpal: '圣骑士', retpal: '圣骑士',
  markhunter: '猎人', survhunter: '猎人', bmhunter: '猎人',
  assassin: '盗贼', subtlety: '盗贼',
  discpriest: '牧师', shadowpriest: '牧师',
  rstsham: '萨满', elsham: '萨满', ensham: '萨满',
  firemage: '法师', frostmage: '法师',
  affwarlock: '术士', deswarlock: '术士',
  wwmonk: '武僧', mwmonk: '武僧',
  gdruid: '德鲁伊', fdruid: '德鲁伊', rdruid: '德鲁伊', bdruid: '德鲁伊',
  fdk: '死亡骑士', bdk: '死亡骑士',
  havoc: '恶魔猎手', vengeance: '恶魔猎手',
  devastation: '唤魔师', preservation: '唤魔师',
};

/* skills 是真正接进模拟的技能：
   attacks 无 CD，轮转替代普通攻击（仍受公共攻击间隔限制）；
   heal    无 CD 治疗，队友低于阈值时优先放；
   burst   有 CD 的偏大招。
   伤害倍率以「两招平均≈1」为准，避免远程整体输出突然翻倍。 */
var CLASSES = {
  /* 武器战：第一套「攒耗资源」的技能模型。
     循环层不再是「两招轮流用」，而是一招攒怒、一招耗怒：
       英勇打击 0.65 / +20 怒   ←  没怒时的填充
       致死打击 1.40 / −40 怒   ←  有怒就放，减疗只有 3 秒，要续就得一直投怒
     均值 (0.65×2 + 1.40)/3 = 0.90，和旧版 0.85/0.95 轮转等价，
     所以换模型本身不改总输出，改的是节奏：打不到人就攒不出怒。
     攒耗比设成 2:1（20/40）是为了让 AI 只有一条判断「怒 ≥ 40 就放」，
     不会出现「攒了 3 下还差 5 点」的尴尬帧。 */
  warrior: {
    name: '武器战', color: '#C69B6D', role: 'melee',
    stat: { hp: 1.12, atk: 1.05, spd: 0.97 },
    passive: [
      { key: 'pdr', name: '坚韧', val: 0.12, desc: '受伤 -12%' },
      { key: 'veng', name: '复仇', val: 0.25, desc: '挨打后 3 秒内下次攻击 +25%' },
      { key: 'exec', name: '处决', val: 0.15, at: 0.35, desc: '对血量低于 35% 的目标伤害 +15%' },
    ],
    skills: {
      resource: { name: '怒气', max: 100, start: 20, color: '#C69B6D' },
      attacks: [
        { name: '英勇打击', dmg: 0.65, gain: 20 },
        { name: '致死打击', dmg: 1.40, cost: 40, healCut: 0.5, healCutT: 3 },
      ],
      burst: { name: '剑刃风暴', cd: 25, dmg: 1.90, aoe: 80 },
      tactical: {
        kind: 'stun', name: '风暴之锤', cd: 22, dmg: 0.50,
        cc: 1.2, range: 20 * YARD, style: 'storm', desc: '20 码内眩晕 1.2 秒',
      },
      survival: {
        kind: 'dr', name: '剑在人在', cd: 40, dr: 0.25, drT: 5, reflect: 0.15, at: 0.45,
        desc: '减伤 25% 持续 5 秒，期间反弹 15% 伤害',
      },
      mobility: {
        kind: 'charge', name: '冲锋', cd: 12, dash: 100, slow: 2.0, at: 62,
        desc: '冲向 62 码内的目标，命中减速 40% 持续 2 秒',
      },
    },
  },
  /* 防护战：坦克。怒气主要来自「挨打」，靠护盾维持生存。
     打不动人，也打不死 —— 价值是用时间换点：站住旗圈、驱逐、扛住集火。 */
  pwar: {
    name: '防护战', color: '#8C9BA5', role: 'melee',
    stat: { hp: 1.18, atk: 0.70, spd: 0.94 },
    passive: [
      { key: 'pdr', name: '盾牌精通', val: 0.12, desc: '受伤 -12%' },
      { key: 'ccres', name: '钢铁意志', val: 0.30, desc: '被控制时间 -30%' },
      { key: 'capboost', name: '坚守', val: 0.20, desc: '开旗速度 +20%' },
    ],
    skills: {
      // 被打回怒是坦克的命根子：不挨打就攒不出盾，挨打才硬
      resource: { name: '怒气', max: 100, start: 30, color: '#8C9BA5', onHurt: 3, onHurtGap: 0.6 },
      attacks: [
        { name: '盾牌猛击', dmg: 0.95, gain: 6 },
        { name: '雷霆一击', dmg: 0.72, gain: 5, aoe: 60, slow: 2.0 },
      ],
      // 耗怒：45 怒换 14% 生命的护盾，上限 45%。没有 CD，只能靠怒控制频率
      mitigate: { name: '无视苦痛', cost: 45, shield: 0.14, shieldMax: 0.45, shieldT: 8, at: 0.80, atShield: 10 },
      survival: { kind: 'dr', name: '盾墙', cd: 25, dr: 0.45, drT: 6, at: 0.55, desc: '减伤 45% 持续 6 秒' },
      tactical: {
        kind: 'stun', name: '震荡波', fxSchool: 'earth', cd: 22, dmg: 0.65, aoe: 70, range: 70,
        cc: 1.4, style: 'storm', desc: '范围眩晕 1.4 秒',
      },
      taunt: { name: '嘲讽', cd: 8, range: 40, lock: 2.5, allyAt: 0.55, desc: '强制一名敌人打自己 2.5 秒' },
    },
  },

  paladin: {
    name: '圣骑士', color: '#F48CBA', role: 'melee',
    stat: { hp: 1.08, atk: 0.95, spd: 0.98 },
    active: { name: '神圣护盾', cd: 20, dr: 0.60, drT: 6, knock: 60, desc: '6 秒减伤 40% 并震退身边敌人' },
    passive: [{ name: '光环', desc: '附近友军脱战回血 +30%' }, { name: '忠诚', desc: '守自家点时移速 +10%' }],
    skills: {
      attacks: [{ name: '十字军打击', dmg: 1.05 }],
      // 圣光闪现：16% × 117 血 / 1.5 秒读条 ≈ 11.5 hp/s（原来 22% ≈ 15.9，太能顶）
      heal: { name: '圣光闪现', pct: 0.16, range: HEAL_RANGE, at: 0.80, cast: 1.5, selfAt: 0.55 },
      burst: { name: '神圣护盾', cd: 20, dr: 0.60, drT: 6, knock: 60 },
    },
  },
  /* 奶骑（神圣骑）：治疗量和其他四个治疗持平，差别在「手套」。
     圣光道标把奶队友的 50% 复制给自己，所以团战里越奶越硬；
     圣盾术是唯一的保命窗口，保护之手改成可给自己/队友放的功能技能。 */
  hpal: {
    name: '奶骑', color: '#F48CBA', role: 'melee',
    active: { name: '圣盾术', cd: 40, dr: 1, drT: 5, cleanse: true, immune: true, desc: '解负面 + 免疫伤害 5 秒' },
    passive: [
      { name: '光环', desc: '附近友军脱战回血 +30%' },
      { key: 'beacon', name: '圣光道标', val: 0.5, desc: '对友方的治疗有 50% 复制给自己' },
      { name: '净化', desc: '自身减疗时间减半' },
    ],
    skills: {
      attacks: [{ name: '十字军打击', dmg: 1.05 }],
      // 圣光闪现：16% × 117 血 / 1.5 秒读条 ≈ 11.5 hp/s，和另外四个治疗统一
      heal: { name: '圣光闪现', pct: 0.16, range: HEAL_RANGE, at: 0.80, cast: 1.5, selfAt: 0.55 },
      burst: { name: '神圣震击', cd: 18, dmg: 0.90, heal: 0.15, style: 'holy' },
      survival: { kind: 'dr', name: '圣盾术', cd: 40, dr: 1, drT: 5, at: 0.45, cleanse: true, immune: true, desc: '解负面 + 免疫伤害 5 秒' },
      support: { name: '保护之手', cd: 40, range: HEAL_RANGE, dr: 0.30, drT: 4, allyAt: 0.60, selfAt: 0.45, desc: '给最危险的友军（也可自己）减伤 30% / 4 秒' },
      interrupt: { kind: 'kick', name: '责难', cd: 22, silence: 2, range: 20 * YARD, style: 'holy', desc: '打断目标读条并锁神圣/自然/暗影系 2 秒' },
    },
  },
  /* 惩戒骑：第三套资源模型 —— 3 点圣能。
     审判/十字军各 +1，裁决花 3：均值 (0.85×3 + 1.55)/4 = 1.025，
     乘上 hybrid 税 0.88 后是 0.90，和武器战的 0.90 完全对齐。
     审判带 2.5% 自愈，是「续航爆发」和武器战唯一的机制差别。
     复仇之怒：队友死一个就 +30% 伤害 3 秒，6 秒内只触发一次。 */
  retpal: {
    name: '惩戒骑', color: '#E7A6C0', role: 'melee',
    hybrid: true,
    active: { name: '神圣风暴', cd: 20, dmg: 1.60, aoe: 80, desc: '范围神圣伤害' },
    passive: [
      { key: 'wrath', name: '复仇之怒', val: 0.30, dur: 3, cd: 6, range: 40, desc: '队友死亡后 3 秒伤害 +30%（6 秒内只触发一次）' },
      { key: 'pdr', name: '虔诚', val: 0.08, desc: '受伤 -8%' },
      { key: 'exec', name: '处决', val: 0.15, at: 0.35, desc: '对血量低于 35% 的目标伤害 +15%' },
    ],
    skills: {
      resource: { name: '圣能', max: 3, start: 0, color: '#F48CBA' },
      attacks: [
        // 审判加 6 秒独立 CD：以前它和十字军都是 +1 圣能，资源分支永远选列表第一个，
        // 十字军打击一次都不会放。加了 CD 后审判进入冷却，攒气自然落到十字军身上。
        { name: '审判', dmg: 0.85, gain: 1, heal: 0.025, style: 'holy', cd: 6 },
        { name: '十字军打击', dmg: 0.95, gain: 1 },
        { name: '裁决', dmg: 1.55, cost: 3, style: 'holy' },
      ],
      burst: { name: '神圣风暴', cd: 20, dmg: 1.60, aoe: 80, style: 'holy' },
      tactical: { kind: 'stun', name: '制裁之锤', cd: 20, dmg: 0.45, cc: 1.2, range: 20 * YARD, style: 'holy', desc: '20 码内眩晕 1.2 秒' },
      survival: { kind: 'dr', name: '神圣护盾', cd: 30, dr: 0.40, drT: 5, at: 0.45, desc: '减伤 40% 持续 5 秒' },
    },
  },
  /* 旧猎人模型：只留数据供老存档读取（LEGACY_CLASS.hunter → markhunter），不再上场。 */
  hunter: {
    name: '猎人', color: '#AAD372', role: 'ranged',
    stat: { hp: 0.94, atk: 1.06, spd: 1.02 },
    active: { name: '瞄准射击', fxSchool: 'physical', cd: 18, dmg: 2.30, desc: '超远高伤，优先打残血' },
    passive: [{ name: '鹰眼', desc: '视野 +20%，更早触发警报' }, { name: '处决', desc: '目标低于 35% 血时伤害 +25%' }],
    skills: {
      attacks: [
        { name: '奥术射击', dmg: 1.15, style: 'arcane' },
        { name: '稳固射击', dmg: 0.85, style: 'arrow' },
      ],
      burst: { name: '瞄准射击', fxSchool: 'physical', cd: 18, dmg: 2.30, style: 'arcane' },
    },
  },
  /* 射击猎：远程平伤 + 标记增伤。处决/鹰眼沿用旧模型，补追踪（侦测潜行 +8 码）、
     猎人印记（全队对该目标 +8%）、逃脱（后跳 + 减速）、冰冻陷阱（放置型定身简化为定点定身）。 */
  markhunter: {
    name: '射击猎', color: '#B9D779', role: 'ranged',
    stat: { hp: 0.94, atk: 1.06, spd: 1.00 },
    passive: [
      { key: 'exec', name: '处决', at: 0.35, val: 0.25, desc: '目标低于 35% 血时伤害 +25%' },
      { key: 'vision', name: '鹰眼', val: 0.20, desc: '视野 +20%，更早触发警报' },
      { key: 'detect', name: '追踪', val: 8 * YARD, desc: '察觉潜行距离 +8 码' },
    ],
    skills: {
      attacks: [
        { name: '奥术射击', dmg: 1.15, style: 'arcane' },
        { name: '稳固射击', dmg: 0.85, style: 'arrow' },
      ],
      burst: { name: '瞄准射击', fxSchool: 'physical', cd: 18, dmg: 2.30, style: 'arcane', finish: true, desc: '超远高伤，优先残血' },
      survival: { kind: 'leap', name: '逃脱', cd: 30, at: 0.45, leap: 90, slow: 2, slowMul: 0.50, desc: '后跳 90 并减速追兵 50%/2s' },
      tactical: { kind: 'root', name: '冰冻陷阱', cd: 20, dmg: 0.30, root: 1.5, range: 20 * YARD, style: 'frost', desc: '20 码内定身 1.5 秒' },
      support: { kind: 'mark', name: '猎人印记', cd: 14, dur: 6, dmgTaken: 0.08, range: 140, desc: '标记目标 6 秒，全队对其伤害 +8%' },
    },
  },
  /* 生存猎：近战机动型（按 5.0 定位表归 melee，5.3 的「机动」是行为原型）。
     鱼叉把人拉近、蛛网自己定人、假死清仇恨让敌人改目标，脱战吃喝更稳。 */
  survhunter: {
    name: '生存猎', color: '#8FBC5A', role: 'melee',
    stat: { hp: 1.02, atk: 1.06, spd: 1.12 },
    fall: 0.7,   // 野外求生：跳落差伤害减轻
    passive: [
      { key: 'exec', name: '致命', at: 0.35, val: 0.15, desc: '目标低于 35% 血时伤害 +15%' },
      { key: 'vision', name: '鹰眼', val: 0.20, desc: '视野 +20%，更早触发警报' },
      { key: 'food', name: '野外求生', val: 0.25, desc: '脱战吃喝恢复量 +25%' },
    ],
    skills: {
      attacks: [
        { name: '猛禽一击', dmg: 1.00 },
        { name: '猫鼬撕咬', dmg: 0.90 },
      ],
      burst: { name: '杀戮命令', cd: 20, dmg: 1.80, desc: '一次高伤爆发' },
      survival: { kind: 'feign', name: '假死', cd: 35, at: 0.55, dur: 1.5, desc: '清空仇恨 1.5 秒，敌人改打别人' },
      tactical: { kind: 'root', name: '蛛网', cd: 20, dmg: 0.30, root: 1.2, range: 20 * YARD, desc: '20 码内定身 1.2 秒' },
      mobility: { kind: 'pull', name: '鱼叉', cd: 14, at: 46, range: 120, pull: 90, dmg: 0.30, desc: '把 120 码内目标拉近 90' },
    },
  },
  /* 兽王猎：宠物是猎人的附属战斗单元，不独立跑完整性格 —— 跟随猎人的
     性格/目标，只做「跟随 / 攻击 / 残血召回 / 阵亡等待召唤」四态。
     集中值复用引擎 rage 字段；致死/标记/免控/受击破冻都复用现有钩子，
     不为它单独开大分支。 */
  bmhunter: {
    name: '兽王猎', color: '#D2A679', role: 'ranged',
    stat: { hp: 0.98, atk: 1.08, spd: 1.02 },
    /* 兽王猎的本质：宠物是主要伤害来源，宠物输出应高于本体。
       dmg0.60 + 攻速1.8s + 被动野兽掌控 +25% + 倒刺标记 +30%，实测宠物占
       总伤约 60%、本体技能约 40%，总输出 935/场（与踏风 926/武器战 690 同档）。
       初版 dmg0.85/1.2s 输出 1767/场超模；二版 dmg0.30 被砍成「带宠物的射击猎」，
       宠物仅占 31% 丢了职业本质。当前值在「宠物主导 + 总伤受控」之间取平衡。 */
    pet: { name: '宠物', hp: 70, dmg: 0.60, atkSpd: 1.8, keep: 26,
      recallAt: 0.30, respawn: 15, color: '#D2A679' },
    passive: [
      { key: 'beastmaster', name: '野兽掌控', val: 0.25, retChance: 0.25, retGain: 6,
        desc: '宠物伤害 +25%；宠物攻击命中 25% 概率返还猎人 6 集中值' },
      { key: 'vision', name: '鹰眼', val: 0.20, desc: '视野 +20%，更早触发警报' },
      { key: 'detect', name: '追踪', val: 6 * YARD, desc: '察觉潜行距离 +6 码' },
    ],
    skills: {
      resource: { name: '集中值', max: 100, start: 0, color: '#F4D35E' },
      attacks: [
        /* 本体三技能伤害刻意压低（宠物主导）：本体只负责攒资源/标记/致死窗口，
           真正的伤害让宠物咬出来。数值砍半后总输出与踏风同档，不超模。 */
        { name: '眼镜蛇射击', dmg: 0.29, gain: 18, dot: 6, dotMul: 0.05,
          style: 'arrow', nearAvoid: true,
          desc: '瞬发攒 18 集中，挂 6 秒毒蛇钉刺；被贴脸时少放，优先拉开' },
        { name: '杀戮命令', dmg: 0.98, cost: 35, cd: 8, petBite: true, needsPet: true,
          healCut: 0.30, healCutT: 6,
          desc: '消耗 35 集中，命令宠物撕咬并附加 30% 减疗 6 秒；宠物阵亡时不可用' },
        { name: '倒刺射击', dmg: 0.31, cd: 12, gain: 6, petMark: 8, petMarkMul: 0.30,
          style: 'arrow',
          desc: '瞬发，标记目标 8 秒（宠物对其伤害 +30%），返还 6 集中' },
      ],
      /* 狂野怒火：借现有 burstT/burstMul 做猎人+宠物增伤窗口；frenzy 字段
         让 stun/fear 在这一段失效（减速照常吃），杀戮命令免消耗。 */
      burst: { name: '狂野怒火', cd: 75, burstT: 12, burstMul: 1.25, frenzy: true, dmg: 0.30,
        desc: '12 秒猎人+宠物增伤 25%，免疫眩晕/恐惧，杀戮命令不消耗集中' },
      survival: { kind: 'healpet', name: '治疗宠物', cd: 20, heal: 0.30, at: 0.55,
        desc: '宠物血量偏低且周围安全时，给宠物回 30% 血' },
      tactical: { kind: 'intimidate', name: '胁迫', cd: 30, cc: 2, range: 20 * YARD,
        desc: '命令宠物攻击并眩晕目标 2 秒，抓单/断旗专用' },
      support: { kind: 'freezetrap', name: '冰冻陷阱', cd: 30, range: 20 * YARD,
        r: 12 * YARD, dur: 4, life: 15,
        desc: '在目标位置布置陷阱，踩中冻结 4 秒，受伤即破冻；守点神器' },
    },
  },
  rogue: {
    name: '盗贼', color: '#FFF468', role: 'scout',
    stat: { hp: 0.92, atk: 1.10, spd: 1.12 },
    fall: 0.5,   // 轻身：跳落差伤害减半
    /* 潜行：真隐身。脱战 wait 秒后自动进入，移速 speed 倍；
       默认谁也看不见，只有贴到 detect（5 码）以内才有 seeRate 的几率被某个
       敌人「察觉」——察觉只是让那个人能锁他，并不会当场现形。
       真正破潜只有三种：自己出手、被任何伤害打中（含范围伤害）、
       开始吃喝或开旗。 */
    stealth: {
      speed: 0.78,
      detect: 5 * YARD,   // 15 个坐标：5 码内才有机会看见
      seeChance: 0.45,    // 每 0.5 秒判定一次，贴脸时的察觉概率
      seeMem: 2.5,        // 察觉后记住多久（秒）
      seeTick: 0.5,       // 判定间隔
      wait: 2.2,          // 脱战多久才潜得下去
    },
    active: { name: '冷血', cd: 20, dmg: 2.20, desc: '一次高强度爆发攻击' },
    passive: [
      { name: '潜行', desc: '脱战 2 秒后隐去身形，靠近敌人会被察觉' },
      { name: '疾跑', desc: '脱战移速 +25%' },
      { name: '背刺', desc: '背后攻击 +30%' },
      { name: '轻身', desc: '跳落差伤害减半' },
    ],
    skills: {
      attacks: [
        { name: '邪恶攻击', dmg: 1.05 },
        { name: '背刺', dmg: 1.15 },
      ],
      burst: { name: '冷血', cd: 20, dmg: 2.20 },
    },
  },
  /* 刺杀贼：评级里的团战位。不靠爆发，靠「进潜就能打」的平伤 +
     刀扇多线流血，波波稳定。单体偏弱、多目标才显威力。 */
  assassin: {
    name: '刺杀贼', color: '#D8D62C', role: 'scout',
    stat: { hp: 0.96, atk: 1.02, spd: 1.08 },
    fall: 0.5,
    stealth: {
      speed: 0.78, detect: 5 * YARD, seeChance: 0.45,
      seeMem: 2.5, seeTick: 0.5, wait: 2.2,
    },
    active: { name: '冷血', cd: 20, dmg: 1.60, desc: '一次中等爆发；刺杀主要靠平伤，不指望大招' },
    passive: [
      { key: 'dotboost', name: '毒药', val: 0.25, desc: '流血/毒药伤害 +25%' },
      { name: '轻身', desc: '跳落差伤害减半' },
    ],
    skills: {
      resource: { name: '连击点', max: 5, start: 0, color: '#FFF468' },
      attacks: [
        { name: '毁伤', dmg: 1.15, gain: 1 },
        { name: '毒伤', dmg: 0.85, cost: 2, dot: 6, dotMul: 0.085 },
        { name: '刀扇', dmg: 0.80, gain: 1, aoe: 60, dot: 4, dotMul: 0.055 },
      ],
      burst: { name: '冷血', cd: 20, dmg: 1.60 },
      survival: { kind: 'dr', name: '暗影斗篷', cd: 40, dr: 0.40, drT: 3, at: 0.42 },
      tactical: { kind: 'stun', name: '致盲', cd: 22, dmg: 0.30, blind: 1.5, range: 20 * YARD, stealthHold: true, desc: '致盲 1.5 秒，受击立刻解除' },
    },
  },
  /* 敏锐贼：评级里的外场单杀位。平伤低、爆发长，攒满连击点后
     暗影之舞开一轮 6 秒窗口倾泻；团战有奶就打不动，别往人堆里挤。 */
  subtlety: {
    name: '敏锐贼', color: '#E8D34A', role: 'scout',
    stat: { hp: 0.94, atk: 1.10, spd: 1.14 },
    fall: 0.5,
    stealth: {
      speed: 0.82, detect: 5 * YARD, seeChance: 0.45,
      seeMem: 2.5, seeTick: 0.5, wait: 2.0,
    },
    active: { name: '暗影之舞', cd: 25, burstT: 6, burstMul: 2.20, desc: '6 秒内伤害 ×2.2，攒满连击点再开' },
    passive: [
      { key: 'opening', name: '先手', val: 0.40, desc: '潜行未被察觉时的第一击 +40%' },
      { name: '轻身', desc: '跳落差伤害减半' },
    ],
    skills: {
      resource: { name: '连击点', max: 5, start: 0, color: '#FFF468' },
      attacks: [
        { name: '背刺', dmg: 0.85, gain: 1 },
        { name: '出血', dmg: 0.60, gain: 1, dot: 8, dotMul: 0.045 },
      ],
      /* 暗影之舞：无 dmg 字段，靠 burstT/burstMul 给自己开增伤窗口。
         CD 25s / 窗口 6s ≈ 24% 覆盖率，不能常驻。 */
      burst: { name: '暗影之舞', cd: 25, burstT: 6, burstMul: 2.20 },
      survival: { kind: 'dr', name: '消失', cd: 35, vanish: true, dr: 0.30, drT: 2, at: 0.30 },
      tactical: { kind: 'stun', name: '偷袭', cd: 20, dmg: 0.45, cc: 1.2, range: 20 * YARD, stealthHold: true, desc: '潜行中眩晕 2 秒' },
    },
  },
  /* 旧牧师模型：只留数据供老存档读取（LEGACY_CLASS.priest → discpriest），不再上场。 */
  priest: {
    name: '牧师', color: '#FFFFFF', role: 'ranged',
    stat: { hp: 1.00, atk: 0.95, spd: 1.00 },
    active: { name: '神圣新星', cd: 18, dmg: 1.20, aoe: 100, desc: '范围伤害并小治疗附近友军' },
    passive: [{ name: '真言', desc: '附近友军受伤 -10%' }, { name: '虔诚', desc: '自身开旗速度 +15%' }],
    skills: {
      attacks: [{ name: '暗言术：痛', dmg: 0.55, dot: 6, dotMul: 0.075, style: 'shadow', cast: 1.5 }],
      heal: { name: '快速治疗', pct: 0.32, range: HEAL_RANGE, at: 0.82, cast: 2, selfAt: 0.60 },
      burst: { name: '神圣新星', cd: 18, dmg: 1.20, aoe: 100, selfHeal: 0.10, style: 'holy', cast: 2 },
    },
  },
  /* 戒律牧：伤害驱动型治疗（Midnight S1 PvP S 级）。靠救赎把伤害转成治疗，
     同一组按钮既奶又打。直接治疗刻意压低（≈8 hp/s），缺口靠救赎补 —— 必须打伤害
     才奶得满，这是职业特色。真言术：盾=护盾+救赎续时，痛苦压制=队友单保。 */
  discpriest: {
    name: '戒律牧', color: '#E8E8F0', role: 'ranged',
    stat: { hp: 1.00, atk: 0.95, spd: 1.00 },
    passive: [
      { key: 'atonement', name: '救赎', val: 0.20, dur: 15, max: 3, desc: '给队友挂救赎，造成伤害的 20% 转给带标记的队友（最多 3 人）' },
      { key: 'pdr', name: '真言', val: 0.10, desc: '自身受到伤害 -10%' },
    ],
    skills: {
      attacks: [
        { name: '惩击', dmg: 0.85, style: 'holy', cast: 1.5 },
        { name: '暗言术：痛', dmg: 0.55, dot: 6, dotMul: 0.075, style: 'shadow', cast: 1.5 },
      ],
      // 直接治疗效率低于纯治疗（旧牧师 32%/2s≈11.5），这里 16%/1.5s≈8.1；缺口靠救赎
      heal: { name: '快速治疗', pct: 0.16, range: HEAL_RANGE, at: 0.82, cast: 1.5, selfAt: 0.60 },
      burst: { name: '苦修', cd: 18, dmg: 1.20, style: 'holy', cast: 1.5 },
      // 痛苦压制：给 40 码内最危险队友 50% 减伤 6 秒（复用 support 槽的 dr 分支）
      support: { kind: 'shield', name: '真言术：盾', cd: 12, shield: 0.15, shieldT: 8, range: HEAL_RANGE, allyAt: 0.92, selfAt: 0.55, desc: '队友护盾 15% 生命，并给其续上救赎标记' },
      survival: { kind: 'guard', name: '痛苦压制', cd: 40, at: 0.70, dr: 0.50, drT: 6, range: HEAL_RANGE, allyAt: 0.55, selfAt: 0.40, desc: '最危险队友减伤 50%/6s，自己也能用' },
      tactical: { kind: 'fear', name: '心灵尖啸', cd: 22, dmg: 0.30, cc: 1.3, aoe: 120, range: 120, style: 'shadow', desc: '范围恐惧 1.3 秒' },
      interrupt: { kind: 'kick', name: '法术封锁', cd: 24, silence: 2.5, range: 20 * YARD, style: 'shadow', desc: '打断目标读条并锁系 2.5 秒' },
    },
  },
  /* 暗牧：远程 DoT 职业。精神鞭笞带短 DoT、暗言术：痛挂长 DoT， dotboost 放大两跳。
     消散=自锁减伤（4 秒不能动，换 40% 减伤），沉默专挑会施法的人。 */
  shadowpriest: {
    name: '暗牧', color: '#8A2BE2', role: 'ranged',
    stat: { hp: 0.98, atk: 1.00, spd: 0.98 },
    passive: [
      { key: 'dotboost', name: '暗影亲和', val: 0.15, desc: '所有 DoT 伤害 +15%' },
      { key: 'leech', name: '吸血鬼之触', val: 0.10, desc: '造成伤害的 10% 回自身生命' },
    ],
    skills: {
      attacks: [
        { name: '精神鞭笞', dmg: 0.92, dot: 2, dotMul: 0.07, style: 'shadow', cast: 2 },
        { name: '暗言术：痛', dmg: 0.85, dot: 6, dotMul: 0.085, style: 'shadow', cast: 1.5 },
      ],
      burst: { name: '心灵震爆', cd: 18, dmg: 1.80, style: 'shadow', cast: 1.5 },
      // 消散：低血时开，减伤 40%/4s 但完全不能行动（沉睡式自锁）
      survival: { kind: 'dissolve', name: '消散', cd: 40, at: 0.32, dr: 0.40, drT: 4, desc: '减伤 40%/4s，期间无法行动' },
      tactical: { kind: 'silence', name: '沉默', cd: 22, silence: 2, range: 130, desc: '让目标 2 秒无法施法' },
      // 心灵之火：自身伤害 +10%/8s，复用 burst 窗口字段
      support: { kind: 'innerfire', name: '心灵之火', cd: 15, burstT: 8, burstMul: 1.10, desc: '自身伤害 +10%/8s' },
      interrupt: { kind: 'kick', name: '缄默', cd: 24, silence: 2.5, range: 20 * YARD, style: 'shadow', desc: '打断目标读条并锁系 2.5 秒' },
    },
  },
  /* 旧萨满模型：只留数据供老存档读取（LEGACY_CLASS.shaman → rstsham），不再上场。 */
  shaman: {
    name: '萨满', color: '#0070DE', role: 'melee',
    stat: { hp: 0.96, atk: 1.00, spd: 1.00 },
    active: { name: '地震术', fxSchool: 'earth', cd: 18, dmg: 1.30, aoe: 80, desc: '范围伤害并打断开旗' },
    passive: [{ name: '潮汐', desc: '涉水减速减半' }, { name: '元素余韵', desc: '出水后 4 秒伤害 +20%' }],
    skills: {
      attacks: [{ name: '闪电箭', dmg: 1.05, style: 'bolt', cast: 1.5 }],
      heal: { name: '治疗链', fxSchool: 'water', pct: 0.24, targets: 3, falloff: 0.5, jump: 12.5 * YARD, range: HEAL_RANGE, at: 0.80, cast: 2, selfAt: 0.60 },
      burst: { name: '地震术', fxSchool: 'earth', cd: 18, dmg: 1.30, aoe: 80, breakCap: true, style: 'bolt', cast: 1.5 },
    },
  },
  /* 恢复萨（rstsham）：近战治疗，靠治疗链团刷 + 三根真实体图腾。
     核心差异是「图腾」——治疗之泉周期单抬、灵魂链接全队血量平均化、
     战栗图腾解控。激流带 8 秒 CD 的瞬发治疗 + 12 秒小 HoT，不会刷屏。
     风剪是短 CD 打断，只对正在读条的人生效（读条职业的反制手段）。 */
  rstsham: {
    name: '恢复萨', color: '#3BABF0', role: 'melee', hybrid: true,
    stat: { hp: 0.98, atk: 0.92, spd: 1.00 },
    passive: [
      { key: 'healTaken', name: '先祖活力', val: 0.06, desc: '受到的治疗 +6%' },
      { key: 'castGuard', name: '潮汐', cd: 20, desc: '每 20 秒一次，读条不被打断' },
    ],
    skills: {
      attacks: [{ name: '闪电箭', dmg: 0.90, style: 'bolt', cast: 1.5 }],
      heal: { name: '治疗链', fxSchool: 'water', pct: 0.17, targets: 3, falloff: 0.5, jump: 12.5 * YARD, range: HEAL_RANGE, at: 0.80, cast: 2, selfAt: 0.60 },
      burst: { name: '灵魂链接图腾', cd: 40, totem: { kind: 'link', name: '灵魂链接', hp: 55, dur: 6, effect: 'aura', val: 0.15, link: true, r: 100 } },
      tactical: { kind: 'kick', name: '风剪', cd: 12, dmg: 0.20, range: 20 * YARD, style: 'storm', desc: '打断读条并锁系 2 秒' },
      survival: { kind: 'tremor', name: '战栗图腾', cd: 40, at: 0.55, ccImmune: 3, desc: '解除自身控制并 3 秒免控' },
      support: { kind: 'riptide', name: '激流', fxSchool: 'water', cd: 8, pct: 0.10, hot: { key: 'riptide', dur: 12, tick: 3, total: 0.10 }, range: HEAL_RANGE, allyAt: 0.90, selfAt: 0.60, desc: '瞬发治疗 + 12 秒持续' },
      mobility: { kind: 'haste', name: '幽魂之狼', visualForm: 'wolf', cd: 14, groupHaste: 0.30, hasteT: 4, desc: '自身加速 30% / 4 秒' },
      springTotem: { kind: 'spring', name: '治疗之泉图腾', cd: 20, totem: { kind: 'spring', name: '治疗之泉', hp: 40, dur: 20, effect: 'heal', val: 0.06, tick: 2, r: 90 } },
    },
  },
  /* 元素萨（elsham）：远程炮台，漩涡资源「攒满 5 点换一发大闪电链」。
     烈焰震击瞬发挂长 DoT（6 秒 CD），漩涡满了打闪电链；招牌图腾是火元素（周期自动攻击），
     雷霆风暴近身击退+减速自保，风剪打断对面读条。 */
  elsham: {
    name: '元素萨', color: '#2E9BE6', role: 'ranged',
    stat: { hp: 0.90, atk: 1.10, spd: 0.98 },
    passive: [
      { key: 'dotboost', name: '烈焰蔓延', val: 0.15, desc: 'DoT 伤害 +15%' },
      { key: 'castBonus', name: '元素余韵', val: 0.10, desc: '读条伤害 +10%' },
    ],
    skills: {
      resource: { name: '漩涡', max: 5, start: 0, color: '#2E9BE6' },
      attacks: [
        { name: '闪电箭', dmg: 1.00, gain: 1, style: 'bolt', cast: 1.5 },
        { name: '烈焰震击', dmg: 0.55, gain: 1, dot: 18, dotMul: 0.045, style: 'fire', cd: 6 },
        { name: '闪电链', dmg: 1.90, cost: 5, style: 'bolt', aoe: 60, chain: true },
      ],
      burst: { name: '火元素图腾', cd: 20, totem: { kind: 'fireele', name: '火元素', hp: 45, dur: 12, effect: 'damage', val: 0.55, tick: 2, r: 130 } },
      tactical: { kind: 'kick', name: '风剪', cd: 12, dmg: 0.20, range: 20 * YARD, style: 'storm', desc: '打断读条并锁系 2 秒' },
      survival: { kind: 'dr', name: '星界转移', cd: 40, dr: 0.40, drT: 8, at: 0.45, desc: '减伤 40% 持续 8 秒' },
      support: { kind: 'stormburst', name: '雷霆风暴', fxSchool: 'lightning', cd: 30, r: 10 * YARD, knock: 48, slow: 4, slowMul: 0.50, desc: '以自身为圆心击退敌人并减速 50%/4s' },
      mobility: { kind: 'haste', name: '幽魂之狼', visualForm: 'wolf', cd: 14, groupHaste: 0.30, hasteT: 4, desc: '自身加速 30% / 4 秒' },
    },
  },
  /* 增强萨（ensham）：近战爆发，风怒「每 3 次出手必追加一发」是确定性触发
     （区别于游侠的随机追加），漩涡满了打瞬发闪电箭。招牌图腾是野性狼魂
     （两只狼周期自动攻击）与风怒图腾（全队伤害光环）。控场用冰霜震击定身。 */
  ensham: {
    name: '增强萨', color: '#1E7FC4', role: 'melee',
    stat: { hp: 1.00, atk: 1.04, spd: 1.02 },
    passive: [
      { key: 'windfury', name: '风怒武器', every: 3, mul: 0.60, desc: '每 3 次出手追加一发 0.6 倍攻击' },
      { key: 'castBonus', name: '元素武器', val: 0.08, desc: '元素伤害 +8%' },
    ],
    skills: {
      resource: { name: '漩涡', max: 5, start: 0, color: '#1E7FC4' },
      attacks: [
        { name: '风暴打击', dmg: 1.05, gain: 1, mark: 0.08, markT: 8, style: 'storm' },
        { name: '熔岩猛击', dmg: 0.95, gain: 1, style: 'fire' },
        { name: '闪电箭', dmg: 1.30, cost: 5, style: 'bolt' },
      ],
      burst: { name: '野性狼魂', cd: 20, totem: { kind: 'wolves', name: '野性狼魂', hp: 50, dur: 12, effect: 'damage', val: 0.40, tick: 1.5, r: 100 } },
      tactical: { kind: 'root', name: '冰霜震击', cd: 20, dmg: 0.30, root: 1.5, range: 20 * YARD, style: 'frost', desc: '定身 1.5 秒' },
      survival: { kind: 'dr', name: '萨满之怒', cd: 40, dr: 0.30, drT: 6, at: 0.45, leech: 0.30, desc: '减伤 30% + 吸血 30% / 6 秒' },
      support: { name: '风怒图腾', cd: 18, totem: { kind: 'windfury', name: '风怒', hp: 40, dur: 20, effect: 'aura', val: 0.15, r: 90 } },
      mobility: { kind: 'haste', name: '幽魂之狼', visualForm: 'wolf', cd: 14, groupHaste: 0.30, hasteT: 4, desc: '自身加速 30% / 4 秒' },
    },
  },
  mage: {
    name: '法师', color: '#3FC7EB', role: 'ranged',
    stat: { hp: 0.88, atk: 1.12, spd: 0.98 },
    active: { name: '炎爆术', cd: 18, dmg: 1.90, aoe: 60, desc: '高伤并小范围溅射' },
    passive: [{ name: '奥术智慧', desc: '增益效果 +25%' }, { name: '闪现', desc: '首次低于 25% 血时后撤' }],
    skills: {
      attacks: [
        { name: '寒冰箭', dmg: 1.05, slow: 2, style: 'frost', cast: 2 },
        { name: '火球术', dmg: 1.12, style: 'fire', cast: 2 },
      ],
      burst: { name: '炎爆术', cd: 18, dmg: 1.90, aoe: 60, style: 'fire', cast: 2.5 },
    },
  },
  warlock: {
    name: '术士', color: '#8788EE', role: 'ranged',
    stat: { hp: 0.94, atk: 1.05, spd: 0.96 },
    active: { name: '召唤地狱火', fxSchool: 'fire', cd: 25, dmg: 1.60, aoe: 90, desc: '范围压制' },
    passive: [{ name: '吸取生命', desc: '造成伤害时回血 15%' }, { name: '黑暗契约', desc: '血越低伤害越高，最多 +20%' }],
    skills: {
      attacks: [
        { name: '暗影箭', dmg: 1.15, style: 'shadow', cast: 2 },
        { name: '痛苦无常', dmg: 0.40, dot: 6, dotMul: 0.10, style: 'shadow', cast: 1.5 },
      ],
      burst: { name: '召唤地狱火', fxSchool: 'fire', cd: 25, dmg: 1.60, aoe: 90, style: 'shadow', cast: 2.5 },
    },
  },
  monk: {
    name: '武僧', color: '#00FF98', role: 'melee',
    stat: { hp: 0.98, atk: 1.00, spd: 1.08 },
    active: { name: '神鹤引项踢', cd: 18, dmg: 1.40, aoe: 80, desc: '范围伤害并短时闪避' },
    passive: [{ name: '轻盈', desc: '坡道/涉水移速 +15%' }, { name: '真气', desc: '脱战回血 +20%' }],
    skills: {
      attacks: [{ name: '虎掌', dmg: 1.05 }],
      // 真气波原本没有读条、又跟着普攻间隔出手（0.95 秒一口 20%），单挑等于无敌；
      // 现在按技能自带 cd 走 1.8 秒，仍然瞬发、仍然不占自愈冷却
      // 真气波：20% × 106 血 / 1.8 秒自带间隔 ≈ 11.0 hp/s
      heal: { name: '真气波', pct: 0.20, range: HEAL_RANGE, at: 0.78, cd: 1.8, selfAt: 0.50 },
      burst: { name: '神鹤引项踢', cd: 18, dmg: 1.40, aoe: 80, dodgeT: 3 },
    },
  },
  /* 踏风武僧：拳谱连招专精。真气 5 上限、开局 2，三式收支闭合（+2/+1/−3 = 0）。
     特色不在攒耗，而在「顺序本身决定伤害」：form.step 声明出招顺序，
     连对时第三式 +30% 且 aoe，断谱（被控/换目标/超时）只出 50% 基础伤害。
     风火雷电的 cloneT 是分身追击、业报之触的 karmaT 是延期反弹，都是新机制。 */
  wwmonk: {
    name: '踏风僧', color: '#00FF98', role: 'melee',
    stat: { hp: 0.96, atk: 1.04, spd: 1.12 },
    passive: [
      { key: 'food', name: '真气', val: 0.20, desc: '脱战吃喝恢复 +20%' },
      { key: 'formmaster', name: '拳谱大师', val: 0.03, desc: '拳谱连招每层 +3%，最多 15%' },
      { key: 'fall', name: '轻盈', val: 0.5, desc: '跳落差伤害减半' },
    ],
    skills: {
      resource: { name: '真气', max: 5, start: 2, color: '#00FF98' },
      /* 拳谱：step 是出招顺序索引，gap 是两招之间的最大间隔（秒）。
         AI 选招时按 form.step 走，断谱重置到 0。 */
      form: { order: ['猛虎掌', '幻灭踢', '旭日东升踢'], gap: 2, bonus: 0.30, breakMul: 0.50 },
      attacks: [
        { name: '猛虎掌', dmg: 0.75, gain: 2 },
        { name: '幻灭踢', dmg: 0.95, gain: 1 },
        { name: '旭日东升踢', dmg: 1.30, cost: 3, aoe: 50 },
      ],
      burst: { name: '风火雷电', cd: 20, dmg: 1.00, cloneT: 8, cloneMul: 0.30,
        desc: '8 秒内每次出手追加一次 0.3 倍分身攻击（额外伤害按瞬发折算）' },
      survival: { kind: 'karma', name: '业报之触', cd: 40, at: 0.45,
        karmaKeep: 0.50, karmaT: 6, karmaBack: 0.80, range: 15 * YARD,
        desc: '6 秒内受伤 50% 入池、自己只承 50%；到期把池子 80% 弹给周围敌人' },
      tactical: { kind: 'disarm', name: '平心之环', cd: 22, dmg: 0.30, disarm: 3, aoe: 70,
        range: 70, desc: 'aoe70 缴械 3 秒：能动能施法，不能普攻' },
      mobility: { kind: 'charge', name: '翔龙在天', cd: 10, dash: 90, at: 58,
        desc: '向目标飞掠 90 码（沿地面，不穿水不跨层）' },
    },
  },
  /* 织雾武僧：治疗端两大特色——雾标记放大后续治疗（和戒律牧「伤害转治疗」相反），
     以及旭日东升踢延长队友身上所有雾的持续时间。禅院古训让打拳也给带雾队友回血，
     所以织雾必须打伤害才奶得满，但奶法完全不同于戒律牧。 */
  mwmonk: {
    name: '织雾僧', color: '#7DE8B8', role: 'melee',
    stat: { hp: 0.98, atk: 0.90, spd: 1.06 },
    passive: [
      { key: 'food', name: '真气', val: 0.20, desc: '脱战吃喝恢复 +20%' },
      { key: 'mister', name: '迷雾之赐', val: 0.10, desc: '所有治疗量 +10%（已计入技能系数）' },
      { key: 'fall', name: '轻盈', val: 0.5, desc: '跳落差伤害减半' },
    ],
    skills: {
      attacks: [
        { name: '虎掌', dmg: 0.85, mistHeal: 0.06 },
        { name: '幻灭踢', dmg: 0.90, mistHeal: 0.06 },
      ],
      /* 复苏之雾：瞬发挂雾 15 秒，之后对该目标的治疗 +35%，最多同时 3 人。
         基础治疗刻意压到 6 hp/s（含迷雾之赐 6.6），缺口靠禅院古训打拳补。 */
      heal: { name: '复苏之雾', pct: 0.11, cd: 1.8, range: HEAL_RANGE, at: 0.82, selfAt: 0.50,
        mist: { dur: 15, mul: 0.35, max: 3 }, desc: '瞬发挂雾，治疗该目标 +35%' },
      burst: { name: '旭日东升踢', cd: 18, dmg: 1.20, extendMist: 6,
        desc: '所有队友身上的雾 +6 秒，并各触发一次治疗' },
      survival: { kind: 'revival', name: '还魂术', cd: 40, at: 0.62,
        groupHeal: 0.12, healRange: 100, dispel: true,
        desc: '群疗 12% 并解除全队控制（眩晕/定身/沉默/减速）' },
      support: { kind: 'tea', name: '雷光聚神茶', cd: 15, teaT: 8, teaMul: 1.50,
        desc: '下一次治疗瞬发且治疗量 ×1.5' },
    },
  },
  druid: {
    name: '德鲁伊', color: '#FF7C0A', role: 'melee',
    stat: { hp: 1.02, atk: 0.98, spd: 1.06 },
    fall: 0.5,   // 野性轻盈：跳落差伤害减半
    active: { name: '熊形态', cd: 20, dr: 0.60, drT: 8, taunt: 120, desc: '8 秒减伤并嘲讽附近敌人' },
    passive: [{ name: '旅行姿态', desc: '非战斗移速 +20%' }, { name: '自然愈合', desc: '脱战回血 +40%' }, { name: '野性轻盈', desc: '跳落差伤害减半' }],
    skills: {
      attacks: [{ name: '月火术', dmg: 0.55, dot: 8, dotMul: 0.056, style: 'arcane', cast: 1.5 }],
      // 愈合：立即 14%，再挂 5 秒 HoT 共 8%（≈ 11.2 hp/s；HoT 只在不重叠时补，不刷新）
      heal: { name: '愈合', pct: 0.14, hot: { dur: 5, total: 0.08 }, range: HEAL_RANGE, at: 0.80, cast: 1.5, selfAt: 0.55 },
      burst: { name: '熊形态', cd: 20, dr: 0.60, drT: 8, taunt: 120 },
    },
  },
  /* ---------- 德鲁伊四形态：旧 druid 只留存档映射（→ rdruid），不再上场 ---------- */
  /* 守护德：坦克。和防战的差异是「靠狂暴回复回血」而不是「挨打攒盾」，
     外加 8 秒 CD 的嘲讽。atk 0.67 介于防战 0.70 与血DK 0.63 之间。 */
  /* 守护德：真实熊德靠「挨打/平砍攒怒 → 花怒叠铁鬃护甲」站着不倒。
     这里把护甲翻译成可叠加减伤：每花 40 怒叠一层 8% 减伤，每层独立计时
     8 秒；怒气来自平砍和挨打（onHurt），所以越被围越硬 —— 这正是坦克该有的样子。
     原来的「40% 减伤 / 40 秒 CD」铁鬃已移除，避免两套减伤并存。 */
  gdruid: {
    name: '守护德', color: '#FF7C0A', role: 'melee',
    stat: { hp: 1.18, atk: 0.67, spd: 0.92 },
    active: { name: '狂暴回复', cd: 22, selfHeal: 0.20, dr: 0.20, drT: 5, desc: '回 20% 生命并减伤 20% 持续 5 秒' },
    passive: [
      { key: 'pdr', name: '厚皮', val: 0.10, desc: '受伤 -10%' },
      { key: 'capboost', name: '坚守', val: 0.20, desc: '开旗速度 +20%' },
      { key: 'travel', name: '旅行形态', val: 0.40, desc: '脱战移动速度 +40%，交战立刻退回熊形态' },
      { name: '熊皮', desc: '最大生命 +18%（已计入基础值）' },
    ],
    skills: {
      resource: { name: '怒气', max: 100, start: 30, onHurt: 5, onHurtGap: 0.55, color: '#FF7C0A' },
      attacks: [
        { name: '裂伤', dmg: 0.95, gain: 8 },
        { name: '痛击', dmg: 0.75, gain: 8, aoe: 60, slow: 1.0 },  // gain 对齐裂伤，单体也轮转得到（保留减速覆盖）
      ],
      burst: { name: '狂暴回复', cd: 22, selfHeal: 0.20, dr: 0.20, drT: 5 },
      fur: { name: '铁鬃', cost: 40, dr: 0.08, dur: 8, maxStack: 6, desc: '花 40 怒叠一层 8% 减伤，持续 8 秒，最多 6 层' },
      support: { kind: 'roar', name: '狂奔怒吼', cd: 18, groupHaste: 0.30, hasteT: 4, desc: '附近友军移速 +30% 持续 4 秒' },
      taunt: { name: '嘲讽', cd: 8, range: 40, lock: 2.5, allyAt: 0.55, desc: '强制一名敌人打自己 2.5 秒' },
    },
  },
  /* 野性德：潜行刺客位。连击点循环——撕碎攒星、凶猛撕咬耗星做终结技：
     目标没流血就挂流血，已在流血则不再挂、改打一大发直接伤害（两合一）。
     猛虎之怒开窗期间撕碎每击给 3 星、伤害 +40%，爆发期一夜连放咬。
     疾奔跑位、割碎自己定人。和敏锐贼的区别：靠短窗稳定爆发+自己定人，
     和刺杀贼的区别：单体起手更重、不靠刀扇多线。 */
  fdruid: {
    name: '野性德', color: '#FF9A2E', role: 'melee',
    stat: { hp: 1.02, atk: 1.05, spd: 1.14 },
    fall: 0.5,   // 野性轻盈：跳落差伤害减半
    stealth: {
      speed: 0.88, detect: 5 * YARD, seeChance: 0.45,
      seeMem: 2.5, seeTick: 0.5, wait: 2.0,
    },
    active: { name: '猛虎之怒', cd: 18, burstT: 8, burstMul: 1.40, desc: '8 秒内伤害 +40%，期间撕碎每击 +3 星' },
    passive: [
      { key: 'opening', name: '背刺', val: 0.10, desc: '潜行未被察觉时第一击 +10%' },
      { key: 'dotboost', name: '撕裂', val: 0.20, desc: '流血/毒药伤害 +20%' },
      { name: '猫形态', desc: '潜行移速 +12%（已计入 stealth.speed）' },
      { name: '野性轻盈', desc: '跳落差伤害减半' },
    ],
    skills: {
      resource: { name: '连击点', max: 5, start: 0, color: '#FFF468' },
      attacks: [
        { name: '撕碎', dmg: 1.00, gain: 1, stealthMul: 1.5, burstGain: 3,
          desc: '单体伤害并攒 1 星；潜行中释放伤害 ×1.5；猛虎之怒期间每击 +3 星' },
        { name: '凶猛撕咬', dmg: 0.85, cost: 3, dot: 8, dotMul: 0.09, execOnDot: 1.0,
          desc: '耗 3 星的终结技：目标未流血 → 挂 8 秒流血（每秒 9% 攻击力）；已流血 → 不再挂流血，改打 0.85+1.0=1.85 倍大伤害' },
      ],
      burst: { name: '猛虎之怒', cd: 18, burstT: 8, burstMul: 1.40,
        desc: '8 秒内伤害 +40%，期间撕碎每击 +3 星' },
      survival: { kind: 'dr', name: '生存本能', cd: 40, dr: 0.40, drT: 4, at: 0.45, desc: '减伤 40% 持续 4 秒' },
      tactical: { kind: 'root', name: '割碎', cd: 20, dmg: 0.40, root: 1.2, range: 20 * YARD, stealthHold: true, desc: '20 码内定身 1.2 秒，潜行中留手、出手后再补控' },
      mobility: { kind: 'haste', name: '疾奔', cd: 12, haste: 0.50, hasteT: 4, desc: '移速 +50% 持续 4 秒' },
    },
  },
  /* 恢复德：以持续治疗（HoT）为主。和别的治疗「读到血线才奶一口」不同，
     它先在目标身上铺一层层 HoT（生命绽放叠 3 层 + 回春 15s + 愈合小 HoT），
     治疗量主要来自之后十几秒的持续跳；野性成长是范围群 HoT，激活点名
     友军 6 秒全瞬发。即时部分刻意压到 4%，避免退化成「换皮的圣光闪现」。
     控场双件套：旋风单体吹上天（暂停一人 4 秒）、群体缠绕 30 码钉一片；
     生命之树形态三被动把治疗量抬上去，代价是输出伤害 -15%。 */
  rdruid: {
    name: '恢复德', color: '#7CFF6B', role: 'melee',
    stat: { hp: 1.02, atk: 0.98, spd: 1.06 },
    fall: 0.5,
    active: { name: '野性成长', cd: 20, groupHot: { dur: 8, tick: 4, total: 0.12 }, healRange: 100, desc: '范围内友军 8 秒内持续回血' },
    passive: [
      { key: 'lifetree', name: '生命之树形态', val: 0.12, dmg: -0.15,
        desc: '生命之树形态：治疗 +12%，输出伤害 -15%（形态代价）' },
      { key: 'selfheal', name: '自然之愈', val: 0.30, desc: '对自己的治疗效果 +30%' },
      { key: 'healmul', name: '自然集中', val: 0.10, desc: '所有治疗 +10%' },
      { name: '自然愈合', desc: '脱战回血 +40%' },
      { name: '旅行姿态', desc: '非战斗移速 +20%' },
      { name: '野性轻盈', desc: '跳落差伤害减半' },
    ],
    skills: {
      attacks: [{ name: '月火术', dmg: 0.55, dot: 8, dotMul: 0.056, style: 'arcane', cast: 1.5 }],
      heal: {
        name: '生命绽放', pct: 0.03, range: HEAL_RANGE, at: 0.92, selfAt: 0.55,
        hots: [
          { key: 'bloom', dur: 12, tick: 3, total: 0.16, maxStack: 3, bloom: 0.08 },
          { key: 'rejuv', dur: 15, tick: 5, total: 0.24 },
          { key: 'regrow', dur: 8, tick: 4, total: 0.08 },
        ],
      },
      burst: { name: '野性成长', cd: 20, groupHot: { dur: 8, tick: 4, total: 0.12 }, healRange: 100 },
      survival: { kind: 'guard', name: '铁树皮术', cd: 40, range: HEAL_RANGE, dr: 0.35, drT: 5, allyAt: 0.60, selfAt: 0.45, desc: '给最危险的友军减伤 35% 持续 5 秒（治疗生存槽给别人）' },
      support: { kind: 'activate', name: '激活', cd: 45, range: HEAL_RANGE, dur: 6, desc: '点名一名友军，6 秒内其所有技能瞬发' },
      /* 群体缠绕（替代狂奔怒吼）：30 码群体定身 3 秒 —— 团战把冲进来的
         近战钉住，锁走位不打断读条（rootT 机制），范围内 ≥2 人才放。
         保留 mobility 槽位但 classTags 排除 mobile 标签，避免分岗误判。 */
      mobility: { kind: 'rootaoe', name: '群体缠绕', cd: 24, range: 30 * YARD, root: 3,
        desc: '30 码内敌人群体定身 3 秒（锁走位不打断读条），≥2 人才放' },
      /* 旋风（替代割碎，官方 Cyclone）：单体硬控 —— 吹上天 4 秒无法行动、
         免疫一切伤害、无法被治疗/上增益，正在读条的当场掐断。
         吃控制递减的技能 AI 一场放不了几次，不做递减。 */
      tactical: { kind: 'cyclone', name: '旋风', cd: 30, range: 20 * YARD, dur: 4,
        desc: '把一名敌人吹上天空 4 秒：无法行动、免疫伤害、无法被治疗，读条当场打断' },
    },
  },
  /* 平衡德：唯一改 role 的专精。ranged 基础血 76，stat.hp 1.42 补到 108，
     否则会变成全场最脆的远程。星界能量循环：星火读条攒 20、月火每跳 10%
     回 5，满 100 甩瞬发星涌（50% 晕 1.5 秒，没晕则减速保底）。
     星辰坠落瞬发、60 秒 CD、10 秒自身 40 码光环，每跳概率自动补月火但每目标
     本次只补一次（防批量刷 DoT）。月神铠甲是护盾流自保：吸收 + 月火增伤
     + 减控减击退 + 结束 AoE。蚀星回响把月火和星火/星涌串成一条联动链。 */
  bdruid: {
    name: '平衡德', color: '#9D7BD8', role: 'ranged',
    stat: { hp: 1.42, atk: 1.12, spd: 0.96 },
    fall: 0,   // 振翅：免疫落差伤害；枭兽形态约束见 passive（无治疗技能）
    active: { name: '星辰坠落', cd: 60, aura: 10, auraDps: 0.13, r: 30 * YARD,
      auraMoonfire: 0.10, desc: '10 秒内以自身为圆心 40 码每秒 AOE，每跳 10% 自动补月火' },
    passive: [
      { key: 'pdr', name: '枭兽形态', val: 0.06, spell: 0.08,
        desc: '枭兽形态：受到伤害 -6%，法术伤害 +8%；形态下不能施放治疗法术' },
      /* 蚀星回响：星火打带月火的目标额外回能概率 +35%（再回 10），
         星涌打带月火的目标伤害 +15%。字段落在技能上，这两个被动值做展示。 */
      { key: 'eclipse', name: '蚀星回响', chance: 0.35, gain: 10, dmg: 0.15,
        desc: '星火术对月火目标额外回能概率 +35%；星涌术对月火目标伤害 +15%' },
      { key: 'castBonus', name: '自然之赐', val: 0.10, desc: '施法伤害 +10%' },
      { key: 'castGuard', name: '星界沟通', cd: 20, desc: '每 20 秒一次，读条不被打断' },
      { name: '振翅', desc: '免疫落差伤害（fall=0）' },
    ],
    skills: {
      resource: { name: '星界能量', max: 100, start: 0, color: '#B79CFF' },
      attacks: [
        { name: '月火术', dmg: 0.35, dot: 8, dotMul: 0.05, dotTick: 2,
          dotEnergyChance: 0.10, dotEnergyGain: 5, dotPriority: true, style: 'arcane',
          desc: '瞬发；直伤 + 8 秒 DoT（每 2 秒一跳），每跳 10% 回 5 星界能量；目标已有月火只刷新时长不叠加' },
        { name: '星火术', dmg: 1.10, cast: 2, gain: 20, aoe: 5 * YARD, style: 'arcane',
          dotGainChance: 0.35, dotGain: 10,
          desc: '2 秒读条；单体伤害并对目标位置 5 码内溅射，命中 +20 星界能量；被打断不获得；月火目标额外回能' },
        { name: '星涌术', dmg: 1.85, cost: 100, cc: 1.5, ccChance: 0.5,
          ccMissSlow: 2, ccMissSlowMul: 0.70, dotDmgBonus: 0.15, style: 'arcane',
          desc: '瞬发；消耗 100 星界能量造成大伤害，50% 概率眩晕 1.5 秒，没晕则减速 2 秒；月火目标伤害 +15%' },
      ],
      burst: { name: '星辰坠落', cd: 60, dmg: 0.30, aura: 10, auraDps: 0.13,
        r: 40 * YARD, auraMoonfire: 0.10, burstT: 10, burstMul: 1.0,
        desc: '瞬发；10 秒星辰坠落：自身 40 码每秒 AOE，每跳 10% 概率补月火（每目标本次仅一次）' },
      survival: { kind: 'moonarmor', name: '月神铠甲', cd: 45, dur: 6, at: 0.55,
        shield: 0.18, moonDotBoost: 0.25, endAoe: 8 * YARD, endDmg: 0.30, endSlow: 2, endSlowMul: 0.70,
        desc: '6 秒月光护盾吸收 18% 最大生命；期间月火 DoT 伤害 +25%、受减速/击退时长减半；结束对周围 8 码造成小额伤害并减速' },
      tactical: { kind: 'typhoon', name: '台风', cd: 20, dmg: 0.35, range: 30 * YARD,
        knock: 20 * YARD, slow: 3, slowMul: 0.60,
        desc: '前方 30 码锥形击退 20 码并减速 40% 持续 3 秒' },
      interrupt: { kind: 'silencezone', name: '日光术', cd: 30, range: 30 * YARD,
        dur: 5, r: 20 * YARD,
        desc: '目标位置生成 5 秒 20 码日光区域，立刻打断正在施放的法术，区域内敌人无法施法' },
    },
  },
  dk: {
    name: '死亡骑士', color: '#C41E3A', role: 'melee',
    stat: { hp: 1.14, atk: 1.02, spd: 0.94 },
    active: { name: '死亡缠绕', cd: 10, dmg: 1.20, heal: 0.25, desc: '伤害敌人或治疗友军' },
    passive: [{ name: '冰霜之咬', desc: '攻击附带减速' }, { name: '亡者之韧', desc: '受到治疗 +15%' }],
    skills: {
      attacks: [
        { name: '冰霜打击', dmg: 1.05, slow: 1.5 },
        { name: '湮没', dmg: 1.15 },
      ],
      burst: { name: '死亡缠绕', cd: 10, dmg: 1.20, heal: 0.25 },
    },
  },
  /* 冰霜 DK：符文资源 + 触发追加。保留旧 dk 做存档兼容，
     区别是旧 dk 的死亡缠绕是 10 秒免费自愈，冰 DK 改成资源与位移控制。
     输出定位接近旧版（1v1 对武器战约三到四成胜），多出来的全拆成控制/功能。 */
  fdk: {
    name: '冰DK', color: '#80D0E0', role: 'melee',
    active: { name: '冰霜巨龙之怒', cd: 20, dmg: 1.90, aoe: 80, desc: '范围冰霜伤害' },
    /* 团战平衡：初版输出 331/局，全场第二、机动位里断层第一。
       根因是双技能循环均值 1.185（武器战 1.08）+ 杀戮机器期望 +9%，
       两层叠一起。第一轮压到 atk 0.96 + 技能 0.92/1.15 后仍有 305
       （武器战 226），说明机动位基础 atk 11 太适合纯输出循环。
       第二轮 atk 再压到 0.83，目标 240~260，与武器战同档。 */
    stat: { atk: 0.83 },
    passive: [
      { key: 'healTaken', name: '亡者之韧', val: 0.15, desc: '受到治疗 +15%' },
      { key: 'proc', name: '杀戮机器', val: 0.12, mul: 0.50, desc: '12% 概率让下一击伤害 ×1.5' },
      { key: 'frostbite', name: '冰霜之咬', val: 1.5, desc: '每次攻击附带 1.5 秒减速' },
    ],
    skills: {
      resource: { name: '符文', max: 6, start: 3, color: '#80D0E0' },
      attacks: [
        { name: '冰霜打击', dmg: 0.92, gain: 1, slow: 1.5 },
        { name: '湮没', dmg: 1.15, cost: 2 },
      ],
      burst: { name: '冰霜巨龙之怒', cd: 20, dmg: 1.90, aoe: 80 },
      survival: { kind: 'dr', name: '冰封之韧', cd: 40, dr: 0.30, drT: 6, at: 0.45, cleanseSlow: true, desc: '减伤 30% 持续 6 秒并解除减速' },
      tactical: { kind: 'silence', name: '窒息', cd: 22, dmg: 0.55, silence: 2.5, range: 20 * YARD, desc: '沉默 2.5 秒，打断正在读条的人' },
      mobility: { kind: 'pull', name: '死亡之握', cd: 14, pull: 120, range: 120, dmg: 0.45, desc: '把 40 码内的目标拉到面前' },
    },
  },
  /* 鲜血 DK：坦克。和防战的区别是「挨打后回血」而不是「预支护盾」，
     外加血魔之握把敌人从旗圈里拽出来。攻击力必须压住：
     防战的断崖测试（0.70→64%、0.73→100%）证明坦克 atk 多 0.03 就碾压输出。 */
  bdk: {
    name: '鲜血DK', color: '#C41E3A', role: 'melee',
    stat: { hp: 1.16, atk: 0.63, spd: 0.92 },
    active: { name: '吸血鬼之血', cd: 22, selfHeal: 0.20, dr: 0.20, drT: 8, desc: '回 20% 生命并减伤 20% 持续 8 秒' },
    passive: [
      { key: 'healTaken', name: '亡者之韧', val: 0.15, desc: '受到治疗 +15%' },
      { key: 'leech', name: '吸血鬼', val: 0.08, desc: '造成伤害的 8% 回血' },
    ],
    skills: {
      resource: { name: '符文', max: 6, start: 3, color: '#C41E3A', onHurt: 2, onHurtGap: 0.8 },
      attacks: [
        { name: '心脏打击', dmg: 0.95, gain: 1 },
        { name: '血液沸腾', dmg: 0.75, gain: 1, aoe: 60, slow: 1.0 },
        { name: '灵界打击', dmg: 1.10, cost: 2, heal: 0.02 },
      ],
      burst: { name: '吸血鬼之血', cd: 22, selfHeal: 0.20, dr: 0.20, drT: 8 },
      survival: { kind: 'dr', name: '符文分流', cd: 40, dr: 0.25, drT: 6, selfHeal: 0.15, at: 0.50, desc: '回 15% 生命并减伤 25% 持续 6 秒' },
      tactical: { kind: 'grip', name: '血魔之握', cd: 25, dmg: 0.45, aoe: 70, pull: 120, root: 0.8, range: 70, style: 'shadow', desc: '把附近敌人拉到面前并定身 0.8 秒' },
    },
  },
  dh: {
    name: '恶魔猎手', color: '#A330C9', role: 'scout',
    stat: { hp: 0.94, atk: 1.08, spd: 1.12 },
    fall: 0,     // 滑翔：跳落差完全无伤
    active: { name: '疾影冲刺', cd: 10, dmg: 1.50, dash: 120, desc: '冲刺穿过单位并获得短暂闪避' },
    passive: [{ name: '恶魔之敏', desc: '击杀后移速 +30%' }, { name: '滑翔', desc: '跳落差免疫伤害' }],
    skills: {
      attacks: [
        { name: '混乱打击', dmg: 1.15 },
        { name: '刃舞', dmg: 0.85, aoe: 70 },
      ],
      burst: { name: '疾影冲刺', cd: 10, dmg: 1.50, dash: 120, dodgeT: 2 },
    },
  },
  evoker: {
    name: '唤魔师', color: '#33937F', role: 'ranged',
    stat: { hp: 0.94, atk: 1.02, spd: 1.02 },
    fall: 0,     // 展翼滑翔：跳落差完全无伤
    active: { name: '龙息术', cd: 20, dmg: 1.80, aoe: 100, desc: '扇形伤害并打断开旗' },
    passive: [{ name: '高地专精', desc: '高台/坡道伤害 +10%' }, { name: '翼行', desc: '展翼滑翔，跳落差免疫伤害' }],
    skills: {
      attacks: [
        { name: '活化烈焰', dmg: 1.15, style: 'fire', cast: 1.5 },
        { name: '碧蓝打击', dmg: 0.90, aoe: 60, style: 'frost', cast: 1.5 },
      ],
      burst: { name: '龙息术', cd: 20, dmg: 1.80, aoe: 100, breakCap: true, style: 'fire', cast: 2 },
    },
  },

  /* 火法：点燃池到期一次性爆，炽热连击把炎爆变成瞬发爆发。
     读条职业拿法术反制（打断），闪现是向后位移。 */
  firemage: {
    name: '火法', color: '#FF7A29', role: 'ranged',
    stat: { hp: 0.88, atk: 1.14, spd: 0.98 },
    passive: [
      { key: 'ignite', name: '点燃', dur: 4, val: 0.35, splash: 0.15, r: 50, desc: '火系命中累计点燃，4 秒到期爆开' },
      { key: 'hotstreak', name: '炽热连击', hits: 2, dur: 6, mul: 1.30, desc: '同目标连续 2 次火系命中后炎爆瞬发 ×1.3' },
      { key: 'castBonus', name: '奥术智慧', val: 0.10, desc: '读条伤害 +10%' },
    ],
    skills: {
      attacks: [
        { name: '火球术', dmg: 1.12, style: 'fire', cast: 2, ignite: true },
        { name: '灼烧', dmg: 0.85, style: 'fire', ignite: true },
      ],
      burst: { name: '炎爆术', cd: 18, dmg: 1.90, aoe: 60, style: 'fire', cast: 2, hotStreak: true },
      survival: { kind: 'dr', name: '炙灼', cd: 40, selfHeal: 0.25, dr: 0.25, drT: 4, at: 0.30 },
      tactical: { kind: 'kick', name: '法术反制', cd: 22, dmg: 0.20, range: 20 * YARD, silence: 2.5, style: 'arcane' },
      mobility: { kind: 'leap', name: '闪现', cd: 15, leap: 80 },
    },
  },
  /* 冰法：寒冰箭挂减速，冰枪打减速/定身目标加成；寒冰指确定性触发。 */
  frostmage: {
    name: '冰法', color: '#66C2FF', role: 'ranged',
    stat: { hp: 0.90, atk: 1.08, spd: 0.98 },
    passive: [
      { key: 'shatter', name: '碎裂', val: 0.30, desc: '对定身目标伤害 +30%' },
      { key: 'frostfinger', name: '寒冰指', every: 3, mul: 1.60, desc: '每 3 次寒冰箭后冰枪瞬发强化' },
      { key: 'castBonus', name: '奥术智慧', val: 0.10, desc: '读条伤害 +10%' },
    ],
    skills: {
      attacks: [
        { name: '寒冰箭', dmg: 1.05, style: 'frost', cast: 2, slow: 2, slowMul: 0.78, frostFinger: true },
        { name: '冰枪术', dmg: 0.80, style: 'frost', iceLance: true },
      ],
      burst: { name: '冰川尖刺', cd: 18, dmg: 2.00, style: 'frost', cast: 2, shatter: true },
      survival: { kind: 'dr', name: '寒冰屏障', cd: 45, immune: true, dissolve: true, drT: 3, at: 0.30 },
      tactical: { kind: 'root', name: '冰霜新星', cd: 22, dmg: 0.20, aoe: 70, root: 1.5, range: 20 * YARD, style: 'frost' },
      interrupt: { kind: 'kick', name: '法术反制', cd: 22, dmg: 0.20, range: 20 * YARD, silence: 2.5, style: 'arcane' },
      support: { kind: 'stormburst', name: '冰霜之环', cd: 18, r: 10 * YARD, slow: 4, slowMul: 0.50, style: 'frost', desc: '自身为圆心减速 50% / 4 秒，无击退' },
    },
  },
  /* 痛苦术：多 DoT 并行；灵魂燃烧提前收割，恶魔之门是全队转场工具。 */
  affwarlock: {
    name: '痛苦术', color: '#8B4AE0', role: 'ranged',
    stat: { hp: 0.94, atk: 1.06, spd: 0.96 },
    passive: [
      { key: 'leech', name: '吸取生命', val: 0.15, desc: '造成伤害的 15% 回血' },
      { key: 'darkpact', name: '黑暗契约', val: 0.20, desc: '自身血量越低伤害越高，最多 +20%' },
      { key: 'seed', name: '腐蚀之种', val: 0.50, r: 50, desc: '带腐蚀的目标死亡时爆开传播' },
    ],
    skills: {
      attacks: [
        { name: '腐蚀术', dmg: 0.45, dot: 8, dotMul: 0.17, style: 'shadow', seed: true },
        { name: '痛苦无常', dmg: 0.40, dot: 6, dotMul: 0.19, style: 'shadow', cast: 1.5 },
      ],
      burst: { name: '灵魂燃烧', cd: 20, style: 'shadow', soulburn: true },
      survival: { kind: 'dr', name: '黑暗契约', cd: 40, selfCost: 0.15, shield: 0.30, shieldT: 6, at: 0.45 },
      tactical: { kind: 'fear', name: '死亡缠绕', cd: 22, dmg: 0.45, fear: 1.3, range: 20 * YARD, selfHealPct: 0.15, style: 'shadow' },
      interrupt: { kind: 'kick', name: '法术封锁', cd: 24, dmg: 0.20, range: 20 * YARD, silence: 2, style: 'shadow' },
      support: { kind: 'portal', name: '恶魔之门', cd: 20, dur: 20, maxDist: 100, allyCd: 60 },
    },
  },
  /* 毁灭术：献祭作为增伤灯，混乱之箭吃掉献祭并穿透减伤，爆燃让烧尽瞬发。 */
  deswarlock: {
    name: '毁灭术', color: '#6B4FD8', role: 'ranged',
    /* 团战平衡：初版输出 83/局，全场最低，只有火法 203 的四成。
       根因是三技能全读条（献祭1.5+烧尽1.5+暗影箭2.0），团战里读条
       频繁被打断，实际输出窗口远低于纸面。调整：献祭改瞬发（保留
       增伤灯定位，只是不再吃读条），烧尽/暗影箭倍率上调，让它追上
       火法/冰法同档 140~170，同时保留"读条职业"的身份（另两个仍读条）。 */
    stat: { hp: 0.92, atk: 1.10, spd: 0.96 },
    passive: [
      { key: 'backdraft', name: '爆燃', dur: 4, desc: '混乱之箭后 4 秒烧尽瞬发' },
      { key: 'voidwalker', name: '虚空行者', val: 0.15, desc: '范围伤害 −15%' },
      { key: 'leech', name: '吸取生命', val: 0.15, desc: '造成伤害的 15% 回血' },
    ],
    skills: {
      resource: { name: '灰烬', max: 4, start: 0, color: '#B57BFF' },
      attacks: [
        { name: '献祭', dmg: 0.50, dot: 8, dotMul: 0.08, style: 'fire', gain: 1, immolate: true },
        { name: '烧尽', dmg: 1.35, style: 'fire', cast: 1.5, gain: 1, immolateBonus: 0.15 },
        { name: '暗影箭', dmg: 1.50, style: 'shadow', cast: 2, gain: 1 },
      ],
      burst: { name: '混乱之箭', cd: 20, dmg: 2.30, cost: 4, style: 'shadow', cast: 2, pierce: true, consumeImmolate: 0.30 },
      survival: { kind: 'shield', name: '灵魂榨取', cd: 40, shieldLeech: 0.30, shieldT: 6, at: 0.45 },
      tactical: { kind: 'stun', name: '暗影之怒', cd: 22, dmg: 0.20, aoe: 70, cc: 1.0, style: 'shadow' },
      interrupt: { kind: 'kick', name: '法术封锁', cd: 24, dmg: 0.20, range: 20 * YARD, silence: 2, style: 'shadow' },
      mobility: { kind: 'homestep', name: '恶魔法阵', cd: 18, dash: 100, cleanseSlow: true },
    },
  },
  /* 浩劫：混乱打击攒怒、刃舞/眼棱耗怒；眼棱完整引导触发恶魔变形。 */
  havoc: {
    name: '浩劫', color: '#A330C9', role: 'scout',
    stat: { hp: 0.96, atk: 1.10, spd: 1.10 },
    fall: 0,
    passive: [
      { key: 'demonspeed', name: '恶魔之敏', val: 0.30, desc: '击杀后移速 +30%' },
      { key: 'purge', name: '吞噬魔法', every: 3, desc: '每 3 次混乱打击驱散目标一个增益并回 20 怒' },
      { key: 'glide', name: '滑翔', desc: '摔伤免疫' },
    ],
    skills: {
      resource: { name: '恶魔之怒', max: 100, start: 30, color: '#A330C9' },
      attacks: [
        { name: '混乱打击', dmg: 1.10, gain: 25, purgeCount: true },
        { name: '刃舞', dmg: 0.85, aoe: 70, cost: 30 },
      ],
      burst: { name: '眼棱', cd: 20, cost: 50, cast: 2, channel: 2, tick: 0.4, dmg: 0.45, cone: 20 * YARD, targets: 5, triggerBurst: true, burstT: 8, burstMul: 1.30, style: 'fel', hud: 'beam' },
      survival: { kind: 'dr', name: '恶魔之血', cd: 40, dr: 0.30, drT: 5, haste: 0.20, hasteT: 5, at: 0.45 },
      tactical: { kind: 'stun', name: '监禁', cd: 20, dmg: 0.20, cc: 2, range: 20 * YARD, style: 'fel' },
      mobility: { kind: 'leap', name: '疾影冲刺', cd: 12, leap: 120, dodgeT: 2 },
    },
  },
  /* 复仇：碎片资源 + 献祭光环，大跳是开团位移。 */
  vengeance: {
    name: '复仇', color: '#8E44AD', role: 'melee',
    /* 团战平衡：初版输出 335 + 治疗 97 + 死亡 0.2，坦克位却全面超模。
       根因有三层：atk 0.92 偏高、灵魂切削 aoe 高频命中、痛苦转化 30%
       把受伤变成护盾形成永动。atk 压到 0.84，痛苦转化降到 18%，
       灵魂切削去掉治疗、降为单体小 aoe，目标输出 240~270、治疗归零。 */
    stat: { hp: 1.10, atk: 0.84, spd: 1.02 },
    fall: 0,
    passive: [
      { key: 'pdr', name: '恶魔监视', val: 0.10, desc: '受伤 −10%' },
      { key: 'voidwalker', name: '虚空行者', val: 0.15, desc: '范围伤害 −15%' },
      { key: 'painshift', name: '痛苦转化', val: 0.18, desc: '受伤 18% 转护盾' },
    ],
    skills: {
      resource: { name: '灵魂碎片', max: 5, start: 0, color: '#D8B4FE' },
      attacks: [
        { name: '恶魔尖刺', dmg: 0.95, gain: 1, dr: 0.05, drT: 3 },
        { name: '灵魂切削', dmg: 0.72, aoe: 50, gain: 1 },
        { name: '献祭光环', dmg: 0.15, cd: 18, aura: 6, r: 8 * YARD, gain: 2, tickGain: 1, style: 'fire' },
      ],
      burst: { name: '恶魔变形', cd: 25, burstT: 10, burstMul: 1.20, maxHp: 0.25 },
      survival: { kind: 'dr', name: '虚空之刃', cd: 40, dr: 0.35, drT: 5, at: 0.60 },
      tactical: { kind: 'fear', name: '恐惧符文', cd: 22, dmg: 0.20, aoe: 70, fear: 1.0, style: 'shadow' },
      mobility: { kind: 'leapstrike', name: '恶魔大跳', cd: 15, leap: 120, aoe: 70, dmg: 0.60, slow: 3, slowMul: 0.50 },
    },
  },
  /* 湮灭：精华 + 蓄力吐息，活化烈焰挂印记、碧蓝打击引爆。 */
  devastation: {
    name: '湮灭', color: '#33937F', role: 'ranged',
    stat: { hp: 0.92, atk: 1.06, spd: 1.02 },
    fall: 0,
    passive: [
      { key: 'highground', name: '高地专精', val: 0.10, desc: '高处伤害 +10%' },
      { key: 'glide', name: '翼行', desc: '摔伤免疫' },
      { key: 'voidwalker', name: '龙鳞', val: 0.15, desc: '范围伤害 −15%' },
    ],
    skills: {
      resource: { name: '精华', max: 5, start: 3, color: '#67E8C8' },
      attacks: [
        { name: '活化烈焰', dmg: 0.90, cast: 1.5, style: 'fire', gain: 1, dragonMark: 4 },
        { name: '碧蓝打击', dmg: 0.80, aoe: 60, cast: 1.5, style: 'frost', gain: 1, markBonus: 0.40 },
        { name: '火焰吐息', dmg: 0.80, cd: 12, cast: 1.5, charge: true, style: 'fire', aoe: 60, cost: 2 },
      ],
      burst: { name: '狂龙之怒', cd: 20, burstT: 10, burstMul: 1.30, essenceTick: 2 },
      survival: { kind: 'dr', name: '黑曜鳞片', cd: 40, dr: 0.30, drT: 5, scaleT: 3, at: 0.45 },
      tactical: { kind: 'stun', name: '深呼吸', cd: 22, dmg: 1.20, dash: 120, aoe: 70, cc: 1.0, style: 'frost' },
      interrupt: { kind: 'kick', name: '压制', cd: 24, dmg: 0.20, range: 20 * YARD, silence: 2.5, style: 'frost' },
      mobility: { kind: 'hover', name: '浮空', cd: 18, dur: 8, slowImmune: 3 },
    },
  },
  /* 恩护：回响复制治疗 + 时间系防护；精华与蓄力首领队共享。 */
  preservation: {
    name: '恩护', color: '#4FAF8E', role: 'ranged',
    stat: { hp: 0.94, atk: 0.98, spd: 1.02 },
    hybrid: true,
    fall: 0,
    passive: [
      { key: 'highgroundHeal', name: '高地专精', val: 0.10, desc: '高处治疗 +10%' },
      { key: 'glide', name: '翼行', desc: '摔伤免疫' },
      { key: 'lifebinder', name: '生命缚誓者', val: 0.20, desc: '对血量低于自己的队友治疗 +20%' },
      { key: 'rewind', name: '回溯', cd: 25, pct: 0.40, dur: 5, desc: '队友大额承伤后自动回溯 5 秒内 40% 伤害' },
    ],
    skills: {
      resource: { name: '精华', max: 5, start: 3, color: '#67E8C8' },
      attacks: [{ name: '活化烈焰', dmg: 0.95, cast: 1.5, style: 'fire', gain: 1 }],
      /* 团战平衡：初版治疗 125/局，六个治疗里垫底（其它 154~307）。
         回响 6%/1.5s 只有 4 hp/s，远低于标准 11~12，加上 hybrid 税更低。
         提到 10%/1.5s ≈ 6.7 hp/s，回响复制 50% 后接近 10 hp/s，
         目标追到 180~210，仍是治疗里偏低的（换取更强的防护机制）。 */
      heal: { name: '回响', pct: 0.10, range: HEAL_RANGE, at: 0.82, cast: 1.5, selfAt: 0.60, echo: true, gain: 1 },
      burst: { name: '梦境吐息', cd: 20, pct: 0.15, chargeHeal: true, targets: 3, cast: 1.5, cost: 2, dr: 0.15, drT: 5 },
      survival: { kind: 'dilate', name: '时间膨胀', cd: 40, dur: 5, convert: 0.50, dotDur: 8, at: 0.45 },
      tactical: { kind: 'root', name: '山崩', fxSchool: 'earth', cd: 22, dmg: 0.20, aoe: 70, root: 4, range: 40 * YARD, style: 'frost' },
      interrupt: { kind: 'kick', name: '静滞', cd: 24, dmg: 0.20, range: 20 * YARD, silence: 2.5, style: 'frost' },
      support: { name: '逆转', pct: 0.10, range: HEAL_RANGE, at: 0.95, hot: { key: 'reversion', dur: 6, tick: 2, total: 0.12 }, allyCd: 12 },
      mobility: { kind: 'hover', name: '梦境飞行', cd: 18, dur: 6 },
    },
  },
};

/* ---------- 跳落差（落到硬地）伤害 ----------
   基础摔掉 50% 最大生命，按职业减免：
     · 恶魔猎手 / 唤魔师：滑翔展翼 → fall:0，完全无伤
     · 盗贼 / 德鲁伊：身法轻盈 → fall:0.5，伤害减半（25%）
     · 其余职业：老老实实摔 50%
   fall 写在职业数据里，避免减免规则和职业表两处各自维护。 */
var FALL_BASE = 0.5;
var FALL_MIN_HP = 0.55;   // 血量低于这个比例，不许主动跳落差抄近路

function fallDamageFor(clsKey) {
  const c = CLASSES[clsKey];
  const m = c && typeof c.fall === 'number' ? c.fall : 1;
  return FALL_BASE * m;
}

/* 默认名单：只作为「玩家还没自己配过队伍」时的兜底，15 人。
   队伍不再受 7/5/3 编制约束，想怎么搭就怎么搭；对手阵容走 lineupForMode。

   团战平衡复核：旧默认阵容对随机评级阵容只有 30% 胜率（40 局），
   且换到红方一样 30% —— 说明是阵容本身弱，不是蓝方场地/先手问题。
   旧名单塞了鲜血DK(165)、痛苦术(123)、射击猎(153)三个低输出位，
   治疗位又占了 5 个（4 治疗 + 1 混合恩护）。新名单按评级配比
   4 治疗 / 3 前排 / 2 潜行 / 4 远程 / 2 机动重配，每个位置挑团战
   表现靠前、机制有代表性的专精，目标是和随机评级阵容五五开。 */
var DEFAULT_CLASS_LINEUP = [
  'hpal', 'rdruid', 'preservation', 'discpriest',      // 4 治疗
  'pwar', 'gdruid', 'retpal',                          // 3 前排
  'subtlety', 'fdruid',                                // 2 潜行
  'firemage', 'elsham', 'bdruid', 'devastation',       // 4 远程
  'warrior', 'survhunter',                             // 2 机动
];

function classColor(key) {
  return CLASSES[key] ? CLASSES[key].color : '#C69B6D';
}

var SQUAD_SIZE = 15;
var CANYON_SQUAD_SIZE = 10;
var CANYON_DEFAULT_LINEUP = [
  'hpal', 'rdruid', 'discpriest', 'pwar', 'subtlety', 'fdruid',
  'firemage', 'elsham', 'warrior', 'survhunter',
];

/* ---------- 阵容模式：两种打法生态 ----------
   rated  —— 评级阵容。参照评级战场（10 人常规：3 治疗 + 1 扛旗 + 2 潜行 +
             远近混编）按 15 人放大成 4 治疗 / 3 前排 / 2 潜行 / 4 远程 / 2 机动。
             每个位置在自己的职业池里抽，所以两局不会一模一样，但配比恒定。
             治疗固定 4 个：剩下的位置只从「不会奶的 8 个职业」里出，
             否则前排再带两个混合职业，治疗供给会虚高到 6~7 个。
   random —— 完全随机。15 个位置各自从 20 个专精里抽，允许重复。
             可能一局 7 个治疗打 0 个治疗，也可能两队都没远程。
             这个模式不为平衡负责，是用来测「不讲理阵容」下限的。 */
var COMP_MODES = [
  { key: 'rated',  name: '评级阵容', hint: '4 治疗 · 3 前排 · 2 潜行 · 4 远程 · 2 机动' },
  { key: 'random', name: '完全随机', hint: '15 个位置各抽各的，极端阵容也会出现' },
];

var RATED_SLOTS = [
  { n: 4, pool: ['discpriest', 'hpal', 'rstsham', 'rdruid', 'mwmonk', 'preservation'] },  // 治疗：恩护
  { n: 3, pool: ['warrior', 'pwar', 'retpal', 'gdruid', 'fdk', 'bdk', 'vengeance', 'ensham'] },  // 前排：复仇
  { n: 2, pool: ['assassin', 'subtlety', 'fdruid', 'havoc'] },          // 潜行位：浩劫进池
  { n: 4, pool: ['markhunter', 'bmhunter', 'firemage', 'frostmage', 'affwarlock', 'deswarlock', 'bdruid', 'shadowpriest', 'devastation', 'elsham'] },
  { n: 2, pool: ['havoc', 'warrior', 'assassin', 'survhunter', 'wwmonk'] },
];

function shuffleArr(a, rnd) {
  rnd = rnd || Math.random;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function randomLineup(rnd, size = SQUAD_SIZE) {
  rnd = rnd || Math.random;
  const out = [];
  for (let i = 0; i < size; i++) {
    out.push(CLASS_ORDER[Math.floor(rnd() * CLASS_ORDER.length)]);
  }
  return out;
}

function ratedLineup(rnd, size = SQUAD_SIZE) {
  rnd = rnd || Math.random;
  const out = [];
  const canyonCounts = [3, 1, 2, 2, 2];
  for (const [i, g] of RATED_SLOTS.entries()) {
    const count = size === CANYON_SQUAD_SIZE ? canyonCounts[i] : g.n;
    const pool = shuffleArr(g.pool.slice(), rnd);
    for (let i = 0; i < count; i++) out.push(pool[i % pool.length]);
  }
  return shuffleArr(out, rnd);
}

function lineupForMode(mode, rnd, size = SQUAD_SIZE) {
  return mode === 'random' ? randomLineup(rnd, size) : ratedLineup(rnd, size);
}

function compModeOf(key) {
  for (const m of COMP_MODES) if (m.key === key) return m;
  return COMP_MODES[0];
}

/* ---------- 物资箱：每个据点附近刷一个，谁先蹭到算谁的 ---------- */
var CRATE_PICK_R = 28;      // 碰到箱子的距离
var CRATE_RESPAWN = 24;     // 被捡走后多久再刷一个
var CRATE_BUFF = 15;        // 增益持续秒数
var CRATE_DMG = 1.25;       // 伤害 +25%
var CRATE_SPD = 2.0;        // 速度 +100%
var CRATE_HEAL = 0.30;      // 每秒回 30% 最大生命，持续到增益结束或回满

/* 三种物资，箱盖上的标记各不相同：疗愈=一片叶子，疾行=一只短靴，锋锐=一把剑。
   颜色也分开（绿 / 蓝 / 橙），混战里扫一眼就知道这个箱子值不值得绕。
   以前三种效果绑在同一个箱子上，捡什么都一样，也就没得选。 */
var CRATE_TYPES = [
  { key: 'heal',  name: '疗愈', color: '#7BE07B', icon: 'leaf',  w: 0.36 },
  { key: 'spd',   name: '疾行', color: '#7CC7FF', icon: 'boot',  w: 0.32 },
  { key: 'dmg',   name: '锋锐', color: '#FF9A5C', icon: 'sword', w: 0.32 },
];
/* 捡箱子的意愿：多远之内会为它改道。
   拾取半径只有 28，以前「顺路蹭到」基本靠运气；现在指挥会专门派人去拿。 */
var CRATE_SEEK_R = 200;

function crateTypeOf(key) {
  for (var i = 0; i < CRATE_TYPES.length; i++) if (CRATE_TYPES[i].key === key) return CRATE_TYPES[i];
  return CRATE_TYPES[0];
}
function crateNameOf(key) { return crateTypeOf(key).name; }
function rollCrateType(rnd) {
  const r = (rnd || Math.random)();
  let acc = 0;
  for (let i = 0; i < CRATE_TYPES.length; i++) {
    acc += CRATE_TYPES[i].w;
    if (r <= acc) return CRATE_TYPES[i].key;
  }
  return CRATE_TYPES[CRATE_TYPES.length - 1].key;
}

/* ---------- 性格：决定进攻 / 守点 / 回防 的取舍 ----------
   push   抢新点的倾向
   hold   留在自己点上的倾向
   recall 己方点被抢时回防的倾向
   chase  敌人靠近时脱离岗位去追的倾向
   home   只肯在己方控制点附近活动（死守型）
   foodAt 血量低于这个比例才坐下来吃喝；恢复量对所有人一样 */
/* sneak：盗贼潜行时「想不想去偷点」。高的专挑没人守的点摸过去，
   低的宁可跟着大部队打团战。只对带 stealth 的职业生效。 */
/* 性格还决定远程怎么打：kite 越高越爱「打带跑」——开完火趁冷却往后撤，
   把交战距离始终压在射程边缘；越低越像站桩炮台，站在点上一直放，
   只有被贴到近身才不情愿地挪一步。近战/机动职业不读这个字段。 */
var KITE_DEFAULT = 0.45;

/* 性格的第七个轴：开旗时被骚扰怎么办。
   hold  —— 顶着开：只有血掉到危险线、或者近战已经贴到身上才放手；
            单发小伤害不会打断读条（掉一点进度而已）。死守、稳重型。
   drive —— 先驱逐：只打旗圈里的敌人，把人赶出圈就回去接着开，
            绝不追出圈外。死忠、游击型。
   chase —— 追杀：谁打我我就追出去弄死他，打完再回来开。勇猛、猎手型。
   以前所有人都是「有敌人就先打完」，等于全场都是 chase，
   混战里旗永远开不动（实测开旗成功率只有 29%）。 */
var TRAITS = {
  brave:  { key: 'brave',  name: '勇猛', push: 1.58, hold: 0.58, recall: 0.70, chase: 1.35, foodAt: 0.30, sneak: 0.15, kite: 0.15, cap: 'drive', desc: '见点就冲，站着对轰' },
  steady: { key: 'steady', name: '稳重', push: 0.88, hold: 1.45, recall: 1.05, chase: 0.78, foodAt: 0.50, sneak: 0.25, kite: 0.50, cap: 'hold',  desc: '占住就守，略微拉扯' },
  loyal:  { key: 'loyal',  name: '死忠', push: 0.92, hold: 1.10, recall: 1.90, chase: 0.92, foodAt: 0.45, sneak: 0.30, kite: 0.35, cap: 'drive', desc: '哪丢了就往哪冲' },
  roam:   { key: 'roam',   name: '游击', push: 1.28, hold: 0.68, recall: 0.82, chase: 1.12, foodAt: 0.40, sneak: 1.00, kite: 0.95, cap: 'drive', desc: '专挑没人守的点，全程风筝' },
  turtle: { key: 'turtle', name: '死守', push: 0.32, hold: 1.90, recall: 0.58, chase: 0.42, foodAt: 0.70, sneak: 0.05, kite: 0.10, cap: 'hold',  home: true, desc: '半步不离自己的点' },
  hunter: { key: 'hunter', name: '猎手', push: 1.22, hold: 0.80, recall: 0.62, chase: 1.75, foodAt: 0.35, sneak: 0.55, kite: 0.80, cap: 'chase', desc: '专挑落单的追，边追边放' },
};

/* 性格面板上的说明：开旗时被骚扰的处理方式 */
var CAP_STYLE_TEXT = {
  hold: '开旗时顶着打，先把旗按完',
  drive: '开旗时先把圈里的赶出去，赶不动就硬按',
  chase: '开旗时谁动手就追谁，打完再回来',
};

/* ---------- 阿拉希正宗守点表（15v15 高端实战分工） ----------
   每个点只留固定人数的常驻守军，其余全部是机动部队 —— 这是「不许全员
   死蹲」的根：以前太平点按 1–2 人兜底、被骚扰就堆到 5–6 人，十五个人里
   有五六个钉在旗下不动，剩下的人也不够冲点。
     · bs   铁匠铺：全图交通枢纽，1–2 人常驻，治疗 > 控场远程 > 功能近战
     · mill 伐木场：高地单守，带打断/减速的远程（猎人/法师/鸟德）
     · mine 金矿  ：死角单守，高机动、能风筝、只求拖时间
     · farm 农场  ：平原单守，近战牵制、能自保脱战
     · st   兽栏  ：纯进攻跳板，开完旗直接走人，有敌情再回防
   增援只允许三种情况：守军阵亡、敌方 2 人以上集火、敌方持续强行开旗；
   敌情一消失，多出来的人立刻回机动位。 */
var NODE_DEF = {
  bs:   { min: 1, max: 2 },
  mill: { min: 1, max: 1 },
  mine: { min: 1, max: 1 },
  farm: { min: 1, max: 1 },
  st:   { min: 0, max: 0 },
};
var DEF_REINFORCE_MAX = 2;

/* 性格 ↔ 点位绑定：死守/稳重守死角，死忠去铁匠铺，游击/猎手看农场，
   勇猛绝不守点（全程机动进攻）。 */
var DEF_TRAITS = {
  turtle: ['mine', 'mill'],
  steady: ['mine', 'mill'],
  loyal:  ['bs'],
  roam:   ['farm'],
  hunter: ['farm'],
  brave:  [],
};

/* ---------- 脱战吃喝：魔兽式坐下吃喝，不是自己慢慢回 ----------
   脱战几秒后原地坐下吃 6 秒，共回 40% 最大生命；移动/挨打立刻中断，
   已经回到的血保留。性格只决定「低于多少血才吃」，不影响恢复量。 */
var FOOD_DELAY = 3.0;   // 脱战多久才坐下来
var FOOD_TIME = 6.0;    // 吃喝持续时间，期间原地不动
var FOOD_HEAL = 0.40;   // 一轮吃喝总共回 40% 最大生命
var FOOD_CD = 14;       // 两轮吃喝之间的间隔，避免反复原地吃
var FOOD_SAFE_R = 130;  // 这个半径内有看得见的敌人就不坐下，先躲开（比远程射程略大）

// 死守型只占少数，否则开局没人去抢点
var TRAIT_POOL = ['brave', 'brave', 'steady', 'steady', 'loyal', 'loyal', 'roam', 'roam', 'turtle', 'hunter', 'hunter'];
var PUSHY = ['brave', 'roam', 'hunter'];
var HOLDY = ['steady', 'loyal', 'turtle'];

/* ---------- 战术卡：暂未启用，保留定义方便以后恢复 ---------- */
var CARDS = [
  { id: 'line',    name: '重甲阵线', desc: '近战 +3 · 远程 −3', comp: { melee: 3, ranged: -3 } },
  { id: 'volley',  name: '箭雨',     desc: '远程 +3 · 近战 −3', comp: { ranged: 3, melee: -3 } },
  { id: 'outride', name: '斥候队',   desc: '机动 +3 · 远程 −3', comp: { scout: 3, ranged: -3 } },
  // 微调卡：一次只挪一两个人，凑阵容时更灵活（公平模式下没有加成卡，全靠这几张）
  { id: 'shield',  name: '盾墙',     desc: '近战 +1 · 远程 −1', comp: { melee: 1, ranged: -1 } },
  { id: 'quiver',  name: '补箭',     desc: '远程 +1 · 近战 −1', comp: { ranged: 1, melee: -1 } },
  { id: 'trail',   name: '斥候小路', desc: '机动 +2 · 近战 −2', comp: { scout: 2, melee: -2 } },
  { id: 'road',    name: '疾行道',   desc: '全员移动 +12%',     buff: { spd: 1.12 } },
  { id: 'banner',  name: '战旗',     desc: '开旗速度 +22%',     buff: { cap: 1.22 } },
  { id: 'medic',   name: '战地医疗', desc: '复活间隔 −22%',     buff: { respawn: 0.78 } },
  { id: 'plate',   name: '精铁甲',   desc: '全员生命 +14%',     buff: { hp: 1.14 } },
  { id: 'whet',    name: '磨刀石',   desc: '全员攻击 +12%',     buff: { atk: 1.12 } },
  { id: 'rally',   name: '集结号',   desc: '初始资源 +40',      buff: { head: 40 } },
];

/* ---------- 编队 ---------- */
function rollTrait(rnd) {
  return TRAIT_POOL[Math.floor(rnd() * TRAIT_POOL.length)];
}

/* 保证每队都有能攻的和能守的，剩下随便随机 */
function balanceTraits(list, rnd) {
  let np = 0, nh = 0;
  for (const t of list) {
    if (PUSHY.indexOf(t) >= 0) np++;
    if (HOLDY.indexOf(t) >= 0) nh++;
  }
  const need = Math.min(4, Math.floor(list.length / 4) + 2);
  let guard = 0;
  while (np < need && guard++ < 60) {
    const i = list.findIndex(t => PUSHY.indexOf(t) < 0);
    if (i < 0) break;
    list[i] = PUSHY[Math.floor(rnd() * PUSHY.length)];
    np++;
  }
  guard = 0;
  while (nh < need && guard++ < 60) {
    const i = list.findIndex(t => HOLDY.indexOf(t) < 0);
    if (i < 0) break;
    list[i] = HOLDY[Math.floor(rnd() * HOLDY.length)];
    nh++;
  }
  return list;
}

/* 按战场人数生成队伍。没有有效名单时用该战场的默认阵容。 */
function makeSquad(comp, rnd, lineup, size = SQUAD_SIZE) {
  rnd = rnd || Math.random;
  const fallback = size === CANYON_SQUAD_SIZE ? CANYON_DEFAULT_LINEUP : DEFAULT_CLASS_LINEUP;
  const list = (lineup && lineup.length === size ? lineup : fallback).slice();
  // 打乱职业顺序，别让性格和职业绑死
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = list[i]; list[i] = list[j]; list[j] = t;
  }
  const roles = list.map(k => CLASSES[k] ? CLASSES[k].role : 'melee');
  const traits = balanceTraits(list.map(() => rollTrait(rnd)), rnd);
  return list.map((k, i) => ({ cls: k, role: roles[i], trait: traits[i] }));
}

/* 敌方随波次变得更精锐（只加数值，不再改编制：
   阵容现在由 COMP_MODES 决定，见 lineupForMode） */
function enemyBuff(wave) {
  const k = Math.max(0, wave - 1);
  return {
    // 第一战对阵的是「散兵」，越往后越是成建制的精锐
    hp: 0.90 + k * 0.052 + Math.pow(k, 1.45) * 0.0034,
    atk: 0.90 + k * 0.042 + Math.pow(k, 1.45) * 0.0029,
    spd: 1 + Math.min(0.20, k * 0.008),
  };
}

function compTotal(c) {
  return (c.melee | 0) + (c.ranged | 0) + (c.scout | 0);
}

/* 应用一张战术卡：暂未接入主流程；同类加成第二次起只给 72% 的效果 */
function applyCard(run, card) {
  if (card.comp) {
    for (const k in card.comp) run.comp[k] = (run.comp[k] | 0) + card.comp[k];
  }
  if (card.buff) {
    run.stacks = run.stacks || {};
    for (const k in card.buff) {
      if (k === 'head') {
        run.buffs.head = (run.buffs.head || 0) + card.buff.head;
        continue;
      }
      const n = (run.stacks[k] = (run.stacks[k] || 0) + 1);
      const f = Math.pow(0.72, n - 1);
      run.buffs[k] = (run.buffs[k] || 1) * (1 + (card.buff[k] - 1) * f);
    }
  }
  run.picks = run.picks || [];
  run.picks.push(card.id);
}
