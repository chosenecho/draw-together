import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './host-fixture.mjs'

test('no page: draw, observe, save and undo a complete round, isolated from B',async t=>{
 const h=fixture(t)
 await h.draw();await h.draw()
 assert.equal((await h.run('read')).version,2)
 assert.equal((await h.send('snapshot',{sid:'B'})).doc.objects.length,0)
 assert.equal((await h.run('save')).success,true)
 assert.equal([...h.files.values()][0].text.match(/<circle/g).length,2)
 h.end(1)
 assert.equal((await h.send('undo')).doc.objects.length,0)
 assert.equal((await h.send('redo')).doc.objects.length,2)
 assert.equal((await h.draw()).error.code,'TURN_ENDED')
})

test('stop during an active stroke rejects pending and later writes; stale stop cannot stop next turn',async t=>{
 const h=fixture(t)
 await h.send('snapshot')
 await h.send('begin',{id:'hand'})
 const pending=h.draw()
 await new Promise(resolve=>setImmediate(resolve))
 await h.send('stop',{turnId:1})
 assert.equal((await pending).error.code,'TURN_STOPPED')
 await h.send('end',{id:'hand'})
 h.events.get('agent/inbox/claimed')({agent:h.agent,message:{source:{kind:'user'}},turn:1})
 assert.equal((await h.draw()).error.code,'TURN_STOPPED')
 h.start(2)
 await assert.rejects(h.send('stop',{turnId:1}))
 assert.equal((await h.draw()).success,true)
 await h.send('stop',{turnId:2})
 assert.equal((await h.send('snapshot')).state.aiWriteLock,false)
 assert.equal((await h.send('undo')).doc.objects.length,0)
})

test('hand edit after read requires reread, work switch invalidates original task',async t=>{
 const h=fixture(t)
 await h.run('read')
 await h.send('commit',{objects:[{id:'pen',type:'circle',x:30,y:40,r:5,fill:'#000000',stroke:'none',strokeWidth:0}]})
 assert.equal((await h.draw()).error.code,'CANVAS_CHANGED')
 assert.equal((await h.run('read')).version,1)
 assert.equal((await h.draw()).success,true)
 h.end(1);h.start(2)
 await h.send('new',{confirmed:true})
 assert.equal((await h.draw()).error.code,'WORK_CHANGED')
 assert.equal((await h.send('snapshot')).doc.objects.length,0)
})

test('attachment completion rechecks revision and generation',async t=>{
 const h=fixture(t,{saveImage:async()=>{await h.send('commit',{objects:[{id:'pen',type:'circle',x:30,y:40,r:5,fill:'#000000',stroke:'none',strokeWidth:0}]});return 'image'}})
 assert.equal((await h.run('read')).error.code,'CANVAS_CHANGED')
})

test('busy and invalid objects do not terminate a valid request',async t=>{
 const h=fixture(t)
 const pending=h.draw()
 assert.equal((await h.draw()).error.code,'BUSY')
 assert.equal((await pending).success,true)
 assert.equal((await h.run('draw',{objects:[{type:'bad'}]})).error.code,'INVALID_OBJECT')
 assert.equal((await h.draw()).success,true)
})

test('pre-aborted call cannot mutate the canvas',async t=>{
 const h=fixture(t)
 assert.equal((await h.run('draw',{objects:[{}]},AbortSignal.abort())).error.code,'TURN_STOPPED')
 assert.equal((await h.send('snapshot')).doc.objects.length,0)
})

test('host call identity deduplicates retries but not separate program calls',async t=>{
 const h=fixture(t)
 const run=callId=>h.tool.execute({action:'draw',objects:[{type:'circle',x:1,y:2,r:3}]},
  {agent:h.agent,rootCallId:'code',callId})
 const first=await run('one')
 assert.deepEqual(await run('one'),first)
 assert.notDeepEqual(await run('two'),first)
 assert.equal((await h.send('snapshot')).doc.objects.length,2)
})
