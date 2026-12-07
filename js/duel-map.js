/* 插旗决斗 · 独立小竞技场地形。
   WoW 决斗规则：圆形场地，中央插旗；出「决斗大圈」读秒判负（5s）。
   三层几何（v2 大场：给冰法风筝/武器战追击留足拉扯空间，约放大 1.6 倍）：
     场地盘 arenaRadius 400px（≈133 码）—— 可行走的世界边界，
     决斗大圈 duelRing 240px（80 码）—— 出圈即读秒的判负线，
     出生点 spawnOffset 120px（40 码）—— 双方初始对峙距离（冲锋一段可贴）。
   地形全平：groundAt/elevationAt/sight 恒定，没有楼层与遮挡，
   引擎默认的 layerAt/inWater 都成立，规则层只需给视野与地面。 */

export const duelYard = 3;              // px / 码，与 data.js YARD 一致
export const duelField = { w: 900, h: 900 };
export const arenaCenter = { x: 450, y: 450 };
export const arenaRadius = 400;         // 场地盘边界（视觉碗沿 + 行走硬边界）
export const duelRing = 240;            // 决斗判负圈：80 码
export const ringCountdown = 20;        // 出圈读秒（秒，2026-12-07 拍板 5→20）
export const spawnOffset = 120;         // 出生点距中心（40 码，近战接敌前先走一小段）
export const groundHeight = 6;          // 盘面抬升，纯视觉

export const spawns = {
  p: { x: arenaCenter.x - spawnOffset, y: arenaCenter.y, floor: 0 },
  e: { x: arenaCenter.x + spawnOffset, y: arenaCenter.y, floor: 0 },
};

/* 圆心距离的便捷量 */
export function distFromCenter(x, y) {
  return Math.hypot(x - arenaCenter.x, y - arenaCenter.y);
}

/* 世界可走边界：场地盘内皆可走，碗沿外不可走。
   注意这只约束 AI 寻路；玩家硬走出盘由规则层 clamp 圆边界。 */
export function canWalk(unit, point) {
  return distFromCenter(point.x, point.y) <= arenaRadius;
}

export function groundAt() { return groundHeight; }
export function elevationAt() { return groundHeight; }

/* 平地无遮挡：任何两点互相可见 */
export function sight() { return true; }

/* 决斗圈状态：>0 在圈外（读秒中），<=0 圈内 */
export function ringOvershoot(unit) {
  return distFromCenter(unit.x, unit.y) - duelRing;
}

/* 把一个点夹回场地盘内（AI 目标点防出界用） */
export function clampToArena(point) {
  const d = distFromCenter(point.x, point.y);
  if (d <= arenaRadius) return point;
  const k = arenaRadius / d;
  return { ...point, x: arenaCenter.x + (point.x - arenaCenter.x) * k,
    y: arenaCenter.y + (point.y - arenaCenter.y) * k };
}
