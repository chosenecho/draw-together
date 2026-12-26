import {resolve} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './host-fixture.mjs'
import {replica} from './replica.mjs'

const circle=x=>({type:'circle',x,y:60,r:12,stroke:'#000000',fill:'none',strokeWidth:2})
async function setup(t){
 const h=fixture(t)
 await h.draw()
 h.end(1)
 const first=await h.send('snapshot')
 const send=objects=>h.send('commit',{objects})
 const both=await send([...first.doc.objects,{...circle(150),id:'extra'}])
 const initial=await h.send('undo')
 const requests=[]
 const remote={
  $stream(){return {dispose(){},async *[Symbol.asyncIterator](){yield {value:JSON.stringify(initial),accept(){}}}}},
  drawingWorks:{async request(json){
   const a=JSON.parse(json)
   if(['undo','redo'].includes(a.action))requests.push([a.action,a.revision])
   const result=await h.host.request(a)
   return {ok:true,value:JSON.stringify(result)}
  }}
 }
 const client=replica('A',Promise.resolve({remote}))
 const close=client.connect()
 t.after(close)
 await new Promise(resolve=>setImmediate(resolve))
 return {h,client,requests,initial,both,send}
}

test('rapid Undo and Redo round-trip through the actual replica and Host',async t=>{
 const {client,h,requests,initial,both}=await setup(t)
 const v=initial.state.revision
 await Promise.all([client.undo(),client.redo(),client.redo()])
 assert.deepEqual((await h.send('snapshot')).doc.objects,both.doc.objects)
 assert.deepEqual(requests,[['undo',v],['redo',v+1],['redo',v+2]])
 assert.deepEqual(client.doc.objects,JSON.parse(JSON.stringify(both.doc.objects)))
 assert.equal(client.s.canRedo,false)
})

test('stale history command cannot undo an unseen edit from another window',async t=>{
 const {client,h,initial,send}=await setup(t)
 const edited=await send([...initial.doc.objects,{...circle(200),id:'peer'}])
 await assert.rejects(client.undo(),/画布已更新/)
 assert.deepEqual((await h.send('snapshot')).doc.objects,edited.doc.objects)
})

test('a no-op manual commit after Undo must preserve Redo',async t=>{
 const {initial,send,both,h}=await setup(t)
 const noop=await send(structuredClone(initial.doc.objects))
 assert.equal(noop.state.revision,initial.state.revision)
 assert.equal(noop.state.canRedo,true)
 assert.deepEqual((await h.send('redo')).doc.objects,both.doc.objects)
})

test('marker replacement, save and two-step round trip keep unrelated work intact',async t=>{
 const h=fixture(t)
 await h.draw()
 h.end(1)
 const snapshot=async()=>(await h.send('snapshot')).doc.objects
 const base=await snapshot()
 const marker={id:'guide',type:'path',d:'M20 60 L120 60',stroke:'#2463eb',fill:'none',strokeWidth:4}
 const guide=(await h.send('commit',{source:'pen',objects:[...base,marker]})).doc.objects
 h.start(2)
 const args={ids:['guide'],objects:[circle(20),circle(120)]}
 assert.ok((await h.run('replace',{...args,objects:[circle(20),circle(NaN)]})).error)
 assert.deepEqual(await snapshot(),guide)
 h.end(2);h.start(3)
 assert.equal((await h.run('replace',args)).success,true)
 assert.equal((await h.run('save')).success,true)
 h.end(3)
 const finished=await snapshot()
 assert.deepEqual(finished.slice(0,1),base)
 assert.equal(finished.length,3)
 assert.doesNotMatch([...h.files.values()][0].text,/guide|2463eb/)
 for(const [action,expected] of [['undo',guide],['undo',base],['redo',guide],['redo',finished]])
  assert.deepEqual((await h.send(action)).doc.objects,expected)
})

test('a crossed out target and multiple marks are removed together or left intact',async t=>{
 const h=fixture(t)
 await h.run('draw',{objects:[circle(10),circle(20),circle(30),circle(40)]})
 h.end(1)
 const original=(await h.send('snapshot')).doc.objects
 const ids=original.slice(1).map(o=>o.id)
 h.start(2)
 assert.ok((await h.run('remove',{ids:[...ids,'missing']})).error)
 assert.deepEqual((await h.send('snapshot')).doc.objects,original)
 h.end(2);h.start(3)
 const removed=await h.run('remove',{ids})
 assert.deepEqual(removed.changedIds,ids)
 h.end(3)
 assert.deepEqual((await h.send('snapshot')).doc.objects,[original[0]])
 assert.deepEqual((await h.send('undo')).doc.objects,original)
})

