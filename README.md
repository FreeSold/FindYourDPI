# 角度实验室

固定游戏和游戏内灵敏度，通过手动切换鼠标 DPI、记录训练表现，预测适合尝试的 DPI。

## 使用

Windows 多屏训练请双击 [启动训练.cmd](启动训练.cmd)，也可以直接打开 [windows/AngleLab.exe](windows/AngleLab.exe)。右上角显示「Windows 原始输入」即进入系统锁定模式。需要 64 位 Windows 10 或 11 及 Microsoft Edge WebView2 运行时。

直接打开 [index.html](index.html) 会进入浏览器模式，锁定由浏览器管理。两个模式各自保存训练记录。

1. 打开鼠标驱动或品牌配置网页中的 DPI 设置页，保持打开。
2. 在训练向导中填写驱动显示的实际 DPI。
3. 选择预测精度，决定下一轮建议调整的幅度。例如 800 DPI、精度 100 DPI，可以比较 700 和 900 DPI。
4. 确认游戏和游戏内灵敏度，点击开始训练。

## 训练和汇总

每轮结束自动弹出成绩汇总。数据不足时推荐试测档位，优先向上试一档。两个档位各累计命中至少 3 个目标后，另列本组预测值。选择「准备下一轮」可返回 DPI 输入框，手动修改驱动后再填写。

### 训练操作
1. 点击「自由练习」体验连续转身。顶部水平转角从起始朝向累计，右转为正，左转为负，可以超过 360°。
3. 点击「开始本轮训练」，移动鼠标让中心准星对准目标并点击。靶位相对上一靶独立选择转向，可以连续出现在同一侧。
4. 每轮最多 30 秒或命中 12 个目标。按 Esc 可退出并重试本轮。
5. 查看命中率、速度和各档位得分。自行决定提高、降低或保持 DPI，在驱动中手动设置，并填写下一轮实际 DPI。建议同一档位重复几轮。
6. 至少两个档位各命中 3 个目标后，页面显示初步预测。可以继续补充数据，也可以选择「结束并保存本组」。

自由练习和正式训练都等待指针锁定后才开始。按 Esc、切换窗口或最小化会退出本轮并释放鼠标。按住空格可暂停视角和计时，松开继续。

首轮完成后，游戏和灵敏度会锁定到本组结束。每轮结束后保存当前组。Windows 版数据位于用户的 %LOCALAPPDATA%\AngleLab\WebView2 目录中。

## 预测方法

每档得分为每秒命中数乘以命中率。每档数据按所有轮次的总命中数、总点击数和总用时汇总。两档可用时，先采用得分较高的实测档位。若最高分位于三个或更多可用档位的内部，页面会尝试根据相邻档位在对数 DPI 上拟合局部曲线，并按所选步长给出估计值。拟合不适用时保留最高分实测档位。

成绩接近或最高分处于已测范围边界时，页面会提示继续收集数据。预测用于选择下一次尝试的档位，建议在实际游戏中复测。

## 鼠标输入

Windows 版在训练窗口处于前台时通过 ClipCursor 把光标约束在准星处的一个屏幕像素内，通过 WM_INPUT 读取鼠标相对位移和左键，支持连续转身。程序定期检查窗口焦点、实际光标位置和锁定范围，页面失去响应超过两秒时释放鼠标。需要能提供相对位移的鼠标。

直接打开 index.html 时使用标准 Pointer Lock。Windows 版 Chromium 在原始输入模式下会跳过光标回中逻辑，标准模式可减少光标移到屏幕边缘的情况。网页无法限制其他程序的置顶浮窗。系统鼠标速度和加速可能影响手感，同组训练请保持系统设置一致。旧版浏览器原始输入组会转入历史记录。

转身距离按 DPI、游戏灵敏度和水平旋转系数估算。预设使用常规默认系数，自定义游戏可填写自己的系数。

## Windows 版构建

项目包含编译好的启动器。改动 C# 代码后运行 windows\build.cmd 重新编译。页面直接加载项目根目录的 HTML、CSS 和 JS。Windows 目录内的 WebView2 DLL 来自 [Microsoft.Web.WebView2 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40)，许可和声明见同目录 LICENSE.txt、NOTICE.txt。

## 网页多屏验证

在 Windows 上先运行 tests\build-browser-check.cmd，再用 Node.js 运行 node tests/smoke.cjs --desktop-lock。测试会短暂激活单独的 Chrome 窗口、模拟移动和按住左键拖动，检查系统光标是否越过显示器、右侧测试浮窗是否收到点击，以及练习和训练是否保留焦点。测试期间请让鼠标保持静止。

## 待办清单

下次开发先体验 FindMyDPI 和 SensCurve，重点记录它们如何选择下一轮档位、判断何时结束测试，以及向玩家解释推荐结果。设计时保留本项目的核心流程，固定游戏和游戏内灵敏度，由玩家手动切换硬件 DPI。

### 优先体验的网页工具

- [ ] [FindMyDPI](https://findmydpi.com/en/) — 完成一次短测，记录热身、档位比较和结果汇总流程，参考它的单页 PDF 报告。
- [ ] [SensCurve](https://senscurve.com/) — 研究盲测、重复训练和误差范围。考虑到玩家需要手动切换 DPI，评估能否在一组训练结束前隐藏成绩排名，减少上一轮结果对判断的影响。
- [ ] [PSA Method](https://www.psamethod.com/aim-trainer/) — 体验高低两档对比，研究如何结合训练成绩和玩家手感逐步缩小 DPI 搜索范围。

### 其他参考工具

- [ ] [3D Aim Trainer](https://www.3daimtrainer.com/) — 对比甩枪、跟枪、微调和目标切换任务，选出适合比较不同 DPI 的训练模式。
- [ ] [Mouse Sensitivity](https://www.mouse-sensitivity.com/) — 用相同游戏参数核对转身距离换算，检查不同游戏的默认旋转系数。
- [ ] [Keychron Launcher](https://launcher.keychron.com/) — 参考硬件 DPI 档位和步长的设置界面，评估如何引导不同品牌的用户找到自己的驱动设置页。

### 项目改进

- [ ] **分析瞄准偏差**。记录每个目标首次甩枪的落点，统计越过目标和未到达目标的比例，给玩家判断 DPI 增减方向提供依据。
- [ ] **改进下一轮推荐**。综合命中率、速度和玩家手感选择下一档。找到高分区间后逐步减小调整幅度，遵守鼠标支持的最小步长。
- [ ] **评估稳定性和预测可信度**。比较同一 DPI 多轮成绩的波动。若档位间分差小于复测波动，提示复测并显示候选范围。
- [ ] **完善训练报告**。绘制 DPI 与得分的关系曲线，分别标注实测最高分和预测值，支持导出逐轮记录及 PDF 汇总。

## 参考

- [MDN Pointer Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_Lock_API)
- [Chromium 的光标回中逻辑](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/renderer_host/render_widget_host_view_event_handler.cc#1010)
- [Microsoft ClipCursor](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-clipcursor)
- [Microsoft RAWMOUSE](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-rawmouse)
- [SteamDB 灵敏度换算器](https://steamdb.com/tools/sens-converter)
