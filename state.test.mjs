import test from 'node:test'
import assert from 'node:assert/strict'
import {createDrawingModel} from './state.mjs'
import {toSVG,fromSVG} from './model.mjs'

function storage(){
  const data=new Map()
  return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}
}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const circle={type:'circle',x:10,y:11,r:8}
const add=m=>m.run({turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
function setup(){
  const files=new Map(), calls=[], timers=new Map(), sleepers=[]
  let version=0, timerId=0, now=1_000_000, autoSleep=true, fetchGate=null, failSave=false
  for(const key of ['sessionStorage','localStorage'])Object.defineProperty(globalThis,key,{value:storage(),configurable:true})
  globalThis.location={pathname:'/test'}
  globalThis.confirm=()=>true
  // Every timer is injected: scheduling, cancelling, sleeping and the wall clock are advanced explicitly.
  const gateNext=action=>{
    if(fetchGate)throw Error('a fetch gate is already pending')
    let started,release
    const startedPromise=new Promise(resolve=>{started=resolve}),released=new Promise(resolve=>{release=resolve})
    fetchGate={action,started,released}
    return {started:startedPromise,release:()=>release()}
  }
  globalThis.fetch=async(_,options)=>{
    const req=JSON.parse(options.body),file=files.get(req.path)
    calls.push(req)
    const reply=data=>({ok:true,json:async()=>data})
    if(req.action==='view')return reply({})
    if(req.action==='load'){
      if(fetchGate?.action==='load'){const g=fetchGate;fetchGate=null;g.started();await g.released}
      return reply({document:fromSVG(file.svg),version:file.version})
    }
    assert.equal(req.action,'save')
    if(fetchGate?.action==='save'){const g=fetchGate;fetchGate=null;g.started();await g.released}
    if(failSave)return reply({error:'磁盘已满'})
    if((file?.version??'')!==req.version)return reply({error:'版本冲突'})
    files.set(req.path,{svg:toSVG(req.document),version:String(++version)})
    return reply({version:String(version)})
  }
  const options={
    sleep:ms=>{if(autoSleep)return Promise.resolve();return new Promise(resolve=>sleepers.push({ms,resolve}))},
    schedule:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id},
    cancel:id=>{timers.delete(id)},
    clock:()=>now,
  }
  const make=sid=>createDrawingModel(sid,options)
  const m=make('a')
  const clock={
    hold(){autoSleep=false},
    release(){autoSleep=true;while(sleepers.length)sleepers.shift().resolve()},
    async next(){autoSleep=false;const waiter=sleepers.shift();if(!waiter)throw Error('没有待在途批次之后继续的绘画循环');waiter.resolve();await Promise.resolve();await Promise.resolve()},
  }
  async function fireTimers(){
    const due=[...timers.entries()]
    for(const [id,task] of due)if(timers.delete(id))task.fn()
    await flush()
  }
  return {m,make,files,calls,timers,sleepers,clock,gateNext,fireTimers,setNow:value=>{now=value},failSave:value=>{failSave=value}}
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
  assert.ok(m.s.dirty);assert.match(m.s.status,/^保存失败：/)
})

test('新建可取消，确认后旧版本和历史失效，草稿隔离',async()=>{
  const {m,make}=setup()
  await add(m)
  const before=m.doc,turn=m.snapshot()
  assert.equal(make('a').doc.objects.length,1)
  assert.equal(make('b').doc.objects.length,0)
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
  const {m,make}=setup(),{changedIds:[id]}=await add(m)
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
  const n=make('b')
  await n.open(m.s.path)
  assert.deepEqual(n.selectionIds(b.id),ids)
  assert.equal(n.doc.objects[0].groupId,a.groupId)
  assert.equal(n.doc.objects[1].ty,-2)
  assert.ok(!n.s.canUndo)
})

test('最近作品兼容旧路径，缩略图按字节和数量限制',async()=>{
  const {m,make}=setup()
  await m.save('a.svg')
  const [key,value]=[...localStorage.data][0]
  localStorage.setItem(key,JSON.stringify({...JSON.parse(value),recent:['目录/旧.svg',...m.s.recent]}))
  const n=make('a')
  assert.equal(n.s.recent[0].name,'旧.svg')
  assert.match(n.s.recent[1].thumbnail,/^<svg/)
  for(let i=0;i<13;i++)await n.save(i+'.svg')
  assert.equal(n.s.recent.length,12)
  await n.run({turn:n.snapshot(),args:{action:'draw',objects:[{type:'text',x:1,y:1,text:'字'.repeat(9999)}]}})
  await n.save()
  assert.equal(n.s.recent[0].thumbnail,'')
})

