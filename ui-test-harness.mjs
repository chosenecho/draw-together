// Offline renderer for ui.mjs tests: a tiny synchronous React stand-in that also commits refs and
// runs effects, so tests exercise the real component tree, its event handlers and its lifecycle
// instead of matching source text. No browser DOM is needed; fake elements only record listeners.
import {createDrawingUI} from './ui.mjs'

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    constructor(callback) { this.callback = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

if (typeof globalThis.IntersectionObserver === 'undefined') {
  globalThis.IntersectionObserver = class IntersectionObserver {
    observe() {}
    disconnect() {}
  }
}

if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
  }
}

if (typeof globalThis.DOMPoint === 'undefined') {
  globalThis.DOMPoint = class DOMPoint {
    constructor(x, y) { this.x = x; this.y = y }
    matrixTransform() { return this }
  }
}

if (typeof globalThis.requestAnimationFrame === 'undefined') globalThis.requestAnimationFrame = callback => callback()

export function baseState() {
  return {
    path: 'drawings/test.svg', generation: 'ui-test-document', displayName: 'test.svg', fileVersion: '', revision: 3, visible: true,
    dirty: false, tool: 'pen', size: 6, aiWriteLock: false, status: '', zoom: 1,
    color: '#2463eb', recent: [], canUndo: true, canRedo: false,
    aiStatus: '', aiNotice: '', changedIds: [], saveConflict: false,
  }
}

function fakeElement(node) {
  const props = node?.props ?? {}
  const element = {
    tagName: String(node?.type ?? '').toUpperCase(),
    className: typeof props.className === 'string' ? props.className : '',
    listeners: [],
    addEventListener(type, listener, options) { this.listeners.push({type, listener, options}) },
    removeEventListener(type, listener) { this.listeners = this.listeners.filter(l => !(l.type === type && l.listener === listener)) },
    querySelector(selector) {
      if (selector === '[data-canvas]') return {getScreenCTM() { return {inverse() { return {} }} }}
      return null
    },
    querySelectorAll() { return [] },
    contains() { return false },
    getBoundingClientRect() { return {left: 0, top: 0, width: this.clientWidth, height: this.clientHeight} },
    focus() {},
    setPointerCapture() {},
    clientWidth: 700, clientHeight: 500,
  }
  return element
}

