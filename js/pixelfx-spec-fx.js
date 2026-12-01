/* ==========================================================
   专精招牌技能 → pixelfx 特效对照表

   为什么单独一张表：
     combat-fx.js 里原来只有「命中 / 范围 / 治疗」三类按学派查表，
     同一学派的 5 个专精放大招长得一模一样（都是 DarkExplosion 那种）。
     这里按「技能名」给每个专精的招牌技能挑一个专属特效，
     让 40 个专精在战场上各自认得出来。

   选型原则（对着 pixelfx 245 个特效逐个筛的）：
     1. 不依赖角色：游戏里只画特效、不画库里的示范小人，
        所以 moves/* 和 status/* 这种「靠小人摆动作才成立」的一律不用。
     2. 时长 ≤ 3.5 秒：一局里大招十几秒就一次，超过 3.5 秒会拖到下一波。
        个别 4–7 秒的（陨石、火柱）用 speed 加速到 2 秒内。
     3. 尺寸 ≤ 288px：再大就会盖住 3D 单位和旗圈，看不清谁在开旗。
     4. 命中反馈仍走 combat-fx.js 的学派表，这里只管「放技能」那一下。

   格式：[模块, 缩放, 播放速度, 选项?]
     · 缩放 0.8–1.0：战场视角下大约一个身位，不抢旗圈
     · 播放速度 > 1 表示加速（长特效才用）
   ========================================================== */

/* ---------- 配色：只改主色，其余让特效自己按亮度推 ---------- */
const shadow = { palette: ['#0d0618', '#260f3f', '#451a6b', '#6f2ba0', '#a95fd6', '#e6c8ff'] };
const fel = { palette: ['#152015', '#354819', '#557a22', '#85bf36', '#c9f576', '#f3ffd7'] };
const holy = { palette: ['#4a3a12', '#8a6b1f', '#d0a63c', '#f5d97a', '#fff3c4', '#ffffff'] };
const blood = { palette: ['#1a0508', '#3f0b12', '#7a1220', '#b8202f', '#e05465', '#ffc9cf'] };
const tiger = { palette: ['#2a1404', '#5c2c08', '#a45410', '#e08a1e', '#ffc95c', '#fff3cf'] };
const frost = { palette: ['#0b2030', '#17455e', '#2a7fa8', '#5fc4e8', '#a9ecff', '#f2ffff'] };

/* ---------- 爆发 / 大招：每个专精一个招牌 ---------- */
import * as SpinSlash from '../lib/pixelfx/fx/melee/spin-slash.js';
import * as DaggerFlurry from '../lib/pixelfx/fx/melee/dagger-flurry.js';
import * as ClawSwipe from '../lib/pixelfx/fx/melee/claw-swipe.js';
import * as Uppercut from '../lib/pixelfx/fx/melee/uppercut.js';
import * as SpearSweep from '../lib/pixelfx/fx/melee/spear-sweep.js';
import * as Thrust from '../lib/pixelfx/fx/melee/thrust.js';

import * as DivineShield from '../lib/pixelfx/fx/holy/divine-shield.js';
import * as Smite from '../lib/pixelfx/fx/holy/smite.js';
import * as HolyPillar from '../lib/pixelfx/fx/holy/holy-pillar.js';
import * as Sunburst from '../lib/pixelfx/fx/holy/sunburst.js';
import * as HealAoe from '../lib/pixelfx/fx/holy/heal-aoe.js';
import * as Heal from '../lib/pixelfx/fx/holy/heal.js';
import * as Resurrection from '../lib/pixelfx/fx/holy/resurrection.js';

import * as ArcaneBeam from '../lib/pixelfx/fx/arcane/arcane-beam.js';
import * as ArcaneMissiles from '../lib/pixelfx/fx/arcane/arcane-missiles.js';
import * as StarFall from '../lib/pixelfx/fx/arcane/star-fall.js';
import * as BlinkIn from '../lib/pixelfx/fx/arcane/blink-in.js';
import * as BlinkOut from '../lib/pixelfx/fx/arcane/blink-out.js';
import * as Portal from '../lib/pixelfx/fx/arcane/portal.js';
import * as TimeStop from '../lib/pixelfx/fx/arcane/time-stop.js';

