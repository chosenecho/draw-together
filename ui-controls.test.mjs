import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  renderSidebar, findAll, textOf, labelOf, buttons, labelsOf, runControls, statusOf, footerOf,
  viewButtons, removedControls,
} from './ui-test-harness.mjs'

// W2 UI contract: while an AI painting script runs, the drawing sidebar exposes only the
// progress/status text and Stop. Pause/resume, speed cycling and skip are not product controls.
// The harness renders the real Body component tree with a small React stand-in and runs its
// effects, so these assertions cover what the sidebar offers and which model calls its buttons make.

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
  // The whole sidebar, not just the footer, must be free of the removed playback controls.
  assert.doesNotMatch(textOf(tree), removedControls)
  assert.deepEqual(findAll(tree, n => n.type === 'button' && removedControls.test(labelOf(n))), [])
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
    assert.doesNotMatch(textOf(tree), removedControls)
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
    const {tree,unmount} = renderSidebar(overrides)
    footer = footerOf(tree)
    assert.equal(runControls(footer).length, 0, 'finished task removes the run controls')
    assert.deepEqual(labelsOf(footer), viewButtons)
    assert.equal(textOf(statusOf(footer)[0]), expectedStatus, 'stop/failure outcome remains visible as status')
    unmount() // clears the 1.6 s changed-object highlight timer owned by the mounted component
  }
})

test('editing tools stay locked during AI work and unlock when the task ends', () => {
  const editingButtons = ['撤销', '重做', '选择', '画笔', '橡皮擦', '形状', '文字', '平移', '保存作品', '更多操作']
  const busy = renderSidebar({
    aiStatus: 'busy', aiWriteLock: true, aiOperation: 'script', aiNotice: '正在绘画 1 / 5',
    canUndo: true, canRedo: true,
  })
  for (const name of editingButtons) {
    const control = buttons(busy.tree).find(b => labelOf(b) === name)
    assert.ok(control, 'toolbar button exists: ' + name)
    assert.equal(control.props.disabled, true, name + ' is locked during AI work')
  }
  const color = findAll(busy.tree, n => n.type === 'input' && n.props['aria-label'] === '颜色')[0]
  const thickness = findAll(busy.tree, n => n.type === 'input' && n.props['aria-label'] === '笔画粗细')[0]
  assert.equal(color.props.disabled, true, 'colour control is locked while AI writes')
  assert.equal(thickness.props.disabled, true, 'stroke width control is locked while AI writes')
  assert.equal(buttons(busy.tree).find(b => labelOf(b) === '停止').props.disabled, false)

  const done = renderSidebar({aiStatus: 'done', aiWriteLock: false, aiOperation: '', canUndo: true, canRedo: true, status: '已保存'})
  for (const name of editingButtons) {
    assert.equal(buttons(done.tree).find(b => labelOf(b) === name).props.disabled, false, name + ' unlocks once AI is done')
  }
  const stopped = renderSidebar({
    aiStatus: 'done', aiWriteLock: false, aiOperation: '', canUndo: true, canRedo: true,
    changedIds: ['o1'], aiNotice: '绘画已停止，已完成部分已保留',
  })
  for (const name of editingButtons) {
    assert.equal(buttons(stopped.tree).find(b => labelOf(b) === name).props.disabled, false, name + ' unlocks after Stop')
  }
  stopped.unmount()
  for (const name of viewButtons) {
    assert.equal(buttons(busy.tree).find(b => labelOf(b) === name).props.disabled, false, name + ' stays usable while AI paints')
  }
})
