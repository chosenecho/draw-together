# 一起画画 · 文档导航

协作范围、文档先行和独立审查见[开发约定](../AGENTS.md)。

## 使用

从[安装与升级](../README.md#安装与升级)开始。[使用方法](../README.md#使用方法)介绍如何标记位置、停止绘画、接手编辑和保存作品。备份或回退前先看[数据与隐私](../README.md#数据与隐私)及[卸载与回退](../README.md#卸载与回退)。

## 实现

先按[产品需求](PRD.md)判断应保留哪些笔迹、何时交还画布、撤销几步。按[架构设计](architecture.md)追踪后台绘画、跨窗口同步、保存冲突和恢复。工具栏、文本框、快捷键与反馈见[界面规范](ui-design.md)。

本目录 `docs/` 维护产品、实现与验收约定。仓库根目录放客户端、Host 绘画服务、矢量模型和构建产物，具体分工见[模块职责与调用路径](architecture.md#模块职责与调用路径)。`locale/` 存放中英文资源，`icons/` 存放插件图标。

## 验证

按[测试与验收](testing.md)配置环境、运行回归和比较基线。用[产品回归覆盖](coverage.md)从需求定位断言及待另验项。

根目录的 `*.test.mjs` 覆盖产品行为。`tests/product/` 提供产品测试夹具，`tests/regression/` 负责工程回归、包检查与基线比较。[宿主测试工具](../testkit/README.md)按需执行 `tests/scenarios/` 中的 L3 脚本模型或 L4 真实模型场景。

## 发版

从 [`package.json`](../package.json) 核对包名、插件版本、精确的 DSH 版本和打包范围。按[开发与维护](../README.md#开发与维护)核对构建产物，正式发布前在本仓运行 `npm run regression`，检查差异、跳过项和包摘要。历次版本变更见 [CHANGELOG](../CHANGELOG.md)。
