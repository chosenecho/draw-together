"""Run scenario files against a fresh local host (L3 scripted model, L4 real model)."""
import hashlib
import json
import re
import time
import traceback
from pathlib import Path

import yaml
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, expect, sync_playwright

from host import Host
from model import ModelServer

TURN_TIMEOUT = {'L3': 90, 'L4': 300}
L4_OVERALL_TIMEOUT = 30 * 60
FAILED_TURN = re.compile('本轮失败|This turn failed|请求失败')


class StepFailed(AssertionError):
    pass


class Unverified(Exception):
    pass


def validate_conditions(want):
    allowed = set(('system_counts each_offered initial_views tools no_tools offered not_offered allow_tool_errors '
                   'ui files unchanged live_reply_patterns reply_contains canvas captures_unchanged captures_removed exact_capture enlarged_red review_visual').split())
    if unknown := set(want) - allowed:
        raise StepFailed(f'unknown expectation: {sorted(unknown)}')

    for rule in want.get('canvas', []):
        fields = {'objects', 'min_objects', 'types', 'min_types', 'fills', 'red_at_least', 'red_circle'}
        if not isinstance(rule, dict) or not rule or set(rule) - fields:
            raise StepFailed(f'unknown or empty canvas condition: {rule}')


def load(folder, case=None, level=None):
    found = []
    required = {'L3': ['p01-p03-draw-undo-close', 'p02-ptc-code', 'p02-standard-code', 'p03-close-continue', 'p03-stop-takeover', 'p03-turn-taking', 'p04-export', 'p04-interactions', 'p04-save-conflict', 'p04-workspace', 'w3-minimal-loop-draw-edit-undo-reopen'], 'L4': ['drawing-L4-DR01', 'drawing-L4-DR02', 'drawing-L4-standard-code']}
    stems = {p.stem for p in folder.glob('*.yaml')}
    missing = {name for key, names in required.items() if not level or level == key
               for name in names if name not in stems}
    if missing:
        raise StepFailed(f'missing scenarios: {sorted(missing)}')
    for path in sorted(folder.glob('*.yaml')):
        data = yaml.safe_load(path.read_text(encoding='utf8'))
        data['file'] = path
        if data.get('level') not in ('L3', 'L4'):
            raise StepFailed(f'{path.name}: missing or invalid level')
        if path.stem in required['L4'] and data['level'] != 'L4':
            raise StepFailed(f'{path.name}: live scenario downgraded')
        if level and data['level'] != level:
            continue
        if case and case not in (data['id'], *data.get('covers', [])):
            continue
        if not data.get('steps'):
            raise StepFailed(f'{path.name}: missing steps')
        for step in data['steps']:
            validate_conditions(step.get('expect', {}))
            if data['level'] == 'L4' and ('script' in step or 'allowed_tools' in data):
                raise StepFailed(f'{path.name}: live acceptance must use the unmodified tool environment')
        found.append(data)
    return found


def subset(expected, actual):
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(k in actual and subset(v, actual[k]) for k, v in expected.items())
    return expected == actual


def match_in_order(expected, calls):
    def matches(want, call):
        return (call['name'] == want['name'] and subset(want.get('args', {}), call['args'])
                and all(piece in (call['result'] or '') for piece in want.get('result_contains', [])))

    position = 0
    for want in expected:
        while position < len(calls) and not matches(want, calls[position]):
            position += 1
        if position == len(calls):
            return want
        position += 1
    return None


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


def file_problem(path, rule):
    if rule.get('exists', True) != path.exists():
        return f'exists={path.exists()}'
    text = path.read_text(encoding='utf8', errors='replace') if path.exists() else ''
    for piece in rule.get('contains', []):
        if piece not in text:
            return f'does not contain {piece!r}'
    for piece in rule.get('absent', []):
        if piece in text:
            return f'still contains {piece!r}'
    if 'equals' in rule and text.replace('\r\n', '\n') != rule['equals']:
        return 'content differs from expected'
    return None


def role_locator(page, spec):
    exact = spec.get('exact', True)
    base = role_locator(page, spec['within']) if 'within' in spec else page
    if 'label' in spec:
        return base.get_by_label(spec['label'], exact=exact)
    if 'text' in spec:
        return base.get_by_text(spec['text'], exact=exact)
    if 'role' not in spec:
        raise StepFailed(f'locator requires role, label or text: {spec}')
    return base.get_by_role(spec['role'], name=spec['name'], exact=exact)