test('a stop before the replacement cannot remove a guide or replay it on retry',async t=>{
 const h=fixture(t)
 await h.draw();h.end(1)
 const before=(await h.send('snapshot')).doc.objects
 h.start(2)
 const args={id:before[0].id,objects:[circle(10)]}
 await h.send('begin',{id:'stroke'})
 const pending=h.run('replace',args)
 await new Promise(resolve=>setImmediate(resolve))
 await h.send('stop',{turnId:2})
 await h.send('end',{id:'stroke'})
 assert.equal((await pending).error.code,'TURN_STOPPED')
 assert.equal((await h.run('replace',args)).error.code,'TURN_STOPPED')
 assert.deepEqual((await h.send('snapshot')).doc.objects,before)
})

test('a late acknowledgement cannot apply a queued Redo across another client edit',async t=>{
 const {client,h,send,requests}=await setup(t)
 const call=h.host.request.bind(h.host)
 h.host.request=async a=>{
  const result=await call(a)
  if(a.action==='undo'){
   await send([{...circle(90),id:'peer'}])
   return h.send('snapshot')
  }
  return result
 }
 const results=await Promise.allSettled([client.undo(),client.redo()])
 assert.equal(results[1].status,'rejected')
 assert.equal(requests.length,1)
 assert.deepEqual(client.doc.objects.map(o=>o.id),['peer'])
 assert.equal(client.s.canRedo,false)
})

test('shared history survives saving, reconnecting and switching input sources',async t=>{
 const {h,both,initial}=await setup(t)
 const ac=new AbortController()
 const watch=()=>h.host.watch({sid:'A',clientId:'second'},ac.signal)
 const snapshot=async stream=>JSON.parse((await stream.next()).value)
 let stream=watch()
 assert.equal((await snapshot(stream)).state.canRedo,true)
 await stream.return()
 await h.send('save')
 stream=watch()
 assert.equal((await snapshot(stream)).state.canRedo,true)
 h.start(2)
 assert.equal((await h.run('redo')).success,true)
 h.end(2)
 const next=await snapshot(stream)
 assert.deepEqual(next.doc.objects,JSON.parse(JSON.stringify(both.doc.objects)))
 assert.equal(next.state.canRedo,false)
 assert.deepEqual((await h.send('undo',{clientId:'second'})).doc.objects,initial.doc.objects)
 await stream.return()
})

test('same-value AI update after undo keeps the future state',async t=>{
 const {h,initial,both}=await setup(t)
 const obj=initial.doc.objects[0]
 h.start(2)
 const r=await h.run('update',{id:obj.id,changes:{x:obj.x}})
 assert.equal(r.success,true)
 h.end(2)
 assert.deepEqual((await h.send('redo')).doc.objects,both.doc.objects)
})

test('same file, same bytes and only ctime changed: save against refreshed version, never overwrite external edits',async()=>{
 const {writeDrawing}=await import('./files.mjs')
 const doc={width:1200,height:800,objects:[{...circle(60),id:'one'}]}
 let text,version,guard
 const stat=ctime=>'11:22:'+Buffer.byteLength(text)+':333:'+ctime
 const cache={}
 const ctx={workspaceFiles:{scopeOf:sessionId=>({sessionId,roots:[{host:{kind:'local'},rootDir:resolve('test')}]})},fs:{
  resolve:p=>p,contains:()=>true,readBytes:async()=>Buffer.from(text),
  stat:async()=>version?{version,size:Buffer.byteLength(text),type:'file'}:undefined,
  writeText:async(file,svg,expected)=>{
   guard=expected
   text=svg
   version=stat(guard.kind==='createIfAbsent'?1:3)
   return {version}
  }
 }}
 const save=(snapshot,v)=>writeDrawing(ctx,'A','test.svg',snapshot,v,undefined,cache)
 const first=await save(doc)
 const changed=version=stat(2)
 await assert.rejects(writeDrawing(ctx,'A','test.svg',doc,first.version),/版本已变化/)
 const next=await save({...doc,width:1400},first.version)
 assert.deepEqual(guard,{kind:'replaceIfVersion',version:changed})
 version=stat(4).replace('11:22:', '11:23:')
 await assert.rejects(save(doc,next.version),/版本已变化/)
 version=stat(4)
 text=text.replace('1400','1500')
 await assert.rejects(save(doc,next.version),/版本已变化/)
 assert.match(text,/1500/)
})
