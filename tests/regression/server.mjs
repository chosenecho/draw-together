// Resolve local files from the unpacked tgz. Only the host interfaces are substituted.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const host = new Map([
  ['@deepseek-ai/cordis', 'export const Service={init:Symbol.for("service-init")}'],
  ['@deepseek-ai/dsh-tools', 'export const defineTool=x=>x'],
  ['@deepseek-ai/dsh-storage-domain', 'export const defineDomain=x=>x'],

  ['@deepseek-ai/dsh-typert-protocol/remote-info',
   'export const createTypertRemoteInfo=spec=>({descriptors:Object.values(spec.methods)})'],
  ['@deepseek-ai/dsh-typert-protocol', `
    export class TypertRemoteService { constructor(ctx, id) { this.ctx = ctx; this.id = id } }
    export const principalOf = () => undefined
    export class RemoteError extends Error {}
    export const Remote = config => (_, {name}) => {
      globalThis.registrations.push([name, config.mode ?? 'request'])
    }`]
])
globalThis.registrations = []
registerHooks({
  resolve(id, ctx, next) {
    if (host.has(id)) return { url: 'data:text/javascript,' + encodeURIComponent(host.get(id)), shortCircuit: true }

    return next(id, ctx)
  }
})
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const load = key => import(pathToFileURL(resolve(pkg.exports[key])))
const { default: Service } = await load('.')
const instance = new Service({})
assert.equal(instance.id, 'drawingWorks')
assert.deepEqual(Service.inject, ['typert', 'storageDomain', 'workspaceFiles', 'fs', 'tools', 'sessions', 'attachments', 'systemPrompt'])
assert.equal(typeof instance[Symbol.for('service-init')], 'function')
assert.deepEqual(globalThis.registrations.sort(), [['request', 'request'], ['watch', 'stream']])
const { TYPERT } = await load('./typert')
assert.equal(TYPERT.package, pkg.name)
assert.equal(TYPERT.face, 'host')
assert.deepEqual(TYPERT.invocations.map(x => [x.service, x.mode, x.cancellation?.parameter]),
  [[instance.id, undefined, undefined], [instance.id, 'stream', 'signal']])

// Keep the original domain and table so existing session rows remain addressable.
const opened = new Error('storage table reached')
const probe = new Service({storageDomain: {async open(spec) {
  assert.equal(spec.name, 'drawing_works_v2')
  assert.equal(spec.version, 1)
  return {table(key) {
    assert.equal(key, 'works')
    throw opened
  }}
}}})
await assert.rejects(probe[Symbol.for('service-init')](), error => error === opened)
