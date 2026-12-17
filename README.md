<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/dsh-drawing/main/icons/icon.png" width="112" height="112" alt="一起画画 图标"></p>

<h1 align="center">一起画画 · dsh-drawing</h1>

<p align="center"><strong>用一句话开画，也可以直接接手修改。</strong><br>Together Drawing</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Together With Me</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 插件简介

独立绘画工作区。描述想画的内容，或要求打开画布，再由 AI 或你自己继续修改。

## 安装

在 DeepSeek Harness Web profile 中运行：

    dsh plugin --profile web add github:ChosenEcho/dsh-drawing

也可把仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 与 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装，并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 dsh plugin --profile web remove dsh-drawing，不会删除工作区作品。

## 对话示例

- “打开画布，画一棵树和一间小屋。”
- “把这棵树放大，位置保持不变。”
- “把圆改成西瓜，然后让我接着调整。”

## 主要能力

- 从 Harness 侧栏或对话打开绘画工作区。
- 在画布上创建和编辑图形。
- AI 修改后可直接接手继续编辑。

## 兼容性与限制

面向 Harness Web profile，Node.js 24+。离线测试和构建不代表真实模型审美质量或所有宿主交互均已验证。详见 acceptance.md。

所有插件包声明 DeepSeek Harness >=0.3.0-rc.3 和 Node.js >=24。桌面端与所有 Harness 版本的兼容性不由此声明保证。

## 构建与测试

    npm test
    npm run build

验收记录说明了覆盖范围和模型验证边界。

离线测试和构建用于检查工程行为，不能单独证明所有模型、宿主版本或设备上的表现。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。

## 0.1.2

Fix Desktop HTTP requests after the Host validates the application origin and strips Origin and Sec-Fetch-Site. Preserve Host authentication, custom request headers, POST-only access and explicit origin checks. Added HTTP regression coverage. Offline tests passed. Full Desktop UI workflow remains unverified.

## 0.1.3

领取请求和回传结果时支持有限重试，避免重复执行操作。升级后请完整重启 Harness，以便前后端同时生效。持续断线仍可能超时。

## 0.2.0

支持一次提交多项绘图操作。画布已变化或操作失败时停止本轮。仅在通信中断时有限重发领取请求和回执，不重复绘制。升级后请完整重启 Harness。
