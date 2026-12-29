import test from 'node:test'
import assert from 'node:assert/strict'
import {createDrawingModel} from './state.mjs'

const circle={type:'circle',x:10,y:11,r:8}
function setup(){
  globalThis.location={pathname:'/turn-test'}
  globalThis.confirm=()=>true
  globalThis.fetch=async(_,options)=>({ok:true,json:async()=>({})})
  return createDrawingModel('turn-test',{schedule:()=>1,cancel:()=>{}})
}
const draw=(m,turnId)=>m.run({turnId,turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
const pen=(m,id)=>m.commit({...m.doc,objects:[...m.doc.objects,{...circle,id,stroke:'#222222',fill:'none',strokeWidth:4}]},'pen')

test('观察期间允许手绘，手绘门闩只等待 AI 写入，手绘后同轮重试且撤销按手绘和 AI 分步',async()=>{
 const m=setup();m.beginHand()
 const pending=draw(m,'observe-turn')
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(m.doc.objects.length,0)
 assert.equal(m.s.aiWriteLock,false)
 pen(m,'hand')
 m.endHand()
 const result=await pending
 assert.equal(result.code,'CANVAS_CHANGED')
 assert.deepEqual(m.doc.objects.map(o=>o.id),['hand'])
 assert.equal(m.s.canUndo,true)
 assert.equal(m.s.canRedo,false)
 const retried=await draw(m,'observe-turn')
 assert.equal(retried.success,true)
 const final=structuredClone(m.doc.objects)
 assert.deepEqual(final.map(o=>o.id),['hand',retried.changedIds[0]])
 assert.equal(m.s.aiWriteLock,true)
 assert.throws(()=>pen(m,'blocked'),/AI 正在绘画/)
 m.syncTurn({id:'observe-turn',active:false})
 assert.equal(m.s.aiWriteLock,false)
 m.undo();assert.deepEqual(m.doc.objects.map(o=>o.id),['hand'])
 m.undo();assert.equal(m.doc.objects.length,0)
 m.redo();assert.deepEqual(m.doc.objects.map(o=>o.id),['hand'])
 m.redo();assert.deepEqual(m.doc.objects,final)
})

test('等待手绘后重新核对版本，过期写入无副作用',async()=>{
  const m=setup(),snapshot=m.snapshot();m.beginHand()
  const pending=m.run({turnId:'stale-turn',turn:snapshot,args:{action:'draw',objects:[circle]}})
  pen(m,'manual')
  m.endHand()
  const result=await pending
  assert.equal(result.code,'CANVAS_CHANGED')
  assert.equal(m.doc.objects.length,1)
  assert.equal(m.s.aiWriteLock,false)
})

test('同一轮 AI 修改合并为一步，轮结束后解锁',async()=>{
  const m=setup(),turnId='one-turn'
  const first=await draw(m,turnId)
  assert.equal(first.success,true);assert.equal(m.s.aiWriteLock,true)
  const second=await m.run({turnId,turn:m.snapshot(),args:{action:'draw',objects:[{...circle,x:40}]}})
  assert.equal(second.success,true);assert.equal(m.doc.objects.length,2)
  assert.equal(m.s.canUndo,true)
  assert.throws(()=>pen(m,'blocked'),/AI 正在绘画/)
  m.syncTurn({id:turnId,active:false})
  assert.equal(m.s.aiWriteLock,false)
  m.undo();assert.equal(m.doc.objects.length,0)
})

test('当前绘画轮可以保存自己的修改，其他轮次仍不能越过编辑权',async()=>{
  const m=setup()
  await draw(m,'saving-turn')
  assert.equal(m.s.aiWriteLock,true)

  const saved=await m.run({turnId:'saving-turn',turn:m.snapshot(),args:{action:'save',path:'drawings/saving-turn.svg'}})
  assert.equal(saved.success,true)
  assert.equal(m.s.path,'drawings/saving-turn.svg')
  assert.equal(m.s.aiWriteLock,true)

  const blocked=await m.run({turnId:'other-turn',turn:m.snapshot(),args:{action:'save',path:'drawings/other.svg'}})
  assert.match(blocked.error,/AI 正在绘画/)
  assert.equal(m.s.path,'drawings/saving-turn.svg')
  assert.equal(m.s.aiWriteLock,true)

  m.syncTurn({id:'saving-turn',active:false})
  assert.equal(m.s.aiWriteLock,false)
  await m.save()
  assert.equal(m.s.path,'drawings/saving-turn.svg')
})

test('不同轮次分步，手绘按时间顺序插入历史',async()=>{
  const m=setup();pen(m,'hand-before')
  await draw(m,'turn-a')
  m.syncTurn({id:'turn-a',active:false})
  await m.run({turnId:'turn-b',turn:m.snapshot(),args:{action:'draw',objects:[{...circle,x:60}]}})
  m.syncTurn({id:'turn-b',active:false})
  assert.equal(m.doc.objects.length,3)
  m.undo();assert.equal(m.doc.objects.length,2)
  m.undo();assert.equal(m.doc.objects.length,1)
  m.redo();assert.equal(m.doc.objects.length,2)
  m.redo();assert.equal(m.doc.objects.length,3)
})

test('停止立即解锁，保留已完成修改并拒绝迟到提交',async()=>{
  const m=setup(),turnId='stop-turn'
  await draw(m,turnId)
  assert.equal(m.stopTurn(turnId),true)
  assert.equal(m.s.aiWriteLock,false)
  const late=await m.run({turnId,turn:m.snapshot(),args:{action:'draw',objects:[{...circle,x:90}]}})
  assert.equal(late.code,'TURN_STOPPED')
  pen(m,'after-stop')
  assert.equal(m.doc.objects.length,2)
})

test('收起视图不停止正在进行的轮次',async()=>{
  const m=setup(),turnId='view-turn'
  await draw(m,turnId)
  m.visibility(false)
  const result=await m.run({turnId,turn:m.snapshot(),args:{action:'draw',objects:[{...circle,x:80}]}})
  assert.equal(result.success,true)
  assert.equal(m.doc.objects.length,2)
  assert.equal(m.s.aiWriteLock,true)
  assert.equal(m.s.visible,false)
})

test('宿主确认失效时在提交前停止，不取得编辑权',async()=>{
  const m=setup(),before=m.doc
  let confirmed=0
  const result=await m.run({turnId:'expired-turn',turn:m.snapshot(),args:{action:'draw',objects:[circle]}},()=>true,async()=>{
    confirmed++
    throw Object.assign(Error('宿主任务已结束'),{code:'UNKNOWN_RESULT'})
  })
  assert.equal(confirmed,1)
  assert.equal(result.code,'UNKNOWN_RESULT')
  assert.equal(m.doc,before)
  assert.equal(m.s.aiWriteLock,false)
})

test('宿主确认期间开始的手绘会再次等待并重新核对',async()=>{
  const m=setup()
  let confirmed=0
  const result=await m.run({turnId:'during-confirm',turn:m.snapshot(),args:{action:'draw',objects:[circle]}},()=>true,async()=>{
    confirmed++
    if(confirmed===1){
      m.beginHand()
      setImmediate(()=>{pen(m,'late-hand');m.endHand()})
    }
  })
  assert.equal(confirmed,2)
  assert.equal(result.code,'CANVAS_CHANGED')
  assert.deepEqual(m.doc.objects.map(o=>o.id),['late-hand'])
  assert.equal(m.s.aiWriteLock,false)
})

test('旧轮次的迟到结束或停止不能释放新轮次的编辑权',async()=>{
  const m=setup()
  await draw(m,'turn-a')
  m.syncTurn({id:'turn-a',active:false})
  await draw(m,'turn-b')
  assert.equal(m.s.aiWriteLock,true)
  m.syncTurn({id:'turn-a',stopped:true})
  assert.equal(m.s.aiWriteLock,true)
  assert.equal(m.stopTurn('turn-a',{notify:false}),true)
  assert.equal(m.s.aiWriteLock,true)
  assert.throws(()=>pen(m,'blocked'),/AI 正在绘画/)
  m.syncTurn({id:'turn-b',active:false})
  assert.equal(m.s.aiWriteLock,false)
})

test('未收到旧轮结束就进入新轮次时结束旧轮并释放编辑权',async()=>{
  const m=setup()
  await draw(m,'turn-a')
  assert.equal(m.s.aiWriteLock,true)
  m.syncTurn({id:'turn-b',active:true})
  assert.equal(m.s.aiWriteLock,false)
  m.syncTurn({id:'turn-a',active:true})
  assert.equal(m.s.aiWriteLock,false,'an old turn cannot reopen after it was superseded')
  await draw(m,'turn-b')
  assert.equal(m.s.aiWriteLock,true)
  m.syncTurn({id:'turn-c',active:true})
  assert.equal(m.s.aiWriteLock,false)
  assert.equal(m.stopTurn(undefined,{notify:false}),true)
  const stopped=await m.run({turnId:'turn-c',turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
  assert.equal(stopped.code,'TURN_STOPPED','stop chooses the current turn, not a superseded one')
})