class Session:
    def __init__(self, cfg, level, scenario, out):
        self.cfg, self.level, self.scenario, self.out = cfg, level, scenario, out
        self.mode = 'scripted' if level == 'L3' else 'relay'
        self.captures = {}
        self.preset = 'ptc (默认)'

    def run(self):
        sc = self.scenario
        result = {'id': sc['id'], 'title': sc.get('title'), 'covers': sc.get('covers', []), 'level': self.level,
                  'mocked': self.mode == 'scripted', 'status': 'pass', 'reason': None, 'steps': [], 'pageerrors': []}
        result.update(host='DSH Web', dsh=self.cfg['runtime']['dsh'], preset=sc.get('preset', 'default'))
        if self.out.exists():
            # Retain previous runs and never reuse their profile or evidence.
            self.out = self.out.with_name(f'{self.out.name}-{time.time_ns()}')
        self.out.mkdir(parents=True, exist_ok=False)
        result['evidence'] = str(self.out)
        result['scenario_sha256'] = digest(sc['file'])
        model = ModelServer({**self.cfg, 'preset': sc.get('preset')}, self.mode)
        self.preset = 'ptc (默认)'
        host = Host({**self.cfg, 'scenario': sc}, self.out / 'host', sc['plugins'], model.base_url, sc.get('fixtures', []))
        try:
            host.prepare()
            self.preset = host.preset
            host.start()
            result['builds'] = host.builds
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                viewport = sc.get('viewport', {'width': 1440, 'height': 900})
                context = browser.new_context(locale=self.cfg['host']['locale'], viewport={
                    'width': int(viewport['width']), 'height': int(viewport['height'])
                })
                context.route('**/*', lambda r: r.continue_() if r.request.url.startswith('http://127.0.0.1:') or
                              r.request.url.startswith('data:') or r.request.url.startswith('blob:') else r.abort())
                page = context.new_page()
                page.on('pageerror', lambda e: result['pageerrors'].append(str(e)))
                try:
                    self._open(page, host)
                    for index, step in enumerate(sc['steps'], 1):
                        record = self._step(page, host, model, index, step)
                        result['steps'].append(record)
                        if record['status'] == 'fail':
                            result['status'], result['reason'] = 'fail', f'step {index}: {record["reason"]}'
                            break
                finally:
                    browser.close()
            if result['status'] == 'pass' and result['pageerrors']:
                result['status'], result['reason'] = 'fail', 'page errors: ' + result['pageerrors'][0][:300]
            if result['status'] == 'pass' and model.errors:
                result['status'], result['reason'] = 'fail', 'model server: ' + model.errors[0]
            skipped = [step['reason'] for step in result['steps'] if step['status'] == 'unverified']
            if result['status'] == 'pass' and skipped:
                result.update(status='unverified', reason=' / '.join(skipped))
        except Exception as error:
            result['status'], result['reason'] = 'fail', f'{type(error).__name__}: {error}'
            (self.out / 'error.txt').write_text(traceback.format_exc(), encoding='utf8')
        finally:
            host.stop()
            model.close()
        with model.lock:
            result['usage'] = model.usage.copy()
            if self.level == 'L4' and model.usage_missing:
                result['usage_missing'] = sorted(model.usage_missing)
            if model.usage_unknown:
                result['usage_unknown'] = True
        result['models'] = sorted(model.models)
        result['model_errors'] = list(model.errors)
        # Report the host configuration actually selected, including failed starts.
        result['preset'] = self.preset + (' (界面已显式选择)' if sc.get('preset', 'default') != 'default' else ' (界面无选择器)')
        (self.out / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
        return result

    def _open(self, page, host):
        page.goto(host.url, wait_until='domcontentloaded')
        notice = page.get_by_role('button', name='继续', exact=True)
        workspace = page.get_by_role('button', name='选择工作区').filter(has_text='默认工作区').first
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            try:
                if notice.count() and notice.first.is_visible(timeout=500) and notice.first.is_enabled(timeout=500):
                    notice.first.click(timeout=2000)
            except PlaywrightTimeoutError:
                pass
            try:
                if workspace.count() and workspace.is_visible(timeout=1000):
                    break
            except PlaywrightTimeoutError:
                pass
            page.wait_for_timeout(300)
        else:
            raise StepFailed('host page did not reach a session with the default workspace')
        self._select_preset(page)

    def _select_preset(self, page, keep_preset=False):
        mode = self.scenario.get('preset', 'default')
        if mode == 'default':
            if not keep_preset:
                expect(page.get_by_role('button', name=re.compile('^(?:传统模式|智能体模式)$'))).to_have_count(0, timeout=5000)
            return
        if mode not in ('传统模式', '智能体模式'):
            raise StepFailed(f'unknown Alpha preset: {mode}')
        trigger = page.get_by_role('button', name=re.compile('^(?:传统模式|智能体模式)$')).first
        trigger.click()
        page.get_by_role('menuitem', name=re.compile(re.escape(mode))).first.click()
        expect(page.get_by_role('button', name=re.compile(re.escape(mode)))).to_be_visible(timeout=5000)

    def _step(self, page, host, model, index, step):
        start = time.monotonic()
        record = {'index': index, 'say': step.get('say'), 'do': step.get('do'), 'status': 'pass', 'reason': None,
                  'tool_calls': []}
        expect_ = step.get('expect', {})
        before = {name: digest(host.work / name) for name in expect_.get('unchanged', [])}
        if self.level in step.get('skip', {}):
            record.update(status='unverified', reason=step['skip'][self.level], seconds=0)
            return record
        turn = None
        try:
            if 'say' in step:
                model.begin_turn(step.get('script', []) if self.mode == 'scripted' else [],
                                 expect_.get('system_counts', {}))
                turn = model.turn
                self._say(page, host, model, step['say'], step.get('interrupts', []))
                record['tool_calls'] = model.turn_calls()
                record['interrupts_completed'] = len(step.get('interrupts', []))
                if self.level == 'L4':
                    record['answer'] = model.last_reply
                record['requests'] = list(model.snapshots.get(model.turn, []))
            for action in step.get('do', []):
                self._do(page, host, action)
            self._check(page, host, model, record, expect_, before)
            if expect_.get('review_visual'):
                record.update(status='unverified', reason='visual review required: ' + expect_['review_visual'])
        except Unverified as error:
            record.update(status='unverified', reason=str(error), tool_calls=model.turn_calls())
        except StepFailed as error:
            record['status'], record['reason'] = 'fail', str(error)
        except Exception as error:
            record['status'], record['reason'] = 'fail', f'{type(error).__name__}: {str(error).splitlines()[0][:300]}'
        failed_wait = turn is not None and record['status'] == 'fail' and 'requests' not in record
        if failed_wait:
            # Freeze the observed summaries before a late result can change a pending call.
            with model.lock:
                record['requests'] = list(model.snapshots.get(turn, []))
                seen = model.seen_result_ids if model.turn == turn else ()
                record['tool_calls'] = [
                    {'name': call['name'], 'has_result': call.get('result') is not None or call.get('id') in seen}
                    for call in model.turn_calls(turn)
                ]
        shot = self.out / f'{index:02d}.png'
        try:
            page.screenshot(path=str(shot))
        except Exception:
            # A secondary screenshot error must not discard an observed failed turn.
            if not failed_wait or not (record['requests'] or record['tool_calls']):
                raise
        else:
            record['screenshot'] = shot.name
        record['seconds'] = round(time.monotonic() - start, 1)
        return record

    def _say(self, page, host, model, text, interrupts=()):
        editor = page.locator('[data-composer-card] [contenteditable=true]:visible').last
        editor.fill(text)
        page.get_by_role('button', name='发送消息', exact=True).click()
        send = page.get_by_role('button', name='发送消息', exact=True)
        turn = model.turn
        started = time.monotonic()
        deadline = started + (L4_OVERALL_TIMEOUT if self.level == 'L4' else TURN_TIMEOUT[self.level])
        pending = [dict(item, _done=False) for item in interrupts]
        while time.monotonic() < deadline:
            for item in pending:
                if item['_done']:
                    continue
                when = item.get('when', {})
                calls = model.turn_calls()
                expected = int(when.get('calls', 0))
                result = when.get('result', 'any')
                matched = len(calls) == expected
                if matched and calls and result == 'complete':
                    matched = calls[-1].get('result') is not None
                elif matched and calls and result == 'pending':
                    matched = calls[-1].get('result') is None
                if matched:
                    for action in item.get('do', []):
                        if action.get('release_tool'):
                            model.release_tool.set()
                        else:
                            self._do(page, host, action)
                    item['_done'] = True
            page.wait_for_timeout(100)
            if model.errors:
                raise StepFailed('model server: ' + model.errors[0])
            if FAILED_TURN.search('\n'.join(page.locator('main').all_inner_texts())):
                raise StepFailed('host reported a failed turn')
            ready = turn in model.finished and send.count() and send.first.is_visible()
            if self.level == 'L4':
                now = time.monotonic()
                if now >= deadline:
                    break
                last = max(started, model.last_progress.get(turn, started))
                if not ready and now - last >= TURN_TIMEOUT['L4']:
                    if turn in model.finished:
                        raise StepFailed('model finished but the send button did not recover')
                    raise StepFailed(f"no progress for {TURN_TIMEOUT['L4']}s")
            if ready:
                if missed := [item.get('when') for item in pending if not item['_done']]:
                    raise Unverified(f'required interruption did not occur: {missed}')
                page.wait_for_timeout(500)
                return
        if self.level == 'L4':
            raise StepFailed(f'overall turn timeout after {L4_OVERALL_TIMEOUT}s')
        raise StepFailed(f'turn did not finish within {TURN_TIMEOUT[self.level]}s')

    def _do(self, page, host, action):
        if 'click' in action:
            role_locator(page, action['click']).first.click()
        elif 'drag' in action:
            spec = action['drag']
            box = role_locator(page, spec).first.bounding_box()
            if not box:
                raise StepFailed('drag target is not visible')
            points = spec.get('points')
            if points is None:
                start, end = spec.get('from'), spec.get('to')
                if not (isinstance(start, list) and isinstance(end, list) and len(start) == len(end) == 2):
                    raise StepFailed('drag requires points or from and to coordinate pairs')
                points = [start, end]
            if not isinstance(points, list) or len(points) < 2 or any(
                    not isinstance(point, list) or len(point) != 2 for point in points):
                raise StepFailed('drag points must contain at least two coordinate pairs')
            mouse = page.mouse
            mouse.move(box['x'] + box['width'] * float(points[0][0]), box['y'] + box['height'] * float(points[0][1]))
            mouse.down()
            try:
                for point in points[1:]:
                    mouse.move(
                        box['x'] + box['width'] * float(point[0]),
                        box['y'] + box['height'] * float(point[1]),
                        steps=int(spec.get('steps', 18)),
                    )
            finally:
                mouse.up()
        elif 'capture_canvas' in action:
            name = str(action['capture_canvas'])
            if not name:
                raise StepFailed('capture_canvas requires a name')
            self.captures[name] = self._canvas_objects(page)
            if not self.captures[name]:
                raise StepFailed(f'cannot use empty canvas as reference: {name}')
        elif 'download' in action:
            spec = action['download']
            name = Path(str(spec.get('as', 'download.bin')))
            if name.is_absolute() or '..' in name.parts:
                raise StepFailed('download name must stay inside the result directory')
            target = self.out / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with page.expect_download() as info:
                role_locator(page, spec).first.click()
            info.value.save_as(target)
            if target.suffix in ('.svg', '.png'):
                # Decode through the actual browser. A filename or PNG signature is insufficient.
                import base64
                content = target.read_bytes()
                mime = 'image/png' if target.suffix == '.png' else 'image/svg+xml'
                url = 'data:' + mime + ';base64,' + base64.b64encode(content).decode()
                result = page.evaluate('''async url => {
                    const image = new Image(); image.src = url; await image.decode()
                    const c = document.createElement('canvas')
                    c.width = image.naturalWidth; c.height = image.naturalHeight
                    const ctx = c.getContext('2d')
                    ctx.drawImage(image, 0, 0)
                    const bytes = ctx.getImageData(0, 0, c.width, c.height).data
                    let ink = 0
                    for(let i = 0; i < bytes.length; i += 4)
                        if (bytes[i+3] && Math.min(...bytes.subarray(i,i+3)) < 245) ink++
                    return [c.width, c.height, ink]
                }''', url)
                if min(result) <= 0:
                    raise StepFailed(f'empty export: {result}')
                if target.suffix == '.svg':
                    from xml.etree import ElementTree
                    root = ElementTree.fromstring(content)
                    shapes = [e.tag.split('}')[-1] for e in root if not e.tag.endswith('defs')]
                    if shapes != [o['type'] for o in self._canvas_objects(page)]:
                        raise StepFailed('exported objects differ from the visible drawing')
                    self.export_size = result
                elif hasattr(self, 'export_size'):
                    w, h, ink = self.export_size
                    if result[:2] != [w, h] or abs(ink - result[2]) > max(10, ink * 0.02):
                        raise StepFailed(f'PNG/SVG content or size mismatch: {result} vs {self.export_size}')
        elif 'hover' in action:
            spec = action['hover']
            locator = role_locator(page, spec).first
            locator.hover(position=spec.get('position'))
        elif 'wheel' in action:
            wheel = action['wheel']
            position = wheel.get('position')
            if position:
                page.mouse.move(float(position['x']), float(position['y']))
            if wheel.get('ctrl', False):
                page.keyboard.down('Control')
            try:
                page.mouse.wheel(float(wheel.get('delta_x', wheel.get('deltaX', 0))),
                                 float(wheel.get('delta_y', wheel.get('deltaY', 0))))
            finally:
                if wheel.get('ctrl', False):
                    page.keyboard.up('Control')
        elif 'new_session' in action:
            if action['new_session'] is not True:
                raise StepFailed('new_session action must be true')
            page.get_by_role('button', name=re.compile('新建?会话|New Session|New session')).first.click()
            expect(page.locator('[data-composer-card] [contenteditable=true]:visible').last).to_be_visible()
            self._select_preset(page, keep_preset=True)
        elif 'fill' in action:
            role_locator(page, action['fill']).first.fill(str(action['fill']['value']))
        elif 'write_file' in action:
            spec = action['write_file']
            if not isinstance(spec, dict) or not isinstance(spec.get('path'), str):
                raise StepFailed('write_file requires a relative path')
            relative = Path(spec['path'])
            if relative.is_absolute() or '..' in relative.parts:
                raise StepFailed('write_file path must stay inside the workspace')
            target = (host.work / relative).resolve()
            if not target.is_relative_to(host.work.resolve()):
                raise StepFailed('write_file path must stay inside the workspace')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(str(spec.get('content', '')), encoding='utf8')
        elif 'history_pair' in action:
            # Same event loop turn, before either host acknowledgement can arrive.
            group = page.get_by_role('group', name='历史', exact=True)
            group.evaluate("""root => {
                const [undo, redo] = root.querySelectorAll('button')
                if (undo.disabled || redo.disabled) throw Error('both buttons must be enabled')
                undo.click()
                redo.click()
            }""")
        elif 'press' in action:
            page.keyboard.press(action['press'])
        elif 'wait' in action:
            page.wait_for_timeout(int(action['wait']))
        else:
            raise StepFailed(f'unknown action {action}')
        page.wait_for_timeout(300)

    def _check(self, page, host, model, record, want, before):
        validate_conditions(want)
        calls = record['tool_calls']
        if 'system_counts' in want or 'each_offered' in want or 'initial_views' in want:
            requests = [r for r in record.get('requests', []) if r['tools']]
            if not requests:
                raise StepFailed('no agent request with tools')
            if not set(want.get('initial_views', [])).issubset(requests[0]['views']):
                raise StepFailed(f'initial view context mismatch: {requests[0]["views"]}')
            for request in requests:
                if request['system'] != want.get('system_counts', {}):
                    raise StepFailed(f'prompt mismatch: {request["system"]}')
                missing = set(want.get('each_offered', [])) - set(request['tools'])
                if missing:
                    raise StepFailed(f'missing at step {request["step"]}: {sorted(missing)}')
        if want.get('tools'):
            # Live runs check outcomes, not a prescribed sequence. L3 scripts are ordered.
            if self.level == 'L4':
                missing = next((rule for rule in want['tools'] if match_in_order([rule], calls)), None)
            else:
                missing = match_in_order(want['tools'], calls)
            if missing:
                seen = [(c['name'], c['args']) for c in calls]
                raise StepFailed(f'expected tool evidence {missing}; saw {seen}')
        offered = model.offered.get(model.turn, set())
        expected_tools = set(want.get('offered', []))
        if self.level == 'L3':
            allowed = self.scenario.get('allowed_tools')
            if allowed is not None and any(c['name'] not in allowed for c in calls):
                raise StepFailed('unexpected inner tool')
            if self.scenario.get('preset') != '传统模式' and (calls or expected_tools):
                if offered != {'run_code'}:
                    raise StepFailed(f'expected only run_code, got {sorted(offered)}')
                if 'drawing_canvas' in expected_tools:
                    expected_tools.remove('drawing_canvas')
                    expected_tools.add('run_code')
        missing = expected_tools - offered
        if missing:
            raise StepFailed(f'tools not offered to the model: {sorted(missing)}')
        excluded = set(want.get('not_offered', [])) & offered
        if excluded:
            raise StepFailed(f'tools unexpectedly offered to the model: {sorted(excluded)}')
        if want.get('no_tools') and calls:
            raise StepFailed(f'expected no tool call; saw {[c["name"] for c in calls]}')
        for call in calls:
            raw = call.get('result')
            if not raw or not raw.strip():
                raise StepFailed(f'missing result for {call["name"]}')
            try:
                parsed, _ = json.JSONDecoder().raw_decode(raw.lstrip())
            except ValueError:
                parsed = None
            error = (isinstance(parsed, dict) and
                     (parsed.get('error') or parsed.get('success') is False or parsed.get('ok') is False))
            if error or re.match(r'(?i)^\s*(?:error|错误)[:：]', raw):
                expected = any(rule.get('result_contains') and not match_in_order([rule], [call])
                               and any(x in str(rule['result_contains']) for x in
                                       ('error', 'TURN_STOPPED', 'CANVAS_CHANGED', 'UNKNOWN_TOOL'))
                               for rule in want.get('tools', []))
                if not (want.get('allow_tool_errors') and (expected or
                        (self.level == 'L4' and call['args'].get('action') == 'navigate'))):
                    raise StepFailed(f'tool {call["name"]} returned an error: {raw[:300]}')
        for spec in want.get('ui', []):
            locator = role_locator(page, spec).first
            if spec.get('state', 'visible') == 'visible':
                expect(locator).to_be_visible(timeout=15000)
            else:
                expect(locator).to_be_hidden(timeout=15000)
            if 'contains' in spec:
                expect(locator).to_contain_text(str(spec['contains']), timeout=15000)
            if 'value' in spec:
                expect(locator).to_have_value(str(spec['value']), timeout=15000)
        for spec in want.get('canvas', []):
            canvas = role_locator(page, {'role': 'img', 'name': '绘画画布'}).first
            objects = self._canvas_objects(page)
            if 'objects' in spec and len(objects) != int(spec['objects']):
                raise StepFailed(f'canvas has {len(objects)} objects, expected {spec["objects"]}: {objects}')
            if 'min_objects' in spec and len(objects) < int(spec['min_objects']):
                raise StepFailed(f'canvas has {len(objects)} objects, expected at least {spec["min_objects"]}: {objects}')
            if 'types' in spec:
                actual = {}
                for item in objects:
                    actual[item['type']] = actual.get(item['type'], 0) + 1
                for name, count in spec['types'].items():
                    if actual.get(name, 0) != int(count):
                        raise StepFailed(f'canvas type {name} count is {actual.get(name, 0)}, expected {count}: {objects}')
            if 'min_types' in spec:
                actual = {}
                for item in objects:
                    actual[item['type']] = actual.get(item['type'], 0) + 1
                for name, count in spec['min_types'].items():
                    if actual.get(name, 0) < int(count):
                        raise StepFailed(f'canvas type {name} count is {actual.get(name, 0)}, expected at least {count}: {objects}')
            if 'fills' in spec:
                expected = [str(value).lower() for value in spec['fills']]
                actual = [str(item.get('fill') or '').lower() for item in objects]
                if not all(value in actual for value in expected):
                    raise StepFailed(f'canvas fills {actual} do not contain {expected}')
            if spec.get('red_circle') and not any(
                item['type'] == 'circle' and (self._is_red(item.get('fill')) or
                    (float(item.get('stroke-width') or 0) > 0 and self._is_red(item.get('stroke'))))
                for item in objects
            ):
                raise StepFailed('canvas lacks a red circle (fill or visible stroke)')
            if spec.get('red_at_least') and sum(self._is_red(item.get('fill')) for item in objects) < int(spec['red_at_least']):
                raise StepFailed(f'canvas does not contain the required red objects: {objects}')
            record['canvas_objects'] = objects
        if 'exact_capture' in want:
            if self._canvas_objects(page) != self.captures[want['exact_capture']]:
                raise StepFailed('discussion or undo changed the original drawing')
        if 'enlarged_red' in want:
            original = self.captures[want['enlarged_red']]
            current = self._canvas_objects(page)
            if len(current) != len(original):
                raise StepFailed('local edit changed the number of objects')
            changed = [(a, b) for a, b in zip(original, current) if a != b]
            if not changed:
                raise StepFailed('no change to the moon')
            def size(item):
                return float(item.get('area') or float(item.get('r') or 0) ** 2)
            if (not any(self._is_red(b.get('fill')) and size(b) > size(a) for a, b in changed)
                    or any(a['id'] != b['id'] for a, b in changed)):
                raise StepFailed('missing enlarged red object or unrelated replacement')
            if any(not self._is_red(b.get('fill')) and size(b) <= size(a) for a, b in changed):
                raise StepFailed('unrelated edit outside the enlarged red object')
            if len(changed) > 1:
                raise Unverified('multiple changed shapes require visual review of the moon and cat')
        for name in want.get('captures_removed', []):
            current = {item['id'] for item in self._canvas_objects(page)}
            if current.intersection(item['id'] for item in self.captures[name]):
                raise StepFailed(f'original marker still present: {name}')
        for name in want.get('captures_unchanged', []):
            if name not in self.captures:
                raise StepFailed(f'unknown canvas capture {name}')
            current = {item['id']: item for item in self._canvas_objects(page)}
            for expected in self.captures[name]:
                if current.get(expected['id']) != expected:
                    raise StepFailed(f'canvas capture {name} changed: {expected} -> {current.get(expected["id"])}')
        for name, old in before.items():
            if old is None:
                raise StepFailed(f'{name} did not exist at baseline')
            if digest(host.work / name) != old:
                raise StepFailed(f'{name} changed but should not')
        for name, rule in want.get('files', {}).items():
            problem = file_problem(host.work / name, rule)
            deadline = time.monotonic() + 10
            while problem and time.monotonic() < deadline:
                page.wait_for_timeout(500)
                problem = file_problem(host.work / name, rule)
            if problem:
                raise StepFailed(f'{name}: {problem}')
        body = page.locator('body').inner_text()
        if self.level == 'L4':
            for pattern in want.get('live_reply_patterns', []):
                if not re.search(pattern, model.last_reply) or not re.search(pattern, body):
                    raise StepFailed(f'final answer missing {pattern!r}')
        for piece in want.get('reply_contains', []):
            if piece not in body:
                raise StepFailed(f'page does not show {piece!r}')

    @staticmethod
    def _canvas_objects(page):
        canvas = page.get_by_role('img', name='绘画画布').first
        return canvas.evaluate('''root => [...root.querySelectorAll('[data-id]')].map(el => {
            const attr = name => el.getAttribute(name);
            return {
                type: el.localName,
                area: el.getBBox().width * el.getBBox().height,
                geometry: JSON.stringify([el.textContent, [...el.attributes]
                    .filter(a => !['class', 'style'].includes(a.name))
                    .map(a => [a.name, a.value]).sort()]),
                id: attr('data-id'),
                d: attr('d'),
                x: attr('x'),
                y: attr('y'),
                width: attr('width'),
                height: attr('height'),
                r: attr('r'),
                transform: attr('transform'),
                stroke: attr('stroke'),
                fill: attr('fill'),
                'stroke-width': attr('stroke-width')
            };
        })''')

    @staticmethod
    def _is_red(value):
        if not value:
            return False
        value = str(value).strip().lower()
        if value in ('red', 'crimson', 'indianred'):
            return True
        if not re.fullmatch(r'#[0-9a-f]{3}|#[0-9a-f]{6}', value):
            return False
        if len(value) == 4:
            red, green, blue = (int(value[i] * 2, 16) for i in range(1, 4))
        else:
            red, green, blue = (int(value[i:i + 2], 16) for i in (1, 3, 5))
        return red >= 150 and red >= green * 1.5 and red >= blue * 1.5
