import { connection } from './tests/product/connection.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { fixture } from './host-fixture.mjs'
import { fromSVG, toSVG } from './model.mjs'
import { bounds } from './text-box.mjs'
import { sidebar } from './tests/product/sidebar.mjs'
import { createDrawingModel } from './state.mjs'

const ctrl = { ctrlKey: true }
const circle = (id, x) => ({ id, type: 'circle', x, y: 40, r: 10, fill: '#abc123', stroke: 'none', strokeWidth: 0 })
const editors = ui => ui.all(n => n.type === 'textarea').length
const notice = ui => ui.all(n => n.props.className === 'dd-notice')[0]?.children[0].children[0]

test('DT01 reverse drag, multiline input and outside completion create exactly one editable box', t => {
  const ui = sidebar(t)
  ui.down(350, 240)
  ui.move(100, 80)
  assert.equal(editors(ui), 0)
  assert.equal(ui.byClass('dd-ghost').style.width, 250)
  assert.equal(ui.commits.length, 0)
  ui.up(100, 80)
  assert.equal(ui.input().ref.current.focused, true)
  assert.equal(ui.input().placeholder, '输入文字')
  assert.equal(ui.all(n => n.props.className === 'dd-dock').length, 0)
  ui.type('首')
  assert.equal(ui.input().value, '首')
  assert.equal(ui.key('Enter'), false)
  const text = '首行\n\nA<&>😀\n'
  ui.type(text)
  assert.equal(ui.status(), '未保存')
  assert.equal(ui.model.s.revision, 0)
  assert.deepEqual(ui.writes, [])
  ui.drag(490, 360)
  assert.equal(editors(ui), 0)
  assert.ok(ui.byClass('dd-dock'))
  assert.equal(ui.commits.length, 1)
  const [box] = ui.model.doc.objects
  assert.equal(ui.model.doc.objects.length, 1)
  assert.equal(box.text, text)
  assert.deepEqual(bounds(box), { left: 100, top: 80, width: 250, height: 160 })
  ui.key('z', ctrl)
  assert.deepEqual(ui.model.doc.objects, [])
  assert.equal(ui.model.s.canUndo, false)
  ui.key('y', ctrl)
  assert.deepEqual(ui.model.doc.objects, [box])
})

test('DT02 move, resize, recolor and retype share one history step and survive copy and SVG reopen', async t => {
  const ui = sidebar(t)
  const m = ui.model
  m.commit({ ...m.doc, objects: [circle('back', 20)] })
  ui.drag(100, 80, 380, 280)
  ui.type('旧标题')
  ui.click('完成')
  m.commit({ ...m.doc, objects: [...m.doc.objects, circle('front', 500)] })
  const before = structuredClone(m.doc.objects)
  await m.save('original.svg')
  const original = ui.files.get(m.s.path).svg
  const rev = m.s.revision
  ui.drag(120, 100, 160, 130)
  assert.equal(ui.input().value, '旧标题')
  ui.drag(0, 0, 15, 20, ui.byClass('dd-edge n'))
  ui.drag(0, 0, -120, 40, ui.handle('se'))
  assert.match(ui.input().style.font, /28px/)
  ui.click('增大字号')
  ui.click('文字颜色')
  ui.one(n => n.props.type === 'color', 'custom color').onChange({ target: { value: '#ad3172' } })
  ui.key('Escape')
  assert.equal(ui.input().style.color, '#ad3172')
  const text = '标题甲乙丙丁\n\n🌱'
  ui.type(text)
  assert.deepEqual(m.doc.objects, before)
  ui.key('Enter', { metaKey: true })
  assert.equal(m.s.revision, rev + 1)
  const after = structuredClone(m.doc.objects)
  const [back, box, front] = after
  assert.deepEqual([back, front], [before[0], before[2]])
  assert.equal(after.length, 3)
  assert.equal(box.id, before[1].id)
  assert.equal(box.text, text)
  assert.equal(box.fontSize, 32)
  assert.equal(box.fill, '#ad3172')
  assert.deepEqual(box.wraps, [4])
  assert.deepEqual(bounds(box), { left: 155, top: 130, width: 160, height: 240 })
  ui.key('z', ctrl)
  assert.deepEqual(m.doc.objects, before)
  ui.key('z', { ...ctrl, shiftKey: true })
  assert.deepEqual(m.doc.objects, after)
  await m.saveAs('copy.svg')
  assert.equal(ui.files.get('drawings/original.svg').svg, original)
  const saved = ui.files.get('drawings/copy.svg').svg
  assert.equal(toSVG(fromSVG(saved)), saved)
  assert.doesNotMatch(saved, /textarea|dd-editor|dd-handle|data-canvas/)
  assert.equal(await m.open('drawings/copy.svg'), true)
  assert.equal(toSVG(m.doc), saved)
  assert.equal(m.s.canUndo, false)
  ui.drag(160, 140)
  assert.equal(ui.input().value, text)
  assert.equal(ui.input().style.color, '#ad3172')
  ui.type('重开后')
  ui.click('完成')
  assert.equal(m.doc.objects[1].id, box.id)
  assert.equal(m.doc.objects[1].text, '重开后')
  ui.key('z', ctrl)
  assert.equal(toSVG(m.doc), saved)
})

test('DT03 edge click, blank completion, layered Escape and no-op re-edit preserve Redo', t => {
  const ui = sidebar(t)
  ui.drag(1198, 798, 1199, 799)
  assert.equal(ui.input().style.width, 300)
  ui.type('原文')
  ui.click('完成')
  const base = structuredClone(ui.model.doc.objects)
  const b = bounds(base[0])
  assert.equal(b.left + b.width, 1200)
  assert.equal(b.top + b.height, 800)
  ui.drag(100, 80)
  ui.type('第二框')
  ui.click('完成')
  ui.key('z', ctrl)
  const rev = ui.model.s.revision
  ui.drag(80, 90)
  ui.type(' \n  ')
  ui.click('完成')
  ui.drag(960, 780)
  ui.type('取消')
  ui.click('减小字号')
  ui.down(0, 0, ui.button('拖动文本框'))
  ui.move(-80, -100)
  ui.key('Escape')
  ui.up(-80, -100)
  assert.equal(ui.input().value, '取消')
  ui.key('Escape')
  assert.equal(editors(ui), 0)
  ui.drag(960, 780)
  assert.equal(ui.input().value, '原文')
  ui.click('完成')
  assert.deepEqual(ui.model.doc.objects, base)
  assert.equal(ui.model.s.revision, rev)
  assert.equal(ui.commits.length, 2)
  assert.equal(ui.model.s.canRedo, true)
  ui.key('y', ctrl)
  assert.equal(ui.model.doc.objects[1].text, '第二框')
})

test('DT04 overflowing text blocks Done and Save until corrected, then saves the committed revision once', async t => {
  const ui = sidebar(t)
  ui.drag(100, 80)
  const huge = '长行\n'.repeat(45)
  ui.type(huge)
  assert.equal(ui.button('完成').disabled, true)
  assert.match(notice(ui), /文字超出画布/)
  ui.input().ref.current.focused = false
  ui.key('s', ctrl)
  await flush()
  assert.equal(ui.input().ref.current.focused, true)
  assert.equal(ui.input().value, huge)
  assert.equal(ui.commits.length, 0)
  assert.deepEqual(ui.writes, [])
  ui.type('修正后')
  assert.equal(notice(ui), undefined)
  ui.key('s', { metaKey: true })
  await flush()
  assert.equal(editors(ui), 0)
  assert.equal(ui.commits.length, 1)
  assert.deepEqual(ui.writes, [ui.model.s.path])
  assert.equal(fromSVG(ui.files.get(ui.model.s.path).svg).objects[0].text, '修正后')
  assert.equal(ui.status(), '已保存')
})

