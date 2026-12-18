import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createDrawingUI} from './ui.mjs'

// W2 UI contract: while an AI painting script runs, the drawing sidebar exposes only the
// progress/status text and Stop. Pause/resume, speed cycling and skip are not product controls.
// These tests render the real UI component tree with a tiny synchronous React stand-in (no DOM,
// no effects), so they check what the sidebar would actually offer for a given state.

function baseState() {
  return {
    path: 'drawings/test.svg', displayName: 'test.svg', fileVersion: '', revision: 3, visible: true,
    dirty: false, tool: 'pen', size: 6, aiWriteLock: false, aiOperation: '', status: '', zoom: 1,
    color: '#2463eb', selected: [], recent: [], canUndo: true, canRedo: false,
    aiStatus: '', aiNotice: '', changedIds: [],
  }
}

function renderSidebar(overrides = {}) {
  const calls = []
  const s = {...baseState(), ...overrides}
  const m = {
    doc: {width: 1200, height: 800, objects: [], version: 0},
    s,
    sub: () => () => {},
    set: patch => { Object.assign(s, patch); calls.push({set: patch}) },
    call: async () => ({}),
    control: action => { calls.push({control: action}) },
    setSpeed: speed => { calls.push({speed}) },
  }
  // Only the hooks Body reads while rendering are needed. Effects are intentionally not run.
  let index = 0
  const slots = []
  const React = {
    createElement: (type, props, ...children) => ({type, props: props ?? {}, children: children.flat()}),
    useEffect: () => {},
    useRef: initial => {
      const i = index++
      if (!(i in slots)) slots[i] = {current: initial}
      return slots[i]
    },
    useState: initial => {
      const i = index++
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], () => {}]
    },
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  }
  const Body = createDrawingUI(React, () => m, () => {}, () => {})
  const tree = Body({sessionId: 'ui-controls-test', inputActions: []})
  return {tree, calls, s}
}

const isElement = node => node !== null && typeof node === 'object' && !Array.isArray(node)

