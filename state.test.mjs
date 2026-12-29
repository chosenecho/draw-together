import test from 'node:test'
import assert from 'node:assert/strict'
import {createDrawingModel} from './state.mjs'
import {toSVG,fromSVG} from './model.mjs'

const flush=()=>new Promise(resolve=>setImmediate(resolve))
const circle={type:'circle',x:10,y:11,r:8}
const text={type:'text',x:30,y:40,text:'初稿',fontSize:28,stroke:'none',fill:'#222',strokeWidth:0}

function setup(){
  const files=new Map(),calls=[],timers=new Map()
  let version=0,timerId=0,now=1_000_000,failSave=false,fetchGate=null
  globalThis.location={pathname:'/test'}
  globalThis.confirm=()=>true
  function gateNext(action){
    let started,release
    const startedPromise=new Promise(resolve=>{started=resolve})
    const released=new Promise(resolve=>{release=resolve})
    fetchGate={action,started,released}
    return {started:startedPromise,release:()=>release()}
  }
  globalThis.fetch=async(_,options)=>{
    const req=JSON.parse(options.body)
    calls.push(req)
    const reply=data=>({ok:true,json:async()=>data})
    if(req.action==='view')return reply({})
    if(req.action==='load'){
      if(fetchGate?.action==='load'){const gate=fetchGate;fetchGate=null;gate.started();await gate.released}
      const file=files.get(req.path)
      return reply({document:fromSVG(file.svg),version:file.version})
    }
    assert.equal(req.action,'save')
    if(fetchGate?.action==='save'){const gate=fetchGate;fetchGate=null;gate.started();await gate.released}
    if(failSave)return reply({error:typeof failSave==='string'?failSave:'磁盘已满'})
    const file=files.get(req.path)
    if((file?.version??'')!==req.version)return reply({error:'版本冲突'})
    files.set(req.path,{svg:toSVG(req.document),version:String(++version)})
    return reply({version:String(version)})
  }
  const options={
    schedule:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id},
    cancel:id=>timers.delete(id),
    clock:()=>now,
  }
  const records=new Map()
  function make(sid){
    const model=createDrawingModel(sid,{...options,savedState:records.get(sid)})
    model.sub(()=>records.set(sid,structuredClone(model.dump())))
    return model
  }
  const m=make('a')
  async function fireTimers(){
    for(const [id,timer] of [...timers])if(timers.delete(id))timer.fn()
    await flush()
  }
  return {m,make,files,calls,timers,gateNext,fireTimers,failSave:value=>{failSave=value},setNow:value=>{now=value}}
}
const add=async(m,objects=[circle])=>m.run({turn:m.snapshot(),args:{action:'draw',objects}})
const pen=(m,object)=>m.commit({...m.doc,objects:[...m.doc.objects,object]},'pen')

test('已有 SVG 可以打开、编辑、保存并再次导出',async()=>{
  const {m,make,files}=setup(),name=m.s.displayName
  assert.match(name,/^我的画作-[0-9]{8}-[a-f0-9]{6}\.svg$/)
  const result=await add(m,[circle,text])
  assert.equal(result.success,true)
  const svg=toSVG(m.doc),parsed=fromSVG(svg)
  assert.deepEqual(parsed.objects.map(o=>[o.id,o.type,o.text]),m.doc.objects.map(o=>[o.id,o.type,o.text]))
  await m.save()
  assert.equal(m.s.path,'drawings/'+name)
  assert.equal(m.s.dirty,false)
  const opened=make('b')
  await opened.open(m.s.path)
  assert.equal(opened.doc.objects.length,2)
  assert.equal(opened.s.canUndo,false)
  await opened.save('副本')
  assert.equal(opened.s.path,'drawings/副本.svg')
  assert.ok(files.has('drawings/'+name))
  files.get(opened.s.path).version='external'
  await add(opened)
  await assert.rejects(opened.save(),error=>error.code==='SAVE_CONFLICT'&&/冲突/.test(error.message))
  assert.equal(opened.s.dirty,true)
  assert.equal(opened.s.saveConflict,true)
  assert.equal(opened.s.status,'保存冲突')
  await opened.save('冲突副本')
  assert.equal(opened.s.saveConflict,false)
  files.get(opened.s.path).version='external-again'
  await add(opened)
  await assert.rejects(opened.save(),error=>error.code==='SAVE_CONFLICT')
  assert.equal(opened.s.saveConflict,true)
  await opened.newDocument()
  assert.equal(opened.s.saveConflict,false)
})