test('DT05 resize handles reflow without scaling glyphs, lost capture restores the pre-drag rectangle', t => {
  const ui = sidebar(t)
  ui.drag(100, 80, 400, 240)
  ui.type('一二三四五六七八九十')
  const start = ui.byClass('dd-editor').style
  const font = ui.input().style.font
  assert.deepEqual(ui.all(n => n.props['data-dir']).map(n => n.props['data-dir']).sort(),
    ['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w'])
  ui.down(0, 0, ui.handle('nw'))
  ui.move(60, 20)
  assert.equal(ui.input().style.width, 240)
  ui.tag('main').onLostPointerCapture()
  assert.deepEqual(ui.byClass('dd-editor').style, start)
  ui.drag(0, 0, -210, 70, ui.handle('e'))
  assert.equal(ui.input().style.width, 90)
  assert.ok(ui.input().style.height > 160)
  ui.drag(0, 0, 100, -100, ui.handle('s'))
  assert.equal(ui.input().style.width, 90)
  assert.equal(ui.input().style.font, font)
  ui.click('完成')
  const box = ui.model.doc.objects[0]
  assert.deepEqual(box.wraps, [2, 4, 6, 8])
  assert.ok(box.height >= 5 * 28 * 1.3 + 12)
  assert.deepEqual([box.fontSize, box.x, box.width], [28, 110, 90])
  assert.equal(ui.commits.length, 1)
})

test('DT06 explicit delete and clearing existing text are each reversible in one step', t => {
  const ui = sidebar(t)
  ui.drag(100, 80, 300, 190)
  ui.type('删除测试\n第二行')
  ui.click('完成')
  const initial = structuredClone(ui.model.doc.objects)
  for (const action of ['delete', 'clear']) {
    ui.drag(125, 100)
    if (action === 'delete') ui.click('删除文本框')
    else {
      ui.type('  \n')
      ui.click('完成')
    }
    assert.equal(editors(ui), 0)
    assert.deepEqual(ui.model.doc.objects, [])
    assert.equal(ui.model.s.canRedo, false)
    ui.key('z', ctrl)
    assert.deepEqual(ui.model.doc.objects, initial)
    ui.key('y', ctrl)
    assert.deepEqual(ui.model.doc.objects, [])
    ui.key('z', ctrl)
    assert.deepEqual(ui.model.doc.objects, initial)
  }
})

test('DT07 live language changes preserve editor state, translated draft identities and counts', t => {
  const ui = sidebar(t, { drafts: [
    { id: 'abcdef01', count: 1, name: '山谷.svg' },
    { id: '12345678', count: 3, name: '海边.svg' },
  ] })
  ui.drag(120, 210)
  ui.type('未提交 · Sketch')
  const originalName = ui.model.s.displayName
  for (const [lang, label] of Object.entries({ja:'キャンバスのテキストボックス',fr:'Zone de texte de la toile',es:'Cuadro de texto del lienzo',de:'Textfeld auf der Leinwand',ru:'Текстовое поле на холсте',pt:'Caixa de texto na tela'})) {
    ui.language(lang)
    assert.equal(ui.input()['aria-label'], label)
    assert.equal(ui.input().value, '未提交 · Sketch')
    assert.equal(ui.model.s.displayName, originalName)
    assert.equal(ui.commits.length, 0)
    assert.equal(ui.writes.length, 0)
  }
  ui.language('en')
  assert.equal(ui.input()['aria-label'], 'Canvas text box')
  assert.equal(ui.input().value, '未提交 · Sketch')
  assert.equal(ui.status(), 'Unsaved')
  ui.click('Increase font size')
  assert.match(ui.input().style.font, /32px/)
  ui.language('zh')
  assert.equal(ui.input().value, '未提交 · Sketch')
  assert.equal(ui.commits.length, 0)
  ui.click('完成')
  ui.language('en')
  assert.equal(ui.button('Text box')['aria-pressed'], true)
  ui.click('Recover draft (2)')
  assert.ok(ui.button('1 · 山谷.svg · 1 shape · abcdef'))
  assert.ok(ui.button('2 · 海边.svg · 3 shapes · 123456'))
  ui.key('Escape')
  ui.model.set({ displayName: '山谷.svg', saveConflict: true })
  assert.equal(ui.status(), 'Autosave paused')
  assert.equal(notice(ui), '山谷.svg changed elsewhere. Save a copy to keep both versions.')
  ui.language('zh')
  assert.equal(notice(ui), '山谷.svg 已在别处修改，另存为可保留两份作品')
  assert.equal(ui.model.doc.objects[0].text, '未提交 · Sketch')
  assert.equal(ui.model.s.revision, 1)
})

test('DT08 invalid copy stays in the dialog and cancellation preserves automatic and manual saves to the original', async t => {
  const ui = sidebar(t)
  const m = ui.model
  await m.save('原件.svg')
  const path = m.s.path
  ui.click('更多操作')
  ui.click('另存为')
  const input = ui.tag('input')
  input.ref.current.value = '../越界.svg'
  await ui.tag('form').onSubmit({ preventDefault() {} })
  assert.equal(ui.tag('input')['aria-invalid'], true)
  assert.equal(ui.status(), '已保存')
  for (const lang of ['ja','fr','es','de','ru','pt','en']) {
    ui.language(lang)
    assert.equal(ui.tag('input').ref.current.value, '../越界.svg')
    assert.equal(ui.tag('input')['aria-invalid'], true)
    assert.deepEqual(ui.writes, [path])
  }
  assert.equal(ui.one(n => n.props.role === 'dialog', 'dialog')['aria-label'], 'Save as')
  assert.equal(ui.all(n => n.props.role === 'alert')[0].children[0], 'Enter an SVG file name without a folder path.')
  ui.click('Cancel')
  assert.equal(ui.all(n => n.props.role === 'alert').length, 0)
  assert.deepEqual(ui.writes, [path])
  ui.click('Brush')
  ui.drag(90, 90, 170, 200)
  await ui.autosave()
  assert.deepEqual(ui.writes, [path, path])
  assert.equal(ui.status(), 'Saved')
  const automatic = fromSVG(ui.files.get(path).svg)
  assert.equal(automatic.objects.length, 1)
  assert.equal(automatic.objects[0].type, 'path')
  assert.equal(toSVG(automatic), toSVG(m.doc))
  ui.drag(120, 120, 170, 200)
  ui.key('s', ctrl)
  await flush()
  assert.deepEqual(ui.writes, [path, path, path])
  assert.equal(m.s.path, path)
  assert.equal(ui.status(), 'Saved')
  const saved = fromSVG(ui.files.get(path).svg)
  assert.equal(saved.objects.length, 2)
  assert.deepEqual(saved.objects[0], automatic.objects[0])
  assert.equal(toSVG(saved), toSVG(m.doc))
})

