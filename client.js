import { dictionaries, namespace, translate, useLanguage } from './drawing-locale.mjs'
import { replica } from './replica.mjs'
import { remote } from './wire.mjs'
import { createDrawingUI } from './ui.mjs'

window.__ModuleLoader__.load({
  id: 'dsh-drawing-together',
  factory(require) {
    const { createElement: h, useEffect, useSyncExternalStore } = require('react'),
      models = new Map()
    let resolveRemote
    const ready = new Promise((resolve) => (resolveRemote = resolve))
    return {
      inject: ['locale', 'remote', 'slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        if (ctx.locale) ctx.effect(() => ctx.locale.register(namespace, dictionaries))
        const t = translate(ctx.locale)
        if (ctx.remote)
          ctx.effect(() => {
            let disposed = false
            const mount = Promise.resolve(ctx.remote.$mount(remote)).then((unmount) => {
              if (!disposed)
                ctx.inject(['remote:drawingWorks'], (inner) => {
                  resolveRemote(inner)
                })
              return unmount
            })
            return async () => {
              disposed = true
              await (
                await mount
              )?.()
            }
          })
        function model(sid) {
          if (!models.has(sid))
            models.set(
              sid,
              replica(
                sid,
                ready,
                show,
                (id) => {
                  for (const tab of ctx.sidebarRight.tabsIn(id).filter((t) => t.kind === kind))
                    ctx.sidebarRight.closeIn(id, tab.id)
                },
                (item) => {
                  if (models.get(sid) === item) models.delete(sid)
                },
                () => ctx.locale?.getSnapshot().active ?? 'zh',
              ),
            )
          return models.get(sid)
        }
        const key = 'dsh-drawing',
          kind = 'drawing',
          show = (sid) => ctx.sidebarRight.openTabIn(sid, kind),
          slot = (name, attrs, body) =>
            ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, ...attrs }, body)))
        const icon = ({ size = 22, className }) =>
          h(
            'svg',
            {
              width: size,
              height: size,
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.7,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              className,
              'aria-hidden': true,
            },
            h('path', {
              d: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.5 1.5 0 0 1 1.1-2.6H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9z M7.5 10h.01 M10 6.8h.01 M14 6.8h.01 M17 10h.01',
            }),
          )
        ctx.effect(() =>
          ctx.sidebarRightTabs.register({
            id: key,
            kind,
            title: () => t('title'),
            keepMounted: true,
            guide: [
              { id: 'drawing', order: 42, title: () => t('title'), description: () => t('description'), icon },
            ],
          }),
        )
        ctx.effect(() =>
          ctx.sidebarRight.registerCloseHandler(kind, (sid) => {
            const m = models.get(sid)
            if (m) m.visibility(false, true)
          }),
        )
        function Entry({ sessionId }) {
          useEffect(() => {
            const current = model(sessionId)
            const disconnect = current.connect()
            // The host also creates drawings for AI turns while the pane is closed.
            const unsubscribe = ctx.locale?.subscribe(() => {
              void current.call('language').catch(() => {})
            })
            return () => { unsubscribe?.(); disconnect() }
          }, [sessionId])
          return null
        }
        const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
        const Body = createDrawingUI(
          require('react'),
          model,
          show,
          (text, actions) =>
            actions?.insertText
              ? actions.insertText(text) !== false
              : !!actions?.insertQuote?.(text, { label: t('current'), title: t('current'), body: text }),
          primitives,
          ctx.locale,
        )
        slot('conversation.session.header.actions', { id: key }, Entry)
        slot('conversation.hero.options', { id: key }, Entry)
        slot('sidebar.right.pane.tab', { key }, Body)
        slot('sidebar.right.pane.tab.title', { key }, ({ sessionId }) => {
          const m = model(sessionId)
          useSyncExternalStore(m.sub, () => m.s)
          useLanguage({ useSyncExternalStore }, ctx.locale)
          const { displayName: name, path, dirty, saveConflict, status } = m.s
          const warning = saveConflict || /保存失败/.test(status)
          const label =
            (path || 'drawings/' + name) + (warning ? ' · ' + t('saveFailed') : dirty ? ' · ' + t('dirty') : '')
          return h(
            'span',
            { title: label, 'aria-label': label, tabIndex: 0 },
            (warning ? '⚠ ' : dirty ? '● ' : '') +
              (name.length > 28 ? name.slice(0, 12) + '…' + name.slice(-13) : name),
          )
        })
      },
    }
  },
})
