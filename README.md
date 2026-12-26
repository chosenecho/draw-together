<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/draw-together/main/icons/icon.png" width="112" height="112" alt="一起画画 图标"></p>

<h1 align="center">一起画画 · Draw Together</h1>

<p align="center"><strong>你画几笔，AI 接着画。</strong></p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

一起画画是 DeepSeek Harness 的绘画插件。你和 AI 在同一张画布上轮流画。可以先说出想画的场景，也可以先画个草图，再让 AI 补上细节。画好后，你还能拿起画笔继续改。

## 试着画一幅乡间小景

1. **画条小路。** 在侧栏打开画布，随手画一条弯线，告诉 AI「这是条小路，沿路种三棵树」。小路会留在画中。
2. **加道篱笆。** 在路边画一条短线，说「在我画线的地方加一道木篱笆」。这次短线只用来标位置，画好篱笆后就会消失。
3. **改一处细节。** 说「只把最左边那棵树的树冠改成橙色」。你也可以自己在树下添几朵花。

AI 会根据画面和你的描述判断笔迹的用途。想留下某条参考线时，可以直接说「保留这条线」。

## 修改、撤销和保存

- **接手绘画。** 用画笔、橡皮擦、形状或文字工具修改作品。AI 正在画时，点击「停止」就能接手，已经画好的部分会保留。
- **撤销和重做。** 手绘一笔算一步，AI 同一轮的修改合为一步。画完篱笆后点「撤销」能找回短线，点「重做」能恢复同一道篱笆。撤销后画了新内容，就不能再重做之前的修改。
- **保存和分享。** 作品默认自动保存到工作区的 `drawings/` 目录。打开 SVG 可以接着编辑，导出 PNG 可以直接分享。遇到保存冲突时，用「另存为」保留两个版本。

## 安装与升级

当前源码支持 DeepSeek Harness `0.3.0-rc.1` 至 `0.3.0-rc.5`，需要 Node.js 24 或更高版本。画布预览需要 Chrome、Edge 或 Chromium。

在桌面端的插件页中，通过[一起试试插件索引](https://chosenecho.github.io/dsh-plugin-index/index.json)找到「一起画画」。安装或升级后完整重启 Harness。

使用 Web 版时，可以运行以下命令安装插件。

    dsh plugin --profile web add github:ChosenEcho/draw-together

**旧版升级**　包名从 `dsh-drawing` 改为 `dsh-drawing-together`。先保存画布。保留原工作区的绘图文件和本地绘画数据。从 0.5.0 起，请备份当前 Harness 配置，先停用并移除旧包，再在同一环境安装新包，按原启用状态恢复并完整重启。不要同时启用两包。若安装失败，移除新包并从备份恢复旧版。

从 0.4.0 之前的版本升级时，旧版内部草稿和撤销记录不会迁移。请先保存作品，升级后可以重新打开 SVG。多窗口中断时，可通过「找回草稿」逐份核对未确认的输入。

## 开发文档

[文档导航与历史清单](docs/README.md) · [开发约定](AGENTS.md)

日常运行受影响的 L0–L2 用例。提交、合并和正式发布前在本仓运行 `npm run regression`。参见[依赖与基线对比](docs/testing.md)和[需求覆盖清单](docs/coverage.md)。

[产品需求](docs/PRD.md) · [架构设计](docs/architecture.md) · [界面交互](docs/ui-design.md) · [测试与验收](docs/testing.md)

## 开发与复验

单跑 Node 用例时，先执行 `npm ci --ignore-scripts`，再运行 `npm test`。修改构建输入后执行 `npm run build`，同步更新受影响的 `bundle.js`、`service.mjs` 和 `observe.js`。

如选做真实模型复验，画一个圆，要求 AI 原地改成西瓜，再手绘一笔、逐步撤销并重开，检查各部分是否同步以及原稿能否恢复。

### 0.3.5 阶段回顾

以下为当时的测试安排和结果。当前覆盖见[产品回归覆盖](docs/coverage.md)。

第二阶段宿主场景覆盖 `standard` 的 `drawing_run_code`、`ptc` 的原生 `run_code`、按 ID 局部修改、无关对象保留和非法批次的原子失败。工程回归只要求 L0–L2，可选宿主和模型检查见[本仓测试规范](docs/testing.md)。

第三阶段的精确交错由 `state-turn.test.mjs` 和 `phase3-turn.test.mjs` 用可控请求复现；隔离宿主场景覆盖真实 DSH 轮次下的两种代码预设和隐藏后的后续提交。顺序 L3 无法可靠产生部分异步注入时序；真实模型 DR-03 和 DR-04 的受控结果见[第五阶段验收记录](docs/acceptance-phase5.md)，未覆盖的 L3 场景保持 `UNVERIFIED`。

第四阶段由 `state.test.mjs`、`ui-controls.test.mjs`、`wheel.test.mjs` 和 `phase4-host.test.mjs` 覆盖保存冲突、草稿恢复、工具属性、快捷键、指针锚定缩放、作品搜索、最近作品和 AI 新建。`drawing-P04-workspace`、`drawing-P04-interactions`、`drawing-P04-save-conflict` 和 `drawing-P04-export` 在隔离宿主中验证自动保存后重开、视图保持、快捷键与滚轮缩放、冲突另存和 SVG/PNG 导出；导出内容与尺寸另由本仓回归核对。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤与脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。