export function renderSidebar(overrides = {}, options = {}) {
  const calls = []
  const lifecycle = []
  const s = {...baseState(), ...overrides}
  const m = {
    doc: options.doc ?? {width: 1200, height: 800, objects: [], version: 0},
    s,
    sub: () => () => {},
    set: patch => { Object.assign(s, patch); calls.push({set: patch}) },
    call: async () => ({}),
    visibility: visible => { lifecycle.push({visibility: visible}) },
    syncTurn: turn => { lifecycle.push({syncTurn: turn}) },
    beginHand: () => { lifecycle.push({beginHand: true}); return true },
    endHand: () => { lifecycle.push({endHand: true}) },
    stopTurn: () => { lifecycle.push({stopTurn: true}); Object.assign(s, {aiStatus:'done', aiWriteLock:false, aiNotice:'绘画已停止'}) },
    view: async () => { lifecycle.push({view: true}); return {} },
    undo: () => { calls.push({undo: true}); return true },
    redo: () => { calls.push({redo: true}); return true },
    save: async () => { calls.push({save: true}); return {version: '1'} },
    ...(options.model ?? {}),
  }
  if (m.s !== s) Object.assign(s, m.s)
  const slots = []
  let cursor = 0
  let effects = []
  let tree = null
  const dom = new WeakMap()
  const fakes = []

  const React = {
    createElement: (type, props, ...children) => ({type, props: props ?? {}, children: children.flat(Infinity)}),
    useRef: initial => {
      const i = cursor++
      if (!(i in slots)) slots[i] = {kind: 'ref', value: {current: initial}}
      return slots[i].value
    },
    useState: initial => {
      const i = cursor++
      if (!(i in slots)) slots[i] = {kind: 'state', value: typeof initial === 'function' ? initial() : initial}
      const slot = slots[i]
      const set = value => { slot.value = typeof value === 'function' ? value(slot.value) : value }
      return [slot.value, set]
    },
    useEffect: (create, deps) => {
      const i = cursor++
      if (!(i in slots)) slots[i] = {kind: 'effect', mounted: false}
      effects.push({slot: slots[i], create, deps})
    },
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  }

  function attachRefs(node) {
    if (Array.isArray(node)) {
      for (const child of node) attachRefs(child)
      return
    }
    if (!isElement(node)) return
    const ref = node.props.ref
    if (ref && typeof ref === 'object' && 'current' in ref) {
      if (!dom.has(ref)) {
        const element = fakeElement(node)
        dom.set(ref, element)
        fakes.push(element)
      }
      ref.current = dom.get(ref)
    }
    for (const child of node.children) attachRefs(child)
  }

  function flushEffects() {
    const pending = effects
    effects = []
    for (const {slot, create, deps} of pending) {
      const changed = !slot.mounted || deps === undefined ||
        !slot.deps || deps.length !== slot.deps.length || deps.some((dep, i) => !Object.is(dep, slot.deps[i]))
      if (!changed) continue
      if (slot.cleanup) {
        try { slot.cleanup() } catch {}
        slot.cleanup = undefined
      }
      slot.mounted = true
      slot.deps = deps
      const cleanup = create()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
  }

  const h = React.createElement
  const stub = (name, render) => props => {
    options.onPrimitive?.(name, props)
    return render(props)
  }
  const primitives = {
    Button: stub('Button', ({children, ...props}) => h('button', {type:'button', ...props}, children)),
    Input: stub('Input', props => h('span', null, h('input', props))),
    Tooltip: stub('Tooltip', ({children}) => children),
    Menu: stub('Menu', ({open, anchor, children}) => {
      const surface = h('div', {role:'menu'}, children)
      if (open) children.props.ref?.({
        closest: selector => selector === '[role="menu"]' ? {
          setAttribute: (key, value) => { surface.props[key] = value },
        } : null,
      })
      return h('span', null, anchor, open && surface)
    }),
    Modal: stub('Modal', ({open, title, children, className}) => open && h('div', {
      role:'dialog', 'aria-modal':true, 'aria-label':title, className,
    }, children)),
  }
  const Body = createDrawingUI(React, () => m, () => {}, () => {}, primitives)
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand)
    if (!isElement(node)) return node
    if (typeof node.type === 'function') return expand(node.type({...node.props, children:node.children.length === 1 ? node.children[0] : node.children}))
    node.children = node.children.map(expand)
    return node
  }
  function rerender() {
    cursor = 0
    tree = expand(Body({sessionId: options.sessionId ?? 'ui-test', inputActions: []}))
    attachRefs(tree)
    flushEffects()
    return tree
  }
  rerender()
  calls.length = 0 // mount effects (for example cancelling a live drag) are not user interactions
  function unmount() {
    for (const slot of slots) {
      if (slot?.kind === 'effect' && slot.cleanup) {
        try { slot.cleanup() } catch {}
        slot.cleanup = undefined
      }
    }
  }
  return {tree, calls, lifecycle, s, m, dom, fakes, rerender, unmount, getTree: () => tree}
}

export const isElement = node => node !== null && typeof node === 'object' && !Array.isArray(node)

export function findAll(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (isElement(node)) {
    if (predicate(node)) out.push(node)
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}

export function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

export const labelOf = node => node.props['aria-label'] ?? node.props.title ?? textOf(node)
export const buttons = node => findAll(node, n => n.type === 'button')

export const viewButtons = ['缩小', '恢复 100%', '放大', '适应窗口']

export function footerOf(tree) {
  const found = findAll(tree, n => n.type === 'footer')
  if (found.length !== 1) throw Error('the sidebar renders exactly one footer')
  return found[0]
}
