# 一起画画 · dsh-drawing

dsh-drawing 是 DeepSeek Harness 的独立绘画工作区插件。

## 安装

dsh plugin --profile web add github:ChosenEcho/dsh-drawing

也可以把仓库地址交给有本机 profile 访问权限的 AI 助手，要求它检查 Harness 版本和 profile，再按官方插件流程安装并重启验证。卸载使用 dsh plugin --profile web remove dsh-drawing。

## 开始使用

安装后描述想画的内容，或要求打开绘画工作区。用户可以直接修改画布、保存作品，再让 AI 根据当前作品继续调整。

## 兼容性与限制

目标是 DeepSeek Harness Web profile。离线测试与构建结果不代表真实模型审美质量、桌面端支持或所有 Harness 版本兼容。

## 开发

npm install
npm test
npm run build

## 许可证

MIT License。
