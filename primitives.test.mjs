import test from 'node:test'
import assert from 'node:assert/strict'
import {renderSidebar, buttons, labelOf, findAll} from './ui-test-harness.mjs'

test('绘画工具、文件菜单和另存为使用宿主组件，颜色和粗细保留原生控件', () => {
  const seen = []
  const ui = renderSidebar({}, {onPrimitive:(name, props) => seen.push({name, props})})
  const click = label => {
    buttons(ui.getTree()).find(b => labelOf(b) === label).props.onClick({currentTarget:{focus(){}}})
    ui.rerender()
  }
  click('工具属性')
  for (const type of ['range','color'])assert.equal(findAll(ui.getTree(),n=>n.type==='input'&&n.props.type===type).length,1)
  click('更多操作')
  click('另存为')
  assert.deepEqual([...new Set(seen.map(x => x.name))].sort(), ['Button','Input','Menu','Modal','Tooltip'])
  const has = (name, key, value) => seen.some(x => x.name === name && x.props[key] === value)
  assert.ok(has('Button','aria-label','画笔'))
  assert.ok(has('Tooltip','label','画笔'))
  assert.ok(has('Menu','open',true))
  assert.ok(has('Modal','title','另存为'))
  assert.ok(has('Input','defaultValue','test 副本'))
  for (const type of ['range','color']) {
    assert.equal(has('Input','type',type), false)
  }
  ui.unmount()
})

test('客户端从宿主加载组件并注入绘画面板', async t => {
  const previous = globalThis.window
  t.after(() => {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  let factory
  globalThis.window = {__ModuleLoader__:{load:entry => { factory = entry.factory }}}
  await import('./client.js')
  const requested = new Set()
  const primitives = Object.fromEntries(['Button','Input','Menu','Modal','Tooltip'].map(name => [name, Symbol(name)]))
  const react = {
    createElement:(type, props, ...children) => ({type, props:props ?? {}, children}),
    useEffect(){}, useRef:current => ({current}), useState:value => [value, () => {}],
    useSyncExternalStore:(_, snapshot) => snapshot(),
  }
  const plugin = factory(id => {
    requested.add(id)
    if (id === 'react') return react
    assert.equal(id, '@deepseek-ai/dsh-client-ui-primitives/client')
    return primitives
  })
  const slots = {}
  plugin.apply({
    effect:fn => fn(),
    slots:{inject:(_, fn) => fn(), register:({name}, body) => { slots[name] = body }},
    sidebarRightTabs:{register(){}}, sidebarRight:{registerCloseHandler(){}},
  })
  assert.ok(requested.has('@deepseek-ai/dsh-client-ui-primitives/client'))
  const tree = slots['sidebar.right.pane.tab']({sessionId:'primitive-loader'})
  assert.ok(findAll(tree, n => n.type === primitives.Button && labelOf(n) === '画笔').length)
  assert.equal(findAll(tree, n => n.type === primitives.Menu).length, 3)
})

test('形状菜单选择后关闭，另存为通过宿主关闭回调恢复焦点', () => {
  let focused = 0
  let modal
  const ui = renderSidebar({}, {onPrimitive:(name, props) => {
    if (name === 'Modal') modal = props
  }})
  const click = label => {
    buttons(ui.getTree()).find(b => labelOf(b) === label).props.onClick({currentTarget:{focus(){focused++}}})
    ui.rerender()
  }
  click('形状')
  assert.equal(findAll(ui.getTree(), n => n.props.role === 'menu')[0].props['aria-label'], '形状菜单')
  const circle = buttons(ui.getTree()).find(b => labelOf(b) === '圆形')
  assert.equal(circle.props.role, 'menuitem')
  click('圆形')
  assert.equal(ui.s.tool, 'circle')
  assert.equal(findAll(ui.getTree(), n => n.props.role === 'menu').length, 0)
  click('更多操作')
  click('另存为')
  const before = focused
  modal.onClose()
  assert.equal(findAll(ui.rerender(), n => n.props.role === 'dialog').length, 0)
  assert.equal(focused, before + 1)
  ui.unmount()
})
