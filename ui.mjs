import { translate, useLanguage } from './drawing-locale.mjs'
import { layout, adjust, bounds, rows, font, clamp, editedObjects } from './text-box.mjs'
import { toSVG } from './model.mjs'

// View transforms and temporary marks never enter the document or its SVG export.
export function createDrawingUI(
  React,
  model,
  show,
  insertInstruction,
  { Button, Input, Menu, Modal, Tooltip },
  locale,
) {
  const { createElement: h, useEffect, useRef, useState, useSyncExternalStore } = React
  const uid = () => crypto.randomUUID()
  const icons = {
    pen: 'M3 15L13 5l4 4L7 19H3zM11 7l4 4',
    erase: 'M2.5 13l8-9 7 7-8 9h-2zM6.5 8.5l7 7',
    shape: 'M4 6h12v12H4z',
    text: 'M3 5h14M10 5v14M7 19h6',
    undo: 'M7 5L3 9l4 4M3 9h8a6 6 0 010 12',
    redo: 'M13 5l4 4-4 4M17 9H9a6 6 0 000 12',
    pan: 'M8 11.5V6.5a1 1 0 012 0v5-7a1 1 0 012 0v7-6a1 1 0 012 0v6-3a1 1 0 012 0v7l-3 5H9l-5-7a1 1 0 012-1z',
    file: 'M4 10.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3m6 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3m6 0a1.5 1.5 0 110 3 1.5 1.5 0 010-3',
    fit: 'M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5',
  }
  Object.assign(icons, {
    move: 'M10 2v20M1 12h18M7 5l3-3 3 3M7 19l3 3 3-3M4 9l-3 3 3 3M16 9l3 3-3 3',
    remove: 'M2 6h16M5 6l1 15h8l1-15M7 5V3h6v2M8 10v7m4-7v7',
    minus: 'M3 12h14',
    plus: 'M3 12h14M10 5v14',
    circle: 'M18 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    line: 'M3 19L17 5',
    arrow: 'M3 19L17 5M8 5h9v9',
    done: 'M2 12l5 5L18 6',
  })
  const t = translate(locale)
  const shapes = ['rect', 'circle', 'line', 'arrow']
  const palette = [
    '#111827',
    '#ffffff',
    '#64748b',
    '#ef4444',
    '#f59e0b',
    '#16a34a',
    '#0891b2',
    '#2463eb',
    '#9333ea',
    '#db2777',
  ]
  const icon = (name) =>
    h(
      'svg',
      {
        width: 16,
        height: 16,
        viewBox: '0 0 20 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: icons[name] || icons.shape }),
    )
  const css = /* CSS */ `
.dsh-drawing{height:100%;display:flex;flex-direction:column;position:relative;min-width:0;container-type:inline-size;overflow:hidden;font-size:13px;color:var(--dsw-alias-label-primary);--dd-focus:var(--dsw-alias-link,#2563eb)}
.dsh-drawing *{box-sizing:border-box}
.dsh-drawing button{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:0;height:32px;padding:0 7px;font:inherit;border-radius:7px;cursor:pointer;color:inherit;border:0;background:transparent}
.dsh-drawing button:enabled:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-drawing button:disabled{cursor:default;opacity:.45}
.dsh-drawing :is(button,input):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:-2px}
.dd-toolbar,.dd-group,.dd-file,.dd-zoom,.dd-ai,.dd-colors,.dd-dock,.dd-editbar,.dd-dialog-actions,.dsh-drawing footer{display:flex;align-items:center;gap:4px}
.dd-toolbar,.dsh-drawing footer{justify-content:space-between;padding:5px 8px}
.dd-toolbar{border-bottom:1px solid var(--dsw-alias-border-l1)}
.dd-file{min-width:0}.dd-drafts{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dd-zoom{flex-shrink:0;margin-left:auto}.dd-zoom button{height:28px}
.dd-ai{flex-basis:100%;justify-content:space-between}
.dd-workspace{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding-bottom:60px;touch-action:none;user-select:none}
.dd-workspace>svg{box-shadow:0 2px 8px #0002;max-width:none;max-height:none}
.dd-empty{position:absolute;left:calc(50% + var(--dd-view-x));top:calc(50% - 30px + var(--dd-view-y));transform:translate(-50%,-50%);display:flex;align-items:center;gap:8px;width:max-content;max-width:min(88%,480px);text-align:center;pointer-events:none}
.dd-empty svg{flex-shrink:0}
.dd-pop{max-height:60vh;overflow:auto}.dd-pop button{display:flex;align-items:center;gap:8px;width:100%;text-align:left;overflow-wrap:anywhere}
.dd-pop hr{border:0;border-top:1px solid var(--dsw-alias-border-l1)}
.dd-muted{color:var(--dsw-alias-label-secondary);padding:4px 8px}
.dd-recent img{object-fit:contain;background:#fff}.dd-recent span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dd-notice{position:absolute;z-index:4;left:8px;right:8px;top:8px;margin:auto;width:fit-content;max-width:calc(100% - 16px);display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--dsw-alias-button-floating-fill);overflow-wrap:anywhere}
.dd-notice button{flex-shrink:0}
.dd-notice{flex-wrap:wrap;max-height:95%;overflow:auto}
.dd-notice>:first-child:not(button){flex:1 1 150px;min-width:0}
.dd-source,.dd-folder,.dd-dialog{overflow-wrap:anywhere;min-width:0}
.dd-source,.dd-folder{font-size:13px;line-height:1.5}
.dd-source span,.dd-path{color:var(--dsw-alias-label-secondary)}
.dd-card .dd-source,.dd-card .dd-folder{margin-bottom:12px}
.dd-gallery .dd-source,.dd-gallery .dd-folder{margin:0}
.dd-folder label{grid-template-columns:minmax(0,1fr)}
.dd-folder select{width:100%;min-width:0;font:inherit;color:inherit;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:6px}
.dd-path{display:none}
.dd-folder:focus-within .dd-path{display:block}
.dd-origin{min-width:0;flex:1 1 110px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.dd-origin:focus{white-space:normal;overflow-wrap:anywhere;max-height:4.5em;overflow:auto}
.dd-source:focus::after,.dd-origin:focus::after{display:block;content:attr(title);font-size:12px;color:var(--dsw-alias-label-secondary)}
.dd-pop .dd-recent small{display:block;white-space:normal;overflow-wrap:anywhere}
.dd-pop .dd-recent{height:auto;min-height:42px}
.dd-dialog{max-height:100%;overflow:auto}
.dd-backdrop{position:absolute;inset:0;z-index:10;display:grid;place-items:center}
.dd-dialog{width:min(360px,calc(100% - 24px));padding:16px;background:var(--dsw-alias-button-floating-fill)}
.dd-dialog h2{font-size:15px;margin:0 0 12px}.dd-dialog-actions{flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-top:14px}
.dd-dock,.dd-editbar,.dd-properties{position:absolute;z-index:2;padding:5px;border-radius:13px;background:var(--dsw-alias-button-floating-fill,var(--dsw-alias-bg-base));border:1px solid var(--dsw-alias-border-l2);box-shadow:0 3px 14px #0002,0 1px 3px #0001}
.dd-dock{bottom:10px;left:50%;transform:translateX(-50%);width:max-content}
.dd-editbar,.dd-dock{max-width:calc(100% - 10px)}
.dd-dock button,.dd-editbar button{flex-shrink:0;min-width:30px}
.dd-editbar span{font-variant-numeric:tabular-nums;min-width:22px;text-align:center}
.dd-editbar .dd-done{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted)}
.dd-sep{height:19px;border-left:1px solid var(--dsw-alias-border-l2);margin:0 2px}
.dd-ink i{display:block;width:17px;height:17px;border:1px solid #888;border-radius:50%}
.dd-shape:after{content:'';border:3px solid transparent;border-top-color:currentColor;margin-top:4px}
.dd-properties{bottom:calc(100% + 8px);right:0;display:grid;gap:10px;padding:12px;width:min(224px,90cqw);max-height:300px;overflow:auto}
.dd-editbar[data-below=true] .dd-properties{top:calc(100% + 8px);bottom:auto}
.dd-properties label{display:flex;align-items:center;justify-content:space-between;gap:6px}
.dd-properties input[type=range]{width:94px}.dd-properties input[type=color]{width:32px;height:26px}
.dd-colors{gap:8px;flex-wrap:wrap}
.dsh-drawing .dd-swatch{border:1px solid #888;width:24px;height:24px;padding:0;min-width:0;border-radius:50%;color:white;text-shadow:0 0 3px black}
.dsh-drawing .dd-swatch[aria-pressed=true]{outline:2px solid var(--dd-focus);outline-offset:2px}
.dd-editor,.dd-ghost{position:absolute;outline:2px solid #2563eb;box-shadow:0 0 0 3px white}
.dd-ghost{pointer-events:none;outline-style:dashed}
.dd-editor textarea{position:absolute;top:0;left:0;display:block;transform-origin:0 0;background:#ffffffea;resize:none;outline:none;border:0;border-radius:0;margin:0;padding:6px 10px;font-kerning:none;font-variant-ligatures:none;white-space:pre-wrap;word-break:break-all;overflow-wrap:anywhere;text-shadow:0 0 1px #0008;caret-color:#1252c7;user-select:text;touch-action:auto}
.dd-editor textarea::placeholder{color:#646464;text-shadow:none}
.dd-editor textarea::selection{color:white;background:#134bc0}
.dd-edge{position:absolute;cursor:move}.dd-edge.n,.dd-edge.s{left:0;right:0;height:8px}.dd-edge.e,.dd-edge.w{top:0;bottom:0;width:8px}
.dd-edge.n{top:-5px}.dd-edge.s{bottom:-5px}.dd-edge.e{right:-5px}.dd-edge.w{left:-5px}
.dsh-drawing .dd-handle{position:absolute;width:11px;height:11px;transform:translate(-50%,-50%);border:2px solid #2563eb;background:white;padding:0;border-radius:3px}
@container(max-width:360px){.dd-dock,.dd-editbar,.dd-zoom,.dd-group,.dd-file{gap:1px}.dsh-drawing button{padding-inline:4px}.dd-dock button,.dd-editbar button{min-width:26px}.dd-toolbar,.dsh-drawing footer{padding:4px}.dd-drafts{max-width:96px}.dd-editbar span{font-size:12px}}
`
  const theme = /* CSS */ `
.dd-pop{min-width:180px;max-width:min(340px,90vw)}
.dd-pop button[aria-pressed=true],.dd-grid button[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-active)}
.dd-card[role=dialog]{padding:20px;max-height:100%;overflow:auto}
.dd-card.dd-gallery-card[role=dialog]{width:min(596px,100%)}
.dd-card h2{font-size:15px;margin:0 0 12px}
.dd-card label{display:grid;gap:8px}
.dd-gallery{display:flex;flex-direction:column;gap:14px;overflow:auto}
.dd-gallery h2,.dd-gallery input{margin:0}
.dd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr));gap:6px;overflow:auto;max-height:420px;min-height:112px}
.dd-gallery .dd-grid button{display:grid;height:auto;padding:8px;gap:5px;text-align:left;min-width:0;grid-template-columns:minmax(0,1fr)}
.dd-grid span,.dd-grid small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dd-grid small{color:var(--dsw-alias-label-secondary);font-size:11px}
.dd-thumbnail{aspect-ratio:3/2;display:grid;place-items:center;background:white;border-radius:6px;color:#666}
.dd-thumbnail img{width:100%;height:100%;object-fit:contain;min-height:0}
.dd-backdrop{background:var(--dsw-alias-bg-mask-1)}.dd-dialog label{display:block;font-weight:500}.dd-dialog input{margin-top:8px}.dd-dialog p{line-height:1.5;font-size:13px;overflow-wrap:anywhere}.dd-error{color:var(--dsw-alias-state-error-primary)}.dd-dialog input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.dsh-drawing{background:var(--dsw-alias-bg-base)}
.dsh-drawing button[aria-pressed=true]:not(.dd-swatch){background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2)}
.dsh-drawing .dd-toolbar .dd-group button{display:grid;place-items:center;padding:0}
.dd-toolbar,.dd-properties{border-color:var(--dsw-alias-border-l1);padding:8px}
.dd-toolbar .dd-group+.dd-group{border-left:1px solid var(--dsw-alias-border-l1);padding-left:6px}
.dd-workspace{background:var(--dsw-alias-bg-layer-1)}
.dd-empty{color:#686868;font-size:14px;line-height:1.55;text-wrap:balance}
.dd-empty svg{width:18px;height:18px}
.dd-dialog,.dd-notice{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;box-shadow:var(--dsw-elevation-panel)}
.dsh-drawing footer{color:var(--dsw-alias-label-secondary);opacity:1;flex-wrap:wrap}
@container(max-width:420px){.dd-empty{font-size:12px}}
`
  // Only display these suffixes. Host calls always receive the original root.
  function folderLabel(roots, value) {
    const parts = dir => dir.split(/[\\/]/).filter(Boolean)
    const names = parts(value)
    for (let i = 1; i <= names.length; i++) {
      const tail = names.slice(-i).join('/')
      if (!roots.some(dir => dir !== value && parts(dir).slice(-i).join('/') === tail)) return tail
    }
    return value
  }
  function locations(s, roots) {
    const dirs = [...new Set([...(roots ?? []), s.root, ...(s.recent ?? []).map(r => r.root)].filter(Boolean))]
    const label = root => folderLabel(dirs, root)
    const path = (s.root && s.path) || s.displayName
    const name = s.root && (dirs.length > 1 || (roots && !roots.includes(s.root))) ? label(s.root) + ' / ' + path : path
    const source = h('div', {className:'dd-source', title:[s.root, path].filter(Boolean).join(' / '), tabIndex:0},
      h('span', null, t('current')), ' ', h('strong', null, name))
    return {label, name, source, multiple:dirs.length > 1}
  }
  function folderPicker(roots, value, onChange, disabled, kind, location, force) {
    if (!roots || (roots.length === 1 && value && !force)) return null
    const title = t(kind)
    return h('div', {className:'dd-folder'},
      h('label', null, title,
        h('select', { value, disabled:disabled || !roots.length, title:value, 'aria-label':title,
          'data-modal-autofocus':kind === 'createFolder' || undefined,
          onChange: e => onChange(e.target.value) },
          !value && h('option', {value:'', disabled:true}, t('chooseFolder')),
          ...roots.map(dir => h('option', {key:dir, value:dir, title:dir}, location.label(dir))))),
      value ? h('small', {className:'dd-path'}, value) :
        h('small', {role:'alert', className:'dd-error'}, t('unavailable')))
  }
  function Preview({ m, path, root }) {
    const ref = useRef(null),
      [src, setSrc] = useState('')
    useEffect(() => {
      let active = true
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return
          observer.disconnect()
          m.call('load', { path, root })
            .then(({ document }) => {
              if (active) setSrc('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(toSVG(document)))
            })
            .catch(() => {
              if (active) setSrc(null)
            })
        },
        { rootMargin: '80px' },
      )
      observer.observe(ref.current)
      return () => {
        active = false
        observer.disconnect()
      }
    }, [m, path, root])
    return h(
      'span',
      { ref, className: 'dd-thumbnail' },
      src ? h('img', { alt: '', src }) : src === null ? t('noPreview') : '',
    )
  }
  function Gallery({ m, close, busy, open: accept, error, clearError, confirmation }) {
    const [folder, setFolder] = useState(m.s.root)
    const [items, setItems] = useState(null),
      [query, setQuery] = useState(''),
      [selected, select] = useState('')
    const [failure, setFailure] = useState(''),
      [refresh, reload] = useState(0)
    useEffect(() => {
      let active = true
      setFailure('')
      setItems(null)
      select('')
      m.call('list')
        .then((data) => {
          if (active) setItems(data)
        })
        .catch((e) => {
          if (active) setFailure(e.message)
        })
      return () => {
        active = false
      }
    }, [m, refresh])
    const dir = items?.roots?.includes(folder) ? folder : ''
    const location = locations(m.s, items?.roots)
    async function open(path) {
      if (!dir) return
      select(path)
      if (await accept(path, dir) === 'unavailable') {
        setFolder('')
        select('')
        reload(n => n + 1)
      }
    }
    const matches = dir ? items.works.filter(w =>
      (w.root ?? (items.roots.length === 1 ? dir : null)) === dir &&
      w.path.toLowerCase().includes(query.trim().toLowerCase())) : []
    const grid = useRef(),
      search = useRef()
    function navigate(e) {
      if (e.nativeEvent?.isComposing || e.keyCode === 229 || busy || e.target?.tagName === 'SELECT') return
      if (e.key === 'Escape' && query) {
        e.preventDefault()
        e.stopPropagation()
        setQuery('')
        select('')
        search.current?.focus()
        return
      }
      if (!matches.length) return
      if (e.key === 'Enter' && e.target === search.current) {
        e.preventDefault()
        open(selected || matches[0].path)
        return
      }
      if (
        !e.key.startsWith('Arrow') ||
        (e.target === search.current && ['ArrowLeft', 'ArrowRight'].includes(e.key))
      )
        return
      e.preventDefault()
      const cards = [...grid.current.querySelectorAll('button')]
      const columns = cards.filter((el) => el.offsetTop === cards[0].offsetTop).length
      const i = matches.findIndex((w) => w.path === selected)
      const index =
        i < 0
          ? 0
          : clamp(
              i + { ArrowLeft: -1, ArrowRight: 1, ArrowDown: columns, ArrowUp: -columns }[e.key],
              0,
              cards.length - 1,
            )
      select(matches[index].path)
      cards[index].focus()
      cards[index].scrollIntoView({ block: 'nearest' })
    }
    if (confirmation) return confirmation
    return h(
      Modal,
      { open: true, headless: true, title: t('gallery'), className: 'dd-card dd-gallery-card', onClose: close },
      h(
        'div',
        { className: 'dd-gallery', onKeyDownCapture: navigate },
        h('h2', null, t('gallery')),
        location.source,
        folderPicker(items?.roots, dir, value => {
          setFolder(value)
          select('')
          if (error) clearError()
        }, busy, 'browseFolder', location, !items?.roots?.includes(m.s.root)),
        h(Input, {
          ref: search,
          'data-modal-autofocus': true,
          type: 'search',
          'aria-label': t('search'),
          placeholder: t('search'),
          value: query,
          disabled: busy,
          onChange: (e) => {
            setQuery(e.target.value)
            select('')
          },
        }),
        query &&
          h(
            Button,
            {
              onClick: () => {
                setQuery('')
                select('')
                search.current?.focus()
              },
            },
            t('clear'),
          ),
        failure
          ? h(
              'div',
              { role: 'alert', className: 'dd-error' },
              t('openError'),
              h(Button, { onClick: () => reload(refresh + 1) }, t('reload')),
            )
          : items && !dir ? h(Button, {onClick: () => reload(refresh + 1)}, t('reload'))
          : !matches.length
            ? h(
                'p',
                { role: 'status', className: 'dd-muted' },
                !items ? t('loading') : query ? t('noMatch') : t('noWorks'),
              )
            : h(
                'div',
                { className: 'dd-grid', ref: grid },
                matches.map(({ path, modified }) => {
                  const parts = path.split('/'),
                    name = parts.pop().slice(0, -4)
                  return h(
                    Button,
                    {
                      key: JSON.stringify([dir, path]),
                      type: 'button',
                      title: path,
                      'aria-label': location.multiple ? location.label(dir) + ' / ' + path + (path === m.s.path && dir === m.s.root ? ' · ' + t('active') : '') : undefined,
                      'aria-pressed': selected === path,
                      disabled: busy,
                      onClick: () => select(path),
                      onDoubleClick: () => open(path),
                      onKeyDown: (e) => {
                        if (e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229) {
                          e.preventDefault()
                          open(path)
                        }
                      },
                    },
                    h(Preview, { path, m, root: dir }),
                    h('span', null, name),
                    h(
                      'small',
                      null,
                      path === m.s.path && dir === m.s.root ? t('active') : parts.join('/') || t('workspace'),
                      modified != null
                        ? ' · ' +
                            new Date(modified).toLocaleString(locale?.getSnapshot().active ?? 'zh', {
                              month: 'numeric',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                        : '',
                    ),
                    error && selected === path && h('small', { role: 'alert', className: 'dd-error' }, t(error)),
                  )
                }),
              ),
        items?.skipped > 0 &&
          h(
            'small',
            { className: 'dd-muted' },
            t(items.skipped === 1 ? 'skipOne' : 'skipped', { count: items.skipped }),
          ),
        error && !selected && h('div', { className: 'dd-error', role: 'alert' }, t(error)),
        h(
          'div',
          { className: 'dd-dialog-actions' },
          h(Button, { onClick: close, disabled: busy }, t('cancel')),
          h(
            Button,
            { variant: 'primary', disabled: busy || !selected, onClick: () => open(selected) },
            t(busy ? 'opening' : 'open'),
          ),
        ),
      ),
    )
  }
  function Body({ sessionId, inputActions }) {
    useLanguage(React, locale)
    const m = model(sessionId),
      s = useSyncExternalStore(m.sub, () => m.s),
      host = useRef(),
      root = useRef(),
      drag = useRef(),
      popup = useRef(),
      input = useRef(),
      returnTo = useRef()
    const [menu, setMenu] = useState('')
    const [dialog, setDialog] = useState(null)
    const [folders, setFolders] = useState(null)
    useEffect(() => {
      if (!s.generation || !s.root) return
      let active = true
      m.call('roots').then(({roots}) => {
        if (active && roots) setFolders({m, roots})
      }).catch(() => {})
      return () => { active = false }
    }, [m, s.generation, s.root, s.saveError, s.saveConflict, menu === 'file' || !!dialog])
    const available = folders?.m === m ? folders.roots : undefined
    const location = locations(s, available)
    const missing = s.root === null || !!(s.root && available && !available.includes(s.root))
    const [discard, setDiscard] = useState(null),
      [view, setView] = useState({ scale: null, x: 0, y: 0 }),
      [colors, setColors] = useState(s.recentColors ?? []),
      [flash, setFlash] = useState([]),
      [size, setSize] = useState({ w: 700, h: 500 })
    const [box, setBox] = useState(null),
      [ghost, setGhost] = useState(null),
      [message, notify] = useState(''),
      [shape, setShape] = useState('rect')
    const lastTap = useRef(),
      field = useRef(),
      grip = useRef(),
      composing = useRef(false),
      settings = useRef({}),
      editing = useRef(false),
      bar = useRef()
    const [barSize, setBarSize] = useState({ w: 264, h: 44 })
    const doc = m.doc,
      fit = Math.max(0.05, Math.min(8, (size.w - 24) / doc.width, (size.h - 84) / doc.height)),
      scale = view.scale ?? fit
    const err = (e) =>
        notify(/请先保存/.test(e.message) ? 'firstSave' : /画布已|作品已/.test(e.message) ? 'changed' : 'failed'),
      run = (fn) => {
        try {
          Promise.resolve(fn()).catch(err)
        } catch (e) {
          err(e)
        }
      }
    useEffect(() => {
      m.isVisible = () => !!root.current?.getClientRects?.().length && root.current.clientWidth > 0
      m.visibility(true)
      return () => {
        delete m.isVisible
        m.visibility(false)
      }
    }, [m])
    useEffect(() => {
      void m.view().catch(() => {})
    }, [sessionId, s.revision, s.visible, size.w > 0 && size.h > 0])
    useEffect(() => {
      const el = host.current
      if (!el) return
      const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
      ro.observe(el)
      return () => ro.disconnect()
    }, [])
    useEffect(() => {
      const el = host.current
      if (!el) return
      const consume = (e) => {
        if (!e.target?.closest?.('.dd-properties,textarea') || e.ctrlKey || e.metaKey) e.preventDefault()
      }
      el.addEventListener('wheel', consume, { passive: false })
      return () => el.removeEventListener('wheel', consume)
    }, [])
    useEffect(() => {
      setView({ scale: null, x: 0, y: 0 })
      notify('')
      setGhost(null)
      setMenu('')
      return () => {
        finishHand(drag.current)
        drag.current = null
      }
    }, [sessionId, s.generation])
    useEffect(() => {
      const command = s.viewCommand
      if (!command) return
      const { zoom, dx, dy, fit } = command
      setView((v) => ({ scale: fit ? null : (zoom ?? v.scale), x: (fit ? 0 : v.x) + dx, y: (fit ? 0 : v.y) + dy }))
      m.set({ viewCommand: null })
    }, [s.viewCommand])
    useEffect(() => {
      if (!s.changedIds?.length) {
        setFlash([])
        return
      }
      setFlash(s.changedIds)
      const t = setTimeout(() => setFlash([]), 1600)
      return () => clearTimeout(t)
    }, [s.changedIds])
    const sync = React.useLayoutEffect ?? useEffect
    sync(() => {
      if (!box) return
      composing.current = false
      field.current?.focus({ preventScroll: true })
      field.current?.setSelectionRange?.(box.text.length, box.text.length)
      const el = bar.current
      if (!el) return
      const measure = () => setBarSize({ w: el.offsetWidth, h: el.offsetHeight })
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }, [box?.id])
    useEffect(() => {
      if (!message) return
      const timer = setTimeout(() => notify(''), 4000)
      return () => clearTimeout(timer)
    }, [message])
    useEffect(() => {
      if (
        box &&
        (box.generation !== s.generation || box.revision !== s.revision || s.aiWriteLock || s.visible === false)
      ) {
        setBox(null)
        editing.current = false
        composing.current = false
        grip.current = null
        m.endHand?.()
        m.discover?.().catch(err)
      }
    }, [s.generation, s.revision, s.visible, s.aiWriteLock, box?.id])
    useEffect(
      () => () => {
        if (editing.current) m.endHand?.()
      },
      [m],
    )
    useEffect(() => {
      if (menu !== 'properties') return
      function outside(e) {
        if (!e.target.closest('.dd-properties,.dd-ink') && !host.current?.contains(e.target)) setMenu('')
      }
      document.addEventListener('pointerdown', outside, true)
      return () => document.removeEventListener('pointerdown', outside, true)
    }, [menu])
    useEffect(() => {
      if (dialog?.kind === 'saveAs') input.current?.select?.()
    }, [dialog?.kind])
    // Modal and Menu own focus, outside dismissal and keyboard navigation.
    // The discard prompt retains its distinct alertdialog role.
    useEffect(() => {
      m.confirmDiscard = (message, local, target) =>
        new Promise((resolve) => setDiscard({ message, local, target, resolve, locked: m.s.aiWriteLock }))
      return () => {
        delete m.confirmDiscard
      }
    }, [m])
    useEffect(() => () => discard?.resolve(false), [discard])
    useEffect(() => {
      if (discard) popup.current?.querySelector('button')?.focus()
    }, [discard])
    useEffect(() => {
      if (discard?.locked && !s.aiWriteLock) {
        discard.resolve(false)
        setDiscard(null)
      }
    }, [discard, s.aiWriteLock])
    const resolveDiscard = (value) => {
      discard.resolve(value)
      setDiscard(null)
      requestAnimationFrame(() => input.current?.focus() || returnTo.current?.focus())
    }
    const close = () => {
      if (dialog?.busy) return
      setMenu('')
      setDialog(null)
      requestAnimationFrame(() =>
        box ? field.current?.focus({ preventScroll: true }) : returnTo.current?.focus?.(),
      )
    }
    function openMenu(name, e) {
      returnTo.current = e.currentTarget
      setMenu(menu === name ? '' : name)
    }
    function destination(dialog) {
      return folderPicker(dialog.roots, dialog.root,
        root => setDialog({...dialog, root, error:''}), dialog.busy,
        dialog.kind === 'create' ? 'createFolder' : 'copyFolder', locations(s, dialog.roots), dialog.reselect || !dialog.roots?.includes(s.root))
    }
    function ask(kind, value, save) {
      setMenu('')
      const base = { kind, value, save, revision: s.revision, generation: s.generation }
      setDialog(base)
      if (kind === 'saveAs') {
        m.call('roots').then(({roots}) => {
          setDialog(d => d?.save === save ? {...d, roots, root: roots.includes(s.root) ? s.root : ''} : d)
        }).catch(() => setDialog(d => d?.save === save ? {...d, error:d.error || 'copyFailed'} : d))
      }
    }
    async function confirmDialog(e, path, dir) {
      e?.preventDefault()
      if (dialog.busy || m.s.aiWriteLock || composing.current || e?.nativeEvent?.isComposing) return
      const current = dialog,
        value = path ?? input.current.value.trim()
      const fail = (error) => {
        setDialog((d) => (d?.save === current.save ? { ...d, busy: false, error } : d))
        input.current?.focus()
      }
      if (
        dialog.kind === 'saveAs' &&
        (!value ||
          /[\\/:*?"<>|\x00-\x1f]/.test(value) ||
          /[. ]$/.test(value) ||
          /^\.svg$/i.test(value) ||
          (/\.[^.]+$/.test(value) && !value.toLowerCase().endsWith('.svg') && value !== dialog.value))
      )
        return fail('invalid')
      if (!(dir ?? dialog.root)) return fail('unavailable')
      if (dialog.revision !== m.s.revision || dialog.generation !== m.s.generation) return fail('changed')
      setDialog((d) => ({ ...d, busy: true, error: '' }))
      try {
        const result = await dialog.save(value, dir ?? dialog.root)
        if (result === false) return fail(null)
        setDialog((d) => (d?.save === current.save ? null : d))
        requestAnimationFrame(() => returnTo.current?.focus?.())
      } catch (e) {
        const roots = await m.call('roots').then(data => data.roots).catch(() => [])
        if (roots) setFolders({m, roots})
        if (!roots?.includes(dir ?? dialog.root)) {
          setDialog(d => d?.save === current.save ? {...d, busy:false, roots:roots ?? [], root:'', error:'', reselect:true} : d)
          return 'unavailable'
        }
        fail(dialog.kind === 'create' ? 'failed' : dialog.kind === 'gallery' ? 'openError' : /已存在|不同于/.test(e.message) ? 'exists' : 'copyFailed')
      }
    }
    function key(e) {
      if (e.nativeEvent?.isComposing || composing.current || e.keyCode === 229) return
      if (discard) {
        if (e.key === 'Escape') {
          e.stopPropagation()
          resolveDiscard(false)
        }
        if (e.key === 'Tab') {
          e.preventDefault()
          const list = [...popup.current.querySelectorAll('button:enabled')]
          list[(list.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus()
        }
        return
      }
      if (dialog || e.defaultPrevented || e.target?.tagName === 'SELECT') return
      if (menu && e.key === 'Escape') {
        e.stopPropagation()
        close()
        if (box) field.current?.focus({ preventScroll: true })
        return
      }
      if (box) {
        e.stopPropagation()
        if (e.key === 'Escape') {
          if (grip.current) {
            updateBox(grip.current.base)
            grip.current = null
          } else finishBox('cancel')
        } else if ((e.ctrlKey || e.metaKey) && ['Enter', 's', 'S'].includes(e.key)) {
          e.preventDefault()
          finishBox(e.key === 'Enter' ? 'done' : 'save')
        }
        return
      }
      if (e.key === 'Escape') {
        e.stopPropagation()
        cancel()
        return
      }
      if (menu) return
      const target = e.target
      const inText = target?.matches?.('input,textarea') || target?.closest?.('.dd-dialog')
      if (inText) return
      const modified = e.ctrlKey || e.metaKey
      if (modified && !e.altKey) {
        const k = String(e.key || '').toLowerCase()
        if (k === 's') {
          e.preventDefault()
          if (!s.aiWriteLock && !s.busy && !drag.current) run(() => m.save())
          return
        }
        if (k === '+' || k === '=' || e.code === 'numpadadd') {
          e.preventDefault()
          zoom(1.2)
          return
        }
        if (k === '-' || k === '_' || e.code === 'numpadsubtract') {
          e.preventDefault()
          zoom(1 / 1.2)
          return
        }
        if (k === '0' || e.code === 'digit0' || e.code === 'numpad0') {
          e.preventDefault()
          setView({ scale: 1, x: 0, y: 0 })
          return
        }
        if (k === 'z' || (k === 'y' && e.ctrlKey && !e.shiftKey && !e.metaKey)) {
          e.preventDefault()
          historyMove(k === 'y' || e.shiftKey)
          return
        }
      }
      if (e.code === 'Space' && !target.closest?.('button')) {
        e.preventDefault()
        if (!e.repeat) m.set({ spacePan: true })
      }
    }
    const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
    function historyMove(redo) {
      if (m.s.aiWriteLock || drag.current || editing.current) return
      // Keep shortcuts inside the panel when the clicked button becomes disabled.
      root.current?.focus({ preventScroll: true })
      run(() => (redo ? m.redo() : m.undo()))
    }
    function button(label, action, { glyph, active, disabled = false, allowDuringAI = false, ...extra } = {}) {
      const control = h(
        Button,
        {
          type: 'button',
          size: 'sm',
          variant: glyph ? 'toolbar' : 'ghost',
          'aria-label': label,
          ...(active !== undefined ? { 'aria-pressed': active } : {}),
          disabled: disabled || (s.aiWriteLock && !allowDuringAI),
          onClick: action,
          ...extra,
        },
        extra.children ?? (glyph ? icon(glyph) : label),
      )
      return glyph
        ? h(Tooltip, { label, portal: true, side: glyph === 'fit' ? 'top' : 'bottom' }, control)
        : control
    }
    function choose(name) {
      const group = (k) => (shapes.includes(k) ? 'shape' : k)
      settings.current[group(s.tool)] = { color: s.color, size: s.size }
      if (shapes.includes(name)) setShape(name)
      m.set({
        tool: name,
        ...(settings.current[group(name)] ?? { color: '#2463eb', size: name === 'erase' ? 20 : 6 }),
      })
      setMenu('')
    }
    function tool(name, options = {}) {
      return button(t(name), () => choose(name), { glyph: name, active: s.tool === name, ...options })
    }
    function point(e) {
      const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(
        host.current.querySelector('[data-canvas]').getScreenCTM().inverse(),
      )
      return { x: q.x, y: q.y }
    }
    function finishHand(d) {
      if (d?.hand) {
        d.hand = false
        m.endHand?.()
      }
    }
    function cancel() {
      if (grip.current) {
        updateBox(grip.current.base)
        grip.current = null
        return
      }
      if (!drag.current) return
      if (drag.current.hand && m.abandon) m.abandon()
      else finishHand(drag.current)
      drag.current = null
      setGhost(null)
      m.set({ preview: null, erasePreview: null })
    }
    function start(e) {
      if (dialog || discard) return
      if (
        (e.button !== 0 && e.button !== 1) ||
        drag.current ||
        e.target.closest?.('.dd-dock,.dd-editor,.dd-editbar,.dd-properties,.dd-notice,[role=menu]')?.classList
      )
        return
      if (menu) {
        close()
        return
      }
      const p = point(e)
      if (s.spacePan || s.tool === 'pan' || e.button === 1) {
        drag.current = { pan: true, client: { x: e.clientX, y: e.clientY }, view }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }
      if (box) {
        e.preventDefault?.()
        finishBox('done')
        return
      }
      if (s.aiWriteLock || !e.target.closest('[data-canvas]')) return
      const target = e.target.closest('text[data-id]')?.dataset?.id
      const old = doc.objects.findLast((o) => {
        if (o.type !== 'text') return false
        if (target === o.id) return true
        const r = bounds(o)
        return !!o.wraps && p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height
      })
      try {
        if (m.beginHand?.() === false) return
      } catch (e) {
        err(e)
        return
      }
      const d = {
        p,
        old,
        onText: !!old,
        id: uid(),
        pts: [p],
        revision: s.revision,
        generation: s.generation,
        tool: s.tool,
        objects: doc.objects,
        hand: true,
      }
      drag.current = d
      e.currentTarget.setPointerCapture(e.pointerId)
      if (d.tool === 'erase') eraseAt(d, p)
    }
    function draft(d, p) {
      const { old } = d
      const dx = p.x - d.p.x,
        dy = p.y - d.p.y,
        drawn = Math.hypot(dx, dy) * scale > 5
      const fontSize = old?.fontSize ?? Math.max(28, Math.min(64, Math.round(16 / scale)))
      const rect = old
        ? bounds(old)
        : {
            left: drawn ? Math.min(p.x, d.p.x) : d.p.x - 10,
            top: drawn ? Math.min(p.y, d.p.y) : d.p.y - 6,
            width: drawn ? Math.abs(dx) : Math.max(300, 166 / scale),
            height: drawn ? Math.abs(dy) : 0,
          }
      const initial = layout(doc, {
        ...rect,
        want: rect.height,
        fontSize,
        id: old?.id ?? d.id,
        old,
        text: old?.text ?? '',
        fill: old?.fill ?? s.color,
        generation: s.generation,
        revision: s.revision,
      })
      return { ...(old && drawn ? layout(doc, adjust(initial, 'move', dx, dy)) : initial), initial }
    }
    function updateBox(value) {
      const b = layout(doc, value)
      setBox(b)
      if (b.old || b.text.trim()) m.previewText?.(editedObjects(doc, b))
      else m.clearPreview?.()
    }
    function finishBox(action) {
      if (!box || composing.current || !editing.current) return
      if (action !== 'cancel' && action !== 'delete' && box.overflow && box.text.trim()) {
        field.current.focus()
        return
      }
      const objects = action === 'cancel' ? doc.objects : editedObjects(doc, box, action === 'delete')
      if (box.generation !== m.s.generation || box.revision !== m.s.revision) {
        notify('changed')
        return
      }
      editing.current = false
      grip.current = null
      setBox(null)
      setMenu('')
      const changed = objects !== doc.objects
      run(async () => {
        let committed
        try {
          if (changed) committed = m.commit({ ...doc, objects })
        } finally {
          if (!changed && m.abandon) m.abandon()
          else m.endHand?.()
        }
        if (changed) await committed
        if (action === 'save' && s.generation === m.s.generation) await m.save()
      })
      host.current?.querySelector('[data-canvas]')?.focus?.({ preventScroll: true })
    }
    function grab(e, dir) {
      if (e.button !== 0) return
      e.stopPropagation()
      e.preventDefault()
      setMenu('')
      grip.current = { base: box, p: point(e), dir }
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    function nudge(e, dir) {
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      updateBox(
        adjust(
          box,
          dir,
          e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
        ),
      )
    }
    function move(e) {
      if (grip.current) {
        const { base, p, dir } = grip.current,
          q = point(e)
        updateBox(adjust(base, dir, q.x - p.x, q.y - p.y))
        return
      }
      const d = drag.current
      if (!d) return
      if (d.pan) {
        setView({ ...d.view, x: d.view.x + e.clientX - d.client.x, y: d.view.y + e.clientY - d.client.y })
        return
      }
      if (d.revision !== m.s.revision || d.generation !== m.s.generation) {
        cancel()
        err(Error('画布已更新，请重新操作'))
        return
      }
      const p = point(e)
      if (d.tool === 'text') {
        const next = draft(d, p)
        setGhost(next)
        if (next.old) m.previewText?.(editedObjects(doc, next))
        return
      }
      if (d.tool === 'erase') {
        eraseAt(d, p)
        return
      }
      const dx = p.x - d.p.x,
        dy = p.y - d.p.y
      d.delta = { dx, dy }
      d.pts.push(p)
      let o = { id: d.id, type: d.tool, x: d.p.x, y: d.p.y, stroke: s.color, fill: 'none', strokeWidth: s.size }
      if (d.tool === 'circle') o.r = Math.hypot(dx, dy) || 1
      else if (d.tool === 'rect')
        Object.assign(o, {
          x: Math.min(p.x, o.x),
          y: Math.min(p.y, o.y),
          width: Math.abs(dx) || 1,
          height: Math.abs(dy) || 1,
        })
      else if (d.tool === 'line') Object.assign(o, { x2: p.x, y2: p.y })
      else if (d.tool === 'arrow') {
        const a = Math.atan2(dy, dx),
          n = Math.max(12, s.size * 3),
          x = p.x,
          y = p.y
        o = {
          ...o,
          type: 'path',
          d:
            'M' +
            d.p.x +
            ' ' +
            d.p.y +
            ' L' +
            x +
            ' ' +
            y +
            ' M' +
            (x - n * Math.cos(a - 0.5)) +
            ' ' +
            (y - n * Math.sin(a - 0.5)) +
            ' L' +
            x +
            ' ' +
            y +
            ' L' +
            (x - n * Math.cos(a + 0.5)) +
            ' ' +
            (y - n * Math.sin(a + 0.5)),
        }
      } else
        o = {
          ...o,
          type: 'path',
          d: d.pts.map((q, i) => (i ? 'L' : 'M') + q.x.toFixed(2) + ' ' + q.y.toFixed(2)).join(' '),
        }
      d.next = o
      m.set({ preview: o })
    }
    function end(e) {
      if (grip.current) {
        move(e)
        grip.current = null
        field.current?.focus({ preventScroll: true })
        return
      }
      const d = drag.current
      if (!d) return
      if (d.pan) {
        drag.current = null
        return
      }
      const p = point(e),
        tap = Math.hypot(p.x - d.p.x, p.y - d.p.y) * scale <= 5
      if (
        d.tool === 'text' ||
        (d.old &&
          tap &&
          d.tool !== 'erase' &&
          d.pts.every((q) => Math.hypot(q.x - d.p.x, q.y - d.p.y) * scale <= 5))
      ) {
        drag.current = null
        setGhost(null)
        if (d.generation !== m.s.generation || d.revision !== m.s.revision) {
          finishHand(d)
          return
        }
        if (d.tool !== 'text') {
          const now = performance.now(),
            last = lastTap.current
          lastTap.current = { time: now, id: d.old.id }
          if (!last || last.id !== d.old.id || now - last.time > 500) {
            m.set({ preview: null })
            if (m.abandon) m.abandon()
            else finishHand(d)
            return
          }
        }
        m.set({ preview: null, spacePan: false })
        editing.current = true
        updateBox(draft(d, p))
        return
      }
      move(e)
      if (drag.current !== d) {
        finishHand(d)
        return
      }
      drag.current = null
      m.set({ preview: null, erasePreview: null })
      try {
        if (d.revision !== m.s.revision || d.generation !== m.s.generation) return
        run(() => {
          if (d.tool === 'erase') {
            if (d.changed) return m.commit({ ...doc, objects: d.objects })
            return
          }
          if (d.onText && d.pts.every((q) => Math.hypot(q.x - d.p.x, q.y - d.p.y) < 1)) return
          if (d.next) return m.commit({ ...doc, objects: [...doc.objects, d.next] }, d.tool)
        })
      } finally {
        finishHand(d)
      }
    }
    function eraseAt(d, p) {
      const from = d.last ?? p,
        radius = s.size / 2
      d.last = p
      const distance = (q) => {
        const dx = p.x - from.x,
          dy = p.y - from.y,
          t = Math.max(0, Math.min(1, ((q.x - from.x) * dx + (q.y - from.y) * dy) / (dx * dx + dy * dy || 1)))
        return Math.hypot(q.x - from.x - t * dx, q.y - from.y - t * dy)
      }
      d.objects = d.objects.flatMap((o) => {
        const tx = o.tx ?? 0,
          ty = o.ty ?? 0,
          limit = radius + o.strokeWidth / 2,
          near = (q) => distance({ x: q.x + tx, y: q.y + ty }) <= limit

        // Handwritten strokes consist of M/L coordinates. Cut only touched portions.

        if (
          o.type === 'path' &&
          /^\s*M\s*[-+\d.]/.test(o.d) &&
          /^\s*M[-+0-9eE.,\s]+(?:L[-+0-9eE.,\s]+)*\s*$/.test(o.d)
        ) {
          const values = o.d.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [],
            points = []
          for (let i = 0; i + 1 < values.length; i += 2) points.push({ x: values[i], y: values[i + 1] })
          let hit = false,
            parts = [],
            part = []
          const push = (q) => {
            if (!part.length || Math.hypot(q.x - part.at(-1).x, q.y - part.at(-1).y) > 0.001) part.push(q)
          }
          for (let i = 0; i < points.length; i++) {
            const a = points[Math.max(0, i - 1)],
              b = points[i],
              count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2))
            for (let j = i ? 1 : 0; j <= count; j++) {
              const q = { x: a.x + ((b.x - a.x) * j) / count, y: a.y + ((b.y - a.y) * j) / count }
              if (near(q)) {
                hit = true
                if (part.length > 1) parts.push(part)
                part = []
              } else push(q)
            }
          }
          if (part.length > 1) parts.push(part)
          if (!hit) return [o]
          d.changed = true
          return parts.map((pts, i) => ({
            ...o,
            id: i ? uid() : o.id,
            d: pts.map((q, k) => (k ? 'L' : 'M') + q.x.toFixed(3) + ' ' + q.y.toFixed(3)).join(' '),
          }))
        }

        const el = Array.from(host.current.querySelectorAll('[data-id]')).find((el) => el.dataset.id === o.id)
        if (!el) return [o]
        let hit = false
        if (typeof el.getTotalLength === 'function') {
          const len = el.getTotalLength(),
            count = Math.max(1, Math.ceil(len / 3))
          for (let i = 0; i <= count && !hit; i++) hit = near(el.getPointAtLength((len * i) / count))
        }
        if (!hit && (o.gradient || o.fill !== 'none') && typeof el.isPointInFill === 'function') {
          const count = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 3))
          for (let i = 0; i <= count && !hit; i++)
            hit = el.isPointInFill(
              new DOMPoint(from.x + ((p.x - from.x) * i) / count - tx, from.y + ((p.y - from.y) * i) / count - ty),
            )
        }
        if (o.type === 'text') {
          const b = el.getBBox(),
            count = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 3))
          for (let i = 0; i <= count && !hit; i++) {
            const x = from.x + ((p.x - from.x) * i) / count - tx,
              y = from.y + ((p.y - from.y) * i) / count - ty
            hit =
              x >= b.x - radius && x <= b.x + b.width + radius && y >= b.y - radius && y <= b.y + b.height + radius
          }
        }
        if (hit) {
          d.changed = true
          return []
        }
        return [o]
      })
      m.set({ erasePreview: d.objects })
    }
    function object(o, preview = false) {
      const p = Array.isArray(s.preview)
        ? s.preview.find((p) => p.id === o.id)
        : s.preview?.id === o.id
          ? s.preview
          : null
      if (!preview && p) o = p
      const hot = flash.includes(o.id)
      const common = {
        key: o.id,
        'data-id': o.id,
        transform: 'translate(' + (o.tx ?? 0) + ' ' + (o.ty ?? 0) + ')',
        stroke: o.stroke,
        fill: o.gradient ? 'url(#dsh-gradient-' + o.id + ')' : o.fill,
        strokeWidth: o.strokeWidth,
        opacity: o.opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { outline: hot ? '3px solid var(--dd-focus)' : undefined, outlineOffset: 3 },
      }
      return o.type === 'circle'
        ? h('circle', { ...common, cx: o.x, cy: o.y, r: o.r })
        : o.type === 'rect'
          ? h('rect', { ...common, x: o.x, y: o.y, width: o.width, height: o.height, rx: o.rx })
          : o.type === 'line'
            ? h('line', { ...common, x1: o.x, y1: o.y, x2: o.x2, y2: o.y2 })
            : o.type === 'path'
              ? h('path', { ...common, d: o.d })
              : h(
                  'text',
                  {
                    ...common,
                    x: o.x,
                    y: o.y,
                    fontSize: o.fontSize ?? 28,
                    fontFamily: o.wraps ? font : 'sans-serif',
                    fontWeight: o.wraps ? 500 : 400,
                    style: { ...common.style, whiteSpace: 'pre', fontKerning: 'none' },
                  },
                  o.wraps ? rows(o).map((r, i) => h('tspan', { key: i, x: r.x, y: r.y }, r.text)) : o.text,
                )
    }
    function color(value) {
      const recentColors = [value, ...colors.filter((x) => x !== value)].slice(0, 6)
      if (box) updateBox({ ...box, fill: value })
      m.set(box ? { recentColors } : { color: value, recentColors })
      setColors(recentColors)
    }
    const menuAction = (label, fn) =>
      button(
        label,
        () => {
          setMenu('')
          run(fn)
        },
        { role: 'menuitem' },
      )
    const menuRows = (name, className, ...items) =>
      h(
        'div',
        {
          className,
          role: 'presentation',
          ref: (node) => {
            node?.closest('[role="menu"]')?.setAttribute('aria-label', name)
          },
        },
        ...items,
      )
    const saveAs = () => ask('saveAs', t('copy', { name: s.displayName.slice(0, -4) }), (v, dir) => m.saveAs(v, dir))
    async function download(format) {
      const active = () => s.generation === m.s.generation && m.s.visible !== false
      try {
        await exportDrawing(doc, s.displayName, format, active)
        if (active()) notify('download')
      } catch (e) {
        if (active()) notify(/5 MiB/.test(e.message) ? 'large' : 'exportError')
      }
    }
    const fileMenu = menuRows(
      t('file'),
      'dd-pop',
      menuAction(t('create'), async () => {
        const {roots} = await m.call('roots')
        if (s.generation !== m.s.generation || s.revision !== m.s.revision) throw Error(t('changed'))
        if (roots.length === 1 && roots[0] === s.root) return m.newDocument(roots[0])
        setDialog({kind:'create', roots, root:roots.includes(s.root) ? s.root : '',
          save: (_, dir) => m.newDocument(dir), revision:s.revision, generation:s.generation})
      }),
      menuAction(t('gallery'), () => ask('gallery', '', (v, dir) => m.open(v, dir))),
      menuAction(t('saveAs'), saveAs),
      menuAction(t('svg'), () => download('svg')),
      menuAction(t('png'), () => download('png')),
      h('hr'),
      h('div', { className: 'dd-muted' }, t('recent')),
      ...(s.recent ?? []).map((r) =>
        h(
          Button,
          {
            key: JSON.stringify([r.root,r.path]),
            type: 'button',
            className: 'dd-recent',
            role: 'menuitem',
            title: r.root ? r.root + ' / ' + r.path : r.path,
            onClick: () => {
              close()
              run(() => m.open(r.path, r.root))
            },
          },
          r.thumbnail
            ? h('img', {
                src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.thumbnail),
                alt: '',
                width: 56,
                height: 38,
              })
            : h('span', { 'aria-hidden': true }, '▧'),
          h('span', null, r.name || r.path, r.root && location.multiple && h('small', null, location.label(r.root), r.path.includes('/') && ' / ' + r.path.slice(0, r.path.lastIndexOf('/')))),
        ),
      ),
      !s.recent?.length && h('p', { className: 'dd-muted' }, t('none')),
    )
    const shapeMenu = menuRows(
      t('shapeMenu'),
      'dd-pop dd-shapes',
      ...shapes.map((k) =>
        button(
          t(k),
          () => {
            choose(k)
            close()
          },
          { active: shape === k, role: 'menuitem' },
        ),
      ),
    )
    const ai = s.aiStatus === 'busy' || s.aiWriteLock
    const failed = !!s.saveError || /保存失败/.test(s.status)
    const status = t(
      !s.generation
        ? 'connecting'
        : s.saveUnknown
          ? 'unknown'
          : s.saveConflict || s.recovered
            ? 'paused'
            : failed
              ? 'saveFailed'
              : s.busy
                ? (s.status === '正在打开…' ? 'opening' : 'saving')
                : box || s.dirty
                  ? 'dirty'
                  : s.path
                    ? 'saved'
                    : 'blank',
    )
    const zoom = (f, e) =>
      setView((v) => {
        const previous = v.scale ?? fit,
          next = Math.max(0.05, Math.min(8, previous * f))
        if (!e || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return { ...v, scale: next }
        const rect = host.current?.getBoundingClientRect?.() ?? { left: 0, top: 0 }
        const px = e.clientX - (rect.left ?? 0),
          py = e.clientY - (rect.top ?? 0)
        const currentLeft = (size.w - doc.width * previous) / 2 + v.x,
          currentTop = (size.h - 60 - doc.height * previous) / 2 + v.y
        const worldX = (px - currentLeft) / previous,
          worldY = (py - currentTop) / previous
        return {
          ...v,
          scale: next,
          x: px - worldX * next - (size.w - doc.width * next) / 2,
          y: py - worldY * next - (size.h - 60 - doc.height * next) / 2,
        }
      })
    const showColor = ['pen', 'rect', 'circle', 'line', 'arrow', 'text'].includes(s.tool),
      showSize = ['pen', 'erase', 'rect', 'circle', 'line', 'arrow'].includes(s.tool)
    const selectedColor =
      box?.fill === 'none' ? (box.old?.gradient?.stops[0].color ?? box.old?.stroke) : (box?.fill ?? s.color)
    const swatches = (name, list) =>
      h(
        'div',
        { className: 'dd-colors', role: 'group', 'aria-label': t(name) },
        ...list.map((c) =>
          h(
            'button',
            {
              key: c,
              type: 'button',
              title: c,
              'aria-label': t('color', { color: c }),
              'aria-pressed': selectedColor === c,
              className: 'dd-swatch',
              style: { background: c },
              disabled: s.aiWriteLock,
              onClick: () => {
                color(c)
                setMenu('')
                if (box) field.current?.focus({ preventScroll: true })
                else returnTo.current?.focus?.()
              },
            },
            selectedColor === c ? '✓' : '',
          ),
        ),
      )
    const properties =
      menu === 'properties' &&
      h(
        'div',
        { className: 'dd-properties', role: 'group', 'aria-label': t('properties') },
        showColor && swatches('palette', palette),
        showColor && !!colors.length && swatches('recentColors', colors),
        showColor &&
          h(
            'label',
            null,
            t('custom'),
            h('input', {
              type: 'color',
              value: /^#[a-f0-9]{6}$/i.test(selectedColor) ? selectedColor : '#000000',
              'aria-label': t('custom'),
              disabled: s.aiWriteLock,
              onChange: (e) => color(e.target.value),
            }),
          ),
        !box &&
          showSize &&
          h(
            'label',
            null,
            t('width'),
            h('input', {
              type: 'range',
              min: 1,
              max: 40,
              value: s.size,
              'aria-label': t('width'),
              disabled: s.aiWriteLock,
              onChange: (e) => m.set({ size: Number(e.target.value) }),
            }),
            h(
              'svg',
              { width: 46, height: 40, 'aria-label': t('preview', { size: s.size }) },
              h('line', {
                x1: 20,
                x2: 26,
                y1: 20,
                y2: 20,
                stroke: s.tool === 'erase' ? 'currentColor' : s.color,
                strokeWidth: s.size,
                strokeLinecap: 'round',
              }),
            ),
          ),
      )
    const trigger = (name, label, glyph, active, extra = {}) =>
      button(t(label), (e) => openMenu(name, e), {
        glyph,
        active,
        'aria-haspopup': 'menu',
        'aria-expanded': menu === name,
        ...extra,
      })
    const popupMenu = (name, anchor, content, align = 'end') =>
      h(
        Menu,
        { open: menu === name, portal: true, autoFocus: true, align, onClose: () => setMenu(''), anchor },
        content,
      )
    const drafts =
      !!s.drafts?.length &&
      popupMenu(
        'drafts',
        button(t('drafts', { count: s.drafts.length }), (e) => openMenu('drafts', e), {
          className: 'dd-drafts',
          title: t('drafts', { count: s.drafts.length }),
          'aria-haspopup': 'menu',
          'aria-expanded': menu === 'drafts',
          disabled: !!box,
        }),
        menuRows(
          t('unconfirmed'),
          'dd-pop',
          ...s.drafts.map((item, i) => {
            const label =
              i +
              1 +
              ' · ' +
              item.name +
              ' · ' +
              t(item.count === 1 ? 'one' : 'items', { count: item.count }) +
              ' · ' +
              item.id.slice(0, 6)
            return h(
              Button,
              {
                key: item.id,
                role: 'menuitem',
                title: label,
                'aria-label': label,
                className: 'dd-recent',
                onClick: () => {
                  close()
                  run(() => m.restore(item))
                },
              },
              item.thumbnail &&
                h('img', {
                  src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(item.thumbnail),
                  alt: '',
                  width: 56,
                  height: 38,
                }),
              h('span', null, label),
            )
          }),
        ),
      )
    const ink = h(
      'button',
      {
        type: 'button',
        className: 'dd-ink',
        disabled: s.aiWriteLock,
        'aria-label': t(box ? 'ink' : 'properties'),
        title: t(box ? 'ink' : 'properties'),
        'aria-expanded': menu === 'properties',
        onClick: (e) => openMenu('properties', e),
      },
      showColor && h('i', { style: { background: selectedColor } }),
      !box && showSize && s.size + ' px',
    )
    const dock = h(
      'div',
      { className: 'dd-dock', role: 'group', 'aria-label': t('tools') },
      tool('pen'),
      tool('erase'),
      popupMenu(
        'shape',
        trigger('shape', 'shape', shape, shapes.includes(s.tool), { className: 'dd-shape' }),
        shapeMenu,
        'start',
      ),
      tool('text'),
      tool('pan', { allowDuringAI: true }),
      (showColor || showSize) && h('i', { className: 'dd-sep' }),
      (showColor || showSize) && ink,
      properties,
    )
    const target = box ?? ghost
    const left = target && (size.w - doc.width * scale) / 2 + view.x + target.left * scale
    const top = target && (size.h - 60 - doc.height * scale) / 2 + view.y + target.top * scale
    const width = target?.width * scale,
      height = target?.height * scale
    const barLeft = clamp(left + width / 2 - barSize.w / 2, 5, size.w - barSize.w - 5)
    const above = top >= barSize.h + 18
    const barTop = clamp(above ? top - barSize.h - 14 : top + height + 14, 5, size.h - barSize.h - 5)
    const colorAbove = (above && barTop > 182) || (!above && barTop + barSize.h + 182 > size.h)
    const editor =
      target &&
      h(
        'div',
        { className: box ? 'dd-editor' : 'dd-ghost', style: { left, top, width, height } },
        ghost &&
          ghost.old &&
          h(
            'div',
            {
              style: {
                font: '500 ' + ghost.fontSize + 'px/1.3 ' + font,
                transform: 'scale(' + scale + ')',
                transformOrigin: '0 0',
                whiteSpace: 'pre',
                padding: '6px 10px',
                color: ghost.fill,
              },
            },
            rows(ghost)
              .map((r) => r.text)
              .join('\n'),
          ),
        box &&
          h('textarea', {
            ref: field,
            'aria-label': t('editor'),
            placeholder: t('type'),
            value: box.text,
            spellCheck: false,
            maxLength: 10000,
            onCompositionStart: () => {
              composing.current = true
            },
            onCompositionEnd: () => {
              composing.current = false
            },
            onPointerDown: () => setMenu(''),
            onChange: (e) => updateBox({ ...box, text: e.target.value }),
            style: {
              width: box.width,
              height: box.height,
              font: '500 ' + box.fontSize + 'px/1.3 ' + font,
              transform: 'scale(' + scale + ')',
              color: selectedColor,
              background: /^#(?:fff|ffffff)$/i.test(selectedColor) ? '#222b' : '#ffffffea',
              overflowY: box.overflow ? 'auto' : 'hidden',
            },
          }),
        box &&
          ['n', 's', 'e', 'w'].map((dir) =>
            h('i', {
              key: dir,
              className: 'dd-edge ' + dir,
              title: t('move'),
              onPointerDown: (e) => grab(e, 'move'),
            }),
          ),
        box &&
          ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
            .filter((dir) => dir.length === 2 || ('ns'.includes(dir) ? width > 54 : height > 42))
            .map((dir) =>
              h('button', {
                type: 'button',
                key: dir,
                className: 'dd-handle',
                'data-dir': dir,
                'aria-label': t('resize') + ' ' + dir,
                title: t('resize'),
                style: {
                  left: dir.includes('w') ? 0 : dir.includes('e') ? '100%' : '50%',
                  top: dir.includes('n') ? 0 : dir.includes('s') ? '100%' : '50%',
                  cursor: dir + '-resize',
                },
                onPointerDown: (e) => grab(e, dir),
                onKeyDown: (e) => nudge(e, dir),
              }),
            ),
      )
    const editbar =
      box &&
      h(
        'div',
        { ref: bar, className: 'dd-editbar', style: { left: barLeft, top: barTop }, 'data-below': !colorAbove },
        button(t('move'), () => field.current.focus(), {
          glyph: 'move',
          onPointerDown: (e) => grab(e, 'move'),
          onKeyDown: (e) => nudge(e, 'move'),
        }),
        ink,
        button(t('smaller'), () => updateBox({ ...box, fontSize: Math.max(12, box.fontSize - 4) }), {
          glyph: 'minus',
          disabled: box.fontSize <= 12,
        }),
        h('span', null, box.fontSize),
        button(t('bigger'), () => updateBox({ ...box, fontSize: Math.min(112, box.fontSize + 4) }), {
          glyph: 'plus',
          disabled: box.fontSize >= 112,
        }),
        h('i', { className: 'dd-sep' }),
        button(t('remove'), () => finishBox('delete'), { glyph: 'remove' }),
        button(t('done'), () => finishBox('done'), {
          className: 'dd-done',
          disabled: box.overflow && !!box.text.trim(),
        }),
        properties,
      )
    const fitCanvas = () => setView({ scale: null, x: 0, y: 0 })
    // DSH ZoomControls is fixed to 25–400%. Keep its interaction with drawing's 5–800% range.
    const zoomMenu = popupMenu(
      'zoom',
      button(t('zoom'), (e) => openMenu('zoom', e), {
        'aria-haspopup': 'menu',
        'aria-expanded': menu === 'zoom',
        allowDuringAI: true,
        children: h('span', null, Math.round(scale * 100) + '%'),
      }),
      menuRows(
        t('zoom'),
        'dd-pop',
        ...[0.05, 0.25, 0.5, 1, 1.5, 2, 4, 8].map((z) =>
          button(
            z * 100 + '%',
            () => {
              setView({ scale: z, x: 0, y: 0 })
              close()
            },
            { role: 'menuitem', active: view.scale === z, allowDuringAI: true },
          ),
        ),
        button(
          t('fit'),
          () => {
            fitCanvas()
            close()
          },
          { role: 'menuitem', active: view.scale === null, allowDuringAI: true },
        ),
      ),
    )
    const showSource = missing && !s.storageError && !s.saveConflict && !failed && !box?.overflow
    const warning = box?.overflow
      ? t('overflow')
      : s.storageError
        ? t('storage')
        : s.saveConflict
          ? t('conflict', { name: location.name })
          : failed
            ? t(
                /磁盘已满/.test(s.saveError || s.status)
                  ? 'disk'
                  : /5 MiB/.test(s.saveError || s.status)
                    ? 'large'
                    : 'writeFailed',
                { name: location.name },
              )
            : message
              ? t(message)
              : s.recovered
                ? t('recovered')
                : s.error
                  ? t(s.error === '停止结果待核对' ? 'stopUnknown' : 'failed')
                  : ''
    const switchTo = discard?.target
    const comparison = switchTo?.root ? locations(s, [...(available ?? []), switchTo.root]) : location
    const confirmation =
      discard &&
      h(
        'div',
        { className: 'dd-backdrop' },
        h(
          'div',
          {
            ref: popup,
            className: 'dd-dialog',
            role: 'alertdialog',
            'aria-modal': true,
            'aria-label': t('discardTitle'),
          },
          h('h2', null, t('discardTitle')),
          h('p', null, t('discardMessage', { name: comparison.name })),
          switchTo?.root && comparison.multiple && h('p', {className:'dd-target', title:switchTo.root},
            t(switchTo.path ? 'open' : 'createFolder'), ' ', comparison.label(switchTo.root),
            switchTo.path && ' / ' + switchTo.path),
          h(
            'div',
            { className: 'dd-dialog-actions' },
            button(t('cancel'), () => resolveDiscard(false), { allowDuringAI: true }),
            s.aiWriteLock && button(t('stop'), () => run(() => m.stopTurn?.()), { allowDuringAI: true }),
            button(t('discard'), () => resolveDiscard(true), { allowDuringAI: true }),
            discard.local &&
              (s.saveConflict || missing
                ? button(t('saveAs'), () => {
                    resolveDiscard(false)
                    saveAs()
                  })
                : button(t('saveContinue'), () => resolveDiscard('save'))),
          ),
        ),
      )
    return h(
      'section',
      {
        ref: root,
        className: 'dsh-drawing',
        'aria-label': t('region'),
        'aria-busy': !!s.busy,
        tabIndex: 0,
        onBlur: () => {
          if (m.s.spacePan) m.set({ spacePan: false })
        },
        onKeyDown: key,
        onKeyUp: (e) => {
          if (e.code === 'Space') m.set({ spacePan: false })
        },
      },
      h('style', null, css + theme),
      h(
        'header',
        { className: 'dd-toolbar' },
        h(
          'div',
          { className: 'dd-group', role: 'group', 'aria-label': t('history') },
          button(t('undo') + ' ' + (mac ? '⌘ Z' : 'Ctrl + Z'), () => historyMove(false), {
            glyph: 'undo',
            disabled: !!box || !s.canUndo,
          }),
          button(t('redo') + ' ' + (mac ? '⌘ Shift Z' : 'Ctrl + Shift + Z / Ctrl + Y'), () => historyMove(true), {
            glyph: 'redo',
            disabled: !!box || !s.canRedo,
          }),
        ),
        h(
          'div',
          { className: 'dd-file' },
          drafts,
          button(t('saveWork'), () => (box ? finishBox('save') : run(() => m.save())), {
            children: t('save'),
            disabled: !!s.busy,
          }),
          popupMenu('file', trigger('file', 'more', 'file', undefined, { disabled: !!box }), fileMenu),
        ),
      ),
      h(
        'main',
        {
          ref: host,
          className: 'dd-workspace',
          onPointerDown: start,
          onPointerMove: move,
          onPointerUp: end,
          onPointerCancel: cancel,
          onLostPointerCapture: (e) => {
            if (drag.current || grip.current) cancel()
          },
          onWheel: (e) => {
            if (e.target?.closest?.('.dd-properties,textarea') && !e.ctrlKey && !e.metaKey) return
            if (e.ctrlKey || e.metaKey) zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e)
            else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
          },
        },
        h(
          'svg',
          {
            'data-canvas': true,
            role: 'img',
            'aria-label': t('canvas'),
            tabIndex: 0,
            xmlns: 'http://www.w3.org/2000/svg',
            viewBox: '0 0 ' + doc.width + ' ' + doc.height,
            width: doc.width * scale,
            height: doc.height * scale,
            style: {
              flexShrink: 0,
              background: '#fff',
              transform: 'translate(' + view.x + 'px,' + view.y + 'px)',
              touchAction: 'none',
              cursor: s.tool === 'pan' || s.spacePan ? 'grab' : s.tool === 'text' ? 'text' : 'crosshair',
            },
          },
          ...(doc.objects.some((o) => o.gradient)
            ? [
                h(
                  'defs',
                  null,
                  ...doc.objects
                    .filter((o) => o.gradient)
                    .map((o) => {
                      const g = o.gradient
                      return h(
                        g.type === 'linear' ? 'linearGradient' : 'radialGradient',
                        {
                          key: o.id,
                          id: 'dsh-gradient-' + o.id,
                          gradientUnits: 'objectBoundingBox',
                          x1: g.x1 ?? 0,
                          y1: g.y1 ?? 0,
                          x2: g.x2 ?? 1,
                          y2: g.y2 ?? 0,
                          cx: g.cx ?? 0.5,
                          cy: g.cy ?? 0.5,
                          r: g.r ?? 0.5,
                        },
                        ...g.stops.map((s, i) => h('stop', { key: i, offset: s.offset, stopColor: s.color })),
                      )
                    }),
                ),
              ]
            : []),
          ...(s.erasePreview ?? doc.objects)
            .filter((o) => o.id !== box?.id && o.id !== ghost?.old?.id)
            .map((o) => object(o)),
          s.preview && !Array.isArray(s.preview) && object(s.preview, true),
        ),
        !doc.objects.length &&
          !s.preview &&
          !target &&
          h(
            'div',
            { className: 'dd-empty', style: { '--dd-view-x': view.x + 'px', '--dd-view-y': view.y + 'px' } },
            icon('pen'),
            h('span', null, t('empty')),
          ),
        editor,
        box ? editbar : dock,
        warning || missing
          ? h(
              'div',
              { className: 'dd-notice', role: 'status' },
              h('div', null,
                showSource ? location.source : warning,
                missing && h('div', null, t(s.root === null ? 'unbound' : 'sourceMissing')),
                s.storageError && s.saveConflict && h('div', null, t('conflict', {name: location.name})),
                s.recovered && (s.saveConflict || missing || failed || s.storageError) && h('div', null, t('recoveredCopy'))),
              !box && (s.saveConflict || missing)
                ? button(t('saveAs'), saveAs)
                : !box && failed && button(t('retry'), () => run(() => m.save())),
            )
          : !box &&
              flash.length > 0 &&
              h(
                'div',
                { className: 'dd-notice', role: 'status' },
                t('updated'),
                button(
                  t('undoAI'),
                  () => {
                    if (m.s.generation === s.generation && m.s.revision === s.revision) historyMove(false)
                    setFlash([])
                  },
                  { disabled: !s.canUndo },
                ),
              ),
      ),
      h(
        'footer',
        null,
        s.aiStatus === 'error' &&
          h(
            'div',
            { className: 'dd-ai', role: 'alert' },
            t(/目标不存在/.test(s.aiNotice) ? 'missing' : 'aiError'),
          ),
        ai &&
          h(
            'div',
            { className: 'dd-ai' },
            t(s.aiWriteLock ? 'drawing' : 'review'),
            button(t('stop'), () => run(() => m.stopTurn?.()), { allowDuringAI: true }),
          ),
        h('span', { role: 'status', className: 'dd-status', title: status, 'aria-label': status }, status),
        location.multiple && s.root && h('span', {className:'dd-origin', tabIndex:0, title:s.root + ' / ' + (s.path || s.displayName)}, location.name),
        h(
          'div',
          { className: 'dd-zoom' },
          button(t('zoomOut'), () => zoom(1 / 1.2), { glyph: 'minus', allowDuringAI: true }),
          zoomMenu,
          button(t('zoomIn'), () => zoom(1.2), { glyph: 'plus', allowDuringAI: true }),
          button(t('fit'), fitCanvas, { glyph: 'fit', allowDuringAI: true }),
        ),
      ),
      dialog?.kind !== 'gallery' && confirmation,
      dialog?.kind === 'gallery' &&
        h(Gallery, {
          key: sessionId,
          m,
          confirmation,
          close,
          busy: dialog.busy,
          error: dialog.error,
          clearError: () => setDialog({...dialog, error:''}),
          open: (path, dir) => confirmDialog(null, path, dir),
        }),
      dialog?.kind === 'create' && !discard &&
        h(Modal, {open:true, headless:true, title:t('create'), className:'dd-card', onClose:close},
          h('h2', null, t('create')),
          locations(s, dialog.roots).source,
          destination(dialog),
          dialog.error && h('p', {role:'alert'}, t(dialog.error)),
          h('div', {className:'dd-dialog-actions'},
            button(t('cancel'), close, {disabled:dialog.busy}),
            button(t('create'), () => confirmDialog(null, ''), {disabled:dialog.busy || !dialog.root}))),
      dialog?.kind === 'saveAs' &&
        !discard &&
        h(
          Modal,
          { open: true, headless: true, title: t('saveAs'), className: 'dd-card', onClose: close },
          h(
            'form',
            { onSubmit: confirmDialog },
            h('h2', null, t('saveAs')),
            locations(s, dialog.roots ?? available).source,
            destination(dialog),
            h(
              'label',
              null,
              t('name'),
              h(Input, {
                'data-modal-autofocus': true,
                ref: input,
                'aria-label': t('saveAs'),
                onKeyDown: e => {
                  if (e.key === 'Enter' && (e.nativeEvent?.isComposing || e.keyCode === 229)) {
                    e.preventDefault()
                    e.stopPropagation()
                  }
                },
                'aria-invalid': !!dialog.error,
                'aria-describedby': 'dd-dialog-help-' + sessionId,
                defaultValue: dialog.value,
                readOnly: dialog.busy,
                maxLength: 255,
                onChange: () => {
                  if (dialog.error) setDialog((d) => ({ ...d, error: '' }))
                },
              }),
            ),
            h(
              'p',
              {
                id: 'dd-dialog-help-' + sessionId,
                className: dialog.error ? 'dd-error' : 'dd-muted',
                role: dialog.error ? 'alert' : undefined,
              },
              t(dialog.error || 'copyHint'),
            ),
            h(
              'div',
              { className: 'dd-dialog-actions' },
              button(t('cancel'), close, { disabled: dialog.busy }),
              h(
                Button,
                { variant: 'primary', type: 'submit', disabled: dialog.busy || !dialog.root },
                t(dialog.busy ? 'pending' : 'save'),
              ),
            ),
          ),
        ),
    )
  }
  return Body
}

export async function exportDrawing(doc, displayName, format, active = () => true) {
  if (!['svg', 'png'].includes(format)) throw Error('请选择 SVG 或 PNG')
  const name = (displayName || 'drawing').replace(/\.svg$/i, '') + '.' + format
  const svg = new Blob([toSVG(doc)], { type: 'image/svg+xml' })
  if (format === 'svg' && svg.size > 5 * 1024 * 1024)
    throw Error('SVG 文件超过 5 MiB，无法重新打开，请精简后再导出')
  function download(blob) {
    if (!active()) throw Error('作品已变化或导出已取消')
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }
  if (format === 'svg') return download(svg)
  const url = URL.createObjectURL(svg)
  try {
    await new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = doc.width
          canvas.height = doc.height
          canvas.getContext('2d').drawImage(img, 0, 0)
          canvas.toBlob((blob) => {
            try {
              if (!blob) throw Error('PNG 导出失败')
              download(blob)
              resolve()
            } catch (e) {
              reject(e)
            }
          }, 'image/png')
        } catch (e) {
          reject(e)
        }
      }
      img.onerror = () => reject(Error('PNG 导出失败'))
      img.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
