import test from 'node:test'
import assert from 'node:assert/strict'
import {createDrawingModel} from './state.mjs'
import {renderSidebar,buttons,labelOf,findAll,textOf,footerOf} from './ui-test-harness.mjs'

const button=(tree,name)=>buttons(tree).find(b=>labelOf(b)===name)
const draw={action:'draw',objects:[{type:'circle',x:40,y:30,r:5}]}
function fixture(){
  const calls=[]
  globalThis.fetch=async(_,opts)=>{
    calls.push(JSON.parse(opts.body))
    return {ok:true,json:async()=>({version:'v',document:{width:800,height:600,version:0,objects:[]}})}
  }
  const m=createDrawingModel('test',{schedule:()=>1,cancel(){}})
  const run=(args,id=7)=>m.run({turnId:id,turn:m.snapshot(),args})
  return {m,calls,run}
}
for(const choice of [true,false])test('D-D 持锁可以选择保留或放弃 '+choice,async()=>{
  const ui=renderSidebar({dirty:true,aiWriteLock:true,aiStatus:'busy'})
  const result=ui.m.confirmDiscard('switch')
  const b=button(ui.rerender(),choice?'放弃修改':'保留修改')
  assert.equal(b.props.disabled,false)
  b.props.onClick()
  assert.equal(await result,choice)
})
test('D-D 点击停止中止待确认打开，保留原稿，拒绝迟到写入',async()=>{
  const {m,calls,run}=fixture()
  await run(draw)
  const original=m.doc
  const ui=renderSidebar(m.s,{model:{stopTurn:m.stopTurn}})
  m.confirmDiscard=ui.m.confirmDiscard
  const pending=run({action:'open',path:'other.svg'})
  await new Promise(resolve=>setImmediate(resolve))
  const tree=ui.rerender()
  assert.ok(button(tree,'保留修改'))
  button(tree,'停止').props.onClick()
  assert.equal(m.s.aiWriteLock,false)
  assert.equal(calls.at(-1).turnId,7)
  assert.equal(calls.at(-1).action,'stop')
  Object.assign(ui.s,m.s)
  ui.rerender()
  assert.ok(!button(ui.rerender(),'保留修改'))
  assert.ok((await pending).error)
  assert.equal(m.doc,original)
  assert.equal((await run(draw)).code,'TURN_STOPPED')
  assert.ok(!calls.some(x=>x.action==='load'))
})
test('持锁期间显示 AI 正在绘画和保存状态',()=>{
  const ui=renderSidebar({aiStatus:'done',aiWriteLock:true,status:'未保存'})
  const text=textOf(footerOf(ui.tree))
  assert.match(text,/AI 正在绘画/)
  assert.match(text,/未保存/)
})
function gesture(ui,between=()=>{}){
  const main=()=>findAll(ui.getTree(),n=>n.props.className==='dd-workspace')[0].props
  const e={button:0,clientX:350,clientY:250,pointerId:1,currentTarget:ui.fakes.find(x=>x.className==='dd-workspace'),target:{closest:()=>({})}}
  main().onPointerDown(e)
  between()
  ui.rerender()
  main().onPointerMove({...e,clientX:400})
  main().onPointerUp({...e,clientX:412})
}
for(const switchWork of [true,false])test('D-E 首次保存路径回填与切换作品 '+switchWork,()=>{
  const commits=[]
  const ui=renderSidebar({path:'',dirty:true},{model:{commit:doc=>commits.push(doc)}})
  gesture(ui,()=>{ui.s.path='drawings/first.svg';if(switchWork)ui.s.generation='next'})
  assert.equal(commits.length,switchWork?0:1)
  if(!switchWork)assert.match(commits[0].objects[0].d,/412/)
  assert.equal(ui.lifecycle.filter(x=>x.endHand).length,1)
})
test('D-C 视图指令渲染到画布，作品与历史不变',async()=>{
  const {m,run}=fixture()
  const before=m.doc,rev=m.s.revision
  const ui=renderSidebar(m.s,{doc:m.doc})
  const apply=async args=>{
    const result=await run({action:'view',...args})
    assert.equal(result.success,true,result.error)
    Object.assign(ui.s,m.s)
    ui.rerender()
    return findAll(ui.rerender(),n=>n.props['data-canvas'])[0].props
  }
  const canvas=await apply({zoom:2,dx:20,dy:-10})
  assert.equal(canvas.width,before.width*2)
  assert.equal(canvas.style.transform,'translate(20px,-10px)')
  assert.ok((await apply({fit:true})).width<=700)
  assert.ok((await run({action:'view',zoom:9})).error)
  assert.equal(m.doc,before)
  assert.equal(m.s.revision,rev)
  assert.equal(m.s.canUndo,false)
})
test('失焦释放临时平移',()=>{
  const ui=renderSidebar({spacePan:true})
  ui.tree.props.onBlur?.({})
  assert.equal(ui.s.spacePan,false)
})
test('另存禁止覆盖原件',async()=>{
  const {m,calls}=fixture()
  await m.save('original.svg')
  const path=m.s.path
  await assert.rejects(async()=>m.saveAs('original.svg'),/原件|不同|原路径/)
  assert.equal(m.s.path,path)
  assert.equal(calls.filter(c=>c.action==='save').length,1)
})
test('橡皮擦按实际粗细命中，渐变内部视作填充',()=>{
  for(const gradient of [false,true]){
    const o={id:'a',type:'rect',x:345,y:gradient?240:253,width:100,height:20,stroke:'#111',strokeWidth:1,fill:'none'}
    if(gradient)o.gradient={type:'linear',stops:[{offset:0,color:'#fff'},{offset:1,color:'#000'}]}
    const commits=[]
    const ui=renderSidebar({tool:'erase',size:1},{doc:{width:1200,height:800,objects:[o]},model:{commit:d=>commits.push(d)}})
    ui.fakes.find(x=>x.className==='dd-workspace').querySelectorAll=()=>[{dataset:{id:'a'},getTotalLength:()=>100,getPointAtLength:i=>({x:345+i,y:o.y}),isPointInFill:p=>p.x>=345&&p.x<=445&&p.y>=o.y&&p.y<=o.y+20}]
    gesture(ui)
    assert.equal(commits.length,Number(gradient))
  }
})

