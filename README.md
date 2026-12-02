# 战场模拟

纯前端战场模拟器。通过顶部战场选择切换开旗与夺旗玩法，无需构建工具或后端。

## ✨ 功能

- **阿拉希盆地**：15 对 15，据点控制与资源竞速
- **峡谷夺旗**：10 对 10，三层总部、隧道、高地坡道及侧翼复活台。己旗归位时可交敌旗，先得 3 分获胜，限时 5 分钟
- **单位系统**：职业配置、性格与指令、评级与加成，按阵容模式生成对手
- **对局设置**：各战场分别保存阵容和战次，支持重开、公平模式、暂停及倍速
- **纯静态实现**：原生 HTML / CSS / JavaScript + three.js，无需构建工具或后端，克隆后起个静态服务即玩

在峡谷夺旗中，可点选任一总部，再切换楼层观察旗厅、回廊与瞭望台。头顶的小旗仅标出正在持有敌旗的角色，复活台的灵魂医者会在队友实际复活时展翼。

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
| `data.js` | 职业 / 阵容 / 文案数据 |
| `icons.js` | 图标绘制 |
| `js/render3d.js` | 共用 Three.js 渲染器、单位和特效 |
| `js/arathi-mode.js` / `js/canyon-mode.js` | 两种战场的界面与场景入口，峡谷按需加载 |
| `js/unit-figures.js` / `js/unit-forms.js` | 低多边形单位模型与德鲁伊形态 |
| `serve.js` / `serve.ps1` / `start.bat` / `start.sh` | 本地静态服务器（Node 与 PowerShell 兜底）与一键启动脚本 |
| `js/combat-fx.js` | 命中 / 范围 / 治疗按学派挑 pixelfx 特效 |
| `class-icons.png` / `crate-types.png` | 素材资源 |

## 📄 License

仅供学习与娱乐使用。魔兽世界相关名称与素材版权归暴雪娱乐所有。
