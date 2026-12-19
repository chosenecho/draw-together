// Actual HTTP handler with only the tool schema constructor substituted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import {deliverDrawingJob} from './state.mjs'
let source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
source=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
source=source.replace(/from '([.][/][^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,import.meta.url).href))
source=source.replace("new URL('./pdf.worker.mjs',import.meta.url)",JSON.stringify(new URL('./pdf.worker.mjs',import.meta.url).href))
const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
test('desktop forwarded POST works and cross-site writes are rejected',async t=>{
 const routes=new Map()
 apply({on(){},effect:f=>f(),tools:{register(){},include(){}},systemPrompt:{section(){},context(){}},
 workspaceFiles:{scopeOf:async()=>null},webServer:{register:r=>routes.set(r.path,r)}})
 const route=routes.get('/dsh-drawing');assert.equal(route.auth,'required')
 const server=createServer((req,res)=>route.handler(req,res))
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r))})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const host=new URL(origin).host
 const post=(headers={},method='POST')=>fetch(origin+'/dsh-drawing',{method,
 headers:{'Content-Type':'application/json','x-dsh-drawing':'1',...headers},
 ...(method==='POST'?{body:JSON.stringify({sessionId:'synthetic',action:'poll'})}:{})})
 let response=await post();assert.equal(response.status,200,'desktop forwarded POST');await response.json()
 response=await post({origin,'sec-fetch-site':'same-origin'});assert.equal(response.status,200)
 response=await post({origin:'https://'+host});assert.equal(response.status,200,'HTTPS same-host origin is accepted')
 for(const headers of [{origin:'https://foreign.invalid'},{origin:'null'},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{'x-dsh-drawing':''}]){
 response=await post(headers);assert.equal(response.status,403)}
 response=await post({},'GET');assert.equal(response.status,403)
})

test('claim once, hide internal snapshot and stop on invalid target',async t=>{
 let tool,route,start,view
 apply({systemPrompt:{section(){},context(c){view=c}},on(name,fn){if(name==='agent/inbox/claimed')start=fn},effect:f=>f(),tools:{register:x=>{tool=x}},workspaceFiles:{scopeOf:async()=>({})},webServer:{register:x=>{route=x}}})
 assert.match(tool.description,/Call independently; never call inside cua_run_code/)
 assert.match(tool.description,/circle\{x,y,r\}/)
 assert.match(tool.description,/never SVG cx\/cy/)
 assert.match(tool.description,/one call returns, within budget, all complete editable objects/)
 assert.ok(tool.parameters.offset&&tool.parameters.limit)
 const server=createServer((req,res)=>route.handler(req,res))
 const controller=new AbortController()
 t.after(()=>{controller.abort();server.closeAllConnections();server.close()})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const sessionId='synthetic'
 const send=async(action,data={})=>(await fetch('http://127.0.0.1:'+server.address().port+'/dsh-drawing',{
  method:'POST',headers:{'Content-Type':'application/json','x-dsh-drawing':'1'},body:JSON.stringify({sessionId,action,...data})
 })).json()
 const agent={session:{id:sessionId}},ctx={agent,signal:controller.signal}
 const snapshot={generation:'a',revision:2,visible:true}
 await send('view',{...snapshot,target:'bridge.svg'})
 assert.match(view.text(agent),/^Latest visible canvas snapshot \(reference only; when needed, use drawing_canvas read to verify objects\)/)
 assert.match(view.text(agent),/bridge.svg/)
 assert.equal(view.text({session:{id:'other'}}),'')
 await send('view',{...snapshot,target:'bridge.svg',visible:false})
 assert.equal(view.text(agent),'')
 await send('view',snapshot)
 start({agent,message:{source:{kind:'user'}}})
 const pending=tool.execute({action:'undo'},ctx)
 const first=await send('poll'),{id}=first
 assert.ok(id);assert.deepEqual(await send('poll'),first)
 assert.equal((await send('claim',{id})).claimed,false)
 assert.deepEqual(await send('claim',{id,token:'   '}),{claimed:false})
 assert.deepEqual(await send('claim',{id,token:'x'.repeat(129)}),{claimed:false})
 assert.deepEqual(await send('claim',{id:'other',token:'t'}),{claimed:false})
 assert.ok((await send('ack',{id})).error)
 let claims=0,acks=0,runs=0
 assert.deepEqual(first.turn,snapshot)
 const result={success:true,snapshot:{...snapshot,revision:3}}
 await deliverDrawingJob(async(action,data)=>{
  if(action==='ack'&&++acks===1)throw Error('offline')
  const response=await send(action,data)
  if(action==='claim'&&++claims===1)throw Error('response lost')
  return response
 },id,async()=>{
  runs++
  assert.deepEqual(await send('poll'),{})
  assert.equal((await send('claim',{id,token:'other'})).claimed,false)
  assert.ok((await send('ack',{id,token:'other',result})).error)
  return result
 },{wait:async()=>{}})
 assert.deepEqual([claims,runs,acks],[2,1,2])
 assert.deepEqual(await pending,{success:true})
 assert.equal((await tool.execute({action:'replace',id:'',objects:[{}]},ctx)).error.code,'INVALID_TARGET_ID')
 assert.equal((await tool.execute({action:'undo'},ctx)).error.code,'TURN_STOPPED')
 assert.deepEqual(await send('poll'),{})
})

