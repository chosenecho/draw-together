"""Isolated real Web host. Use actual pointer and keyboard input before inspecting focus."""
import json
import re
import time
import struct
from playwright.sync_api import sync_playwright, expect
import config
from host import Host
from model import ModelServer
from scenario import Session


def run():
    cfg = config.load()
    cfg['host']['first_port'] = 19340
    out = config.ROOT / 'testkit-results-text' / str(time.time_ns())
    out.mkdir(parents=True)
    print(out, flush=True)
    model = ModelServer(cfg, 'scripted')
    host = Host(cfg, out / 'host', ['drawing'], model.base_url)
    session = Session(cfg, 'L3', {}, out)
    report = {'dsh': cfg['runtime']['dsh'], 'errors': [], 'checks': []}
    try:
        host.prepare()
        report['candidate'] = host.builds
        host.start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(locale='zh-CN', viewport={'width':1440,'height':900})
            page.set_default_timeout(6000)
            page.on('pageerror', lambda e: report['errors'].append(str(e)))
            session._open(page, host)
            result = session._step(page, host, model, 1, dict(say='请新建一幅空白画。', script=[
                dict(tool='drawing_canvas', args=dict(action='new'))], expect=dict(canvas=[dict(objects=0)])))
            assert result['status']=='pass',result['reason']
            canvas = page.locator('[data-canvas]').first
            editor = page.locator('.dd-editor textarea')
            work = page.locator('.dsh-drawing').first
            def click(name):
                work.get_by_role('button',name=name,exact=True).first.click()
            def menu(name):
                click('更多操作')
                page.get_by_role('menuitem',name=name,exact=True).first.click()
            def check(name):
                print(name, flush=True)
                work.screenshot(path=out/(name+'.png'))
                report['checks'].append(name)
                (out/'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2),encoding='utf8')
            def point(x,y):
                b=canvas.bounding_box()
                return b['x']+b['width']*x,b['y']+b['height']*y
            def drag(a,b):
                page.mouse.move(*a)
                page.mouse.down()
                page.mouse.move(*b,steps=8)
                page.mouse.up()
            def shift(el,x,y):
                b=el.bounding_box()
                a=b['x']+b['width']*.28,b['y']+b['height']/2
                drag(a,(a[0]+x,a[1]+y))
            try:
                check('start')
                click('文本框')
                page.mouse.click(*point(.18,.2))
                page.keyboard.type('abc')
                expect(editor).to_be_focused()
                expect(editor).to_have_value('abc')
                page.keyboard.press('Enter')
                page.keyboard.insert_text('海风实验')
                expect(editor).to_have_value('abc\n海风实验')
                check('first-key')
                before=editor.bounding_box()
                shift(page.locator('.dd-handle[data-dir=se]'),65,40)
                after=editor.bounding_box()
                assert abs(after['width']-before['width']-65)<2 and after['height']>before['height']+37,(before,after)
                shift(page.locator('.dd-edge.n'),40,25)
                moved=editor.bounding_box()
                assert abs(moved['x']-after['x']-40)<2,(moved,after)
                click('增大字号')
                click('文字颜色')
                click('颜色 #ef4444')
                check('moved')
                click('完成')
                text=canvas.locator('text')
                expect(text).to_have_attribute('fill','#ef4444')
                expect(text.locator('tspan')).to_have_count(2)
                page.keyboard.press('Control+z')
                expect(text).to_have_count(0)
                page.keyboard.press('Control+y')
                expect(text).to_have_count(1)
                click('保存作品')
                page.wait_for_timeout(1100)
                file=next((host.work/'drawings').glob('*.svg'))
                original=file.read_text(encoding='utf8')
                assert 'abc' in original and '海风实验' in original and 'data-width' in original
                check('history-save')
                menu('另存为')
                name=page.get_by_role('textbox',name='另存为')
                name.fill(file.name)
                name.press('Enter')
                page.get_by_text('该名称已存在，请换一个名称。').first.wait_for()
                page.keyboard.press('Escape')
                assert '已保存' in work.inner_text() and file.read_text(encoding='utf8')==original
                menu('另存为')
                name=page.get_by_role('textbox',name='另存为')
                name.fill('../越界.svg')
                name.press('Enter')
                page.get_by_text(re.compile('请输入 SVG 文件名')).first.wait_for()
                page.keyboard.press('Escape')
                click('画笔')
                drag(point(.12,.8),point(.42,.81))
                page.wait_for_timeout(1500)
                assert '<path' in file.read_text(encoding='utf8')
                click('保存作品')
                page.wait_for_timeout(600)
                assert '<path' in file.read_text(encoding='utf8') and '海风实验' in file.read_text(encoding='utf8')
                assert '请输入 SVG' not in work.inner_text() and '已保存' in work.inner_text()
                check('save-as-cancel')
                for fmt in ['SVG','PNG']:
                    with page.expect_download() as download:
                        menu('导出 '+fmt)
                    dest=out/('export.'+fmt.lower())
                    download.value.save_as(dest)
                    if fmt=='PNG':
                        assert struct.unpack('>II',dest.read_bytes()[16:24])==(1200,800)
                    else:
                        assert '海风实验' in dest.read_text(encoding='utf8') and 'dd-editor' not in dest.read_text(encoding='utf8')
                menu('另存为')
                name.fill('text-copy.svg')
                name.press('Enter')
                copy=host.work/'drawings/text-copy.svg'
                expect(name).not_to_be_visible()
                assert copy.read_bytes()==file.read_bytes()
                check('save-copy')
                menu('新建作品')
                expect(text).to_have_count(0)
                menu('打开作品')
                card=page.locator('.dd-grid button').first
                card.click()
                expect(text).to_have_count(0)
                page.keyboard.press('Enter')
                expect(text).to_have_count(1)
                click('文本框')
                text.locator('tspan').first.click()
                expect(editor).to_have_value('abc\n海风实验')
                page.keyboard.type('!')
                page.keyboard.press('Escape')
                expect(text).to_have_text('abc海风实验')
                text.locator('tspan').first.click()
                click('删除文本框')
                expect(text).to_have_count(0)
                page.keyboard.press('Control+z')
                expect(text).to_have_count(1)
                check('reopen-delete-undo')
                click('画笔')
                text.locator('tspan').first.dblclick()
                expect(editor).to_have_value('abc\n海风实验')
                page.keyboard.press('Escape')
                expect(canvas.locator('path')).to_have_count(1)
                click('文本框')
                click('缩放比例')
                page.get_by_role('menuitem', name='100%', exact=True).click()
                page.mouse.move(1100,440)
                page.mouse.wheel(-120,-50)
                page.wait_for_timeout(250)
                text.locator('tspan').first.click()
                before=editor.bounding_box()
                shift(page.locator('.dd-edge.n'),20,15)
                after=editor.bounding_box()
                assert abs(after['x']-before['x']-20)<2
                check('pan-100')
                page.keyboard.press('Escape')
                click('放大')
                page.wait_for_timeout(200)
                text.locator('tspan').first.click()
                before=editor.bounding_box()
                shift(page.locator('.dd-handle[data-dir=w]'),30,0)
                after=editor.bounding_box()
                assert abs(after['width']-before['width']+30)<2
                check('pan-120')
                page.keyboard.press('Escape')
                click('适应画布')
                page.emulate_media(color_scheme='dark')
                page.wait_for_timeout(450)
                check('dark')
                page.set_viewport_size({'width':310,'height':760})
                page.wait_for_timeout(650)
                drag(point(.87,.86),point(.15,.66))
                page.keyboard.type('xyz')
                expect(editor).to_have_value('xyz')
                expect(editor).to_be_focused()
                assert work.evaluate('el=>el.scrollWidth<=el.clientWidth')
                check('narrow-reverse')
                page.keyboard.press('Control+Enter')
                expect(text).to_have_count(2)
                page.mouse.click(*point(.05,.06))
                page.keyboard.type('A')
                expect(editor).to_have_value('A')
                page.keyboard.press('Escape')
                expect(text).to_have_count(2)
                page.wait_for_timeout(1200)
                english=browser.new_page(storage_state=page.context.storage_state(),locale='en-US',color_scheme='dark',viewport={'width':1440,'height':900})
                english.on('pageerror',lambda e: report['errors'].append(str(e)))
                english.goto(host.url,wait_until='domcontentloaded')
                panel=english.locator('.dsh-drawing').first
                english.set_default_timeout(15000)
                for _ in range(60):
                    if panel.is_visible():
                        break
                    for pattern in ['^Continue$', '^Open right sidebar$', '^Drawing$']:
                        action=english.get_by_role('button',name=re.compile(pattern,re.I)).first
                        if action.is_visible() and action.is_enabled():
                            action.click()
                            break
                    else:
                        entry=english.get_by_text('Drawing',exact=True).first
                        if entry.is_visible():
                            entry.click()
                    english.wait_for_timeout(500)
                english.screenshot(path=out/'english-entry.png')
                panel.wait_for(timeout=10000)
                expect(panel.get_by_role('button',name='Text box',exact=True)).to_be_visible()
                panel.get_by_role('button',name='More actions').click()
                expect(english.get_by_role('menuitem',name='Save as',exact=True)).to_be_visible()
                english.screenshot(path=out/'english.png')
                report['checks'].append('english')
                assert not report['errors'],report['errors']
                report['status']='pass'
                check('final')
            except Exception:
                if 'english' in locals():
                    english.screenshot(path=out/'english-failure.png')
                page.screenshot(path=out/'failure.png')
                print(work.inner_text(),report['errors'],flush=True)
                raise
            finally:
                browser.close()
    finally:
        host.stop()
        model.close()


if __name__=='__main__':
    run()
