import test from 'node:test'
import assert from 'node:assert/strict'
import {createDrawingModel} from './state.mjs'
import {toSVG,fromSVG} from './model.mjs'

function storage(){
  const data=new Map()
  return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}
}
const circle={type:'circle',x:10,y:11,r:8}
const add=m=>m.run({turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
function setup(){
  const files=new Map()
  const calls=[]
  let version=0
  for(const key of ['sessionStorage','localStorage'])Object.defineProperty(globalThis,key,{value:storage(),configurable:true})
  globalThis.location={pathname:'/test'}
  globalThis.confirm=()=>true
  globalThis.fetch=async(_,options)=>{
    const req=JSON.parse(options.body),file=files.get(req.path)
    calls.push(req)
    const reply=data=>({ok:true,json:async()=>data})
    if(req.action==='view')return reply({})
    if(req.action==='load')return reply({document:fromSVG(file.svg),version:file.version})
    assert.equal(req.action,'save')
    if((file?.version??'')!==req.version)return reply({error:'版本冲突'})
    files.set(req.path,{svg:toSVG(req.document),version:String(++version)})
    return reply({version:String(version)})
  }
  return {m:createDrawingModel('a'),files,calls}
}

test('默认名稳定，改名在原目录新建，拒绝覆盖及越目录',async()=>{
  const {m,files}=setup(),name=m.s.displayName
  assert.match(name,/^我的画作-[0-9]{8}-[a-f0-9]{6}\.svg$/)
  await add(m);await m.save()
  assert.equal(m.s.path,'drawings/'+name)
  await m.save('副本')
  assert.equal(m.s.path,'drawings/副本.svg')
  files.set('旧画.svg',files.get(m.s.path))
  await m.open('旧画.svg');await m.save()
  assert.equal(m.s.path,'旧画.svg')
  await m.rename('旧画改名')
  assert.equal(m.s.path,'旧画改名.svg')
  await m.save('目录/原稿.svg')
  const old=files.get(m.s.path)
  await add(m);await m.rename('副本')
  assert.equal(m.s.path,'目录/副本.svg')
  assert.equal(files.get('目录/原稿.svg'),old)
  await assert.rejects(m.rename('原稿.svg'),/冲突/)
  assert.match(m.s.status,/改名失败/)
  await assert.rejects(m.rename('../越界'))
  assert.equal(m.s.displayName,'副本.svg')
  files.get(m.s.path).version='external'
  await add(m);await assert.rejects(m.save(),/冲突/)
  assert.ok(m.s.dirty)
})

test('新建可取消，确认后旧版本和历史失效，草稿隔离',async()=>{
  const {m}=setup()
  await add(m)
  const before=m.doc,turn=m.snapshot()
  assert.equal(createDrawingModel('a').doc.objects.length,1)
  assert.equal(createDrawingModel('b').doc.objects.length,0)
  globalThis.confirm=()=>false
  assert.equal(await m.newDocument(),false)
  assert.equal(m.doc,before)
  globalThis.confirm=()=>true
  assert.ok(await m.newDocument())
  assert.ok(!m.s.dirty&&!m.s.canUndo&&!m.s.canRedo)
  assert.ok((await m.run({turn,args:{action:'draw',objects:[circle]}})).error)
  assert.equal(m.doc.objects.length,0)
})

test('分组替换、单选与整组位移、原子校验、单次撤销、跨会话 SVG 恢复',async()=>{
  const {m}=setup(),{changedIds:[id]}=await add(m)
  const result=await m.run({turn:m.snapshot(),args:{action:'replace',id,objects:[{...circle,tx:3},{...circle,ty:-5}]}})
  const [a,b]=m.doc.objects,ids=[a.id,b.id]
  assert.ok(a.groupId&&a.groupId===b.groupId)
  assert.deepEqual(result.changedIds,ids)
  assert.deepEqual(m.s.changedIds,ids)
  assert.equal(m.s.aiStatus,'done')
  assert.deepEqual(m.selectionIds(b.id,true),[b.id])
  m.select(m.selectionIds(a.id))
  assert.deepEqual(m.s.selected,ids)
  assert.throws(()=>m.transformSelection({transform:'translate(2 3)'}))
  assert.throws(()=>m.transformSelection({dx:1},1))
  assert.equal(m.s.revision,2)
  m.transformSelection({dx:2,dy:3})
  assert.deepEqual(m.doc.objects.map(o=>[o.tx,o.ty]),[[5,3],[2,-2]])
  m.undo();assert.deepEqual(m.doc.objects,[a,b]);assert.ok(m.s.canRedo)
  m.redo();assert.ok(!m.s.canRedo)
  await m.save()
  const n=createDrawingModel('b')
  await n.open(m.s.path)
  assert.deepEqual(n.selectionIds(b.id),ids)
  assert.equal(n.doc.objects[0].groupId,a.groupId)
  assert.equal(n.doc.objects[1].ty,-2)
  assert.ok(!n.s.canUndo)
})

test('最近作品兼容旧路径，缩略图按字节和数量限制',async()=>{
  const {m}=setup()
  await m.save('a.svg')
  const [key,value]=[...localStorage.data][0]
  localStorage.setItem(key,JSON.stringify({...JSON.parse(value),recent:['目录/旧.svg',...m.s.recent]}))
  const n=createDrawingModel('a')
  assert.equal(n.s.recent[0].name,'旧.svg')
  assert.match(n.s.recent[1].thumbnail,/^<svg/)
  for(let i=0;i<13;i++)await n.save(i+'.svg')
  assert.equal(n.s.recent.length,12)
  await n.run({turn:n.snapshot(),args:{action:'draw',objects:[{type:'text',x:1,y:1,text:'字'.repeat(9999)}]}})
  await n.save()
  assert.equal(n.s.recent[0].thumbnail,'')
})

test('会话切换时拒绝迟到的打开和写入，反馈实际状态',async()=>{
  const {m}=setup()
  await m.save('a.svg')
  const n=createDrawingModel('b')
  let active=true
  const pending=n.run({turn:n.snapshot(),args:{action:'open',path:m.s.path}},()=>active)
  assert.equal(n.s.aiStatus,'busy')
  await Promise.resolve();active=false
  assert.ok((await pending).error)
  assert.equal(n.s.path,'')
  assert.equal(n.s.aiStatus,'error')
  assert.ok(n.s.aiNotice)
  assert.ok((await n.run({turn:n.snapshot(),args:{action:'draw',objects:[circle]}},()=>false)).error)
  assert.equal(n.doc.objects.length,0)
})

test('保存中继续编辑，预览仅来自已保存快照',async()=>{
  const {m}=setup()
  await add(m)
  const pending=m.save()
  await Promise.resolve()
  await add(m);await pending
  assert.ok(m.s.dirty)
  assert.equal(fromSVG(m.s.recent[0].thumbnail).objects.length,1)
  assert.equal(m.doc.objects.length,2)
  await m.save()
})

test('批量绘画整批提交、一步撤销，手动修改后拒绝旧请求',async()=>{
  const {m}=setup(),turn=m.snapshot(),before=m.doc
  const draw=objects=>m.run({turn,args:{action:'draw',objects}})
  assert.match((await draw([circle,{...circle,r:-1}])).error,/第 2 个/)
  assert.equal(m.doc,before)
  assert.equal(m.s.canUndo,false)
  const result=await draw([circle,{...circle,x:40}])
  assert.equal(result.changedIds.length,2)
  m.undo()
  assert.equal(m.doc.objects.length,0)
  assert.equal((await m.run({turn:result.snapshot,args:{action:'draw',objects:[circle]}})).code,'CANVAS_CHANGED')
  assert.equal(m.doc.objects.length,0)
})

test('程序绘画逐步提交且整体撤销',async()=>{
 const {m}=setup(),program={seed:4,ops:[{repeat:{count:3,step:{x:20,y:0},ops:[{type:'circle',x:10,y:10,r:4,stroke:'none',fill:'#2463eb'}]}}]}
 const result=await m.run({turn:m.snapshot(),args:{action:'script',program}})
 assert.equal(result.success,true);assert.equal(m.doc.objects.length,3);assert.equal(m.s.aiStatus,'done')
 assert.equal(m.undo(),true);assert.equal(m.doc.objects.length,0)
})

test('停止程序绘画保留已完成部分并解除编辑锁',async()=>{
 const {m}=setup(),program={seed:2,ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
 const pending=m.run({turn:m.snapshot(),args:{action:'script',program}})
 setTimeout(()=>m.control('stop'),15)
 const result=await pending
 assert.equal(result.success,true);assert.equal(result.stopped,true);assert.ok(m.doc.objects.length>0&&m.doc.objects.length<30);assert.notEqual(m.s.aiStatus,'busy')
 m.undo();assert.equal(m.doc.objects.length,0)
})

test('绘画期间文档写入保存撤销均受锁保护，停止后归还编辑权',async()=>{
 const {m}=setup(),program={ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
 const task=m.run({turn:m.snapshot(),args:{action:'script',program}}),count=m.doc.objects.length,before=m.doc
 assert.ok(count>0);assert.throws(()=>m.commit({...m.doc,objects:[...m.doc.objects,{...circle,id:'manual'}]}),/AI 正在绘画/)
 assert.equal(await m.save().catch(e=>e.message),'AI 正在绘画，请等待任务结束或停止后再保存')
 assert.equal(m.undo(),false);assert.equal(m.doc,before)
 m.control('stop');const result=await task;assert.equal(result.stopped,true);assert.ok(m.doc.objects.length>0);assert.notEqual(m.s.aiStatus,'busy')
})

test('视图关闭或文档修订改变后程序绘画停止追加对象',async()=>{
 const {m}=setup(),program={ops:[{repeat:{count:24,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
 m.visibility(true)
 const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
 const count=m.doc.objects.length
 m.visibility(false)
 const result=await task
 assert.equal(result.success,true);assert.equal(result.stopped,true);assert.equal(m.doc.objects.length,count);assert.notEqual(m.s.aiStatus,'busy')
})

test('查看画布、收起再打开不会使本轮 AI 写入或程序绘画失效',async()=>{
 const {m,calls}=setup(),turn=m.snapshot(),program={ops:[{repeat:{count:6,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
 // A turn snapshot is captured while the panel is hidden, then the user opens it to watch.
 m.visibility(true)
 assert.deepEqual(m.snapshot(),turn)
 await m.view()
 assert.equal(calls.filter(c=>c.action==='view').at(-1).visible,true)
 const drawn=await m.run({turn,args:{action:'draw',objects:[circle]}})
 assert.equal(drawn.success,true);assert.equal(m.s.aiOperation,'');assert.equal(m.doc.objects.length,1)
 // Closing and reopening while the model thinks must not reject the next read/write or a queued program.
 const scriptTurn=m.snapshot()
 m.visibility(false);m.visibility(true)
 assert.deepEqual(m.snapshot(),scriptTurn)
 const scripted=await m.run({turn:scriptTurn,args:{action:'script',program}})
 assert.equal(scripted.success,true);assert.equal(scripted.stopped,false);assert.equal(m.doc.objects.length,7)
})

test('AI 打开作品持有写入锁但可完成内部切换',async()=>{
 const {m}=setup();await add(m);await m.save('drawings/source.svg');const path=m.s.path
 const result=await m.run({turn:m.snapshot(),args:{action:'open',path}})
 assert.equal(result.success,true);assert.equal(m.s.path,path);assert.equal(m.s.aiWriteLock,false);assert.equal(m.s.aiStatus,'done')
})

test('多笔改绘保留未选图层，缺笔不提交，撤销恢复原顺序',async()=>{
  const {m}=setup()
  const stroke=id=>({id,type:'path',stroke:'#111827',fill:'none',strokeWidth:4,d:'M10 10L90 30'})
  const pen=id=>m.commit({...m.doc,objects:[...m.doc.objects,stroke(id)]},[],'pen')
  pen('left');await add(m);pen('right')
  const before=m.doc,keep=before.objects[1]
  const replace=ids=>m.run({turn:m.snapshot(),args:{action:'replace',ids,objects:[circle,{...circle,x:40}]}})
  assert.ok((await replace(['left','missing'])).error)
  assert.equal(m.doc,before)
  assert.ok((await replace(['right','left'])).success)
  const [a,b,c]=m.doc.objects
  assert.equal(c,keep)
  assert.ok(a.groupId&&a.groupId===b.groupId)
  m.undo();assert.deepEqual(m.doc.objects,before.objects)
  m.redo();assert.deepEqual(m.doc.objects,[a,b,c])
  await m.save()
})

test('程序末尾的非法属性在第一笔之前拒绝',async()=>{
 const {m}=setup(),before=m.doc
 const result=await m.run({turn:m.snapshot(),args:{action:'script',program:{ops:[circle,{...circle,bad:true}]}}})
 assert.match(result.error,/不支持属性/);assert.equal(m.doc,before);assert.equal(m.s.aiWriteLock,false)
})

test('暂停中切换速度和跳过，一次撤销仅回退程序',async()=>{
 const {m}=setup();await add(m);const before=m.doc
 const task=m.run({turn:m.snapshot(),args:{action:'script',program:{ops:[circle,circle,circle]}}})
 m.control('pause');m.setSpeed(4);assert.equal(m.s.aiSpeed,4)
 await new Promise(resolve=>setTimeout(resolve,80));assert.equal(m.doc.objects.length,2)
 m.control('pause');m.control('skip');assert.equal((await task).changedIds.length,3)
 assert.equal(m.s.aiWriteLock,false);m.undo();assert.deepEqual(m.doc.objects,before.objects)
})

test('任务过期后停止追加并允许撤销已完成的部分',async()=>{
 const {m}=setup();let checks=0
 const result=await m.run({turn:m.snapshot(),args:{action:'script',program:{ops:[circle,circle,circle]}}},()=>true,async()=>{if(++checks===2)throw Error('任务已过期')})
 assert.match(result.error,/过期/);assert.equal(m.doc.objects.length,1);assert.equal(m.s.aiWriteLock,false)
 assert.ok(m.s.dirty);m.undo();assert.equal(m.doc.objects.length,0)
})
