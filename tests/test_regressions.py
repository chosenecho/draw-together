"""Negative controls for the real host scenario runner. No network or DSH needed."""
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Lock
from types import SimpleNamespace
from unittest.mock import patch, MagicMock
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'testkit'))
import scenario

CASES = ROOT / 'tests' / 'scenarios'


class ScenarioTests(unittest.TestCase):
    def test_incomplete_model_output(self):
        for reason in ('length', 'content_filter'):
            server = SimpleNamespace(errors=[])
            self.assertTrue(scenario.ModelServer._gateway_error(server, {'choices':[{'finish_reason':reason}]}))
            self.assertTrue(server.errors)


    def test_read_with_host_attachment(self):
        server = SimpleNamespace(calls=[{'result': '{"path":"a.svg"}\nImage "canvas.png" (sha256:abcdef)'}])
        self.assertEqual(scenario.ModelServer._resolve(server, '$last.path'), 'a.svg')
        server.calls[0]['result'] = '{"path":"a.svg"}\n{"error":true}'
        with self.assertRaises(ValueError):
            scenario.ModelServer._resolve(server, '$last.path')


    def test_missing_result_or_error_is_not_success(self):
        for result in (None, '', '{"success":false}', '{"error":"bad"}'):
            with self.subTest(result=result), self.assertRaises(scenario.StepFailed):
                self.check({'tools': [{'name': 'test'}]},
                           calls=[dict(name='test', args={}, result=result)])

    def test_missing_scenario_fails(self):
        with self.assertRaisesRegex(scenario.StepFailed, 'missing'):
            scenario.load(ROOT / 'tests' / 'missing', level='L4')

    def test_live_selection(self):
        live = scenario.load(CASES, level='L4')
        scripted = scenario.load(CASES, level='L3')
        self.assertTrue(live and scripted)
        self.assertFalse({s['id'] for s in live} & {s['id'] for s in scripted})
        for case in live:
            self.assertEqual(case['level'], 'L4')
            self.assertNotIn('allowed_tools', case)
            self.assertFalse(any('script' in step for step in case['steps']))

    def test_red_outline_and_marker_checks(self):
        guide = {'id':'g', 'type':'path', 'stroke':'#2463eb'}
        circle = {'id':'r', 'type':'circle', 'stroke':'#ff0000', 'stroke-width':'6', 'fill':'none'}
        want = {'canvas':[{'red_circle':True}], 'captures_unchanged':['line']}
        self.check(want, objects=[guide,circle], captures={'line':[guide]})
        with self.assertRaises(scenario.StepFailed):
            self.check(want, objects=[guide,{**circle,'stroke-width':'0'}], captures={'line':[guide]})
        with self.assertRaises(scenario.StepFailed):
            self.check({'captures_removed':['line']}, objects=[guide,circle], captures={'line':[guide]})

    def test_misspelled_condition_fails(self):
        with self.assertRaisesRegex(scenario.StepFailed, 'min_objets'):
            self.check({'min_objets': 10})

    def wait_live(self, events, *, visible=True, interrupts=()):
        # Drive the existing poll loop with a few explicit instants, without a browser or wall-clock sleeps.
        model = SimpleNamespace(turn=2, last_progress={}, errors=[], finished=set(), turn_calls=lambda: [])
        page = MagicMock()
        page.get_by_role.return_value.count.return_value = 1
        page.get_by_role.return_value.first.is_visible.return_value = visible
        page.locator.return_value.all_inner_texts.return_value = []
        events = iter(events)
        now = 0

        def tick(_):
            nonlocal now
            if model.turn in model.finished and visible:
                return
            now, event = next(events)
            if event == 'progress':
                model.last_progress[2] = now
            elif event == 'previous':
                model.last_progress[1] = now
            elif event == 'finish':
                model.finished.add(2)
            elif event == 'gateway':
                model.errors.append('gateway error')
            elif event == 'host':
                page.locator.return_value.all_inner_texts.return_value = ['This turn failed']
            elif event == 'cancel':
                raise KeyboardInterrupt

        page.wait_for_timeout.side_effect = tick
        with patch.object(scenario.time, 'monotonic', side_effect=lambda: now):
            scenario.Session({}, 'L4', {}, ROOT)._say(page, None, model, 'test', interrupts)

    def test_l4_progress_and_deadlines(self):
        self.wait_live([(299.4, 'progress'), (300, None), (301, 'finish')])
        self.wait_live([(299.9, 'finish')])
        with self.assertRaisesRegex(scenario.StepFailed, 'no progress'):
            self.wait_live([(299, 'previous'), (300, None)])
        with self.assertRaisesRegex(scenario.StepFailed, 'no progress'):
            self.wait_live([(299, 'progress'), (301, None), (599, None)])
        with self.assertRaisesRegex(scenario.StepFailed, 'send button'):
            self.wait_live([(5, 'finish'), (300, None), (305, None)], visible=False)
        with self.assertRaisesRegex(scenario.StepFailed, 'overall'):
            self.wait_live([(n, 'progress') for n in range(200, 1801, 200)])

    def test_l4_errors_and_cancellation_still_interrupt_wait(self):
        with self.assertRaisesRegex(scenario.StepFailed, 'model server: gateway error'):
            self.wait_live([(1, 'gateway')])
        with self.assertRaisesRegex(scenario.StepFailed, 'host reported'):
            self.wait_live([(1, 'host')])
        with self.assertRaises(scenario.Unverified):
            self.wait_live([(1, 'finish')], interrupts=[{'when': {'calls': 1}}])
        with self.assertRaises(KeyboardInterrupt):
            self.wait_live([(299, 'progress'), (301, 'cancel')])

    def test_missing_interrupt_is_unverified(self):
        page = MagicMock()
        page.locator.return_value.count.return_value = 0
        model = MagicMock(turn=1, finished={1}, requests=0, errors=[], offered={})
        model.turn_calls.return_value = []
        type(model).final_responses = unittest.mock.PropertyMock(side_effect=[0, 1])
        s = scenario.Session({}, 'L3', {}, ROOT)
        record = s._step(page, MagicMock(), model, 1, {
            'say': 'test', 'interrupts': [{'when': {'calls': 3}, 'do': []}]})
        self.assertEqual(record['status'], 'unverified', record)

    def run_turn(self, *, finished=False, visible=True, errors=(), requests=2, call=True,
                 result='{"ok":true}', **step):
        # Exercise the real turn boundary and call filter without starting an HTTP server.
        model = scenario.ModelServer.__new__(scenario.ModelServer)
        model.lock, model.turn = Lock(), 1
        model.finished, model.errors, model.offered = {2} if finished else set(), errors, {}
        model.snapshots = {1: [{'step': 99}]}
        model.calls = [dict(turn=1, id='old', name='previous', result='previous')]
        if requests:
            model.snapshots[2] = [dict(step=i + 1, tools=['drawing_canvas'], views=[], system={})
                                  for i in range(requests)]
        if call:
            model.calls.append(dict(turn=2, id='synthetic-id', name='drawing_canvas',
                                    args={'action': 'state', 'text': 'synthetic'}, result=result))
        page = MagicMock()
        button = page.get_by_role.return_value
        button.count.return_value = 1
        button.first.is_visible.return_value = visible
        page.locator.return_value.all_inner_texts.return_value = []
        if not requests:
            button.fill.side_effect = RuntimeError('editor unavailable')
        session = scenario.Session({}, 'L3', {}, ROOT)
        with patch.object(scenario.time, 'monotonic', side_effect=[0, 0, 1, 91, 91]):
            record = session._step(page, None, model, 3, {'say': 'test', **step})
        return record, model

    def assert_failed_turn(self, reason, **options):
        record, model = self.run_turn(**options)
        self.assertEqual((record['status'], record['reason']), ('fail', reason))
        self.assertEqual((len(record.get('requests', [])), len(record['tool_calls'])), (2, 1))
        self.assertEqual(record['requests'], model.snapshots[2])
        self.assertEqual(record['tool_calls'], [{'name': 'drawing_canvas', 'has_result': True}])
        self.assertFalse({'answer', 'interrupts_completed', 'usage'} & record.keys())

    def test_unfinished_turn_keeps_observations(self):
        self.assert_failed_turn('turn did not finish within 90s')

    def test_missing_send_button_keeps_observations(self):
        self.assert_failed_turn('turn did not finish within 90s', finished=True, visible=False)

    def test_model_error_keeps_observations(self):
        self.assert_failed_turn('model server: ConnectionResetError', errors=['ConnectionResetError'])

    def run_with_screenshot_error(self, *, visible=False, requests=2, **step):
        model = MagicMock(turn=1, finished={1}, errors=[], offered={}, usage={}, usage_unknown=False)
        model.snapshots = {1: [{'step': i + 1} for i in range(requests)]}
        model.turn_calls.return_value = [dict(name='drawing_canvas', result='{}')] if requests else []
        page = MagicMock()
        page.get_by_role.return_value.first.is_visible.return_value = visible
        page.locator.return_value.all_inner_texts.return_value = []
        page.screenshot.side_effect = [None, scenario.PlaywrightTimeoutError('synthetic screenshot timeout')]
        case = dict(id='shot', file=Path(__file__), plugins=[], steps=[{}, {'say': 'test', **step}, {}])
        cfg = {'runtime': {'dsh': '0.4.0-rc.1'}, 'host': {'locale': 'zh-CN'}}
        with TemporaryDirectory() as tmp, patch.object(scenario, 'ModelServer', return_value=model), \
                patch.object(scenario, 'Host') as host, patch.object(scenario, 'sync_playwright') as pw, \
                patch.object(scenario.Session, '_open'), patch.object(scenario, 'time') as clock:
            host.return_value.builds = []
            browser = pw.return_value.__enter__.return_value.chromium.launch.return_value
            browser.new_context.return_value.new_page.return_value = page
            clock.monotonic.side_effect = [0, 0, 0, 0, 1, 91, 91]
            out = Path(tmp) / 'run'
            result = scenario.Session(cfg, 'L3', case, out).run()
            saved = json.loads((out / 'result.json').read_text(encoding='utf8'))
            self.assertEqual(saved, result)
            self.assertEqual(page.screenshot.call_count, 2)
            self.assertFalse((out / '02.png').exists())
            return saved

    def test_screenshot_error_preserves_failed_wait(self):
        saved = self.run_with_screenshot_error()
        reason = 'turn did not finish within 90s'
        self.assertEqual((saved['status'], saved['reason']), ('fail', 'step 2: ' + reason))
        self.assertEqual(len(saved['steps']), 2)
        step = saved['steps'][1]
        self.assertEqual((step['status'], step['reason']), ('fail', reason))
        self.assertEqual(step['requests'], [{'step': 1}, {'step': 2}])
        self.assertEqual(step['tool_calls'], [{'name': 'drawing_canvas', 'has_result': True}])
        self.assertNotIn('screenshot', step)

    def test_screenshot_error_outside_observed_failed_wait_still_propagates(self):
        for options in ({'visible': True}, {'visible': True, 'interrupts': [{'when': {'calls': 3}}]},
                        {'visible': True, 'expect': {'no_tools': True}}, {'requests': 0}):
            with self.subTest(options=options):
                saved = self.run_with_screenshot_error(**options)
                self.assertEqual((saved['status'], saved['reason']), ('fail', 'TimeoutError: synthetic screenshot timeout'))
                self.assertEqual(len(saved['steps']), 1)

    def test_late_result_does_not_change_failed_turn(self):
        record, model = self.run_turn(requests=1, result=None)
        self.assertEqual(record['status'], 'fail')
        model._attach_results([{'role': 'tool', 'tool_call_id': 'synthetic-id', 'content': 'late'}])
        self.assertEqual(model.calls[-1]['result'], 'late')
        self.assertEqual(record['tool_calls'], [{'name': 'drawing_canvas', 'has_result': False}])

    def test_request_without_call_does_not_invent_one(self):
        record, model = self.run_turn(requests=1, call=False)
        self.assertEqual(record['status'], 'fail')
        self.assertEqual(record.get('requests'), model.snapshots[2])
        self.assertEqual(record['tool_calls'], [])

    def test_failure_before_request_excludes_previous_turn(self):
        record, _ = self.run_turn(requests=0, call=False)
        self.assertEqual((record['status'], record['reason']), ('fail', 'RuntimeError: editor unavailable'))
        self.assertEqual(record.get('requests', []), [])
        self.assertEqual(record['tool_calls'], [])

    def test_completed_turn_keeps_original_evidence(self):
        record, model = self.run_turn(finished=True, expect={'tools': [
            {'name': 'drawing_canvas', 'args': {'action': 'state'}, 'result_contains': ['"ok":true']}]})
        self.assertEqual((record['status'], record['reason']), ('pass', None))
        self.assertEqual(record['requests'], model.snapshots[2])
        self.assertEqual(record['tool_calls'], model.turn_calls())
        self.assertEqual(record['interrupts_completed'], 0)

    def test_unverified_turn_is_not_a_failure(self):
        record, model = self.run_turn(finished=True, interrupts=[{'when': {'calls': 3}}])
        self.assertEqual(record['status'], 'unverified')
        self.assertIn('required interruption did not occur', record['reason'])
        self.assertEqual(record['tool_calls'], model.turn_calls())
        self.assertNotIn('interrupts_completed', record)
        skipped, model = self.run_turn(skip={'L3': 'not executed'})
        self.assertEqual((skipped['status'], skipped['reason'], model.turn), ('unverified', 'not executed', 1))
        self.assertEqual(skipped['tool_calls'], [])
        self.assertNotIn('requests', skipped)

    def check(self, want, answer='', objects=(), calls=None, captures=None):
        page = MagicMock()
        page.locator.return_value.inner_text.return_value = answer
        model = SimpleNamespace(turn=1, offered={}, last_reply=answer)
        s = scenario.Session({}, 'L4', {}, ROOT)
        s.captures = captures or {}
        s._canvas_objects = lambda _: list(objects)
        with patch.object(scenario, 'expect'):
            s._check(page, None, model, {'tool_calls': calls or []}, want, {})

    def test_empty_and_unchanged_are_rejected(self):
        for name, idx in [('DR01', 0), ('DR01', -1), ('DR02', -1)]:
            case = yaml.safe_load((CASES / f'drawing-L4-{name}.yaml').read_text(encoding='utf8'))
            objects = [{'id': 'p', 'type': 'path'}] if name == 'DR02' else []
            with self.subTest(name=name, idx=idx), self.assertRaises(scenario.StepFailed):
                self.check(case['steps'][idx]['expect'], objects=objects, captures={'user_path': objects})

    def test_discussion_and_local_change(self):
        case = yaml.safe_load((CASES / 'drawing-L4-DR01.yaml').read_text(encoding='utf8'))
        self.assertEqual(len(case['steps']), 3)
        cat = {'id': 'cat', 'type': 'path', 'd': 'M0 0 L10 20'}
        moon = {'id': 'm', 'type': 'circle', 'fill': 'yellow', 'r': '10'}
        red = dict(moon, fill='#ea2020', r='18')
        captures = {'original': [cat, moon]}
        self.check(case['steps'][1]['expect'], objects=[cat, moon], captures=captures)
        with self.assertRaises(scenario.StepFailed):
            self.check(case['steps'][1]['expect'], objects=[cat, moon, red], captures=captures)
        final = case['steps'][2]['expect']
        self.check(final, objects=[cat, red], captures=captures)
        for bad in ([cat, dict(red, r='10')], [dict(cat, d='M0 0'), red], [cat, moon], [cat, moon, red]):
            with self.subTest(bad=bad), self.assertRaises(scenario.StepFailed):
                self.check(final, objects=bad, captures=captures)


