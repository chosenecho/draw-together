import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderSidebar, findAll, textOf, labelOf, buttons, footerOf, viewButtons} from './ui-test-harness.mjs'

test('AI state does not expose legacy script controls', () => {
  const {tree} = renderSidebar({aiStatus:'busy', aiWriteLock:true, aiOperation:'script', aiNotice:'正在处理画布'})
  const footer = footerOf(tree)
  assert.deepEqual(buttons(footer).map(labelOf), ['停止', ...viewButtons])
  assert.equal(buttons(footer).find(b => labelOf(b) === '停止').props.disabled, false)
  assert.equal(findAll(tree, n => n.props?.className === 'dd-ai-controls').length, 0)
  assert.doesNotMatch(textOf(tree), /暂停|继续|跳过|倍速|速度/)
})

test('selection and rename UI are removed while file selection remains available', () => {
  const {tree} = renderSidebar({selected:['o1'], aiStatus:'done'})
  const labels = buttons(tree).map(labelOf)
  assert.equal(labels.includes('选择'), false)
  assert.equal(labels.includes('让AI修改'), false)
  assert.equal(labels.includes('删除选中对象'), false)
  assert.equal(labels.includes('重命名作品'), false)
  assert.equal(findAll(tree, n => n.props?.className === 'dd-selection').length, 0)
})

test('editing tools remain available when no AI write lock is active', () => {
  const {tree} = renderSidebar({aiStatus:'', aiWriteLock:false, canUndo:true, canRedo:true})
  for (const name of ['撤销','重做','画笔','橡皮擦','形状','文字','平移','保存作品','更多操作']) {
    const control = buttons(tree).find(b => labelOf(b) === name || labelOf(b)?.startsWith(name+'（'))
    assert.ok(control, 'toolbar button exists: ' + name)
    assert.equal(control.props.disabled, false, name + ' is enabled')
  }
})

test('AI observation keeps hand tools enabled, while the write lock disables edits', () => {
  const observing = renderSidebar({aiStatus:'busy', aiWriteLock:false})
  for (const name of ['画笔','橡皮擦','形状','文字','平移']) {
    assert.equal(buttons(observing.tree).find(b => labelOf(b) === name)?.props.disabled, false, name + ' remains enabled')
  }
  const locked = renderSidebar({aiStatus:'busy', aiWriteLock:true})
  for (const name of ['画笔','橡皮擦','形状','文字']) {
    assert.equal(buttons(locked.tree).find(b => labelOf(b) === name)?.props.disabled, true, name + ' is disabled')
  }
  assert.equal(buttons(locked.tree).find(b => labelOf(b) === '平移')?.props.disabled, false, 'toolbar pan remains available')
  assert.equal(buttons(footerOf(locked.tree)).find(b => labelOf(b) === '停止')?.props.disabled, false, 'stop remains enabled')
})

test('property controls follow the active tool', () => {
  for (const [tool, color, size] of [
    ['pen', true, true], ['erase', false, true], ['rect', true, true], ['text', true, false], ['pan', false, false],
  ]) {
    const {tree} = renderSidebar({tool})
    const properties = findAll(tree, n => n.props?.className === 'dd-properties')
    assert.equal(properties.length, color || size ? 1 : 0, tool + ' property bar visibility')
    assert.equal(findAll(tree, n => n.type === 'input' && n.props['aria-label'] === '颜色').length, color ? 1 : 0)
    assert.equal(findAll(tree, n => n.type === 'input' && n.props['aria-label'] === '笔画粗细').length, size ? 1 : 0)
  }
})

test('save conflict preserves a local-change notice and offers Save As', () => {
  const ui = renderSidebar({saveConflict: true, displayName: '草稿.svg'})
  assert.match(textOf(ui.tree), /保存冲突，本地修改仍在/)
  const notice = findAll(ui.tree, n => n.props?.className === 'dd-notice')[0]
  const saveAs = buttons(notice).find(b => labelOf(b) === '另存为')
  assert.ok(saveAs)
  saveAs.props.onClick()
  ui.rerender()
  assert.ok(findAll(ui.getTree(), n => n.props?.['aria-label'] === '另存为').length > 0)
})