test('DT09 lost commit reply retains local input until durable receipt, replay cannot resurrect undone text', async t => {
  const h = fixture(t)
  const ui = sidebar(t)
  ui.drag(80, 70, 300, 240)
  ui.type('断线前\n🌿')
  ui.click('完成')
  let message, applied
  const { client, rows, deliver } = await connection(t, h, async a => {
    const reply = await h.host.request(a)
    if (a.action !== 'commit') return reply
    message = a
    applied = reply
    throw Error('reply lost')
  })
  assert.equal(client.beginHand(), true)
  const pending = client.commit(ui.model.doc)
  client.endHand()
  await assert.rejects(pending, /reply lost/)
  await flush()
  assert.deepEqual([...rows.keys()], [message.id])
  assert.equal(rows.get(message.id).document.objects[0].text, '断线前\n🌿')
  assert.deepEqual(client.s.drafts.map(d => d.id), [message.id])
  assert.deepEqual(applied.receipts, [message.id])
  assert.equal(applied.state.revision, 1)
  const ack = await h.host.request(message)
  await deliver(ack)
  assert.equal(rows.size, 0)
  assert.deepEqual(client.s.drafts, [])
  assert.equal(client.s.revision, 1)
  assert.equal(toSVG(client.doc), toSVG(ui.model.doc))
  await client.undo()
  assert.equal(client.s.canUndo, false)
  const replay = await h.host.request(message)
  assert.deepEqual(replay.doc.objects, [])
  assert.equal(replay.state.revision, 2)
  assert.equal(replay.state.canRedo, true)
  assert.equal(replay.receipts.filter(id => id === message.id).length, 1)
  await deliver(applied)
  assert.deepEqual(client.doc.objects, [])
  assert.equal(client.s.revision, 2)
  await client.redo()
  assert.equal(client.s.canRedo, false)
  assert.equal(toSVG(client.doc), toSVG(ui.model.doc))
})

test('DT10 late save reply and stale stream frame cannot mark a newer peer edit saved', async t => {
  const h = fixture(t)
  await h.send('snapshot')
  await h.send('commit', { objects: [circle('first', 50)] })
  const saved = Promise.withResolvers(), release = Promise.withResolvers()
  const { client, deliver } = await connection(t, h, async a => {
    const frame = await h.host.request(a)
    if (a.action === 'save') {
      saved.resolve(frame)
      await release.promise
    }
    return frame
  })
  const saving = client.save()
  const old = await saved.promise
  assert.equal(old.state.dirty, false)
  const newer = await h.send('commit', { clientId: 'peer', objects: [...old.doc.objects, circle('peer', 160)] })
  await deliver(newer)
  release.resolve()
  await saving
  await deliver(old)
  assert.equal(client.s.revision, newer.state.revision)
  assert.equal(client.s.dirty, true)
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'peer'])
  assert.equal(h.files.size, 1)
  assert.deepEqual(fromSVG([...h.files.values()][0].text).objects.map(o => o.id), ['first'])
  await client.undo()
  assert.equal(client.s.canRedo, true)
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first'])
})

test('DT11 stop retains partial work, rejects late writes after reconnect and keeps takeover a separate step', async t => {
  const h = fixture(t)
  const draw = (callId, x) => h.tool.execute({
    action: 'draw', objects: [{ type: 'circle', x, y: 100, r: 25 }],
  }, { agent: h.agent, callId, rootCallId: 'program' })
  assert.equal((await draw('part-1', 50)).success, true)
  assert.equal((await draw('part-2', 150)).success, true)
  const partial = await h.send('snapshot')
  assert.equal(partial.state.aiWriteLock, true)
  await assert.rejects(h.send('commit', { objects: [] }), /AI 正在绘画/)
  const stopped = await h.send('stop', { turnId: 1 })
  assert.equal(stopped.state.aiWriteLock, false)
  assert.deepEqual(stopped.doc.objects, partial.doc.objects)
  const takeover = await h.send('commit', { objects: [...partial.doc.objects, circle('hand', 360)] })
  const stream = h.host.watch({ sid: 'A', clientId: 'reconnected' }, new AbortController().signal)
  const frame = JSON.parse((await stream.next()).value)
  await stream.return()
  assert.equal(frame.state.aiWriteLock, false)
  assert.equal(toSVG(frame.doc), toSVG(takeover.doc))
  assert.equal((await draw('late', 250)).error.code, 'TURN_STOPPED')
  assert.equal((await draw('late', 250)).error.code, 'TURN_STOPPED')
  const latest = await h.send('snapshot')
  assert.equal(latest.state.revision, takeover.state.revision)
  assert.deepEqual(latest.doc.objects, takeover.doc.objects)
  assert.equal(latest.state.aiWriteLock, false)
  for (const [action, expected] of [
    ['undo', partial.doc.objects], ['undo', []], ['redo', partial.doc.objects], ['redo', takeover.doc.objects],
  ]) assert.deepEqual((await h.send(action)).doc.objects, expected)
  await h.send('save')
  assert.equal([...h.files.values()][0].text, toSVG(takeover.doc))
  assert.deepEqual((await h.send('snapshot', { sid: 'B' })).doc.objects, [])
})

test('DT12 Stop during second commit verification releases the UI before the delayed write resumes', async t => {
  const ui = sidebar(t, { tool: 'pen' })
  const m = ui.model
  const draw = (x, verify) => m.run({
    turnId: 'current', turn: m.snapshot(),
    args: { action: 'draw', objects: [{ type: 'circle', x, y: 80, r: 10 }] },
  }, () => true, verify)
  assert.equal((await draw(40)).success, true)
  const first = structuredClone(m.doc.objects)
  const entered = Promise.withResolvers(), gate = Promise.withResolvers()
  const pending = draw(150, () => {
    entered.resolve()
    return gate.promise
  })
  await entered.promise
  assert.equal(ui.button('画笔').disabled, true)
  assert.equal(ui.button('保存作品').disabled, true)
  ui.key('z', ctrl)
  ui.key('s', ctrl)
  ui.drag(20, 20, 90, 180)
  assert.deepEqual(ui.writes, [])
  assert.deepEqual(m.doc.objects, first)
  const canvas = () => ui.one(n => n.props['data-canvas'], 'drawing canvas')
  const width = canvas().width
  ui.click('放大')
  assert.ok(canvas().width > width)
  ui.click('停止')
  assert.equal(ui.button('画笔').disabled, false)
  ui.drag(230, 230, 300, 380)
  const taken = structuredClone(m.doc)
  assert.equal(taken.objects.length, 2)
  assert.equal(taken.objects[1].type, 'path')
  gate.resolve()
  assert.equal((await pending).code, 'TURN_STOPPED')
  assert.deepEqual(m.doc, taken)
  assert.equal(m.s.aiWriteLock, false)
  ui.key('z', ctrl)
  assert.deepEqual(m.doc.objects, first)
  ui.key('z', ctrl)
  assert.deepEqual(m.doc.objects, [])
})

test('DT13 three strokes round-trip with toolbar state, autosave retains Redo and only a new stroke forks history', async t => {
  const ui = sidebar(t, { tool: 'pen' })
  const m = ui.model
  const frames = [[]]
  const historyButton = name => ui.one(n => n.type === 'button' && n.props['aria-label']?.startsWith(name + ' '), name)
  function check(i) {
    assert.deepEqual(m.doc.objects, frames[i])
    assert.equal(historyButton('撤销').disabled, i === 0)
    assert.equal(historyButton('重做').disabled, i === 3)
  }
  for (const y of [50, 100, 150]) {
    ui.drag(60, y, 260, y)
    frames.push(structuredClone(m.doc.objects))
  }
  check(3)
  for (const i of [2, 1, 0]) {
    historyButton('撤销').onClick()
    check(i)
  }
  for (const i of [1, 2, 3]) {
    ui.key('y', ctrl)
    check(i)
  }
  ui.key('z', ctrl)
  await ui.autosave()
  assert.equal(ui.status(), '已保存')
  assert.equal(ui.files.get(m.s.path).svg, toSVG(m.doc))
  check(2)
  ui.click('平移')
  ui.drag(30, 60, 90, 120)
  ui.click('画笔')
  ui.down(100, 200)
  ui.move(110, 230)
  ui.key('Escape')
  ui.up(110, 230)
  check(2)
  historyButton('重做').onClick()
  check(3)
  ui.key('z', ctrl)
  ui.drag(60, 260, 250, 260)
  const fork = structuredClone(m.doc.objects)
  assert.deepEqual(fork.slice(0, 2), frames[2])
  assert.notEqual(fork[2].d, frames[3][2].d)
  assert.equal(historyButton('重做').disabled, true)
  ui.key('y', ctrl)
  assert.deepEqual(m.doc.objects, fork)
  ui.key('z', ctrl)
  ui.key('y', ctrl)
  assert.deepEqual(m.doc.objects, fork)
})

