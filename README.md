# 阿拉希 · 十五人对十五人

一个纯前端的魔兽世界阿拉希盆地战场模拟器 —— 15 v 15 开旗战，无需任何构建工具或后端，克隆即玩。

## ✨ 功能

- **15 v 15 战场模拟**：联盟 vs 部落，实时演算资源增长与开旗推进
- **单位系统**：职业配置、性格与指令、评级与加成，按阵容模式生成对手
- **可重开对局**：一键重开、公平模式开关、阵容调整后应用并重开
- **纯静态实现**：原生 HTML / CSS / JavaScript + three.js，无需构建工具或后端，克隆后起个静态服务即玩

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
| `sim.js` | 战场模拟核心算法 |
| `data.js` | 职业 / 阵容 / 文案数据 |
| `icons.js` | 图标绘制 |
| `js/render3d.js` | three.js 3D 渲染层（单位、地形、宠物、特效） |
| `js/unit-figures.js` / `js/unit-forms.js` | 低多边形单位模型与德鲁伊形态 |
| `serve.js` / `serve.ps1` / `start.bat` / `start.sh` | 本地静态服务器（Node 与 PowerShell 兜底）与一键启动脚本 |
| `js/combat-fx.js` | 命中 / 范围 / 治疗按学派挑 pixelfx 特效 |
| `js/pixelfx-spec-fx.js` | 专精招牌技能 → 专属特效对照表（107 条） |
| `fx-preview.html` | 特效预览页：把所有招牌特效排成网格，肉眼验收用 |
| `class-icons.png` / `crate-types.png` | 素材资源 |

## 📄 License

仅供学习与娱乐使用。魔兽世界相关名称与素材版权归暴雪娱乐所有。
