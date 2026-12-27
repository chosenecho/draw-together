import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,realpath,rm,symlink} from 'node:fs/promises'
import {basename,dirname,join,resolve,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {fixture} from './host-fixture.mjs'
import {renderSidebar,findAll,buttons,labelOf} from './ui-test-harness.mjs'
import {setImmediate as flush} from 'node:timers/promises'

async function setup(t){
 const temp=await realpath(await mkdtemp(join(tmpdir(),'drawing-')))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const [A,B,P,U]=['A','B-extra','private','ungranted'].map(n=>join(temp,n))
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