test('text tool creates on blank canvas and keeps double click for editing an existing label', () => {
  const doc={width:1200,height:800,version:1,objects:[{id:'label',type:'text',x:30,y:40,text:'初稿',fontSize:28,stroke:'none',fill:'#222',strokeWidth:0}]}
  const ui=renderSidebar({tool:'text'},{doc})
  const workspace=ui.fakes.find(el=>el.className==='dd-workspace')
  const main=()=>findAll(ui.getTree(),n=>n.type==='main'&&n.props.className==='dd-workspace')[0]
  const label=findAll(ui.getTree(),n=>n.type==='text'&&n.props['data-id']==='label')[0]
  main().props.onPointerDown({
    button:0,clientX:30,clientY:40,pointerId:1,currentTarget:workspace,
    target:{closest:selector=>selector==='text[data-id]'?label:selector==='[data-canvas]'?{}:null},
  })
  assert.equal(findAll(ui.getTree(),n=>n.props?.role==='dialog').length,0)

  label.props.onDoubleClick({stopPropagation(){},currentTarget:workspace})
  ui.rerender()
  assert.equal(findAll(ui.getTree(),n=>n.props?.role==='dialog')[0].props['aria-label'],'编辑文字')

  const blank=renderSidebar({tool:'text'})
  const blankWorkspace=blank.fakes.find(el=>el.className==='dd-workspace')
  findAll(blank.getTree(),n=>n.type==='main'&&n.props.className==='dd-workspace')[0].props.onPointerDown({
    button:0,clientX:300,clientY:200,pointerId:1,currentTarget:blankWorkspace,
    target:{closest:selector=>selector==='[data-canvas]'?{}:null},
  })
  blank.rerender()
  assert.equal(findAll(blank.getTree(),n=>n.props?.role==='dialog')[0].props['aria-label'],'文字')
})

test('panel shortcuts save and zoom while text inputs keep browser editing keys', () => {
  const ui = renderSidebar()
  const panel = findAll(ui.tree, n => n.type === 'section' && n.props.className === 'dsh-drawing')[0]
  const key = (props = {}) => panel.props.onKeyDown({key:'s',code:'KeyS',ctrlKey:true,metaKey:false,preventDefault(){this.prevented=true},stopPropagation(){},target:{},...props})
  key()
  assert.deepEqual(ui.calls, [{save:true}])
  key({key:'+',code:'Equal'})
  ui.rerender()
  assert.equal(textOf(findAll(footerOf(ui.getTree()), n => n.type === 'span' && /^\d+%$/.test(textOf(n)))[0]), '68%')
  key({key:'0',code:'Digit0'})
  ui.rerender()
  assert.equal(textOf(findAll(footerOf(ui.getTree()), n => n.type === 'span' && /^\d+%$/.test(textOf(n)))[0]), '100%')
  const inputEvent={key:'s',code:'KeyS',ctrlKey:true,target:{matches:selector=>selector==='input,textarea'},preventDefault(){this.prevented=true}}
  panel.props.onKeyDown(inputEvent)
  assert.equal(inputEvent.prevented, undefined)
})

test('Escape cancels an unfinished hand and closes an open overlay', () => {
  const ui = renderSidebar()
  const panel = findAll(ui.tree, n => n.type === 'section' && n.props.className === 'dsh-drawing')[0]
  const workspace = ui.fakes.find(el => el.className === 'dd-workspace')
  const pointerTarget = {closest: () => ({})}
  panel.props.onKeyDown({key:'Escape',target:panel,stopPropagation(){}})
  buttons(ui.tree).find(b => labelOf(b) === '更多操作').props.onClick({currentTarget:{focus(){}}})
  ui.rerender()
  assert.ok(findAll(ui.getTree(), n => n.props?.className === 'dd-pop').length > 0)
  const latestPanel = findAll(ui.getTree(), n => n.type === 'section' && n.props.className === 'dsh-drawing')[0]
  latestPanel.props.onKeyDown({key:'Escape',target:latestPanel,stopPropagation(){}})
  ui.rerender()
  assert.equal(findAll(ui.getTree(), n => n.props?.className === 'dd-pop').length, 0)

  latestPanel.props.onKeyDown({key:'Escape',target:latestPanel,stopPropagation(){}})
  const currentWorkspace = findAll(ui.getTree(), n => n.type === 'main' && n.props.className === 'dd-workspace')[0]
  currentWorkspace.props.onPointerDown({button:0,clientX:350,clientY:250,pointerId:1,currentTarget:workspace,target:pointerTarget})
  assert.deepEqual(ui.lifecycle.at(-1), {beginHand:true})
  findAll(ui.getTree(), n => n.type === 'section' && n.props.className === 'dsh-drawing')[0].props.onKeyDown({key:'Escape',target:panel,stopPropagation(){}})
  assert.deepEqual(ui.lifecycle.at(-1), {endHand:true})
})

test('Stop calls the model and remains available while the AI owns the canvas', () => {
  const ui = renderSidebar({aiStatus:'busy', aiWriteLock:true})
  const stop = buttons(footerOf(ui.tree)).find(b => labelOf(b) === '停止')
  assert.ok(stop)
  stop.props.onClick()
  assert.deepEqual(ui.lifecycle.at(-1), {stopTurn:true})
})

