"""Run drawing scenarios against a fresh local DSH Web profile."""
import argparse
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True

import config
import runtime
import scenario


def check(_args):
    cfg = config.load()
    runtime.ensure(cfg)
    return script([str(runtime.node_bin(cfg)), str(config.KIT / "check_plugin.mjs"), str(config.ROOT)], runtime.node_env(cfg))


def script(args, env):
    import subprocess

    return subprocess.run(args, cwd=config.ROOT, env=env).returncode


def test(args):
    if args.level not in ("L3", "L4"):
        raise SystemExit("--level must be L3 or L4")
    cfg = config.load()
    runtime.ensure(cfg)
    cases = scenario.load(config.ROOT / "tests" / "scenarios", case=args.case, level=args.level)
    if not cases:
        raise SystemExit("no scenario selected")
    out = Path(args.out or "testkit-results").resolve()
    status = 0
    for case in cases:
        if args.preset:
            if 'preset' in case:
                raise SystemExit('--preset cannot override a scenario\'s explicit mode')
            case['preset'] = {'standard':'标准模式', 'ptc':'PTC 模式'}[args.preset]
        result = scenario.Session(cfg, args.level, case, out / case["id"]).run()
        print(json.dumps(result, ensure_ascii=False))
        status |= result.get("status") != "pass"
    return int(status)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check")
    run = commands.add_parser("test")
    run.add_argument("--level", default="L3")
    run.add_argument("--case")
    run.add_argument("--preset", choices=["standard", "ptc"])
    run.add_argument("--out", type=Path)
    args = parser.parse_args(argv)
    return {"check": check, "test": test}[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