test('AI 主动新建后同轮能在新作品绘画',async()=>{
  const {m,run}=fixture()
  const first=m.s.generation
  assert.ok((await run({action:'new'})).success)
  assert.notEqual(first,m.s.generation)
  assert.ok((await run(draw)).success)
})
test('确认放弃后重新核验请求，失效时保留原作品',async()=>{
  const {m,calls}=fixture()
  m.commit(m.doc)
  const before=m.doc
  let valid=true
  m.confirmDiscard=async()=>{valid=false;return true}
  const out=await m.run({turnId:1,turn:m.snapshot(),args:{action:'open',path:'new.svg'}},()=>true,async()=>{if(!valid)throw Error('expired')})
  assert.ok(out.error)
  assert.equal(m.doc,before)
  assert.ok(!calls.some(x=>x.action==='load'))
})
test('撤销仅返回必要结果，不传输完整文档',async()=>{
  const {run}=fixture()
  await run(draw)
  const result=await run({action:'undo'})
  assert.ok(result.success)
  assert.ok(!('document' in result))
})
test('作品标签提供完整工作区路径',async()=>{
  const {build}=await import('esbuild')
  const js=await build({entryPoints:['client.js'],bundle:true,write:false})
  const slots={}
  const react={createElement:(type,props)=>({type,props}),useSyncExternalStore:()=>{}}
  const ctx={effect:f=>f(),slots:{inject:(name,f)=>f(),register:({name},fn)=>{slots[name]=fn}},sidebarRightTabs:{register(){}},sidebarRight:{registerCloseHandler(){}}}
  const loader={load:({factory})=>factory(()=>react).apply(ctx)}
  new Function('window',js.outputFiles[0].text)({__ModuleLoader__:loader})
  const title=slots['sidebar.right.pane.tab.title']({sessionId:'tab'})
  assert.match(title.props?.title??'',/^drawings\/.+\.svg$/)
})