test('AI-facing drawing text stays compact and preserves the full tool contract',()=>{
 let tool,section
 apply({on(){},effect:f=>f(),tools:{register:x=>{tool=x},include(){}},systemPrompt:{section:x=>{section=x},context(){}},webServer:{register(){}},workspaceFiles:{scopeOf:async()=>null}})
 const description=tool.description
 assert.ok(description.length<=1500,`drawing_canvas description is too long: ${description.length}`)
 for(const action of tool.parameters.action.enum) assert.ok(description.includes(action),`missing action in description: ${action}`)
 for(const term of [
  'Call independently; never call inside cua_run_code',
  'draw(objects)=add','replace(ids,objects)=replace','update(id,changes)','remove/duplicate(id)','reorder(id,to)','open/save(path)','undo/redo',
  'region=[x,y,width,height]','labels=true adds labels','truncated:false','truncated/nextOffset','continue with offset','full=false=compact summary','full=true or ids=complete objects','limit=1–500 only shrinks pages','same safety budget',
  'circle{x,y,r}','rect{x,y,width,height,rx?}','line{x,y,x2,y2}','path{d}','text{x,y,text,fontSize?}',
  'stroke/fill=#RRGGBB|none','strokeWidth','opacity?(0–1)','gradient?','tx?/ty?','never type/id','never SVG cx/cy','unknown properties are rejected',
  'seed and ops','repeat{count,step,ops}','random value','≤5000 objects','{type:"circle",x:240,y:180,r:80,fill:"#2563eb",stroke:"none"}',
 ]) assert.ok(description.includes(term),`missing tool contract in description: ${term}`)
 assert.ok(section.text.length<=270,`drawing guidance is too long: ${section.text.length}`)
 for(const term of ['drawing_canvas','display/edit','discussing composition does not change the artwork','current work, objects and latest manual changes','requested scope','other views the user still uses']) assert.ok(section.text.includes(term),`missing drawing guidance: ${term}`)
})

test('ack failure stops after three attempts without replaying the edit',async()=>{
 let runs=0,acks=0
 const waits=[]
 await assert.rejects(deliverDrawingJob(async action=>{
  if(action==='claim')return {claimed:true}
  acks++;throw Error('offline')
 },'id',()=>{runs++;return {success:true}},{wait:async ms=>{waits.push(ms)}}),/offline/)
 assert.deepEqual([runs,acks],[1,3])
 assert.deepEqual(waits,[150,300],'retries back off but never replay the edit')
})

