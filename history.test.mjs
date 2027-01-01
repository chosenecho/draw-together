import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './host-fixture.mjs'
import {replica} from './replica.mjs'
import {fromSVG} from './model.mjs'
import {windows} from './tests/product/connection.mjs'

const circle=x=>({type:'circle',x,y:60,r:12,stroke:'#000000',fill:'none',strokeWidth:2})
const solid=(id,x,y=60)=>({id,type:'circle',x,y,r:12,stroke:'#000000',fill:'none',strokeWidth:2})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
async function until(condition,label){
 for(let i=0;i<200;i++){
  if(condition())return
  await flush()
 }
 assert.fail('timed out waiting for '+label)
}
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
 const base=structuredClone(await snapshot())
 const marker={id:'guide',type:'path',d:'M20 60 L120 60',stroke:'#2463eb',fill:'none',strokeWidth:4}
 const marked=await h.send('commit',{source:'pen',objects:[...base,marker]})
 const guide=structuredClone(marked.doc.objects)
 h.start(2)
 const args={ids:['guide'],objects:[circle(20),circle(120)]}
 const invalid=await h.run('replace',{...args,objects:[circle(20),circle(NaN)]})
 assert.equal(invalid.error.code,'INVALID_OBJECT')
 let frame=await h.send('snapshot')
 assert.deepEqual(frame.doc.objects,guide)
 assert.equal(frame.state.canRedo,false)
 assert.equal(frame.state.revision,marked.state.revision)
 assert.equal(frame.state.aiWriteLock,false)
 h.end(2);h.start(3)
 const replaced=await h.run('replace',args)
 assert.equal(replaced.success,true)
 assert.equal(replaced.changedIds.length,2)
 const afterReplace=structuredClone(await snapshot())
 assert.deepEqual(afterReplace.map(o=>o.id),[base[0].id,...replaced.changedIds])
 assert.deepEqual(afterReplace[0],base[0])
 assert.equal(afterReplace.some(o=>o.id==='guide'),false)
 assert.equal((await h.run('save')).success,true)
 const file=fromSVG([...h.files.values()][0].text)
 assert.deepEqual(file.objects.map(o=>o.id),afterReplace.map(o=>o.id))
 assert.equal(file.objects.some(o=>o.id==='guide'||o.stroke==='#2463eb'),false)
 for(const [i,written] of file.objects.entries()){
  const source=afterReplace[i]
  assert.deepEqual([written.type,written.x,written.y,written.r,written.stroke,written.fill,written.strokeWidth],
   [source.type,source.x,source.y,source.r,source.stroke,source.fill,source.strokeWidth])
 }
 h.end(3)
 const finished=await snapshot()
 assert.deepEqual(finished,afterReplace)
 for(const [action,expected] of [['undo',guide],['undo',base],['redo',guide],['redo',finished]])
  assert.deepEqual((await h.send(action)).doc.objects,expected)
 frame=await h.send('snapshot')
 assert.equal(frame.state.canRedo,false)
 assert.equal(frame.state.canUndo,true)
})

