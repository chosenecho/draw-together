import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderSidebar, findAll, textOf, footerOf, buttons, labelOf} from './ui-test-harness.mjs'

// Wheel over the artboard is the drawing pan/zoom gesture. It must be consumed at the workspace
// through a non-passive native listener; otherwise the browser also scrolls document-level
// overflow behind the panel. These tests render the real Body component and run its effects, then
// drive the registered native listener and the React wheel handler.

function artboard(overrides = {}) {
  const harness = renderSidebar(overrides)
  const workspace = harness.fakes.find(el => el.className === 'dd-workspace')
  assert.ok(workspace, 'workspace element is mounted and receives the host ref')
  const canvas = () => findAll(harness.getTree(), n => n.type === 'svg' && n.props['data-canvas'] === true)[0]
  const percent = () => findAll(footerOf(harness.getTree()), n => n.type === 'span' && /^\d+%$/.test(textOf(n)))[0]
  const wheel = () => findAll(harness.getTree(), n => n.type === 'main' && n.props.className === 'dd-workspace')[0].props.onWheel
  return {...harness, workspace, canvas, percent, wheel}
}

test('artboard plain wheel pans the canvas and the native listener prevents page scrolling', () => {
  const ui = artboard()
  const wheelListeners = ui.workspace.listeners.filter(l => l.type === 'wheel')
  assert.equal(wheelListeners.length, 1, 'one native wheel listener is attached to the workspace')
  assert.deepEqual(wheelListeners[0].options, {passive: false}, 'the listener is non-passive so preventDefault is honoured')
  assert.equal(ui.fakes.filter(el => el.listeners.some(l => l.type === 'wheel')).length, 1, 'only the workspace consumes wheel events')
  assert.equal(ui.workspace.tagName, 'MAIN')

  const before = textOf(ui.percent())
  let nativePrevented = 0
  wheelListeners[0].listener({preventDefault() { nativePrevented++ }})
  assert.equal(nativePrevented, 1, 'native listener consumes the wheel gesture at the workspace')

  let reactPrevented = 0
  ui.wheel()({ctrlKey: false, metaKey: false, deltaX: 12, deltaY: -30, preventDefault() { reactPrevented++ }})
  ui.rerender()
  assert.equal(reactPrevented, 0, 'React onWheel only updates view state; the native listener owns preventDefault')
  assert.equal(ui.canvas().props.style.transform, 'translate(-12px,30px)', 'plain wheel pans by -deltaX/-deltaY')
  assert.equal(textOf(ui.percent()), before, 'plain wheel does not zoom')
})

test('Ctrl/meta wheel zooms the artboard without changing pan position', () => {
  const ui = artboard()
  const view0 = ui.canvas().props.style.transform
  assert.equal(textOf(ui.percent()), '52%', 'initial scale fits the 1200x800 canvas into the 700x500 viewport')

  let prevented = 0
  ui.wheel()({ctrlKey: true, metaKey: false, deltaX: 0, deltaY: -100, preventDefault() { prevented++ }})
  ui.rerender()
  assert.equal(prevented, 0)
  assert.equal(textOf(ui.percent()), '57%', 'Ctrl+wheel up zooms in by 10%')
  assert.equal(ui.canvas().props.style.transform, view0, 'zooming keeps the pan offset')

  ui.wheel()({ctrlKey: false, metaKey: true, deltaX: 0, deltaY: 100})
  ui.rerender()
  assert.equal(textOf(ui.percent()), '52%', 'Cmd/meta+wheel down zooms back out')

  // Two zoom gestures before React commits must both apply to the latest view state.
  ui.wheel()({ctrlKey: true, deltaY: -100})
  ui.wheel()({ctrlKey: true, deltaY: -100})
  ui.rerender()
  assert.equal(textOf(ui.percent()), '63%', 'batched zoom gestures compound instead of using a stale scale')
})

