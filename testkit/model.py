"""OpenAI-compatible model endpoint for the test host.

scripted: each user turn gets a list of tool calls; they are returned one per agent request,
          then the turn ends with a short text reply. No network. A string argument "$last.a.b"
          is replaced with that field of the previous tool result (JSON), e.g. a document id.
          Requests that offer no tools (background helpers) get the short reply and keep the script.
relay:    requests are forwarded to the gateway with the configured route. Reported usage is recorded.
Both modes record every tool call the model made and the result the host returned.
"""
import http.client
import json
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

MODEL_ID = 'tt-model'
FINAL_TEXT = '好的，已完成。'


def canvas_result(text):
    # The host may append its sandbox notice after the inspected JSON.
    try:
        envelope, _ = json.JSONDecoder().raw_decode(text.lstrip())
        result = envelope.get('canvas') if isinstance(envelope, dict) else None
        if isinstance(result, dict) and (result.get('success') is True or result.get('error')):
            return json.dumps(result, ensure_ascii=False, separators=(',', ':'))
    except ValueError:
        pass
    return 'Error: missing canvas result: ' + text[:240]


def _has_output(delta):
    values = [delta.get(k) for k in ('reasoning_content', 'reasoning', 'content')]
    for call in delta.get('tool_calls') or []:
        fn = call.get('function') or {}
        values.extend((fn.get('name'), fn.get('arguments')))
    return any(isinstance(value, str) and value.strip() for value in values)