test('multiple look-alike markers are replaced in place while same-style bystanders keep identity and order',async t=>{
 const h=fixture(t)
 await h.send('snapshot')
 h.end(1)
 const marker=(id,type,extra={})=>({id,type,stroke:'#2463eb',fill:'none',strokeWidth:4,...extra})
 const objects=[
  marker('bystander-a','circle',{x:20,y:20,r:8}),
  marker('guide-a','line',{x:10,y:60,x2:110,y2:60}),
  marker('bystander-b','circle',{x:40,y:20,r:8}),
  marker('guide-b','path',{d:'M10 100 L100 100'}),
  marker('bystander-c','rect',{x:100,y:10,width:30,height:20,rx:0}),
 ]
 const committed=await h.send('commit',{source:'pen',objects})
 const before=structuredClone(committed.doc.objects)
 const revision=committed.state.revision
 assert.ok(before.every(o=>o.strokeBatch===before[0].strokeBatch&&o.origin==='user'&&o.stroke==='#2463eb'&&o.strokeWidth===4),'fixture objects share one hand batch, style and author')
 h.start(2)
 const invalid=await h.run('replace',{ids:['guide-a','guide-b'],objects:[{type:'circle',x:25,y:30,r:5},{type:'circle',x:26,y:31,r:-1}]})
 assert.equal(invalid.error.code,'INVALID_OBJECT')
 let frame=await h.send('snapshot')
 assert.deepEqual(frame.doc.objects,before)
 assert.equal(frame.state.aiWriteLock,false)
 assert.equal(frame.state.revision,revision)
 assert.equal(frame.state.canRedo,false)
 const shapes=[{type:'circle',x:25,y:30,r:5},{type:'circle',x:26,y:31,r:6},{type:'circle',x:27,y:32,r:7}]
 const replaced=await h.run('replace',{ids:['guide-a','guide-b'],objects:shapes})
 assert.equal(replaced.success,true)
 assert.equal(replaced.changedIds.length,3)
 frame=await h.send('snapshot')
 const after=structuredClone(frame.doc.objects)
 const bystanderIds=['bystander-a','bystander-b','bystander-c']
 assert.deepEqual(after.map(o=>o.id),['bystander-a',...replaced.changedIds,'bystander-b','bystander-c'])
 for(const id of bystanderIds)assert.deepEqual(after.find(o=>o.id===id),before.find(o=>o.id===id))
 assert.equal(after.some(o=>['guide-a','guide-b'].includes(o.id)),false)
 assert.equal(frame.state.aiWriteLock,true)
 assert.equal((await h.run('save')).success,true)
 const file=fromSVG([...h.files.values()][0].text)
 const editable=({origin,strokeBatch,editedBy,order,groupId,...rest})=>({tx:0,ty:0,...rest})
 assert.deepEqual(file.objects,after.map(editable))
 h.end(2)
 frame=await h.send('snapshot')
 assert.deepEqual(frame.doc.objects,after)
 assert.equal(frame.state.canRedo,false)
 const undone=await h.send('undo')
 assert.deepEqual(undone.doc.objects,before)
 assert.equal(undone.state.canRedo,true)
 const redone=await h.send('redo')
 assert.deepEqual(redone.doc.objects,after)
 assert.equal(redone.state.canRedo,false)
})

test('partially completed markers survive stop, keep unfinished guides and undo as one turn',async t=>{
 const h=fixture(t)
 await h.send('snapshot')
 h.end(1)
 const guide=(id,type,extra)=>({id,type,stroke:'#2463eb',fill:'none',strokeWidth:4,...extra})
 const objects=[
  solid('keep-a',20),
  guide('guide-1','line',{x:10,y:20,x2:100,y2:20}),
  solid('keep-b',40),
  guide('guide-2','path',{d:'M10 10 L90 90'}),
 ]
 await h.send('commit',{source:'pen',objects})
 const original=structuredClone((await h.send('snapshot')).doc.objects)
 h.start(2)
 const first=await h.run('replace',{ids:['guide-1'],objects:[{type:'circle',x:40,y:40,r:6}]})
 assert.equal(first.success,true)
 const done=structuredClone((await h.send('snapshot')).doc.objects)
 assert.deepEqual(done.map(o=>o.id),['keep-a',first.changedIds[0],'keep-b','guide-2'])
 assert.equal((await h.send('snapshot')).state.aiWriteLock,true)
 const rejected=await h.run('replace',{ids:['guide-2'],objects:[{type:'circle',x:60,y:60,r:6},{type:'circle',x:61,y:61,r:-1}]})
 assert.equal(rejected.error.code,'INVALID_OBJECT')
 let frame=await h.send('snapshot')
 assert.deepEqual(frame.doc.objects,done)
 assert.deepEqual(frame.doc.objects.find(o=>o.id==='keep-a'),original.find(o=>o.id==='keep-a'))
 assert.deepEqual(frame.doc.objects.find(o=>o.id==='guide-2'),original.find(o=>o.id==='guide-2'))
 assert.equal(frame.state.aiWriteLock,false)
 const stopped=await h.send('stop',{turnId:2})
 assert.equal(stopped.state.aiWriteLock,false)
 assert.deepEqual(stopped.doc.objects,done)
 const late=await h.run('replace',{ids:['guide-2'],objects:[{type:'circle',x:60,y:60,r:6}]})
 assert.equal(late.error.code,'TURN_STOPPED')
 assert.deepEqual((await h.send('snapshot')).doc.objects,done)
 assert.equal((await h.send('save')).state.canRedo,false)
 const saved=fromSVG([...h.files.values()][0].text)
 assert.deepEqual(saved.objects.map(o=>o.id),done.map(o=>o.id))
 const undone=await h.send('undo')
 assert.deepEqual(undone.doc.objects,original)
 assert.equal(undone.state.canRedo,true)
 assert.equal(undone.state.canUndo,true)
 const redone=await h.send('redo')
 assert.deepEqual(redone.doc.objects,done)
 assert.equal(redone.state.canRedo,false)
 assert.ok(redone.doc.objects.some(o=>o.id==='guide-2'))
 assert.equal(redone.doc.objects.some(o=>o.id==='guide-1'),false)
 h.start(3)
 const second=await h.run('replace',{ids:['guide-2'],objects:[{type:'circle',x:60,y:60,r:6}]})
 assert.equal(second.success,true)
 const completed=structuredClone((await h.send('snapshot')).doc.objects)
 assert.deepEqual(completed.map(o=>o.id),['keep-a',first.changedIds[0],'keep-b',second.changedIds[0]])
 h.end(3)
 const oneBack=await h.send('undo')
 assert.deepEqual(oneBack.doc.objects,done)
 const twoBack=await h.send('undo')
 assert.deepEqual(twoBack.doc.objects,original)
})