test('会话切换时拒绝迟到的打开和写入，反馈实际状态',async()=>{
  const {m,make,gateNext}=setup()
  await m.save('a.svg')
  const n=make('b')
  let active=true
  const gate=gateNext('load')
  const pending=n.run({turn:n.snapshot(),args:{action:'open',path:m.s.path}},()=>active)
  await gate.started
  assert.equal(n.s.aiStatus,'busy');assert.equal(n.s.aiWriteLock,true)
  active=false
  gate.release()
  const late=await pending
  assert.match(late.error,/更改|重新打开/)
  assert.equal(n.s.path,'')
  assert.equal(n.s.aiStatus,'error')
  assert.ok(n.s.aiNotice)
  assert.equal(n.s.aiWriteLock,false)
  assert.ok((await n.run({turn:n.snapshot(),args:{action:'draw',objects:[circle]}},()=>false)).error)
  assert.equal(n.doc.objects.length,0)
})

test('保存中继续编辑，预览仅来自已保存快照',async()=>{
  const {m,calls,gateNext}=setup()
  await add(m)
  const gate=gateNext('save')
  const pending=m.save()
  await gate.started
  assert.equal(m.s.busy,true);assert.equal(m.s.status,'正在保存…')
  const sent=calls.filter(c=>c.action==='save').at(-1)
  assert.equal(sent.document.objects.length,1)
  await add(m)
  assert.equal(m.s.busy,true)
  gate.release()
  await pending
  assert.equal(m.s.busy,false)
  assert.ok(m.s.dirty);assert.equal(m.s.status,'有新修改未保存')
  assert.equal(fromSVG(m.s.recent[0].thumbnail).objects.length,1)
  assert.equal(m.doc.objects.length,2)
  await m.save()
  assert.equal(m.s.dirty,false);assert.equal(m.s.status,'已保存到工作区')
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
  const {m,clock}=setup()
  const program={seed:2,ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  clock.hold()
  const pending=m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.equal(m.doc.objects.length,1,'first batch is already committed while the next batch waits')
  await clock.next()
  const committed=m.doc.objects.length
  assert.equal(committed,2,'explicit clock advances exactly one more batch')
  m.control('stop')
  clock.release()
  const result=await pending
  assert.equal(result.success,true);assert.equal(result.stopped,true)
  assert.equal(m.doc.objects.length,committed,'no objects are appended after Stop')
  assert.equal(m.s.aiStatus,'done');assert.equal(m.s.aiNotice,'绘画已停止，已完成部分已保留')
  assert.equal(m.s.aiWriteLock,false);assert.equal(m.s.aiControl,'')
  assert.ok(m.undo());assert.equal(m.doc.objects.length,0)
})

test('绘画期间文档写入保存新建打开撤销均受锁保护，其他任务被拒绝，停止后归还编辑权',async()=>{
  const {m,clock}=setup(),program={ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  clock.hold()
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  const count=m.doc.objects.length,before=m.doc
  assert.ok(count>0)
  assert.throws(()=>m.commit({...m.doc,objects:[...m.doc.objects,{...circle,id:'manual'}]}),/AI 正在绘画/)
  assert.equal(await m.save().catch(e=>e.message),'AI 正在绘画，请等待任务结束或停止后再保存')
  assert.equal(m.undo(),false);assert.equal(m.redo(),false);assert.equal(m.doc,before)
  // A second AI job must be rejected without touching the running one or its lock.
  const second=await m.run({turn:m.snapshot(),args:{action:'draw',objects:[circle]}})
  assert.equal(second.error,'画布正在处理另一项操作')
  assert.equal(m.s.aiStatus,'busy');assert.equal(m.s.aiWriteLock,true);assert.equal(m.doc.objects.length,count)
  assert.equal(await m.newDocument(),false);assert.match(m.s.status,/请先停止 AI 绘画/)
  await assert.rejects(m.open('drawings/other.svg'),/AI 正在绘画/)
  // Advancing once proves the lock survives into a later batch of the same task.
  await clock.next()
  assert.equal(m.doc.objects.length,count+1);assert.equal(m.s.aiWriteLock,true)
  m.control('stop');clock.release()
  const result=await task
  assert.equal(result.stopped,true);assert.ok(m.doc.objects.length>0);assert.notEqual(m.s.aiStatus,'busy');assert.equal(m.s.aiWriteLock,false)
  await add(m);assert.equal(m.doc.objects.length,count+2,'user/AI editing is available again after Stop')
})

test('视图关闭后程序绘画停止追加对象，收起再打开不使任务失效',async()=>{
  const {m,calls}=setup(),program={ops:[{repeat:{count:24,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  m.visibility(true)
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  const count=m.doc.objects.length
  assert.ok(count>0&&count<24)
  m.visibility(false)
  const closed=await task
  assert.equal(closed.success,true);assert.equal(closed.stopped,true);assert.equal(m.doc.objects.length,count);assert.equal(m.s.aiWriteLock,false)
  // A turn snapshot is captured while the panel is hidden, then the user opens it to watch.
  const {m:m2,calls:calls2}=setup()
  const turn=m2.snapshot(),short={ops:[{repeat:{count:6,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  m2.visibility(true)
  assert.deepEqual(m2.snapshot(),turn)
  await m2.view()
  assert.equal(calls2.filter(c=>c.action==='view').at(-1).visible,true)
  const drawn=await m2.run({turn,args:{action:'draw',objects:[circle]}})
  assert.equal(drawn.success,true);assert.equal(m2.s.aiOperation,'');assert.equal(m2.doc.objects.length,1)
  // Closing and reopening while the model thinks must not reject the next read/write or a queued program.
  const scriptTurn=m2.snapshot()
  m2.visibility(false);m2.visibility(true)
  assert.deepEqual(m2.snapshot(),scriptTurn)
  const scripted=await m2.run({turn:scriptTurn,args:{action:'script',program:short}})
  assert.equal(scripted.success,true);assert.equal(scripted.stopped,false);assert.equal(m2.doc.objects.length,7)
  assert.ok(calls.some(c=>c.action==='view'))
})

test('AI 打开作品持有写入锁但可完成内部切换',async()=>{
  const {m,gateNext}=setup();await add(m);await m.save('drawings/source.svg');const path=m.s.path
  const gate=gateNext('load')
  const pending=m.run({turn:m.snapshot(),args:{action:'open',path}})
  await gate.started
  assert.equal(m.s.aiStatus,'busy');assert.equal(m.s.aiOperation,'open');assert.equal(m.s.aiWriteLock,true)
  assert.throws(()=>m.commit({...m.doc,objects:[...m.doc.objects,{...circle,id:'manual'}]}),/AI 正在绘画/)
  await assert.rejects(m.save(),/AI 正在绘画/)
  await assert.rejects(m.open('drawings/other.svg'),/AI 正在绘画/)
  assert.equal(await m.newDocument(),false)
  gate.release()
  const result=await pending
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

test('任务过期后停止追加并允许撤销已完成的部分',async()=>{
  const {m}=setup();let checks=0
  const result=await m.run({turn:m.snapshot(),args:{action:'script',program:{ops:[circle,circle,circle]}}},()=>true,async()=>{if(++checks===2)throw Error('任务已过期')})
  assert.match(result.error,/过期/);assert.equal(m.doc.objects.length,1);assert.equal(m.s.aiWriteLock,false)
  assert.ok(m.s.dirty);m.undo();assert.equal(m.doc.objects.length,0)
})

test('AI 完成后用户立即拖动与手绘落在同一文档，双方修改各自成步',async()=>{
  const {m}=setup()
  const moon={type:'circle',x:300,y:220,r:72,stroke:'none',fill:'#fbbf24',strokeWidth:0}
  const cat={type:'circle',x:780,y:440,r:70,stroke:'#111827',fill:'#f59e0b'}
  assert.equal(m.s.visible,false)
  const drawn=await m.run({turn:m.snapshot(),args:{action:'draw',objects:[moon,cat]}})
  assert.equal(drawn.success,true);assert.equal(m.s.visible,true) // AI 落笔就在当前作品上展示
  const [moonId,catId]=drawn.changedIds
  assert.equal(drawn.changedIds.length,2)
  const updated=await m.run({turn:m.snapshot(),args:{action:'update',id:moonId,changes:{fill:'#dc2626',r:104}}})
  assert.equal(updated.success,true);assert.equal(m.s.aiWriteLock,false);assert.equal(m.s.aiStatus,'done')
  // 不经过任何视图刷新，用户直接选中 AI 刚画完的猫拖动，再亲手补两笔。
  m.select(m.selectionIds(catId))
  assert.deepEqual(m.s.selected,[catId])
  assert.equal(m.transformSelection({dx:96,dy:-24}),true)
  const starA={id:'user-star-1',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  const starB={id:'user-star-2',type:'path',stroke:'#ef4444',fill:'none',strokeWidth:6,d:'M620 400L626 412'}
  m.commit({...m.doc,objects:[...m.doc.objects,starA]},[],'pen')
  m.commit({...m.doc,objects:[...m.doc.objects,starB]},[],'pen')
  const [moonObj,catObj,firstStar,secondStar]=m.doc.objects
  // 同一组对象、同一顺序：AI 的修改仍在，用户的位移和笔迹直接叠在这份文档上。
  assert.deepEqual(m.doc.objects.map(o=>o.id),[moonId,catId,'user-star-1','user-star-2'])
  assert.equal(moonObj.fill,'#dc2626');assert.equal(moonObj.r,104);assert.equal('tx' in moonObj,false)
  assert.equal(catObj.origin,'ai');assert.equal(catObj.editedBy,'user');assert.deepEqual([catObj.tx,catObj.ty],[96,-24])
  assert.equal(catObj.fill,'#f59e0b');assert.equal(catObj.r,70);assert.equal(catObj.stroke,'#111827')
  assert.deepEqual([firstStar.origin,firstStar.editedBy,secondStar.origin,secondStar.editedBy],['user','user','user','user'])
  assert.equal(firstStar.order,4);assert.equal(secondStar.order,5)
  // 每次 AI 调用、每次手动提交各占一个修订/历史步骤。
  assert.equal(m.s.revision,5)
  await m.save('drawings/loop.svg')
  const svg=toSVG(m.doc)
  assert.ok(svg.includes('id="'+moonId+'"'))
  assert.ok(svg.includes('r="104"'))
  assert.ok(svg.includes('fill="#dc2626"'))
  assert.ok(svg.includes('id="'+catId+'"'))
  assert.ok(svg.includes('transform="translate(96 -24)"'))
  assert.match(svg,/stroke="#16a34a" stroke-width="6"/)
  assert.match(svg,/stroke="#ef4444" stroke-width="6"/)
  // 撤销逐笔退：先退用户第二笔、第一笔、拖动，再退 AI 的修改；AI 生成仍是一步。
  m.undo();assert.deepEqual(m.doc.objects.map(o=>o.id),[moonId,catId,'user-star-1']);assert.equal(m.doc.objects[1].tx,96)
  m.undo();assert.deepEqual(m.doc.objects.map(o=>o.id),[moonId,catId]);assert.equal(m.doc.objects[1].tx,96)
  m.undo();assert.equal('tx' in m.doc.objects[1],false);assert.equal(m.doc.objects[1].editedBy,'ai')
  assert.equal(m.doc.objects[0].fill,'#dc2626');assert.equal(m.doc.objects.length,2)
  m.undo();assert.equal(m.doc.objects[0].fill,'#fbbf24');assert.equal(m.doc.objects[0].r,72)
  assert.equal(m.s.canUndo,true);assert.equal(m.doc.objects.length,2)
  m.undo();assert.equal(m.doc.objects.length,0);assert.equal(m.s.canUndo,false)
})

test('用户手改后 AI 下一轮基于最新画布，旧快照的所有写入都被拒绝且无副作用',async()=>{
  const {m,calls,files}=setup()
  const {changedIds:[id]}=await add(m)
  const staleTurn=m.snapshot()
  m.select([id]);assert.equal(m.transformSelection({dx:40,dy:10}),true)
  const star={id:'user-star',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  m.commit({...m.doc,objects:[...m.doc.objects,star]},[],'pen')
  const fresh=m.snapshot()
  assert.equal(fresh.generation,staleTurn.generation)
  assert.equal(fresh.revision,staleTurn.revision+2)
  const before=m.doc,revision=m.s.revision,canUndo=m.s.canUndo,fetched=calls.length
  // 用户手改之前捕获的回合快照已过期：每一种读写动作都不能落盘或触达文件接口。
  for(const args of [
    {action:'draw',objects:[{...circle,x:500}]},
    {action:'update',id,changes:{r:99}},
    {action:'remove',id},
    {action:'duplicate',id},
    {action:'reorder',id,to:0},
    {action:'replace',ids:[id],objects:[circle]},
    {action:'undo'},
    {action:'redo'},
    {action:'script',program:{ops:[circle]}},
    {action:'save',path:'drawings/stale.svg'},
    {action:'close'},
    {action:'open',path:'drawings/stale.svg'},
  ]){
    const result=await m.run({turn:staleTurn,args})
    assert.equal(result.code,'CANVAS_CHANGED',args.action+' 应被拒绝')
    assert.equal(m.doc,before,args.action+' 不得改变当前文档')
    assert.equal(m.s.revision,revision,args.action+' 不得推进修订号')
    assert.equal(m.s.canUndo,canUndo)
    assert.equal(m.s.aiStatus,'error');assert.equal(m.s.aiWriteLock,false)
  }
  assert.equal(calls.length,fetched,'过期快照不得触达保存或打开接口')
  assert.equal(files.size,0)
  // 新一轮以手改后的快照开始：AI 只改委托的属性，用户位移与手绘对象原样保留。
  const result=await m.run({turn:fresh,args:{action:'update',id,changes:{fill:'#dc2626'}}})
  assert.equal(result.success,true)
  assert.equal(result.snapshot.revision,fresh.revision+1)
  const [moon,manualStar]=m.doc.objects
  assert.equal(moon.fill,'#dc2626')
  assert.deepEqual([moon.tx,moon.ty],[40,10])
  assert.equal(moon.r,8);assert.equal(moon.origin,'ai');assert.equal(moon.order,1)
  assert.equal(manualStar.id,'user-star');assert.equal(manualStar.d,star.d)
  assert.equal(manualStar.origin,'user');assert.equal(manualStar.editedBy,'user')
  assert.equal(m.doc.objects.length,2)
  // 成功的这一轮结束后，更早的过期快照依然写不进来。
  assert.equal((await m.run({turn:staleTurn,args:{action:'remove',id:manualStar.id}})).code,'CANVAS_CHANGED')
  assert.equal((await m.run({turn:staleTurn,args:{action:'draw',objects:[circle]}})).code,'CANVAS_CHANGED')
  assert.equal(m.doc.objects.length,2)
  // 一次撤销只回退 AI 这一轮，回到用户手改后的画布；再撤销才轮到用户的那一笔。
  assert.equal(m.undo(),true)
  assert.equal(m.doc.objects.length,2)
  assert.equal(m.doc.objects[0].fill,'none');assert.equal(m.doc.objects[0].stroke,'#222222')
  assert.deepEqual([m.doc.objects[0].tx,m.doc.objects[0].ty],[40,10])
  assert.equal(m.doc.objects[1].id,'user-star')
  m.undo()
  assert.deepEqual(m.doc.objects.map(o=>o.id),[id])
  assert.deepEqual([m.doc.objects[0].tx,m.doc.objects[0].ty],[40,10])
  assert.equal(m.doc.objects[0].fill,'none');assert.equal(m.doc.objects[0].editedBy,'user')
})

test('停止程序绘画后用户立即接手，撤销先退手动编辑再一步回到任务前',async()=>{
  const {m,clock}=setup()
  const {changedIds:[baseId]}=await add(m)
  m.select([baseId]);assert.equal(m.transformSelection({dx:12,dy:-8}),true)
  const before=m.doc
  const program={ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  clock.hold()
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.equal(m.s.aiWriteLock,true)
  await clock.next()
  const committed=m.doc.objects.length
  assert.ok(committed>before.objects.length&&committed<before.objects.length+30)
  m.control('stop');clock.release()
  const result=await task
  assert.equal(result.stopped,true);assert.equal(m.s.aiWriteLock,false);assert.notEqual(m.s.aiStatus,'busy')
  const partial=m.doc
  assert.equal(partial.objects.length,committed,'已完成批次原样保留，停止后不再追加')
  // 停止保留已完成部分，原有对象及其手动位移不变。
  assert.equal(partial.objects[0].id,baseId);assert.deepEqual([partial.objects[0].tx,partial.objects[0].ty],[12,-8])
  // 任务前画布非空时，停止后的已完成部分与任务前内容同属一步撤销：一次撤销直接回到任务前。
  assert.equal(m.undo(),true);assert.deepEqual(m.doc.objects,before.objects)
  // 重做回到停止时的状态后，用户不等待即可拖动已有对象并手绘新笔迹。
  assert.equal(m.redo(),true);assert.deepEqual(m.doc.objects,partial.objects)
  m.select([baseId]);assert.equal(m.transformSelection({dx:30,dy:20}),true)
  const extra={id:'after-stop-star',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  m.commit({...m.doc,objects:[...m.doc.objects,extra]},[],'pen')
  assert.equal(m.doc.objects.at(-1).id,'after-stop-star')
  assert.equal(m.doc.objects[0].tx,42);assert.equal(m.doc.objects[0].ty,12)
  assert.equal(m.doc.objects.at(-1).origin,'user');assert.equal(m.s.aiWriteLock,false)
  // 用户接手后的每一步先于被停止的任务回退：先退手绘笔迹，再退拖动，最后才一次退掉整次任务。
  m.undo();assert.equal(m.doc.objects.length,partial.objects.length);assert.equal(m.doc.objects[0].tx,42)
  m.undo();assert.equal(m.doc.objects[0].tx,12);assert.equal(m.doc.objects.length,partial.objects.length)
  m.undo();assert.deepEqual(m.doc.objects,before.objects)
  assert.equal(m.redo(),true);assert.equal(m.redo(),true);assert.equal(m.redo(),true)
  assert.equal(m.doc.objects.at(-1).id,'after-stop-star');assert.equal(m.doc.objects[0].tx,42)
})

test('保存关闭重开后作品与手改保留，可继续手动与 AI 编辑，旧快照无法写入',async()=>{
  const {m,make}=setup()
  const moon={type:'circle',x:300,y:220,r:72,stroke:'none',fill:'#fbbf24',strokeWidth:0}
  const cat={type:'circle',x:780,y:440,r:70,stroke:'#111827',fill:'#f59e0b'}
  const drawn=await m.run({turn:m.snapshot(),args:{action:'draw',objects:[moon,cat]}})
  const [moonId,catId]=drawn.changedIds
  const beforeManual=m.snapshot()
  m.select([catId]);assert.equal(m.transformSelection({dx:96,dy:-24}),true)
  const star={id:'user-star-1',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600.00 400.00 L600.00 400.00'}
  m.commit({...m.doc,objects:[...m.doc.objects,star]},[],'pen')
  const saved=await m.save('drawings/loop.svg')
  assert.ok(saved.version);assert.equal(m.s.path,'drawings/loop.svg');assert.equal(m.s.dirty,false)
  // 只看/收起/再打开画布不改内容；手改之前捕获的快照在同会话内也不能写入。
  m.visibility(false);assert.equal(m.s.visible,false);assert.equal(m.doc.objects.length,3)
  m.visibility(true);assert.equal(m.s.visible,true);assert.equal(m.doc.objects.length,3)
  const stale=await m.run({turn:beforeManual,args:{action:'draw',objects:[circle]}})
  assert.equal(stale.code,'CANVAS_CHANGED');assert.equal(m.doc.objects.length,3)
  // 收起再打开后仍可继续手工编辑，并可以撤销这一步。
  m.select([catId]);assert.equal(m.transformSelection({dx:4,dy:2}),true)
  assert.deepEqual([m.doc.objects[1].tx,m.doc.objects[1].ty],[100,-22])
  m.undo();assert.deepEqual([m.doc.objects[1].tx,m.doc.objects[1].ty],[96,-24])
  await m.save()
  // 新会话重新打开工作区里的已保存文件（不是复用内存里的草稿）。
  const n=make('b')
  await n.open('drawings/loop.svg')
  assert.equal(n.s.path,'drawings/loop.svg');assert.equal(n.s.dirty,false);assert.equal(n.s.canUndo,false)
  const [moonBack,catBack,starBack]=n.doc.objects
  assert.deepEqual([moonBack.id,catBack.id,starBack.id],[moonId,catId,'user-star-1'])
  assert.equal(moonBack.fill,'#fbbf24');assert.equal(catBack.fill,'#f59e0b')
  assert.deepEqual([catBack.tx,catBack.ty],[96,-24])
  assert.equal(starBack.d,star.d);assert.equal(starBack.stroke,'#16a34a');assert.equal(starBack.strokeWidth,6)
  assert.equal(n.s.aiWriteLock,false)
  // 上一会话和手改前的过期快照都不能写进重开后的作品。
  assert.equal((await n.run({turn:m.snapshot(),args:{action:'remove',id:catId}})).code,'CANVAS_CHANGED')
  assert.equal((await n.run({turn:beforeManual,args:{action:'draw',objects:[circle]}})).code,'CANVAS_CHANGED')
  assert.equal(n.doc.objects.length,3)
  // 重开后用户先亲手移动猫，再让 AI 在新的快照上追加草地：两者互不覆盖。
  n.select(n.selectionIds(catId));assert.equal(n.transformSelection({dx:-30,dy:15}),true)
  assert.deepEqual([n.doc.objects[1].tx,n.doc.objects[1].ty],[66,-9])
  const grass={type:'rect',x:0,y:704,width:1200,height:96,stroke:'none',fill:'#22c55e'}
  const appended=await n.run({turn:n.snapshot(),args:{action:'draw',objects:[grass]}})
  assert.equal(appended.success,true);assert.equal(n.doc.objects.length,4)
  assert.equal(n.doc.objects[3].id,appended.changedIds[0]);assert.equal(n.s.aiWriteLock,false)
  // 撤销先只退 AI 追加的草地，再退用户重开后的拖动。
  n.undo();assert.deepEqual(n.doc.objects.map(o=>o.id),[moonId,catId,'user-star-1'])
  assert.deepEqual([n.doc.objects[1].tx,n.doc.objects[1].ty],[66,-9]);assert.equal(n.doc.objects[1].fill,'#f59e0b')
  n.undo();assert.deepEqual([n.doc.objects[1].tx,n.doc.objects[1].ty],[96,-24]);assert.equal(n.doc.objects.length,3)
  // 手动保存重开后仍能持久化，再次打开内容一致。
  await n.save()
  const r=make('c')
  await r.open('drawings/loop.svg')
  assert.equal(r.doc.objects.length,3)
  assert.deepEqual([r.doc.objects[1].tx,r.doc.objects[1].ty],[96,-24])
  assert.equal(r.doc.objects[2].d,star.d)
})

test('对象编辑动作可用，非法编辑和空历史边界被明确拒绝且无副作用',async()=>{
  const {m}=setup()
  const turn=()=>m.snapshot()
  const drawn=await m.run({turn:turn(),args:{action:'draw',objects:[{...circle,x:20},{...circle,x:60,r:12}]}})
  const [first,second]=drawn.changedIds
  const base=m.doc
  assert.equal((await m.run({turn:turn(),args:{action:'redo'}})).error,'没有可撤销或重做的操作')
  assert.equal(m.undo(),true)
  assert.equal((await m.run({turn:turn(),args:{action:'undo'}})).error,'没有可撤销或重做的操作')
  assert.equal(m.doc.objects.length,0)

  // replay the draw through a fresh snapshot to cover duplicate/reorder/update/remove
  const redrawn=await m.run({turn:turn(),args:{action:'draw',objects:[{...circle,x:20},{...circle,x:60,r:12}]}})
  const [a,b]=redrawn.changedIds
  const duplicate=await m.run({turn:turn(),args:{action:'duplicate',id:a}})
  assert.equal(duplicate.success,true);assert.equal(duplicate.changedIds.length,1)
  const copy=duplicate.changedIds[0]
  assert.notEqual(copy,a);assert.equal(m.doc.objects.length,3)
  assert.deepEqual([m.doc.objects[2].x,m.doc.objects[2].y,m.doc.objects[2].r],[20,11,8]);assert.equal(m.doc.objects[2].editedBy,'ai')
  assert.equal((await m.run({turn:turn(),args:{action:'reorder',id:copy,to:0}})).success,true)
  assert.deepEqual(m.doc.objects.map(o=>o.id),[copy,a,b])
  const beforeInvalid=m.doc,revision=m.s.revision
  for(const [args,pattern] of [
    [{action:'reorder',id:a,to:-1},/图层位置无效/],
    [{action:'reorder',id:a,to:3},/图层位置无效/],
    [{action:'reorder',id:a,to:1.5},/图层位置无效/],
    [{action:'reorder',id:'missing',to:0},/找不到目标图形/],
    [{action:'update',id:a,changes:{cx:3}},/不支持属性 cx/],
    [{action:'update',id:a,changes:{type:'rect'}},/不支持属性 type/],
    [{action:'update',id:a,changes:{id:'other'}},/不支持属性 id/],
    [{action:'update',id:'missing',changes:{r:2}},/找不到目标图形/],
    [{action:'remove',id:'missing'},/找不到目标图形/],
    [{action:'duplicate',id:'missing'},/找不到目标图形/],
    [{action:'replace',ids:[a,a],objects:[circle]},/替换目标缺失或重复/],
    [{action:'replace',ids:[a,'missing'],objects:[circle]},/替换目标缺失或重复/],
    [{action:'unknown',id:a},/未知绘画操作/],
  ]){
    const result=await m.run({turn:turn(),args})
    assert.match(result.error,pattern,JSON.stringify(args))
    assert.equal(m.doc,beforeInvalid,JSON.stringify(args)+' 不得改变文档')
    assert.equal(m.s.revision,revision);assert.equal(m.s.aiWriteLock,false)
  }
  // update removes an existing object when explicitly requested; remove reports the remaining document.
  assert.equal((await m.run({turn:turn(),args:{action:'update',id:copy,changes:{fill:'#dc2626',r:14}}})).success,true)
  assert.deepEqual([m.doc.objects[0].fill,m.doc.objects[0].r],[ '#dc2626',14])
  assert.equal((await m.run({turn:turn(),args:{action:'remove',id:copy}})).success,true)
  assert.deepEqual(m.doc.objects.map(o=>o.id),[a,b])
  // A write without a turn snapshot is rejected and never leaves the lock or status stuck.
  const beforeMissing=m.doc
  const missing=await m.run({args:{action:'draw',objects:[circle]}})
  assert.match(missing.error,/缺少画布状态/)
  assert.equal(m.doc,beforeMissing);assert.equal(m.s.aiWriteLock,false);assert.notEqual(m.s.aiStatus,'busy')
  assert.ok(base.objects.length===2)
})

test('超出画布容量的程序在写入前整体拒绝，已有内容、修订和历史不变',async()=>{
  const {m,calls}=setup()
  const existing=Array.from({length:6000},(_,i)=>({id:'base-'+i,type:'circle',x:i%100,y:10,r:8,stroke:'#222222',fill:'none',strokeWidth:4}))
  m.commit({...m.doc,objects:existing},[],'user')
  const before=m.doc,revision=m.s.revision,canUndo=m.s.canUndo
  const program={ops:[{repeat:{count:500,ops:[{repeat:{count:10,ops:[{...circle,stroke:'none',fill:'#2463eb'}]}}]}}]}
  const fetched=calls.length
  const result=await m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.match(result.error,/绘画未开始.*无法容纳/)
  assert.equal(m.doc,before);assert.equal(m.doc.objects.length,6000)
  assert.equal(m.s.revision,revision);assert.equal(m.s.canUndo,canUndo)
  assert.equal(m.s.aiWriteLock,false);assert.notEqual(m.s.aiStatus,'busy');assert.equal(m.s.aiOperation,'')
  assert.equal(calls.length,fetched,'preflight failure must not touch files')
})

test('自动保存由显式定时器触发，保存失败保留本地修改并显示原因',async()=>{
  const {m,timers,calls,files,fireTimers,failSave}=setup()
  await add(m)
  assert.equal(m.s.dirty,true)
  assert.equal(timers.size,1)
  assert.equal([...timers.values()][0].ms,700)
  await fireTimers()
  assert.equal(m.s.dirty,false);assert.equal(m.s.status,'已保存到工作区')
  assert.equal(m.s.path,'drawings/'+m.s.displayName)
  assert.ok(files.get(m.s.path).svg.includes('r="8"'))
  assert.equal(calls.filter(c=>c.action==='save').length,1)
  assert.equal(timers.size,0,'a clean document schedules no further autosave')

  m.commit({...m.doc,objects:[...m.doc.objects,{id:'manual',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4}]},[],'pen')
  assert.equal(m.s.dirty,true);assert.equal(timers.size,1)
  failSave(true)
  await fireTimers()
  assert.equal(m.s.dirty,true)
  assert.match(m.s.status,/^自动保存失败：磁盘已满/)
  assert.equal(m.doc.objects.length,2)
  assert.equal(files.get(m.s.path).svg.includes('id="manual"'),false,'failed autosave never overwrote the latest file')
  assert.equal(timers.size,0)
  failSave(false)
})

test('恢复的本地草稿不自动保存覆盖文件，手动保存后恢复自动保存',async()=>{
  const {m:original,make,timers,calls,files,fireTimers}=setup()
  original.commit({...original.doc,objects:[{id:'draft',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4}]},[],'pen')
  assert.ok(timers.size>0)
  const restored=make('a')
  timers.clear() // the previous tab's timer never fires; only the restored model is under test
  assert.equal(restored.s.dirty,true);assert.match(restored.s.status,/已恢复本地草稿/)
  assert.equal(restored.doc.objects[0].id,'draft')
  const savedBefore=calls.filter(c=>c.action==='save').length
  await add(restored)
  assert.equal(restored.doc.objects.length,2)
  assert.equal(timers.size,0,'a restored draft is not autosaved over a possibly newer workspace file')
  assert.equal(calls.filter(c=>c.action==='save').length,savedBefore)
  await restored.save()
  assert.equal(restored.s.dirty,false);assert.equal(restored.s.status,'已保存到工作区')
  assert.ok(files.get(restored.s.path).svg.includes('id="draft"'))
  restored.commit({...restored.doc,objects:[...restored.doc.objects,{id:'after-manual',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4}]},[],'pen')
  assert.equal(timers.size,1,'manual save clears the restored state and autosave resumes')
  await fireTimers()
  assert.equal(restored.s.dirty,false)
  assert.ok(files.get(restored.s.path).svg.includes('id="after-manual"'))
})

test('兼容控制：暂停不追加、恢复后按速度推进、跳过收尾且仍是一步撤销',async()=>{
  const {m,clock,sleepers}=setup()
  const program={ops:[{repeat:{count:20,step:{x:8,y:0},ops:[circle]}}]}
  clock.hold()
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.equal(m.doc.objects.length,1,'first batch is committed synchronously')
  const normalPacing=sleepers[0].ms
  assert.ok(normalPacing>0)
  m.control('pause')
  await clock.next() // finish the pacing wait; the loop now waits in the paused branch
  assert.equal(m.s.aiControl,'pause');assert.match(m.s.aiNotice,/暂停/)
  assert.equal(m.doc.objects.length,1);assert.equal(sleepers.length,1)
  await clock.next() // advancing the paused wait must not append objects
  assert.equal(m.doc.objects.length,1);assert.equal(m.s.aiControl,'pause')
  m.control('pause');m.setSpeed(4)
  assert.equal(m.s.aiControl,'run');assert.match(m.s.aiNotice,/继续/)
  await clock.next() // resume: next batch commits, then the faster pacing wait is scheduled
  assert.equal(m.doc.objects.length,2);assert.equal(sleepers.length,1)
  assert.ok(sleepers[0].ms>0&&sleepers[0].ms<normalPacing,'speed 4 shortens the pacing delay')
  m.control('skip')
  clock.release()
  const result=await task
  assert.equal(result.success,true);assert.equal(result.stopped,false)
  assert.equal(result.changedIds.length,20);assert.equal(m.doc.objects.length,20)
  assert.equal(m.s.aiControl,'');assert.equal(m.s.aiWriteLock,false);assert.equal(m.s.aiStatus,'done')
  m.undo();assert.equal(m.doc.objects.length,0);assert.equal(m.s.canRedo,true)
  m.redo();assert.equal(m.doc.objects.length,20)
})

test('不传 options 时默认调度适配器驱动分批 sleep、700ms 自动保存与手动保存取消',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const files=new Map(),calls=[]
  let version=0
  for(const key of ['sessionStorage','localStorage'])Object.defineProperty(globalThis,key,{value:storage(),configurable:true})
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
  // No options object: sleep, schedule, cancel and clock are the production defaults.
  const m=createDrawingModel('default-adapter')
  const program={ops:[{repeat:{count:2,step:{x:8,y:0},ops:[circle]}}]}
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.equal(m.doc.objects.length,1,'first batch runs before the default sleep')
  t.mock.timers.tick(44)
  await flush()
  assert.equal(m.doc.objects.length,1,'default sleep(45) has not elapsed at 44ms')
  t.mock.timers.tick(1)
  const result=await task
  assert.equal(result.success,true);assert.equal(result.stopped,false)
  assert.equal(m.doc.objects.length,2)
  assert.equal(m.s.dirty,true);assert.equal(calls.filter(c=>c.action==='save').length,0)
  // run() completes through the default schedule adapter and arms the production 700ms autosave.
  t.mock.timers.tick(699)
  await flush()
  assert.equal(files.size,0,'autosave does not fire before 700ms')
  t.mock.timers.tick(1)
  await flush()
  assert.equal(files.size,1,'autosave fires at 700ms')
  assert.equal(m.s.dirty,false);assert.equal(m.s.status,'已保存到工作区')
  assert.equal(calls.filter(c=>c.action==='save').length,1)
  assert.ok(files.get(m.s.path).svg.includes('r="8"'))
  // A manual save cancels the pending default timer; advancing time must not save twice.
  m.commit({...m.doc,objects:[...m.doc.objects,{...m.doc.objects[0],id:'manual'}]},[],'user')
  await m.save()
  assert.equal(calls.filter(c=>c.action==='save').length,2)
  t.mock.timers.tick(700)
  await flush()
  assert.equal(calls.filter(c=>c.action==='save').length,2,'manual save cancelled the pending autosave timer')
  assert.equal(m.s.dirty,false)
  t.mock.timers.reset()
})
