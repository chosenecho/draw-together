import { setImmediate as flush } from 'node:timers/promises'
import { replica } from '../../replica.mjs'

// Single-scope IndexedDB stand-in. Every transaction completes asynchronously.
// It records what the real replica stashes and deletes, without a browser profile.
function localStore(t) {
  const rows = new Map()
  const store = {
    put: row => rows.set(row.id, structuredClone(row)),
    delete: ([, id]) => rows.delete(id),
    get: ([, id]) => ({ result: structuredClone(rows.get(id)) }),
    getAll: () => ({ result: [...rows.values()] }),
  }
  const connection = {
    close() {},
    transaction() {
      const tx = { objectStore: () => store }
      queueMicrotask(() => tx.oncomplete())
      return tx
    },
  }
  const indexedDB = {
    open() {
      const request = { result: connection }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  for (const [key, value] of Object.entries({ indexedDB, IDBKeyRange: { bound() {} } })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior)
      else delete globalThis[key]
    })
  }
  return rows
}

export async function connection(t, host, request) {
  const rows = localStore(t)
  let next = Promise.withResolvers()
  const remote = {
    $stream: () => ({
      dispose: () => next.resolve(null),
      async *[Symbol.asyncIterator]() {
        while (true) {
          const message = await next.promise
          if (!message) return
          next = Promise.withResolvers()
          yield message
        }
      },
    }),
    drawingWorks: {
      async request(json) {
        const value = await request(JSON.parse(json))
        return { ok: true, value: JSON.stringify(value) }
      },
    },
  }
  const client = replica('A', Promise.resolve({ remote }))
  t.after(client.connect())
  async function deliver(frame) {
    const accepted = Promise.withResolvers()
    next.resolve({ value: JSON.stringify(frame), accept: accepted.resolve })
    await accepted.promise
    await flush()
  }
  await deliver(await host.send('snapshot'))
  return { client, rows, deliver }
}

// Open real replicas against one in-memory Host with their own subscriptions.
// Keeps the shared local store so reconnect and multi-window cases need no browser.
export function windows(t, host) {
  const rows = localStore(t)
  function open(clientId) {
    if (typeof clientId !== 'string' || !clientId) throw Error('window clientId is required')
    let closed = false
    const remote = {
      drawingWorks: {
        async request(json) {
          const value = await host.request({ ...JSON.parse(json), clientId })
          return { ok: true, value: JSON.stringify(value) }
        },
        watch(json, signal) {
          const args = JSON.parse(json)
          return host.watch({ sid: args.sid, clientId, language: args.language }, signal)
        },
      },
      $stream({ open }) {
        const abort = new AbortController()
        const stream = open(abort.signal)
        return {
          dispose() { abort.abort() },
          async *[Symbol.asyncIterator]() {
            for await (const value of stream) yield { value, accept() {} }
          },
        }
      },
    }
    const client = replica('A', Promise.resolve({ remote }))
    const disconnect = client.connect()
    const close = () => {
      if (closed) return
      closed = true
      disconnect()
    }
    t.after(close)
    return { client, close }
  }
  return { rows, open }
}