test('DT14 continuous erasing splits a stroke in place, leaves its neighbor intact and undoes as one gesture', t => {
  const ui = sidebar(t, { tool: 'pen' })
  ui.drag(40, 100, 260, 100)
  ui.drag(40, 260, 260, 260)
  const before = structuredClone(ui.model.doc.objects)
  ui.click('橡皮擦')
  ui.down(140, 70)
  ui.move(140, 115)
  ui.move(140, 160)
  assert.deepEqual(ui.model.doc.objects, before)
  assert.equal(ui.model.s.erasePreview.length, 3)
  ui.up(140, 175)
  const after = structuredClone(ui.model.doc.objects)
  assert.equal(after.length, 3)
  assert.deepEqual(after[2], before[1])
  assert.equal(after[0].id, before[0].id)
  assert.notEqual(after[1].id, after[0].id)
  const xs = o => [...o.d.matchAll(/[ML]([\d.]+)/g)].map(match => Number(match[1]))
  assert.equal(xs(after[0])[0], 40)
  assert.ok(xs(after[0]).at(-1) < 140)
  assert.ok(xs(after[1])[0] > 140)
  assert.equal(xs(after[1]).at(-1), 260)
  ui.key('z', ctrl)
  assert.deepEqual(ui.model.doc.objects, before)
  ui.key('y', ctrl)
  assert.deepEqual(ui.model.doc.objects, after)
})

test('DT15 panned 200% canvas converts screen drag to document units for title bar and corner', t => {
  const ui = sidebar(t)
  ui.click('缩放比例')
  ui.click('200%')
  ui.tag('main').onWheel({ deltaX: -30, deltaY: -20 })
  const canvas = ui.one(n => n.props['data-canvas'], 'drawing canvas')
  assert.equal(canvas.width, 2400)
  assert.equal(canvas.style.transform, 'translate(30px,20px)')
  // Fake only the browser's inverse CTM. 700 x 440 work area, centered 2400 x 1600 paper.
  const matrix = { x: -820, y: -560, scale: 2 }
  ui.workspace.querySelector = () => ({ getScreenCTM: () => ({ inverse: () => matrix }) })
  t.mock.method(DOMPoint.prototype, 'matrixTransform', function (inverse) {
    return { x: (this.x - inverse.x) / inverse.scale, y: (this.y - inverse.y) / inverse.scale }
  })
  ui.drag(100, 120, 460, 320)
  ui.type('缩放')
  assert.deepEqual(ui.byClass('dd-editor').style, { left: 100, top: 120, width: 360, height: 200 })
  ui.drag(140, 90, 200, 130, ui.button('拖动文本框'))
  ui.drag(520, 360, 560, 380, ui.handle('se'))
  assert.deepEqual(ui.byClass('dd-editor').style, { left: 160, top: 160, width: 400, height: 220 })
  ui.click('完成')
  const [box] = ui.model.doc.objects
  assert.deepEqual(bounds(box), { left: 490, top: 360, width: 200, height: 110 })
  assert.equal(box.fontSize, 28)
  assert.equal(ui.model.s.revision, 1)
})

test('DT16 restoring one interrupted input keeps the other candidate until explicit review', async t => {
  const h = fixture(t)
  h.end(1)
  const { client, rows } = await connection(t, h, a => h.host.request(a))
  for (const x of [30, 130]) {
    assert.equal(client.beginHand(), true)
    await client.previewText([circle('draft-' + x, x)])
    client.endHand()
  }
  await flush()
  await client.discover()
  assert.equal(client.s.drafts.length, 2)
  const [first, second] = client.s.drafts
  const chosen = rows.get(second.id).document.objects
  await client.restore(second)
  assert.deepEqual(client.doc.objects, chosen)
  assert.deepEqual([...rows.keys()], [first.id])
  assert.deepEqual(client.s.drafts.map(d => d.id), [first.id])
  assert.equal(client.s.recovered, true)
  assert.equal(client.s.dirty, true)
  await assert.rejects(client.restore(first), /先保存/)
  assert.equal(h.files.size, 0)
  await client.save()
  assert.equal(client.s.dirty, false)
  assert.equal(client.s.recovered, false)
  assert.deepEqual([...rows.keys()], [first.id])
  assert.equal([...h.files.values()][0].text, toSVG(client.doc))
})

test('DT17 late save reply after peer edit cannot overwrite newer state and undo-redo continue', async t => {
  const h = fixture(t)
  await h.send('snapshot')
  const first = circle('first', 50), second = circle('second', 180), third = circle('third', 320)
  const held = Promise.withResolvers(), gate = Promise.withResolvers()
  const { client, deliver } = await connection(t, h, async a => {
    const frame = await h.host.request(a)
    if (a.action === 'save') {
      held.resolve()
      await gate.promise
    }
    return frame
  })
  await h.send('commit', { clientId: 'peer', objects: [first] })
  const initial = await h.send('commit', { clientId: 'peer', objects: [first, second] })
  await deliver(initial)
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'second'])
  await client.undo()
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first'])
  assert.equal(client.s.canRedo, true)
  await client.redo()
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'second'])
  await client.undo()
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first'])
  assert.equal(client.s.canRedo, true)
  const saving = client.save()
  await held.promise
  const newer = await h.send('commit', { clientId: 'peer', objects: [first, third] })
  await deliver(newer)
  assert.equal(client.s.revision, newer.state.revision)
  assert.equal(client.s.dirty, true)
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'third'])
  gate.resolve()
  await saving
  assert.equal(client.s.revision, newer.state.revision)
  assert.equal(client.s.dirty, true)
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'third'])
  assert.equal(client.s.canUndo, true)
  assert.equal(client.s.canRedo, false)
  assert.deepEqual(fromSVG([...h.files.values()][0].text).objects.map(o => o.id), ['first'])
  await client.undo()
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first'])
  assert.equal(client.s.canRedo, true)
  await client.redo()
  assert.deepEqual(client.doc.objects.map(o => o.id), ['first', 'third'])
  assert.equal(client.s.canRedo, false)
  await client.save()
  assert.equal(client.s.dirty, false)
  assert.deepEqual(fromSVG([...h.files.values()][0].text).objects.map(o => o.id), ['first', 'third'])
})