class ModelServer:
    def __init__(self, cfg, mode):
        if mode not in ('scripted', 'relay'):
            raise ValueError(mode)
        self.cfg, self.mode = cfg, mode
        self.lock = threading.Lock()
        self.relay_lock = threading.Lock()
        self._metered_requests = 0
        self._missing_usage = set()
        self.last_progress = {}  # turn -> monotonic time, never reasoning text
        self.turn = 0
        self.pending = []
        self.release_tool = threading.Event()
        self.calls = []        # every tool call: {turn, name, args, id, result}
        self.requests = 0
        self.usage = dict.fromkeys(('prompt_tokens', 'completion_tokens', 'total_tokens'),
                                   0 if mode == 'scripted' else None)
        self.offered = {}      # turn -> tool names offered to the agent
        self.snapshots = {}
        self.seen_result_ids = set()
        self.markers = ()
        self.finished = set()  # turns whose last agent response carried no tool call
        self.last_reply = ''
        self.errors = []
        self.models = set()
        self.allowed_tools = None
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                server._handle(self)

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def base_url(self):
        return f'http://127.0.0.1:{self.port}/v1'

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def begin_turn(self, script=(), markers=()):
        with self.lock:
            self.turn += 1
            self.seen_result_ids = set()
            self.last_reply = ''
            self.markers = tuple(markers)
            self.pending = [dict(step) for step in script]

    def turn_calls(self, turn=None):
        turn = self.turn if turn is None else turn
        return [c for c in self.calls if c['turn'] == turn]

    def _progress(self, turn):
        with self.lock:
            if turn == self.turn and turn not in self.finished:
                self.last_progress[turn] = time.monotonic()

    def _attach_results(self, messages):
        advanced = False
        by_id = {c['id']: c for c in self.calls}
        for m in messages:
            if m.get('role') == 'tool' and m.get('tool_call_id') in by_id:
                content = m.get('content')
                if isinstance(content, list):
                    content = ' '.join(p.get('text', '[' + p.get('type', '?') + ']') for p in content if isinstance(p, dict))
                call = by_id[m['tool_call_id']]
                if call['turn'] == self.turn and call['result'] is None:
                    advanced = True
                call['result'] = str(content) if content is not None else ''
                if call.get('transport') == 'run_code':
                    call['program_result'] = call['result']
                    call['result'] = canvas_result(call['program_result'])
        return advanced

    def _handle(self, h):
        if urlsplit(h.path).path != '/v1/chat/completions':
            h.send_error(404)
            return
        body = json.loads(h.rfile.read(int(h.headers.get('Content-Length') or 0)) or b'{}')
        if self.allowed_tools is not None:
            body['tools'] = [tool for tool in body.get('tools') or []
                             if tool.get('function', {}).get('name') in self.allowed_tools]
        with self.lock:
            self.requests += 1
            # A reply can arrive before _record. Keep only its ID for this turn's failure summary.
            self.seen_result_ids.update(
                m['tool_call_id'] for m in body.get('messages', [])
                if m.get('role') == 'tool' and m.get('tool_call_id'))
            turn = self.turn
            advanced = self._attach_results(body.get('messages', []))
            offered = {t.get('function', {}).get('name') for t in body.get('tools') or []}
            self.offered.setdefault(self.turn, set()).update(offered)
            # Retain counts only, never the prompt or the user's files.
            system = ' '.join(str(m.get('content', '')) for m in body.get('messages', [])
                              if m.get('role') == 'system')
            snapshots = self.snapshots.setdefault(self.turn, [])
            reminder = next((str(m.get('content', '')) for m in reversed(body.get('messages', []))
                             if m.get('role') == 'user' and '<system-reminder>' in str(m.get('content', ''))), '')
            snapshots.append({'step': len(snapshots)+1, 'tools': sorted(filter(None, offered)),
                              'views': [name for name, label in [('reading', 'PDF positions for the current user messages')]
                                        if label in reminder],
                              'system': {key: system.count(key) for key in self.markers}})
            body['_offered'] = offered
        try:
            if self.mode == 'scripted':
                self._scripted(h, body)
            else:
                if offered and advanced:
                    self._progress(turn)
                with self.relay_lock:
                    # DSH can send the next request on receiving the last SSE
                    # chunk, before the previous handler has recorded its calls.
                    with self.lock:
                        advanced = self._attach_results(body.get('messages', []))
                    if offered and advanced:
                        self._progress(turn)
                    body['_turn'] = turn
                    self._relay(h, body)
        except Exception as error:
            self.errors.append(f'{type(error).__name__}: {error}')
            try:
                h.send_error(502)
            except OSError:
                pass

    def _resolve(self, value):
        if isinstance(value, dict):
            return {k: self._resolve(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self._resolve(v) for v in value]
        if isinstance(value, str) and value.startswith('$last.'):
            last = next((c for c in reversed(self.calls) if c['result']), None)
            # DSH appends image metadata on a separate line to a JSON read result.
            raw = last['result'] if last else 'null'
            current, end = json.JSONDecoder().raw_decode(raw.lstrip())
            tail = raw.lstrip()[end:]
            if tail.strip() and not tail.startswith('\nImage "canvas.png" (sha256:'):
                raise ValueError('unexpected data after tool result')
            for key in value[len('$last.'):].split('.'):
                current = current[int(key)] if isinstance(current, list) else (current or {}).get(key)
            if current is None:
                raise ValueError(f'{value} not found in previous tool result')
            return current
        return value

    def _scripted(self, h, body):
        agent = bool(body['_offered'])
        with self.lock:
            turn = self.turn
            step = None
            if agent and self.pending:
                head = self.pending[0]
                last = self.calls[-1] if self.calls and self.calls[-1]['turn'] == turn else None
                polling = 'until' in head and last and last['name'] == head['tool'] and head.get('_tries')
                if polling and head['until'] not in (last['result'] or '') and head['_tries'] < head.get('max', 10):
                    step = head
                elif polling:
                    self.pending.pop(0)
                    head = self.pending[0] if self.pending else None
                    step = head
                else:
                    step = head
                if step is not None:
                    step['_tries'] = step.get('_tries', 0) + 1
                    if 'until' not in step:
                        self.pending.pop(0)
        if step and step.get('_tries', 1) > 1:
            time.sleep(step.get('interval_ms', 1000) / 1000)
        elif step and step.get('delay_ms'):
            time.sleep(step['delay_ms'] / 1000)
        nested = step and step['tool'] == 'drawing_canvas' and self.cfg.get('preset') == 'PTC 模式'
        if step and ('run_code' if nested else step['tool']) not in body['_offered']:
            self.errors.append(f'scripted tool {step["tool"]} not offered by host')
            step = None
        if step:
            call = {'turn': turn, 'id': 'call_' + uuid.uuid4().hex[:12], 'name': step['tool'],
                    'args': self._resolve(step.get('args', {})), 'result': None}
            if step.get('hold'):
                self.release_tool.clear()
            self.calls.append(call)
            if step.get('hold'):
                if not self.release_tool.wait(12):
                    self.errors.append('held model call timed out')
            name, args = call['name'], call['args']
            if nested:
                call['transport'] = name = 'run_code'
                args = {'description': 'Verify canvas action ' + args['action'],
                        'code': 'inspect(JSON.stringify({canvas:await tools.drawing_canvas(' +
                                json.dumps(args, ensure_ascii=False) + ')}))'}
            delta = {'role': 'assistant', 'content': None, 'tool_calls': [{
                'index': 0, 'id': call['id'], 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(args, ensure_ascii=False)}}]}
            finish = 'tool_calls'
        else:
            delta, finish = {'role': 'assistant', 'content': FINAL_TEXT}, 'stop'
            if agent:
                self.finished.add(turn)
        usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
        chunks = [{'choices': [{'index': 0, 'delta': delta, 'finish_reason': None}]},
                  {'choices': [{'index': 0, 'delta': {}, 'finish_reason': finish}]},
                  {'choices': [], 'usage': usage}]
        if not body.get('stream'):
            message = {k: v for k, v in delta.items() if v is not None}
            self._json(h, {'id': 'chatcmpl-tt', 'object': 'chat.completion', 'created': int(time.time()), 'model': MODEL_ID,
                           'choices': [{'index': 0, 'message': message, 'finish_reason': finish}], 'usage': usage})
            return
        h.send_response(200)
        h.send_header('Content-Type', 'text/event-stream')
        h.end_headers()
        for chunk in chunks:
            event = {'id': 'chatcmpl-tt', 'object': 'chat.completion.chunk', 'created': int(time.time()), 'model': MODEL_ID, **chunk}
            h.wfile.write(b'data: ' + json.dumps(event, ensure_ascii=False).encode() + b'\n\n')
        h.wfile.write(b'data: [DONE]\n\n')

    def _json(self, h, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        h.send_response(200)
        h.send_header('Content-Type', 'application/json')
        h.send_header('Content-Length', str(len(data)))
        h.end_headers()
        h.wfile.write(data)

    def _relay(self, h, body):
        model = self.cfg['model']
        turn = body.pop('_turn', self.turn)
        agent = bool(body.pop('_offered'))
        if agent and self.allowed_tools is not None:
            # The host builds tool instructions before this scenario filters its schemas.
            scope = '本次隔离测试只提供以下工具，忽略其他工具的使用说明。' + '、'.join(sorted(self.allowed_tools))
            body['messages'] = [{'role':'system', 'content':scope}, *body['messages']]
        body = {**body, 'model': model['route']}
        if body.get('stream'):
            body['stream_options'] = {'include_usage': True}
        target = urlsplit(model['gateway'])
        conn = http.client.HTTPConnection(target.hostname, target.port, timeout=300)
        reported = {}
        try:
            conn.request('POST', target.path.rstrip('/') + '/chat/completions', json.dumps(body).encode(),
                         {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + model['gateway_key']})
            response = conn.getresponse()
            h.send_response(response.status)
            h.send_header('Content-Type', response.getheader('Content-Type', 'application/json'))
            h.end_headers()
            if response.status != 200 or not body.get('stream'):
                data = response.read()
                if response.status == 200:
                    value = json.loads(data)
                    self._observe_usage(value.get('usage'), reported)
                    if self._gateway_error(value):
                        h.wfile.write(data)
                        return
                    if value.get('model'):
                        self.models.add(value['model'])
                    message = (value.get('choices') or [{}])[0].get('message', {})
                    tool_calls = message.get('tool_calls') or []
                    if agent and _has_output(message):
                        self._progress(turn)
                    blocked = [tc['function']['name'] for tc in tool_calls
                               if self.allowed_tools is not None and tc['function']['name'] not in self.allowed_tools]
                    if blocked:
                        self.errors.append('blocked disallowed tool call: ' + ', '.join(blocked))
                        value['choices'][0]['message'] = {'role':'assistant','content':'此验收场景已阻止未列入许可范围的工具。'}
                        value['choices'][0]['finish_reason'] = 'stop'
                        tool_calls = []
                    else:
                        for tc in tool_calls:
                            self._record(turn, tc['id'], tc['function']['name'], tc['function'].get('arguments'))
                    h.wfile.write(json.dumps(value, ensure_ascii=False).encode())
                    if not tool_calls and agent:
                        self.last_reply = value['choices'][0]['message'].get('content') or ''
                        self.finished.add(turn)
                else:
                    self.errors.append(f'gateway HTTP {response.status}')
                    try:
                        value = json.loads(data)
                    except (ValueError, RecursionError):
                        value = None
                    if isinstance(value, dict):
                        self._observe_usage(value.get('usage'), reported)
                    h.wfile.write(data)
                return
            calls = {}
            buffered = []
            reply = []
            failed = False
            finished = False
            for raw in response:
                if self.allowed_tools is None:
                    h.wfile.write(raw)
                    h.wfile.flush()
                else:
                    buffered.append(raw)
                line = raw.strip()
                if not line.startswith(b'data:') or line[5:].strip() == b'[DONE]':
                    continue
                chunk = json.loads(line[5:])
                if self._gateway_error(chunk):
                    failed = True
                self._observe_usage(chunk.get('usage'), reported)
                if chunk.get('model'):
                    self.models.add(chunk['model'])
                for choice in chunk.get('choices') or []:
                    finished |= choice.get('finish_reason') in ('stop', 'tool_calls')
                    if agent and choice.get('index', 0) == 0:
                        delta = choice.get('delta') or {}
                        if _has_output(delta):
                            self._progress(turn)
                        reply.append(delta.get('content') or '')
                    for tc in (choice.get('delta') or {}).get('tool_calls') or []:
                        slot = calls.setdefault(tc.get('index', 0), {'id': None, 'name': '', 'args': ''})
                        slot['id'] = tc.get('id') or slot['id']
                        fn = tc.get('function') or {}
                        slot['name'] += fn.get('name') or ''
                        slot['args'] += fn.get('arguments') or ''
            if failed or not finished:
                if not failed:
                    self.errors.append('gateway stream ended without a finish reason')
                if self.allowed_tools is not None:
                    h.wfile.write(b'data: [DONE]\n\n')
                return
            blocked = [slot['name'] for slot in calls.values()
                       if self.allowed_tools is not None and slot['name'] not in self.allowed_tools]
            if blocked:
                self.errors.append('blocked disallowed tool call: ' + ', '.join(blocked))
                event = {'choices':[{'index':0,'delta':{'role':'assistant','content':'此验收场景已阻止未列入许可范围的工具。'},'finish_reason':'stop'}]}
                h.wfile.write(b'data: ' + json.dumps(event,ensure_ascii=False).encode() + b'\n\n')
                h.wfile.write(b'data: [DONE]\n\n')
            else:
                for raw in buffered:
                    h.wfile.write(raw)
                    h.wfile.flush()
                for slot in calls.values():
                    self._record(turn, slot['id'], slot['name'], slot['args'])
            if agent and (not calls or blocked):
                self.last_reply = '' if blocked else ''.join(reply)
                self.finished.add(turn)
        finally:
            conn.close()
            if 'total_tokens' not in reported and 'prompt_tokens' in reported and 'completion_tokens' in reported:
                reported['total_tokens'] = reported['prompt_tokens'] + reported['completion_tokens']
            with self.lock:
                self._metered_requests += 1
                self._missing_usage.update(self.usage.keys() - reported.keys())
                # Publish a new subtotal so late replies cannot mutate an earlier snapshot.
                self.usage = {key: (value or 0) + reported[key] if key in reported else value
                              for key, value in self.usage.items()}

    def _gateway_error(self, value):
        error = value.get('error')
        for choice in value.get('choices') or []:
            error = error or choice.get('error') or (choice.get('delta') or {}).get('error')
            if choice.get('finish_reason') in ('error', 'length', 'content_filter') and not error:
                error = {'code':choice['finish_reason']}
        if not error:
            return False
        code = str(error.get('code') or error.get('type') or 'unknown') if isinstance(error, dict) else 'unknown'
        if 'concurrency_limit' in str(error):
            code = 'concurrency_limit'
        self.errors.append('gateway error: ' + code[:64])
        return True

    @property
    def usage_missing(self):
        # An accepted request can still be waiting for the relay lock at close().
        pending = self.mode == 'relay' and self._metered_requests < self.requests
        return set(self.usage) if pending else self._missing_usage

    @property
    def usage_unknown(self):
        return 'total_tokens' in self.usage_missing

    def _observe_usage(self, usage, reported):
        # A stream can repeat or split cumulative counts. Keep the last valid value per field.
        if isinstance(usage, dict):
            for key in self.usage:
                value = usage.get(key)
                if type(value) is int and value >= 0:
                    reported[key] = value

    def _record(self, turn, call_id, name, arguments):
        try:
            args = json.loads(arguments) if arguments else {}
        except json.JSONDecodeError:
            args = {'_raw': arguments}
        with self.lock:
            self.calls.append({'turn': turn, 'id': call_id, 'name': name, 'args': args, 'result': None})
