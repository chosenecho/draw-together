import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'

let source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
source=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
source=source.replace(/from '([.][/][^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,import.meta.url).href))
const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

async function host(t){
  let tool,route
  const events=new Map()
  const context={
    systemPrompt:{section(){},context(){}},
    on(name,fn){events.set(name,fn)},
    effect:f=>f(),
    tools:{register:value=>{tool=value}},
    workspaceFiles:{scopeOf:async()=>({})},
    webServer:{register:value=>{route=value}},
    attachments:{saveImage:async()=>null},
    agents:{cancel(){throw Error('stop must not cancel the DSH agent')}},
  }
  apply(context)
  const server=createServer((req,res)=>route.handler(req,res))
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const sessionId='turn-test'
  const send=async(action,data={})=>(await fetch('http://127.0.0.1:'+server.address().port+'/dsh-drawing',{
    method:'POST',headers:{'Content-Type':'application/json','x-dsh-drawing':'1'},
    body:JSON.stringify({sessionId,action,...data}),
  })).json()
  const agent={session:{id:sessionId}}
  const emit=(name,...args)=>events.get(name)?.(...args)
  const turnStart=turn=>emit('session/event',{id:sessionId},{type:'turn/start',data:{turn}})
  const turnEnd=turn=>emit('session/event',{id:sessionId},{type:'turn/end',data:{turn}})
  const claim=turn=>emit('agent/inbox/claimed',{agent,message:{source:{kind:'user'}},turn})
  const ack=async(job,result)=>send('ack',{id:job.id,token:'test-token',result})
  const claimJob=async job=>assert.deepEqual(await send('claim',{id:job.id,token:'test-token'}),{claimed:true})
  await send('view',{generation:'g',revision:2,visible:true,path:'',target:'drawings/turn.svg'})
  return {tool,agent,send,emit,turnStart,turnEnd,claim,ack,claimJob}
}

test('DSH 数字轮次贯穿工具请求，旧轮次的停止请求不会影响新轮次',async t=>{
  const h=await host(t)
  h.turnStart(7);h.claim(7)
  const pending=h.tool.execute({action:'undo'},{agent:h.agent})
  const job=await h.send('poll')
  assert.equal(job.turnId,7)
  assert.deepEqual(job.turnState,{id:7,active:true,stopped:false})
  await h.claimJob(job)
  assert.deepEqual(await h.ack(job,{success:true,snapshot:{generation:'g',revision:3,visible:true}}),{ok:true})
  assert.deepEqual(await pending,{success:true})
  assert.deepEqual(await h.send('stop',{turnId:7}),{stopped:true,turnState:{id:7,active:false,stopped:true}})
  h.claim(7)
  assert.equal((await h.send('poll')).turnState.stopped,true,'a repeated claim in one DSH turn cannot resume a stopped drawing round')

  h.turnEnd(7);h.turnStart(8);h.claim(8)
  assert.deepEqual(await h.send('stop',{turnId:7}),{stopped:false,turnState:{id:8,active:true,stopped:false}})
  h.turnEnd(7)
  assert.deepEqual((await h.send('poll')).turnState,{id:8,active:true,stopped:false},'an old end event cannot close the new turn')
  h.turnEnd(8)
  assert.deepEqual((await h.send('poll')).turnState,{id:8,active:false,stopped:false})
})

test('停止后的宿主确认不能更新快照，新轮次仍从停止前的已确认状态开始',async t=>{
  const h=await host(t)
  h.turnStart(1);h.claim(1)
  const stopped=h.tool.execute({action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]},{agent:h.agent})
  const first=await h.send('poll')
  await h.claimJob(first)
  assert.deepEqual(await h.send('stop',{turnId:1}),{stopped:true,turnState:{id:1,active:false,stopped:true}})
  assert.deepEqual(await h.ack(first,{success:true,snapshot:{generation:'g',revision:3,visible:true}}),{ok:true})
  assert.equal((await stopped).error.code,'TURN_STOPPED')

  h.turnEnd(1);h.turnStart(2);h.claim(2)
  const second=h.tool.execute({action:'draw',objects:[{type:'circle',x:20,y:20,r:5}]},{agent:h.agent})
  const job=await h.send('poll')
  assert.equal(job.turn.revision,2,'the stopped acknowledgement was not committed to the round snapshot')
  await h.claimJob(job)
  await h.ack(job,{error:'测试结束',code:'CANVAS_CHANGED'})
  assert.equal((await second).error.code,'CANVAS_CHANGED')
})

