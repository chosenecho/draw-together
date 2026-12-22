"""DC-02: close the last Web page before allowing any canvas call."""
import json
import re
import time
from playwright.sync_api import sync_playwright
import config
from host import Host
from model import ModelServer
from scenario import Session


def wait_until(check, model, deadline=60):
    end = time.monotonic() + deadline
    while time.monotonic() < end:
        if model.errors:
            raise AssertionError(model.errors[0])
        if check():
            return
        time.sleep(.05)
    raise AssertionError('model did not reach the expected boundary')


def run():
    cfg = config.load()
    out = config.ROOT / 'testkit-results-background' / str(time.time_ns())
    model = ModelServer(cfg, 'scripted')
    model.allowed_tools = {'drawing_canvas'}
    host = Host(cfg, out / 'host', ['drawing'], model.base_url)
    session = Session(cfg, 'L3', {}, out)
    try:
        host.prepare()
        host.start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            context = browser.new_context(locale='zh-CN')
            page = context.new_page()
            session._open(page, host)
            objects = [dict(type='circle', x=180, y=300, r=95, fill='#16a34a'),
                       dict(type='text', x=320, y=300, text='春天 Spring', fill='#123456')]
            actions = [dict(action='new'), dict(action='draw', objects=objects),
                       dict(action='read', labels=True, full=True),
                       dict(action='update', id='$last.objects.0.id', changes={'fill': '#112233'}),
                       dict(action='save', path='drawings/background.svg')]
            model.begin_turn([dict(tool='drawing_canvas', args=a, hold=i == 0) for i, a in enumerate(actions)])
            page.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务')).fill('画圆和春天，并保存')
            page.get_by_role('button', name='发送消息', exact=True).click()
            wait_until(lambda: model.turn_calls(), model)
            page.close()
            assert not context.pages
            model.release_tool.set()
            wait_until(lambda: model.turn in model.finished, model)
            assert not context.pages and host.proc.poll() is None
            calls = model.turn_calls()
            assert len(calls) == len(actions) and all('"success":true' in c['result'] for c in calls), calls
            assert all('"visible":false' in calls[i]['result'] for i in (0,2))
            assert 'canvas.png' in calls[2]['result'] and '"total":2' in calls[2]['result']
            svg = (host.work / 'drawings/background.svg').read_text(encoding='utf8')
            assert svg.count('<circle ') == 1 and '#112233' in svg and '春天 Spring' in svg
            report = dict(status='pass', builds=host.builds, dsh=cfg['runtime']['dsh'], pages=0, calls=calls)
            (out / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
            print('PASS DC-02', out)
            browser.close()
    finally:
        host.stop()
        model.close()


if __name__ == '__main__':
    run()
