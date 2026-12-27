<p align="center"><img src="icons/icon.png" width="88" alt="一起画画图标"></p>

# 一起画画 · Draw Together

你先画几笔，让 AI 在同一张画布上补出细节，再接手修改。

[一起试试](https://github.com/ChosenEcho/try-together) · [安装指南](https://github.com/ChosenEcho/try-together/blob/main/document/install.md) · [数据与隐私](https://github.com/ChosenEcho/try-together/blob/main/document/privacy.md) · [常见问题](#常见问题) · [反馈问题](https://github.com/ChosenEcho/try-together/issues/new/choose)

<a id="试着画一幅乡间小景"></a>

## 先试一次

1. 在 DeepSeek Harness 中打开工作区，进入一个会话，点右侧「绘画」。用画笔画一条弯线。
2. 在同一会话里说「保留这条弯线当小路，沿路画三棵树」。画完后，看看小路是否还在，树的位置是否合适。
3. 在路边画一条短线，说「短线只标位置，请把它换成木篱笆」。如果 AI 已把短线换成篱笆，点一次「撤销」就能找回短线，点「重做」再看篱笆。

[周末读书会实机示例](https://github.com/ChosenEcho/try-together/blob/main/document/showcase/README.md#一起画画) · [下载 21 秒演示](https://raw.githubusercontent.com/ChosenEcho/try-together/main/document/showcase/draw.mp4)　示例使用脚本模型。

[![一起画画 · 拖动文本框调整大小](https://raw.githubusercontent.com/ChosenEcho/try-together/main/document/showcase/draw-size.png)](https://github.com/ChosenEcho/try-together/blob/main/document/showcase/README.md#一起画画)

## 安装与升级

正式版参考 · [复制安装源地址](https://chosenecho.github.io/try-together-index/) · [让 AI 用命令行安装](https://github.com/ChosenEcho/try-together/blob/main/document/install-ai.md)

一起画画 `0.5.1` 适用于 DeepSeek Harness Desktop 和 Web，此分支仅适配 Harness `0.4.0-alpha.2`，需要 Node.js 24 或更高版本。生成画布预览需要宿主环境可用的 Chrome、Edge 或 Chromium。

本分支保留了原包名和产品版本。请从 `alpha` 工作树执行 `npm ci --ignore-scripts`、`npm run build` 和 `npm pack`，使用本次生成的安装包。已发布的同版本标签和索引包不包含本分支改动。

在隔离的 Harness 环境中，Web 端执行 `dsh plugin --profile web add "<本次生成的 .tgz 绝对路径>"`。安装或更新前先保存作品并备份配置，安装后完整重启 Harness。会话需要唯一、可确认的本机起始目录。可在 DSH 工作区中配置多个本机目录，远程会话和多个会话根绑定暂不支持。

### 多目录作品

每个会话仍只有一张当前画布。有多个可用目录时，在「打开作品」「新建作品」和「另存为」中选择目录。普通保存和自动保存继续使用当前作品的目录。新画布默认写到所选目录的 `drawings/`。同名作品可按目录区分，另存为不会覆盖已有文件。

插件只列出当前工作区中经宿主授权并核实的目录，不申请额外权限。只读时仍可打开作品、编辑和暂存草稿。目录移除或权限失效后，原作品不会转存到其他目录。可恢复原目录与权限后保存，或明确另存为新文件。无法确认目录的旧浏览器草稿恢复后需另存为。

**从旧包 `dsh-drawing` 迁移到 0.5.1** 时，先保存作品、备份配置，保留工作区文件和本地绘画数据。停用并移除旧包，在同一配置中安装新包，恢复原启用状态并完整重启。不要同时启用两个包。若原版本早于 `0.4.0`，内部草稿和撤销记录不会迁移，请在升级前把要保留的作品保存为 SVG。

<a id="修改撤销和保存"></a>

## 使用方法

- **指给 AI 看。** 用圈、箭头或短线标出位置，说明哪些笔迹要保留，哪些用完就删。只想改一处时，可以说「只把最左边那棵树的树冠改成橙色」。
- **自己接着画。** 在底部工具栏选画笔、橡皮擦或形状。AI 正在绘制时，点「停止」可接手，已完成的修改会保留。收起侧栏或关闭页面不会停止后台绘画。
- **加文字。** 选「文本框」，单击画纸或拖出一个框，输入「村口」。拖边框移动，拖控制点调整大小，用附近的操作栏改颜色和字号。点「完成」提交，按 Esc 取消本次编辑。要再改，选「文本框」后点已有文字。
- **撤销和重做。** 手绘一笔算一步，AI 同一轮的修改合为一步。撤销后再画新内容，之前撤销的修改就不能重做了。
- **保存和分享。** 手绘停笔约 700 毫秒后或 AI 绘画结束后，插件会尝试自动保存。离开前可点「保存」并检查结果。在「更多操作」里选「打开作品」继续编辑，或导出 SVG 留作源文件、导出 PNG 分享。

## 数据与隐私

| 存放位置 | 保存的内容 |
| --- | --- |
| 当前工作区，默认在 `drawings/` | SVG 作品，包含笔迹和文字。单独打开 SVG 无法恢复原会话的撤销历史。 |
| Harness 存储域 `drawing_works_v2` | 按会话记录当前作品、工作区、未保存的修改和编辑历史，供重连或重启后恢复。 |
| 当前浏览器的 IndexedDB `dsh-drawing-input-v2` | 按页面路径和会话暂存尚未确认的输入，可能包含整幅草稿。清理站点数据前先检查「找回草稿」。 |

画布可见时，Harness 会把作品路径和版本号加入模型上下文。AI 调用画布查看工具时，Harness 会将整图或局部 PNG 预览作为附件，连同画布尺寸、版本和图形摘要返回给模型。AI 还可按需读取完整图形数据，包括文本框内容。**已生效但尚未保存的修改也可能被看到。**

收起画布后，正在进行的任务仍可查看作品。停止、撤销、删除文件或卸载插件都无法撤回已经发给模型的内容。

## 卸载与回退

1. 停止绘画，完成文本框编辑，核对待恢复的草稿。把需要的版本分别另存为 SVG，备份作品和 Harness 配置。
2. 在安装时使用的配置中停用并移除 `dsh-drawing-together`，完整重启 Harness。卸载后请单独检查工作区文件、宿主恢复记录和浏览器草稿，别依赖卸载来清除这些数据。
3. 若要回退，移除新版后恢复升级前的配置和原版插件，再完整重启。先用备份副本检查旧版能否打开作品，尤其是新版编辑过的文本框。

## 常见问题

**为什么别的软件导出的 SVG 打不开？**<br>
插件能重开自己保存的可编辑 SVG。外部文件须位于当前工作区，不超过 5 MiB，且只使用支持的元素和属性。可编辑图形包括圆、矩形、直线、路径和文字。含分组、嵌入图片或复杂变换的 SVG 可能无法打开。PNG 不能还原为可编辑图形。

**提示作品已在别处修改，怎么保留两份？**<br>
在「更多操作」中选「另存为」，换一个文件名保存当前画面。原路径保留磁盘上的版本。

**重连后少了一笔，或者出现好几份草稿，怎么办？**<br>
回到原浏览器、工作区和会话，先手动保存当前修改，再点「找回草稿」。多个窗口中断时可能各留一份，逐份核对，恢复后另存为不同文件。重启后若恢复了未保存的修改，先手动保存成功，再继续自动保存。

**如何反馈问题？**<br>
[提交问题](https://github.com/ChosenEcho/try-together/issues/new/choose)时请注明 Desktop 或 Web、Harness 和插件版本、Node.js 版本、复现步骤及实际结果。画面问题可用简单图形复现，附脱敏截图或日志。请勿上传私人作品、凭据或完整会话。

<a id="开发文档"></a>
<a id="开发与复验"></a>

## 开发与维护

[文档导航与历史清单](https://github.com/ChosenEcho/draw-together/blob/main/docs/README.md) · [开发约定](https://github.com/ChosenEcho/draw-together/blob/main/AGENTS.md) · [版本变更](https://github.com/ChosenEcho/draw-together/blob/main/CHANGELOG.md) · [产品需求](https://github.com/ChosenEcho/draw-together/blob/main/docs/PRD.md) · [架构设计](https://github.com/ChosenEcho/draw-together/blob/main/docs/architecture.md) · [界面交互](https://github.com/ChosenEcho/draw-together/blob/main/docs/ui-design.md)

先执行 `npm ci --ignore-scripts`，单跑 Node 用例用 `npm test`。修改构建输入后执行 `npm run build`，同步更新受影响的 `bundle.js`、`service.mjs` 和 `observe.js`。

日常运行受影响的 L0–L2 用例。提交、合并和正式发布前在本仓运行 `npm run regression`，按[测试与验收](https://github.com/ChosenEcho/draw-together/blob/main/docs/testing.md)和[需求覆盖清单](https://github.com/ChosenEcho/draw-together/blob/main/docs/coverage.md)核对差异与跳过项。真实宿主和真实模型复验均为可选项。

<a id="035-阶段回顾"></a>

0.3.5 阶段回顾见[第五阶段验收记录](https://github.com/ChosenEcho/draw-together/blob/main/docs/acceptance-phase5.md)。

<a id="一起试试插件矩阵"></a>

[系列插件索引](https://github.com/ChosenEcho/try-together-index) · [MIT License](LICENSE)
