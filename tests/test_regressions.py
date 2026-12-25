"""Negative controls for the real host scenario runner. No network or DSH needed."""
import sys
import unittest
from pathlib import Path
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


if __name__ == '__main__':
    unittest.main()