test('file menu keeps SVG and canvas-sized PNG export for the current work', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const previousDocument=globalThis.document,previousImage=globalThis.Image
  const createObjectURL=URL.createObjectURL,revokeObjectURL=URL.revokeObjectURL
  const blobs=[],downloads=[]
  let drawn=0,pngCanvas
  URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:test-'+blobs.length}
  URL.revokeObjectURL=()=>{}
  globalThis.document={
    addEventListener(){},removeEventListener(){},
    createElement(tag){
      if(tag==='canvas')return pngCanvas={
        width:0,height:0,
        getContext(){return {drawImage(){drawn++}}},
        toBlob(callback,type){callback(new Blob(['png'],{type}))},
      }
      return {href:'',download:'',click(){downloads.push({href:this.href,name:this.download})}}
    },
  }
  globalThis.Image=class {
    set src(value){this.source=value;this.onload?.()}
  }
  try {
    const doc={width:1200,height:800,version:1,objects:[{id:'o1',type:'circle',x:10,y:11,r:8,stroke:'#222222',fill:'none',strokeWidth:4}]}
    const ui=renderSidebar({displayName:'作品.svg',dirty:false},{doc})
    const openFileMenu=()=>{
      buttons(ui.getTree()).find(b=>labelOf(b)==='更多操作').props.onClick({currentTarget:{}})
      ui.rerender()
    }
    openFileMenu()
    buttons(ui.getTree()).find(b=>labelOf(b)==='导出 SVG').props.onClick()
    const svg=await blobs[0].text()
    assert.match(svg,/<svg[^>]*viewBox="0 0 1200 800"[^>]*width="1200"/)
    assert.doesNotMatch(svg,/dd-(?:notice|selection)|onclick/i)
    assert.deepEqual(downloads[0],{href:'blob:test-1',name:'作品.svg'})

    ui.rerender()
    openFileMenu()
    buttons(ui.getTree()).find(b=>labelOf(b)==='导出 PNG').props.onClick()
    assert.equal(drawn,1)
    assert.deepEqual([pngCanvas.width,pngCanvas.height],[1200,800])
    assert.equal(blobs[2].type,'image/png')
    assert.deepEqual(downloads[1],{href:'blob:test-3',name:'作品.png'})
    t.mock.timers.tick(1000)
  } finally {
    URL.createObjectURL=createObjectURL
    URL.revokeObjectURL=revokeObjectURL
    globalThis.document=previousDocument
    globalThis.Image=previousImage
    t.mock.timers.reset()
  }
})

test('open dialog searches workspace works and recent works reopen from the file menu', async () => {
  const opened=[]
  const works=[
    {path:'drawings/apple.svg',modified:null},
    {path:'drawings/boat.svg',modified:null},
  ]
  const ui=renderSidebar({displayName:'当前.svg'},{
    model:{call:async action=>{assert.equal(action,'list');return {works,skipped:0}},open:async path=>{opened.push(path)}},
  })
  const openMenu=()=>{
    buttons(ui.getTree()).find(b=>labelOf(b)==='更多操作').props.onClick({currentTarget:{focus(){}}})
    ui.rerender()
  }
  openMenu()
  buttons(ui.getTree()).find(b=>labelOf(b)==='打开作品').props.onClick()
  ui.rerender()
  await new Promise(resolve=>setImmediate(resolve))
  ui.rerender()

  const search=findAll(ui.getTree(),n=>n.type==='input'&&n.props['aria-label']==='搜索作品')[0]
  search.props.onChange({target:{value:'boat'}})
  ui.rerender()
  const results=findAll(ui.getTree(),n=>n.type==='button'&&String(n.props.title||'').startsWith('drawings/'))
  assert.deepEqual(results.map(n=>n.props.title),['drawings/boat.svg'])
  results[0].props.onDoubleClick()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(opened,['drawings/boat.svg'])

  const recent=renderSidebar({recent:[{path:'drawings/recent.svg',name:'recent.svg',thumbnail:''}]},{
    model:{open:async path=>{opened.push(path)}},
  })
  buttons(recent.getTree()).find(b=>labelOf(b)==='更多操作').props.onClick({currentTarget:{focus(){}}})
  recent.rerender()
  findAll(recent.getTree(),n=>n.props?.className==='dd-recent')[0].props.onClick()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(opened.at(-1),'drawings/recent.svg')
})

test('Undo and Redo shortcuts honor the drawing lock and focused text inputs',()=>{
 for(const locked of [true,false]){
  const ui=renderSidebar({aiWriteLock:locked,canUndo:true,canRedo:true})
  const panel=findAll(ui.tree,n=>n.type==='section'&&n.props.className==='dsh-drawing')[0]
  const key=(key,shiftKey=false,input=false)=>panel.props.onKeyDown({
   key,ctrlKey:true,shiftKey,target:{matches:()=>input},preventDefault(){}
  })
  key('z')
  key('y')
  key('z',true)
  key('y',false,true)
  assert.deepEqual(ui.calls,locked?[]:[{undo:true},{redo:true},{redo:true}])
 }
})
