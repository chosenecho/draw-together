import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'

let source=await readFile(new URL('./index.mjs',import.meta.url),'utf8')
source=source.replace("import {defineTool} from '@deepseek-ai/dsh-tools'",'const defineTool=x=>x')
source=source.replace(/from '([.][/][^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,import.meta.url).href))
const {apply}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

async function host(t,files={},fs={}){
  let tool,route
  const events=new Map()
  const context={
    systemPrompt:{section(){},context(){}},
    on(name,fn){events.set(name,fn)},
    effect:f=>f(),
    tools:{register:value=>{tool=value}},
    fs,workspaceFiles:{scopeOf:async()=>({}),...files},
    webServer:{register:value=>{route=value}},
    attachments:{saveImage:async()=>null},
  }
  apply(context)
  const server=createServer((req,res)=>route.handler(req,res))
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const sessionId='phase4-host-test'
  const send=async(action,data={})=>(await fetch('http://127.0.0.1:'+server.address().port+'/dsh-drawing',{
    method:'POST',headers:{'Content-Type':'application/json','x-dsh-drawing':'1'},
    body:JSON.stringify({sessionId,action,...data}),
  })).json()
  const agent={session:{id:sessionId}}
  const emit=(name,...args)=>events.get(name)?.(...args)
  const turnStart=turn=>emit('session/event',agent.session,{type:'turn/start',data:{turn}})
  const turnEnd=turn=>emit('session/event',agent.session,{type:'turn/end',data:{turn}})
  const claim=turn=>emit('agent/inbox/claimed',{agent,message:{source:{kind:'user'}},turn})
  const ack=async(job,result)=>send('ack',{id:job.id,token:'phase4-token',result})
  const claimJob=async job=>assert.deepEqual(await send('claim',{id:job.id,token:'phase4-token'}),{claimed:true})
  await send('view',{generation:'g',revision:2,visible:true,path:'',target:'drawings/phase4.svg'})
  return {tool,agent,send,turnStart,turnEnd,claim,ack,claimJob}
}

test('new is declared, forwarded with the current snapshot, and accepts a confirmed result',async t=>{
  const h=await host(t)
  assert.ok(h.tool.parameters.action.enum.includes('new'))
  assert.match(h.tool.description,/(^|[; ])new([; .]|$)/)
  h.turnStart(41);h.claim(41)
  const pending=h.tool.execute({action:'new'},{agent:h.agent})
  const job=await h.send('poll')
  assert.equal(job.args.action,'new')
  assert.equal(job.turnId,41)
  assert.deepEqual(job.turn,{generation:'g',revision:2,visible:true,target:'drawings/phase4.svg'})
  assert.deepEqual(job.turnState,{id:41,active:true,stopped:false})
  await h.claimJob(job)
  assert.deepEqual(await h.ack(job,{success:true,snapshot:{generation:'fresh',revision:3,visible:false}}),{ok:true})
  assert.deepEqual(await pending,{success:true})
  assert.deepEqual((await h.send('poll')).turnState,{id:41,active:true,stopped:false})
})

test('new rejects every additional argument with a stable error code',async t=>{
  const h=await host(t)
  h.turnStart(42);h.claim(42)
  const result=await h.tool.execute({action:'new',path:'drawings/illegal.svg'},{agent:h.agent})
  assert.equal(result.error.code,'INVALID_ARGUMENT')
  assert.equal(result.error.action,'new')
  assert.deepEqual((await h.send('poll')).turnState,{id:42,active:true,stopped:true})
})

test('a late new acknowledgement is rejected after the DSH turn ends',async t=>{
  const h=await host(t)
  h.turnStart(43);h.claim(43)
  const pending=h.tool.execute({action:'new'},{agent:h.agent})
  const job=await h.send('poll');await h.claimJob(job);h.turnEnd(43)
  await h.ack(job,{success:true,snapshot:{generation:'fresh',revision:3,visible:false}})
  assert.equal((await pending).error.code,'TURN_ENDED')
  assert.deepEqual((await h.send('poll')).turnState,{id:43,active:false,stopped:false})
})

for(const args of [{action:'view',zoom:2,dx:15,dy:-20},{action:'view',fit:true},{action:'export',format:'png'},{action:'export',format:'svg'}]){
  test('工具传递 '+JSON.stringify(args),async t=>{
    const h=await host(t)
    h.turnStart(5);h.claim(5)
    assert.ok(h.tool.parameters.action.enum.includes(args.action))
    for(const key of Object.keys(args))assert.ok(h.tool.parameters[key])
    const pending=h.tool.execute(args,{agent:h.agent})
    const job=await h.send('poll')
    assert.deepEqual(job.args,args)
    await h.claimJob(job)
    await h.ack(job,{success:true,snapshot:job.turn})
    assert.equal((await pending).success,true)
  })
}
test('new 不能确认未更换身份的结果',async t=>{
  const h=await host(t)
  h.turnStart(6);h.claim(6)
  const pending=h.tool.execute({action:'new'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  await h.ack(job,{success:true,snapshot:job.turn})
  assert.ok((await pending).error)
})
test('已停止任务不能在最终提交前再次认领',async t=>{
  const h=await host(t)
  h.turnStart(9);h.claim(9)
  const pending=h.tool.execute({action:'new'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  await h.send('stop',{turnId:9})
  const reply=await h.send('claim',{id:job.id,token:'phase4-token'})
  await h.ack(job,{success:true,snapshot:{generation:'fresh',revision:3}})
  assert.equal((await pending).error.code,'TURN_STOPPED')
  assert.equal(reply.claimed,false)
})

test('同轮追加消息不能重绑用户切换后的作品，也不能抢回视图',async t=>{
  const h=await host(t)
  h.turnStart(12);h.claim(12)
  await h.send('view',{generation:'other',revision:3,visible:false,path:'',target:'drawings/other.svg'})
  h.claim(12)
  const pending=h.tool.execute({action:'state'},{agent:h.agent})
  const job=await h.send('poll')
  if(job.id){
    await h.claimJob(job)
    await h.ack(job,{error:'stale',code:'CANVAS_CHANGED'})
  }
  const result=await pending
  assert.equal(job.id,undefined)
  assert.equal(result.error.code,'WORK_CHANGED')
})
test('确认等待中结束的轮次不可再次认领',async t=>{
  const h=await host(t)
  h.turnStart(21);h.claim(21)
  const pending=h.tool.execute({action:'open',path:'drawings/test.svg'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  h.turnEnd(21)
  const reply=await h.send('claim',{id:job.id,token:'phase4-token'})
  await h.ack(job,{success:true,snapshot:{generation:'fresh',revision:3}})
  assert.equal((await pending).error.code,'TURN_ENDED')
  assert.equal(reply.claimed,false)
})

test('用户停止后收到未携带轮次号的同轮追加消息不恢复绘画',async t=>{
  const h=await host(t)
  h.turnStart(33);h.claim(33)
  await h.send('stop',{turnId:33})
  h.claim(undefined)
  assert.equal((await h.send('poll')).turnState.stopped,true)
})
test('文件服务异常保留版本冲突码',async t=>{
  const h=await host(t,{scopeOf:async()=>{throw Object.assign(Error('workspace changed'),{code:'VERSION_CONFLICT'})}})
  const out=await h.send('save',{path:'drawings/f.svg'})
  assert.equal(out.code,'VERSION_CONFLICT')
})

test('并发忙碌回复不会停止正在执行的提交',async t=>{
  const h=await host(t)
  h.turnStart(22);h.claim(22)
  const pending=h.tool.execute({action:'undo'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  const second=await h.tool.execute({action:'read'},{agent:h.agent})
  await h.ack(job,{success:true,snapshot:{...job.turn,revision:3}})
  assert.equal(second.error.code,'BUSY')
  assert.equal((await pending).success,true)
})

for(const claimed of [false,true])test('停止立即结束待处理任务，无需等待客户端回执 '+claimed,async t=>{
  const h=await host(t)
  h.turnStart(51);h.claim(51)
  const controller=new AbortController()
  const pending=h.tool.execute({action:'undo'},{agent:h.agent,signal:controller.signal})
  const job=await h.send('poll')
  if(claimed)await h.claimJob(job)
  await h.send('stop',{turnId:51})
  const done=await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve(null),80))])
  if(!done){
    if(claimed)await h.ack(job,{error:'stop'})
    else controller.abort()
  }
  assert.equal(done?.error?.code,'TURN_STOPPED')
  assert.equal((await h.send('poll')).id,undefined)
})
test('已经结束的轮次不会重新派发工具请求',async t=>{
  const h=await host(t)
  h.turnStart(52);h.claim(52);h.turnEnd(52)
  const controller=new AbortController()
  const pending=h.tool.execute({action:'undo'},{agent:h.agent,signal:controller.signal})
  const job=await h.send('poll')
  controller.abort()
  assert.equal(job.id,undefined)
  assert.equal((await pending).error.code,'TURN_ENDED')
})

test('停止前已排队的 AI 保存不能在停止后落盘，手动保存仍可用',async t=>{
  let writes=0
  const gate=Promise.withResolvers(),entered=Promise.withResolvers()
  const h=await host(t,{scopeOf:async()=>({workspaceRoot:'/'})},{
    resolve:p=>p,contains:()=>true,stat:async()=>{entered.resolve();await gate.promise},
    writeText:async()=>{writes++;return {version:'ok'}}
  })
  h.turnStart(66);h.claim(66)
  const pending=h.tool.execute({action:'save'},{agent:h.agent})
  const job=await h.send('poll')
  await h.claimJob(job)
  const data={path:'a.svg',document:{width:800,height:600,objects:[]}}
  const saving=h.send('save',{...data,turnId:66})
  await entered.promise
  await h.send('stop',{turnId:66})
  gate.resolve()
  const out=await saving
  await h.ack(job,{error:'stop',code:'TURN_STOPPED'})
  assert.equal((await pending).error.code,'TURN_STOPPED')
  assert.ok(out.error)
  assert.equal(writes,0)
  assert.equal((await h.send('save',data)).version,'ok')
  assert.equal(writes,1)
})