// 种子化属性用例固定在 product-regression.test.mjs，供 test:property 选取。
const propertyEnvHooks = new WeakSet()
function propertyEnv(t) {
  if (!propertyEnvHooks.has(t)) {
    propertyEnvHooks.add(t)
    const keys = ['location', 'confirm', 'fetch']
    const prior = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
    t.after(() => {
      for (const [key, descriptor] of prior) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
    })
  }
  const files = new Map(), calls = [], timers = new Map()
  let version = 0, timerId = 0, now = 1_000_000, fetchGate = null
  globalThis.location = { pathname: '/test-property' }
  globalThis.confirm = () => true
  function gateNext(action) {
    let started, release
    const startedPromise = new Promise(resolve => { started = resolve })
    const released = new Promise(resolve => { release = resolve })
    fetchGate = { action, started, released }
    return { started: startedPromise, release: () => release() }
  }
  globalThis.fetch = async (_, options) => {
    const req = JSON.parse(options.body)
    calls.push(req)
    const reply = data => ({ ok: true, json: async () => data })
    if (req.action === 'view') return reply({})
    if (req.action === 'load') {
      if (fetchGate?.action === 'load') { const gate = fetchGate; fetchGate = null; gate.started(); await gate.released }
      const file = files.get(req.path)
      return reply({ document: fromSVG(file.svg), version: file.version })
    }
    assert.equal(req.action, 'save')
    if (fetchGate?.action === 'save') { const gate = fetchGate; fetchGate = null; gate.started(); await gate.released }
    const file = files.get(req.path)
    if ((file?.version ?? '') !== req.version) return reply({ error: '版本冲突' })
    files.set(req.path, { svg: toSVG(req.document), version: String(++version) })
    return reply({ version: String(version) })
  }
  const options = {
    schedule: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id },
    cancel: id => timers.delete(id),
    clock: () => now,
  }
  const records = new Map()
  function make(sid) {
    const model = createDrawingModel(sid, { ...options, savedState: records.get(sid) })
    model.sub(() => records.set(sid, structuredClone(model.dump())))
    return model
  }
  const m = make('a')
  async function fireTimers() {
    for (const [id, timer] of [...timers]) if (timers.delete(id)) timer.fn()
    await flush()
  }
  return { m, make, files, calls, timers, gateNext, fireTimers }
}
const drawPen = (m, object) => m.commit({ ...m.doc, objects: [...m.doc.objects, object] }, 'pen')
function propertySeed() {
  const raw = process.env.TEST_SEED
  if (raw === undefined || raw === '') return 0x5eed2026
  if (!/^\d+$/.test(raw) || Number(raw) > 0xffffffff) throw Error('TEST_SEED 须为十进制 uint32（0–4294967295）')
  return Number(raw)
}
function propertyRng(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const propertySampleSeed = (seed, index) => (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0
const propertyInt = (rng, n) => Math.floor(rng() * n)
async function propertySample(seed, index, work) {
  const derived = propertySampleSeed(seed, index), rng = propertyRng(derived), trace = []
  try { await work(rng, derived, trace) }
  catch (error) {
    error.message = '[TEST_SEED=' + seed + ' sample=' + index + ' sampleSeed=' + derived + '] ' + error.message + (trace.length ? '\n操作轨迹: ' + trace.join(' ; ') : '')
    throw error
  }
}
const shapeKeys = ['type', 'x', 'y', 'r', 'width', 'height', 'x2', 'y2', 'd', 'text', 'fontSize', 'stroke', 'fill', 'strokeWidth', 'tx', 'ty', 'opacity', 'gradient']
function shapeOf(o) {
  const out = {}
  for (const key of shapeKeys) if (o[key] !== undefined) out[key] = structuredClone(o[key])
  return out
}
const withId = o => ({ id: o.id, ...shapeOf(o) })
const resolveRef = (ref, ids) => ref.startsWith('h:') ? ref.slice(2) : ids.get(ref)
function assertState(m, state, ids, label) {
  const actual = m.doc.objects.map(withId)
  const wanted = state.map(({ ref, ...rest }) => ({ id: resolveRef(ref, ids), ...rest }))
  assert.deepEqual(actual, wanted, label)
}
function plainSvg(state) {
  return { width: 1200, height: 800, version: 0, objects: state.map(object => structuredClone(object)) }
}
function refSvg(state, ids) {
  return { width: 1200, height: 800, version: 0, objects: state.map(({ ref, ...rest }) => ({ id: resolveRef(ref, ids), ...rest })) }
}

test('Property 历史快照、保存与无变化操作保持撤销重做和非目标对象', async t => {
  const seed = propertySeed(), samples = 28, steps = 32
  for (let sample = 0; sample < samples; sample++) {
    await propertySample(seed, sample, async (rng, derived, trace) => {
      const { m, files, calls, fireTimers } = propertyEnv(t)
      const ids = new Map()
      let history = [[]], cursor = 0, revision = 0, dirty = false, disk = null, hand = 0, ai = 0
      const ops = [['hand', 24], ['aiDraw', 16], ['aiUpdate', 12], ['undo', 16], ['redo', 12], ['save', 10], ['autosave', 7], ['view', 5], ['noop', 4]]
      const total = ops.reduce((n, [, weight]) => n + weight, 0)
      function pick() {
        let roll = rng() * total
        for (const [name, weight] of ops) if ((roll -= weight) < 0) return name
        return 'view'
      }
      function push(next) {
        history = history.slice(0, cursor + 1).concat([next])
        if (history.length > 51) history.shift()
        cursor = history.length - 1
      }
      for (let step = 0; step < steps; step++) {
        let op = pick()
        if (op === 'aiUpdate' && history[cursor].length === 0) op = 'hand'
        trace.push(step + ':' + op)
        if (op === 'hand') {
          const id = 'h-' + (++hand)
          const object = { id, type: 'circle', x: 10 + propertyInt(rng, 380), y: 20 + propertyInt(rng, 160), r: 6 + propertyInt(rng, 16), stroke: '#222222', fill: ['#dc2626', '#2563eb', 'none'][propertyInt(rng, 3)], strokeWidth: 4 }
          drawPen(m, object)
          push([...history[cursor], { ref: 'h:' + id, ...shapeOf(object) }])
          revision++; dirty = true
        } else if (op === 'aiDraw') {
          const count = rng() < 0.3 ? 2 : 1
          const objects = Array.from({ length: count }, () => ({ type: 'circle', x: 450 + propertyInt(rng, 120), y: 40 + propertyInt(rng, 200), r: 5 + propertyInt(rng, 15) }))
          const result = await m.run({ turn: m.snapshot(), args: { action: 'draw', objects } })
          assert.equal(result.success, true, result.error)
          assert.equal(result.changedIds.length, count)
          const next = [...history[cursor]]
          for (let k = 0; k < count; k++) {
            const ref = 'a' + (++ai)
            ids.set(ref, result.changedIds[k])
            next.push({ ref, ...shapeOf({ ...objects[k], stroke: '#222222', fill: 'none', strokeWidth: 4 }) })
          }
          push(next)
          revision++; dirty = true
        } else if (op === 'aiUpdate') {
          const index = propertyInt(rng, history[cursor].length), target = history[cursor][index]
          const fill = target.fill === '#16a34a' ? '#dc2626' : '#16a34a'
          const result = await m.run({ turn: m.snapshot(), args: { action: 'update', id: resolveRef(target.ref, ids), changes: { fill } } })
          assert.equal(result.success, true, result.error)
          push(history[cursor].map((o, i) => i === index ? { ...o, fill } : o))
          revision++; dirty = true
        } else if (op === 'undo') {
          m.undo()
          if (cursor > 0) { cursor--; revision++; dirty = true }
        } else if (op === 'redo') {
          m.redo()
          if (cursor + 1 < history.length) { cursor++; revision++; dirty = true }
        } else if (op === 'noop') {
          assert.equal(m.commit({ ...m.doc }, 'pen'), false)
        } else if (op === 'view') {
          const result = await m.run({ turn: m.snapshot(), args: { action: 'view', dx: 4 + propertyInt(rng, 10), dy: -propertyInt(rng, 10) } })
          assert.equal(result.success, true, result.error)
        } else if (op === 'save') {
          await m.save()
          dirty = false
          disk = history[cursor]
        } else {
          const before = calls.filter(c => c.action === 'save').length
          await fireTimers()
          if (dirty) { dirty = false; disk = history[cursor] }
          else assert.equal(calls.filter(c => c.action === 'save').length, before)
        }
        assert.equal(m.s.revision, revision, 'revision after ' + op)
        assert.equal(m.s.dirty, dirty, 'dirty after ' + op)
        assert.equal(m.s.canUndo, cursor > 0, 'canUndo after ' + op)
        assert.equal(m.s.canRedo, cursor + 1 < history.length, 'canRedo after ' + op)
        assertState(m, history[cursor], ids, 'objects after ' + op)
        if (disk) assert.equal(files.get(m.s.path)?.svg, toSVG(refSvg(disk, ids)), 'saved file after ' + op)
      }
    })
  }
})

test('Property 保存中续画与撤销重做在迟到回执下不丢修改且预览文件一致', async t => {
  const seed = propertySeed(), samples = 24
  for (let sample = 0; sample < samples; sample++) {
    await propertySample(seed, sample, async (rng, derived, trace) => {
      const { m, calls, files, gateNext, fireTimers } = propertyEnv(t)
      const list = () => m.doc.objects.map(withId)
      let history = [[]], cursor = 0, revision = 0, hand = 0
      function penAt(id, x, y = 90) {
        const object = { id, type: 'circle', x, y, r: 9, stroke: '#222222', fill: '#2563eb', strokeWidth: 4 }
        drawPen(m, object)
        history = history.slice(0, cursor + 1).concat([[...history[cursor], { id, ...shapeOf(object) }]])
        cursor = history.length - 1
        revision++
      }
      const initial = 1 + propertyInt(rng, 4)
      for (let i = 0; i < initial; i++) penAt('s-' + (++hand), 20 + 30 * hand)
      const premoves = propertyInt(rng, 4)
      for (let i = 0; i < premoves; i++) {
        if (rng() < 0.5) {
          m.undo()
          if (cursor > 0) { cursor--; revision++; trace.push('pre:undo') }
          else trace.push('pre:undo-boundary')
        } else {
          m.redo()
          if (cursor + 1 < history.length) { cursor++; revision++; trace.push('pre:redo') }
          else trace.push('pre:redo-boundary')
        }
      }
      const gate = gateNext('save')
      const saving = m.save()
      await gate.started
      const snapshot = structuredClone(history[cursor])
      const snapshotRevision = revision
      assert.equal(m.s.busy, true)
      assert.equal(m.s.revision, snapshotRevision)
      assert.deepEqual(list(), snapshot)
      trace.push('save-snapshot:' + cursor)
      assert.deepEqual(calls.filter(c => c.action === 'save').at(-1).document.objects.map(withId), snapshot)
      let changed = false
      const nested = 1 + propertyInt(rng, 5)
      for (let i = 0; i < nested; i++) {
        const roll = rng()
        const op = roll < 0.35 ? 'pen' : roll < 0.6 ? 'undo' : roll < 0.8 ? 'redo' : roll < 0.9 ? 'view' : 'noop'
        trace.push('nested:' + op)
        if (op === 'pen') {
          penAt('n-' + (++hand), 40 + 20 * hand, 200)
          changed = true
        } else if (op === 'undo') {
          m.undo()
          if (cursor > 0) { cursor--; revision++; changed = true }
        } else if (op === 'redo') {
          m.redo()
          if (cursor + 1 < history.length) { cursor++; revision++; changed = true }
        } else if (op === 'view') {
          const result = await m.run({ turn: m.snapshot(), args: { action: 'view', dx: 5, dy: -3 } })
          assert.equal(result.success, true, result.error)
        } else {
          assert.equal(m.commit({ ...m.doc }, 'pen'), false)
        }
      }
      const finalState = structuredClone(history[cursor])
      const finalRevision = revision
      assert.equal(m.s.revision, finalRevision)
      assert.deepEqual(list(), finalState)
      assert.equal(m.s.canUndo, cursor > 0)
      assert.equal(m.s.canRedo, cursor + 1 < history.length)
      const savesBeforeRelease = calls.filter(c => c.action === 'save').length
      gate.release()
      await saving
      const savedSvg = files.get(m.s.path).svg
      assert.equal(savedSvg, toSVG(plainSvg(snapshot)), 'late reply only confirms the snapshot started')
      assert.equal(m.s.busy, false)
      assert.equal(m.s.revision, finalRevision, 'late save reply cannot change revision')
      assert.deepEqual(list(), finalState, 'late save reply cannot roll back newer content')
      assert.equal(m.s.canUndo, cursor > 0, 'late save reply keeps Undo availability')
      assert.equal(m.s.canRedo, cursor + 1 < history.length, 'late save reply keeps Redo availability')
      assert.equal(m.s.dirty, changed, 'late save reply only marks unchanged snapshots saved')
      assert.equal(m.s.status, changed ? '有新修改未保存' : '已保存到工作区')
      assert.equal(m.s.recent[0].path, m.s.path)
      assert.equal(m.s.recent[0].thumbnail, savedSvg, 'thumbnail keeps the saved snapshot')
      assert.equal(calls.filter(c => c.action === 'save').length, savesBeforeRelease)
      const savesBeforeAuto = calls.filter(c => c.action === 'save').length
      await fireTimers()
      if (changed) {
        assert.equal(calls.filter(c => c.action === 'save').length, savesBeforeAuto + 1, 'newer edits schedule the next save')
        assert.equal(m.s.dirty, false)
        assert.equal(m.s.status, '已保存到工作区')
        assert.equal(files.get(m.s.path).svg, toSVG(plainSvg(finalState)))
      } else {
        assert.equal(calls.filter(c => c.action === 'save').length, savesBeforeAuto, 'unchanged snapshot needs no extra save')
        assert.equal(m.s.dirty, false)
        assert.equal(files.get(m.s.path).svg, savedSvg)
      }
      assert.equal(m.s.revision, finalRevision)
      assert.deepEqual(list(), finalState)
      if (cursor > 0) {
        const past = history[cursor - 1]
        m.undo()
        assert.equal(m.s.revision, finalRevision + 1)
        assert.deepEqual(list(), past)
        assert.equal(m.s.canRedo, true)
        m.redo()
        assert.deepEqual(list(), finalState)
      }
      if (cursor + 1 < history.length) {
        const future = history[cursor + 1]
        const base = m.s.revision
        m.redo()
        assert.equal(m.s.revision, base + 1)
        assert.deepEqual(list(), future)
        assert.equal(m.s.canUndo, true)
        m.undo()
        assert.deepEqual(list(), finalState)
        assert.equal(m.s.canRedo, true)
      }
    })
  }
})

test('Property 换作与另存副本隔离旧快照和旧轮次且不改动新作品与原文件', async t => {
  const seed = propertySeed(), samples = 18, switches = ['new', 'open', 'copy']
  for (let sample = 0; sample < samples; sample++) {
    await propertySample(seed, sample, async (rng, derived, trace) => {
      const { m, make, files } = propertyEnv(t)
      let history = [[]], cursor = 0, revision = 0, hand = 0
      function addHand(id, x, y) {
        const object = { id, type: 'circle', x, y, r: 8, stroke: '#222222', fill: '#2563eb', strokeWidth: 4 }
        drawPen(m, object)
        history = history.slice(0, cursor + 1).concat([[...history[cursor], { id, ...shapeOf(object) }]])
        cursor = history.length - 1
        revision++
      }
      const initial = 1 + propertyInt(rng, 3)
      for (let i = 0; i < initial; i++) addHand('h-' + (++hand), 20 + 25 * hand, 60 + 20 * i)
      for (let i = 0; i < propertyInt(rng, 3); i++) {
        if (rng() < 0.5) { m.undo(); if (cursor > 0) { cursor--; revision++; trace.push('pre:undo') } }
        else { m.redo(); if (cursor + 1 < history.length) { cursor++; revision++; trace.push('pre:redo') } }
      }
      await m.save('drawings/first.svg')
      assert.equal(m.s.dirty, false)
      const firstSavedSvg = files.get('drawings/first.svg').svg
      assert.equal(firstSavedSvg, toSVG(plainSvg(history[cursor])))
      if (rng() < 0.5) {
        addHand('u-' + (++hand), 520, 220)
        trace.push('unsaved-hand')
      }
      const kind = switches[sample % switches.length]
      trace.push('switch:' + kind)
      let otherState = null
      if (kind === 'open') {
        const other = make('b')
        const object = { id: 'other-1', type: 'rect', x: 30, y: 40, width: 50, height: 20, stroke: '#222222', fill: '#f59e0b', strokeWidth: 4 }
        drawPen(other, object)
        await other.save('drawings/other.svg')
        otherState = fromSVG(files.get('drawings/other.svg').svg).objects.map(withId)
      }
      const oldGeneration = m.s.generation, oldRevision = m.s.revision
      const oldSnapshot = m.snapshot()
      const oldTurnId = 'old-turn-' + sample
      const viewed = await m.run({ turnId: oldTurnId, turn: oldSnapshot, args: { action: 'view', dx: 2, dy: -1 } })
      assert.equal(viewed.success, true, viewed.error)
      assert.equal(m.s.aiWriteLock, false)
      assert.equal(m.s.revision, oldRevision)
      const preState = structuredClone(history[cursor]), preCursor = cursor
      trace.push('old-turn-active')
      if (kind === 'new') {
        const switched = await m.newDocument()
        assert.equal(switched, true)
        assert.notEqual(m.s.generation, oldGeneration, 'new work needs a new generation')
        assert.equal(m.s.path, '')
        assert.equal(m.s.dirty, false)
        assert.equal(m.s.revision, oldRevision + 1)
        assert.equal(m.s.canUndo, false)
        assert.equal(m.s.canRedo, false)
        assert.deepEqual(m.doc.objects, [])
      } else if (kind === 'open') {
        const switched = await m.open('drawings/other.svg')
        assert.equal(switched, true)
        assert.notEqual(m.s.generation, oldGeneration, 'opened work needs a new generation')
        assert.equal(m.s.path, 'drawings/other.svg')
        assert.equal(m.s.dirty, false)
        assert.equal(m.s.revision, oldRevision + 1)
        assert.equal(m.s.canUndo, false)
        assert.equal(m.s.canRedo, false)
        assert.deepEqual(m.doc.objects.map(withId), otherState)
      } else {
        await m.saveAs('drawings/copy.svg')
        assert.notEqual(m.s.generation, oldGeneration, 'another work saved as a copy needs a new generation')
        assert.equal(m.s.path, 'drawings/copy.svg')
        assert.equal(m.s.dirty, false)
        assert.equal(m.s.revision, oldRevision)
        assert.equal(m.s.canUndo, preCursor > 0)
        assert.equal(m.s.canRedo, preCursor + 1 < history.length)
        assert.deepEqual(m.doc.objects.map(withId), preState)
        assert.equal(files.get('drawings/copy.svg').svg, toSVG(plainSvg(preState)))
      }
      assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg, 'copying or switching never rewrites the original file')
      const newGeneration = m.s.generation, newRevision = m.s.revision
      const newState = structuredClone(m.doc.objects.map(withId))
      const newCanUndo = m.s.canUndo, newCanRedo = m.s.canRedo, newPath = m.s.path
      const filesAfter = new Map([...files].map(([path, row]) => [path, row.svg]))
      const targetId = preState[0]?.id ?? 'missing'
      function assertUntouched(label) {
        assert.equal(m.s.aiWriteLock, false, label + ' lock')
        assert.equal(m.s.generation, newGeneration, label + ' generation')
        assert.equal(m.s.revision, newRevision, label + ' revision')
        assert.equal(m.s.canUndo, newCanUndo, label + ' canUndo')
        assert.equal(m.s.canRedo, newCanRedo, label + ' canRedo')
        assert.equal(m.s.path, newPath, label + ' path')
        assert.deepEqual(m.doc.objects.map(withId), newState, label + ' objects')
        assert.deepEqual(new Map([...files].map(([path, row]) => [path, row.svg])), filesAfter, label + ' files')
      }
      const staleJobs = [
        ['draw', { action: 'draw', objects: [{ type: 'circle', x: 700, y: 500, r: 15 }] }],
        ['update', { action: 'update', id: targetId, changes: { fill: '#dc2626' } }],
        ['remove', { action: 'remove', id: targetId }],
        ['replace', { action: 'replace', ids: [targetId], objects: [{ type: 'circle', x: 710, y: 510, r: 12 }] }],
        ['undo', { action: 'undo' }],
        ['redo', { action: 'redo' }],
        ['save', { action: 'save', path: 'drawings/stale.svg' }],
        ['view', { action: 'view', dx: 9, dy: -7 }],
        ['close', { action: 'close' }],
        ['new', { action: 'new' }],
        ['open', { action: 'open', path: 'drawings/other.svg' }],
      ]
      for (const [name, args] of staleJobs) {
        trace.push('stale-snapshot:' + name)
        const stale = await m.run({ turn: oldSnapshot, args })
        assert.equal(stale.success, undefined, 'stale snapshot ' + name + ' must be rejected')
        assert.equal(stale.code, 'CANVAS_CHANGED', 'stale snapshot ' + name + ' reason')
        assertUntouched('snapshot ' + name)
        trace.push('stale-turn:' + name)
        const late = await m.run({ turnId: oldTurnId, turn: oldSnapshot, args })
        assert.equal(late.success, undefined, 'stale turn ' + name + ' must be rejected')
        assert.equal(late.code, 'WORK_CHANGED', 'stale turn ' + name + ' reason')
        assertUntouched('turn ' + name)
      }
      const later = { id: 'post-' + sample, type: 'circle', x: 300, y: 300, r: 12, stroke: '#222222', fill: '#16a34a', strokeWidth: 4 }
      drawPen(m, later)
      assert.equal(m.s.revision, newRevision + 1)
      assert.equal(m.s.canUndo, true)
      assert.equal(m.s.canRedo, false)
      assert.deepEqual(m.doc.objects.map(withId), [...newState, { id: later.id, ...shapeOf(later) }])
      assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg)
    })
  }
})

