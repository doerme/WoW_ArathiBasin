# 《铁血旌旗》音频制作与验证

游戏直接读取本目录的 MP3，不需要安装音频工具或连接外网。页面在首次点击、触摸或按键后启动 Web Audio。

| 文件 | 内容 | 时长 |
| --- | --- | --- |
| prep.mp3、fight.mp3、final.mp3 | 备战、交战、决胜的同主题变奏 | 各 76.8 秒 |
| win.mp3、loss.mp3、draw.mp3 | 胜利、失败、平局尾声 | 各 7.2 秒 |
| charge.mp3、capture.mp3 | 开门和我方占领的短号角，走提示音量 | 各 2.4 秒 |

[总谱和渲染脚本](../tools/render-score.py)含旋律、和声、打击乐节奏、采样映射、混音和空间混响。D 小调，4/4 拍，每分钟 100 拍。三个变奏共用 32 小节结构，循环尾音叠回起点。播放时从下一小节的同一位置切入，在两拍内交叉淡化。修改曲式或速度时需同步更新 [播放模块](../js/battle-music.js) 中的拍长和循环长度。

[其余音效](../js/battle-sounds.js)采用波形和滤波噪声合成，首次使用后缓存。噪声使用独立种子，不消耗模拟器的随机数。音乐、交互提示和战斗音量分开控制，默认分别为 45%、70%、55%。本地偏好使用 `battleground_audio_v2`，旧版 `battleground_music_v1=off` 只关闭音乐。

## 从采样重新渲染

乐器录音来自 [Versilian Studios VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/)，录音者为 Sam Gossner 和 Simon Dalzell，采用 [CC0](https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE) 授权。仓库只附乐谱、渲染程序与混音成品。

1. 将官方 [50 个采样包](https://s3.amazonaws.com/VersilianStudios/50OrchestralSamples.rar) 解压到仓库外的一个目录。
2. 从上游固定版本补充下列四个 WAV 文件，和采样包中的 WAV 平铺在同一目录。
   - [圆号 C3 v2](https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/Brass/F%20Horn/sus/MOHorn_sus_C3_v2_1.wav)
   - [圆号 C3 v3](https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/Brass/F%20Horn/sus/MOHorn_sus_C3_v3_1.wav)
   - [小提琴组 A3](https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/Strings/Violin%20Section/susVib/VlnEns_susVib_A3_v2.wav)
   - [小提琴组 D3](https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/Strings/Violin%20Section/susVib/VlnEns_susVib_D3_v1.wav)
3. 在项目根目录运行 `uv run tools/render-score.py "采样目录"`，将覆盖本目录的八个 MP3。输出为 32 kHz 立体声、128 kbps。

## 验证

- 运行 `node --test tests/battle-audio.test.mjs` 检查音频行为，运行 `node --test` 检查完整回归。
- 用 `node serve.js` 启动并打开游戏。分别测试手动开战和倒计时开战。听取提示号角、下一小节变奏、任一方达到 1600 资源或剩余 40 秒时的决胜变奏。结算后尾声只响一次。
- 在「更多 → 声音」中单独关闭每一路，调节滑杆、全部静音、刷新后检查偏好。切换后台、暂停、倍速和重开时确认无叠播。
- 试用队伍旗与职业旗、文字指令、取消和无效拖放。跟随单位时听施法与受击，切回全图后确认只剩音乐与提示。