test('编辑已有文字时可同步修改文字颜色',async()=>{
  const {m}=fixture()
  m.commit({...m.doc,objects:[{id:'label',type:'text',text:'初稿',x:10,y:20,stroke:'none',fill:'#222222',strokeWidth:0}]})
  const ui=renderSidebar({...m.s,tool:'text'},{doc:m.doc,model:{editText:m.editText,updateObject:m.updateObject}})
  findAll(ui.tree,n=>n.type==='text'&&n.props['data-id']==='label')[0].props.onDoubleClick({stopPropagation(){}})
  const form=()=>findAll(ui.rerender(),n=>n.type==='form')[0]
  const color=findAll(form(),n=>n.props.type==='color')[0]
  assert.ok(color)
  color.props.onChange({target:{value:'#123456'}})
  const next=form()
  findAll(next,n=>n.type==='input'&&n.props['aria-label']==='编辑文字')[0].props.ref.current.value='二稿'
  await next.props.onSubmit({preventDefault(){}})
  assert.equal(m.doc.objects[0].text,'二稿')
  assert.equal(m.doc.objects[0].fill,'#123456')
  m.undo()
  assert.equal(m.doc.objects[0].text,'初稿')
})
test('用户另存打开副本后旧轮次不得取得副本写权',async()=>{
  const {m,run}=fixture()
  await m.save('original.svg')
  m.syncTurn({id:7})
  const before=m.snapshot()
  await m.saveAs('copy.svg')
  assert.notEqual(m.s.generation,before.generation)
  assert.ok((await run(draw)).error)
})
test('同轮打开未保存作品的保留与放弃结果',async()=>{
  for(const discard of [true,false]){
    const {m,run}=fixture()
    await run(draw)
    const before=m.doc
    const ui=renderSidebar(m.s)
    m.confirmDiscard=ui.m.confirmDiscard
    const pending=run({action:'open',path:'other.svg'})
    await new Promise(resolve=>setImmediate(resolve))
    const choice=button(ui.rerender(),discard?'放弃修改':'保留修改')
    assert.equal(choice.props.disabled,false)
    choice.props.onClick()
    const result=await pending
    assert.equal(!!result.success,discard)
    assert.equal(m.doc===before,!discard)
    assert.equal(m.s.path,discard?'other.svg':'')
    if(discard)assert.ok((await run(draw)).success)
  }
})

test('双击文字前的单击不留下额外笔迹，输入期间计入手动操作',()=>{
  const label={id:'a',type:'text',text:'初稿',x:350,y:250,stroke:'none',fill:'#333',strokeWidth:0}
  const commits=[]
  const ui=renderSidebar({tool:'pen'},{doc:{width:1200,height:800,objects:[label]},model:{commit:d=>commits.push(d)}})
  const main=findAll(ui.tree,n=>n.type==='main')[0].props
  const target=findAll(ui.tree,n=>n.type==='text'&&n.props['data-id']==='a')[0]
  const event={clientX:350,clientY:250,button:0,pointerId:1,currentTarget:ui.fakes.find(x=>x.className==='dd-workspace'),target:{closest:()=>target}}
  main.onPointerDown(event);main.onPointerUp(event)
  assert.equal(commits.length,0)
  target.props.onDoubleClick({stopPropagation(){}})
  ui.rerender()
  assert.equal(ui.lifecycle.filter(x=>x.beginHand).length-ui.lifecycle.filter(x=>x.endHand).length,1)
  ui.unmount()
  assert.equal(ui.lifecycle.filter(x=>x.beginHand).length,ui.lifecycle.filter(x=>x.endHand).length)
})
test('持锁确认框内有可操作的停止入口',()=>{
  const ui=renderSidebar({aiWriteLock:true,dirty:true})
  void ui.m.confirmDiscard('switch')
  const modal=findAll(ui.rerender(),n=>n.props.role==='alertdialog')[0]
  assert.equal(button(modal,'停止')?.props.disabled,false)
})
test('低缩放空画布仍有空白提示，开始绘制后隐藏',()=>{
  const ui=renderSidebar({}, {doc:{width:10000,height:10000,objects:[]}})
  assert.match(textOf(ui.tree),/直接在这里画/)
  ui.s.preview={id:'p',type:'path',d:'M0 0L10 20'}
  assert.doesNotMatch(textOf(ui.rerender()),/直接在这里画/)
})
test('AI 提交非法路径不会写入半个批次',async()=>{
  const {m,run}=fixture()
  for(const d of ['M1','M1 2 L','M1 2 C3 4','M0 0 A1 2 3 4 5 6 7','M0,,1','M0 0z2','M1e999 1']){
    const result=await run({action:'draw',objects:[...draw.objects,{type:'path',d}]})
    assert.equal(result.code,'INVALID_OBJECT',d)
    assert.equal(m.doc.objects.length,0)
  }
  for(const d of ['M0 0L10-2.5 2.5.4z','m1e1 2e-1a10 10 0 0110 2','M0,1H2V3q1 2 3 4t5 6Z']){
    assert.ok((await run({action:'draw',objects:[{type:'path',d}]})).success,d)
  }
})
test('导出超过工作区上限的 SVG 时提示并拒绝不可重开的文件',async()=>{
  const {exportDrawing}=await import('./ui.mjs')
  const label={type:'text',x:1,y:1,strokeWidth:0,stroke:'none',fill:'#fff',text:'字'.repeat(10000)}
  const objects=Array.from({length:180},(_,i)=>({...label,id:'t'+i}))
  await assert.rejects(exportDrawing({width:200,height:200,objects},'big','svg'),/5 MiB/)
})