class RelayObservationTests(unittest.TestCase):
    def run_case(self, case, *, role='tool', reply_id='first-id'):
        cfg = {'model': dict(gateway='http://127.0.0.1', gateway_key='', route='fixture')}
        with patch('model.ThreadingHTTPServer'), patch('model.threading.Thread'):
            server = scenario.ModelServer(cfg, 'relay')
        page = MagicMock()
        page.get_by_role.return_value.count.return_value = 0
        page.locator.return_value.all_inner_texts.return_value = []
        reply = dict(role=role, tool_call_id=reply_id, content='synthetic-result')
        received, recorded, release = Event(), Event(), Event()
        record, attach = server._record, server._attach_results

        def post(messages):
            body = json.dumps(dict(stream=True, messages=messages, tools=[{'function': {'name': 'drawing_canvas'}}])).encode()
            server._handle(MagicMock(path='/v1/chat/completions', headers={'Content-Length': len(body)},
                                     rfile=BytesIO(body), wfile=BytesIO()))

        def response(call_id=None):
            fn = dict(name='drawing_canvas', arguments='{"text":"synthetic-argument"}')
            delta = {'tool_calls': [dict(id=call_id, function=fn)]} if call_id else {}
            finish = None if case == 'unfinished' else ('tool_calls' if call_id else 'stop')
            event = {'choices': [dict(delta=delta, finish_reason=finish)]}
            stream = BytesIO(b'data: ' + json.dumps(event).encode() + b'\n\ndata: [DONE]\n\n')
            stream.status, stream.getheader = 200, lambda *args: 'text/event-stream'
            return stream

        def observe(messages):
            attach(messages)
            if messages:
                received.set()

        def interleave(*args):
            # Request two enters under the model lock while the first still holds the relay lock.
            pool.submit(post, [reply])
            self.assertTrue(received.wait(5))
            record(*args)
            recorded.set()
            self.assertTrue(release.wait(5))

        def click():
            if case == 'before_reattach':
                server._record, server._attach_results = interleave, observe
                pool.submit(post, [])
                self.assertTrue(recorded.wait(5))
                self.assertTrue(server.relay_lock.locked())
                self.assertIsNone(server.calls[0]['result'])
            else:
                post([])
                if case in ('already_returned', 'screenshot_failure'):
                    post([reply])

        def screenshot(**kwargs):
            release.set()
            if case in ('late', 'next_turn'):
                if case == 'next_turn':
                    server.begin_turn()
                post([reply])
                if case == 'next_turn':
                    post([])
            if case == 'screenshot_failure':
                raise RuntimeError('secondary screenshot error')

        page.get_by_role.return_value.click.side_effect = click
        page.screenshot.side_effect = screenshot
        with patch('model.http.client.HTTPConnection') as connection, patch.object(scenario, 'time') as clock, \
                ThreadPoolExecutor(2) as pool:
            connection.return_value.getresponse.side_effect = [response('first-id'), response(), response('next-id')]
            clock.monotonic.side_effect = [0, 0, 1, 91, 91]
            try:
                step = scenario.Session({}, 'L3', {}, ROOT)._step(page, None, server, 1, {'say': 'test'})
            finally:
                release.set()

        reason = ('model server: gateway stream ended without a finish reason' if case == 'unfinished'
                  else 'turn did not finish within 90s')
        self.assertEqual((step['status'], step['reason']), ('fail', reason))
        count = 2 if case in ('before_reattach', 'already_returned', 'screenshot_failure') else 1
        self.assertEqual([r['step'] for r in step['requests']], list(range(1, count + 1)))
        match = role == 'tool' and reply_id == 'first-id'
        self.assertEqual(step['tool_calls'], [] if case == 'unfinished' else [
            {'name': 'drawing_canvas', 'has_result': count == 2 and match}])
        self.assertNotRegex(json.dumps(step), 'first-id|next-id|synthetic-result|synthetic-argument')
        self.assertEqual('screenshot' in step, case != 'screenshot_failure')
        self.assertEqual(server.requests, {'unfinished': 1, 'next_turn': 3}.get(case, 2))
        self.assertEqual(connection.call_count, server.requests)
        self.assertTrue(server.usage_unknown)
        self.assertFalse(any(server.usage.values()))
        if case != 'unfinished':
            self.assertEqual(server.turn_calls(1)[0]['result'], reply['content'] if match else None)
        if case == 'next_turn':
            self.assertEqual([c['result'] for c in server.turn_calls(2)], [None])

    def test_before_reattach(self):
        self.run_case('before_reattach')

    def test_already_returned(self):
        self.run_case('already_returned')

    def test_late(self):
        self.run_case('late')

    def test_next_turn(self):
        self.run_case('next_turn')

    def test_unfinished(self):
        self.run_case('unfinished')

    def test_screenshot_failure(self):
        self.run_case('screenshot_failure')

    def test_only_matching_tool_reply_counts(self):
        self.run_case('before_reattach', role='user')
        self.run_case('before_reattach', reply_id='other-id')


if __name__ == '__main__':
    unittest.main()
