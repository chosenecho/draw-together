# AI 开发约定

先读 [产品需求](docs/PRD.md)、[架构设计](docs/architecture.md)、[界面规范](docs/ui-design.md)、[测试与验收](docs/testing.md)和[开发计划](docs/development-plan.md)。`DEVELOPMENT_PLAN.md`、`docs/product-design.md`、`docs/repair-plan.md` 等旧稿仅供追溯。

- 只完成用户要求及其必要配套修改，不扩大绘画插件的职责或功能范围。
- 不恢复对象选择、框选、规划步骤、批量生成入口或自有绘画语言。几何计算和图形生成优先复用 DSH 代码执行能力。
- 保持每仓独立。不得依赖或调用其他一起试试插件的代码、测试、工具、事件、数据或构建制品。
- 修改后运行 `node testkit/check_plugin.mjs .`、`npm test`、`npm run build` 和受影响场景。宿主测试在仓内运行 `python -B testkit/tt.py test --level L3`，使用隔离 profile、工作区和测试数据。
- 真实模型验收遵循 `docs/testing.md`，不预设模型的工具选择或调用顺序。模拟结果不能代替真实结果，未触发项记为 `UNVERIFIED`。
