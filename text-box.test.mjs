import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromSVG, toSVG, createDocument } from './model.mjs'
import { layout, adjust, editedObjects, rows } from './text-box.mjs'
import { createDrawingModel } from './state.mjs'
import { dictionaries, translate } from './drawing-locale.mjs'
import { renderSidebar, findAll, buttons, labelOf } from './ui-test-harness.mjs'

const doc = createDocument()
const raw = {
  id: 'box',
  left: 55,
  top: 21,
  width: 120,
  want: 40,
  fontSize: 24,
  fill: '#abc123',
  text: '  abc<>&"\n\n中文😀🌞 \n',
}
test('editable SVG retains raw text, soft wraps and blank lines without recognizing arbitrary markup', () => {
  const box = layout(doc, raw)
  const objects = editedObjects(doc, box)
  const svg = toSVG({ ...doc, objects })
  assert.ok(box.wraps.length > 0)
  const reopened = fromSVG(svg)
  assert.deepEqual(reopened.objects[0], { ...objects[0], tx: 0, ty: 0 })
  assert.equal(toSVG(reopened), svg)
  assert.equal(rows(objects[0]).filter((r) => r.hard).length, 3)
  for (const invalid of [
    svg.replace('<tspan ', '<tspan onclick="x" '),
    svg.replace('data-hard="0"', 'data-hard="1"'),
    svg.replace('<tspan ', '<script '),
    svg.replace('data-width="120"', 'data-width="-1"'),
  ])
    assert.throws(() => fromSVG(invalid))
})
test('edge and corner dragging preserve size of glyphs, clamp to paper and retain oversized input', () => {
  const b = layout(doc, raw)
  for (const dir of ['n', 's', 'w', 'e', 'ne', 'nw', 'se', 'sw', 'move']) {
    const next = layout(doc, adjust(b, dir, -120, -210))
    assert.equal(next.fontSize, b.fontSize)
    assert.ok(
      next.left >= 0 &&
        next.top >= 0 &&
        next.left + next.width <= doc.width &&
        next.top + next.height <= doc.height,
    )
  }
  const wide = layout(doc, adjust(b, 'e', 400, 0))
  assert.ok(wide.wraps.length < b.wraps.length)
  const huge = layout(doc, { ...b, text: '字\n'.repeat(90) })
  assert.ok(huge.overflow)
  assert.equal(huge.text.length, 180)
})
test('a rejected copy keeps the original save state and future saves usable', async () => {
  const m = createDrawingModel('copy', {
    language: () => 'en',
    schedule: () => 0,
    backend: {
      async call(action, { path } = {}) {
        if (action === 'save' && path === 'drawings/exists.svg') throw Error('文件已存在，未覆盖')
        return { version: 'v1' }
      },
    },
  })
  assert.match(m.s.displayName, /^Drawing-/)
  await m.save('original.svg')
  const before = m.s
  await assert.rejects(m.saveAs('exists.svg'))
  assert.equal(m.s.status, before.status)
  assert.equal(m.s.path, before.path)
  assert.equal(m.s.saveConflict, false)
  m.commit({ ...doc, objects: editedObjects(doc, layout(doc, raw)) })
  await m.save()
  assert.equal(m.s.dirty, false)
})
test('locale resources share all keys and named placeholders, fallback is English', () => {
  const languages = ['zh','en','ja','es','fr','de','ru','pt']
  assert.deepEqual(Object.keys(dictionaries), languages)
  for (const lang of languages) {
    assert.deepEqual(Object.keys(dictionaries[lang]), Object.keys(dictionaries.zh))
    for (const key of Object.keys(dictionaries.en)) {
      const params = (code) => dictionaries[code][key].match(/\{\w+\}/g)?.sort()
      assert.ok(dictionaries[lang][key].trim(), key)
      assert.deepEqual(params(lang), params('zh'), key)
    }
    const model = createDrawingModel('new', {language: () => lang, schedule: () => 0})
    assert.ok(model.s.displayName.startsWith(dictionaries[lang].prefix+'-'))
  }
  assert.equal(translate(null, 'fr')('copy', { name: '作品' }), 'Copie de 作品')
  assert.equal(translate(null, 'unknown')('copy', { name: '作品' }), '作品 copy')
})
test('IME confirmation and local undo stay inside the text box. Ctrl S commits once before saving', async () => {
  const calls = []
  const ui = renderSidebar(
    { tool: 'text' },
    { model: { commit: (d) => calls.push(d), save: () => calls.push('saved') } },
  )
  const main = findAll(ui.tree, (n) => n.type === 'main')[0].props
  const event = {
    button: 0,
    clientX: 30,
    clientY: 40,
    currentTarget: ui.fakes.find((el) => el.className === 'dd-workspace'),
    target: { closest: () => ({}) },
  }
  main.onPointerDown(event)
  main.onPointerUp(event)
  const editor = () => findAll(ui.rerender(), (n) => n.type === 'textarea')[0].props
  const key = (key) =>
    findAll(ui.rerender(), (n) => n.type === 'section')[0].props.onKeyDown({
      key,
      ctrlKey: true,
      preventDefault() {},
      stopPropagation() {},
    })
  editor().onCompositionStart()
  key('Enter')
  key('Escape')
  editor().onChange({ target: { value: '作品' } })
  editor().onCompositionEnd()
  key('z')
  assert.equal(calls.length, 0)
  key('s')
  await Promise.resolve()
  assert.equal(calls[0].objects[0].text, '作品')
  assert.equal(calls[1], 'saved')
  assert.ok(buttons(ui.rerender()).some((b) => labelOf(b) === '文本框'))
})