test('DH-02 save, observation, export, view and rejected edits preserve version and history while redo and new content follow snapshots',async t=>{
 const h=fixture(t)
 await h.send('snapshot')
 h.end(1)
 const content=frame=>({
  revision:frame.state.revision,
  documentVersion:frame.doc.version,
  canUndo:frame.state.canUndo,
  canRedo:frame.state.canRedo,
  objects:frame.doc.objects,
 })
 const current=async()=>structuredClone(content(await h.send('snapshot')))
 const unchanged=async(expected,label)=>{
  const frame=await h.send('snapshot')
  assert.deepEqual(content(frame),expected,label+' must leave content version, objects and history state unchanged')
 }
 const initial=await current()
 assert.equal(initial.revision,0)
 assert.equal(initial.canUndo,false)
 assert.equal(initial.canRedo,false)
 assert.deepEqual(initial.objects,[])
 const earlyUndo=await h.send('undo')
 assert.deepEqual(content(earlyUndo),initial)
 await unchanged(initial,'undo at start')
 await h.send('commit',{source:'pen',objects:[solid('A',10)]})
 await h.send('commit',{source:'pen',objects:[solid('A',10),solid('B',30)]})
 await h.send('commit',{source:'pen',objects:[solid('A',10),solid('B',30),solid('C',50)]})
 const abc=structuredClone((await h.send('snapshot')).doc.objects)
 const undone=await h.send('undo')
 const baseline=structuredClone(content(undone))
 assert.deepEqual(baseline.objects.map(o=>o.id),['A','B'])
 assert.equal(baseline.canUndo,true)
 assert.equal(baseline.canRedo,true)
 const saved=await h.send('save')
 assert.deepEqual(content(saved),baseline)
 assert.deepEqual(fromSVG([...h.files.values()][0].text).objects.map(o=>o.id),['A','B'])
 await unchanged(baseline,'save')
 h.start(2)
 const read=await h.run('read')
 assert.equal(read.success,true)
 assert.equal(read.version,baseline.revision)
 await unchanged(baseline,'read observation')
 const exported=await h.run('export',{format:'svg'})
 assert.equal(exported.success,true)
 assert.equal(exported.format,'svg')
 assert.equal(exported.generated,true)
 assert.equal(exported.downloadStarted,false)
 await unchanged(baseline,'export')
 assert.equal((await h.run('view',{dx:12,dy:-8})).success,true)
 await unchanged(baseline,'view')
 const bad=await h.run('draw',{objects:[{type:'bad'}]})
 assert.equal(bad.error.code,'INVALID_OBJECT')
 await unchanged(baseline,'invalid draw')
 const noop=await h.run('update',{id:'B',changes:{x:30}})
 assert.equal(noop.success,true)
 assert.deepEqual(noop.changedIds,[])
 await unchanged(baseline,'same-value update')
 h.end(2)
 await unchanged(baseline,'turn end')
 const redone=await h.send('redo')
 assert.deepEqual(redone.doc.objects,abc)
 assert.equal(redone.state.revision,baseline.revision+1)
 assert.equal(redone.doc.version,redone.state.revision)
 assert.equal(redone.state.canUndo,true)
 assert.equal(redone.state.canRedo,false)
 const boundary=await h.send('redo')
 assert.deepEqual(content(boundary),content(redone))
 await unchanged(content(redone),'redo at end')
 const back=await h.send('undo')
 assert.deepEqual(back.doc.objects,baseline.objects)
 assert.equal(back.state.revision,redone.state.revision+1)
 assert.equal(back.state.canUndo,baseline.canUndo)
 assert.equal(back.state.canRedo,baseline.canRedo)
 const branched=await h.send('commit',{source:'pen',objects:[...back.doc.objects,solid('D',70)]})
 assert.deepEqual(branched.doc.objects.map(o=>o.id),['A','B','D'])
 assert.equal(branched.state.revision,back.state.revision+1)
 assert.equal(branched.state.canUndo,true)
 assert.equal(branched.state.canRedo,false)
 const afterBranch=await h.send('redo')
 assert.deepEqual(content(afterBranch),content(branched))
 const removeD=await h.send('undo')
 assert.deepEqual(removeD.doc.objects.map(o=>o.id),['A','B'])
 assert.deepEqual(removeD.doc.objects,baseline.objects)
 assert.equal(removeD.state.revision,branched.state.revision+1)
 assert.equal(removeD.state.canRedo,true)
 const redoD=await h.send('redo')
 assert.deepEqual(redoD.doc.objects.map(o=>o.id),['A','B','D'])
 assert.equal(redoD.state.revision,removeD.state.revision+1)
 assert.equal(redoD.state.canRedo,false)
})

