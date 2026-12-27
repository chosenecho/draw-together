import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,realpath,rm,symlink} from 'node:fs/promises'
import {basename,dirname,join,resolve,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {createDocument,toSVG,fromSVG} from './model.mjs'
import {fixture} from './host-fixture.mjs'
import {renderSidebar,findAll,buttons,labelOf,textOf} from './ui-test-harness.mjs'
import {setImmediate as flush} from 'node:timers/promises'

async function setup(t,extra='B-extra'){
 const temp=await realpath(await mkdtemp(join(tmpdir(),'drawing-')))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const [A,B,P,U]=['A',extra,'private','ungranted'].map(n=>join(temp,n))
 for(const p of [A,B,P,U])await mkdir(p)
 const alias=join(temp,'alias')
 await symlink(P,alias,process.platform==='win32'?'junction':'dir')
 const env={id:'e',resources:[A,B,U,alias].map(path=>({kind:'dir',path}))}
 const policy={mode:'workspace-write',workspaceRoot:A,additionalWritableRoots:[P,B,alias]}
 const registry={resolveBySession:sid=>sid==='A'?{defaultEnvironmentId:'e'}:null,
  environments:{get:id=>id==='e'?env:null}}
 const rows=new Map(),files=new Map(),writes=[]
 const fs={
  resolve:(name,opts)=>resolve(opts?.cwd??A,name),
  contains:(parent,file)=>file.startsWith(parent+sep),
  stat:async p=>files.get(p),
  readBytes:async p=>Buffer.from(files.get(p).text),
  listDir:async dir=>[...files].filter(([p])=>dirname(p)===dir).map(([target,e])=>({...e,target,name:basename(target)})),
  writeText:async (p,text,intent,signal,actual)=>{
   assert.equal(actual,policy)
   assert.equal(intent.kind,files.has(p)?'replaceIfVersion':'createIfAbsent')
   writes.push(p)
   const entry={type:'file',version:'1:2:3:4:5',size:Buffer.byteLength(text),text}
   files.set(p,entry)
   return entry
  }
 }
 function start(){
  const h=fixture(t,{fs,rows,scopeOf:sessionId=>({sessionId,roots:[{host:{kind:'local'},rootDir:A}]})})
  h.ctx.get=name=>({workspaceRegistry:registry,sandboxPolicy:{resolve:()=>policy}})[name]
  return h
 }
 return {A,B,P,env,policy,files,writes,start,rows,h:start()}
}

test('alpha directory intersection excludes private grants, ungranted resources and redirected paths',async t=>{
 const {h,A,B,P,writes}=await setup(t)
 const list=await h.run('list')
 assert.deepEqual(list.roots,[A,B])
 assert.ok(!JSON.stringify(list).includes(P))
 for(const args of [{path:'x.svg'},{path:'B-extra/x.svg'},{root:A,path:'B-extra/x.svg'},
  {root:A,path:join(B,'x.svg')},{root:P,path:'x.svg'},{path:join(P,'x.svg')},{root:B,path:'../x.svg'}]){
  await assert.rejects(h.send('copy',args),/目录|路径/)
 }
 assert.ok((await h.run('save',{path:'B-extra/x.svg'})).error)
 assert.equal(h.host.peek('A').model.s.path,'')
 assert.deepEqual(writes,[])
})

test('alpha tool saves exact paths and keeps equal file names and versions separate through preview and reopen',async t=>{
 const {h,A,B,files,writes,rows}=await setup(t)
 const path='same.svg'
 assert.equal((await h.run('save',{root:A,path})).root,A)
 assert.equal((await h.run('save',{path:join(B,path)})).root,B)
 assert.deepEqual(writes,[join(A,path),join(B,path)])
 assert.deepEqual((await h.run('list')).works.map(w=>[w.root,w.path]),[[A,path],[B,path]])
 assert.equal((await h.run('open',{root:A,path})).root,A)
 h.end(1)
 const view=await h.send('snapshot')
 assert.deepEqual(view.state.recent.map(r=>r.root),[A,B])
 await h.send('load',{root:B,path})
 files.get(join(A,path)).version='1:2:3:4:6'
 await h.send('save')
 assert.equal(writes.at(-1),join(A,path))
 const saved=JSON.parse(rows.get('A').data)
 assert.equal(saved.baseline.root,A)
 await h.send('open',{path:join(B,path)})
 await assert.rejects(h.send('copy',{root:A,path:join(A,'same.svg')}))
 assert.equal(h.host.peek('A').model.s.root,B)
})

test('alpha read-only retains extra-root artwork and draft, removal and changed primary never redirect saves',async t=>{
 const {h,A,B,policy,env,writes,start,rows}=await setup(t)
 const path='drawings/same.svg'
 await h.send('snapshot')
 await h.send('new',{root:B})
 await h.send('copy',{root:A,path})
 await h.send('copy',{root:B,path})
 policy.mode='read-only'
 await h.send('open',{root:B,path})
 await h.send('commit',{objects:[{type:'circle',id:'c',x:1,y:1,r:3,fill:'none',stroke:'#000',strokeWidth:1}]})
 await assert.rejects(h.send('save'),/只读/)
 assert.equal(JSON.parse(rows.get('A').data).root,A)
 const other=start()
 const {state}=await other.send('snapshot')
 assert.equal(state.root,B)
 assert.equal(state.recovered,true)
 assert.deepEqual(state.recent.map(r=>r.root),[B,A])
 policy.mode='workspace-write'
 env.resources.reverse()
 await other.send('save')
 assert.equal(writes.at(-1),join(B,path))
 env.resources=[{kind:'dir',path:A}]
 await assert.rejects(other.send('save'),/目录/)
 await other.send('open',{root:A,path})
 env.resources=[{kind:'dir',path:B}]
 await assert.rejects(other.send('save'),/目录/)
 assert.deepEqual(writes,[join(A,path),join(B,path),join(B,path)])
})

test('alpha unbound browser drafts require explicit Save As and reject foreign session roots',async t=>{
 const {h,A,B,writes}=await setup(t)
 h.end(1)
 const {doc}=await h.send('snapshot')
 const input={format:2,sid:'A',document:doc,path:'a.svg',displayName:'a.svg'}
 await assert.rejects(h.send('restore',{input:{...input,sessionRoot:B,root:A}}),/工作区/)
 await h.send('restore',{input})
 await assert.rejects(h.send('save'),/目录/)
 await h.send('copy',{root:B,path:'drawings/b.svg'})
 assert.deepEqual(writes,[join(B,'drawings/b.svg')])
})

test('alpha gallery, new and Save As show a folder selector only for multiple roots',async()=>{
 for(const roots of [['A'],['A','B']])for(const name of ['打开作品','新建作品','另存为']){
  const calls=[]
  const ui=renderSidebar({root:'A'},{model:{
   call:async()=>({roots,works:roots.map(root=>({root,path:'same.svg'}))}),
   newDocument:root=>calls.push(root),open:(path,root)=>calls.push(root),saveAs:(path,root)=>calls.push(root)
  }})
  const click=name=>buttons(ui.getTree()).find(b=>labelOf(b)===name).props.onClick({currentTarget:{}})
  click('更多操作');ui.rerender();click(name);ui.rerender();await flush()
  const pick=findAll(ui.rerender(),n=>n.type==='select')
  assert.equal(pick.length,roots.length-1)
  if(pick.length){
   pick[0].props.onChange({target:{value:'B'}})
   const tree=ui.rerender()
   if(name==='打开作品')findAll(tree,n=>n.props?.title==='same.svg')[0].props.onDoubleClick()
   if(name==='新建作品')buttons(tree).filter(b=>labelOf(b)===name).at(-1).props.onClick()
   if(name==='另存为'){
    findAll(tree,n=>n.props?.['aria-label']==='另存为'&&n.type==='input')[0].props.ref.current.value='x'
    await findAll(tree,n=>n.type==='form')[0].props.onSubmit({preventDefault(){}})
   }
   assert.deepEqual(calls,['B'])
  }
 }
})

test('alpha revocation between version check and write blocks the original and stale directory prefixes',async t=>{
 const {h,A,B,writes,env,policy}=await setup(t)
 await h.send('snapshot')
 await h.send('new',{root:B})
 await h.send('save')
 const stat=h.ctx.fs.stat
 h.ctx.fs.stat=async file=>{
  const value=await stat(file)
  policy.additionalWritableRoots=[]
  return value
 }
 await assert.rejects(h.send('save'),/目录/)
 assert.equal(writes.length,1)
 assert.equal(h.host.peek('A').model.s.root,B)
 env.resources=[{kind:'dir',path:A}]
 await h.send('new',{root:A})
 await assert.rejects(h.send('copy',{root:A,path:'B-extra/stale.svg'}),/目录/)
 assert.equal(writes.length,1)
})


const sketchA = '/workspace/A/初稿', sketchB = '/workspace/B/初稿'
const sameDrawing = 'drawings/same.svg'
function drawingPanel(t, roots, state = {}, actions = {}) {
  const operations = []
  const ui = renderSidebar({
    root: sketchB, path: sameDrawing, displayName: 'same.svg', dirty: true,
    recent: [sketchB, sketchA].map(root => ({root, path:sameDrawing, name:'same.svg'})),
    ...state,
  }, {model:{
    call: async action => {
      if (action === 'roots') return {roots:[...roots]}
      assert.equal(action, 'list')
      return {roots:[...roots], works:roots.map(root => ({root, path:sameDrawing}))}
    },
    open: (path, root) => operations.push(['open', root, path]),
    newDocument: root => operations.push(['new', root]),
    saveAs: (path, root) => operations.push(['copy', root, path]),
    ...actions,
  }})
  t.after(() => ui.unmount())
  const all = predicate => findAll(ui.rerender(), predicate)
  const byClass = name => all(n => n.props.className === name)[0]
  const tag = type => all(n => n.type === type)[0]
  const click = name => buttons(ui.rerender()).find(b => labelOf(b) === name).props.onClick({currentTarget:{focus(){}}})
  const show = async name => {
    click('更多操作')
    click(name)
    ui.rerender()
    await flush()
    ui.rerender()
  }
  const choose = value => tag('select').props.onChange({target:{value}})
  return {ui, operations, all, byClass, tag, click, show, choose}
}

test('gallery browsing keeps the source, clears selection and never opens the other same-name drawing on cancel', async t => {
  const {ui, operations, all, byClass, tag, click, show, choose} = drawingPanel(t, [sketchA, sketchB])
  const doc = ui.m.doc
  await show('打开作品')
  assert.equal(tag('select').props['aria-label'], '浏览目录')
  assert.deepEqual(all(n => n.type === 'option').map(textOf), ['A/初稿', 'B/初稿'])
  assert.match(textOf(byClass('dd-origin')), /B\/初稿 .*same.svg/)
  const card = () => all(n => n.type === 'button' && n.props.title === sameDrawing)[0]
  const first = card()
  first.props.onClick()
  assert.equal(card().props['aria-pressed'], true)
  byClass('dd-gallery').props.onKeyDownCapture({key:'ArrowDown', target:{tagName:'SELECT'}, preventDefault:assert.fail})
  choose(sketchA)
  assert.match(textOf(byClass('dd-source')), /B\/初稿 .*same.svg/)
  assert.match(card().props['aria-label'], /^A\/初稿/)
  assert.notEqual(first.props.key, card().props.key)
  assert.equal(card().props['aria-pressed'], false)
  click('取消')
  assert.equal(tag('select'), undefined)
  assert.deepEqual(operations, [])
  assert.equal(ui.m.doc, doc)
  assert.deepEqual([ui.s.root, ui.s.path, ui.s.dirty], [sketchB, sameDrawing, true])
  click('更多操作')
  assert.deepEqual(all(n => n.props.className === 'dd-recent').map(n => textOf(n).includes('B/初稿')), [true,false])
})

test('recovered conflict names the original and keeps autosave paused when cancelling a copy', async t => {
  const {operations, byClass, click, choose, tag} = drawingPanel(t, [sketchB, sketchA], {saveConflict:true, recovered:true})
  assert.match(textOf(byClass('dd-notice')), /B\/初稿 .*same.svg.*已恢复草稿/)
  click('另存为')
  await flush()
  assert.equal(tag('select').props['aria-label'], '副本目录')
  assert.equal(tag('select').props.value, sketchB)
  choose(sketchA)
  assert.match(textOf(byClass('dd-source')), /B\/初稿/)
  click('取消')
  assert.equal(textOf(byClass('dd-status')), '自动保存已暂停')
  assert.match(textOf(byClass('dd-notice')), /B\/初稿/)
  assert.deepEqual(operations, [])
})

test('removed source never redirects gallery, new or copy even with only one remaining folder', async t => {
  for (const name of ['打开作品','新建作品','另存为']) {
    const {operations, tag, show, choose, byClass} = drawingPanel(t, [sketchA])
    await show(name)
    assert.equal(tag('select').props.value, '')
    assert.match(textOf(byClass('dd-folder')), /目录不可用/)
    assert.equal(byClass('dd-grid'), undefined)
    assert.deepEqual(operations, [])
    choose(sketchA)
    assert.equal(tag('select').props.value, sketchA)
    assert.match(textOf(byClass('dd-source')), /B\/初稿/)
  }
})

test('revoked copy destination leaves the typed name intact and requires an explicit new choice', async t => {
  const roots = [sketchA,sketchB], attempts = []
  const {show, tag, choose, ui} = drawingPanel(t, roots, {}, {
    saveAs: async (name, root) => {
      attempts.push([name,root])
      if (!roots.includes(root)) throw Error('作品目录不可用')
    },
  })
  await show('另存为')
  choose(sketchA)
  tag('input').props.ref.current.value = 'copy.svg'
  roots.shift()
  const submit = () => tag('form').props.onSubmit({preventDefault(){}})
  await submit()
  assert.equal(tag('select').props.value, '')
  assert.equal(tag('input').props.ref.current.value, 'copy.svg')
  await submit()
  assert.deepEqual(attempts, [['copy.svg',sketchA]])
  assert.equal(ui.s.root, sketchB)
  choose(sketchB)
  await submit()
  assert.deepEqual(attempts, [['copy.svg',sketchA],['copy.svg',sketchB]])
})

function seedPlanet(files,file){
 const text=toSVG(createDocument())
 files.set(file,{type:'file',version:'1:2:3:4:5',size:Buffer.byteLength(text),text})
 return text
}
const pen={type:'circle',id:'ink',x:12,y:15,r:4,fill:'none',stroke:'#000',strokeWidth:1}

test('gallery selects an existing namesake child, autosaves and restores its exact binding',async t=>{
 const {h,A,B,files,writes,start,env}=await setup(t,'B')
 const path=basename(B)+'/星球.svg',file=join(A,path),other=join(B,'星球.svg')
 files.set(dirname(file),{type:'directory'})
 seedPlanet(files,file)
 const original=seedPlanet(files,other)
 const {works}=await h.send('list')
 const entry=works.find(w=>w.root===A&&w.path===path)
 assert.ok(entry)
 assert.equal(works.length,2)
 await assert.rejects(h.send('open',{path}),/目录/)
 await assert.rejects(h.send('new',{root:A,path}),/路径/)
 await assert.rejects(h.send('open',{root:A,path:basename(B)+'/不存在.svg'}),/找不到/)
 assert.equal(h.host.peek('A').model.s.path,'')
 await assert.rejects(h.send('copy',{root:A,path:basename(B)+'/副本.svg'}),/目录/)
 assert.ok((await h.run('save',{path:join(A,basename(B),'新.svg')})).error)
 assert.deepEqual(writes,[])
 h.end(1)
 await h.send('load',entry)
 await h.send('open',entry)
 await h.send('load',{root:B,path:'星球.svg'})
 env.resources.reverse()
 await h.send('commit',{objects:[pen],source:'pen'})
 await t.waitFor(()=>assert.ok(writes.length===1&&!h.host.peek('A').model.s.dirty))
 assert.deepEqual(fromSVG(files.get(file).text).objects.map(o=>o.id),['ink'])
 const restored=start()
 const {state}=await restored.send('snapshot')
 assert.deepEqual([state.root,state.path],[A,path])
 assert.equal((await restored.run('save')).path,path)
 assert.deepEqual(writes,[file,file])
 assert.equal(files.get(other).text,original)
})

test('a removed listed root cannot become an implicit child even before the first open',async t=>{
 const {h,A,B,env,writes}=await setup(t)
 assert.deepEqual((await h.run('list')).roots,[A,B])
 env.resources=[{kind:'dir',path:A}]
 const path=basename(B)+'/星球.svg'
 await assert.rejects(h.send('copy',{root:A,path}),/目录/)
 assert.ok((await h.run('save',{path})).error)
 assert.deepEqual(writes,[])
})

for(const removed of ['main','extra'])test('removed '+removed+' blocks file access but preserves ink for explicit copy after restart',async t=>{
 const {h,A,B,env,files,writes,start}=await setup(t)
 const [root,destination]=removed==='main'?[A,B]:[B,A]
 const path='星球.svg'
 const original=seedPlanet(files,join(root,path))
 seedPlanet(files,join(destination,path))
 h.end(1)
 await h.send('snapshot')
 await h.send('open',{root,path})
 await h.send('commit',{objects:[pen],source:'pen'})
 env.resources=[{kind:'dir',path:destination}]
 await assert.rejects(h.send('save'),/目录/)
 await assert.rejects(h.send('load',{root,path}),/目录/)
 await h.host.dispose()
 const next=start()
 next.end(1)
 const draft=await next.send('snapshot')
 assert.ok(draft.state.recovered&&draft.state.dirty&&draft.state.canUndo)
 assert.equal(draft.state.root,root)
 await assert.rejects(next.send('save'),/目录/)
 await assert.rejects(next.send('copy',{path:'copy.svg'}),/目录/)
 const copy=join(destination,'drawings','copy.svg')
 await next.send('copy',{root:destination,path:'copy.svg'})
 assert.deepEqual(writes,[copy])
 assert.equal(files.get(join(root,path)).text,original)
 assert.equal(fromSVG(files.get(copy).text).objects[0].id,'ink')
})

test('an ungranted or removed nested root cannot be browsed or opened through its parent',async t=>{
 const {h,A,env,files,writes,policy}=await setup(t)
 const nested=join(A,'nested'),path='nested/星球.svg'
 await mkdir(nested)
 files.set(nested,{type:'directory'})
 seedPlanet(files,join(A,path))
 env.resources.push({kind:'dir',path:nested})
 const list=h.ctx.fs.listDir
 h.ctx.fs.listDir=dir=>{assert.notEqual(dir,nested);return list(dir)}
 assert.deepEqual((await h.send('list')).works,[])
 await assert.rejects(h.send('load',{root:A,path}),/跨目录/)
 policy.additionalWritableRoots.push(nested)
 await h.send('open',{root:nested,path:'星球.svg'})
 env.resources.pop()
 await assert.rejects(h.send('save'),/目录/)
 await assert.rejects(h.send('open',{root:A,path}),/跨目录/)
 assert.deepEqual((await h.send('list')).works,[])
 assert.deepEqual(writes,[])
})

test('a missing environment cannot re-enable a detached session root',async t=>{
 const {h,A,B,env,writes}=await setup(t)
 env.resources=[{kind:'dir',path:B}]
 assert.deepEqual((await h.send('roots')).roots,[B])
 h.ctx.get('workspaceRegistry').resolveBySession=()=>null
 await assert.rejects(h.send('copy',{root:A,path:'lost.svg'}),/目录/)
 await assert.rejects(h.send('list'),/目录/)
 assert.deepEqual(writes,[])
})