test('保存中续画并撤销重做时迟到回执只确认旧快照，新修改和重做不丢', async t => {
  const { m, calls, files, gateNext, fireTimers } = propertyEnv(t)
  const hand = (id, x) => drawPen(m, { id, type: 'circle', x, y: 80, r: 10, stroke: '#222222', fill: 'none', strokeWidth: 4 })
  hand('h-a', 20); hand('h-b', 60); hand('h-c', 100)
  m.undo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b'])
  assert.equal(m.s.canRedo, true)
  const gate = gateNext('save')
  const saving = m.save()
  await gate.started
  assert.equal(m.s.busy, true)
  const sent = calls.filter(c => c.action === 'save').at(-1)
  assert.deepEqual(sent.document.objects.map(o => o.id), ['h-a', 'h-b'])
  const duringSaveRevision = m.s.revision
  m.redo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canRedo, false)
  hand('h-d', 140)
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c', 'h-d'])
  m.undo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canRedo, true)
  hand('h-e', 180)
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c', 'h-e'])
  assert.equal(m.s.canRedo, false)
  m.undo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canRedo, true)
  const expectedRevision = duringSaveRevision + 5
  assert.equal(m.s.revision, expectedRevision)
  gate.release()
  await saving
  assert.equal(m.s.busy, false)
  assert.equal(m.s.dirty, true, 'a late save reply cannot mark newer edits saved')
  assert.equal(m.s.status, '有新修改未保存')
  assert.equal(m.s.revision, expectedRevision)
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canUndo, true)
  assert.equal(m.s.canRedo, true)
  assert.deepEqual(fromSVG(files.get(m.s.path).svg).objects.map(o => o.id), ['h-a', 'h-b'])
  assert.equal(m.s.recent[0].thumbnail, files.get(m.s.path).svg)
  await fireTimers()
  assert.equal(m.s.dirty, false)
  assert.equal(m.s.status, '已保存到工作区')
  assert.equal(calls.filter(c => c.action === 'save').length, 2)
  assert.deepEqual(fromSVG(files.get(m.s.path).svg).objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canRedo, true)
  m.undo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b'])
  assert.equal(m.s.canRedo, true)
  m.undo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a'])
  assert.equal(m.s.canUndo, true)
  assert.equal(m.s.canRedo, true)
  m.redo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b'])
  m.redo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c'])
  assert.equal(m.s.canRedo, true, 'Redo survives saving and the late reply')
  m.redo()
  assert.deepEqual(m.doc.objects.map(o => o.id), ['h-a', 'h-b', 'h-c', 'h-e'])
  assert.equal(m.s.canRedo, false)
})