import * as VoidOrb from '../lib/pixelfx/fx/shadow/void-orb.js';
import * as GraspingHands from '../lib/pixelfx/fx/shadow/grasping-hands.js';
import * as ShadowFlames from '../lib/pixelfx/fx/shadow/shadow-flames.js';
import * as LifeSteal from '../lib/pixelfx/fx/shadow/life-steal.js';
import * as SoulDrain from '../lib/pixelfx/fx/shadow/soul-drain.js';
import * as Curse from '../lib/pixelfx/fx/shadow/curse.js';
import * as HexSigil from '../lib/pixelfx/fx/shadow/hex-sigil.js';
import * as ShadowTendrils from '../lib/pixelfx/fx/shadow/shadow-tendrils.js';

import * as FireMeteor from '../lib/pixelfx/fx/fire/meteor.js';
import * as FlamePillar from '../lib/pixelfx/fx/fire/flame-pillar.js';
import * as FireTornado from '../lib/pixelfx/fx/fire/fire-tornado.js';
import * as FireBreath from '../lib/pixelfx/fx/fire/fire-breath.js';
import * as SpiritFlame from '../lib/pixelfx/fx/fire/spirit-flame.js';

import * as FrostBreath from '../lib/pixelfx/fx/ice/frost-breath.js';
import * as IceSpikes from '../lib/pixelfx/fx/ice/ice-spikes.js';
import * as Freeze from '../lib/pixelfx/fx/ice/freeze.js';
import * as SnowflakeBurst from '../lib/pixelfx/fx/ice/snowflake-burst.js';
import * as FrostNova from '../lib/pixelfx/fx/ice/frost-nova.js';

import * as ChainLightning from '../lib/pixelfx/fx/lightning/chain-lightning.js';
import * as Thunderclap from '../lib/pixelfx/fx/lightning/thunderclap.js';
import * as BallLightning from '../lib/pixelfx/fx/lightning/ball-lightning.js';

import * as EarthSpike from '../lib/pixelfx/fx/nature/earth-spike.js';
import * as HealingBloom from '../lib/pixelfx/fx/nature/healing-bloom.js';
import * as RootSnare from '../lib/pixelfx/fx/nature/root-snare.js';
import * as VineWhip from '../lib/pixelfx/fx/nature/vine-whip.js';
import * as Tornado from '../lib/pixelfx/fx/nature/tornado.js';
import * as LeafStorm from '../lib/pixelfx/fx/nature/leaf-storm.js';
import * as Thorns from '../lib/pixelfx/fx/nature/thorns.js';

import * as CritHit from '../lib/pixelfx/fx/impacts/crit-hit.js';
import * as ImpactFrame from '../lib/pixelfx/fx/impacts/impact-frame.js';
import * as GroundSlam from '../lib/pixelfx/fx/impacts/ground-slam.js';
import * as HeavyLanding from '../lib/pixelfx/fx/impacts/heavy-landing.js';
import * as Parry from '../lib/pixelfx/fx/impacts/parry.js';

import * as PlasmaExplosion from '../lib/pixelfx/fx/explosions/plasma-explosion.js';
import * as FireworkBurst from '../lib/pixelfx/fx/explosions/firework-burst.js';

import * as ForceField from '../lib/pixelfx/fx/scifi/force-field.js';
import * as WarpOut from '../lib/pixelfx/fx/scifi/warp-out.js';

import * as SummonRise from '../lib/pixelfx/fx/spawn/summon-rise.js';
import * as Poof from '../lib/pixelfx/fx/spawn/poof.js';

import * as Arrow from '../lib/pixelfx/fx/projectiles/arrow.js';
import * as MagicMissile from '../lib/pixelfx/fx/projectiles/magic-missile.js';

