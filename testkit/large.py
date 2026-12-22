"""DC-08: large SVG through real DSH, renderer lifetime, reconnect after idle."""
import json
import re
import time

import psutil
from playwright.sync_api import sync_playwright
import config
from host import Host
from model import ModelServer
from scenario import Session


def run():
    cfg = config.load()
    out = config.ROOT / 'testkit-results-large' / str(time.time_ns())
    model = ModelServer(cfg, 'scripted')
    model.allowed_tools = {'drawing_canvas'}
    host = Host(cfg, out / 'host', ['drawing'], model.base_url)
    session = Session(cfg, 'L3', {}, out)
    try:
        host.prepare()
        print(out, flush=True)
        folder = host.work / 'drawings'
        folder.mkdir(exist_ok=True)
        path = folder / 'large.svg'
        shapes = ''.join(f'<circle id="o{i}" cx="{i%100*10}" cy="{i//100*7}" r="3" fill="#132644"/>' for i in range(10000))
        path.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">'+shapes+'</svg>', encoding='utf8')
        host.start()
        proc = psutil.Process(host.proc.pid)
        samples = []
        start = time.monotonic()

        def sample():
            children = []
            for child in proc.children(recursive=True):
                try:
                    if child.name().lower() in ('chrome.exe','msedge.exe','chrome','chromium'):
                        children.append(child.memory_info().rss)
                except psutil.Error:
                    pass
            samples.append(dict(seconds=round(time.monotonic()-start,2), host=proc.memory_info().rss,
                                processes=len(children), renderer=sum(children)))

        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            context = browser.new_context(locale='zh-CN')
            page = context.new_page()
            session._open(page, host)
            actions = [dict(action='open',path='drawings/large.svg'),dict(action='read',limit=3),
                       dict(action='update',id='o0',changes={'fill':'#ee4400'}),
                       dict(action='read',region=[0,0,120,120],labels=True,limit=3),
                       dict(action='export',format='png'),dict(action='save')]
            model.begin_turn([dict(tool='drawing_canvas',args=a,hold=i==0) for i,a in enumerate(actions)])
            page.get_by_role('textbox',name=re.compile('描述你想要构建|发消息或创建任务')).fill('大画布压力')
            page.get_by_role('button',name='发送消息',exact=True).click()
            while not model.turn_calls() and time.monotonic()-start < 75:
                page.wait_for_timeout(100)
            assert model.turn_calls()
            page.close()
            model.release_tool.set()
            while model.turn not in model.finished and time.monotonic()-start < 150 and not model.errors:
                sample()
                time.sleep(.2)
            calls=model.turn_calls()
            report=dict(build=host.builds, samples=samples, calls=calls, errors=model.errors)
            def save():
                (out/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
            save()
            assert len(calls)==len(actions) and all('"success":true' in str(c['result']) for c in calls),str(calls)[-650:]
            assert '"total":10000' in calls[1]['result']
            assert all('"visible":false' in calls[i]['result'] for i in (0,1,3))
            assert '"downloadStarted":false' in calls[4]['result']
            assert path.read_bytes().count(b'<circle ')==10000 and b'#ee4400' in path.read_bytes()
            report['svgBytes']=path.stat().st_size
            print('large actions passed',flush=True)
            for _ in range(81):
                time.sleep(1)
                sample()
                save()
            assert max(s['processes'] for s in samples)>0 and samples[-1]['processes']==0
            page=context.new_page()
            page.goto(host.url,wait_until='domcontentloaded')

            model.begin_turn([dict(tool='drawing_canvas',args=dict(action='state',limit=1))])
            session._say(page,host,model,'再次查看')
            page.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===10000",timeout=60000)
            assert page.locator('[data-id="o0"]').first.get_attribute('fill')=='#ee4400'
            page.screenshot(path=out/'reopen.png')
            report.update(status='pass', reloaded=model.turn_calls())
            save()
            print('PASS',out)
    finally:
        host.stop()
        model.close()


if __name__=='__main__':
    run()
