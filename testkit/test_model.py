import io
import json
import unittest
from unittest.mock import Mock, patch

from config import load
from model import ModelServer


def post(server, *, stream=False, agent=False, **options):
    tools = [{'function': {'name': 'draw'}}] if agent else []
    data = json.dumps(dict(stream=stream, tools=tools, messages=[], **options)).encode()
    server._handle(Mock(path='/v1/chat/completions', headers={'Content-Length': len(data)},
                        rfile=io.BytesIO(data), wfile=io.BytesIO()))


class RelayMeter(unittest.TestCase):
    @patch('model.http.client.HTTPConnection')
    def test_cumulative_usage_per_response(self, connection):
        server = ModelServer({'model': {'gateway': 'http://localhost', 'gateway_key': 'test',
                                        'route': 'test'}}, 'relay')
        self.addCleanup(server.close)
        for total in [30, 32]:
            # Split cumulative counts can repeat. Invalid later fields must not erase valid ones.
            data = [dict(choices=[], model='test', usage=dict(prompt_tokens=10, completion_tokens=1, total_tokens=11))]
            data.extend(dict(choices=[], usage=dict(completion_tokens=total - 10, total_tokens=total))
                        for _ in range(2))
            data.append(dict(choices=[dict(finish_reason='stop')], usage=dict(prompt_tokens=False, total_tokens=-1)))
            response = io.BytesIO(b''.join(b'data: ' + json.dumps(c).encode() + b'\n' for c in data))
            response.status = 200
            response.getheader = Mock(return_value='text/event-stream')
            connection.return_value.getresponse.return_value = response
            post(server, stream=True)
        self.assertEqual(server.usage, {'prompt_tokens': 20, 'completion_tokens': 42, 'total_tokens': 62})
        self.assertFalse(server.usage_missing)
        self.assertFalse(server.errors)

    @patch('model.http.client.HTTPConnection')
    def test_reported_zero_missing_fields_and_pending_response(self, connection):
        server = ModelServer({'model': {'gateway': 'http://localhost', 'gateway_key': '', 'route': 'test'}}, 'relay')
        self.addCleanup(server.close)

        def send(usage, stream=False):
            value = dict(choices=[dict(finish_reason='stop', message={}, delta={})], usage=usage)
            raw = json.dumps(value).encode()
            response = io.BytesIO(b'data: ' + raw + b'\n\n' if stream else raw)
            response.status, response.getheader = 200, Mock(return_value='application/json')

            def receive():
                self.assertTrue(server.usage_unknown)
                return response

            connection.return_value.getresponse.side_effect = receive
            post(server, stream=stream)

        with patch.object(server, 'relay_lock') as queue:
            queue.__enter__.side_effect = lambda: self.assertTrue(server.usage_unknown)
            send({'total_tokens': 18}, stream=True)
        self.assertEqual(server.usage, dict(prompt_tokens=None, completion_tokens=None, total_tokens=18))
        self.assertFalse(server.usage_unknown)
        send({'prompt_tokens': 0})
        self.assertEqual(server.usage, dict(prompt_tokens=0, completion_tokens=None, total_tokens=18))
        self.assertTrue(server.usage_unknown)
        send(dict(prompt_tokens=0, completion_tokens=0))
        self.assertEqual(server.usage, dict(prompt_tokens=0, completion_tokens=0, total_tokens=18))
        send('invalid')
        send(dict(prompt_tokens=True, completion_tokens=-1, total_tokens='18'), stream=True)
        self.assertEqual(server.usage, dict(prompt_tokens=0, completion_tokens=0, total_tokens=18))
        self.assertEqual(set(server.usage_missing), set(server.usage))
        self.assertFalse(server.errors)

    @patch('model.http.client.HTTPConnection')
    def test_only_current_agent_deltas_advance_wait(self, connection):
        server = ModelServer({'model': {'gateway': 'http://localhost', 'gateway_key': '', 'route': 'test'}}, 'relay')
        self.addCleanup(server.close)
        server.begin_turn()

        def frames():
            for when, delta in [(1, {'reasoning_content': 'x'}), (2, {'content': 'y'}),
                                (3, {'tool_calls': [{'function': {'name': 'draw', 'arguments': '{}'}}]}),
                                (4, {'content': '  '}), (5, {})]:
                clock.return_value = when
                yield b'data: ' + json.dumps({'choices': [{'delta': delta}]}).encode() + b'\n'
                self.assertEqual(server.last_progress.get(server.turn), min(when, 3) if agent else None)
            yield b': keep-alive\n'
            yield b'data: {"choices":[{"finish_reason":"tool_calls"}]}\n'
            yield b'data: [DONE]\n'

        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.__iter__ = lambda _: frames()
        with patch('model.time.monotonic') as clock:
            for agent in (False, True):
                post(server, agent=agent, stream=True)
        self.assertEqual(server.last_progress, {server.turn: 3})
        self.assertFalse(server.errors)

    @patch('model.http.client.HTTPConnection')
    def test_functional_requests_keep_reported_usage(self, connection):
        with patch.dict('os.environ', {'LOCALAPPDATA': '.'}, clear=True):
            model = load()['model']
        self.assertEqual(model['max_tokens'], 131072)
        self.assertNotIn('budget_tokens', model)
        server = ModelServer({'model': dict(model, gateway='http://localhost', gateway_key='', route='test')}, 'relay')
        self.addCleanup(server.close)
        usage = dict(prompt_tokens=100000, completion_tokens=10, total_tokens=100010)
        for reported in (usage, usage, None, usage):
            reply = dict(choices=[dict(finish_reason='stop', message=dict(content='ok'))])
            if reported:
                reply['usage'] = reported
            response = io.BytesIO(json.dumps(reply).encode())
            response.status, response.getheader = 200, Mock(return_value='application/json')
            connection.return_value.getresponse.return_value = response
            post(server, max_tokens=model['max_tokens'])
        requests = connection.return_value.request.call_args_list
        self.assertEqual([json.loads(call.args[2])['max_tokens'] for call in requests], [131072] * 4)
        self.assertEqual(server.usage['total_tokens'], 300030)
        self.assertTrue(server.usage_unknown)
        self.assertFalse(server.errors)


if __name__ == '__main__':
    unittest.main()
