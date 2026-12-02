# 战场模拟

纯前端战场模拟器。通过顶部战场选择切换据点争夺、夺旗与雪谷攻防，无需构建工具或后端。

## ✨ 功能

- **阿拉希盆地**：15 对 15，据点控制与资源竞速（[灰机 Wiki · 阿拉希盆地](https://warcraft.huijiwiki.com/wiki/%E9%98%BF%E6%8B%89%E5%B8%8C%E7%9B%86%E5%9C%B0)、[ArtStation · Arathi Basin Remaster](https://saralwons.artstation.com/projects/baDJrE)）
- **峡谷夺旗**：10 对 10，三层总部、隧道、高地坡道及侧翼复活台。己旗归位时可交敌旗，先得 3 分获胜，限时 5 分钟
- **霜狼山谷**　40 对 40 的原创雪谷攻防。沿纵深河谷推进，可经山口或绕侧路夺塔、抢前线复活点、护送矿车和回运军资。争夺军械可放飞侦察机并积累战备。击败敌方指挥官或耗尽其援军获胜，15 分钟到时比较剩余援军。[玩法参考](https://worldofwarcraft.blizzard.com/en-gb/news/23237900)
- **单位系统**：职业配置、性格与指令、评级与加成，按阵容模式生成对手
- **对局设置**：各战场分别保存阵容和战次，支持重开、公平模式、暂停及倍速
- **纯静态实现**：原生 HTML / CSS / JavaScript + three.js，无需构建工具或后端，克隆后起个静态服务即玩

在峡谷夺旗中，可点选任一总部，再切换楼层观察旗厅、回廊与瞭望台。头顶的小旗仅标出正在持有敌旗的角色，复活台的灵魂医者会在队友实际复活时展翼。

左拖旋转、右拖平移、滚轮缩放。左下角方向按钮沿地图的北、南、西、东移动，点按移动一步，长按连续平移。WASD 和键盘方向键按镜头朝向移动。点击战场目标可以跳转，点击双方部队名单中的单位可以跟随。选择「全图」返回总览。

霜狼山谷以南北两堡为端点，六座哨塔、七处复活点和两座矿场沿谷道分布。雁松营地和冻泉营地开局中立，控制方可在安全时就近复活。雪门哨塔和火石哨塔焚毁时扣除援军，四座攻坚哨塔还影响堡门与指挥官防护。鸦梁山道和霜壁栈道分别绕过中谷西侧和东侧的山坡，右侧「通道」列表可快速定位。

霜狼山谷最初以已布置地块数作为比例参考。公开统计中奥山有 17 块、阿拉希有 7 块、战歌有 8 块，统计包含山地和布景。当前版本在此基础上将南北边界从约 1777 扩至约 3615 世界单位，双堡南北间距是上一版的约 2.36 倍。[三张战场的客户端地块统计](https://wowforevertalents.com/dungeons/alterac-valley/)

## 🚀 快速开始

3D 版用了 ES module（three.js）和 importmap，**不能直接双击 `index.html`**：
浏览器的安全策略会把 `file://` 下的模块请求当作跨源请求拦掉，页面只会剩一块黑屏。

**方式一：Windows 双击 `start.bat`**（推荐）

会自动在 8123 端口起一个零依赖静态服务器并打开浏览器。
脚本会自己找可用的运行时，**机器上不装 Node.js 也能跑**：

1. Node.js —— 系统 PATH、Program Files、nvm，以及 WorkBuddy 自带的 Node；
2. Python 3（`py` 启动器或 `python`）；
3. 都没有时，退到 Windows 自带的 PowerShell 兜底服务器（`serve.ps1`）。

端口被占用时可以直接传参换端口：`start.bat 8080`。

**方式二：命令行起服务**

```bash
node serve.js            # 默认 http://127.0.0.1:8123/
node serve.js 8080       # 换端口
```

或者用 Python：

```bash
python -m http.server 8123
# 然后访问 http://127.0.0.1:8123/
```

macOS / Linux 也可以直接跑 `./start.sh`。

## 本地外观配置

点击战场顶部的「外观配置」。「技能特效」可预览、替换或关闭指定技能阶段的像素特效。「专精模型」可调整形态、比例、主体颜色和默认武器。「装备管理」可为每个专精建立多套外观，套用经典护甲或自由搭配六个护甲部位和主副手。选中经典单件后可查看物品 ID 和出处。

「恢复默认」清除当前特效阶段、专精模型或所选预设的覆盖。点击「保存配置」写入项目文件，返回或刷新战场后生效。各战场的开局队员按专精独立抽取一套外观，整局沿用，下一局重新抽取。

- `config/skill-effects.json` 按专精 ID、技能槽、阶段保存覆盖。攻击槽用 `attacks:技能名` 区分技能。值为 `null` 时关闭该阶段的像素特效。
- `config/spec-models.json` 按专精 ID 保存 `form`、`scale`、`color` 和 `equipment`。省略字段时使用内置默认值。
- `config/spec-equipment.json` 按专精 ID 保存 `[{ "id": "…", "name": "…", "slots": { "head": "…" } }]`。空槽使用专精模型的默认外观。旧配置中的单套配装会在读取时显示为「原配装」，护腕、腰带和鞋使用模型默认样式。

可以直接编辑并提交这些 JSON 文件。GitHub Pages 和 Python、PowerShell 的静态服务也会加载配置并提供试穿。通过浏览器写入文件需要在本机回环地址运行 `serve.js`。

## 🎮 在线试玩

项目通过 GitHub Pages 托管，推送后自动生效：

**https://doerme.github.io/WoW_ArathiBasin/**

## 📁 项目结构

| 文件 | 说明 |
| --- | --- |
| `index.html` | 入口页面与整体样式 |
| `app.js` | 应用主逻辑与交互控制 |
| `sim.js` | 共用对局循环与职业战斗结算 |
| `arathi.js` / `arathi-terrain.js` | 阿拉希的据点、资源、地形和 AI |
| `canyon.js` / `js/canyon-map.js` | 峡谷夺旗规则、楼层路网、地形和 AI |
| `frostpass.js` / `js/frostpass-map.js` / `js/frostpass-scene.js` | 雪谷攻防规则、路网和 3D 场景 |
| `data.js` | 职业 / 阵容 / 文案数据 |
| `icons.js` | 图标绘制 |
| `js/render3d.js` | 共用 Three.js 渲染器、单位和特效 |
| `js/*-mode.js` | 战场界面与场景入口，峡谷和雪谷按需加载 |
| `js/unit-figures.js` / `js/unit-forms.js` | 低多边形单位模型与德鲁伊形态 |
| `serve.js` / `serve.ps1` / `start.bat` / `start.sh` | 本地静态服务器（Node 与 PowerShell 兜底）与一键启动脚本 |
| `js/combat-fx.js` | 命中 / 范围 / 治疗按学派挑 pixelfx 特效 |
| `class-icons.png` / `crate-types.png` | 素材资源 |

## 📄 License

仅供学习与娱乐使用。魔兽世界相关名称与素材版权归暴雪娱乐所有。