test('AI 打开等待确认时宿主任务过期，自动解锁和关闭确认',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {m,calls}=fixture()
  m.commit(m.doc)
  const doc=m.doc
  let asked=false,valid=true
  m.confirmDiscard=()=>{asked=true;return new Promise(()=>{})}
  const pending=m.run({turnId:10,turn:m.snapshot(),args:{action:'open',path:'other.svg'}},()=>true,async()=>{if(!valid)throw Error('expired')})
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(asked)
  valid=false
  t.mock.timers.tick(1000)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(m.s.aiWriteLock,false)
  assert.ok((await pending).error)
  assert.equal(m.doc,doc)
  assert.ok(!calls.some(x=>x.action==='load'))
})
test('同一轮修改撤销后重新绘制多次仍只占一步',async()=>{
  const {m,run}=fixture()
  m.commit({...m.doc,objects:[{...draw.objects[0],id:'original',stroke:'#111',fill:'none',strokeWidth:1}]})
  await run(draw)
  await run({action:'undo'})
  await run({action:'undo'})
  await run(draw);await run(draw)
  assert.equal(m.doc.objects.length,2)
  m.syncTurn({id:7,active:false})
  m.undo()
  assert.equal(m.doc.objects.length,0)
})

test('只有 AI 显式保存带上轮次，普通保存保持独立',async()=>{
  const {m,calls,run}=fixture()
  await m.save()
  await run({action:'save'})
  assert.deepEqual(calls.filter(c=>c.action==='save').map(c=>c.turnId),[undefined,7])
})
test('同一作品的保存失败和 AI 错误都可见',()=>{
  const ui=renderSidebar({status:'保存失败：磁盘已满',aiStatus:'error',aiNotice:'操作失败：目标不存在'})
  const status=textOf(footerOf(ui.tree))
  assert.match(status,/磁盘已满/)
  assert.match(status,/目标不存在/)
})
test('近期使用的颜色在同一作品关闭重开后保留',()=>{
  const first=renderSidebar()
  findAll(first.tree,n=>n.props.type==='color')[0].props.onChange({target:{value:'#abc123'}})
  first.unmount()
  const again=renderSidebar(first.s)
  assert.ok(button(again.tree,'颜色 #abc123'))
})

test('首个迟到写入不能通过新快照重试，下一轮仍可编辑',async()=>{
  const {m,run}=fixture()
  const turn=m.snapshot()
  await m.newDocument()
  const stale=await m.run({turnId:7,turn,args:draw})
  assert.equal(stale.code,'WORK_CHANGED')
  assert.equal((await run(draw)).code,'WORK_CHANGED')
  assert.equal(m.doc.objects.length,0)
  assert.ok((await run(draw,8)).success)
})
test('停止确认无需等待 UI 重绘即可解除等待，并且不会在停止后打开',async()=>{
  const {m,run,calls}=fixture()
  await run(draw)
  m.confirmDiscard=()=>new Promise(()=>{})
  const pending=run({action:'open',path:'other.svg'})
  await new Promise(resolve=>setImmediate(resolve))
  m.stopTurn(7)
  assert.equal(m.s.aiWriteLock,false)
  assert.equal((await pending).code,'TURN_STOPPED')
  assert.equal(calls.filter(x=>x.action==='load').length,0)
})

