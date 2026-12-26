"""Current package only: hard stop, restart, two windows and interrupted inputs."""
import json
import re
import time
from playwright.sync_api import sync_playwright
import config
from background import wait_until
from host import Host
from model import ModelServer
from scenario import Session


def run():
    cfg = config.load()
    out = config.ROOT / 'testkit-results-recovery' / str(time.time_ns())
    out.mkdir(parents=True)
    print(out, flush=True)
    model = ModelServer(cfg, 'scripted')
    model.allowed_tools = {'drawing_canvas'}
    host = Host(cfg, out / 'host', ['drawing'], model.base_url)
    session = Session(cfg, 'L3', {}, out)
    try:
        host.prepare()
        report = dict(candidate=host.builds,dsh=cfg['runtime']['dsh'])
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            context = browser.new_context(locale='zh-CN', viewport={'width':1500,'height':950})
            page = context.new_page()
            page.set_default_timeout(10000)

            def turn(p, actions):
                model.begin_turn([dict(tool='drawing_canvas', args=a) for a in actions])
                p.get_by_role('textbox', name=re.compile('描述你想要构建|发消息或创建任务')).fill('恢复测试')
                p.get_by_role('button', name='发送消息', exact=True).click()
                wait_until(lambda: model.turn in model.finished, model)
                calls = model.turn_calls()
                assert len(calls)==len(actions) and all('"success":true' in c['result'] for c in calls), str(calls)[:600]
                p.wait_for_timeout(2200)
                p.get_by_text('AI 正在绘画',exact=True).first.wait_for(state='hidden')

            def stroke(p):
                b = p.get_by_role('img', name='绘画画布').first.bounding_box()
                p.mouse.move(b['x']+.18*b['width'], b['y']+.55*b['height'])
                p.mouse.down()
                p.mouse.move(b['x']+.6*b['width'], b['y']+.72*b['height'], steps=6)
                p.mouse.up()

            def record(name):
                report[name] = session._canvas_objects(page)
                page.screenshot(path=out / (name+'.png'))
                (out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
                print(name,len(report[name]),flush=True)

            host.start()
            cfg['host']['first_port']=int(host.url.split(':')[2].split('/')[0])
            session._open(page,host)
            turn(page,[dict(action='new'),dict(action='draw',objects=[dict(type='circle',x=300,y=320,r=80,fill='#112233')]),
                       dict(action='save',path='drawings/original.svg')])
            file = host.work/'drawings/original.svg'
            saved = file.read_bytes()
            assert b'#112233' in saved
            (host.work/'drawings/saved.svg').write_bytes(saved)
            external = saved.replace(b'#112233',b'#abcdef')
            file.write_bytes(external)
            page.wait_for_timeout(500)
            stroke(page)
            page.wait_for_timeout(1700)
            print(page.locator('.dsh-drawing').inner_text(),flush=True)
            page.get_by_text('已在别处修改，另存为可保留两份作品').first.wait_for()
            record('conflict')
            assert len(report['conflict'])==2
            sockets=[]
            def intercept(ws):
                sockets.append((ws,ws.connect_to_server()))

            def another(route=False):
                p=context.new_page()
                if route: p.route_web_socket('**/*',intercept)
                p.goto(host.url,wait_until='domcontentloaded')
                p.locator('.dd-workspace').first.wait_for(timeout=35000)
                p.wait_for_timeout(1200)
                return p

            def choose(index):
                page.get_by_role('button',name=re.compile('找回草稿')).first.click()
                page.get_by_role('menuitem',name=re.compile(f'^{index} ·')).first.click()
                page.wait_for_timeout(700)

            def restart(stage):
                host.stop()
                page.goto('about:blank')
                host.start()
                page.goto(host.url,wait_until='domcontentloaded')
                page.locator('.dd-workspace').first.wait_for(timeout=35000)
                page.get_by_text('已恢复草稿，请核对后保存',exact=False).first.wait_for(timeout=20000)
                record(stage)

            restart('restored-conflict')
            assert report['restored-conflict']==report['conflict']
            page.get_by_text('已在别处修改，另存为可保留两份作品').first.wait_for()
            assert file.read_bytes()==external
            page.get_by_role('button',name='另存为',exact=True).first.click()
            page.get_by_role('textbox',name='另存为').fill('copy.svg')
            page.get_by_role('dialog',name='另存为').get_by_role('button',name='保存',exact=True).click()
            copy=host.work/'drawings/copy.svg'
            page.wait_for_timeout(1500)
            print(page.locator('.dsh-drawing').inner_text(),flush=True)
            wait_until(copy.exists,model,8)
            assert b'<path' in copy.read_bytes()
            stroke(page)
            page.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===3")
            pending="""async () => {
              const db=await new Promise(resolve=>{const req=indexedDB.open('dsh-drawing-input-v2');req.onsuccess=()=>resolve(req.result)})
              const request=db.transaction('inputs').objectStore('inputs').count()
              return new Promise(resolve=>{request.onsuccess=()=>{db.close();resolve(request.result)}})
            }"""
            page.wait_for_function("async()=>await ("+pending+")()===0")
            before=copy.read_bytes()
            host.proc.kill()
            host.proc.wait(timeout=10)
            restart('crash')
            assert len(report['crash'])==3 and copy.read_bytes()==before
            assert file.read_bytes()==external
            assert before.count(b'<path')==1
            page.get_by_role('button',name='保存作品',exact=True).click()
            page.wait_for_timeout(1200)
            assert copy.read_bytes().count(b'<path')==2
            other=another(True)
            other.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===3",timeout=35000)
            report['second-window']=session._canvas_objects(other)
            record('primary-window')
            assert report['second-window']==report['crash'],report['second-window']
            stroke(other)
            page.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===4")
            record('multi')
            assert sockets
            initial=len(sockets)
            for ws,server in list(sockets):
                ws.close(code=1001)
                server.close(code=1001)
            other.wait_for_timeout(2500)
            stroke(page)
            other.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===5",timeout=35000)
            report['peer']=session._canvas_objects(other)
            print('connections',initial,len(sockets),'peer',len(report['peer']),flush=True)
            report['socketCounts']=[initial,len(sockets)]
            record('reconnect')
            other.close()
            page.wait_for_timeout(1800)
            # Two different real pointer gestures interrupted before pointer-up.
            for row in (.25,.75):
                tab=another()
                tab.wait_for_function("document.querySelectorAll('.dd-workspace [data-id]').length===5")
                b=tab.get_by_role('img',name='绘画画布').first.bounding_box()
                tab.mouse.move(b['x']+b['width']*.22,b['y']+b['height']*row)
                tab.mouse.down()
                tab.mouse.move(b['x']+b['width']*.78,b['y']+b['height']*row,steps=4)
                tab.wait_for_timeout(400)
                tab.close()
            assert page.evaluate(pending)==2
            page.reload(wait_until='domcontentloaded')
            page.get_by_role('button',name='找回草稿（2）').wait_for(timeout=25000)
            assert session._canvas_objects(page)==report['reconnect']
            page.wait_for_timeout(16000)  # stale hand leases must expire
            choose(1)
            record('first-recovery')
            assert len(report['first-recovery'])==6 and page.evaluate(pending)==1
            choose(1)
            assert session._canvas_objects(page)==report['first-recovery'] and page.evaluate(pending)==1
            page.get_by_role('button',name='保存作品',exact=True).click()
            page.wait_for_timeout(1400)
            assert copy.read_bytes().count(b'<path')==5
            choose(1)
            record('second-recovery')
            assert len(report['second-recovery'])==6 and page.evaluate(pending)==0
            assert report['first-recovery'][-1]['d']!=report['second-recovery'][-1]['d']
            page.get_by_role('button',name='保存作品',exact=True).click()
            page.get_by_text('已在别处修改，另存为可保留两份作品').first.wait_for()
            assert file.read_bytes()==external and (host.work/'drawings/saved.svg').read_bytes()==saved
            assert report['peer']==report['reconnect']
            assert len(sockets)>initial
            report['status']='pass'
            record('final')
            print('PASS',out)
    finally:
        host.stop()
        model.close()


if __name__=='__main__':
    run()
