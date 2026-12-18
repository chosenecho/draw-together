import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

// Wheel over the artboard is the drawing pan/zoom gesture. It must consume the event at the
// workspace through a non-passive native listener; otherwise the browser also scrolls any
// document-level overflow (for example PDF.js helper canvases left on body) behind the panel.
test('artboard wheel gesture prevents page scrolling', async () => {
  const ui = await readFile(new URL('./ui.mjs', import.meta.url), 'utf8')
  assert.match(ui, /el\.addEventListener\('wheel',consume,\{passive:false\}\)/)
  assert.match(ui, /el\.removeEventListener\('wheel',consume\)/)
  assert.doesNotMatch(ui, /onWheel:e=>\{[^}]*e\.preventDefault\(\)/)
})
