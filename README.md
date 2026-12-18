<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/draw-together/main/icons/icon.png" width="112" height="112" alt="一起画画 图标"></p>

<h1 align="center">一起画画 · dsh-drawing</h1>

<p align="center"><strong>用一句话开画，也可以直接接手修改。</strong><br>Draw Together</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 插件简介

独立绘画工作区。描述想画的内容，或要求打开画布，再由 AI 或你自己继续修改。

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

- 从 Harness 侧栏或对话打开绘画工作区。
- 在画布上创建和编辑图形，可一次提交多项绘图操作。画布已变化或操作失败时停止本轮。
- AI 可用受限绘画程序批量生成基础图形、重复图案和确定性随机细节，并逐步呈现绘制过程。
- 支持透明度、线性/径向渐变、暂停、变速、跳过和停止；AI 绘画可作为一次操作撤销。
- 复杂画布观察结果分页返回，超出部分可继续读取。
- AI 修改后可直接接手继续编辑。

程序绘画只接受 drawing_canvas 的 script JSON 指令，不执行任意 JavaScript。支持基础图形、repeat 和 { "random": [最小值, 最大值] } 数值。生成上限为 5000 个对象。

产品交互与行为基线见 [docs/product-design.md](docs/product-design.md)。
发现差距后的实现安排见 [docs/repair-plan.md](docs/repair-plan.md)。

## 兼容性与限制

面向 Harness Web profile，Node.js 24+。离线测试和构建不代表真实模型审美质量或所有宿主交互均已验证。

运行环境要求见 [package.json](package.json) 的 `engines`。桌面端兼容性需单独验证。

## 开发与复验

在插件仓库运行 `npm test`。修改客户端后执行 `npm ci` 和 `npm run build`，同步提交 `bundle.js`。手动复验时，画一个圆，要求 AI 原地改成西瓜，再拖动、撤销并重开，检查各部分是否同步以及原稿能否恢复。

按[统一测试约定](https://github.com/ChosenEcho/try-together/blob/main/docs/testing.md)准备环境后，在同级 `try-together` 仓库运行 `python -B testkit/tt.py test drawing --level L2-L3`，复验[宿主场景](tests/scenarios/)。L3 使用剧本模型。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。

AI 绘画期间可以平移和缩放画布。停止或收起面板会保留已画完的部分，重新打开后可一次撤销。跳过会完成本次已校验的剩余图形。连接超时后请先核对画布，再决定是否重新绘制。
