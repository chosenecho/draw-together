# 本仓宿主测试

在仓库根目录使用本仓打包的一起画画插件和 [YAML 场景](../tests/scenarios/)。L3 和 L4 均使用隔离的 DSH Web profile、临时工作区和合成作品，不从其他仓库读取代码或场景。工程回归与宿主验收分开，见[测试与验收](../docs/testing.md)。

## 准备与检查

在独立 Python 环境中准备依赖。可用 `TT_RUNTIME_CACHE` 指向已有的 Node 24 和 DSH 测试运行时缓存。`check` 和 `test` 会在缓存缺失时下载所需运行时。

```sh
python -m pip install -r testkit/requirements.txt
python -m playwright install chromium
python -B testkit/tt.py check
```

## 选做宿主场景

L3 使用脚本模型，每轮等待上限为 90 秒。以下两条命令可任选其一，第一条运行全部 L3 场景，第二条仅运行覆盖 P02 的场景。

```sh
python -B testkit/tt.py test --level L3
python -B testkit/tt.py test --level L3 --case P02
```

L4 会向 `env.toml` 配置的网关发送真实模型请求。例如，以下命令在标准模式下验证定位线替换和历史往返。

```sh
python -B testkit/tt.py test --level L4 --preset standard --case DR-08
```

历史记录：Alpha 候选的 `--preset standard` 与 `--preset ptc` 仍表示宿主预设 ID，中文名称按 `0.4.1-alpha.1` 分别为「传统模式」和「智能体模式」。前者核对 `drawing_canvas`、`drawing_run_code`，后者核对原生 `run_code`；不要将这些中文名称用于正式 RC。

RC.2 默认使用标准模式，直接调用工具。显式指定 `--preset ptc` 或场景指定「PTC 模式」时，隔离配置将其设为默认预设。此时 L3 脚本中的每次 `drawing_canvas` 调用对应一个原生 `run_code` 程序。运行器保存外层回执，解析内层返回，再核对参数、对象编号、调用顺序与中断时机。原生程序脚本直接运行。`--preset` 只适用于未固定模式的场景。L4 不改写模型请求。选做场景不计入 L0–L2 工程回归。

测试模型的上下文窗口为 1000000 个 token，单次输出上限默认 128K（131072 个 token，含计入输出的推理）。实际请求上限由宿主计算。功能测试不设累计用量预算，用量缺失标为未知，不影响功能判定。

L4 每轮连续 300 秒无有效进展触发静默超时，保活和重复快照不续期。持续有进展时仍有每轮 30 分钟的等待上限。底层 HTTP 连接超时为 300 秒。详见[测试规范](../docs/testing.md)中的 L3/L4 等待与用量规则。

结果、截图、下载文件和日志默认写入 `testkit-results/`，可用 `--out` 指定目录。分享证据前脱敏，不附宿主目录、浏览器 profile、启动日志或带令牌的地址。