test('新建可取消，确认后旧版本和历史失效，草稿隔离',async()=>{
  const {m,make}=setup()
  await add(m)
  assert.equal(m.s.canUndo,true)
  assert.equal(m.s.canRedo,false)
  m.undo()
  assert.deepEqual(m.doc.objects,[])
  assert.equal(m.s.canRedo,true)
  m.redo()
  assert.equal(m.doc.objects.length,1)
  assert.equal(m.s.canRedo,false)
  const before=m.doc,turn=m.snapshot()
  assert.equal(make('a').doc.objects.length,1)
  assert.equal(make('b').doc.objects.length,0)
  globalThis.confirm=()=>false
  assert.equal(await m.newDocument(),false)
  assert.equal(m.doc,before)
  globalThis.confirm=()=>true
  assert.equal(await m.newDocument(),true)
  assert.equal(m.s.dirty,false)
  assert.equal(m.s.canUndo,false)
  assert.equal(m.s.canRedo,false)
  assert.notEqual(m.s.generation,turn.generation)
  assert.equal((await m.run({turn,args:{action:'draw',objects:[circle]}})).code,'CANVAS_CHANGED')
  assert.equal(m.doc.objects.length,0)
  m.undo();m.redo()
  assert.equal(m.doc.objects.length,0)
})

test('AI 新建在干净画布轮换文档，在有未保存修改时无副作用地拒绝',async()=>{
  const {m,calls}=setup()
  const before=m.snapshot()
  const created=await m.run({turn:before,args:{action:'new'}})
  assert.equal(created.success,true)
  assert.equal(created.path,'')
  assert.equal(created.displayName,m.s.displayName)
  assert.notEqual(created.snapshot.generation,before.generation)
  assert.equal(m.doc.objects.length,0)
  assert.equal(m.s.canUndo,false)

  await add(m)
  const beforeReject={doc:m.doc,snapshot:m.snapshot(),status:m.s.status,aiStatus:m.s.aiStatus,aiNotice:m.s.aiNotice,calls:calls.length}
  const rejected=await m.run({turn:beforeReject.snapshot,args:{action:'new'}})
  assert.equal(rejected.code,'UNSAVED_CHANGES')
  assert.equal(m.doc,beforeReject.doc)
  assert.deepEqual(m.snapshot(),beforeReject.snapshot)
  assert.equal(m.s.status,beforeReject.status)
  assert.equal(m.s.aiStatus,beforeReject.aiStatus)
  assert.equal(m.s.aiNotice,beforeReject.aiNotice)
  assert.equal(calls.length,beforeReject.calls)
})

test('分组替换保留图层顺序，内部 ID 编辑和文字修改不需要选择状态',async()=>{
  const {m,make}=setup(),{changedIds:[id]}=await add(m)
  const replaced=await m.run({turn:m.snapshot(),args:{action:'replace',id,objects:[{...circle,tx:3},{...circle,ty:-5}]}})
  const [first,second]=m.doc.objects,ids=[first.id,second.id]
  assert.ok(first.groupId&&first.groupId===second.groupId)
  assert.deepEqual(replaced.changedIds,ids)
  assert.equal('selected' in m.s,false)
  const revision=m.s.revision
  assert.equal(m.updateObject(first.id,{fill:'#dc2626'},revision),true)
  assert.equal(m.doc.objects[0].fill,'#dc2626')
  assert.equal(m.doc.objects[1].fill,'none')
  m.undo()
  assert.equal(m.doc.objects[0].fill,'none')
  m.redo()
  await m.save()
  const opened=make('b')
  await opened.open(m.s.path)
  assert.deepEqual(opened.doc.objects.map(o=>o.id),ids)
  assert.equal(opened.doc.objects[0].groupId,first.groupId)
  assert.equal(opened.doc.objects[0].fill,'#dc2626')
  assert.equal(opened.s.canUndo,false)
})

