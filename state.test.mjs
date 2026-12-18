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

test('用户手改后 AI 下一轮基于最新画布，旧快照的写入全部被拒绝且无副作用',async()=>{
  const {m}=setup()
  const {changedIds:[id]}=await add(m)
  const staleTurn=m.snapshot()
  m.select([id]);assert.equal(m.transformSelection({dx:40,dy:10}),true)
  const star={id:'user-star',type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  m.commit({...m.doc,objects:[...m.doc.objects,star]},[],'pen')
  const fresh=m.snapshot()
  assert.equal(fresh.generation,staleTurn.generation)
  assert.equal(fresh.revision,staleTurn.revision+2)
  const before=m.doc,revision=m.s.revision,canUndo=m.s.canUndo
  // 用户手改之前捕获的回合快照已过期：新增、修改、删除、撤销、程序绘画都不能落盘。
  for(const args of [
    {action:'draw',objects:[{...circle,x:500}]},
    {action:'update',id,changes:{r:99}},
    {action:'remove',id},
    {action:'undo'},
    {action:'script',program:{ops:[circle]}},
  ]){
    const result=await m.run({turn:staleTurn,args})
    assert.equal(result.code,'CANVAS_CHANGED',args.action+' 应被拒绝')
    assert.equal(m.doc,before,args.action+' 不得改变当前文档')
    assert.equal(m.s.revision,revision,args.action+' 不得推进修订号')
    assert.equal(m.s.canUndo,canUndo)
    assert.equal(m.s.aiStatus,'error');assert.equal(m.s.aiWriteLock,false)
  }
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
  const {m}=setup()
  const {changedIds:[baseId]}=await add(m)
  m.select([baseId]);assert.equal(m.transformSelection({dx:12,dy:-8}),true)
  const before=m.doc
  const program={ops:[{repeat:{count:30,step:{x:8,y:0},ops:[{type:'circle',x:10,y:10,r:2,stroke:'none',fill:'#2463eb'}]}}]}
  const task=m.run({turn:m.snapshot(),args:{action:'script',program}})
  assert.equal(m.s.aiWriteLock,true)
  m.control('stop')
  const result=await task
  assert.equal(result.stopped,true);assert.equal(m.s.aiWriteLock,false);assert.notEqual(m.s.aiStatus,'busy')
  const partial=m.doc
  assert.ok(partial.objects.length>before.objects.length&&partial.objects.length<before.objects.length+30)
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
  const {m}=setup()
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
  const n=createDrawingModel('b')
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
  const r=createDrawingModel('c')
  await r.open('drawings/loop.svg')
  assert.equal(r.doc.objects.length,3)
  assert.deepEqual([r.doc.objects[1].tx,r.doc.objects[1].ty],[96,-24])
  assert.equal(r.doc.objects[2].d,star.d)
})