function handStroke(m,id){
  const stroke={id,type:'path',stroke:'#16a34a',fill:'none',strokeWidth:6,d:'M600 400L606 412'}
  m.commit({...m.doc,objects:[...m.doc.objects,stroke]},'pen')
  return m.doc.objects.at(-1)
}
test('可恢复错误后插入手绘，同轮重试的全部 AI 修改一次撤销和重做',async()=>{
  const {m,run}=fixture()
  const original=handStroke(m,'original')
  assert.ok((await run({action:'remove',id:original.id})).success)
  assert.ok((await run(draw)).success)
  assert.equal(m.s.aiWriteLock,true)
  assert.equal((await run({action:'remove',id:'missing'})).code,'TARGET_NOT_FOUND')
  assert.equal(m.s.aiWriteLock,false)
  const first=handStroke(m,'first'),second=handStroke(m,'second')
  assert.ok((await run(draw)).success)
  const all=m.doc.objects
  assert.equal(all.length,4)
  m.syncTurn({id:7,active:false})
  m.undo();assert.deepEqual(m.doc.objects,[original,first,second])
  m.redo();assert.deepEqual(m.doc.objects,all)
  m.undo();m.undo();assert.deepEqual(m.doc.objects,[original,first])
  m.undo();assert.deepEqual(m.doc.objects,[original])
  m.redo();m.redo();assert.deepEqual(m.doc.objects,[original,first,second])
  m.redo();assert.deepEqual(m.doc.objects,all)
  assert.equal(m.s.canRedo,false)
})

test('撤销失败前的 AI 步后手绘占用原位置，同轮重试不得覆盖手绘历史',async()=>{
  const {m,run}=fixture()
  assert.ok((await run(draw)).success)
  assert.equal((await run({action:'remove',id:'missing'})).code,'TARGET_NOT_FOUND')
  m.undo()
  const stroke=handStroke(m,'branch')
  assert.equal(m.s.canRedo,false)
  assert.ok((await run(draw)).success)
  m.syncTurn({id:7,active:false})
  m.undo();assert.deepEqual(m.doc.objects,[stroke])
  m.undo();assert.deepEqual(m.doc.objects,[])
})

test('同轮两次失败接手，撤销 AI 保留手改和手绘，已撤销的笔不回流',async()=>{
  const {m,run}=fixture()
  const original=handStroke(m,'original')
  assert.ok((await run({action:'update',id:original.id,changes:{stroke:'#abcdef'}})).success)
  assert.equal((await run({action:'remove',id:'missing'})).code,'TARGET_NOT_FOUND')
  m.updateObject(original.id,{strokeWidth:3})
  const first=handStroke(m,'first')
  assert.ok((await run(draw)).success)
  assert.equal((await run({action:'remove',id:'missing'})).code,'TARGET_NOT_FOUND')
  const second=handStroke(m,'second')
  handStroke(m,'discarded')
  m.undo()
  assert.ok(m.s.canRedo)
  assert.ok((await run(draw)).success)
  assert.equal(m.s.canRedo,false)
  const all=m.doc.objects
  assert.equal(all.length,5)
  m.syncTurn({id:7,active:false})
  const edited={...original,strokeWidth:3}
  m.undo();assert.deepEqual(m.doc.objects,[edited,first,second])
  m.undo();assert.deepEqual(m.doc.objects,[edited,first])
  m.undo();assert.deepEqual(m.doc.objects,[edited])
  m.undo();assert.deepEqual(m.doc.objects,[original])
  for(let i=0;i<4;i++)m.redo()
  assert.deepEqual(m.doc.objects,all)
})