test('CANVAS_CHANGED 保留当前轮次和画布状态，允许模型重读后继续',async t=>{
  const h=await host(t)
  h.turnStart(4);h.claim(4)
  const stale=h.tool.execute({action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  await h.ack(job,{error:'画布已变化',code:'CANVAS_CHANGED'})
  assert.equal((await stale).error.code,'CANVAS_CHANGED')
  assert.deepEqual((await h.send('poll')).turnState,{id:4,active:true,stopped:false})

  const read=h.tool.execute({action:'read'},{agent:h.agent})
  const retry=await h.send('poll')
  assert.equal(retry.args.action,'read')
  assert.deepEqual(retry.turn,{generation:'g'},'reads retain work identity without binding the stale revision')
  await h.claimJob(retry)
  await h.ack(retry,{error:'测试结束',code:'CANVAS_CHANGED'})
  assert.equal((await read).error.code,'CANVAS_CHANGED')
})

test('INVALID_OBJECT 保留当前轮次，允许模型修正提交而不重新开始',async t=>{
  const h=await host(t)
  h.turnStart(14);h.claim(14)
  const invalid=h.tool.execute({action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  await h.ack(job,{error:'第 1 个图形属性值无效',code:'INVALID_OBJECT'})
  assert.equal((await invalid).error.code,'INVALID_OBJECT')
  assert.deepEqual((await h.send('poll')).turnState,{id:14,active:true,stopped:false})

  const retry=h.tool.execute({action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]},{agent:h.agent})
  const next=await h.send('poll')
  assert.equal(next.args.action,'draw')
  await h.claimJob(next)
  await h.ack(next,{success:true,snapshot:{generation:'g',revision:3,visible:true}})
  assert.deepEqual(await retry,{success:true})
})

test('无效观察参数不终止轮次，模型可以按提示重新读取',async t=>{
  const h=await host(t)
  h.turnStart(15);h.claim(15)
  const invalid=await h.tool.execute({action:'read',id:'object-1'},{agent:h.agent})
  assert.equal(invalid.error.code,'INVALID_ARGUMENT')
  assert.match(invalid.error.message,/ids:\[id\]|full:true/)
  assert.deepEqual((await h.send('poll')).turnState,{id:15,active:true,stopped:false})

  const retry=h.tool.execute({action:'read',ids:['object-1']},{agent:h.agent})
  const next=await h.send('poll')
  assert.deepEqual(next.args,{action:'read',ids:['object-1']})
  await h.claimJob(next)
  await h.ack(next,{error:'测试结束',code:'CANVAS_CHANGED'})
  assert.equal((await retry).error.code,'CANVAS_CHANGED')
})

test('不存在的打开目标保留轮次，模型可以退回当前画布观察',async t=>{
  const h=await host(t)
  h.turnStart(16);h.claim(16)
  const missing=h.tool.execute({action:'open',path:'drawings/missing.svg'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  await h.ack(job,{error:'找不到指定的 SVG 文件',code:'FS_NOT_FOUND'})
  assert.equal((await missing).error.code,'FS_NOT_FOUND')
  assert.deepEqual((await h.send('poll')).turnState,{id:16,active:true,stopped:false})

  const state=h.tool.execute({action:'state'},{agent:h.agent})
  const next=await h.send('poll')
  assert.equal(next.args.action,'state')
  await h.claimJob(next)
  await h.ack(next,{error:'测试结束',code:'CANVAS_CHANGED'})
  assert.equal((await state).error.code,'CANVAS_CHANGED')
})

test('轮次结束后迟到的成功确认不再更新快照',async t=>{
  const h=await host(t)
  h.turnStart(9);h.claim(9)
  const pending=h.tool.execute({action:'draw',objects:[{type:'circle',x:10,y:10,r:5}]},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  h.turnEnd(9)
  assert.deepEqual(await h.ack(job,{success:true,snapshot:{generation:'g',revision:3,visible:true}}),{ok:true})
  assert.equal((await pending).error.code,'TURN_ENDED')
  assert.deepEqual((await h.send('poll')).turnState,{id:9,active:false,stopped:false})
  h.turnStart(10);h.claim(10)
  const next=h.tool.execute({action:'draw',objects:[{type:'circle',x:20,y:20,r:5}]},{agent:h.agent})
  const retry=await h.send('poll')
  assert.equal(retry.turn.revision,2,'the ended turn acknowledgement did not advance the snapshot')
  await h.claimJob(retry)
  await h.ack(retry,{error:'测试结束',code:'CANVAS_CHANGED'})
  assert.equal((await next).error.code,'CANVAS_CHANGED')
})
