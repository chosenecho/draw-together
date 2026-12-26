# 一起画画 · 文档导航

**DSH 0.4 草案**　作品保存、分支试画与代码绘图 · [需求与待办](PRD.md#dsh-04-需求草案) · [架构评估](architecture.md#dsh-04-架构草案)。不计入一期验收。

[使用、安装与升级](../README.md) · [开发约定](../AGENTS.md) · [版本变更](../CHANGELOG.md)

## 按任务查现行文档

| 任务 | 入口 |
| --- | --- |
| 确认 AI 应保留哪些笔迹、何时交还画布、撤销几步 | [产品需求](PRD.md) |
| 排查后台绘画、跨窗口同步、保存冲突和恢复 | [架构设计](architecture.md) |
| 修改工具栏、文本框、快捷键和状态反馈 | [界面规范](ui-design.md) |
| 配置环境、运行回归、对比基线或选做专项 | [测试与验收](testing.md) |
| 从需求或场景编号定位断言，确认哪些行为仍需另验 | [产品回归覆盖](coverage.md) |

日常运行受影响的 L0–L2 用例。提交、合并和正式发布前在本仓运行 `npm run regression`，核对差异和跳过项。真实 DSH（L3）和真实模型（L4）按需自选。

## 历史清单

下列资料保留当时的包名、任务状态和验收条件。旧计划中的待办不自动延续，旧版结果只说明当时实际验证的范围。

| 适用阶段 | 资料 |
| --- | --- |
| 0.3.5 最小闭环 | [开发计划](../DEVELOPMENT_PLAN.md) · [产品设计](product-design.md) · [差距修复清单](repair-plan.md) |
| 0.3.5 第五阶段 | [工程、Web 与 Desktop 验收记录](acceptance-phase5.md) |
| 0.3.6 → 0.4.0 后台绘画 | [Host 迁移计划](development-plan-0.4.0.md) |
| 0.4.1 → 0.4.2 撤销、重做与手绘标记 | [修复计划](development-plan.md) · [复现与验收记录](acceptance-history-markers.md) |
