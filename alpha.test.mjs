import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve,dirname,basename,sep} from 'node:path'
import {fixture} from './host-fixture.mjs'
import {listDrawings,readDrawing,writeDrawing} from './files.mjs'
import {createDocument,fromSVG} from './model.mjs'

const root=resolve('workspace')
const local={host:{kind:'local'},rootDir:root}
const remote={host:{kind:'exec-host',id:'server'},rootDir:root}
const scope=(...roots)=>({sessionId:'A',roots})

test('alpha local binding supports native drawing, archival, list, switching and recovery',async t=>{
 const rows=new Map(),files=new Map()
 const fs={
  resolve:(name,options)=>resolve(options?.cwd??root,name),
  contains:(parent,file)=>file.startsWith(parent+sep),
  stat:async file=>files.get(file),
  readBytes:async file=>Buffer.from(files.get(file).text),
  writeText:async(file,text)=>{
   const entry={type:'file',version:crypto.randomUUID(),size:Buffer.byteLength(text),text}
   files.set(file,entry)
   return entry
  },
  listDir:async dir=>dir===root?[{type:'directory',name:'drawings',target:resolve(root,'drawings')}]:[...files].filter(([p])=>dirname(p)===dir)
   .map(([target,e])=>({...e,target,name:basename(target)}))
 }
 const options={fs,rows,scopeOf:()=>scope(local)}
 const h=fixture(t,options)
 assert.equal(h.tool.name,'drawing_canvas')
 assert.equal(h.tool.host,'independent')
 assert.equal((await h.run('new')).path,'')
 assert.equal((await h.draw()).error,undefined)
 assert.equal((await h.run('save',{path:'first.svg'})).path,'drawings/first.svg')
 const original=fromSVG(files.get(resolve(root,'drawings/first.svg')).text)
 assert.equal(original.objects[0].r,12)
 assert.deepEqual((await h.run('list')).works.map(w=>w.path),['drawings/first.svg'])
 h.end(1)
 assert.equal((await h.send('new')).doc.objects.length,0)
 assert.deepEqual((await h.send('open',{path:'drawings/first.svg'})).doc.objects,original.objects)
 const restored=await fixture(t,options).send('snapshot')
 assert.deepEqual(restored.doc.objects,original.objects)
 assert.equal(restored.state.path,'drawings/first.svg')
 assert.equal(JSON.parse(rows.get('A').data).root,root)
})

test('alpha invalid, ambiguous and exec-host bindings never reach local files or create a work',async t=>{
 let accesses=0
 const fs={resolve(){accesses++;throw Error('unexpected local access')}}
 for(const value of [undefined,{sessionId:'A',workspaceRoot:root},scope(),scope(remote),
  {...scope(remote),workspaceRoot:root},scope(local,remote),scope(local,{...local,rootDir:resolve('other')}),
  scope({rootDir:root}),scope({...local,rootDir:'relative'}),scope({...local,rootDir:'C:relative'}),
  scope({...local,rootDir:root+'\0'}),{...scope(local),sessionId:'B'}]){
  const scopeOf=()=>value,ctx={workspaceFiles:{scopeOf},fs}
  const h=fixture(t,{scopeOf,fs})
  await assert.rejects(h.send('snapshot'),/工作区不可用/)
  assert.equal(h.host.peek('A'),undefined)
  await assert.rejects(listDrawings(ctx,'A'),/工作区不可用/)
  await assert.rejects(readDrawing(ctx,'A','file.svg'),/工作区不可用/)
  await assert.rejects(writeDrawing(ctx,'A','file.svg',createDocument()),/工作区不可用/)
 }
 assert.equal(accesses,0)
})

test('alpha root change during save blocks write and preserves the original work',async t=>{
 let current=scope(local),writes=0
 const scopeOf=()=>current
 const fs={resolve:p=>p,contains:()=>true,stat:async()=>{current=scope({...local,rootDir:resolve('other')})},
  writeText:async()=>{writes++;return {version:'1'}}}
 const h=fixture(t,{scopeOf,fs})
 await h.send('snapshot')
 await assert.rejects(writeDrawing({workspaceFiles:{scopeOf},fs},'A','a.svg',createDocument()),/工作区已切换/)
 assert.equal(writes,0)
 await assert.rejects(h.send('snapshot'),/工作区已切换/)
 current=scope(local)
 assert.equal((await h.send('snapshot')).doc.objects.length,0)
})
