import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fixture} from './host-fixture.mjs'
import {browserEnvironment} from './renderer.mjs'

test('remote methods reject guests before decoding any session or accessing the store',async()=>{
 const source=(await readFile(new URL('./service.mjs',import.meta.url),'utf8'))
  .replace(/^import .*$/gm,'')
 const {default:ServiceClass}=await import('data:text/javascript;base64,'+Buffer.from(
  'const Service={init:Symbol()},Remote=()=>()=>{},TypertRemoteService=class{},principalOf=x=>x,RemoteError=Error;'+source).toString('base64'))
 const obj=Object.create(ServiceClass.prototype)
 obj.ctx={invocation:{guest:true}}
 await assert.rejects(obj.request('invalid'),/owner-only/)
 await assert.rejects(obj.watch('invalid',new AbortController().signal).next(),/owner-only/)
})
test('inaccessible session cannot be loaded or subscribed',async t=>{
 const h=fixture(t)
 await assert.rejects(h.send('snapshot',{sid:'unknown'}))
 await assert.rejects(h.host.watch({sid:'unknown'},new AbortController().signal).next())
})
test('renderer does not inherit host credentials',()=>{
 const env=browserEnvironment()
 assert.ok(!Object.keys(env).some(k=>/KEY|TOKEN|DSH|PASSWORD/i.test(k)))
})
