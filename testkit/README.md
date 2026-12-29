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

测试模型的上下文窗口为 1000000 个 token，单次输出上限默认 128K（131072 个 token，含计入输出的推理）。实际请求上限由宿主计算。功能测试不设累计用量预算，用量缺失标为未知，不影响功能判定。

L4 每轮连续 300 秒无有效进展触发静默超时，保活和重复快照不续期。持续有进展时仍有每轮 30 分钟的等待上限。底层 HTTP 连接超时为 300 秒。详见[测试规范](../docs/testing.md)中的 L3/L4 等待与用量规则。

结果、截图、下载文件和日志默认写入 `testkit-results/`，可用 `--out` 指定目录。分享证据前脱敏，不附宿主目录、浏览器 profile、启动日志或带令牌的地址。
