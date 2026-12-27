import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createDrawingModel } from '../../state.mjs'
import { fromSVG, toSVG } from '../../model.mjs'
import { namespace, translate } from '../../drawing-locale.mjs'

// Extend only the offline harness in memory. Keep the production component, event
// handlers and translation module intact. The stock harness omits the locale argument.
const harness = new URL('../../ui-test-harness.mjs', import.meta.url)
const source = (await readFile(harness, 'utf8'))
  .replace("'./ui.mjs'", JSON.stringify(new URL('./ui.mjs', harness).href))
  .replace('{}, primitives)', '{}, primitives, options.locale)')
  .replace('focus() {}', 'focus() { this.focused = true }')
const { renderSidebar, findAll, labelOf } = await import(
  'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
)

export function sidebar(t, state = {}) {
  const files = new Map(), writes = [], commits = []
  let language = 'zh'
  const locale = {
    getSnapshot: () => ({ active: language }),
    bind(name) {
      assert.equal(name, namespace)
      return (key, args) => translate(null, language)(key, args)
    },
  }
  let timer
  const model = createDrawingModel('product', {
    sessionRoot: 'product',
    schedule(fn, ms) { return timer = { fn, ms } },
    cancel(id) { if (timer === id) timer = undefined },
    backend: {
      async call(action, data) {
        if (action === 'roots') return { roots: ['product'] }
        if (action === 'view' || action === 'stop') return {}
        if (action === 'load') {
          const file = files.get(data.path)
          return { document: fromSVG(file.svg), version: file.version }
        }
        assert.equal(action, 'save')
        const file = { svg: toSVG(data.document), version: String(writes.length + 1) }
        writes.push(data.path)
        files.set(data.path, file)
        return { version: file.version }
      },
    },
  })
  model.set({ tool: 'text', ...state })
  const ui = renderSidebar({}, { locale, model: {
    ...model,
    commit(doc, tool) {
      commits.push(doc)
      return model.commit(doc, tool)
    },
  } })
  // The stock renderer spreads model options. Reattach the live getters after mount.
  Object.defineProperties(ui.m, {
    s: { get: () => model.s },
    doc: { get: () => model.doc },
  })
  t.after(async () => { ui.unmount(); await model.dispose() })
  const all = predicate => findAll(ui.rerender(), predicate)
  function one(predicate, name) {
    const matches = all(predicate)
    assert.equal(matches.length, 1, name)
    return matches[0].props
  }
  const tag = type => one(n => n.type === type, type)
  const byClass = name => one(n => n.props.className === name, name)
  const button = label => one(n => n.type === 'button' && labelOf(n) === label, label)
  const currentTarget = ui.fakes.find(el => el.className === 'dd-workspace')
  const event = (clientX, clientY) => ({
    button: 0, pointerId: 1, currentTarget, clientX, clientY,
    target: { closest: selector => selector === '[data-canvas]' ? {} : null },
    preventDefault() {}, stopPropagation() {},
  })
  const down = (x, y, control = tag('main')) => control.onPointerDown(event(x, y))
  const move = (x, y) => tag('main').onPointerMove(event(x, y))
  const up = (x, y) => tag('main').onPointerUp(event(x, y))
  function drag(x, y, endX = x, endY = y, control) {
    down(x, y, control)
    move(endX, endY)
    up(endX, endY)
  }
  function click(label) {
    const control = button(label)
    assert.ok(!control.disabled, label)
    control.onClick(event())
  }
  function key(key, modifiers = {}) {
    let prevented = false
    tag('section').onKeyDown({ ...event(), key, ...modifiers, preventDefault() { prevented = true } })
    return prevented
  }
  key('0', { ctrlKey: true })
  return {
    workspace: currentTarget, model, files, writes, commits, all, one, tag, byClass, button, click, down, move, up, drag, key,
    async autosave() {
      assert.equal(timer?.ms, 700)
      const { fn } = timer
      timer = undefined
      fn()
      await new Promise(resolve => setImmediate(resolve))
    },
    language: value => { language = value },
    handle: dir => one(n => n.props['data-dir'] === dir, dir),
    type: value => tag('textarea').onChange({ target: { value } }),
    input: () => tag('textarea'),
    status: () => byClass('dd-status')['aria-label'],
  }
}