test('ownership is re-confirmed during execute and a lost claim reports an unconfirmed result once',async()=>{
 {
  let claims=0,verified=false,runs=0
  const acks=[]
  const outcome=await deliverDrawingJob(async(action,data)=>{
   if(action==='claim'){claims++;return {claimed:true}}
   if(action==='ack'){acks.push(data);return {ok:true}}
   throw Error('unexpected '+action)
  },'job-ok',async verify=>{
   runs++
   await verify()
   verified=true
   return {success:true}
  },{wait:async()=>{}})
  assert.equal(outcome,undefined)
  assert.deepEqual([claims,runs,acks.length],[2,1,1])
  assert.equal(verified,true);assert.deepEqual(acks[0].result,{success:true})
 }
 {
  let claims=0,runs=0
  const acks=[]
  await deliverDrawingJob(async(action,data)=>{
   if(action==='claim'){claims++;return {claimed:claims===1}}
   if(action==='ack'){acks.push(data);return {ok:true}}
   throw Error('unexpected '+action)
  },'job-lost',async verify=>{
   runs++
   await verify()
   return {success:true}
  },{wait:async()=>{}})
  assert.deepEqual([claims,runs,acks.length],[2,1,1])
  assert.equal(acks[0].id,'job-lost');assert.equal(typeof acks[0].token,'string');assert.ok(acks[0].token.length>0)
  assert.deepEqual(acks[0].result,{error:'任务已取消或连接超时，执行结果尚未确认，请核对画布'})
 }
 {
  let claims=0,runs=0
  const acks=[]
  await deliverDrawingJob(async(action,data)=>{
   if(action==='claim'){claims++;return claims===1?{claimed:true}:new Promise(()=>{})}
   if(action==='ack'){acks.push(data);return {ok:true}}
   throw Error('unexpected '+action)
  },'job-timeout',async verify=>{
   runs++
   await verify()
   return {success:true}
  },{wait:async()=>{},confirmTimeout:0})
  assert.deepEqual([claims,runs,acks.length],[2,1,1])
  assert.match(acks[0].result.error,/执行结果尚未确认/)
 }
})