export const SKILL_FX = {
  /* ===== 战士 ===== */
  '剑刃风暴': [SpinSlash, 0.95, 1.0],
  '风暴之锤': [ImpactFrame, 0.8, 1.0],
  '震荡波': [Thunderclap, 0.8, 1.0],
  '剑在人在': [ForceField, 0.85, 1.0],
  '盾墙': [ForceField, 0.9, 0.9],
  '冲锋': [HeavyLanding, 0.85, 1.0],

  /* ===== 圣骑士 ===== */
  '神圣护盾': [DivineShield, 0.9, 1.0],
  '神圣震击': [Smite, 0.85, 1.1],
  '神圣风暴': [HolyPillar, 0.8, 1.1],
  '制裁之锤': [ImpactFrame, 0.75, 1.0],
  '保护之手': [DivineShield, 0.85, 1.1],
  '圣盾术': [DivineShield, 0.95, 0.85],

  /* ===== 猎人 ===== */
  '瞄准射击': [Arrow, 1.3, 1.2],
  '杀戮命令': [ClawSwipe, 0.9, 1.0],
  '狂野怒火': [ClawSwipe, 0.95, 1.4, tiger],
  '冰冻陷阱': [SnowflakeBurst, 0.9, 1.0],
  '逃脱': [BlinkOut, 0.85, 1.2],
  '假死': [Poof, 0.85, 1.1],
  '治疗宠物': [Heal, 0.85, 1.2],
  '蛛网': [RootSnare, 0.9, 1.0],
  '胁迫': [ImpactFrame, 0.75, 1.0],
  '鱼叉': [Thrust, 0.9, 1.0],

  /* ===== 盗贼 ===== */
  '冷血': [CritHit, 0.85, 1.0],
  '暗影之舞': [DaggerFlurry, 0.9, 1.0, shadow],
  '致盲': [HexSigil, 0.8, 1.45],
  '偷袭': [ImpactFrame, 0.75, 1.0],
  '暗影斗篷': [ShadowTendrils, 0.8, 1.2],
  '消失': [BlinkOut, 0.85, 1.1],

  /* ===== 牧师 ===== */
  '神圣新星': [Sunburst, 0.8, 1.3],
  '苦修': [ArcaneMissiles, 0.8, 1.1, holy],
  '心灵震爆': [VoidOrb, 0.8, 1.2],
  '心灵尖啸': [Curse, 0.85, 1.35],
  '沉默': [HexSigil, 0.85, 1.45],
  '心灵之火': [SpiritFlame, 0.85, 1.1],
  '痛苦压制': [DivineShield, 0.85, 1.0],
  '消散': [WarpOut, 0.8, 1.1],

  /* ===== 萨满 ===== */
  '地震术': [EarthSpike, 0.76, 1.0],
  '灵魂链接图腾': [HealAoe, 0.85, 1.0],
  '火元素图腾': [FlamePillar, 0.8, 1.9],
  '野性狼魂': [SummonRise, 0.85, 1.7],
  '风剪': [Parry, 0.85, 1.1],
  '冰霜震击': [SnowflakeBurst, 0.8, 1.1],
  '风怒图腾': [BallLightning, 0.75, 1.3],
  '雷霆风暴': [Thunderclap, 0.8, 1.1],
  '战栗图腾': [EarthSpike, 0.7, 1.2],
  '星界转移': [ForceField, 0.85, 1.0],
  '萨满之怒': [Thunderclap, 0.7, 1.2],
  '幽魂之狼': [BlinkOut, 0.75, 1.3],

  /* ===== 法师 ===== */
  '炎爆术': [FireMeteor, 0.8, 2.0],
  '冰川尖刺': [IceSpikes, 0.85, 1.0],
  '冰霜新星': [FrostNova, 0.72, 1.0],
  '冰霜之环': [FrostNova, 0.70, 1.0],
  '法术反制': [Parry, 0.85, 1.1],
  '寒冰屏障': [Freeze, 0.85, 1.35],
  '闪现': [BlinkIn, 0.85, 1.1],
  '炙灼': [SpiritFlame, 0.8, 1.1],

  /* ===== 术士 ===== */
  '召唤地狱火': [FireTornado, 0.85, 1.0],
  '灵魂燃烧': [ShadowFlames, 0.85, 1.0],
  '混乱之箭': [MagicMissile, 0.85, 1.0],
  '死亡缠绕': [GraspingHands, 0.8, 1.0],
  '暗影之怒': [ImpactFrame, 0.75, 1.0],
  '黑暗契约': [SoulDrain, 0.8, 1.2],
  '灵魂榨取': [SoulDrain, 0.8, 1.1],
  '恶魔之门': [Portal, 0.85, 1.0],
  '恶魔法阵': [Portal, 0.8, 1.1],

  /* ===== 武僧 ===== */
  '神鹤引项踢': [SpearSweep, 0.9, 1.2],
  '风火雷电': [ChainLightning, 0.85, 1.0],
  '旭日东升踢': [Uppercut, 0.9, 1.0],
  '平心之环': [ForceField, 0.85, 1.0],
  '业报之触': [DivineShield, 0.8, 1.0],
  '还魂术': [Resurrection, 0.8, 1.5],
  '雷光聚神茶': [HealAoe, 0.8, 1.1],
  '翔龙在天': [HeavyLanding, 0.85, 1.0],

  /* ===== 德鲁伊 ===== */
  '熊形态': [GroundSlam, 0.8, 1.0],
  '狂暴回复': [HealingBloom, 0.9, 1.0],
  '猛虎之怒': [ClawSwipe, 0.9, 1.3, tiger],
  '野性成长': [HealingBloom, 0.85, 1.2],
  '星辰坠落': [StarFall, 0.9, 1.0],
  '割碎': [VineWhip, 1.1, 1.0],
  '旋风': [Tornado, 0.8, 1.0],
  '台风': [Tornado, 0.85, 1.1],
  '群体缠绕': [Thorns, 0.85, 1.0],
  '生存本能': [ForceField, 0.85, 1.0],
  '铁树皮术': [Thorns, 0.8, 1.1],
  '月神铠甲': [DivineShield, 0.85, 1.0, frost],
  '激活': [HealingBloom, 0.8, 1.2],
  '梦境吐息': [LeafStorm, 0.85, 1.1],

  /* ===== 死亡骑士 ===== */
  '冰霜巨龙之怒': [FrostBreath, 0.9, 1.0],
  '吸血鬼之血': [LifeSteal, 0.85, 1.0, blood],
  '冰封之韧': [Freeze, 0.8, 1.35],
  '符文分流': [ShadowFlames, 0.8, 1.1],
  '血魔之握': [ShadowTendrils, 0.8, 1.1],
  '窒息': [HexSigil, 0.8, 1.45],
  '死亡之握': [GraspingHands, 0.8, 1.1],

  /* ===== 恶魔猎手 ===== */
  '眼棱': [ArcaneBeam, 0.85, 1.1, fel],
  '恶魔变形': [PlasmaExplosion, 0.85, 1.0, fel],
  '疾影冲刺': [HeavyLanding, 0.85, 1.0],
  '监禁': [ImpactFrame, 0.75, 1.0],
  '恶魔之血': [ForceField, 0.85, 1.0],
  '恶魔大跳': [HeavyLanding, 0.85, 1.0],
  '恐惧符文': [Curse, 0.85, 1.4],

  /* ===== 唤魔师 ===== */
  '龙息术': [FireBreath, 0.9, 1.0],
  '狂龙之怒': [FireworkBurst, 0.8, 1.5],
  '深呼吸': [FrostBreath, 0.85, 1.1],
  '时间膨胀': [TimeStop, 0.8, 1.6],
  '山崩': [EarthSpike, 0.78, 1.05],
  '逆转': [HealAoe, 0.8, 1.1],
};