function findAll(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (isElement(node)) {
    if (predicate(node)) out.push(node)
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

const labelOf = node => node.props['aria-label'] ?? node.props.title ?? textOf(node)
const buttons = node => findAll(node, n => n.type === 'button')
const labelsOf = node => buttons(node).map(labelOf)
const runControls = node => findAll(node, n => n.props?.className === 'dd-ai-controls')
const statusOf = node => findAll(node, n => n.type === 'span' && n.props.role === 'status')

function footerOf(tree) {
  const found = findAll(tree, n => n.type === 'footer')
  assert.equal(found.length, 1, 'the sidebar renders exactly one footer')
  return found[0]
}

const viewButtons = ['缩小', '恢复 100%', '放大', '适应窗口']
const removedControls = /暂停|继续|跳过|倍速|速度|\d+\s*×/

test('script painting: running footer offers only progress/status text and Stop', () => {
  const {tree, calls} = renderSidebar({
    aiStatus: 'busy', aiWriteLock: true, aiOperation: 'script',
    aiNotice: '正在绘画 3 / 20', aiControl: '', aiSpeed: 1, aiProgress: 3 / 20,
  })
  const footer = footerOf(tree)
  const controls = runControls(footer)
  assert.equal(controls.length, 1, 'one AI run control group is rendered')
  assert.equal(controls[0].props.role, 'group')
  assert.equal(controls[0].props['aria-label'], 'AI 绘画控制')

  assert.deepEqual(labelsOf(controls[0]), ['停止'], 'the run group contains Stop and nothing else')
  const stop = buttons(controls[0])[0]
  assert.equal(stop.props.title, '停止')
  assert.equal(stop.props.disabled, false, 'Stop stays enabled while AI is busy and holds the write lock')

  stop.props.onClick()
  assert.deepEqual(calls, [{control: 'stop'}], 'Stop calls the existing m.control("stop") and nothing else')

  const status = statusOf(footer)
  assert.equal(status.length, 1)
  assert.equal(textOf(status[0]), '正在绘画 3 / 20', 'progress text stays visible in the footer status')
  assert.equal(status[0].props.title, '正在绘画 3 / 20')

  assert.deepEqual(labelsOf(footer), ['停止', ...viewButtons], 'only Stop plus the existing view controls remain')
  assert.doesNotMatch(textOf(footer), removedControls)
  assert.deepEqual(findAll(footer, n => n.type === 'button' && removedControls.test(labelOf(n))), [])
  for (const name of viewButtons) {
    const view = buttons(footer).find(b => labelOf(b) === name)
    assert.equal(view.props.disabled, false, name + ' stays usable while AI paints')
  }
})

test('legacy internal state values cannot bring removed controls back', () => {
  // state.mjs may still carry pause/skip/speed branches for compatibility. Even if such internal
  // values exist mid-run, the sidebar must not render a pause/resume, speed or skip entry.
  for (const aiControl of ['', 'pause', 'run', 'skip']) {
    const {tree, calls} = renderSidebar({
      aiStatus: 'busy', aiWriteLock: true, aiOperation: 'script',
      aiNotice: '正在绘画 7 / 20', aiControl, aiSpeed: 4, aiProgress: 7 / 20,
    })
    const footer = footerOf(tree)
    const controls = runControls(footer)
    assert.equal(controls.length, 1)
    assert.deepEqual(labelsOf(controls[0]), ['停止'], 'aiControl=' + JSON.stringify(aiControl) + ' still offers only Stop')
    assert.deepEqual(labelsOf(footer), ['停止', ...viewButtons])
    assert.doesNotMatch(textOf(footer), removedControls)
    buttons(controls[0])[0].props.onClick()
    assert.deepEqual(calls, [{control: 'stop'}])
  }
})

test('non-script AI work and finished tasks do not render painting controls', () => {
  const drawing = renderSidebar({
    aiStatus: 'busy', aiWriteLock: true, aiOperation: 'draw', aiNotice: 'AI 正在处理画布操作',
  })
  let footer = footerOf(drawing.tree)
  assert.equal(runControls(footer).length, 0, 'Stop is specific to the script operation')
  assert.deepEqual(labelsOf(footer), viewButtons)
  assert.equal(textOf(statusOf(footer)[0]), 'AI 正在处理画布操作')

  for (const [overrides, expectedStatus] of [
    [{aiStatus: 'done', aiWriteLock: false, aiOperation: '', aiNotice: '绘画已停止，已完成部分已保留', changedIds: ['o1']}, '绘画已停止，已完成部分已保留'],
    [{aiStatus: 'error', aiWriteLock: false, aiOperation: '', aiNotice: '画布已变化，请重新读取'}, '画布已变化，请重新读取'],
  ]) {
    const {tree} = renderSidebar(overrides)
    footer = footerOf(tree)
    assert.equal(runControls(footer).length, 0, 'finished task removes the run controls')
    assert.deepEqual(labelsOf(footer), viewButtons)
    assert.equal(textOf(statusOf(footer)[0]), expectedStatus, 'stop/failure outcome remains visible as status')
  }
})

test('editing tools stay locked during AI work and unlock when the task ends', () => {
  const busy = renderSidebar({aiStatus: 'busy', aiWriteLock: true, aiOperation: 'script', aiNotice: '正在绘画 1 / 5'})
  const busyUndo = buttons(busy.tree).find(b => labelOf(b) === '撤销')
  assert.equal(busyUndo.props.disabled, true, 'a normal editing action is blocked during AI work')
  assert.equal(buttons(busy.tree).find(b => labelOf(b) === '停止').props.disabled, false)

  const done = renderSidebar({aiStatus: 'done', aiWriteLock: false, aiOperation: '', canUndo: true, status: '已保存'})
  const doneUndo = buttons(done.tree).find(b => labelOf(b) === '撤销')
  assert.equal(doneUndo.props.disabled, false, 'editing returns once AI is done')

  const stopped = renderSidebar({aiStatus: 'done', aiWriteLock: false, aiOperation: '', canUndo: true, changedIds: ['o1'], aiNotice: '绘画已停止，已完成部分已保留'})
  assert.equal(buttons(stopped.tree).find(b => labelOf(b) === '撤销').props.disabled, false, 'editing returns after Stop')
})

test('ui source drops removed playback entries and keeps Stop, status and the non-passive wheel listener', async () => {
  const ui = await readFile(new URL('./ui.mjs', import.meta.url), 'utf8')

  for (const legacy of ["m.control('pause')", "m.control('skip')", 'm.setSpeed(', 'aiSpeed', 'aiControl', 'setSpeed(']) {
    assert.equal(ui.includes(legacy), false, 'ui.mjs must not reference removed control ' + JSON.stringify(legacy))
  }
  for (const wording of ['暂停', '继续', '跳过', '倍速', '速度', '×', '播放', '动画']) {
    assert.equal(ui.includes(wording), false, 'ui.mjs must not contain removed user-visible wording ' + JSON.stringify(wording))
  }

  assert.equal((ui.match(/m\.control\(/g) ?? []).length, 1, 'the only UI control call left is Stop')
  assert.ok(ui.includes("button('停止',()=>m.control('stop'),{allowDuringAI:true})"), 'Stop keeps allowDuringAI and existing state semantics')
  assert.ok(ui.includes("role:'status',className:'dd-status',title:status},status)"), 'progress/status text stays rendered')

  // Same wheel boundary guarded by wheel.test.mjs: keep it here so a future footer edit cannot drop it silently.
  assert.match(ui, /el\.addEventListener\('wheel',consume,\{passive:false\}\)/)
  assert.match(ui, /el\.removeEventListener\('wheel',consume\)/)
  assert.doesNotMatch(ui, /onWheel:e=>\{[^}]*e\.preventDefault\(\)/)
})