test('read results attach the PNG preview and report attachment failures',async t=>{
 let tool,route,start
 const saved=[]
 let saveImage=input=>{saved.push(input);return {id:'img-1',mediaType:input.mediaType,size:input.data.length}}
 apply({systemPrompt:{section(){},context(){}},on(name,fn){if(name==='agent/inbox/claimed')start=fn},effect:f=>f(),tools:{register:x=>{tool=x}},workspaceFiles:{scopeOf:async()=>({})},webServer:{register:x=>{route=x}},attachments:{saveImage:input=>saveImage(input)}})
 const server=createServer((req,res)=>route.handler(req,res))
 t.after(()=>{server.closeAllConnections();server.close()})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const sessionId='synthetic-read'
 const send=async(action,data={})=>(await fetch('http://127.0.0.1:'+server.address().port+'/dsh-drawing',{
  method:'POST',headers:{'Content-Type':'application/json','x-dsh-drawing':'1'},body:JSON.stringify({sessionId,action,...data})
 })).json()
 const agent={session:{id:sessionId}},ctx={agent}
 const startTurn=()=>start({agent,message:{source:{kind:'user'}}})
 const deliver=async result=>{
  const pending=tool.execute({action:'read'},ctx)
  const job=await send('poll')
  assert.ok(job.id);assert.equal(job.args.action,'read')
  assert.deepEqual(await send('claim',{id:job.id,token:'tok'}),{claimed:true})
  assert.deepEqual(await send('ack',{id:job.id,token:'tok',result}),{ok:true})
  return pending
 }
 const preview='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l0Q5AAAAAElFTkSuQmCC'
 const snapshot={generation:'g',revision:2,visible:true,target:'drawings/x.svg'}
 const page={objects:[{id:'a',type:'circle',x:1,y:2,r:3,label:1,bounds:[0,0,6,6]}],document:{width:1200,height:800,objects:[{id:'a',type:'circle',x:1,y:2,r:3,label:1,bounds:[0,0,6,6]}]},total:1,offset:0,truncated:false,nextOffset:1,pixels:[16,16],region:[0,0,1200,800],recentPen:[],candidates:[]}
 await send('view',{generation:'g',revision:1,visible:true,path:'',target:'drawings/x.svg'})
 startTurn()
 const result=await deliver({success:true,snapshot,preview,...page})
 assert.equal(saved.length,1)
 assert.equal(saved[0].name,'canvas.png');assert.equal(saved[0].mediaType,'image/png')
 assert.ok(saved[0].data.equals(Buffer.from(preview,'base64')),'attachment bytes are the decoded PNG preview')
 assert.deepEqual(result.attachment,{id:'img-1',mediaType:'image/png',size:Buffer.from(preview,'base64').length})
 assert.equal('preview' in result,false,'the raw base64 preview is replaced by the saved attachment')
 assert.equal(result.success,true);assert.equal(result.snapshot,undefined,'internal turn snapshot is not exposed')
 assert.deepEqual(result.document,page.document);assert.equal(result.objects[0].x,1);assert.equal(result.total,1)
 const rendered=tool.output.render(null,result)
 assert.equal(rendered.length,2)
 assert.equal(rendered[0].type,'text')
 const info=JSON.parse(rendered[0].text)
 assert.equal('attachment' in info,false,'attachment travels as an image part, not inside the JSON text')
 assert.equal('preview' in info,false);assert.equal(info.total,1)
 assert.deepEqual(rendered[1],{type:'image',attachment:result.attachment})

 // The attachment service failing to store the preview must be reported, not silently dropped.
 saveImage=()=>null
 startTurn()
 const missing=await deliver({success:true,snapshot,preview,...page})
 assert.equal(missing.error.code,'PREVIEW_FAILED');assert.match(missing.error.message,/附件不可用/)
 // A preview that is not a PNG is rejected before calling the attachment service.
 let attachmentCalls=0
 saveImage=()=>{attachmentCalls++;return null}
 startTurn()
 const invalid=await deliver({success:true,snapshot,preview:'data:image/png;base64,AAAA',...page})
 assert.equal(invalid.error.code,'PREVIEW_FAILED');assert.match(invalid.error.message,/缺少画布预览/)
 assert.equal(attachmentCalls,0)
})

