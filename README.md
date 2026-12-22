<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/draw-together/main/icons/icon.png" width="112" height="112" alt="一起画画 图标"></p>

<h1 align="center">一起画画 · dsh-drawing</h1>

**升级至 0.4.0 前，请先保存未完成的作品。** 需要 DeepSeek Harness 0.3.0-rc.4 或更高版本。旧版内部草稿和撤销记录不会迁移，已保存的 SVG 文件可继续打开。 画布预览需要宿主能找到 Chrome、Edge 或 Chromium。

<p align="center"><strong>用一句话开画，也可以直接接手修改。</strong><br>Draw Together</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 插件简介

独立绘画工作区。描述想画的内容，或要求打开画布，再由 AI 或你自己继续修改。人和 AI 操作同一份可编辑、可撤销、可保存的作品。

最小闭环只有一句话：**同一份作品，人和 AI 能轮流动手；每次动手都看得到结果、接得上下一轮、退得回上一步、最后存得住。**

## 安装

在 DeepSeek Harness Web profile 中运行：

    dsh plugin --profile web add github:ChosenEcho/draw-together

也可把仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 与 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装，并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 dsh plugin --profile web remove dsh-drawing，不会删除工作区作品。

## 对话示例

- “打开画布，画一棵树和一间小屋。”
- “把这棵树放大，位置保持不变。”
- “把圆改成西瓜，然后让我接着调整。”

升级后请完整重启 Harness。通信中断时只做有限重试，持续断线仍可能超时。

## 主要能力

- 从 Harness 侧栏或对话新建、打开绘画工作区；打开、平移、缩放画布只改变查看方式，不替换或改写作品，也不会使正在进行的 AI 任务失效。画布支持快捷键、普通滚轮平移，以及保持指针位置不变的 Ctrl/⌘+滚轮或触控板捏合缩放。
- 在同一画布上创建和编辑图形，可一次提交多项绘图操作；AI 修改后，用户可以直接接手继续画或撤销。
- AI 每轮读取当前画布再动手；用户亲手改过之后，下一次委托基于最新状态继续。画布已变化或操作失败时拒绝旧请求，不覆盖新内容。
- 对话和界面共用撤销历史；撤销后产生新修改会清除重做记录。
- 观察默认返回画布预览、尺寸、内容版本和图形摘要。用 `ids` 或 `full=true` 按需读取完整几何，`full=false` 显式请求摘要；结果超出预算时自动分页，可用 `offset` 继续读取。
- `standard` 预设提供只绑定 `drawing_canvas` 的 `drawing_run_code`，`ptc` 预设沿用 DSH 原生 `run_code`。代码执行只能通过绑定的画布工具观察和编辑作品。
- AI 观察期间可以继续浏览或手绘。画布变化后，旧提交会被拒绝并按最新内容继续原委托。
- 用户点击停止后立即接手，已完成的 AI 修改保留，迟到提交不再生效。关闭侧栏或画布标签页不会停止任务，后续绘画提交不会自动展开画布；显式 `state`、`open` 或 `new` 才展示画布。
- 同一 DSH 对话轮次的 AI 修改合为一个撤销步骤，用户手绘按笔记录，双方共用按时间顺序的撤销与重做历史。
- 支持透明度、线性/径向渐变、SVG 保存重开与本地草稿。手绘停笔约 700 毫秒后或 AI 绘画结束后自动保存；保存冲突时保留本地修改并提示另存，不覆盖最新文件。


开发设计见[产品需求](docs/PRD.md)、[架构](docs/architecture.md)、[界面](docs/ui-design.md)和[测试与验收](docs/testing.md)。第五阶段结果见[验收记录](docs/acceptance-phase5.md)。

## 兼容性与限制

本版只恢复本版保存的会话和本地输入。原有工作区 SVG 文件可正常打开和编辑。多窗口中断时，可通过「找回草稿」逐份核对未确认的输入。

面向 Harness Web profile，Node.js 24+。离线测试和构建不代表真实模型审美质量或所有宿主交互均已验证。

运行环境要求见 [package.json](package.json) 的 `engines`。桌面端兼容性需单独验证。

## 开发与复验

在插件仓库运行 `npm test`。修改客户端后执行 `npm ci` 和 `npm run build`，同步提交 `bundle.js`。手动复验时，画一个圆，要求 AI 原地改成西瓜，再手绘一笔、逐步撤销并重开，检查各部分是否同步以及原稿能否恢复。

第二阶段宿主场景覆盖 `standard` 的 `drawing_run_code`、`ptc` 的原生 `run_code`、按 ID 局部修改、无关对象保留和非法批次的原子失败。工程回归和真实模型验收按[本仓测试规范](docs/testing.md)分别执行和记录。

第三阶段的精确交错由 `state-turn.test.mjs` 和 `phase3-turn.test.mjs` 用可控请求复现；隔离宿主场景覆盖真实 DSH 轮次下的两种代码预设和隐藏后的后续提交。顺序 L3 无法可靠产生部分异步注入时序；真实模型 DR-03 和 DR-04 的受控结果见验收记录，未覆盖的 L3 场景保持 `UNVERIFIED`。

第四阶段由 `state.test.mjs`、`ui-controls.test.mjs`、`wheel.test.mjs` 和 `phase4-host.test.mjs` 覆盖保存冲突、草稿恢复、工具属性、快捷键、指针锚定缩放、作品搜索、最近作品和 AI 新建。`drawing-P04-workspace`、`drawing-P04-interactions`、`drawing-P04-save-conflict` 和 `drawing-P04-export` 在隔离宿主中验证自动保存后重开、视图保持、快捷键与滚轮缩放、冲突另存和 SVG/PNG 导出；导出内容与尺寸另由本仓回归核对。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤与脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。