test('DH-05 two windows share undo and redo and reconnect keeps the current history',async t=>{
 const h=fixture(t)
 await h.draw()
 h.end(1)
 const seen=[]
 const request=h.host.request.bind(h.host),watch=h.host.watch.bind(h.host)
 h.host.request=a=>{seen.push({kind:'request',clientId:a.clientId,action:a.action});return request(a)}
 h.host.watch=(a,signal)=>{seen.push({kind:'watch',clientId:a.clientId});return watch(a,signal)}
 const {open}=windows(t,h.host)
 const a=open('win-a')
 const b=open('win-b')
 await until(()=>a.client.s.generation&&b.client.s.generation,'initial snapshots')
 const original=structuredClone(a.client.doc.objects)
 assert.equal(original.length,1)
 assert.deepEqual(b.client.doc.objects,original)
 await a.client.undo()
 await until(()=>a.client.s.canRedo&&b.client.s.canRedo&&b.client.doc.objects.length===0,'shared undo')
 assert.equal((await h.send('snapshot')).doc.objects.length,0)
 assert.equal(a.client.s.canUndo,false)
 assert.equal(b.client.s.canUndo,false)
 await b.client.redo()
 await until(()=>a.client.doc.objects.length===1&&a.client.s.canRedo===false&&b.client.s.canRedo===false,'shared redo')
 assert.deepEqual(a.client.doc.objects,original)
 assert.deepEqual(b.client.doc.objects,original)
 assert.equal(a.client.s.revision,b.client.s.revision)
 a.close()
 const reconnected=open('win-a')
 await until(()=>reconnected.client.s.generation,'reconnected snapshot')
 assert.deepEqual(reconnected.client.doc.objects,original)
 assert.equal(reconnected.client.s.canUndo,true)
 assert.equal(reconnected.client.s.canRedo,false)
 await reconnected.client.undo()
 await until(()=>b.client.doc.objects.length===0&&reconnected.client.s.canRedo,'undo after reconnect')
 assert.equal((await h.send('snapshot')).state.canRedo,true)
 assert.deepEqual(seen.filter(x=>x.kind==='watch').map(x=>x.clientId),['win-a','win-b','win-a'])
 const requests=seen.filter(x=>x.kind==='request'&&x.action!=='snapshot')
 assert.ok(requests.length>=4)
 assert.ok(requests.every(x=>['win-a','win-b'].includes(x.clientId)),'requests keep the passed window identity')
 assert.equal(requests.filter(x=>x.clientId==='win-a'&&x.action==='undo').length,2)
})