test('换作或另存副本后旧快照和旧轮次被拒绝且原文件与新作品不被改动', async t => {
  for (const kind of ['new', 'open', 'copy']) {
    const { m, make, files } = propertyEnv(t)
    const hand = (id, x) => drawPen(m, { id, type: 'circle', x, y: 60, r: 8, stroke: '#222222', fill: '#2563eb', strokeWidth: 4 })
    hand('h-a', 20); hand('h-b', 60)
    await m.save('drawings/first.svg')
    const firstSavedSvg = files.get('drawings/first.svg').svg
    let otherState = null
    if (kind === 'open') {
      const other = make('b')
      const object = { id: 'other-1', type: 'rect', x: 30, y: 40, width: 50, height: 20, stroke: '#222222', fill: '#f59e0b', strokeWidth: 4 }
      drawPen(other, object)
      await other.save('drawings/other.svg')
      otherState = fromSVG(files.get('drawings/other.svg').svg).objects.map(withId)
    }
    const oldGeneration = m.s.generation, oldRevision = m.s.revision
    const oldSnapshot = m.snapshot()
    const oldTurnId = 'old-turn'
    const viewed = await m.run({ turnId: oldTurnId, turn: oldSnapshot, args: { action: 'view', dx: 3, dy: -2 } })
    assert.equal(viewed.success, true, viewed.error)
    assert.equal(m.s.aiWriteLock, false)
    assert.equal(m.s.revision, oldRevision)
    let preState, preCanRedo
    if (kind === 'copy') {
      m.undo()
      preState = structuredClone(m.doc.objects.map(withId))
      preCanRedo = true
      assert.equal(m.s.canRedo, true)
      assert.equal(m.s.canUndo, true)
      await m.saveAs('drawings/copy.svg')
      assert.notEqual(m.s.generation, oldGeneration)
      assert.equal(m.s.path, 'drawings/copy.svg')
      assert.equal(m.s.revision, oldRevision + 1)
      assert.equal(m.s.canRedo, preCanRedo)
      assert.equal(m.s.dirty, false)
      assert.deepEqual(m.doc.objects.map(withId), preState)
      assert.deepEqual(fromSVG(files.get('drawings/copy.svg').svg).objects.map(o => o.id), ['h-a'])
      assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg)
    } else if (kind === 'new') {
      const switched = await m.newDocument()
      assert.equal(switched, true)
      assert.notEqual(m.s.generation, oldGeneration)
      assert.equal(m.s.path, '')
      assert.equal(m.s.revision, oldRevision + 1)
      assert.equal(m.s.dirty, false)
      assert.deepEqual(m.doc.objects, [])
    } else {
      const switched = await m.open('drawings/other.svg')
      assert.equal(switched, true)
      assert.notEqual(m.s.generation, oldGeneration)
      assert.equal(m.s.path, 'drawings/other.svg')
      assert.equal(m.s.revision, oldRevision + 1)
      assert.equal(m.s.dirty, false)
      assert.deepEqual(m.doc.objects.map(withId), otherState)
    }
    assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg, 'the original stays intact')
    const newState = structuredClone(m.doc.objects.map(withId))
    const newGeneration = m.s.generation, newRevision = m.s.revision, newPath = m.s.path
    const newCanUndo = m.s.canUndo, newCanRedo = m.s.canRedo
    const filesAfter = new Map([...files].map(([path, row]) => [path, row.svg]))
    const assertUntouched = label => {
      assert.equal(m.s.aiWriteLock, false, label + ' lock')
      assert.equal(m.s.generation, newGeneration, label + ' generation')
      assert.equal(m.s.revision, newRevision, label + ' revision')
      assert.equal(m.s.path, newPath, label + ' path')
      assert.equal(m.s.canUndo, newCanUndo, label + ' canUndo')
      assert.equal(m.s.canRedo, newCanRedo, label + ' canRedo')
      assert.deepEqual(m.doc.objects.map(withId), newState, label + ' objects')
      assert.deepEqual(new Map([...files].map(([path, row]) => [path, row.svg])), filesAfter, label + ' files')
      assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg, label + ' original')
    }
    for (const action of ['draw', 'update', 'remove', 'replace', 'undo', 'redo', 'save', 'view', 'close', 'new', 'open']) {
      const args = {
        draw: { action: 'draw', objects: [{ type: 'circle', x: 700, y: 500, r: 15 }] },
        update: { action: 'update', id: 'h-a', changes: { fill: '#dc2626' } },
        remove: { action: 'remove', id: 'h-a' },
        replace: { action: 'replace', ids: ['h-a'], objects: [{ type: 'circle', x: 710, y: 510, r: 12 }] },
        undo: { action: 'undo' }, redo: { action: 'redo' },
        save: { action: 'save', path: 'drawings/stale.svg' },
        view: { action: 'view', dx: 9, dy: -7 }, close: { action: 'close' }, new: { action: 'new' },
        open: { action: 'open', path: 'drawings/other.svg' },
      }[action]
      const stale = await m.run({ turn: oldSnapshot, args })
      assert.equal(stale.success, undefined, kind + ' stale snapshot ' + action)
      assert.equal(stale.code, 'CANVAS_CHANGED', kind + ' stale snapshot ' + action + ' reason')
      const late = await m.run({ turnId: oldTurnId, turn: oldSnapshot, args })
      assert.equal(late.success, undefined, kind + ' stale turn ' + action)
      assert.equal(late.code, 'WORK_CHANGED', kind + ' stale turn ' + action + ' reason')
      assertUntouched(kind + ' ' + action)
    }
    const later = { id: 'post-' + kind, type: 'circle', x: 300, y: 300, r: 12, stroke: '#222222', fill: '#16a34a', strokeWidth: 4 }
    drawPen(m, later)
    assert.equal(m.s.revision, newRevision + 1)
    assert.equal(m.s.canUndo, true)
    assert.equal(m.s.canRedo, false)
    assert.deepEqual(m.doc.objects.map(withId), [...newState, { id: later.id, ...shapeOf(later) }])
    assert.equal(files.get('drawings/first.svg').svg, firstSavedSvg)
  }
})
