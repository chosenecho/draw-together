import {resolve} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './host-fixture.mjs'
import {createRenderer} from './renderer.mjs'
import {createDocument,toSVG} from './model.mjs'
import {createHost} from './host.mjs'

const circle=i=>({id:'o'+i,type:'circle',x:i%100*10,y:Math.floor(i/100)*7,r:3,stroke:'none',strokeWidth:0,fill:'#152755'})
const large=()=>({...createDocument(),objects:Array.from({length:10000},(_,i)=>circle(i))})

test('unconfirmed input fails closed, retries storage and never acknowledges an unwritten draft',async t=>{
 const rows=new Map(),h=fixture(t,{rows})
 h.end(1)
 const {state}=await h.send('snapshot')
 const input={id:'retry-input',generation:state.generation,revision:0,
  input:{format:2,sid:"A",displayName:"orig.svg",document:{...createDocument(),objects:[circle(1)]},path:'drawings/orig.svg',saveConflict:true,fileVersion:'v1'}}
 await assert.rejects(h.send('restore',{...input,input:{format:2,sid:"A",displayName:"orig.svg",document:{version:2}}}))
 assert.equal((await h.send('snapshot')).doc.objects.length,0)
 rows.set=()=>{throw Error('quota')}
 await assert.rejects(h.send('restore',input),/quota/)
 const failed=await h.send('snapshot')
 assert.deepEqual(failed.receipts,[])
 assert.equal(failed.state.saveConflict,true)
 delete rows.set
 assert.deepEqual((await h.send('restore',input)).receipts,[input.id])
 assert.equal((await fixture(t,{rows}).send('snapshot')).doc.objects[0].id,'o1')
 await assert.rejects(h.send('restore',{input:input.input}),/先保存/)
})

test('idle sweep releases historical works and rounds but retains subscriptions and active work',async t=>{
 const rounds=new Map(),ctx={sessions:{get:()=>true},workspaceFiles:{scopeOf:sessionId=>({sessionId,roots:[{host:{kind:'local'},rootDir:resolve('workspace')}]})}}
 const host=createHost(ctx,{get(){},put(){}},rounds)
 t.after(()=>host.dispose())
 for(let i=0;i<1000;i++){
  const sid='work'+i
  rounds.set(sid,{active:false,endedAt:Date.now()})
  await host.request({sid,action:'snapshot'})
 }
 rounds.get('work1').active=true
 const watch=host.watch({sid:'work2',clientId:'ui'},new AbortController().signal)
 await watch.next()
 host.sweep(Date.now()+90000)
 assert.equal(rounds.size,2)
 for(let i=0;i<1000;i++)assert.equal(!!host.peek('work'+i),i===1||i===2)
 await watch.return()
 rounds.get('work1').active=false
 host.sweep(Date.now()+90000)
 assert.equal(rounds.size,0)
})

test('10k shapes retain 50 edits after reload and idle eviction',async t=>{
 const h=fixture(t)
 h.end(1)
 const started=performance.now()
 await h.send('snapshot')
 await h.send('commit',{objects:large().objects})
 for(let i=1;i<=50;i++)await h.send('update',{target:'o0',changes:{x:i}})
 const bytes=Buffer.byteLength(h.rows.get('A').data)
 const svg=Buffer.byteLength(toSVG(h.host.peek('A').model.doc))
 h.host.sweep(Date.now()+90000)
 assert.equal(h.host.peek('A'),undefined)
 const result=await h.send('snapshot')
 assert.equal(result.doc.objects.length,10000)
 assert.equal(result.doc.objects[0].x,50)
 for(let i=49;i>=0;i--){
  const previous=await h.send('undo')
  assert.equal(previous.doc.objects[0].x,i)
 }
 assert.equal((await h.send('snapshot')).state.canUndo,false)
 assert.equal((await h.send('redo')).doc.objects[0].x,1)
 t.diagnostic(JSON.stringify({bytes,svg,elapsedMs:performance.now()-started,peakKiB:process.resourceUsage().maxRSS}))
})

test('real Chrome process loss, abort, queued cancellation and fresh export',{skip:!process.env.DSH_DRAWING_CHROMIUM},async t=>{
 const {chromium}=await import('playwright-core')
 const launch=chromium.launch.bind(chromium)
 let browser
 t.mock.method(chromium,'launch',async options=>browser=await launch(options))
 const renderer=createRenderer(),doc=large()
 t.after(()=>renderer.dispose())
 const start=performance.now()
 const observed=await renderer.render(doc,{action:'read',limit:5})
 assert.equal(observed.total,10000)
 t.diagnostic(JSON.stringify({coldMs:performance.now()-start,preview:observed.preview.length}))
 const session=await browser.newBrowserCDPSession()
 const {processInfo}=await session.send('SystemInfo.getProcessInfo')
 const pid=processInfo.find(p=>p.type==='browser').id
 const disconnected=new Promise(resolve=>browser.once('disconnected',resolve))
 process.kill(pid,'SIGKILL')
 await disconnected
 const controller=new AbortController(),queued=new AbortController()
 const running=renderer.render(doc,{action:'export'},controller.signal)
 const waiting=renderer.render(doc,{action:'read'},queued.signal)
 queued.abort()
 await assert.rejects(waiting,/取消/)
 while(!browser.isConnected()||!browser.contexts().length)await new Promise(resolve=>setTimeout(resolve,5))
 controller.abort()
 await assert.rejects(running,/取消/)
 const png=Buffer.from((await renderer.render(doc,{action:'export'})).preview,'base64')
 assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[doc.width,doc.height])
 assert.equal(browser.contexts().length,0)
 await renderer.dispose()
 assert.equal(browser.isConnected(),false)
 await assert.rejects(renderer.render(doc,{action:'export'}),/关闭/)
})