test('switching sessions keeps each work and its history separate',async t=>{
 const h=fixture(t)
 await h.draw()
 h.end(1)
 const aBefore=await h.send('snapshot')
 assert.equal(aBefore.doc.objects.length,1)
 assert.equal(aBefore.state.canUndo,true)
 const bBefore=await h.send('snapshot',{sid:'B'})
 assert.equal(bBefore.doc.objects.length,0)
 assert.equal(bBefore.state.canUndo,false)
 const bFrame=await h.host.request({action:'commit',sid:'B',clientId:'win-b',id:'b-edit',generation:bBefore.state.generation,revision:bBefore.state.revision,objects:[{id:'b-only',type:'circle',x:40,y:40,r:8,fill:'#000000',stroke:'none',strokeWidth:0}]})
 assert.equal(bFrame.state.revision,1)
 const aAfter=await h.send('snapshot')
 assert.equal(aAfter.state.revision,aBefore.state.revision)
 assert.equal(aAfter.state.canUndo,true)
 assert.equal(aAfter.state.canRedo,false)
 assert.deepEqual(aAfter.doc.objects,aBefore.doc.objects)
 assert.deepEqual((await h.send('snapshot',{sid:'B'})).doc.objects.map(o=>o.id),['b-only'])
 const undone=await h.send('undo')
 assert.deepEqual(undone.doc.objects,[])
 assert.equal(undone.state.canRedo,true)
 assert.deepEqual((await h.send('snapshot',{sid:'B'})).doc.objects.map(o=>o.id),['b-only'])
})

test('same-turn AI edits merge into one step, a hand stroke is separate, and dialogue and buttons move one step at a time',async t=>{
 const h=fixture(t)
 await h.send('snapshot')
 h.end(1)
 await h.send('commit',{source:'pen',objects:[solid('H',30)]})
 const afterHand=structuredClone((await h.send('snapshot')).doc.objects)
 h.start(2)
 const drawn=await h.run('draw',{objects:[{type:'circle',x:50,y:50,r:8},{type:'circle',x:70,y:70,r:8}]})
 assert.equal(drawn.success,true)
 assert.equal(drawn.changedIds.length,2)
 assert.equal((await h.run('update',{id:drawn.changedIds[0],changes:{fill:'#dc2626'}})).success,true)
 assert.equal((await h.send('snapshot')).state.aiWriteLock,true)
 h.end(2)
 const afterFirstTurn=structuredClone((await h.send('snapshot')).doc.objects)
 assert.equal(afterFirstTurn.length,3)
 assert.equal(afterFirstTurn.find(o=>o.id===drawn.changedIds[0]).fill,'#dc2626')
 await h.send('commit',{source:'pen',objects:[...afterFirstTurn,solid('H2',90)]})
 const afterSecondHand=structuredClone((await h.send('snapshot')).doc.objects)
 assert.equal(afterSecondHand.length,4)
 h.start(3)
 const third=await h.run('draw',{objects:[{type:'rect',x:100,y:100,width:20,height:20}]})
 assert.equal(third.success,true)
 h.end(3)
 const final=structuredClone((await h.send('snapshot')).doc.objects)
 assert.equal(final.length,5)
 h.start(4)
 for(const expected of [afterSecondHand,afterFirstTurn,afterHand,[]]){
  assert.equal((await h.run('undo')).success,true)
  assert.deepEqual((await h.send('snapshot')).doc.objects,expected)
 }
 const empty=await h.send('snapshot')
 assert.equal(empty.state.canUndo,false)
 const extra=await h.run('undo')
 assert.ok(extra.error)
 const afterExtra=await h.send('snapshot')
 assert.equal(afterExtra.state.revision,empty.state.revision)
 assert.deepEqual(afterExtra.doc.objects,[])
 assert.equal(afterExtra.state.canRedo,true)
 h.end(4)
 let frame=await h.send('redo')
 assert.deepEqual(frame.doc.objects,afterHand)
 frame=await h.send('redo')
 assert.deepEqual(frame.doc.objects,afterFirstTurn)
 h.start(5)
 for(const expected of [afterSecondHand,final]){
  assert.equal((await h.run('redo')).success,true)
  assert.deepEqual((await h.send('snapshot')).doc.objects,expected)
 }
 h.end(5)
 frame=await h.send('snapshot')
 assert.equal(frame.state.canRedo,false)
 assert.equal(frame.state.canUndo,true)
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
 const ctx={workspaceFiles:{scopeOf:async sessionId=>({sessionId,roots:[{host:{kind:'local'},rootDir:'/test'}]})},fs:{
  resolve:p=>p,contains:()=>true,readBytes:async()=>Buffer.from(text),
  stat:async()=>version?{version,size:Buffer.byteLength(text),type:'file'}:undefined,
  writeText:async(file,svg,expected)=>{
   assert.deepEqual(Object.keys(expected).sort(),version?['kind','version']:['kind'])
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