test('双击文字只接受当前内部 ID，过期修改和未知属性无副作用',async()=>{
  const {m}=setup(),{changedIds:[id]}=await add(m,[text])
  const before=m.doc,revision=m.s.revision
  assert.equal(m.editText(id,'修改后',revision),true)
  assert.equal(m.doc.objects[0].text,'修改后')
  assert.equal(m.s.revision,revision+1)
  assert.throws(()=>m.editText(id,'过期',revision),/重新读取/)
  assert.throws(()=>m.updateObject(id,{unknown:true}),/不支持属性/)
  assert.throws(()=>m.updateObject('missing',{text:'x'}),/找不到目标图形/)
  assert.equal(m.doc.objects[0].text,'修改后')
  assert.equal(before.objects[0].text,'初稿')
})

test('最近作品按当前格式恢复，缩略图按字节和数量限制',async()=>{
  const {m,make}=setup()
  await m.save('a.svg')
  await m.save('目录/另一幅.svg')
  const restored=make('a')
  assert.equal(restored.s.recent[0].name,'另一幅.svg')
  assert.match(restored.s.recent[1].thumbnail,/^<svg/)
  for(let i=0;i<13;i++)await restored.save(i+'.svg')
  assert.equal(restored.s.recent.length,12)
  await restored.run({turn:restored.snapshot(),args:{action:'draw',objects:[{type:'text',x:1,y:1,text:'字'.repeat(9999)}]}})
  await restored.save()
  assert.equal(restored.s.recent[0].thumbnail,'')
})

test('会话切换时拒绝迟到的打开和写入，反馈实际状态',async()=>{
  const {m,make,gateNext}=setup()
  await m.save('a.svg')
  const opened=make('b')
  let active=true
  const gate=gateNext('load')
  const pending=opened.run({turn:opened.snapshot(),args:{action:'open',path:m.s.path}},()=>active)
  await gate.started
  assert.equal(opened.s.aiStatus,'busy')
  assert.equal(opened.s.aiWriteLock,true)
  active=false
  gate.release()
  const late=await pending
  assert.match(late.error,/更改|重新打开|取消/)
  assert.equal(opened.s.path,'')
  assert.equal(opened.s.aiStatus,'error')
  assert.equal(opened.s.aiWriteLock,false)
  assert.ok((await opened.run({turn:opened.snapshot(),args:{action:'draw',objects:[circle]}},()=>false)).error)
  assert.equal(opened.doc.objects.length,0)
})

test('保存中继续编辑不丢失本地修改，保存预览保持提交时的快照',async()=>{
  const {m,calls,gateNext,fireTimers}=setup()
  await add(m)
  const gate=gateNext('save')
  const pending=m.save()
  await gate.started
  assert.equal(m.s.busy,true)
  const sent=calls.filter(c=>c.action==='save').at(-1)
  assert.equal(sent.document.objects.length,1)
  await add(m)
  gate.release()
  await pending
  assert.equal(m.s.busy,false)
  assert.equal(m.s.dirty,true)
  assert.equal(m.s.status,'有新修改未保存')
  assert.equal(fromSVG(m.s.recent[0].thumbnail).objects.length,1)
  assert.equal(m.doc.objects.length,2)
  await fireTimers()
  assert.equal(calls.filter(c=>c.action==='save').length,2)
  assert.deepEqual(calls.filter(c=>c.action==='save').at(-1).document.objects,JSON.parse(JSON.stringify(m.doc.objects)))
  assert.equal(m.s.dirty,false)
})

