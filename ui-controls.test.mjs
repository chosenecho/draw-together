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
  for (const name of ['撤销','重做','画笔','橡皮擦','形状','文本框','平移','保存作品','更多操作']) {
    const control = buttons(tree).find(b => labelOf(b) === name || labelOf(b)?.startsWith(name+' '))
    assert.ok(control, 'toolbar button exists: ' + name)
    assert.equal(control.props.disabled, false, name + ' is enabled')
  }
})

test('AI observation keeps hand tools enabled, while the write lock disables edits', () => {
  const observing = renderSidebar({aiStatus:'busy', aiWriteLock:false})
  for (const name of ['画笔','橡皮擦','形状','文本框','平移']) {
    assert.equal(buttons(observing.tree).find(b => labelOf(b) === name)?.props.disabled, false, name + ' remains enabled')
  }
  const locked = renderSidebar({aiStatus:'busy', aiWriteLock:true})
  for (const name of ['画笔','橡皮擦','形状','文本框']) {
    assert.equal(buttons(locked.tree).find(b => labelOf(b) === name)?.props.disabled, true, name + ' is disabled')
  }
  for (const name of ['撤销','重做']) {
    assert.equal(buttons(locked.tree).find(b => labelOf(b)?.startsWith(name + ' '))?.props.disabled, true, name + ' is disabled')
  }
  assert.equal(buttons(locked.tree).find(b => labelOf(b) === '平移')?.props.disabled, false, 'toolbar pan remains available')
  assert.equal(buttons(footerOf(locked.tree)).find(b => labelOf(b) === '停止')?.props.disabled, false, 'stop remains enabled')
})

test('history buttons follow actual history availability and the AI write lock while browsing stays available', () => {
  const historyAt = state => {
    const ui = renderSidebar(state)
    const find = name => buttons(ui.getTree()).find(b => labelOf(b)?.startsWith(name + ' '))
    return { undo: find('撤销'), redo: find('重做') }
  }
  for (const [state, undoDisabled, redoDisabled] of [
    [{ canUndo:false, canRedo:false }, true, true],
    [{ canUndo:true, canRedo:false }, false, true],
    [{ canUndo:false, canRedo:true }, true, false],
    [{ canUndo:true, canRedo:true }, false, false],
    [{ canUndo:true, canRedo:true, aiWriteLock:true }, true, true],
  ]) {
    const buttonsAt = historyAt(state)
    assert.equal(buttonsAt.undo?.props.disabled, undoDisabled, 'undo ' + JSON.stringify(state))
    assert.equal(buttonsAt.redo?.props.disabled, redoDisabled, 'redo ' + JSON.stringify(state))
  }
  const locked = renderSidebar({ aiWriteLock:true, canUndo:true, canRedo:true })
  for (const name of ['平移','缩小','放大','适应画布']) {
    assert.equal(buttons(locked.getTree()).find(b => labelOf(b) === name)?.props.disabled, false, name + ' stays usable')
  }
})

test('property controls follow the active tool', () => {
  for (const [tool, color, size] of [
    ['pen', true, true], ['erase', false, true], ['rect', true, true], ['text', true, false], ['pan', false, false],
  ]) {
    const ui=renderSidebar({tool})
    const trigger=buttons(ui.tree).find(b=>labelOf(b)==='工具属性')
    assert.equal(!!trigger,color||size)
    trigger?.props.onClick({currentTarget:{}})
    const tree=ui.rerender()
    const properties = findAll(tree, n => n.props?.className === 'dd-properties')
    assert.equal(properties.length, color || size ? 1 : 0, tool + ' property bar visibility')
    assert.equal(findAll(tree, n => n.type === 'input' && n.props['aria-label'] === '自定义颜色').length, color ? 1 : 0)
    assert.equal(findAll(tree, n => n.type === 'input' && n.props['aria-label'] === '粗细').length, size ? 1 : 0)
  }
})

test('save conflict preserves a local-change notice and offers Save As', () => {
  const ui = renderSidebar({saveConflict: true, displayName: '草稿.svg'})
  assert.match(textOf(ui.tree), /草稿.svg 已在别处修改/)
  const notice = findAll(ui.tree, n => n.props?.className === 'dd-notice')[0]
  const saveAs = buttons(notice).find(b => labelOf(b) === '另存为')
  assert.ok(saveAs)
  saveAs.props.onClick()
  ui.rerender()
  assert.ok(findAll(ui.getTree(), n => n.props?.['aria-label'] === '另存为').length > 0)
})

test('text tool edits existing labels or creates a box only on pointer up',()=>{
  for(const existing of [false,true]){
    const doc={width:1200,height:800,objects:existing?[{id:'label',type:'text',x:30,y:40,text:'初稿',fontSize:28,stroke:'none',fill:'#222',strokeWidth:0}]:[]}
    const ui=renderSidebar({tool:'text'},{doc})
    const main=findAll(ui.tree,n=>n.type==='main')[0].props
    const event={button:0,clientX:30,clientY:40,currentTarget:ui.fakes.find(el=>el.className==='dd-workspace'),target:{closest:()=>({dataset:{id:existing?'label':null}})}}
    main.onPointerDown(event)
    assert.equal(findAll(ui.rerender(),n=>n.type==='textarea').length,0)
    main.onPointerUp(event)
    const tree=ui.rerender()
    assert.equal(findAll(tree,n=>n.type==='textarea')[0].props.value,existing?'初稿':'')
    assert.equal(findAll(tree,n=>n.props.role==='dialog').length,0)
    assert.equal(findAll(tree,n=>n.props.className==='dd-dock').length,0)
  }
})

test('panel shortcuts save and zoom while text inputs keep browser editing keys', () => {
  const ui = renderSidebar()
  const panel = findAll(ui.tree, n => n.type === 'section' && n.props.className === 'dsh-drawing')[0]
  const key = (props = {}) => panel.props.onKeyDown({key:'s',code:'KeyS',ctrlKey:true,metaKey:false,preventDefault(){this.prevented=true},stopPropagation(){},target:{},...props})
  key()
  assert.deepEqual(ui.calls, [{save:true}])
  key({key:'+',code:'Equal'})
  ui.rerender()
  assert.equal(textOf(findAll(footerOf(ui.getTree()), n => n.type === 'span' && /^\d+%$/.test(textOf(n)))[0]), '62%')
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
  const key=(key,{ctrlKey=true,metaKey=false,shiftKey=false,input=false}={})=>panel.props.onKeyDown({
   key,ctrlKey,metaKey,shiftKey,target:{matches:()=>input},preventDefault(){}
  })
  key('z')
  key('z',{ctrlKey:false,metaKey:true})
  key('z',{shiftKey:true})
  key('z',{ctrlKey:false,metaKey:true,shiftKey:true})
  key('y')
  key('y',{input:true})
  key('z',{ctrlKey:false,metaKey:true,input:true})
  assert.deepEqual(ui.calls,locked?[]:[{undo:true},{undo:true},{redo:true},{redo:true},{redo:true}])
 }
})
