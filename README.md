<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/draw-together/main/icons/icon.png" width="112" height="112" alt="一起画画 图标"></p>

<h1 align="center">一起画画 · dsh-drawing</h1>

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

- 从 Harness 侧栏或对话打开绘画工作区；打开、平移、缩放画布只改变查看方式，不替换或改写作品，也不会使正在进行的 AI 任务失效。画布上的普通滚轮只平移画布，Ctrl/⌘+滚轮缩放，不带动宿主页面滚动。
- 在同一画布上创建和编辑图形，可一次提交多项绘图操作；AI 修改后，用户可以直接接手继续画、移动、删除或撤销。
- AI 每轮读取当前画布再动手；用户亲手改过之后，下一次委托基于最新状态继续。画布已变化或操作失败时停止本轮，旧请求不会覆盖新内容。
- AI 可用受限绘画程序批量生成基础图形、重复图案和确定性随机细节。程序只是生成方式，用户无需看到代码。
- 一次 AI 任务可作为一步撤销；运行中只显示进度/状态和“停止”，停止后已完成部分保留，停止、完成或失败后归还编辑权。
- 观察返回画布预览和完整对象数据；小中型画布在预算内默认一次返回全部完整可编辑对象（候选预算为 1000 个对象、单次对象列表序列化 128 KiB），超出自动分页，可用 `offset` 继续读取；`full=false` 可显式取精简摘要。
- 支持透明度、线性/径向渐变、SVG 保存重开与本地草稿；保存冲突时保留本地草稿并提示，不覆盖最新文件。

程序绘画只接受 drawing_canvas 的 script JSON 指令，不执行任意 JavaScript。支持基础图形、repeat 和 { "random": [最小值, 最大值] } 数值。生成上限为 5000 个对象，并受输入大小、路径/文字/色标累计量和计算预算约束。

产品行为基线见 [docs/product-design.md](docs/product-design.md)。

最小闭环的开发安排见 [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)，当前差距见 [docs/repair-plan.md](docs/repair-plan.md)。

## 兼容性与限制

面向 Harness Web profile，Node.js 24+。离线测试和构建不代表真实模型审美质量或所有宿主交互均已验证。

运行环境要求见 [package.json](package.json) 的 `engines`。桌面端兼容性需单独验证。

当前工作树已把运行中控制收口为“进度 + 停止”并启用全量优先读取，改动尚待提交发布；已发布的 0.3.5 仍保留旧分页和旧暂停/倍速/跳过控件。观察预算阈值尚待真实模型实测校准。真实模型 L4 经四轮授权共 8 次试跑仍未完整通过：最好一次完成“画蓝圆并保存 → 追加红方块并保存 → 撤销方块并保存”前三步，最后“收起画布”因测试预算未完成；期间已据失败补全工具对象字段说明并修正旧评估的大小写误判。逐笔动画、具名分组、手动画布渐变/透明度编辑和完整回放不属于当前产品目标。

## 开发与复验

在插件仓库运行 `npm test`。修改客户端后执行 `npm ci` 和 `npm run build`，同步提交 `bundle.js`。手动复验时，画一个圆，要求 AI 原地改成西瓜，再拖动、撤销并重开，检查各部分是否同步以及原稿能否恢复。

按[统一测试约定](https://github.com/ChosenEcho/try-together/blob/main/docs/testing.md)准备环境后，在同级 `try-together` 仓库运行 `python -B testkit/tt.py test drawing --level L2-L3`，复验[宿主场景](tests/scenarios/)。L3 使用剧本模型；真实模型验收（L4）须另行授权与记录。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤与脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。

AI 绘画期间可以平移和缩放画布。停止或收起面板会保留已画完的部分，重新打开后可一次撤销。连接超时后请先核对画布，再决定是否重新绘制。