test('批量 AI 绘画原子提交且旧画布快照不能覆盖手动修改',async()=>{
  const {m,calls}=setup(),turn=m.snapshot(),before=m.doc
  assert.match((await add(m,[circle,{...circle,r:-1}])).error,/第 2 个/)
  assert.equal(m.doc,before)
  const result=await add(m,[circle,{...circle,x:40}])
  assert.equal(result.success,true)
  const {changedIds:ids}=result
  const stale=m.snapshot()
  m.updateObject(ids[0],{tx:40,ty:10})
  const star={id:'user-star',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  pen(m,star)
  const fresh=m.snapshot(),revision=m.s.revision,canUndo=m.s.canUndo,fetched=calls.length
  for(const args of [
    {action:'draw',objects:[{...circle,x:500}]},
    {action:'update',id:ids[0],changes:{r:99}},
    {action:'remove',id:ids[0]},
    {action:'duplicate',id:ids[0]},
    {action:'reorder',id:ids[0],to:0},
    {action:'replace',ids:[ids[0]],objects:[circle]},
    {action:'undo'},
    {action:'redo'},
    {action:'save',path:'drawings/stale.svg'},
    {action:'close'},
    {action:'open',path:'drawings/stale.svg'},
  ]){
    const result=await m.run({turn:stale,args})
    assert.equal(result.code,'CANVAS_CHANGED',args.action+' 应被拒绝')
    assert.equal(m.doc.objects.length,3)
    assert.equal(m.s.revision,revision)
    assert.equal(m.s.canUndo,canUndo)
  }
  assert.equal(calls.length,fetched)
  const updated=await m.run({turn:fresh,args:{action:'update',id:ids[0],changes:{fill:'#dc2626'}}})
  assert.equal(updated.success,true)
  assert.equal(m.doc.objects[0].fill,'#dc2626')
  assert.deepEqual([m.doc.objects[0].tx,m.doc.objects[0].ty],[40,10])
  assert.equal(m.doc.objects[1].fill,'none')
  assert.equal(m.doc.objects[2].id,'user-star')
  assert.equal(m.undo(),true)
  assert.equal(m.doc.objects[0].fill,'none')
  assert.equal(m.doc.objects.length,3)
})

test('AI 打开作品期间其他写入被拒绝，内部切换完成后归还编辑权',async()=>{
  const {m,gateNext}=setup()
  await add(m)
  await m.save('drawings/source.svg')
  const path=m.s.path,gate=gateNext('load')
  const pending=m.run({turnId:'open-turn',turn:m.snapshot(),args:{action:'open',path}})
  await gate.started
  assert.equal(m.s.aiStatus,'busy')
  assert.equal(m.s.aiWriteLock,true)
  assert.throws(()=>m.commit({...m.doc,objects:[...m.doc.objects,{...circle,id:'manual'}]}),/AI 正在绘画/)
  await assert.rejects(m.save(),/AI 正在绘画/)
  assert.equal((await add(m)).error,'画布正在处理另一项操作')
  assert.equal(await m.newDocument(),false)
  gate.release()
  const result=await pending
  assert.equal(result.success,true)
  assert.equal(m.s.path,path)
  assert.equal(m.s.aiWriteLock,false)
  assert.equal(m.s.aiStatus,'done')
})

test('收起和重新打开画布不改变作品或使下一轮快照失效',async()=>{
  const {m,calls}=setup()
  m.visibility(true)
  const turn=m.snapshot()
  m.visibility(false)
  m.visibility(true)
  assert.deepEqual(m.snapshot(),turn)
  const drawn=await m.run({turn,args:{action:'draw',objects:[circle]}})
  assert.equal(drawn.success,true)
  assert.equal(m.doc.objects.length,1)
  assert.deepEqual(calls.filter(c=>c.action==='view').slice(-3).map(c=>c.visible),[true,false,true])
})

test('对象编辑动作可用，非法编辑和空历史边界被拒绝且无副作用',async()=>{
  const {m}=setup(),turn=()=>m.snapshot()
  const drawn=await m.run({turn:turn(),args:{action:'draw',objects:[{...circle,x:20},{...circle,x:60,r:12}]}})
  const [first,second]=drawn.changedIds
  assert.match((await m.run({turn:turn(),args:{action:'redo'}})).error,/没有可撤销/)
  const duplicate=await m.run({turn:turn(),args:{action:'duplicate',id:first}})
  const copy=duplicate.changedIds[0]
  assert.equal(m.doc.objects.length,3)
  assert.equal((await m.run({turn:turn(),args:{action:'reorder',id:copy,to:0}})).success,true)
  const before=m.doc,revision=m.s.revision
  for(const [args,pattern] of [
    [{action:'reorder',id:first,to:-1},/图层位置无效/],
    [{action:'reorder',id:first,to:3},/图层位置无效/],
    [{action:'reorder',id:'missing',to:0},/找不到目标图形/],
    [{action:'update',id:first,changes:{cx:3}},/不支持属性 cx/],
    [{action:'update',id:first,changes:{type:'rect'}},/不支持属性 type/],
    [{action:'update',id:first,changes:{id:'other'}},/不支持属性 id/],
    [{action:'replace',ids:[first,first],objects:[circle]},/替换目标缺失或重复/],
    [{action:'unknown',id:first},/未知绘画操作/],
  ]){
    assert.match((await m.run({turn:turn(),args})).error,pattern,JSON.stringify(args))
    assert.equal(m.doc,before)
    assert.equal(m.s.revision,revision)
    assert.equal(m.s.aiWriteLock,false)
  }
  assert.equal((await m.run({turn:turn(),args:{action:'update',id:copy,changes:{fill:'#dc2626',r:14}}})).success,true)
  assert.equal(m.doc.objects[0].r,14)
  assert.equal((await m.run({turn:turn(),args:{action:'remove',id:copy}})).success,true)
  assert.deepEqual(m.doc.objects.map(o=>o.id),[first,second])
  const missing=await m.run({args:{action:'draw',objects:[circle]}})
  assert.match(missing.error,/缺少画布状态/)
  assert.equal(m.s.aiWriteLock,false)
})

test('自动保存由显式定时器触发，失败时保留本地修改和原因',async()=>{
  const {m,timers,calls,files,fireTimers,failSave}=setup()
  await add(m)
  assert.equal(timers.size,1)
  assert.equal([...timers.values()][0].ms,700)
  await fireTimers()
  assert.equal(m.s.dirty,false)
  assert.equal(m.s.status,'已保存到工作区')
  assert.equal(calls.filter(c=>c.action==='save').length,1)
  pen(m,{id:'manual',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  failSave(true)
  await fireTimers()
  assert.equal(m.s.dirty,true)
  assert.match(m.s.status,/^自动保存失败：磁盘已满/)
  assert.equal(files.get(m.s.path).svg.includes('id="manual"'),false)
  assert.equal(m.doc.objects.length,2)
  failSave(false)
})

test('AI 观察期间完成的手绘仍按 700 毫秒自动保存',async()=>{
  const {m,timers,files,fireTimers}=setup()
  m.set({aiStatus:'busy',aiWriteLock:false})
  pen(m,{id:'during-observe',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  assert.equal(timers.size,1)
  assert.equal([...timers.values()][0].ms,700)
  await fireTimers()
  assert.equal(m.s.dirty,false)
  assert.ok(files.get(m.s.path).svg.includes('id="during-observe"'))
})

test('另存路径已被占用时保留本地修改并给出保存冲突',async()=>{
  const {m,failSave}=setup()
  await add(m)
  failSave('文件已存在，未覆盖')
  await assert.rejects(m.save('已有作品.svg'),error=>error.code==='SAVE_CONFLICT')
  assert.equal(m.s.dirty,true)
  assert.equal(m.s.saveConflict,true)
  assert.equal(m.s.status,'保存冲突')
})

test('恢复的本地草稿不自动覆盖文件，手动保存后恢复自动保存',async()=>{
  const {m:original,make,timers,calls,files,fireTimers}=setup()
  pen(original,{id:'draft',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  const restored=make('a')
  timers.clear()
  assert.equal(restored.s.dirty,true)
  assert.match(restored.s.status,/已恢复本地草稿/)
  assert.equal(restored.doc.objects[0].id,'draft')
  const savedBefore=calls.filter(c=>c.action==='save').length
  await add(restored)
  assert.equal(timers.size,0)
  assert.equal(calls.filter(c=>c.action==='save').length,savedBefore)
  await restored.save()
  assert.equal(restored.s.dirty,false)
  assert.ok(files.get(restored.s.path).svg.includes('id="draft"'))
  pen(restored,{id:'after-manual',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  assert.equal(timers.size,1)
  await fireTimers()
  assert.equal(restored.s.dirty,false)
})

test('保存关闭重开后保留作品和手改，旧快照不能写入新会话',async()=>{
  const {m,make}=setup()
  const drawn=await add(m,[circle,{...circle,x:40}])
  const [first,second]=drawn.changedIds
  const stale=m.snapshot()
  m.updateObject(second,{tx:12,ty:-8},m.s.revision)
  pen(m,{id:'user-star',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'})
  await m.save('drawings/loop.svg')
  m.visibility(false)
  m.visibility(true)
  const opened=make('b')
  await opened.open('drawings/loop.svg')
  assert.deepEqual(opened.doc.objects.map(o=>o.id),[first,second,'user-star'])
  assert.deepEqual([opened.doc.objects[1].tx,opened.doc.objects[1].ty],[12,-8])
  assert.equal((await opened.run({turn:stale,args:{action:'remove',id:second}})).code,'CANVAS_CHANGED')
  const grass={type:'rect',x:0,y:704,width:1200,height:96,stroke:'none',fill:'#22c55e'}
  const appended=await opened.run({turn:opened.snapshot(),args:{action:'draw',objects:[grass]}})
  assert.equal(appended.success,true)
  assert.equal(opened.doc.objects.length,4)
  opened.undo()
  assert.equal(opened.doc.objects.length,3)
})

test('默认调度器在 700ms 自动保存，手动保存会取消待执行定时器',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const files=new Map(),calls=[]
  let version=0
  globalThis.location={pathname:'/default-adapter'}
  globalThis.confirm=()=>true
  globalThis.fetch=async(_,options)=>{
    const req=JSON.parse(options.body),file=files.get(req.path)
    calls.push(req)
    const reply=data=>({ok:true,json:async()=>data})
    if(req.action==='view')return reply({})
    assert.equal(req.action,'save')
    if((file?.version??'')!==req.version)return reply({error:'版本冲突'})
    files.set(req.path,{svg:toSVG(req.document),version:String(++version)})
    return reply({version:String(version)})
  }
  const m=createDrawingModel('default-adapter')
  await add(m)
  t.mock.timers.tick(699)
  await flush()
  assert.equal(files.size,0)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(files.size,1)
  assert.equal(m.s.dirty,false)
  pen(m,{id:'manual',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  await m.save()
  assert.equal(calls.filter(c=>c.action==='save').length,2)
  t.mock.timers.tick(700)
  await flush()
  assert.equal(calls.filter(c=>c.action==='save').length,2)
  t.mock.timers.reset()
})

test('文件路径变化不改变作品身份，打开和新建才轮换身份',async()=>{
  const {m,make,fireTimers}=setup()
  const initial=m.s.generation
  assert.equal(initial,m.snapshot().generation)
  pen(m,{id:'identity',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4})
  await fireTimers()
  assert.equal(m.s.path,'drawings/'+m.s.displayName)
  assert.equal(m.s.generation,initial)
  assert.equal(m.snapshot().generation,initial)

  await m.save('drawings/copy.svg')
  assert.equal(m.s.generation,initial)
  await m.newDocument()
  const created=m.s.generation
  assert.notEqual(created,initial)
  assert.equal(m.s.generation,m.snapshot().generation)

  const opened=make('opened')
  await opened.save('drawings/open.svg')
  const before=opened.s.generation
  await opened.open('drawings/open.svg')
  assert.notEqual(opened.s.generation,before)
  assert.equal(opened.s.generation,opened.snapshot().generation)
})

test('D-B 收起恢复草稿不写盘，不解除手动保存要求',async()=>{
  const {m,make,calls,fireTimers,timers}=setup()
  await add(m)
  timers.clear() // the previous page and its timers were destroyed
  const restored=make('a')
  restored.visibility(true)
  assert.match(restored.s.status,/恢复本地草稿/)
  const before=restored.snapshot()
  assert.equal((await restored.run({turnId:2,turn:before,args:{action:'close'}})).success,true)
  restored.visibility(true);restored.visibility(false)
  await add(restored);await fireTimers()
  assert.deepEqual(calls.filter(c=>c.action==='save'),[])
  assert.ok(restored.s.dirty)
  assert.equal(restored.snapshot().generation,before.generation)
})
test('重复同步结束轮次不能推迟手绘自动保存',async()=>{
  const {m,timers}=setup()
  m.syncTurn({id:1,active:false})
  await add(m)
  const ids=[...timers.keys()]
  assert.equal(ids.length,1)
  m.syncTurn({id:1,active:false})
  assert.deepEqual([...timers.keys()],ids)
})
for(const stale of [true,false])test('首次失败不能短暂持锁 '+(stale?'旧版本':'非法图形'),async()=>{
  const {m}=setup(),turn=m.snapshot(),locks=[]
  if(stale)await add(m)
  m.sub(()=>locks.push(m.s.aiWriteLock))
  const result=await m.run({turnId:5,turn,args:{action:'draw',objects:[stale?circle:{type:'bad'}]}})
  assert.equal(result.code,stale?'CANVAS_CHANGED':'INVALID_OBJECT')
  assert.ok(!locks.includes(true))
})
test('同轮失败前历史、逐次重做和分支清理',async()=>{
  const {m}=setup()
  const draw=o=>m.run({turnId:4,turn:m.snapshot(),args:{action:'draw',objects:[o]}})
  await draw(circle);await draw(text)
  const ai=m.doc.objects
  assert.equal(ai.length,2)
  assert.ok((await draw({type:'bad'})).error)
  assert.equal(m.s.aiWriteLock,false)
  await add(m)
  const all=m.doc.objects
  m.undo();assert.deepEqual(m.doc.objects,ai)
  m.undo();assert.deepEqual(m.doc.objects,[])
  m.redo();assert.deepEqual(m.doc.objects,ai)
  m.redo();assert.deepEqual(m.doc.objects,all)
  m.undo();await add(m,[text]);assert.equal(m.s.canRedo,false)
})

test('首次保存回包发生在真实手绘按下和松开之间',async()=>{
  const {m,calls,gateNext,fireTimers}=setup()
  const {renderSidebar,findAll}=await import('./ui-test-harness.mjs')
  await add(m)
  const gate=gateNext('save'),pending=m.save()
  await gate.started
  const ui=renderSidebar(m.s,{doc:m.doc,model:{commit:m.commit,beginHand:m.beginHand,endHand:m.endHand}})
  const main=()=>findAll(ui.getTree(),n=>n.type==='main')[0].props
  const e={button:0,clientX:20,clientY:20,pointerId:1,currentTarget:ui.fakes.find(x=>x.className==='dd-workspace'),target:{closest:()=>({})}}
  main().onPointerDown(e)
  gate.release();await pending
  assert.ok(m.s.path)
  Object.assign(ui.s,m.s);ui.rerender()
  main().onPointerMove({...e,clientX:40})
  main().onPointerUp({...e,clientX:60})
  assert.equal(m.doc.objects.length,2)
  assert.match(m.doc.objects[1].d,/60/)
  await fireTimers()
  assert.equal(calls.filter(x=>x.action==='save').at(-1).document.objects.length,2)
})

test('手动保存的计时不会因浏览操作重新开始',async()=>{
  const {m,timers}=setup()
  await add(m)
  const before=[...timers.keys()]
  await m.run({turnId:1,turn:m.snapshot(),args:{action:'view',dx:10}})
  assert.deepEqual([...timers.keys()],before)
})
test('AI 结束后立即调度一次保存',async()=>{
  const {m,timers,calls,fireTimers}=setup()
  await m.run({turnId:1,turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
  assert.equal(timers.size,0)
  m.syncTurn({id:1,active:false})
  assert.deepEqual([...timers.values()].map(t=>t.ms),[0])
  await fireTimers()
  m.syncTurn({id:1,active:false})
  assert.equal(timers.size,0)
  assert.equal(calls.filter(x=>x.action==='save').length,1)
})
test('宿主确认允许时，AI 新建须由用户决定是否放弃未保存修改',async()=>{
  for(const discard of [true,false]){
    const {m}=setup()
    await add(m)
    const before=m.doc
    let asked=0
    m.confirmDiscard=async()=>{asked++;return discard}
    const result=await m.run({turnId:1,turn:m.snapshot(),args:{action:'new'}})
    assert.equal(asked,1)
    assert.equal(!!result.success,discard)
    assert.equal(m.doc===before,!discard)
    assert.equal(m.s.dirty,!discard)
  }
})

test('恢复草稿保留修改或停止确认后均不自动写回',async()=>{
  for(const stop of [false,true]){
    const {m,make,timers,calls,fireTimers}=setup()
    await add(m);timers.clear()
    const restored=make('a'),before=restored.doc
    restored.confirmDiscard=async()=>{if(stop)restored.stopTurn(8,{notify:false});return false}
    const result=await restored.run({turnId:8,turn:restored.snapshot(),args:{action:'open',path:'x.svg'}})
    assert.ok(result.error)
    assert.equal(restored.doc,before)
    assert.equal(restored.s.aiWriteLock,false)
    await fireTimers()
    assert.equal(calls.filter(c=>c.action==='save').length,0)
    assert.ok(restored.s.dirty)
  }
})
