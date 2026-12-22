import io
import json
import unittest
from unittest.mock import Mock, patch

from model import ModelServer


class RelayMeter(unittest.TestCase):
    @patch('model.http.client.HTTPConnection')
    def test_cumulative_usage_per_response(self, connection):
        server = ModelServer({'model': {'gateway': 'http://localhost', 'gateway_key': 'test',
                                        'route': 'test', 'budget_tokens': 2000}}, 'relay')
        self.addCleanup(server.close)
        handler = Mock(wfile=io.BytesIO())
        for total in [30, 32]:
            data = [dict(choices=[], model='test', usage={'total_tokens': n, 'prompt_tokens': 10,
                                                          'completion_tokens': n - 10}) for n in [11, total, total]]
            data.append(dict(choices=[dict(finish_reason='stop')]))
            response = io.BytesIO(b''.join(b'data: ' + json.dumps(c).encode() + b'\n' for c in data))
            response.status = 200
            response.getheader = Mock(return_value='text/event-stream')
            connection.return_value.getresponse.return_value = response
            server._relay(handler, {'_offered': [], 'stream': True})
        self.assertEqual(server.usage, {'prompt_tokens': 20, 'completion_tokens': 42, 'total_tokens': 62})


if __name__ == '__main__':
    unittest.main()