test('Ctrl wheel keeps the pointed artwork position fixed while zooming', () => {
  const ui = artboard()
  const pointer = {clientX:100, clientY:100, ctrlKey:true, deltaY:-100}
  const before = ui.canvas().props.style.transform
  const beforeScale=ui.canvas().props.width/1200
  const [,beforeX,beforeY]=before.match(/^translate\(([-+\d.e]+)px,([-+\d.e]+)px\)$/).map(Number)
  const world=(scale,x,y)=>[(100-(700-1200*scale)/2-x)/scale,(100-(440-800*scale)/2-y)/scale]
  const pointedBefore=world(beforeScale,beforeX,beforeY)
  ui.wheel()(pointer)
  ui.rerender()
  const after = ui.canvas().props.style.transform
  assert.notEqual(after, before, 'off-centre zoom changes the pan to keep the pointer anchored')
  const [,x,y]=after.match(/^translate\(([-+\d.e]+)px,([-+\d.e]+)px\)$/).map(Number)
  const afterScale=ui.canvas().props.width/1200
  const pointedAfter=world(afterScale,x,y)
  assert.ok(Math.abs(pointedAfter[0]-pointedBefore[0])<1e-9)
  assert.ok(Math.abs(pointedAfter[1]-pointedBefore[1])<1e-9)
})

test('zoom buttons clamp to 5%..800% and unmount removes the wheel listener', () => {
  const ui = artboard()
  const click = name => buttons(ui.getTree()).find(b => labelOf(b) === name).props.onClick({currentTarget:{focus(){}}})
  for (let i = 0; i < 30; i++) click('放大')
  ui.rerender()
  assert.equal(textOf(ui.percent()), '800%', 'zoom in stops at 800%')
  for (let i = 0; i < 80; i++) click('缩小')
  ui.rerender()
  assert.equal(textOf(ui.percent()), '5%', 'zoom out stops at 5%')

  // Pan, reset to 100%, and fit-to-window are observable through the rendered canvas.
  ui.wheel()({ctrlKey: false, deltaX: 25, deltaY: 40})
  ui.rerender()
  assert.equal(ui.canvas().props.style.transform, 'translate(-25px,-40px)')
  click('缩放比例')
  ui.rerender()
  click('100%')
  ui.rerender()
  assert.equal(textOf(ui.percent()), '100%')
  assert.equal(ui.canvas().props.style.transform, 'translate(0px,0px)')
  assert.equal(ui.canvas().props.width, 1200)
  click('适应画布')
  ui.rerender()
  assert.equal(textOf(ui.percent()), '52%', 'fit-to-window restores the computed fit scale')
  assert.equal(ui.canvas().props.style.transform, 'translate(0px,0px)')

  const listener = ui.workspace.listeners.find(l => l.type === 'wheel')
  assert.ok(listener)
  ui.unmount()
  assert.equal(ui.workspace.listeners.some(l => l.type === 'wheel'), false, 'unmount removes the native wheel listener')
})

test('first autosave keeps the current view while opening another document resets it', () => {
  const ui = artboard()
  const click = name => buttons(ui.getTree()).find(b => labelOf(b) === name).props.onClick({currentTarget:{focus(){}}})
  click('缩放比例')
  ui.rerender()
  click('100%')
  ui.rerender()
  assert.equal(textOf(ui.percent()), '100%')

  ui.s.path = 'drawings/saved.svg'
  ui.rerender()
  assert.equal(textOf(ui.percent()), '100%', 'assigning the file path to the same document preserves zoom')
  assert.equal(ui.canvas().props.style.transform, 'translate(0px,0px)')

  ui.s.generation = 'another-document'
  ui.rerender()
  ui.rerender()
  assert.equal(textOf(ui.percent()), '52%', 'opening or creating a document restores the fit view')
  assert.equal(ui.canvas().props.style.transform, 'translate(0px,0px)')
})