test('HTTP body limits reject oversized requests but allow a large acknowledgement only for read results',async()=>{
 let tool,route,start
 apply({systemPrompt:{section(){},context(){}},on(name,fn){if(name==='agent/inbox/claimed')start=fn},effect:f=>f(),tools:{register:x=>{tool=x}},workspaceFiles:{scopeOf:async()=>({})},webServer:{register:x=>{route=x}},attachments:{saveImage:async()=>null}})
 const raw=async text=>{
  const req=Readable.from([text]);req.method='POST';req.headers={'x-dsh-drawing':'1','content-type':'application/json'}
  const res={status:200,headers:{},body:'',setHeader(k,v){this.headers[k]=v},writeHead(status){this.status=status;return this},end(value){this.body=value??'';return this}}
  await route.handler(req,res)
  return {status:res.status,body:res.body?JSON.parse(res.body):undefined}
 }
 const post=payload=>raw(JSON.stringify(payload))
 assert.deepEqual(await post({sessionId:'http-limits',action:'poll'}),{status:200,body:{}})
 const large=await raw(JSON.stringify({sessionId:'http-limits',action:'poll',padding:'x'.repeat(7_000_000)}))
 assert.equal(large.status,413,'non-read bodies over ~7 MB are rejected')
 const huge=await raw(JSON.stringify({sessionId:'http-limits',action:'poll',padding:'x'.repeat(18_000_001)}))
 assert.equal(huge.status,413,'bodies over 18 MB are rejected before parsing')

 // A state/read acknowledgement may carry a larger observation payload.
 const sid='http-limits-read',agent={session:{id:sid}},ctx={agent}
 await post({sessionId:sid,action:'view',path:'',visible:true,generation:'g',revision:1,target:'drawings/a.svg'})
 start({agent,message:{source:{kind:'user'}}})
 const pendingRead=tool.execute({action:'read'},ctx)
 const readJob=(await post({sessionId:sid,action:'poll'})).body
 assert.equal(readJob.args.action,'read')
 assert.deepEqual((await post({sessionId:sid,action:'claim',id:readJob.id,token:'tok-read'})).body,{claimed:true})
 const accepted=await post({sessionId:sid,action:'ack',id:readJob.id,token:'tok-read',result:{error:'x'.repeat(7_000_100)}})
 assert.equal(accepted.status,200);assert.deepEqual(accepted.body,{ok:true})
 const readOutcome=await pendingRead
 assert.equal(readOutcome.error.code,'DRAWING_FAILED')

 // The same large body is rejected for other operations; the pending job stays intact for a normal ack.
 const sid2='http-limits-undo',agent2={session:{id:sid2}},ctx2={agent:agent2}
 await post({sessionId:sid2,action:'view',path:'',visible:true,generation:'g2',revision:1,target:'drawings/b.svg'})
 start({agent:agent2,message:{source:{kind:'user'}}})
 const pendingUndo=tool.execute({action:'undo'},ctx2)
 const undoJob=(await post({sessionId:sid2,action:'poll'})).body
 assert.equal(undoJob.args.action,'undo')
 assert.deepEqual((await post({sessionId:sid2,action:'claim',id:undoJob.id,token:'tok-undo'})).body,{claimed:true})
 const rejected=await post({sessionId:sid2,action:'ack',id:undoJob.id,token:'tok-undo',result:{error:'x'.repeat(7_000_100)}})
 assert.equal(rejected.status,413)
 const normal=await post({sessionId:sid2,action:'ack',id:undoJob.id,token:'tok-undo',result:{success:true,snapshot:{generation:'g2',revision:2,visible:true},changedIds:[]}})
 assert.equal(normal.status,200);assert.deepEqual(normal.body,{ok:true})
 const undoOutcome=await pendingUndo
 assert.equal(undoOutcome.success,true);assert.deepEqual(undoOutcome.changedIds,[]);assert.equal(undoOutcome.snapshot,undefined)
})

test('dispose and abort release pending tool calls without leaving jobs behind',async()=>{
 let tool,dispose,start
 apply({systemPrompt:{section(){},context(){}},on(name,fn){if(name==='dispose')dispose=fn;if(name==='agent/inbox/claimed')start=fn},effect:f=>f(),tools:{register:x=>{tool=x}},workspaceFiles:{scopeOf:async()=>({})},webServer:{register(){}},attachments:{saveImage:async()=>null}})
 assert.equal(typeof dispose,'function')
 const agent={session:{id:'s-dispose'}},ctx={agent}
 assert.equal(tool.name,'drawing_canvas')
 start({agent,message:{source:{kind:'user'}}})
 const waiting=tool.execute({action:'read'},ctx)
 dispose()
 const closed=await waiting
 assert.equal(closed.error.code,'DRAWING_FAILED');assert.match(closed.error.message,/绘画插件已关闭/)
 // A disposed job is no longer pending: a new read starts cleanly and abort cancels it.
 start({agent,message:{source:{kind:'user'}}})
 const controller=new AbortController()
 const aborted=tool.execute({action:'read'},{agent,signal:controller.signal})
 controller.abort()
 const cancelled=await aborted
 assert.equal(cancelled.error.code,'DRAWING_FAILED');assert.match(cancelled.error.message,/请求已取消/)
 start({agent,message:{source:{kind:'user'}}})
 const pre=new AbortController();pre.abort()
 const immediate=await tool.execute({action:'read'},{agent,signal:pre.signal})
 assert.equal(immediate.error.code,'DRAWING_FAILED');assert.match(immediate.error.message,/请求已取消/)
 dispose() // disposing with nothing pending is harmless
})