function mockObservation(t){
  const mocks={
    DOMParser:class{parseFromString(xml){
      const children=Array.from(xml.matchAll(/<circle\b/g),()=>({getBBox:()=>({x:35,y:25,width:10,height:10})}))
      return {documentElement:{localName:'svg',children,cloneNode:()=>({setAttribute(){}})}}
    }},
    document:{body:{append(){}},createElement:tag=>tag==='canvas'?
      {getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>'data:image/png;base64,AA=='}:
      {style:{},attachShadow:()=>({append(){}}),remove(){}}},
    Image:class{async decode(){}},
    XMLSerializer:class{serializeToString(){return '<svg/>'}}
  }
  for(const [key,value] of Object.entries(mocks)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key]})
  }
}

for(const closed of [true,false])test('DR05 同轮观察不得重开'+(closed?'已关闭标签':'已收起侧栏')+'，新轮仍可展示',async t=>{
  mockObservation(t)
  const {m,run,calls}=fixture()
  m.visibility(true)
  assert.ok((await run({action:'read'})).success)
  // Collapsing the sidebar keeps the tab mounted without a close event.
  if(closed)m.visibility(false)
  calls.length=0
  for(const args of [draw,{action:'read'},{action:'save'}]){
    const result=await run(args)
    assert.ok(result.success,result.error)
    assert.equal(m.s.visible,!closed)
  }
  const job={turnId:7,turn:m.snapshot(),args:{action:'state',full:true}}
  const result=await m.run(job)
  assert.ok(result.success,result.error)
  assert.equal(result.objects[0].r,5)
  assert.equal(result.visible,!closed)
  assert.equal(calls.some(c=>c.action==='view'&&c.visible&&closed),false)
  // client.js opens the host tab for successful state jobs, even if mounted.
  assert.equal(job.args.action,'read')
  m.syncTurn({id:7,active:false})
  const reopen={turnId:8,turn:m.snapshot(),args:{action:'state'}}
  assert.equal((await m.run(reopen)).visible,true)
  assert.equal(reopen.args.action,'state')
  assert.equal(m.doc.objects.length,1)
})

test('DR05 客户端关闭后同轮 state 完成不调用 openTabIn，新轮展示只调用一次',async t=>{
  mockObservation(t)
  const {build}=await import('esbuild')
  const js=await build({entryPoints:['client.js'],bundle:true,write:false})
  t.mock.timers.enable({apis:['setTimeout']})
  const slots={},opened=[],acks=[]
  let close,cleanup,turnId=7
  const react={useEffect:f=>{cleanup=f()}}
  const ctx={effect:f=>f(),slots:{inject:(name,f)=>f(),register:({name},fn)=>{slots[name]=fn}},
    sidebarRightTabs:{register(){}},sidebarRight:{
      registerCloseHandler:(_,handler)=>{close=handler},
      openTabIn:sid=>opened.push(sid)
    }}
  const loader={load:({factory})=>factory(()=>react).apply(ctx)}
  new Function('window',js.outputFiles[0].text)({__ModuleLoader__:loader})
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const req=JSON.parse(opts.body)
    if(req.action==='ack')acks.push(req.result)
    const reply=req.action==='poll'?{id:String(acks.length+1),turnState:{id:turnId},args:{action:'state'}}:{claimed:true}
    return {ok:true,json:async()=>reply}
  })
  const flush=()=>new Promise(resolve=>setImmediate(resolve))
  slots['conversation.session.header.actions']({sessionId:'dr05'})
  t.after(()=>cleanup())
  await flush()
  assert.deepEqual(opened,['dr05'])
  close('dr05')
  t.mock.timers.tick(700);await flush()
  assert.equal(acks[1]?.success,true)
  assert.equal(acks[1].visible,false)
  assert.deepEqual(opened,['dr05'])
  turnId++
  t.mock.timers.tick(700);await flush()
  assert.equal(acks[2]?.visible,true)
  assert.deepEqual(opened,['dr05','dr05'])
})

test('DR05 首次 state 预览生成期间手动关闭，迟到结果不展开',async t=>{
  mockObservation(t)
  const {m}=fixture()
  m.visibility(true)
  const job={turnId:7,turn:m.snapshot(),args:{action:'state'}}
  const pending=m.run(job)
  m.visibility(false)
  const result=await pending
  assert.ok(result.success,result.error)
  assert.equal(result.visible,false)
  assert.equal(job.args.action,'read')
  assert.equal(m.s.visible,false)
})
