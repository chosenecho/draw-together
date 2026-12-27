# 本仓宿主测试

这些工具使用本仓源码、场景、测试依赖和打包产物，在隔离的 DSH Web profile 中测试绘画插件，不从其他仓库读取代码或场景。默认宿主为 `0.4.0-rc.1`，可用环境变量 `TT_RUNTIME_DSH=0.4.0-alpha.2` 复验旧版。

```sh
python -m pip install -r testkit/requirements.txt
python -m playwright install chromium
python -B testkit/tt.py check
python -B testkit/tt.py test --level L3
python -B testkit/tt.py test --level L3 --case P02
python -B testkit/tt.py test --level L4 --case DR-06
```

`L3` 使用剧本模型复现工具与界面流程。`L4` 将真实模型请求转发到 `env.toml` 配置的网关，并在隔离用户目录中运行。结果、截图、下载文件和日志写入 `testkit-results`。可用 `TT_RUNTIME_CACHE` 指向已有 Node 24 与 DSH 测试依赖缓存，缓存中只保存外部依赖，不包含其他插件源码。
