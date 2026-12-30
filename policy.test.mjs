import test from 'node:test'
import assert from 'node:assert/strict'
import {writeDrawing} from './files.mjs'
import {createDocument} from './model.mjs'

test('workspace writes carry createMode, the expected guard, live signal and session sandbox policy', async () => {
  const session = { id: 's' }, policy = { mode: 'workspace-write', workspaceRoot: '/selected' }
  const calls = [], versions = new Map(), controller = new AbortController()
  const ctx = {
    get: name => name === 'sandboxPolicy' ? { resolve: args => { assert.equal(args.session, session); return policy } } : undefined,
    sessions: { get: () => session },
    workspaceFiles: { scopeOf: sessionId => ({ sessionId, roots: [{ host: { kind: 'local' }, rootDir: '/selected' }] }) },
    fs: {
      resolve: (p, options) => p.startsWith('/') ? p : options.cwd + '/' + p,
      processPath: p => p,
      contains: (root, p) => p.startsWith(root + '/'),
      stat: async p => versions.has(p) ? { type: 'file', version: versions.get(p) } : undefined,
      // Verify argument pass-through independently of the backend's duty to enforce.
      writeText: async (p, text, options, signal, actual) => {
        assert.equal(signal, controller.signal)
        assert.equal(actual, policy)
        assert.deepEqual(Object.keys(options).sort(), ['createMode', 'expected'])
        assert.equal(options.createMode, 0o644)
        const expected = versions.has(p) ? { kind: 'replaceIfVersion', version: versions.get(p) } : { kind: 'createIfAbsent' }
        assert.deepEqual(options.expected, expected)
        calls.push(options)
        if (actual.mode === 'read-only') throw Error('denied')
        const version = String(calls.length)
        versions.set(p, version)
        return { version }
      },
    },
  }
  const save = (version, signal = controller.signal) => writeDrawing(ctx, 's', 'a.svg', createDocument(), version, signal)
  const first = await save()
  const second = await save(first.version)
  assert.deepEqual(calls, [
    { createMode: 0o644, expected: { kind: 'createIfAbsent' } },
    { createMode: 0o644, expected: { kind: 'replaceIfVersion', version: first.version } },
  ])
  policy.mode = 'read-only'
  await assert.rejects(save(second.version), /denied/)
  assert.equal(versions.get('/selected/a.svg'), second.version)
  assert.equal(calls.length, 3)
  policy.mode = 'workspace-write'
  controller.abort()
  await assert.rejects(save(second.version), { name: 'AbortError' })
  assert.equal(calls.length, 3)
  ctx.sessions.get = () => undefined
  await assert.rejects(save(second.version), /会话/)
})
