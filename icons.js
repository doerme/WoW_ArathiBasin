/* ==========================================================
   职业徽记：13 个职业各一个小图标，画在单位的职业色圆盘上

   为什么不用网上找的官方图标：单位圈在 1520 宽的战场里只有 19px
   直径，24~56px 的位图缩到这个尺寸会糊成一团色块；矢量画法在任何
   缩放下都清楚，而且 file:// 直开、离线也能用，不用担心跨域污染
   画布。形状都取自各职业最标志性的那一件东西（剑/盾/箭/匕首…），
   缩到 14px 仍能分辨。

   坐标约定：每个 glyph 都画在以 (0,0) 为圆心、半径 1 的内圆里，
   y 轴向下（和 canvas 一致），所以「上」是负 y。
   镂空细节用 destination-out 挖，圆盘底色会透出来。
   ========================================================== */

/* 挖空：在已经画好的形状上打洞 */
function iconCut(c, fn) {
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  fn(c);
  c.restore();
}

/* 描边用的圆头 */
function iconStroke(c, w, fn) {
  c.save();
  c.lineWidth = w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  fn(c);
  c.restore();
}

var CLS_GLYPH = {
  /* 战士：交叉双剑（X 形，和牧师的十字区分开） */
  warrior(c) {
    const sword = (dir) => {
      c.save();
      c.rotate(dir * 0.72);
      c.beginPath();
      c.moveTo(0, -0.82);
      c.lineTo(0.085, -0.56);
      c.lineTo(0.085, 0.14);
      c.lineTo(-0.085, 0.14);
      c.lineTo(-0.085, -0.56);
      c.closePath(); c.fill();
      c.fillRect(-0.26, 0.1, 0.52, 0.1);      // 护手
      c.fillRect(-0.05, 0.2, 0.1, 0.26);      // 柄
      c.restore();
    };
    sword(-1);
    sword(1);
  },

  /* 防护战：方肩塔盾 + 中间一道竖脊，比圣骑士那面「盾 + 十字」更厚 */
  pwar(c) {
    c.beginPath();
    c.moveTo(-0.56, -0.62);
    c.lineTo(0.56, -0.62);
    c.lineTo(0.56, 0.08);
    c.quadraticCurveTo(0.50, 0.52, 0, 0.78);
    c.quadraticCurveTo(-0.50, 0.52, -0.56, 0.08);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.fillRect(-0.075, -0.46, 0.15, 0.66);
      k.beginPath(); k.arc(-0.31, -0.32, 0.075, 0, 7); k.fill();
      k.beginPath(); k.arc(0.31, -0.32, 0.075, 0, 7); k.fill();
    });
  },

  /* 圣骑士：盾牌 + 十字（十字是挖空的） */
  paladin(c) {
    c.beginPath();
    c.moveTo(-0.52, -0.56);
    c.lineTo(0.52, -0.56);
    c.lineTo(0.52, 0.02);
    c.quadraticCurveTo(0.46, 0.5, 0, 0.76);
    c.quadraticCurveTo(-0.46, 0.5, -0.52, 0.02);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.fillRect(-0.09, -0.4, 0.18, 0.78);
      k.fillRect(-0.32, -0.16, 0.64, 0.18);
    });
  },

  /* 奶骑：和圣骑士同一面盾，盾顶多一道光环，缩到 14px 也看得出区别 */
  hpal(c) {
    c.beginPath();
    c.moveTo(-0.52, -0.56);
    c.lineTo(0.52, -0.56);
    c.lineTo(0.52, 0.02);
    c.quadraticCurveTo(0.46, 0.5, 0, 0.76);
    c.quadraticCurveTo(-0.46, 0.5, -0.52, 0.02);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.fillRect(-0.09, -0.4, 0.18, 0.78);
      k.fillRect(-0.32, -0.16, 0.64, 0.18);
    });
    iconStroke(c, 0.09, k => {
      k.beginPath(); k.arc(0, -0.42, 0.34, Math.PI * 1.12, Math.PI * 1.88); k.stroke();
    });
  },

  /* 惩戒骑：一把立剑，护手是十字，和牧师的纯十字区分开 */
  retpal(c) {
    c.beginPath();
    c.moveTo(0, -0.86);
    c.lineTo(0.13, -0.5);
    c.lineTo(0.13, 0.34);
    c.lineTo(-0.13, 0.34);
    c.lineTo(-0.13, -0.5);
    c.closePath(); c.fill();
    c.fillRect(-0.42, -0.04, 0.84, 0.13);   // 十字护手
    c.fillRect(-0.07, 0.34, 0.14, 0.34);    // 柄
    iconCut(c, k => { k.fillRect(-0.03, -0.66, 0.06, 0.34); });
  },

  /* 猎人：一支横放的箭（细箭杆 + 三角箭头 + 两道尾羽） */
  hunter(c) {
    iconStroke(c, 0.13, k => {
      k.beginPath(); k.moveTo(-0.62, 0.04); k.lineTo(0.28, 0.04); k.stroke();
    });
    c.beginPath();                            // 箭头
    c.moveTo(0.78, 0.04);
    c.lineTo(0.24, -0.32);
    c.lineTo(0.24, 0.4);
    c.closePath(); c.fill();
    // 尾羽：两片细线，别画成第二个箭头
    iconStroke(c, 0.1, k => {
      k.beginPath();
      k.moveTo(-0.5, 0.04); k.lineTo(-0.74, -0.3);
      k.moveTo(-0.5, 0.04); k.lineTo(-0.74, 0.38);
      k.moveTo(-0.3, 0.04); k.lineTo(-0.52, -0.22);
      k.moveTo(-0.3, 0.04); k.lineTo(-0.52, 0.3);
      k.stroke();
    });
  },

  /* 射击猎：瞄准镜（准星 + 十字线） */
  markhunter(c) {
    c.lineWidth = 0.09;
    c.beginPath(); c.arc(0, 0, 0.52, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(0, 0, 0.18, 0, Math.PI * 2); c.fill();
    iconStroke(c, 0.07, k => {
      k.beginPath();
      k.moveTo(-0.80, 0); k.lineTo(-0.34, 0);
      k.moveTo(0.34, 0); k.lineTo(0.80, 0);
      k.moveTo(0, -0.80); k.lineTo(0, -0.34);
      k.moveTo(0, 0.34); k.lineTo(0, 0.80);
      k.stroke();
    });
  },

  /* 生存猎：一张搭箭的弓 */
  survhunter(c) {
    iconStroke(c, 0.12, k => {
      k.beginPath();
      k.moveTo(0.32, -0.74);
      k.quadraticCurveTo(-0.34, 0, 0.32, 0.74);
      k.stroke();
      k.beginPath();
      k.moveTo(0.32, -0.74); k.lineTo(0.32, 0.74);
      k.moveTo(-0.60, 0); k.lineTo(0.52, 0);
      k.stroke();
    });
    c.beginPath();
    c.moveTo(0.80, 0); c.lineTo(0.46, -0.22); c.lineTo(0.46, 0.22);
    c.closePath(); c.fill();
  },

  /* 盗贼：兜帽下的两点眼睛（潜行者剪影） */
  rogue(c) {
    c.beginPath();                            // 兜帽
    c.moveTo(0, -0.72);
    c.quadraticCurveTo(0.62, -0.5, 0.56, 0.1);
    c.quadraticCurveTo(0.5, 0.5, 0.3, 0.66);
    c.lineTo(-0.3, 0.66);
    c.quadraticCurveTo(-0.5, 0.5, -0.56, 0.1);
    c.quadraticCurveTo(-0.62, -0.5, 0, -0.72);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.beginPath(); k.arc(-0.19, 0.06, 0.12, 0, 7); k.fill();   // 眼睛
      k.beginPath(); k.arc(0.19, 0.06, 0.12, 0, 7); k.fill();
      k.beginPath();                                             // 面罩下的嘴部阴影
      k.moveTo(-0.26, 0.42); k.lineTo(0.26, 0.42);
      k.lineTo(0.16, 0.56); k.lineTo(-0.16, 0.56);
      k.closePath(); k.fill();
    });
  },

  /* 刺杀贼：交叉双匕首（平伤/毒药） */
  assassin(c) {
    c.save(); c.rotate(-0.72);
    c.beginPath(); c.moveTo(-0.09, 0.62); c.lineTo(0.09, 0.62);
    c.lineTo(0.05, -0.38); c.lineTo(0, -0.66); c.lineTo(-0.05, -0.38);
    c.closePath(); c.fill();
    c.restore();
    c.save(); c.rotate(0.72);
    c.beginPath(); c.moveTo(-0.09, 0.62); c.lineTo(0.09, 0.62);
    c.lineTo(0.05, -0.38); c.lineTo(0, -0.66); c.lineTo(-0.05, -0.38);
    c.closePath(); c.fill();
    c.restore();
    iconCut(c, k => { k.beginPath(); k.arc(0, 0.16, 0.11, 0, 7); k.fill(); });
  },

  /* 敏锐贼：单匕首 + 新月（爆发窗口） */
  subtlety(c) {
    c.beginPath(); c.moveTo(-0.07, 0.66); c.lineTo(0.07, 0.66);
    c.lineTo(0.05, -0.20); c.lineTo(0, -0.46); c.lineTo(-0.05, -0.20);
    c.closePath(); c.fill();
    c.save(); c.rotate(-0.35);
    c.beginPath(); c.arc(0.02, -0.44, 0.34, 0.55, 4.6);
    c.arc(-0.06, -0.5, 0.28, 4.6, 0.55, true);
    c.closePath(); c.fill();
    c.restore();
  },

  /* 牧师：圣光十字 + 上端光点 */
  priest(c) {
    c.fillRect(-0.12, -0.64, 0.24, 1.2);
    c.fillRect(-0.46, -0.3, 0.92, 0.22);
  },

  /* 戒律牧：十字外套一圈护盾弧线（盾 + 救赎的意象） */
  discpriest(c) {
    c.fillRect(-0.11, -0.58, 0.22, 1.05);
    c.fillRect(-0.40, -0.27, 0.80, 0.20);
    c.beginPath();
    c.arc(0, 0, 0.72, -Math.PI * 0.78, Math.PI * 0.78);
    c.lineWidth = 0.13; c.stroke();
  },

  /* 暗牧：暗影之环 + 中心一点（虚空漩涡） */
  shadowpriest(c) {
    c.beginPath();
    c.arc(0, 0, 0.62, 0.4, Math.PI * 1.85);
    c.lineWidth = 0.20; c.stroke();
    c.beginPath();
    c.arc(0.06, -0.06, 0.18, 0, Math.PI * 2); c.fill();
    c.beginPath();
    c.arc(-0.30, 0.30, 0.10, 0, Math.PI * 2); c.fill();
  },

  /* 萨满：闪电 */
  shaman(c) {
    c.beginPath();
    c.moveTo(0.32, -0.74);
    c.lineTo(-0.36, 0.06);
    c.lineTo(-0.02, 0.06);
    c.lineTo(-0.3, 0.74);
    c.lineTo(0.4, -0.1);
    c.lineTo(0.04, -0.1);
    c.closePath(); c.fill();
  },

  /* 恢复萨：水滴（治疗之泉）+ 中央十字，代表团刷与图腾 */
  rstsham(c) {
    c.beginPath();
    c.moveTo(0, -0.74);
    c.bezierCurveTo(0.42, -0.24, 0.56, 0.05, 0.56, 0.28);
    c.arc(0, 0.28, 0.56, 0, Math.PI, false);
    c.bezierCurveTo(-0.56, 0.05, -0.42, -0.24, 0, -0.74);
    c.closePath(); c.fill();
    c.save(); c.globalCompositeOperation = 'destination-out';
    c.fillRect(-0.10, -0.05, 0.20, 0.52);
    c.fillRect(-0.31, 0.14, 0.62, 0.16);
    c.restore();
  },

  /* 元素萨：闪电外围一圈电弧环 */
  elsham(c) {
    c.beginPath(); c.arc(0, 0, 0.62, 0, 7); c.lineWidth = 0.16; c.strokeStyle = c.fillStyle; c.stroke();
    c.beginPath();
    c.moveTo(0.28, -0.60);
    c.lineTo(-0.26, 0.02);
    c.lineTo(0.04, 0.02);
    c.lineTo(-0.2, 0.62);
    c.lineTo(0.36, -0.08);
    c.lineTo(0.06, -0.08);
    c.closePath(); c.fill();
  },

  /* 增强萨：双斧交叉 + 中央闪电 */
  ensham(c) {
    c.save(); c.lineWidth = 0.14; c.strokeStyle = c.fillStyle;
    c.beginPath(); c.moveTo(-0.55, -0.55); c.lineTo(0.5, 0.5); c.stroke();
    c.beginPath(); c.moveTo(0.55, -0.55); c.lineTo(-0.5, 0.5); c.stroke();
    c.restore();
    c.beginPath();
    c.moveTo(0.14, -0.42); c.lineTo(-0.18, 0.02); c.lineTo(0.02, 0.02);
    c.lineTo(-0.1, 0.42); c.lineTo(0.22, -0.04); c.lineTo(0.02, -0.04);
    c.closePath(); c.fill();
  },

  /* 法师：奥术四角星 */
  mage(c) {
    c.beginPath();
    c.moveTo(0, -0.74);
    c.quadraticCurveTo(0.12, -0.1, 0.72, 0);
    c.quadraticCurveTo(0.12, 0.1, 0, 0.74);
    c.quadraticCurveTo(-0.12, 0.1, -0.72, 0);
    c.quadraticCurveTo(-0.12, -0.1, 0, -0.74);
    c.closePath(); c.fill();
  },

  /* 术士：骷髅（眼窝、鼻孔、牙缝都是挖空的） */
  warlock(c) {
    c.beginPath(); c.arc(0, -0.14, 0.5, 0, 7); c.fill();
    c.beginPath();                            // 下颌
    c.moveTo(-0.3, 0.12); c.lineTo(0.3, 0.12);
    c.lineTo(0.24, 0.56); c.lineTo(-0.24, 0.56);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.beginPath(); k.arc(-0.2, -0.2, 0.145, 0, 7); k.fill();
      k.beginPath(); k.arc(0.2, -0.2, 0.145, 0, 7); k.fill();
      k.beginPath(); k.moveTo(0, 0.0); k.lineTo(0.09, 0.14); k.lineTo(-0.09, 0.14); k.closePath(); k.fill();
      k.lineWidth = 0.055;
      k.beginPath();
      k.moveTo(-0.24, 0.36); k.lineTo(0.24, 0.36);
      k.moveTo(0, 0.3); k.lineTo(0, 0.56);
      k.stroke();
    });
  },

  /* 武僧：太极（武道 + 气的符号，19px 下依然分得清） */
  monk(c) {
    c.beginPath(); c.arc(0, 0, 0.7, 0, 7); c.fill();
    iconCut(c, k => {
      k.beginPath();
      k.arc(0, 0, 0.7, Math.PI / 2, Math.PI * 1.5);
      k.arc(0, -0.35, 0.35, Math.PI * 1.5, Math.PI / 2, true);
      k.arc(0, 0.35, 0.35, Math.PI * 1.5, Math.PI / 2);
      k.fill();
    });
    c.beginPath(); c.arc(0, -0.35, 0.125, 0, 7); c.fill();
  },

  /* 踏风僧：拳峰（三道指节 + 一道腕带，19px 下能认出是拳头） */
  wwmonk(c) {
    c.beginPath();
    c.moveTo(-0.62, 0.18); c.lineTo(-0.62, -0.12);
    c.quadraticCurveTo(-0.62, -0.28, -0.46, -0.28);
    c.lineTo(-0.30, -0.28); c.lineTo(-0.30, -0.52);
    c.quadraticCurveTo(-0.30, -0.66, -0.16, -0.66);
    c.lineTo(0.16, -0.66); c.quadraticCurveTo(0.30, -0.66, 0.30, -0.52);
    c.lineTo(0.30, -0.28); c.lineTo(0.46, -0.28);
    c.quadraticCurveTo(0.62, -0.28, 0.62, -0.12);
    c.lineTo(0.62, 0.18); c.quadraticCurveTo(0.62, 0.58, 0.22, 0.70);
    c.lineTo(-0.22, 0.70); c.quadraticCurveTo(-0.62, 0.58, -0.62, 0.18);
    c.closePath(); c.fill();
    iconCut(c, k => {
      iconStroke(k, 0.09, s => {
        s.beginPath();
        s.moveTo(-0.34, -0.06); s.lineTo(0.34, -0.06);
        s.moveTo(-0.30, 0.12); s.lineTo(0.30, 0.12);
        s.stroke();
      });
    });
  },

  /* 织雾僧：雾中水滴（三片雾气托着一滴，和戒律牧的盾十字明显不同） */
  mwmonk(c) {
    c.beginPath();
    c.moveTo(0, -0.72);
    c.quadraticCurveTo(0.42, -0.18, 0.50, 0.12);
    c.arc(0, 0.12, 0.50, 0, Math.PI);
    c.quadraticCurveTo(-0.42, -0.18, 0, -0.72);
    c.closePath(); c.fill();
    iconCut(c, k => {
      iconStroke(k, 0.10, s => {
        s.beginPath();
        s.moveTo(-0.42, 0.46); s.quadraticCurveTo(-0.20, 0.32, 0, 0.46);
        s.quadraticCurveTo(0.20, 0.60, 0.42, 0.46);
        s.stroke();
      });
    });
  },

  /* 德鲁伊：野兽爪印（大掌垫 + 四个脚趾，缩小后仍是清楚的圆点） */
  druid(c) {
    c.beginPath();
    c.ellipse(0, 0.26, 0.4, 0.34, 0, 0, 7);
    c.fill();
    const toe = (x, y, r, rot) => {
      c.beginPath(); c.ellipse(x, y, r, r * 1.2, rot, 0, 7); c.fill();
    };
    toe(-0.44, -0.24, 0.13, -0.5);
    toe(-0.16, -0.46, 0.145, -0.16);
    toe(0.16, -0.46, 0.145, 0.16);
    toe(0.44, -0.24, 0.13, 0.5);
  },

  /* 守护德：熊掌（沿用旧 druid 的爪印，四趾圆润） */
  gdruid(c) {
    c.beginPath();
    c.ellipse(0, 0.26, 0.4, 0.34, 0, 0, 7);
    c.fill();
    const toe = (x, y, r, rot) => {
      c.beginPath(); c.ellipse(x, y, r, r * 1.2, rot, 0, 7); c.fill();
    };
    toe(-0.44, -0.24, 0.13, -0.5);
    toe(-0.16, -0.46, 0.145, -0.16);
    toe(0.16, -0.46, 0.145, 0.16);
    toe(0.44, -0.24, 0.13, 0.5);
  },

  /* 野性德：猫头（尖耳 + 两只眼），缩到 14px 也能认出是猫科 */
  fdruid(c) {
    c.beginPath();
    c.moveTo(-0.62, -0.62); c.lineTo(-0.40, -0.10); c.lineTo(-0.24, -0.22);
    c.lineTo(0.24, -0.22); c.lineTo(0.40, -0.10); c.lineTo(0.62, -0.62);
    c.lineTo(0.56, 0.28); c.quadraticCurveTo(0, 0.74, -0.56, 0.28);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.beginPath(); k.ellipse(-0.24, -0.06, 0.085, 0.13, -0.2, 0, 7); k.fill();
      k.beginPath(); k.ellipse(0.24, -0.06, 0.085, 0.13, 0.2, 0, 7); k.fill();
      k.beginPath(); k.moveTo(-0.09, 0.30); k.lineTo(0.09, 0.30); k.lineTo(0, 0.42); k.closePath(); k.fill();
    });
  },

  /* 恢复德：嫩芽（一根茎 + 两片叶），治疗系的树形徽记 */
  rdruid(c) {
    iconStroke(c, 0.13, k => {
      k.beginPath(); k.moveTo(0, 0.72); k.quadraticCurveTo(0.06, 0.1, 0, -0.52); k.stroke();
    });
    c.beginPath();
    c.moveTo(0, -0.14);
    c.quadraticCurveTo(-0.70, -0.66, -0.54, -0.06);
    c.quadraticCurveTo(-0.36, 0.16, 0, -0.14);
    c.fill();
    c.beginPath();
    c.moveTo(0, -0.36);
    c.quadraticCurveTo(0.66, -0.88, 0.56, -0.28);
    c.quadraticCurveTo(0.38, -0.08, 0, -0.36);
    c.fill();
  },

  /* 平衡德：月牙 + 一颗星（枭兽月相） */
  bdruid(c) {
    c.beginPath();
    c.arc(0, 0, 0.66, 0.5, 5.8);
    c.arc(0.20, -0.04, 0.56, 5.8, 0.5, true);
    c.closePath(); c.fill();
    const star = (cx, cy, r) => {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const rr = i % 2 ? r * 0.42 : r;
        const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.closePath(); c.fill();
    };
    star(0.46, -0.46, 0.20);
  },

  /* 恶魔猎手：恶魔法眼（竖瞳，眼角带尖） */
  dh(c) {
    c.beginPath();
    c.moveTo(-0.8, 0);
    c.quadraticCurveTo(0, -0.7, 0.8, 0);
    c.quadraticCurveTo(0, 0.7, -0.8, 0);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.beginPath(); k.ellipse(0, 0, 0.115, 0.42, 0, 0, 7); k.fill();
    });
  },

  /* 死亡骑士：双角盔（只留两道眼缝，别看成盾牌十字） */
  dk(c) {
    iconStroke(c, 0.16, k => {                 // 双角
      k.beginPath();
      k.moveTo(-0.3, -0.4);
      k.quadraticCurveTo(-0.74, -0.56, -0.72, -0.9);
      k.moveTo(0.3, -0.4);
      k.quadraticCurveTo(0.74, -0.56, 0.72, -0.9);
      k.stroke();
    });
    c.beginPath();                             // 盔体
    c.moveTo(-0.42, -0.14);
    c.quadraticCurveTo(-0.42, -0.6, 0, -0.6);
    c.quadraticCurveTo(0.42, -0.6, 0.42, -0.14);
    c.lineTo(0.42, 0.56);
    c.lineTo(-0.42, 0.56);
    c.closePath(); c.fill();
    iconCut(c, k => {
      k.beginPath(); k.ellipse(-0.17, -0.06, 0.1, 0.075, 0, 0, 7); k.fill();
      k.beginPath(); k.ellipse(0.17, -0.06, 0.1, 0.075, 0, 0, 7); k.fill();
      k.fillRect(-0.05, 0.08, 0.1, 0.2);       // 鼻梁缝
    });
  },

  /* 冰 DK：六角霜花，和死骑的双角盔一眼分开 */
  fdk(c) {
    iconStroke(c, 0.13, k => {
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI / 3;
        const dx = Math.cos(a), dy = Math.sin(a);
        k.beginPath();
        k.moveTo(-dx * 0.78, -dy * 0.78);
        k.lineTo(dx * 0.78, dy * 0.78);
        k.stroke();
      }
    });
    c.beginPath(); c.arc(0, 0, 0.16, 0, 7); c.fill();
    iconCut(c, k => { k.beginPath(); k.arc(0, 0, 0.07, 0, 7); k.fill(); });
  },

  /* 鲜血 DK：盾牌轮廓里包着一滴血 */
  bdk(c) {
    iconStroke(c, 0.13, k => {
      k.beginPath();
      k.moveTo(0, -0.82);
      k.lineTo(0.68, -0.55);
      k.lineTo(0.68, 0.12);
      k.quadraticCurveTo(0.68, 0.62, 0, 0.86);
      k.quadraticCurveTo(-0.68, 0.62, -0.68, 0.12);
      k.lineTo(-0.68, -0.55);
      k.closePath();
      k.stroke();
    });
    c.beginPath();
    c.moveTo(0, -0.52);
    c.bezierCurveTo(0.34, -0.12, 0.40, 0.14, 0.40, 0.28);
    c.arc(0, 0.28, 0.40, 0, Math.PI, true);
    c.bezierCurveTo(-0.40, 0.14, -0.34, -0.12, 0, -0.52);
    c.closePath(); c.fill();
  },

  /* 唤魔师：三道龙爪痕 */
  evoker(c) {
    const slash = (cx, top) => {
      c.beginPath();
      c.moveTo(cx - 0.07, top);
      c.quadraticCurveTo(cx - 0.02, 0.1, cx + 0.06, 0.68);
      c.lineTo(cx + 0.19, 0.66);
      c.quadraticCurveTo(cx + 0.11, 0.08, cx + 0.08, top);
      c.closePath(); c.fill();
    };
    slash(-0.42, -0.66);
    slash(-0.02, -0.74);
    slash(0.38, -0.6);
  },

  /* 新 8 专精：颜色沿用职业，图形上做最小区分（避免结算表全是剑图标） */
  firemage(c) {
    c.beginPath(); c.moveTo(0, -0.72); c.bezierCurveTo(0.42, -0.2, 0.36, 0.5, 0, 0.68);
    c.bezierCurveTo(-0.36, 0.5, -0.42, -0.2, 0, -0.72); c.fill();
  },
  frostmage(c) {
    for (let i = 0; i < 6; i++) {
      c.save(); c.rotate(i * Math.PI / 3);
      c.fillRect(-0.07, -0.7, 0.14, 0.62); c.restore();
    }
  },
  affwarlock(c) {
    CLS_GLYPH.warlock(c);
    c.beginPath(); c.arc(0, 0.55, 0.12, 0, 7); c.fill();
  },
  deswarlock(c) {
    for (let i = 0; i < 5; i++) {
      c.save(); c.rotate(i * Math.PI * 2 / 5);
      c.beginPath(); c.moveTo(0, -0.72); c.lineTo(0.16, -0.12); c.lineTo(0, 0.18); c.lineTo(-0.16, -0.12); c.closePath(); c.fill();
      c.restore();
    }
  },
  havoc(c) {
    CLS_GLYPH.dh(c);
    c.beginPath(); c.arc(0, 0, 0.20, 0, 7); c.stroke();
  },
  vengeance(c) {
    c.beginPath(); c.moveTo(0, -0.7); c.lineTo(0.52, -0.45); c.lineTo(0.42, 0.32);
    c.lineTo(0, 0.72); c.lineTo(-0.42, 0.32); c.lineTo(-0.52, -0.45); c.closePath(); c.stroke();
  },
  devastation(c) {
    CLS_GLYPH.evoker(c);
    c.beginPath(); c.arc(0, -0.36, 0.16, 0, 7); c.fill();
  },
  preservation(c) {
    CLS_GLYPH.evoker(c);
    c.beginPath(); c.ellipse(0, 0.42, 0.18, 0.32, 0.7, 0, 7); c.fill();
  },
};

/* 圆盘底色深浅不同：浅色盘用深墨，深色盘用白墨 */
function iconInk(hex) {
  const h = (hex || '#888888').replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) || 0;
  const g = parseInt(h.slice(2, 4), 16) || 0;
  const b = parseInt(h.slice(4, 6), 16) || 0;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? 'rgba(14,16,12,.88)' : 'rgba(255,255,255,.95)';
}

/* 生成（并缓存）某个职业的图标画布；PX 是源分辨率，显示时缩放 */
function classIcon(key, color, PX) {
  const px = PX || 88;
  const cid = key + '|' + px + '|' + (color || '');
  if (classIcon.cache[cid]) return classIcon.cache[cid];
  const cv = document.createElement('canvas');
  cv.width = px; cv.height = px;
  const c = cv.getContext('2d');
  const s = px / 2;
  c.translate(s, s);
  c.scale(s, s);
  c.fillStyle = iconInk(color);
  c.strokeStyle = iconInk(color);
  (CLS_GLYPH[key] || CLS_GLYPH.warrior)(c);
  classIcon.cache[cid] = cv;
  return cv;
}
classIcon.cache = {};
