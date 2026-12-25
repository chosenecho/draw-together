import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './host-fixture.mjs'

test('two watchers receive the authoritative lock, reconnect sees only latest state',async t=>{
 const h=fixture(t)
 const ac=new AbortController()
 const open=clientId=>h.host.watch({sid:'A',clientId},ac.signal)
 const a=open('one'),b=open('two')
 const next=async stream=>JSON.parse((await stream.next()).value)
 assert.equal((await next(a)).seq,(await next(b)).seq)
 await h.draw()
 assert.equal((await next(a)).state.aiWriteLock,true)
 assert.equal((await next(b)).doc.objects.length,1)
 await assert.rejects(h.send('undo'))
 await a.return();await b.return()
 await h.draw()
 const c=open('three')
 assert.equal((await next(c)).doc.objects.length,2)
 const waiting=c.next()
 ac.abort()
 assert.equal((await waiting).done,true)
})

test('new waits for a late subscriber, initial hidden state is not a close',async t=>{
 const h=fixture(t)
 await h.send('visibility',{visible:false})
 const pending=h.run('new')
 await new Promise(resolve=>setImmediate(resolve))
 const stream=h.host.watch({sid:'A',clientId:'tab'},new AbortController().signal)
 const {cmd}=JSON.parse((await stream.next()).value)
 assert.equal(cmd.args.action,'new')
 await h.send('display',{id:cmd.id,result:{visible:true}})
 assert.equal((await pending).visible,true)
 await h.send('visibility',{visible:false,closed:true})
 assert.equal((await h.run('state')).visible,false)
 await stream.return()
})

test('manual operation receipts survive reconnect and restart without duplicating history',async t=>{
 const h=fixture(t)
 const {state}=await h.send('snapshot')
 const input={id:'once',objects:[{id:'first',type:'circle',x:30,y:40,r:5,fill:'#000000',stroke:'none',strokeWidth:0}],revision:0,generation:state.generation}
 await h.send('commit',input)
 assert.equal((await h.send('commit',input)).state.revision,1)
 const other=fixture(t,{rows:h.rows})
 const result=await other.send('commit',input)
 assert.equal(result.state.revision,1)
 assert.equal(result.state.dirty,true)
 assert.equal((await other.send('undo')).state.canUndo,false)
})

test('invalid arguments cannot switch works or leak state',async t=>{
 for(const [action,args,code] of [['new',{path:'x'},'INVALID_ARGUMENT'],['read',{id:'x'},'INVALID_ARGUMENT'],['draw',{objects:[]},'INVALID_OBJECTS'],['update',{id:'a',changes:{}},'INVALID_CHANGES']]){
  const h=fixture(t)
  assert.equal((await h.run(action,args)).error.code,code)
 }
})

test('closed windows do not receive downloads',async t=>{
 const h=fixture(t)
 for(const format of ['png','svg']){
  const out=await h.run('export',{format})
  assert.equal(out.generated,true)
  assert.equal(out.downloadStarted,false)
 }
})

test('fold after drawing blocks same-turn state reveal even without closing the tab',async t=>{
 const h=fixture(t)
 const stream=h.host.watch({sid:'A',clientId:'tab'},new AbortController().signal)
 await stream.next()
 await h.send('visibility',{visible:true})
 await h.draw()
 await h.send('visibility',{visible:false})
 const check=await h.run('state')
 assert.equal(check.visible,false)
 assert.equal(h.host.peek("A").model.doc.objects.length,1)
 h.end(1);h.start(2)
 const show=h.run('state')
 let frame
 do{frame=JSON.parse((await stream.next()).value)}while(!frame.cmd)
 await h.send('display',{id:frame.cmd.id,result:{visible:true}})
 assert.equal((await show).visible,true)
 await stream.return()
})
