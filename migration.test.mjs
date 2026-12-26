import {resolve} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './host-fixture.mjs'
import { fromSVG, toSVG } from './model.mjs'

// Captured from the published 0.4.4 host with a synthetic circle moved from x=44 to x=89.
const {saved, svg} = JSON.parse(readFileSync(new URL('./tests/product/legacy-0.4.4.json', import.meta.url)))

test('dsh-drawing 0.4.4 session recovers with undo and redo after package rename', async t => {
  const rows = new Map([['A', {data: JSON.stringify({...saved,root:resolve(saved.root)})}]])
  const host = fixture(t, {rows})
  host.end(1)
  const current = await host.send('snapshot')
  assert.deepEqual(current.doc, saved.state.document)
  assert.equal(current.state.displayName, saved.state.displayName)
  assert.equal(current.state.dirty, true)
  assert.equal((await host.send('undo')).doc.objects[0].x, 44)
  assert.deepEqual((await host.send('redo')).doc.objects, current.doc.objects)
  assert.deepEqual((await fixture(t, {rows}).send('snapshot')).doc.objects, current.doc.objects)
})

test('dsh-drawing 0.4.4 workspace SVG remains editable and round trips', () => {
  const doc = fromSVG(svg)
  assert.equal(doc.objects.length, 1)
  const circle = doc.objects[0]
  assert.deepEqual([circle.x, circle.y, circle.r, circle.fill], [89, 57, 16, '#152755'])
  circle.x += 10
  assert.equal(fromSVG(toSVG(doc)).objects[0].x, 99)
})
